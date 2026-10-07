import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMeasureInput, SessionUsage } from 'claude-code'

import type { CiCheck, CiStatus, PrNote, PrRef, PrThread, RateWindow, TaskLine, Usage, Workspace } from '../types'
import {
  ghCandidates,
  hasConflict,
  isNoPrError,
  isNotFoundError,
  isPrCreated,
  notableChecks,
  parseChecks,
  parsePr,
  shouldFetch,
  startFailureText,
  summarize,
} from './ci'
import { FEED_DIR, parseFeed, resolveCache } from './feed'
import { FX_CHECK_MS, FX_URL, cacheAmount, fmtGbp, fmtRateLine, isRateStale, isRecentTry, parseRate, toRate } from './fx'
import { isOwnedBy } from './owner'
import { baseName, homeDir } from './paths'
import { costColor, discounted, parsePricing, recacheCost, toDiscount } from './pricing'
import { elapsedText, isKnownStart } from './session'
import {
  applyTaskCreate,
  applyTaskUpdate,
  applyTodoWrite,
  isTaskDim,
  parseStatusOutput,
  taskColor,
  taskIcon,
  taskMention,
} from './tasks'
import {
  clipLines,
  firstLine,
  fmtAgo,
  graphqlError,
  parseConversation,
  parseTarget,
  refFromUrl,
  threadPlace,
  threadsArgs,
} from './threads'

// A session sidebar: Model, Session, Workspace, CI and Tasks sections in a
// pane docked beside the fullscreen transcript. See README.md for what each
// section needs.

const PANE = 'sidebar'
const PANE_COLUMNS = 40

// The prompt cache TTL isn't exposed to mods: the status line feed carries
// the real one, and without it this session's 1h TTL is assumed.
const CACHE_TTL = '1h'

const usage = atom({ plugin: 'sidebar', key: 'usage' } as const, null)
const lastStep = atom({ plugin: 'sidebar', key: 'lastStep' } as const, null)
const apiMs = atom({ plugin: 'sidebar', key: 'apiMs' } as const, 0)
const workspace = atom({ plugin: 'sidebar', key: 'workspace' } as const, null)
const now = atom({ plugin: 'sidebar', key: 'now' } as const, 0)
const pricing = atom({ plugin: 'sidebar', key: 'pricing' } as const, [])
const todoTasks = atom({ plugin: 'sidebar', key: 'todoTasks' } as const, [])
const todoElsewhere = atom({ plugin: 'sidebar', key: 'todoElsewhere' } as const, 0)
const claudeTasks = atom({ plugin: 'sidebar', key: 'claudeTasks' } as const, [])
const ci = atom({ plugin: 'sidebar', key: 'ci' } as const, null)
const isCiFetching = atom({ plugin: 'sidebar', key: 'isCiFetching' } as const, false)
const isFastMode = atom({ plugin: 'sidebar', key: 'isFastMode' } as const, false)
const feed = atom({ plugin: 'sidebar', key: 'feed' } as const, null)
// A change made in /config this session; null until then, when the module's
// own options (read as it loaded) are the setting.
const discountChange = atom({ plugin: 'sidebar', key: 'discountChange' } as const, null)
const gbpRate = atom({ plugin: 'sidebar', key: 'gbpRate' } as const, null)
const gbpChange = atom({ plugin: 'sidebar', key: 'gbpChange' } as const, null)
const threadsRef = atom({ plugin: 'sidebar', key: 'threadsRef' } as const, null)
const threads = atom({ plugin: 'sidebar', key: 'threads' } as const, null)
const isThreadsFetching = atom({ plugin: 'sidebar', key: 'isThreadsFetching' } as const, false)
const showResolved = atom({ plugin: 'sidebar', key: 'showResolved' } as const, false)

// The PR conversation view: a second pane that takes the whole window, opened
// by /pr-threads or the CI section's button; Escape closes it.
const THREADS_PANE = 'pr-threads'
const CMD_PR_THREADS = 'pr-threads'
// A long comment is cut here; the rest is a press away on GitHub.
const NOTE_MAX_LINES = 40

// statusline-feed.sh rewrites its file whenever the status line updates.
const FEED_POLL_MS = 2000

// How often the CI refresh policy is checked; shouldFetch decides whether
// that tick actually calls gh.
const CI_TICK_MS = 15_000
// Bindable in ~/.claude/keybindings.json as command:ci-refresh,
// command:open-pr and command:pr-threads (README.md suggests ctrl+x r,
// ctrl+x o and ctrl+x c). Function keys
// can't be bound: the keybinding matcher has no names for them.
const CMD_CI_REFRESH = 'ci-refresh'
const CMD_OPEN_PR = 'open-pr'
const CMD_GBP = 'gbp'

const TODO_BIN = '/Users/pthexton/Developer/swift/SwiftTodoManager/.build/release/SwiftTodoManager'
const TODO_TOOL_PREFIX = 'mcp__swift-todo-manager__'
// Outside a git checkout the todo manager needs a branch for the scope; agents
// working in such folders here pass "none".
const NON_GIT_BRANCH = 'none'
// Picks up changes other sessions or agents make to the same scope.
const TODO_POLL_MS = 30_000

// Per-model prices, optional (format in README.md). Missing or unreadable
// means the cache chip shows the rebuild size in tokens and no dollar cost.
const PRICING_FILE = '.claude/state/model-pricing.tsv'

const refreshPricing = async ($: EngineInterface, home: string | undefined) => {
  if (home === undefined) return
  try {
    const rows = parsePricing(await $.fs.read(`${home}/${PRICING_FILE}`))
    await update($, pricing, () => rows)
  } catch {
    // Keep whatever was loaded before.
  }
}

// The USD to GBP rate, kept in $.store so every session shares each fetch,
// with when one was last tried, so a failing fetch isn't retried by every
// session. A failed fetch keeps the saved rate; with none saved, no £ is shown.
const GBP_STORE_KEY = 'gbpRate'
const GBP_TRIED_KEY = 'gbpRateTriedAt'

