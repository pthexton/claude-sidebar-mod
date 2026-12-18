import { expect, test } from 'claude-code/testing'

import {
  cleanBody,
  clipLines,
  firstLine,
  fmtAgo,
  graphqlError,
  isAutomated,
  parseConversation,
  parseTarget,
  refFromUrl,
  threadPlace,
  threadsArgs,
} from '../hooks/threads'
import { ANSWER } from './threads-fixture'

const REF = { owner: 'BeyondTrust', repo: 'pathfinder-agent', number: 8548 }
const T0 = Date.parse('2026-12-17T18:00:00Z')

test('keeps review threads, open first, and the people\'s comments', async () => {
  const c = parseConversation(ANSWER, REF, T0)
  expect(c).not.toBeNull()
  if (c === null) return
  expect(c.title).toBe('fix(agent): hide git -c credentials')
  expect(c.threads.map(t => t.isResolved)).toEqual([false, true])
  expect(c.threads[0]?.url).toContain('bcampbellbt')
  // A thread on a line that has gone keeps the line it was written on.
  expect(c.threads[1]?.line).toBe(41)
  expect(c.threads[1]?.comments.length).toBe(2)
  // The bot's and the draft-loop marker's are hidden; the person's stays.
  expect(c.comments.map(n => n.author)).toEqual(['bcampbellbt'])
  expect(c.comments[0]?.body).toBe('QA review of #8548.\n\nThree findings below.')
  expect(c.hiddenComments).toBe(2)
  expect(c.olderComments).toBe(101)
  expect(c.moreThreads).toBe(0)
})

test('an error body or no PR is no conversation', async () => {
  expect(parseConversation('{"data":{"repository":{"pullRequest":null}}}', REF, T0)).toBeNull()
  expect(parseConversation('not json', REF, T0)).toBeNull()
  expect(graphqlError('{"errors":[{"message":"Could not resolve to a PullRequest"}]}', '')).toBe(
    'Could not resolve to a PullRequest',
  )
  expect(graphqlError('', 'HTTP 401: Bad credentials\nmore')).toBe('HTTP 401: Bad credentials')
})

test('bots, [bot] logins and marked bodies count as automated', async () => {
  expect(isAutomated('github-actions', 'Bot', 'hi')).toBe(true)
  expect(isAutomated('dependabot[bot]', 'User', 'hi')).toBe(true)
  expect(isAutomated('pthexton', 'User', '  <!-- pr-ready:qa-matrix -->\n## QA')).toBe(true)
  expect(isAutomated('pthexton', 'User', 'see <!-- note --> here')).toBe(false)
})

test('reads what /pr-threads was given', async () => {
  expect(parseTarget('')).toEqual({ kind: 'branch' })
  expect(parseTarget(' #8548 ')).toEqual({ kind: 'number', number: 8548 })
  expect(parseTarget('BeyondTrust/pathfinder-agent#8548')).toEqual({ kind: 'ref', ref: REF })
  expect(parseTarget('https://github.com/BeyondTrust/pathfinder-agent/pull/8548/files')).toEqual({ kind: 'ref', ref: REF })
  expect(parseTarget('nonsense here')).toBeUndefined()
  expect(refFromUrl('https://github.com/o/r/issues/3')).toBeNull()
})

test('passes the PR to gh as GraphQL variables, the number typed', async () => {
  const args = threadsArgs(REF)
  expect(args.slice(0, 2)).toEqual(['api', 'graphql'])
  expect(args).toContain('owner=BeyondTrust')
  expect(args).toContain('name=pathfinder-agent')
  expect(args[args.indexOf('number=8548') - 1]).toBe('-F')
})

test('formats places, bodies and ages', async () => {
  expect(threadPlace({ path: 'a.rs', line: 3, isResolved: false, isOutdated: false, url: '', comments: [], moreComments: 0 })).toBe('a.rs:3')
  expect(threadPlace({ path: 'a.rs', isResolved: false, isOutdated: false, url: '', comments: [], moreComments: 0 })).toBe('a.rs')
  expect(cleanBody('<!-- x -->\r\nhello\r\n\r\n\r\nworld ')).toBe('hello\n\nworld')
  expect(clipLines('a\nb\nc', 2)).toEqual({ lines: ['a', 'b'], more: 1 })
  expect(clipLines('', 2)).toEqual({ lines: [], more: 0 })
  expect(firstLine('\n\n  ### Title\nrest')).toBe('Title')
  expect(firstLine('**Why:** the `foo` path')).toBe('Why: the foo path')
  expect(cleanBody('done\n\n<sub>claude-code-review · head abc</sub>')).toBe('done\n\nclaude-code-review · head abc')
  expect(cleanBody('<details><summary>Logs</summary>\nline</details>')).toBe('Logs\nline')
  expect(fmtAgo('2026-12-17T17:59:40Z', T0)).toBe('just now')
  expect(fmtAgo('2026-12-17T17:15:00Z', T0)).toBe('45m ago')
  expect(fmtAgo('2026-12-17T15:00:00Z', T0)).toBe('3h ago')
  expect(fmtAgo('2026-12-14T18:00:00Z', T0)).toBe('3d ago')
  expect(fmtAgo('2026-11-01T18:00:00Z', T0)).toBe('6w ago')
  expect(fmtAgo('', T0)).toBe('')
})
