export type RateWindow = { kind: string; percentUsed: number; resetsAt?: string }

// What session.measure / $.session.usage() last reported.
export type Usage = {
  contextPercent?: number
  rateLimits: RateWindow[]
  costUsd?: number
  startedAt: number
}

// The main loop's most recent model response, for the prompt-cache chip.
export type LastStep = {
  at: number
  // Tokens the next request re-sends (and re-writes if the cache went cold).
  contextTokens: number
  effort?: string
  model: string
}

// One row of ~/.claude/state/model-pricing.tsv, USD per million tokens.
// fastInput is absent for a model with no fast mode.
export type Price = { id: string; input: number; write5m: number; write1h: number; fastInput?: number }

// One row of the Tasks section, from either source. Status is the source's
// own word: pending, in_progress, completed, blocked, cancelled.
export type TaskLine = { id: string; title: string; status: string }

// What statusline-feed.sh saved from the status line's JSON for this session:
// the facts the mod API doesn't expose. Each is absent when the JSON had none.
export type Feed = {
  isFastMode?: boolean
  cacheTtl?: '5m' | '1h'
  isCacheWarm?: boolean
  // Epoch milliseconds.
  cacheExpiresAt?: number
  recacheTokens?: number
  effort?: string
  // The session's API time, resumed sessions included.
  apiDurationMs?: number
  // When the session started, epoch ms, resumed sessions included.
  startedAt?: number
  addedDirs: string[]
}

// gh pr checks' bucket: pass, fail, pending, skipping, cancel.
export type CiCheck = { bucket: string; name: string; workflow?: string }

export type CiPr = {
  number: number
  title: string
  url: string
  createdAt?: string
  // gh's mergeable: MERGEABLE, CONFLICTING, or UNKNOWN while GitHub works it out.
  mergeable?: string
}

// The branch's PR and its checks, fetched straight from gh by the mod.
export type CiStatus = {
  branch: string
  commitSha: string
  pr: CiPr | null
  checks: CiCheck[]
  fetchedAt: number
  // Set when the last fetch failed (auth, network); the data is the last good one.
  error?: string
}

// A PR on GitHub, by owner, repo and number.
export type PrRef = { owner: string; repo: string; number: number }

// One comment, in a review thread or on the conversation tab. `isBot` is a
// bot account or a body that opens with an HTML marker (tooling's own).
export type PrNote = { author: string; isBot: boolean; createdAt: string; body: string; url: string }

export type PrThread = {
  path: string
  // Absent for a comment on a whole file.
  line?: number
  isResolved: boolean
  isOutdated: boolean
  // The thread's first comment, where it opens on GitHub.
  url: string
  comments: PrNote[]
  // Replies past the first 100.
  moreComments: number
}

// The PR conversation view: review threads, unresolved first, and the
// people's top-level comments, bots and marked comments left out.
export type PrConversation = {
  ref: PrRef
  title: string
  url: string
  threads: PrThread[]
  comments: PrNote[]
  // Automated top-level comments left out.
  hiddenComments: number
  // Top-level comments older than the newest 100, not fetched.
  olderComments: number
  // Review threads past the first 100, not fetched.
  moreThreads: number
  fetchedAt: number
  // Set when the last fetch failed; the rest is the last good one.
  error?: string
}

export type Workspace = {
  sessionId: string
  model: string
  cwd: string
  root: string
  branch?: string
  commitSha?: string
  isWorktree: boolean
  repoName?: string
  // The main repo's name in a git checkout or worktree, else the folder's
  // name: the swift-todo-manager project key the sidebar passes outside git
  // (inside git the todo manager works it out itself).
  projectKey: string
  isGit: boolean
  home?: string
}

// USD to GBP, from the ECB's daily rate: `date` is the rate's own day,
// `fetchedAt` when it was fetched (epoch ms).
export type GbpRate = {
  rate: number
  date: string
  fetchedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    sidebar: {
      usage: Usage | null
      lastStep: LastStep | null
      apiMs: number
      workspace: Workspace | null
      pricing: Price[]
      todoTasks: TaskLine[]
      todoElsewhere: number
      claudeTasks: TaskLine[]
      ci: CiStatus | null
      isCiFetching: boolean
      isFastMode: boolean
      feed: Feed | null
      // The billing discount, percent, once changed in /config this session.
      discountChange: number | null
      // The USD to GBP rate in use; null until one is fetched or read back.
      gbpRate: GbpRate | null
      // The GBP rate (£) setting, once changed in /config this session.
      gbpChange: boolean | null
      // The PR conversation view: which PR, what was fetched, whether a fetch
      // is running and whether resolved threads are drawn in full.
      threadsRef: PrRef | null
      threads: PrConversation | null
      isThreadsFetching: boolean
      showResolved: boolean
      now: number
    }
  }
}
