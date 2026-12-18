import type { PrConversation, PrNote, PrRef, PrThread } from '../types'

// The PR conversation view: a PR's review threads and the people's top-level
// comments, from one GraphQL call. The timeline's deployment events, bot
// comments and comments that open with an HTML marker (<!-- draft-loop -->,
// posted by tooling under a person's account) are left out.

// Review threads oldest first, each with its replies; top-level comments
// newest 100. Counts past those come back as `more*` so the view can say so.
export const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number title url
      comments(last: 100) {
        totalCount
        nodes { author { login __typename } createdAt body url }
      }
      reviewThreads(first: 100) {
        totalCount
        nodes {
          isResolved isOutdated path line originalLine
          comments(first: 100) {
            totalCount
            nodes { author { login __typename } createdAt body url }
          }
        }
      }
    }
  }
}`

export const threadsArgs = (ref: PrRef) => [
  'api', 'graphql',
  '-f', `query=${THREADS_QUERY}`,
  '-f', `owner=${ref.owner}`,
  '-f', `name=${ref.repo}`,
  '-F', `number=${ref.number}`,
]

const PR_URL = /github\.com\/([^/\s]+)\/([^/\s#]+)\/pull\/(\d+)/

// A PR's address from its URL.
export const refFromUrl = (url: string): PrRef | null => {
  const [, owner, repo, number] = PR_URL.exec(url) ?? []
  return owner === undefined || repo === undefined ? null : { owner, repo, number: Number(number) }
}

// What /pr-threads was given: nothing (the branch's PR), a number (in this
// repo), owner/repo#number or a PR URL. undefined for anything else.
export type ThreadsTarget = { kind: 'branch' } | { kind: 'number'; number: number } | { kind: 'ref'; ref: PrRef }

export const parseTarget = (args: string): ThreadsTarget | undefined => {
  const text = args.trim()
  if (text === '') return { kind: 'branch' }
  const num = /^#?(\d+)$/.exec(text)
  if (num !== null) return { kind: 'number', number: Number(num[1]) }
  const [, owner, repo, number] = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(text) ?? []
  if (owner !== undefined && repo !== undefined) return { kind: 'ref', ref: { owner, repo, number: Number(number) } }
  const ref = refFromUrl(text)
  return ref === null ? undefined : { kind: 'ref', ref }
}

// Bots by account type, by GitHub's [bot] suffix, or a body that opens with
// an HTML comment, the marker tooling leaves to find its own comment again.
export const isAutomated = (login: string, typename: string | undefined, body: string) =>
  typename === 'Bot' || login.endsWith('[bot]') || body.trimStart().startsWith('<!--')

// The HTML tags GitHub comments use for layout; their text is kept. The
// view draws markdown, which would show the tags themselves as text.
const LAYOUT_TAGS = /<\/?(?:sub|sup|details|summary|br|p|div|span|kbd)\b[^>]*>/gi

// Markdown as typed, less HTML comments, layout tags and runs of blank lines.
export const cleanBody = (body: string) =>
  body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(LAYOUT_TAGS, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

type RawNote = { author?: { login?: unknown; __typename?: unknown } | null; createdAt?: unknown; body?: unknown; url?: unknown }

const toNote = (raw: RawNote): PrNote | null => {
  if (typeof raw?.body !== 'string' || typeof raw.url !== 'string') return null
  // A deleted account comes back as a null author: GitHub shows it as ghost.
  const login = typeof raw.author?.login === 'string' ? raw.author.login : 'ghost'
  const typename = typeof raw.author?.__typename === 'string' ? raw.author.__typename : undefined
  return {
    author: login,
    isBot: isAutomated(login, typename, raw.body),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    body: cleanBody(raw.body),
    url: raw.url,
  }
}

const notes = (conn: unknown): PrNote[] => {
  const nodes = (conn as { nodes?: unknown } | null)?.nodes
  return Array.isArray(nodes) ? nodes.flatMap(n => toNote(n as RawNote) ?? []) : []
}

const total = (conn: unknown, shown: number) => {
  const n = (conn as { totalCount?: unknown } | null)?.totalCount
  return typeof n === 'number' ? Math.max(0, n - shown) : 0
}

// The GraphQL answer, or null when it isn't one (an error body, no such PR).
// Unresolved threads come first, each group in GitHub's order.
export const parseConversation = (json: string, ref: PrRef, fetchedAt: number): PrConversation | null => {
  let pr: Record<string, unknown> | undefined
  try {
    pr = JSON.parse(json)?.data?.repository?.pullRequest ?? undefined
  } catch {
    return null
  }
  if (pr === undefined || pr === null || typeof pr.number !== 'number') return null

  const rawThreads = (pr.reviewThreads as { nodes?: unknown } | undefined)?.nodes
  const threads: PrThread[] = (Array.isArray(rawThreads) ? rawThreads : []).flatMap(t => {
    const comments = notes(t?.comments)
    const first = comments[0]
    if (first === undefined) return []
    const line = typeof t.line === 'number' ? t.line : typeof t.originalLine === 'number' ? t.originalLine : undefined
    return [{
      path: typeof t.path === 'string' ? t.path : '',
      line,
      isResolved: t.isResolved === true,
      isOutdated: t.isOutdated === true,
      url: first.url,
      comments,
      moreComments: total(t.comments, comments.length),
    }]
  })
  const all = notes(pr.comments)
  const comments = all.filter(c => !c.isBot)

  return {
    ref,
    title: typeof pr.title === 'string' ? pr.title : '',
    url: typeof pr.url === 'string' ? pr.url : '',
    threads: [...threads.filter(t => !t.isResolved), ...threads.filter(t => t.isResolved)],
    comments,
    hiddenComments: all.length - comments.length,
    olderComments: total(pr.comments, all.length),
    moreThreads: total(pr.reviewThreads, threads.length),
    fetchedAt,
  }
}

// gh's GraphQL errors arrive as JSON on stdout with a non-zero exit; its own
// failures (auth, network) on stderr.
export const graphqlError = (stdout: string, stderr: string) => {
  try {
    const message = JSON.parse(stdout)?.errors?.[0]?.message
    if (typeof message === 'string') return message
  } catch {
    // Not JSON: fall through to stderr.
  }
  return stderr.trim().split('\n')[0] || 'gh api graphql failed'
}

// "path:line", or the path alone for a thread on a whole file or a line that
// no longer exists.
export const threadPlace = (t: PrThread) => (t.line === undefined ? t.path : `${t.path}:${t.line}`)

// The body's lines, at most `max`, and how many were left out.
export const clipLines = (body: string, max: number) => {
  const lines = body === '' ? [] : body.split('\n')
  return { lines: lines.slice(0, max), more: Math.max(0, lines.length - max) }
}

// A body's first line as plain words, for a one-line summary: no heading,
// quote or list marks, emphasis or code ticks.
export const firstLine = (body: string) =>
  (body.split('\n').find(l => l.trim() !== '') ?? '')
    .trim()
    .replace(/^(?:[#>]+|[-*+]|\d+\.)\s+/, '')
    .replace(/\*\*|__|`/g, '')

// "just now", "5m ago", "3h ago", "2d ago", "6w ago".
export const fmtAgo = (iso: string, now: number) => {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const mins = Math.floor((now - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days < 14 ? `${days}d ago` : `${Math.floor(days / 7)}w ago`
}
