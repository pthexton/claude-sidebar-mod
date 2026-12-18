---
name: mod-demo-video
description: Use when a feature of one of this repo's Claude Code mods (the sidebar above all) should be announced with a short narrated demo video, recorded from a real Claude Code session in a terminal rather than a VM. Triggers on "record a demo of this feature", "make an announcement video for the mod", "demo video for the new sidebar view".
---

# Narrated demo video of a mod feature

Claude Code runs in a private tmux session; a recorder captures the pane as ANSI text about
10 times a second; the frames are rendered to PNG with pango-view and joined with ffmpeg;
narration is Clipchamp text-to-speech. No VM and no screen recording: everything on screen
is text, so it renders sharp at 1920x1080.

`S=.claude/skills/mod-demo-video/scripts` (from the repo root). Work in `CLAUDE.tmp/<demo>/`
of the repo root, never `/tmp`. Proven end to end on 2026-12-18 (sidebar 0.7.2 PR
conversation view: 65 s take, 5 s title card, 7 narration clips, 1:02 export).

| Step | Tool |
|---|---|
| Fresh workspace for Claude to run in | `git clone --filter=blob:none` into `CLAUDE.tmp/<demo>/` |
| Start Claude, wait for the mod | `bash $S/launch.sh DIR READY` |
| Drive one take, marking scenes | take script sourcing `$S/drive.sh`; `bash $S/record.sh TAKE take.sh` |
| Frames to video, scene times | `ruby $S/build.rb TAKE take.mp4 --hold 4.5` |
| Title card | `ruby $S/title.rb shot.png title.mp4 --heading ... --sub ...` |
| Narration, trims, export | Clipchamp: [references/clipchamp.md](references/clipchamp.md) |

## 1. Storyboard and ask

Write the scenes: the problem (title card), how to open the feature, what it shows, one or
two interactions, a second case, how to get it (mod version). Ask with `AskUserQuestion`:
- Which repo and PR or state to show it on. **Never drive Claude in one of Paul's own
  folders or worktrees**: another Claude session may be running there. Always a fresh clone.
- Whether a screenshot of the problem opens the video (Paul pastes one; it is in this
  session's images folder, copy it into `CLAUDE.tmp/<demo>/`).
- Anything to fix first: a demo shows rough edges (raw markdown, wrapped tables) plainly.

Check the mod version Claude will load is the one being announced: compare
`~/.claude/plugins/installed_plugins.json` (`sidebar@pt-mods` version) with
`sidebar/.claude-plugin/plugin.json`. If it is behind, ask Paul to update the mod first.

## 2. Workspace and launch

```bash
D=CLAUDE.tmp/<demo>; mkdir -p $D
git clone -q --filter=blob:none git@github.com:<org>/<repo>.git $D/<repo>
git -C $D/<repo> fetch -q origin pull/<n>/head:pt/<branch> && git -C $D/<repo> checkout -q pt/<branch>
```
`gh pr checkout` fails once the PR's branch is deleted; `pull/<n>/head` always works.

`bash $S/launch.sh $PWD/$D/<repo> "<text the feature's UI shows when ready>"`. The first
launch in a fresh clone stops at the folder trust prompt: launch.sh prints the screen; ask
Paul, then `$S/tm send-keys -t demo Enter` and launch again. Look at a frame before going on:
```bash
$S/tm capture-pane -t demo -p -e > $D/snap.ansi && ruby $S/render.rb $D/snap.ansi $D/snap.png
```
then Read `snap.png`.

## 3. Take

Copy [examples/pr-threads.take.sh](examples/pr-threads.take.sh) to `$D/take.sh` and rewrite its
scenes. Rules it encodes:
- A chord is `chord C-x c`, two writes 0.4 s apart. Sent as one write, Claude Code misses the
  chord and every key after it lands somewhere else, and the take is ruined.
- `mark <scene>` at each scene start; build.rb prints where each one lands in the cut.
- Type commands with `typeit` so viewers see them typed.
- Full-window panes (`placement: "full"`) only take the keys when opened from the prompt
  (chord or typed slash command), never from a click in the sidebar.

Relaunch before every take (`launch.sh` kills the old session), so each starts from the same
screen, then `bash $S/record.sh $PWD/$D/take $D/take.sh`.

## 4. Build and check

```bash
ruby $S/build.rb $D/take $D/take.mp4 --hold 4.5
ffmpeg -v error -y -i $D/take.mp4 -vf "fps=0.5,scale=640:-1,tile=4x4" -frames:v 1 $D/sheet.png
```
Read the sheet. Every scene's key moment must be visible and readable; a frozen stretch where
keys were sent means the keys went astray (see the chord rule): retake. The build takes
seconds; if it runs for minutes something is wrong, stop it.

Title card and the cut:
```bash
ruby $S/title.rb $D/problem.png $D/title.mp4 --heading "<the problem, short>" --sub "<one line>"
ffmpeg -v error -y -i $D/title.mp4 -i $D/take.mp4 -filter_complex "[0:v][1:v]concat=n=2:v=1[v]" \
  -map "[v]" -c:v libx264 -preset slow -crf 18 $D/demo-cut.mp4
```
Read `title.png` before using it. Scene starts in the cut are build.rb's times plus the title
length.

## 5. Narration

Copy [templates/NARRATION.md](templates/NARRATION.md) to `$D/NARRATION.md`, one block per
scene, and show it to Paul before Clipchamp. Paul's rules:
- Tight, short declarative sentences, about 2.5 words a second; each block no longer than its
  scene. Say what it does, not how it is built.
- Write for the voice: "side bar", "P R", "Control X, then C", version numbers as words
  ("zero point seven point two"). Commas make the voice pause; Paul adds them for pacing.
- End with how to get it: the mod version and "update the mod to try it".

## 6. Clipchamp

Follow [references/clipchamp.md](references/clipchamp.md): Paul uploads `demo-cut.mp4`, you
add one TTS clip per block at its scene start, Paul auditions and edits wording, you cut dead
air where nothing moves on screen, and you **export only when Paul says export**.

## 7. Clean up

- `$S/tm kill-server`; `pgrep -fl rec.rb` must print nothing.
- Close your Chrome tabs except the Clipchamp tab Paul shares from.
- Offer to delete the clone (hundreds of MB) and the take folders; keep `NARRATION.md`,
  `take.sh` and `demo-cut.mp4` until Paul says otherwise.

## Common mistakes

| Mistake | Effect |
|---|---|
| Launching Claude in Paul's worktree, or switching its branch | Interferes with the Claude session running there |
| `send-keys "C-x c"` in one write | Chord missed; the rest of the take goes astray |
| Recording before the first frame exists, or before the mod has drawn | Opening scene lost or blank |
| Rendering frames with headless Chrome | Hangs for minutes on profile and keychain locks; use render.rb |
| Frames of different sizes into ffmpeg concat | Video freezes on the first frame; render.rb pads to 1880x1080 |
| Stretching a Clipchamp freeze to make room | Overwrites the footage after it; lengthen sleeps or `--hold` and rebuild |
| Exporting, sharing or copying a link without being told | Publishes Paul's video; export only on his word, he shares |
