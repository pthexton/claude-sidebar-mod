import { expect, test } from 'claude-code/testing'

import {
  applyTaskCreate,
  applyTaskUpdate,
  applyTodoWrite,
  parseStatusLines,
  parseStatusOutput,
  taskMention,
} from '../hooks/tasks'

const PANE = {
  component: 'Pane',
  requestId: 'sidebar',
  props: {
    title: 'Session',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

test('reads status-lines JSON and ignores junk', async () => {
  expect(parseStatusLines('[{"status":"in_progress","title":"Port CI"}]')).toEqual([
    { id: '0', title: 'Port CI', status: 'in_progress' },
  ])
  expect(parseStatusLines('[]')).toEqual([])
  expect(parseStatusLines('Error: git_branch is required')).toEqual([])
})

test("reads the v2 object: this branch's items, and other branches' open work as a count", async () => {
  const v2 = JSON.stringify({
    version: 2,
    project: 'mm-insights-saas',
    git_branch: 'kmcquade/http-request-hostname',
    items: [{ id: 'x', status: 'in_progress', title: 'Fix hostname match', git_branch: 'kmcquade/http-request-hostname' }],
    other_branches: [
      { git_branch: 'pt/aidr-3514', in_progress: 1, blocked: 0, pending: 3 },
      { git_branch: null, in_progress: 4, blocked: 1, pending: 5 },
    ],
  })
  expect(parseStatusOutput(v2)).toEqual({
    lines: [{ id: '0', title: 'Fix hostname match', status: 'in_progress' }],
    elsewhere: 14,
  })
  // v1 still reads, with nothing elsewhere.
  expect(parseStatusOutput('[{"status":"pending","title":"A"}]').elsewhere).toBe(0)
})

test('TaskCreate adds a pending task; TaskUpdate retitles, moves and deletes it', async () => {
  let list = applyTaskCreate([], '1', 'Write tests')
  list = applyTaskCreate(list, '2', 'Ship it')
  expect(list).toEqual([
    { id: '1', title: 'Write tests', status: 'pending' },
    { id: '2', title: 'Ship it', status: 'pending' },
  ])

  list = applyTaskUpdate(list, { taskId: '1', status: 'in_progress', subject: 'Write more tests' })
  expect(list[0]).toEqual({ id: '1', title: 'Write more tests', status: 'in_progress' })

  list = applyTaskUpdate(list, { taskId: '2', status: 'deleted' })
  expect(list.map(t => t.id)).toEqual(['1'])
})

test('a main-loop TodoWrite call lands in the Tasks section', async ($, on) => {
  const todos = [
    { content: 'Read the code', status: 'completed', activeForm: 'Reading the code' },
    { content: 'Fix the bug', status: 'in_progress', activeForm: 'Fixing the bug' },
  ] as const
  expect(applyTodoWrite(todos).map(t => t.status)).toEqual(['completed', 'in_progress'])

  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: { oldTodos: [], newTodos: [...todos] } }))
  await $.tool.call({ tool: 'TodoWrite', todos: [...todos] })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'sidebar', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /── Tasks ──/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /✓ Read the code/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /→ Fix the bug/ })).toBeDefined()

    await ui.unmount()
  }
})

test('a task name goes in quoted, with a space only where the draft lacks one', async () => {
  expect(taskMention('Fix the bug', { text: '', cursor: 0 })).toBe('"Fix the bug" ')
  expect(taskMention('Fix the bug', { text: 'look at', cursor: 7 })).toBe(' "Fix the bug" ')
  expect(taskMention('Fix the bug', { text: 'look at  please', cursor: 8 })).toBe('"Fix the bug"')
  // A title over several lines stays on one.
  expect(taskMention(' Fix\n  the bug ', { text: '', cursor: 0 })).toBe('"Fix the bug" ')
})

test('clicking a task inserts its name at the cursor, and says so when no box can take it', async ($, on) => {
  const todos = [{ content: 'Fix the bug', status: 'in_progress', activeForm: 'Fixing the bug' }] as const
  const fills: { text: string; mode: string }[] = []
  const toasts: string[] = []
  let isFilled = true
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: { oldTodos: [], newTodos: [...todos] } }))
  on('prompt.read', () => ({ value: { text: 'look at ', cursor: 8 } }))
  on('prompt.fill', (_$, e) => {
    fills.push({ text: e.text, mode: e.mode })
    return { isFilled }
  })
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.tool.call({ tool: 'TodoWrite', todos: [...todos] })

  const ui = await $.ui.mount({ plugin: 'sidebar', surface: 'terminal', ...PANE })
  await ui.press({ key: 'claude-task-0' })
  expect(fills).toEqual([{ text: '"Fix the bug" ', mode: 'insert' }])
  expect(toasts[0]).toMatch(/Esc/)

  isFilled = false
  await ui.press({ key: 'claude-task-0' })
  expect(toasts[1]).toMatch(/Couldn't add/)
  await ui.unmount()
})