const refreshGbpRate = async ($: EngineInterface) => {
  const saved = toRate(await $.store.get(GBP_STORE_KEY))
  if (saved !== undefined) await update($, gbpRate, () => saved)
  const at = await $.clock.now()
  if (!isRateStale(saved, at) || isRecentTry(await $.store.get(GBP_TRIED_KEY), at)) return
  try {
    await $.store.set(GBP_TRIED_KEY, at)
    const res = await $.http.fetch(FX_URL)
    const fresh = res.ok ? parseRate(res.text, at) : undefined
    if (fresh === undefined) return
    await $.store.set(GBP_STORE_KEY, fresh)
    await update($, gbpRate, () => fresh)
  } catch {
    // Offline or refused: keep whatever was saved.
  }
}

const toUsage = (u: SessionUsage | SessionMeasureInput, startedAt: number): Usage => ({
  contextPercent: u.context.percent,
  rateLimits: u.rateLimits.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt })),
  costUsd: u.cost?.usd,
  startedAt,
})

// When the session started, epoch ms: the one stored, else the engine's, else
// the mod's first sight of it; 0 while none is known (drawn as '-', and the
// next usage reading tries again).
const sessionStartedAt = async ($: EngineInterface, known: number | undefined) => {
  if (isKnownStart(known)) return known
  try {
    const reported = (await $.session.usage()).startedAt
    if (isKnownStart(reported)) return reported
    return await $.clock.now()
  } catch {
    return 0
  }
}

// The sidebar's state belongs to a session. /clear (and /new, its alias)
// carries the process on under a new one, which starts with that state empty
// and gets no session.start: the model shows "?" and Workspace, CI and the
// session id vanish until a turn ends. The tick sees the missing workspace and
// fills it in again, with the rest session.start would have read.
let isRefilling = false
const refillIfEmpty = async ($: EngineInterface) => {
  if (isRefilling || (await read($, workspace)) !== null) return
  isRefilling = true
  try {
    await refreshTodos($, await refreshWorkspace($))
    if ((await read($, usage)) === null) {
      const u = await $.session.usage()
      const startedAt = await sessionStartedAt($, u.startedAt)
      await update($, usage, () => toUsage(u, startedAt))
    }
    await refreshFeed($)
    await refreshFastMode($)
    $.clock.after(0, () => void refreshCi($, false))
  } catch {
    // Try again on the next tick.
  } finally {
    isRefilling = false
  }
}

const git = async ($: EngineInterface, cwd: string, args: string[]) => {
  try {
    const r = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  } catch {
    return undefined
  }
}

