# claude-sidebar-mod

A Claude Code plugin marketplace with three plugins, installed separately:

- **sidebar**: a pane docked beside the transcript that shows the session's model, usage, workspace, CI and tasks. It replaces a multi-line status line, so the prompt box stays in one place.
- **pr-overview**: `/pr-overview` lists the open PRs in the current repo that you're involved in, marks the ones with activity you haven't seen, and opens one in the browser. See [PR overview](#pr-overview).
- **rose-pine**: [Rosé Pine](https://rosepinetheme.com/) colour themes for Claude Code itself. See [Rosé Pine themes](#rosé-pine-themes).

The rest of this page is about the sidebar until those sections. What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

It's built on Claude Code's function-hooks plugin API, which is early access and may change between releases.

## Install

At a Claude Code prompt:

```
/plugin install sidebar --marketplace pthexton/claude-sidebar-mod
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a local clone instead:

```
git clone https://github.com/pthexton/claude-sidebar-mod.git
claude plugin marketplace add /path/to/claude-sidebar-mod
claude plugin install sidebar@pt-mods --scope user
```

A marketplace added from a folder is read from that folder, so edits there reach new sessions without reinstalling (`/reload-plugins` for running ones).

## Required setup

The sidebar only docks beside the transcript in the **fullscreen** layout. Add to `~/.claude/settings.json`:

```json
{ "tui": "fullscreen" }
```

(or run `/tui` and pick fullscreen). The pane opens by itself at 144 terminal columns or wider. Below that, run `/sidebar` to open it (from 110 columns). Drag its edge to resize it; Claude Code remembers the width.

## Key bindings

The CI section's help lines suggest three chords:

| Chord | Command | Does |
|---|---|---|
| `ctrl+x r` | `/ci-refresh` | re-checks the PR's CI now |
| `ctrl+x o` | `/open-pr` | opens the branch's PR in the browser |
| `ctrl+x c` | `/pr-threads` | opens the [PR conversation](#pr-conversation) in the whole window |

**A mod can't bind keys itself**, so the chords do nothing until you add them. Claude Code lets a plugin register slash commands, but key bindings belong to you, in `~/.claude/keybindings.json`. The commands work without any binding: type `/ci-refresh`, `/open-pr` or `/pr-threads` at the prompt.

If you have no `~/.claude/keybindings.json`, create it with:

```json
{
  "bindings": [
    {
      "context": "Chat",
      "bindings": {
        "ctrl+x r": "command:ci-refresh",
        "ctrl+x o": "command:open-pr",
        "ctrl+x c": "command:pr-threads"
      }
    }
  ]
}
```

If you have one already, add the three lines to the `bindings` of its `"context": "Chat"` entry, or add the whole `Chat` entry to its `bindings` list if there isn't one. Any other chord works too: keep the `command:` names and change the keys. The sidebar's help lines always show the `ctrl+x` chords, whatever you bind.

Claude Code can't bind function keys. To use F5 / F6 anyway, have your terminal send the chords: in Ghostty, `keybind = f5=text:\x18r` and `keybind = f6=text:\x18o`; in macOS Terminal, Settings > Profiles > Keyboard, Send Text `\030r` and `\030o`.

## Sections, and what each needs

| Section | Shows | Needs |
|---|---|---|
| Model | model, context bar, 5h / 7d rate-limit bars (subscriptions only), prompt-cache chip | nothing; see the two optional extras below for a fuller cache chip |
| Session | cost, elapsed time, API time, effort, session id with a copy button | nothing |
| Workspace | repo (and `(wt)` in a worktree), cwd, project root, branch, added dirs | `git` on `PATH`; added dirs need the status line feed |
| CI | the branch's PR, check counts, merge conflicts with the base (in red, with a toast when they first appear), failing and pending checks, refresh, open-PR and conversation buttons ([chords](#key-bindings) need binding). Re-checked every 5 minutes once CI has finished, since the base can move on | [`gh`](https://cli.github.com/), signed in (`gh auth login`). Hidden when there's no PR or `gh` can't answer |
| Tasks | Claude's own task list (`TodoWrite`, `TaskCreate`, `TaskUpdate`) for the main conversation. Click a task to add its name to the prompt you're typing, then Escape to carry on | nothing |
| Cost | the billing discount in use, the session cost at list price, and where to change the discount; with [£ shown](#pounds-), the exchange rate in use. Hidden when the discount is 0 and £ is off | nothing |

## Billing discount

Costs are shown after a discount off Anthropic's published prices, 9% by default. That applies to the session cost (Claude Code's own figure, scaled) and to the cache rebuild cost. Both are marked `*`, and the Cost section at the bottom shows the discount and the session cost at list price.

To change it, open `/config` and set **Billing discount (%)** under the sidebar plugin. Set it to 0 to see list prices; the Cost section then disappears.

## Pounds (£)

To see costs in pounds as well as dollars, open `/config` and switch on **GBP rate (£)** under the sidebar plugin, or run `/gbp` (run it again to switch £ off). It's off by default. Dollars stay first, since Anthropic bills in dollars: the session cost reads `$1.12* £0.85*` (both starred while the [billing discount](#billing-discount) is on), and the cache chip adds £ when the pane is wide enough for it.

The rate is the European Central Bank's daily reference rate, fetched from [Frankfurter](https://frankfurter.dev) (free, no key) and shared by every session. The ECB publishes it once a working day, at about 3pm UK time. The saved rate is fetched again once it's 6 hours old, so that's at most 4 small requests a day, and each session checks hourly, so one left open all day picks up the new rate. The Cost section shows the rate in use and its date: `£ rate: 0.7549 (ECB, 13th Oct)`. If the fetch fails, the last rate fetched is kept and it's tried again an hour later, once for all sessions; with no rate saved, no £ figure is shown. Nothing is fetched while the setting is off.

Commands: `/sidebar` shows or hides the pane (its close mark ignores clicks, so a stray one can't close it), `/gbp` switches [£](#pounds-) on or off, `/ci-refresh` fetches CI now, `/open-pr` opens the PR in your browser (`open` on macOS, `xdg-open` on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows), `/pr-threads` shows the [PR's conversation](#pr-conversation).

### PR conversation

On a busy PR, GitHub's conversation tab hides the real discussion between deployment events and bot comments, behind "Load more" links. `/pr-threads` (or `ctrl+x c` with the [chord bound](#key-bindings)) fetches the PR's review threads and top-level comments with one `gh api graphql` call and shows them in the whole window:

- open review threads first, in full, with their file and line and every reply
- resolved threads as one line each; `e` expands them
- top-level comments from people. Bot accounts and comments that start with an HTML marker (`<!-- draft-loop -->`, `<!-- pr-ready:... -->`: tooling posting under your account) are left out, and the header counts them. Deployment events aren't comments, so they never show.

`r` refreshes, `o` opens the PR, each thread and comment has an **open** button, and Escape or `q` closes the view.

The CI section's **conversation** button puts `/pr-threads` in the prompt rather than opening the view: clicking the sidebar hands it the keyboard, and Claude Code only gives a pane the whole window when the prompt has the keyboard, so opened from the click it would dock as a tab beside the sidebar. Press Escape (back to the prompt), then Enter.

It shows the branch's PR by default; `/pr-threads 123` shows #123 in this repo, and `/pr-threads owner/repo#123` or a PR URL shows one anywhere. It fetches the first 100 review threads and the newest 100 top-level comments, and says when there are more. A comment over 40 lines is cut, with the rest a press away on GitHub.

## Optional extras

### Status line feed: fast mode, real cache TTL, added dirs

Mods can't read some of what Claude Code gives a status line command. `sidebar/statusline-feed.sh` is a status line command that saves that input per session to `~/.claude/state/statusline/<session_id>.json` for the sidebar, and prints nothing, so no status line is drawn under the prompt. It needs [`jq`](https://jqlang.org/). Point your status line at it in `~/.claude/settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "/path/to/claude-sidebar-mod/sidebar/statusline-feed.sh" }
}
```

On Windows, use `sidebar/statusline-feed.ps1` instead, which needs neither bash nor `jq`. Use forward slashes in the path, since Claude Code runs status line commands through Git Bash when it's installed:

```json
{
  "statusLine": { "type": "command", "command": "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"C:/path/to/claude-sidebar-mod/sidebar/statusline-feed.ps1\"" }
}
```

There's only one status line, so this replaces any you already have. To keep another tool's status line too, pass its program with `-Then` (both feeds take it): the feed saves the input first, then hands the same input to that program and prints what it prints. Starting PowerShell can take a second or more, and Claude Code cancels a status line run that's still going when the next update is due, so a long-running `-Then` program may not finish during a busy turn.

[Orca](https://github.com/stablyai/orca) users need nothing extra. Orca installs a status line of its own, for its usage display. In an Orca terminal, the feed hands the same input to Orca's status line script (`~/.orca/agent-hooks/claude-statusline.cmd` on Windows, `claude-statusline.sh` elsewhere) when it's installed, as Orca's own status line would. Outside Orca terminals, it doesn't. Orca installs that script only while the status line is empty or Orca's own, so if you set up the feed before installing Orca, there's no script to hand on to, and Orca gets its usage figures another way. Orca's script passes the input to Orca only when it holds rate limits (`rate_limits`), which Claude Code gives the status line for claude.ai Pro and Max subscribers and behind a Claude apps gateway with spend limits; for other accounts it sends Orca nothing, feed or no feed. Don't name Orca's script in your status line, with `-Then` or otherwise: Orca takes a status line that names its script as its own, and replaces it with Orca's next time Orca starts, which turns the feed off. If that's happened, point the status line at the feed again.

With it, the sidebar shows:

- a red **FAST MODE ON** line (and a toast) when fast mode is on, since it bills at a higher rate;
- the cache chip's real TTL, expiry and rebuild size;
- effort from the start of the session;
- elapsed time and API time including time before a resume;
- added dirs.

Without it, fast mode comes from the `fastMode` setting, and the cache chip assumes a 1-hour TTL from the last response. Either way, after a `--resume` the cache chip stays hidden until the first reply.

### Pricing file: cache rebuild cost in dollars

The cache chip always shows the rebuild size in tokens. To also show what a cold cache would cost to rebuild (`↻$0.37 (45.9k)`, yellow from $1, red from $5), create `~/.claude/state/model-pricing.tsv`. Without it, or for a model it doesn't list, no dollar figure is shown. The figure has the [billing discount](#billing-discount) taken off.

It's tab separated, USD per million tokens, one row per model. Lines starting with `#` and the header row are skipped:

```
model_id	input	write_5m	write_1h	cache_read	output	fast_input
claude-opus-5-5	4	5	8	0.2	20	8
claude-haiku-4-5	1	1.25	2	0.1	5
```

- `model_id` is matched by longest prefix, so dated or suffixed ids (`claude-haiku-4-5-20251001`, `claude-opus-5-5[1m]`) find their row.
- `write_5m` / `write_1h` are the cache-write prices for each TTL.
- `fast_input` is the fast-mode input price, or empty for a model without fast mode. In fast mode the write price is scaled by `fast_input / input`.
- `cache_read` and `output` aren't used yet, but keep the columns in that order.

Take the figures from [Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing), and update them when prices change.

## This branch: todo-plugin

This branch is `main` plus a personal integration with swift-todo-manager, a local MCP todo
tracker (`~/Developer/swift/SwiftTodoManager`). The Tasks section also lists its
tasks for the current repo and branch, with a dim `+N on other branches` line for open work elsewhere.
It needs the `SwiftTodoManager` binary at the path in `TODO_BIN` (`sidebar/hooks/register.tsx`), and
re-reads the list after any `mcp__swift-todo-manager__*` call, at the end of each turn, and every 30
seconds. Share `main`, not this branch; merge `main` into it to pick up changes.

## PR overview

`/pr-overview` opens a pane listing the open pull requests in the session's repo that you're involved in, most recently updated first. Run it again, or press Escape, to close it. Install:

```
/plugin install pr-overview --marketplace pthexton/claude-sidebar-mod
```

It needs [gh](https://cli.github.com/), logged in (`gh auth login`). The repo is the one gh picks for the session's folder.

```
acme/app  updated 09:12  [ refresh ]
● #123  Fix token refresh on expiry            ✓  2h
  #118  Add Orca handover                      ✗ conflict  1d
```

- **Involved** means you opened it, commented on or reviewed it, were asked to review it, wrote one of its commits, or were @-mentioned in it. Team review requests don't count. GitHub's search finds them, however many PRs the repo has open, except commits pushed to someone else's PR: for those it checks the last 50 commits of the 50 most recently updated open PRs. Closed and merged PRs are never listed.
- **●** marks a PR with activity since you last opened it from the list, or one you haven't opened from it yet. Your own activity (your comment, review or push) doesn't mark it. The marks are shared by every session, and a PR's entry is dropped once it's closed or merged.
- **CI** is the last commit's checks: `✓` passing, `✗` failing, `…` running, blank with no checks. **conflict** shows when GitHub reports a merge conflict. Drafts are dim.
- **Keys**: Tab moves between PRs, Enter opens one (`gh pr view --web`), `r` refreshes, Escape closes.
- It refreshes when opened, then every 30 minutes while it's open. Change that in `/config`: **Refresh interval (minutes)**.

## Rosé Pine themes

Three Claude Code themes built from the official [Rosé Pine palette](https://github.com/rose-pine/palette): **Rosé Pine**, **Rosé Pine Moon** (both dark) and **Rosé Pine Dawn** (light). Install:

```
/plugin install rose-pine --marketplace pthexton/claude-sidebar-mod
```

then pick one in `/theme`, where it's marked as from `rose-pine`. To tweak one, edit it in `/theme` (Ctrl+E): Claude Code saves your edit as a copy in `~/.claude/themes/`, since plugin themes are read-only.

The colours follow Rosé Pine's [role guide](https://rosepinetheme.com/palette/ingredients): rose is the accent, love marks errors and removed lines, gold warnings and fast mode, foam success and added lines, iris permissions and merges, and the highlight shades the prompt border, selection and your messages.

They colour the terminal UI only. The desktop app's Code tab keeps its own colours, and so does your terminal: for the sidebar's colours (which use the terminal's ANSI palette) to match, give the terminal the Rosé Pine theme as well (Ghostty: `theme = Rose Pine`).

`rose-pine/themes/*.json` is generated: change `rose-pine/build.rb` and run `ruby rose-pine/build.rb`.

## Developing

```
claude plugin validate rose-pine
claude plugin validate sidebar
claude plugin test sidebar
```

`claude plugin test` runs the mod's tests, but its test sandbox can't start programs, so the status line feeds have their own: `bash sidebar/tests/statusline-feed.test.sh` (macOS and Linux, needs `jq`) and `powershell -NoProfile -ExecutionPolicy Bypass -File sidebar\tests\statusline-feed.test.ps1` (Windows). GitHub runs them on Linux, macOS and Windows whenever a feed or its tests change (`.github/workflows/statusline-feed.yml`).

Claude Code writes the API types into `sidebar/.claude-plugin/types/` when it loads the mod (git ignores them), after which `npx -p typescript@5 tsc -p sidebar` type-checks it. To run a working copy for one session without installing it: `claude --plugin-dir sidebar`.
