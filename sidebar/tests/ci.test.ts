import { expect, test } from 'claude-code/testing'

import {
  ghCandidates,
  hasConflict,
  isNoPrError,
  isPrCreated,
  notableChecks,
  parseChecks,
  parsePr,
  shouldFetch,
  startFailureText,
  summarize,
} from '../hooks/ci'
import type { CiStatus } from '../types'

const T0 = Date.parse('2026-10-06T12:00:00Z')
const PR = { number: 543, title: 'fix: reliability', url: 'https://github.com/o/r/pull/543', createdAt: '2026-10-01T09:00:00Z' }
const base = (over: Partial<CiStatus> = {}): CiStatus => ({
  branch: 'pt/x',
  commitSha: 'abc',
  pr: PR,
  checks: [{ bucket: 'pass', name: 'build' }],
  fetchedAt: T0,
  ...over,
})

test('parses gh pr view and gh pr checks output', async () => {
  expect(parsePr(JSON.stringify(PR))).toEqual(PR)
  expect(parsePr('not json')).toBeNull()
  expect(parseChecks('[{"bucket":"fail","name":"test","workflow":"CI"}]')).toEqual([
    { bucket: 'fail', name: 'test', workflow: 'CI' },
  ])
  // gh leaves workflow empty for checks that aren't Actions workflows.
  expect(parseChecks('[{"bucket":"pass","name":"azure","workflow":""}]')).toEqual([
    { bucket: 'pass', name: 'azure', workflow: undefined },
  ])
  expect(parseChecks('')).toEqual([])
})

test("tells gh's no-PR answer from a real failure", async () => {
  expect(isNoPrError('no pull requests found for branch "pt/x"')).toBe(true)
  expect(isNoPrError('HTTP 401: Bad credentials')).toBe(false)
})

test('fetches at once with nothing fetched, a new branch or a new commit', async () => {
  expect(shouldFetch(null, 'pt/x', 'abc', T0)).toBe(true)
  expect(shouldFetch(base(), 'pt/y', 'abc', T0)).toBe(true)
  expect(shouldFetch(base(), 'pt/x', 'def', T0)).toBe(true)
})

test('polls pending checks every 60s and a missing PR every 300s', async () => {
  const pending = base({ checks: [{ bucket: 'pending', name: 'test' }] })
  expect(shouldFetch(pending, 'pt/x', 'abc', T0 + 59_000)).toBe(false)
  expect(shouldFetch(pending, 'pt/x', 'abc', T0 + 60_000)).toBe(true)

  const noPr = base({ pr: null, checks: [] })
  expect(shouldFetch(noPr, 'pt/x', 'abc', T0 + 299_000)).toBe(false)
  expect(shouldFetch(noPr, 'pt/x', 'abc', T0 + 300_000)).toBe(true)
})

test('polls a fresh PR with no checks every 30s, and finished CI every 300s for new conflicts', async () => {
  const fresh = base({ pr: { ...PR, createdAt: new Date(T0 - 60_000).toISOString() }, checks: [] })
  expect(shouldFetch(fresh, 'pt/x', 'abc', T0 + 30_000)).toBe(true)
  expect(shouldFetch(base(), 'pt/x', 'abc', T0 + 299_000)).toBe(false)
  expect(shouldFetch(base(), 'pt/x', 'abc', T0 + 300_000)).toBe(true)
})

test('reads mergeable, and asks again every 30s while GitHub is still working it out', async () => {
  const pr = parsePr(JSON.stringify({ ...PR, mergeable: 'CONFLICTING' }))
  expect(pr?.mergeable).toBe('CONFLICTING')
  expect(hasConflict(pr)).toBe(true)
  expect(hasConflict({ ...PR, mergeable: 'MERGEABLE' })).toBe(false)
  expect(hasConflict(null)).toBe(false)

  const unknown = base({ pr: { ...PR, mergeable: 'UNKNOWN' } })
  expect(shouldFetch(unknown, 'pt/x', 'abc', T0 + 29_000)).toBe(false)
  expect(shouldFetch(unknown, 'pt/x', 'abc', T0 + 30_000)).toBe(true)
})

test('summarises and picks out failing and pending checks', async () => {
  const checks = [
    { bucket: 'pass', name: 'a' },
    { bucket: 'fail', name: 'b' },
    { bucket: 'pending', name: 'c' },
    { bucket: 'skipping', name: 'd' },
  ]
  expect(summarize(checks)).toEqual({ pass: 1, fail: 1, pending: 1, cancel: 0, skip: 1 })
  expect(notableChecks(checks).map(c => c.name)).toEqual(['b', 'c'])
})

test('only a gh pr create that printed a PR URL counts as a new PR', async () => {
  expect(isPrCreated('gh pr create --title x', 'https://github.com/o/r/pull/12\n')).toBe(true)
  expect(isPrCreated('gh pr create --dry-run', 'Would have created a PR')).toBe(false)
  expect(isPrCreated('gh pr view', 'https://github.com/o/r/pull/12')).toBe(false)
})

const SPAWN_ENOENT = "sidebar: $.process.run(gh) failed to start: ENOENT: no such file or directory, posix_spawn 'gh'"

test("an ENOENT from a deleted cwd says the cwd is gone, not that gh is missing", () => {
  expect(startFailureText(SPAWN_ENOENT, false, true)).toContain("the session's cwd was deleted")
  expect(startFailureText(SPAWN_ENOENT, false, false)).toContain("the session's cwd was deleted")
})

test('an ENOENT with the cwd there and no gh on PATH says gh is missing', () => {
  expect(startFailureText(SPAWN_ENOENT, true, false)).toContain("gh isn't on Claude Code's PATH")
})

test('any other failure, or an ENOENT neither check explains, is shown as it came', () => {
  expect(startFailureText(SPAWN_ENOENT, true, true)).toBe(SPAWN_ENOENT)
  expect(startFailureText('timed out after 30000ms', false, false)).toBe('timed out after 30000ms')
})

test('gh is looked for in each PATH folder, as gh.exe too on Windows', () => {
  expect(ghCandidates('/opt/homebrew/bin:/usr/bin/')).toEqual(['/opt/homebrew/bin/gh', '/usr/bin/gh'])
  expect(ghCandidates('C:\\Program Files\\GitHub CLI\\;C:\\Windows')).toEqual([
    'C:\\Program Files\\GitHub CLI/gh.exe',
    'C:\\Program Files\\GitHub CLI/gh',
    'C:\\Windows/gh.exe',
    'C:\\Windows/gh',
  ])
  expect(ghCandidates(undefined)).toEqual([])
})