const refreshWorkspace = async ($: EngineInterface) => {
  const cwd = await $.session.cwd()
  const [sessionId, model, root, repo, homeVar, userProfile] = await Promise.all([
    $.session.id(),
    $.session.model(),
    $.session.root(),
    $.session.repo(),
    $.env.get('HOME'),
    $.env.get('USERPROFILE'),
  ])
  const home = homeDir(homeVar, userProfile)
  let branch: string | undefined
  let isWorktree = false
  let commitSha: string | undefined
  if (repo !== null) {
    branch = await git($, cwd, ['branch', '--show-current'])
    commitSha = await git($, cwd, ['rev-parse', 'HEAD'])
    const dirs = await git($, cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
    const [gitDir, commonDir] = (dirs ?? '').split('\n')
    isWorktree = gitDir !== undefined && commonDir !== undefined && gitDir !== commonDir
  }
  const repoName = repo === null ? undefined : baseName(repo.root)
  const projectKey = repoName ?? baseName(cwd) ?? cwd
  const ws: Workspace = {
    sessionId, model, cwd, root, branch, commitSha, isWorktree, repoName, projectKey, isGit: repo !== null, home,
  }
  await update($, workspace, () => ws)
  await refreshPricing($, home)
  return ws
}

// The model alone, without the git calls: cheap enough for the 1s tick, which
// catches a switch no hook announces (the picker, /config, an auto fallback).
const refreshModel = async ($: EngineInterface) => {
  const [model, ws] = await Promise.all([$.session.model(), read($, workspace)])
  if (ws !== null && ws.model !== model) await update($, workspace, () => ({ ...ws, model }))
}

// Inside git the todo manager works out the project (the main checkout's
// folder name) and the current branch itself; outside git it needs both, the
// folder name and NON_GIT_BRANCH. Only this branch's tasks are listed; open
// work on other branches comes back as a count.
const refreshTodos = async ($: EngineInterface, ws: Workspace | null) => {
  if (ws === null) return
  const argv = [TODO_BIN, 'status-lines', '--working-dir', ws.cwd, '--format', 'json']
  argv.push('--branch', 'current', '--hide-status', 'cancelled')
  if (!ws.isGit) argv.push('--project', ws.projectKey, '--git-branch', NON_GIT_BRANCH)
  try {
    const r = await $.process.run(argv, { timeoutMs: 5000 })
    if (r.exitCode !== 0) return
    const { lines, elsewhere } = parseStatusOutput(r.stdout)
    await update($, todoTasks, () => lines)
    await update($, todoElsewhere, () => elsewhere)
  } catch {
    // Binary missing or slow: keep the last list.
  }
}

// Fast mode bills at a higher per-token rate, so turning on gets a toast.
const setFastMode = async ($: EngineInterface, isOn: boolean) => {
  if (isOn === (await read($, isFastMode))) return
  await update($, isFastMode, () => isOn)
  if (isOn) $.ui.toast('⚡ Fast mode is ON: higher per-token cost. /fast turns it off.', { timeoutMs: 10_000 })
}

// The mod API has no fast-mode flag. The status line feed carries the
// session's real state; without a feed, fall back to the `fastMode` setting
// /fast persists (a session-only toggle may never reach settings).
const refreshFastMode = async ($: EngineInterface) => {
  const fromFeed = (await read($, feed))?.isFastMode
  if (fromFeed !== undefined) return setFastMode($, fromFeed)
  try {
    await setFastMode($, (await $.settings.read()).fastMode === true)
  } catch {
    // Settings unreadable: leave it as it was.
  }
}

const refreshFeed = async ($: EngineInterface) => {
  const ws = await read($, workspace)
  if (ws === null || ws.home === undefined) return
  const path = `${ws.home}/${FEED_DIR}/${ws.sessionId}.json`
  let text: string
  let savedAt: number | undefined
  try {
    text = await $.fs.read(path)
  } catch {
    return // No feed (statusline-feed.sh isn't the status line): fallbacks apply.
  }
  try {
    savedAt = (await $.fs.stat(path)).mtimeMs
  } catch {
    savedAt = undefined
  }
  const parsed = parseFeed(text, savedAt)
  if (parsed === null) return
  await update($, feed, () => parsed)
  if (parsed.isFastMode !== undefined) await setFastMode($, parsed.isFastMode)
}

const gh = ($: EngineInterface, cwd: string, args: string[]) =>
  $.process.run(['gh', ...args], { cwd, timeoutMs: 30_000 })

const exists = async ($: EngineInterface, path: string, kind: 'file' | 'dir') => {
  try {
    return (await $.fs.stat(path)).kind === kind
  } catch {
    return false
  }
}

// gh failed to start: check whether the folder or gh itself is missing, so the
// CI section says which (see startFailureText). Only on a failure, never per fetch.
const explainStartFailure = async ($: EngineInterface, message: string, cwd: string) => {
  if (!isNotFoundError(message)) return message
  const isCwdThere = await exists($, cwd, 'dir')
  let isGhOnPath = false
  for (const candidate of ghCandidates(await $.env.get('PATH'))) {
    if (await exists($, candidate, 'file')) {
      isGhOnPath = true
      break
    }
  }
  return startFailureText(message, isCwdThere, isGhOnPath)
}

// Fetches the branch's PR and checks with gh. `force` skips the refresh
// policy (a manual refresh, a PR just created); otherwise shouldFetch decides.
const refreshCi = async ($: EngineInterface, force: boolean): Promise<CiStatus | null> => {
  const ws = await read($, workspace)
  if (ws === null || !ws.isGit || ws.branch === undefined || ws.branch === '') {
    await update($, ci, () => null)
    return null
  }
  const branch = ws.branch
  const commitSha = ws.commitSha ?? ''
  const prev = await read($, ci)
  const at = await $.clock.now()
  if (!force && !shouldFetch(prev, branch, commitSha, at)) return prev
  if (await read($, isCiFetching)) return prev

  await update($, isCiFetching, () => true)
  try {
    const view = await gh($, ws.cwd, ['pr', 'view', '--json', 'number,title,url,createdAt,mergeable'])
    let status: CiStatus
    if (view.exitCode !== 0) {
      status = isNoPrError(view.stderr)
        ? { branch, commitSha, pr: null, checks: [], fetchedAt: at }
        : {
            ...(prev ?? { branch, commitSha, pr: null, checks: [] }),
            fetchedAt: at,
            error: view.stderr.trim().split('\n')[0] ?? 'gh pr view failed',
          }
    } else {
      const pr = parsePr(view.stdout)
      const checks =
        pr === null ? [] : parseChecks((await gh($, ws.cwd, ['pr', 'checks', '--json', 'bucket,name,workflow'])).stdout)
      status = { branch, commitSha, pr, checks, fetchedAt: await $.clock.now() }
    }
    await update($, ci, () => status)
    // Newly conflicting needs attention; the pane keeps showing it after.
    if (status.pr !== null && hasConflict(status.pr) && !hasConflict(prev?.pr)) {
      $.ui.toast(`PR #${status.pr.number} has merge conflicts to resolve`, { timeoutMs: 10_000 })
    }
    return status
  } catch (err) {
    const message = await explainStartFailure($, err instanceof Error ? err.message : String(err), ws.cwd)
    await update($, ci, old => (old === null || old === undefined ? null : { ...old, error: message }))
    return prev
  } finally {
    await update($, isCiFetching, () => false)
  }
}

const ciSummaryText = (status: CiStatus | null) => {
  if (status === null) return 'CI: not a git branch.'
  if (status.error !== undefined) return `CI: ${status.error}`
  if (status.pr === null) return `CI: no PR for ${status.branch}.`
  const s = summarize(status.checks)
  const conflict = hasConflict(status.pr) ? ', merge conflicts' : ''
  return `CI #${status.pr.number}: ${s.pass} pass, ${s.fail} fail, ${s.pending} pending${conflict}`
}

const ciRefreshAction = async ($: EngineInterface) => {
  $.ui.toast('Refreshing CI…', { timeoutMs: 2000 })
  $.ui.toast(ciSummaryText(await refreshCi($, true)))
}

const openPrAction = async ($: EngineInterface) => {
  let status = await read($, ci)
  if (!status?.pr) status = await refreshCi($, true)
  const pr = status?.pr
  if (pr === null || pr === undefined) {
    $.ui.toast(ciSummaryText(status))
    return
  }
  $.ui.toast((await openUrl($, pr.url)) ? `Opening PR #${pr.number}` : `Couldn't open ${pr.url}`)
}

// macOS has `open`; Linux desktops have `xdg-open`; Windows has rundll32's
// URL handler (explorer.exe opens it too, but exits 1 when it succeeds).
const openUrl = async ($: EngineInterface, url: string) => {
  for (const opener of [['open'], ['xdg-open'], ['rundll32', 'url.dll,FileProtocolHandler']]) {
    try {
      if ((await $.process.run([...opener, url], { timeoutMs: 5000 })).exitCode === 0) return true
    } catch {
      // Not this platform's opener: try the next.
    }
  }
  return false
}

// ---- PR conversation view ---------------------------------------------

// Which PR /pr-threads means: the branch's (from CI, fetched if need be), a
// number in this repo, or one named in full. A string says why there's none.
const resolveThreadsRef = async ($: EngineInterface, args: string): Promise<PrRef | string> => {
  const target = parseTarget(args)
  if (target === undefined) return `/${CMD_PR_THREADS} takes a PR number, owner/repo#number or a PR URL.`
  if (target.kind === 'ref') return target.ref
  if (target.kind === 'number') {
    const ws = await read($, workspace)
    if (ws === null || !ws.isGit) return 'Not in a git repo: give owner/repo#number or a PR URL.'
    try {
      const r = await gh($, ws.cwd, ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])
      const [owner, repo] = r.stdout.trim().split('/')
      if (r.exitCode !== 0 || owner === undefined || repo === undefined) {
        return `Couldn't tell this repo's GitHub name: ${r.stderr.trim().split('\n')[0] ?? ''}`
      }
      return { owner, repo, number: target.number }
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  let status = await read($, ci)
  if (!status?.pr) status = await refreshCi($, true)
  const ref = status?.pr ? refFromUrl(status.pr.url) : null
  return ref ?? ciSummaryText(status)
}

const sameRef = (a: PrRef | null | undefined, b: PrRef | null | undefined) =>
  a != null && b != null && a.owner === b.owner && a.repo === b.repo && a.number === b.number

const refreshThreads = async ($: EngineInterface) => {
  const ref = await read($, threadsRef)
  if (ref === null || (await read($, isThreadsFetching))) return
  await update($, isThreadsFetching, () => true)
  try {
    const cwd = (await read($, workspace))?.cwd ?? (await $.session.cwd())
    const r = await gh($, cwd, threadsArgs(ref))
    const fresh = r.exitCode === 0 ? parseConversation(r.stdout, ref, await $.clock.now()) : null
    const error = fresh === null ? graphqlError(r.stdout, r.stderr) : undefined
    await update($, threads, old => {
      if (fresh !== null) return fresh
      // Keep the last good fetch of this PR, marked; another PR's is no use.
      return sameRef(old?.ref, ref) && old ? { ...old, error } : null
    })
    if (fresh === null) $.ui.toast(`PR #${ref.number} threads: ${error}`)
  } catch (err) {
    $.ui.toast(`PR #${ref.number} threads: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, isThreadsFetching, () => false)
  }
}

const threadsTitle = (ref: PrRef) => `PR #${ref.number} conversation`

// The sidebar's button can't open the view full window: the click hands the
// sidebar the keys, and the terminal seats a pane full only when the prompt
// holds them, so it docks as a tab. Typed at the prompt (or the chord) it
// goes full, so the button puts the command in the prompt box instead.
const conversationPress = async ($: EngineInterface) => {
  const filled = await $.prompt.fill({ text: `/${CMD_PR_THREADS}` })
  if (filled.isFilled) {
    $.ui.toast(`Esc, then Enter, opens the PR conversation full window (or [Ctrl]+x c from the prompt)`, {
      timeoutMs: 8000,
    })
    return
  }
  // No box to fill (a dialog is up): open it docked rather than not at all.
  const problem = await openThreads($, '')
  if (problem !== undefined) $.ui.toast(problem)
}

// The click leaves the keys with the sidebar, hence the Esc hint.
const taskPress = async ($: EngineInterface, title: string) => {
  const text = taskMention(title, await $.prompt.read())
  const { isFilled } = await $.prompt.fill({ text, mode: 'insert' })
  $.ui.toast(isFilled ? 'Task added to your prompt. Esc to carry on typing' : "Couldn't add the task: no prompt box is free")
}

const openThreads = async ($: EngineInterface, args: string) => {
  const ref = await resolveThreadsRef($, args)
  if (typeof ref === 'string') return ref
  if (!sameRef(await read($, threadsRef), ref)) {
    await update($, threadsRef, () => ref)
    await update($, threads, () => null)
    await update($, showResolved, () => false)
  }
  const opened = await $.ui.open({
    id: THREADS_PANE,
    title: threadsTitle(ref),
    placement: 'full',
    focus: true,
    closeOnEscape: true,
  })
  $.clock.after(0, () => void refreshThreads($))
  return opened.isPlaced ? undefined : `PR conversation not placed: ${opened.reason}`
}

// ---- formatting ---------------------------------------------------------

const barColor = (pct: number) => (pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'green')

// 9 -> "9%", 7.5 -> "7.5%".
const fmtPercent = (pct: number) => `${Number(pct.toFixed(2))}%`

const fmtDuration = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  let out = ''
  if (d > 0) out += `${d}d `
  if (d > 0 || h > 0) out += `${h}h `
  if (d > 0 || h > 0 || m > 0) out += `${m}m `
  return `${out}${s}s`
}

const fmtRemaining = (resetsAt: string | undefined, at: number) => {
  if (resetsAt === undefined) return '-'
  const secs = Math.floor((Date.parse(resetsAt) - at) / 1000)
  if (!(secs > 0)) return '0:00'
  return `${Math.floor(secs / 3600)}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}`
}

const fmtTokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)

const shortPath = (p: string, home: string | undefined, max: number) => {
  const tilde = home !== undefined && p.startsWith(home) ? `~${p.slice(home.length)}` : p
  return tilde.length > max ? `…${tilde.slice(-(max - 1))}` : tilde
}

const effortColor = (effort: string) =>
  ({ max: 'magenta', xhigh: 'magenta', high: 'cyan', medium: 'blue', low: 'gray' })[effort] ?? 'white'

const windowLabel = (kind: string) => ({ five_hour: '5h', seven_day: '7d' })[kind] ?? kind

// ---- hooks --------------------------------------------------------------

export const register: Register = (on, options) => {
  const discountOption = toDiscount(options.discountPercent)
  const gbpOption = options.showGbp === true

  // The discount and GBP rate (£) rows in /config: show a change at once, whether
  // or not the engine reloads the module with the new options.
  on('config.set', async ($, e, next) => {
    const set = await next(e)
    const isOurs = set.deny === undefined && isOwnedBy(e.provider.plugin, 'sidebar')
    if (isOurs && e.key.endsWith('.discountPercent')) {
      await update($, discountChange, () => toDiscount(set.value))
    }
    if (isOurs && e.key.endsWith('.showGbp')) {
      const isOn = set.value === true
      await update($, gbpChange, () => isOn)
      if (isOn) await refreshGbpRate($)
    }

    return set
  })

  on('session.start', async ($, e, next) => {
    // The £ rate first, off the start-up path, so nothing below holds it up
    // or stops it; then hourly, so a session left open picks up the day's
    // new rate. Nothing is fetched while GBP rate (£) is off.
    const refreshGbpIfOn = async () => {
      if ((await read($, gbpChange)) ?? gbpOption) await refreshGbpRate($)
    }
    $.clock.after(0, () => void refreshGbpIfOn())
    $.clock.every(FX_CHECK_MS, () => void refreshGbpIfOn())

    await $.command.register({ name: 'sidebar', description: 'Show or hide the session sidebar pane' })
    await $.command.register({ name: CMD_GBP, description: 'Show or hide £ beside $ costs in the sidebar' })

    const u = await $.session.usage()
    const startedAt = await sessionStartedAt($, u.startedAt)
    await update($, usage, () => toUsage(u, startedAt))
    const tick = async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
      await refreshModel($)
    }
    await tick()
    await refreshTodos($, await refreshWorkspace($))
    await refreshFeed($)
    await refreshFastMode($)

    // Drives the elapsed time and the cache countdown between events.
    $.clock.every(1000, () => void tick().then(() => refillIfEmpty($)))
    $.clock.every(FEED_POLL_MS, () => void refreshFeed($))
    $.clock.every(TODO_POLL_MS, () => void read($, workspace).then(ws => refreshTodos($, ws)))

    // CI: first fetch off the start-up path (gh takes a second or two), then
    // the refresh policy on every tick.
    await $.command.register({ name: CMD_CI_REFRESH, description: 'Refresh the sidebar CI status now (ctrl+x r)' })
    await $.command.register({ name: CMD_OPEN_PR, description: "Open this branch's PR in the browser (ctrl+x o)" })
    await $.command.register({
      name: CMD_PR_THREADS,
      description: "Show the PR's review threads and people's comments, full window (ctrl+x c) [number | owner/repo#n | url]",
    })
    $.clock.after(0, () => void refreshCi($, false))
    $.clock.every(CI_TICK_MS, () => void refreshCi($, false))

    void $.ui.open({ id: PANE, title: 'Session', columns: PANE_COLUMNS })

    return next(e)
  })

  // /sidebar toggles the pane: the one way to close it, since the close mark
  // is ignored (below).
  on('command.run', { command: 'sidebar' }, async $ => {
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'Sidebar closed. /sidebar opens it again.' }
    }
    const opened = await $.ui.open({ id: PANE, title: 'Session', columns: PANE_COLUMNS })

    return { text: opened.isPlaced ? 'Sidebar opened.' : `Sidebar not placed: ${opened.reason}` }
  })

  // /gbp flips the GBP rate (£) setting, saved as if changed in /config. This
  // plugin's own config.set hook doesn't see its own change, so the pane is
  // told here.
  on('command.run', { command: CMD_GBP }, async $ => {
    const isOn = !((await read($, gbpChange)) ?? gbpOption)
    // Where there's no /config to save to (claude -p), there's no row: say so
    // plainly. Any other refusal gives its own reason.
    let deny: string | undefined
    try {
      // The owner can carry a source: `claude --plugin-dir` lists sidebar@inline.
      const row = (await $.config.list()).find(r => isOwnedBy(r.provider.plugin, 'sidebar') && r.key.endsWith('.showGbp'))
      if (row === undefined) return { text: "£ not changed: the setting can't be saved here (claude -p has no /config)." }
      deny = (await $.config.set({ key: row.key, value: isOn })).deny
    } catch (err) {
      deny = err instanceof Error ? err.message : String(err)
    }
    if (deny !== undefined) return { text: `£ not changed: ${deny}` }
    await update($, gbpChange, () => isOn)
    if (!isOn) return { text: `£ off. /${CMD_GBP} turns it on.` }
    await refreshGbpRate($)
    const fx = await read($, gbpRate)

    return {
      text: fx === null
        ? `£ on. £ rate not fetched yet. /${CMD_GBP} turns it off.`
        : `£ on. ${fmtRateLine(fx)}. /${CMD_GBP} turns it off.`,
    }
  })

  // ctrl+x r / ctrl+x o (and the pane's buttons). Answering with no text means a key
  // press adds nothing to the conversation; the toast is the feedback.
  on('command.run', { command: CMD_CI_REFRESH }, async $ => {
    await ciRefreshAction($)

    return {}
  })

  // The built-in /fast: re-read the setting as soon as it has toggled.
  on('command.run', { command: 'fast' }, async ($, e, next) => {
    const ran = await next(e)
    await refreshFastMode($)

    return ran
  })

  // The built-in /model: show the new model as soon as the command returns.
  on('command.run', { command: 'model' }, async ($, e, next) => {
    const ran = await next(e)
    await refreshModel($)

    return ran
  })

  on('command.run', { command: CMD_OPEN_PR }, async $ => {
    await openPrAction($)

    return {}
  })

  on('command.run', { command: CMD_PR_THREADS }, async ($, e) => {
    const problem = await openThreads($, e.args)

    return problem === undefined ? {} : { text: problem }
  })

  // A stray click on the pane's close mark (or its close key) keeps it open.
  // Answering without next() refuses the close; the plugin's own close and an
  // unload still go through.
  on('ui.close', ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') return { value: undefined }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const startedAt = await sessionStartedAt($, (await read($, usage))?.startedAt)
    await update($, usage, () => toUsage(e, startedAt))

    return next(e)
  })

  // Every main-loop model request: time it for "api", and keep its token
  // footprint and effort for the cache and effort chips.
  on('turn.step', async function* ($, e, next) {
    const startedAt = await $.clock.now()
    const result = yield* next(e)
    if (e.agentId !== undefined) return result

    const at = await $.clock.now()
    await update($, apiMs, ms => ms + (at - startedAt))
    if (result.usage !== null) {
      const u = result.usage
      const contextTokens =
        u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens
      const effort = e.effort === undefined ? undefined : String(e.effort)
      await update($, lastStep, () => ({ at, contextTokens, effort, model: u.model }))
    }

    return result
  })

  // Branch, model and cwd can all move during a turn.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await refreshTodos($, await refreshWorkspace($))
      await refreshFastMode($)
      // A commit or branch switch this turn is a reason to fetch; off the
      // turn's end so gh never delays it.
      $.clock.after(0, () => void refreshCi($, false))
    }

    return next(e)
  })

  // A PR Claude just opened: fetch at once rather than wait for the no-PR poll.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true && isPrCreated(e.command, ran.result.stdout)) {
      $.clock.after(0, () => void refreshCi($, true))
    }

    return ran
  })

  // Any swift-todo-manager call may have changed the list: re-read it as soon
  // as the call lands, rather than at the end of the turn.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (String(e.tool).startsWith(TODO_TOOL_PREFIX) && ran.deny === undefined) {
      await refreshTodos($, await read($, workspace))
    }

    return ran
  })

  // Claude's own task tools, main loop only (a subagent's list is its own).
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && ran.deny === undefined && ran.isError !== true) {
      await update($, claudeTasks, () => applyTodoWrite(e.todos))
    }

    return ran
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && ran.deny === undefined && ran.isError !== true) {
      const { id, subject } = ran.result.task
      await update($, claudeTasks, list => applyTaskCreate(list, id, subject))
    }

    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && ran.deny === undefined && ran.isError !== true && ran.result.success) {
      await update($, claudeTasks, list => applyTaskUpdate(list, e))
    }

    return ran
  })

  // The PR conversation view, full window: a fixed header, then open threads
  // in full, resolved ones as a line each (or in full, toggled), then the
  // people's top-level comments, all in one scroller.
  on('ui.render', { component: 'Pane', requestId: THREADS_PANE }, async ($, e) => {
    const { Box, Button, Markdown, Text } = $.ui.resolve(e)
    const [ref, convo, isFetching, isResolvedShown, at] = await Promise.all([
      read($, threadsRef),
      read($, threads),
      read($, isThreadsFetching),
      read($, showResolved),
      read($, now),
    ])
    if (ref === null) return <Text dimColor>/{CMD_PR_THREADS} picks a PR.</Text>

    const Heading = ({ color, children }: { color: string; children: string }) => (
      <Text bold color={color}>── {children} ──</Text>
    )

    const Note = ({ note }: { note: PrNote }) => {
      const { lines, more } = clipLines(note.body, NOTE_MAX_LINES)
      return (
        <Box flexDirection="column" paddingLeft={2}>
          <Text>
            <Text bold color="cyan">{note.author}</Text>
            <Text dimColor> {fmtAgo(note.createdAt, at)}</Text>
          </Text>
          {/* The body sits level with its author, not indented under it:
              Markdown sizes a wide table from the pane's width, whatever box
              holds it, so a table indented further than this runs into the
              scroller's gutter and its right edge wraps. */}
          <Box flexDirection="column">
            {lines.length === 0 ? <Text dimColor>(no text)</Text> : <Markdown text={lines.join('\n')} />}
            {more > 0 && <Text dimColor>… {more} more lines on GitHub</Text>}
          </Box>
        </Box>
      )
    }

    const OpenLink = ({ id, url }: { id: string; url: string }) => (
      <Button key={id} label="open" dimColor onPress={() => void openUrl($, url)} />
    )

    const ThreadFull = ({ t, i }: { t: PrThread; i: number }) => (
      <Box flexDirection="column" marginTop={1}>
        <Box flexDirection="row" gap={1}>
          <Text bold color={t.isResolved ? 'green' : 'yellow'} wrap="truncate-start">
            {t.isResolved ? '✓' : '●'} {threadPlace(t)}
          </Text>
          {t.isOutdated && <Text dimColor>(outdated)</Text>}
          <OpenLink id={`thread-${i}`} url={t.url} />
        </Box>
        {t.comments.map(c => <Note note={c} />)}
        {t.moreComments > 0 && <Text dimColor>  … {t.moreComments} more replies on GitHub</Text>}
      </Box>
    )

    const ThreadLine = ({ t }: { t: PrThread }) => {
      const head = t.comments[0]
      return (
        <Text wrap="truncate-end">
          <Text color="green">✓ </Text>
          {threadPlace(t)}
          {head !== undefined && <Text dimColor>  {head.author}: {firstLine(head.body)}</Text>}
        </Text>
      )
    }

    const header = (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end">
          <Text dimColor>{ref.owner}/{ref.repo} #{ref.number}</Text> {convo?.title ?? ''}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Button key="threads-refresh" label="refresh" hotkey="r" onPress={() => void refreshThreads($)} />
          <Button
            key="threads-resolved"
            label={isResolvedShown ? 'collapse resolved' : 'expand resolved'}
            hotkey="e"
            onPress={() => void update($, showResolved, v => !v)}
          />
          <Button
            key="threads-open-pr"
            label="open PR"
            hotkey="o"
            onPress={() => void openUrl($, convo?.url || `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`)}
          />
          <Button key="threads-close" label="close" hotkey="q" onPress={() => void $.ui.close({ id: THREADS_PANE })} />
        </Box>
        <Text dimColor>
          {isFetching ? 'fetching…' : convo === null ? '' : `fetched ${fmtAgo(new Date(convo.fetchedAt).toISOString(), at)}`}
          {'  '}r refresh · e expand resolved · o open PR · q or Esc close
        </Text>
        {convo?.error !== undefined && <Text color="red" wrap="wrap">! {convo.error}</Text>}
      </Box>
    )

    if (convo === null) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{isFetching ? 'Fetching review threads and comments…' : 'Nothing fetched yet: press refresh.'}</Text>
        </Box>
      )
    }

    const open = convo.threads.filter(t => !t.isResolved)
    const resolved = convo.threads.filter(t => t.isResolved)
    const hidden = convo.hiddenComments
    const counts = [
      `${open.length} open thread${open.length === 1 ? '' : 's'}`,
      `${resolved.length} resolved`,
      `${convo.comments.length} comment${convo.comments.length === 1 ? '' : 's'}`,
      ...(hidden > 0 ? [`${hidden} automated hidden`] : []),
    ].join(' · ')

    return (
      <Box flexDirection="column">
        {header}
        <Text dimColor>{counts}</Text>
        <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
          <Heading color="yellow">{`Open threads (${open.length})`}</Heading>
          {open.length === 0 && <Text dimColor>No open review threads.</Text>}
          {open.map((t, i) => <ThreadFull t={t} i={i} />)}

          <Text> </Text>
          <Heading color="green">{`Resolved (${resolved.length})`}</Heading>
          {resolved.length === 0 && <Text dimColor>None.</Text>}
          {isResolvedShown
            ? resolved.map((t, i) => <ThreadFull t={t} i={open.length + i} />)
            : resolved.map(t => <ThreadLine t={t} />)}
          {convo.moreThreads > 0 && <Text dimColor>… {convo.moreThreads} more threads on GitHub</Text>}

          <Text> </Text>
          <Heading color="blue">{`Comments (${convo.comments.length})`}</Heading>
          {convo.olderComments > 0 && <Text dimColor>… {convo.olderComments} older comments not fetched</Text>}
          {convo.comments.length === 0 && <Text dimColor>No comments from people.</Text>}
          {convo.comments.map((c, i) => (
            <Box flexDirection="column" marginTop={1}>
              <Box flexDirection="row" gap={1}>
                <Text bold color="blue">◆</Text>
                <OpenLink id={`comment-${i}`} url={c.url} />
              </Box>
              <Note note={c} />
            </Box>
          ))}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const [u, step, api, ws, at, prices, todos, claude, ciStatus, isFetching, isFast, fed, elsewhere, changed, fx, gbpChanged] =
      await Promise.all([
      read($, usage),
      read($, lastStep),
      read($, apiMs),
      read($, workspace),
      read($, now),
      read($, pricing),
      read($, todoTasks),
      read($, claudeTasks),
      read($, ci),
      read($, isCiFetching),
      read($, isFastMode),
      read($, feed),
      read($, todoElsewhere),
      read($, discountChange),
      read($, gbpRate),
      read($, gbpChange),
    ])
    const discount = changed ?? discountOption
    const isGbp = gbpChanged ?? gbpOption
    // The rate to show £ at; undefined when GBP rate (£) is off or none is fetched.
    const rate = isGbp ? fx?.rate : undefined
    // £ after a $ figure, starred like it when the discount is off it.
    const Gbp = ({ usd, isDiscounted = false }: { usd: number; isDiscounted?: boolean }) =>
      rate === undefined ? null : (
        <Text>
          <Text color="yellow"> {fmtGbp(usd, rate)}</Text>
          {isDiscounted && <Text dimColor>*</Text>}
        </Text>
      )
    const listCost = u?.costUsd ?? 0
    const home = ws?.home
    const effort = fed?.effort ?? step?.effort
    const pathWidth = Math.max(16, e.props.bodyColumns - 6)

    const Bar = ({ pct, width }: { pct: number; width: number }) => {
      const filled = Math.min(width, Math.floor((pct * width) / 100))
      return (
        <Text>
          <Text color={barColor(pct)}>{'█'.repeat(filled)}{'░'.repeat(width - filled)}</Text> {Math.round(pct)}%
        </Text>
      )
    }

    const Heading = ({ color, children }: { color: string; children: string }) => (
      <Text bold color={color}>── {children} ──</Text>
    )

    const cacheChip = () => {
      const view = resolveCache(fed, step, CACHE_TTL)
      const model = step?.model ?? ws?.model
      if (view === null || model === undefined) return null
      const { tokens, ttl } = view
      const left = view.expiresAt - at
      const toks = fmtTokens(tokens)
      const listPrice = recacheCost(prices, model, tokens, ttl, isFast)
      const cost = listPrice === undefined ? undefined : discounted(listPrice, discount)
      const label = left > 0 ? `cache warm ${Math.floor(left / 60000)}m ↻` : 'cache cold ↻'
      const amount = cacheAmount({
        cost,
        isDiscounted: discount > 0,
        toks,
        rate,
        room: e.props.bodyColumns - label.length,
      })
      return left > 0 ? (
        <Text>
          <Text dimColor>cache </Text>
          <Text color="green">warm</Text> <Text dimColor>{Math.floor(left / 60000)}m</Text>{' '}
          <Text color={cost === undefined ? 'gray' : costColor(cost)}>↻{amount}</Text>
        </Text>
      ) : (
        <Text>
          <Text dimColor>cache </Text>
          <Text color="red">cold ↻{amount}</Text>
        </Text>
      )
    }

    // A Button around a Box, so a long title is cut to the pane, not wrapped.
    const taskRow = (list: string) => (t: TaskLine) => (
      <Button key={`${list}-task-${t.id}`} plain onPress={() => taskPress($, t.title)}>
        <Box>
          <Text wrap="truncate-end" color={taskColor(t.status)} dimColor={isTaskDim(t.status)}>
            {taskIcon(t.status)} {t.title}
          </Text>
        </Box>
      </Button>
    )

    const checkRow = (c: CiCheck) => (
      <Text wrap="truncate-end">
        {'  '}
        <Text color={c.bucket === 'fail' ? 'red' : 'yellow'}>{c.bucket === 'fail' ? '✗' : '◔'}</Text> {c.name}
        {c.workflow !== undefined && c.workflow !== c.name && <Text dimColor> ({c.workflow})</Text>}
      </Text>
    )

    const ciSection = () => {
      if (ciStatus === null || ciStatus.pr === null) return null
      const pr = ciStatus.pr
      const s = summarize(ciStatus.checks)
      return (
        <Box flexDirection="column">
          <Text> </Text>
          <Heading color="green">CI</Heading>
          <Text wrap="truncate-end">
            <Text dimColor>#{pr.number}</Text> {pr.title}
          </Text>
          <Text>
            {s.pass > 0 && <Text color="green">✓ {s.pass}  </Text>}
            {s.fail > 0 && <Text color="red">✗ {s.fail}  </Text>}
            {s.pending > 0 && <Text color="yellow">◔ {s.pending}  </Text>}
            {s.cancel > 0 && <Text color="yellow">⊘ {s.cancel}  </Text>}
            {s.skip > 0 && <Text dimColor>⊝ {s.skip}</Text>}
            {ciStatus.checks.length === 0 && <Text dimColor>no checks yet</Text>}
          </Text>
          {hasConflict(pr) && (
            <Text bold color="red" wrap="truncate-end">
              ✗ merge conflicts: resolve to merge
            </Text>
          )}
          {pr.mergeable === 'MERGEABLE' && <Text dimColor>✓ no merge conflicts</Text>}
          {pr.mergeable === 'UNKNOWN' && <Text dimColor>◔ checking for merge conflicts</Text>}
          {notableChecks(ciStatus.checks).map(checkRow)}
          {ciStatus.error !== undefined && (
            <Text color="red" wrap="wrap">! {ciStatus.error}</Text>
          )}
          <Text dimColor>
            {isFetching ? 'refreshing…' : `checked ${fmtDuration(at - ciStatus.fetchedAt)} ago`}
          </Text>
          <Box flexDirection="row">
            <Button key="ci-refresh" label="refresh" onPress={() => void ciRefreshAction($)} />
            <Text> </Text>
            <Button key="open-pr" label="open PR" onPress={() => void openPrAction($)} />
          </Box>
          <Box flexDirection="row">
            <Button
              key="pr-threads"
              label="conversation"
              onPress={() => void conversationPress($)}
            />
          </Box>
          <Text dimColor>[Ctrl]+x r - refresh</Text>
          <Text dimColor>[Ctrl]+x o - open PR</Text>
          <Text dimColor>[Ctrl]+x c - conversation</Text>
        </Box>
      )
    }

    const rateRow = (r: RateWindow) => (
      <Text>
        <Text dimColor>{windowLabel(r.kind).padEnd(5)}</Text>
        <Bar pct={r.percentUsed} width={12} /> <Text dimColor>{fmtRemaining(r.resetsAt, at)}</Text>
      </Text>
    )

    return (
      <Box flexDirection="column">
        <Heading color="magenta">Model</Heading>
        <Text color="cyan">{ws?.model ?? step?.model ?? '?'}</Text>
        {isFast && (
          <Text bold color="red" wrap="truncate-end">
            ⚡ FAST MODE ON: /fast to turn off
          </Text>
        )}
        <Text>
          <Text dimColor>ctx  </Text>
          <Bar pct={u?.contextPercent ?? 0} width={12} />
        </Text>
        {(u?.rateLimits ?? []).map(rateRow)}
        {cacheChip()}

        <Text> </Text>
        <Heading color="yellow">Session</Heading>
        <Text>
          <Text dimColor>cost  </Text>
          <Text color="yellow">${discounted(listCost, discount).toFixed(2)}</Text>
          {discount > 0 && <Text dimColor>*</Text>}
          <Gbp usd={discounted(listCost, discount)} isDiscounted={discount > 0} />
        </Text>
        <Text>
          <Text dimColor>time  </Text>
          {elapsedText(isKnownStart(fed?.startedAt) ? fed.startedAt : u?.startedAt, at, fmtDuration)}
        </Text>
        <Text>
          <Text dimColor>api   </Text>
          {fmtDuration(fed?.apiDurationMs ?? api)}
        </Text>
        {effort !== undefined && (
          <Text>
            <Text dimColor>eff   </Text>
            <Text color={effortColor(effort)}>{effort}</Text>
            {isFast && <Text color="yellow"> ⚡</Text>}
          </Text>
        )}
        {ws !== null && (
          <Box flexDirection="column">
            <Box flexDirection="row">
              <Text dimColor>sid   </Text>
              <Button
                key="copy-sid"
                label="copy"
                onPress={press => void $.ui.copy({ text: ws.sessionId, surface: press.surface })}
              />
            </Box>
            <Text wrap="truncate-end">{ws.sessionId}</Text>
          </Box>
        )}

        {ws !== null && (
          <Box flexDirection="column">
            <Text> </Text>
            <Heading color="blue">Workspace</Heading>
            {ws.repoName !== undefined && (
              <Text>
                <Text dimColor>repo  </Text>
                {ws.repoName}
                {ws.isWorktree && <Text dimColor> (wt)</Text>}
              </Text>
            )}
            <Text>
              <Text dimColor>cwd   </Text>
              {shortPath(ws.cwd, home, pathWidth)}
            </Text>
            {ws.root !== ws.cwd && (
              <Text>
                <Text dimColor>proj  </Text>
                {shortPath(ws.root, home, pathWidth)}
              </Text>
            )}
            {ws.branch !== undefined && ws.branch !== '' && (
              <Text>
                <Text dimColor>br    </Text>
                {ws.branch}
              </Text>
            )}
            {(fed?.addedDirs.length ?? 0) > 0 && <Text dimColor>added:</Text>}
            {(fed?.addedDirs ?? []).map(d => (
              <Text wrap="truncate-start">  {shortPath(d, home, e.props.bodyColumns - 2)}</Text>
            ))}
          </Box>
        )}

        {ciSection()}

        {(todos.length > 0 || claude.length > 0 || elsewhere > 0) && (
          <Box flexDirection="column">
            <Text> </Text>
            <Heading color="cyan">Tasks</Heading>
            {todos.map(taskRow('todo'))}
            {elsewhere > 0 && <Text dimColor>+{elsewhere} on other branches</Text>}
            {todos.length > 0 && claude.length > 0 && <Text dimColor>claude:</Text>}
            {claude.map(taskRow('claude'))}
          </Box>
        )}

        {(discount > 0 || isGbp) && (
          <Box flexDirection="column">
            <Text> </Text>
            <Heading color="yellow">Cost</Heading>
            {discount > 0 && (
              <Box flexDirection="column">
                <Text wrap="truncate-end">* {fmtPercent(discount)} discount off list prices</Text>
                <Text>
                  <Text dimColor>list  </Text>${listCost.toFixed(2)}
                  <Gbp usd={listCost} />
                </Text>
                <Text dimColor wrap="wrap">Change it in /config: Billing discount (%)</Text>
              </Box>
            )}
            {isGbp && (
              <Text dimColor wrap="wrap">
                {fx === null ? '£ rate not fetched yet' : fmtRateLine(fx)}
              </Text>
            )}
          </Box>
        )}
      </Box>
    )
  })
}
