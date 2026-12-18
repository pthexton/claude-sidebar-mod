import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { ANSWER } from './threads-fixture'

const T0 = Date.parse('2026-12-17T18:00:00Z')

const PANE = {
  plugin: 'sidebar',
  component: 'Pane',
  requestId: 'pr-threads',
  props: {
    title: 'PR #8548 conversation',
    isFocused: true,
    bodyColumns: 120,
    placement: 'full',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const COMMAND = {
  command: 'pr-threads',
  args: 'BeyondTrust/pathfinder-agent#8548',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 160 },
} as const

// The engine beneath: the pane opens full, gh answers with PR 8548's shape.
const answerEngine = (on: On, gh: { calls: string[][] }) => {
  on('ui.open', (_$, e) => {
    gh.calls.push(['ui.open', String(e.placement)])
    return { value: { isPlaced: true } }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    gh.calls.push([...e.argv])
    return { value: { exitCode: 0, stdout: ANSWER, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return mock.clock(on, { now: T0 })
}

test('/pr-threads opens full, fetches and draws open threads, resolved as one line, people\'s comments', async ($, on) => {
  const gh = { calls: [] as string[][] }
  const clock = answerEngine(on, gh)

  const ran = await $.command.run(COMMAND)
  expect(ran.text).toBeUndefined()
  await clock.settle()

  expect(gh.calls[0]).toEqual(['ui.open', 'full'])
  expect(gh.calls.some(c => c[0] === 'gh' && c[1] === 'api' && c[2] === 'graphql')).toBe(true)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /1 open thread · 1 resolved · 1 comment · 2 automated hidden/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /env_redaction\.rs:254/ })).toBeDefined()
  // Comment bodies are drawn as markdown, as Claude's replies are.
  expect(await ui.find({ type: 'Markdown', text: /Is this path covered on Linux\?/ })).toBeDefined()
  // Resolved: one line, its replies not drawn until expanded.
  expect(await ui.find({ type: 'Text', text: /url_userinfo\.rs:41\s+copilot-pull-request-reviewer: Splitting/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /^Fixed$/ })).toBeUndefined()
  // The bot's and the marked comment are left out.
  expect(await ui.find({ type: 'Markdown', text: /Preview eligibility/ })).toBeUndefined()
  expect(await ui.find({ type: 'Markdown', text: /Converted to draft/ })).toBeUndefined()
  expect(await ui.find({ type: 'Markdown', text: /QA review of #8548/ })).toBeDefined()

  await ui.press({ key: 'threads-resolved' })
  expect(await ui.find({ type: 'Markdown', text: /^Fixed$/ })).toBeDefined()
  await ui.unmount()
})

test('/pr-threads with nonsense says what it takes', async ($, on) => {
  answerEngine(on, { calls: [] })
  const ran = await $.command.run({ ...COMMAND, args: 'what' })
  expect(ran.text).toMatch(/takes a PR number/)
})
