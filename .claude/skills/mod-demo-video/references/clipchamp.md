# Clipchamp (work account) via Claude in Chrome

Proven 2026-12-18 on the sidebar 0.7.2 demo. Paul is signed in to the work Clipchamp in Chrome.
Entry: `https://lumigent.sharepoint.com/_layouts/15/videohub.aspx?vhnav=main-home`

Load the Chrome tools in one ToolSearch: `tabs_context_mcp`, `tabs_create_mcp`,
`tabs_close_mcp`, `navigate`, `computer`, `find`, `browser_batch`. Open your own tab, note its
id, pass it as `tabId` everywhere, and batch clicks with `browser_batch`.

Coordinates below are in the 1456x827 screenshot frame of a maximised editor tab; take a
screenshot before trusting them.

## Project and upload

1. Navigate to the entry URL, "create blank project". The editor opens in a NEW tab
   (`videoeditor.aspx?...action=create`). Close your home tab; keep the editor.
2. **Paul uploads.** The editor's upload is a button inside an iframe, not a file input.
   Run `open -R <demo-cut.mp4>` so Finder shows the file and ask Paul to drag it into
   My media. Wait for him to say done, then confirm "All media uploaded" bottom left.
3. Drag the thumbnail (about 162,180) onto the timeline drop area (about 600,690).

## Narration clips

A new TTS clip lands at the **playhead**, so place the playhead first and each clip goes
straight to its scene start; no dragging afterwards.

Per block:
1. Click the ruler (y about 575) at the scene start. With "Zoom to fit" the scale is linear:
   read 0 and 0:10 off the ruler in a zoomed screenshot and work out px per second.
2. Left rail "Record & create" (30,115) -> "Text to speech" card (162,422).
3. Language should already read English (United Kingdom) and voice Ryan (they carry over).
   If not, set them, and wait until neither shows "Loading" before saving.
4. Click the text box (about 1293,450), type the block, click Save (about 1338,781).

Each clip goes on whichever row is free. After all are in, zoom the timeline region
(`computer zoom` on about [270,560,1190,760]) and check no clip starts before the previous
one ends; drag one a second right where they overlap (17 px is about 1 s at fit zoom on a
75 s video).

**Audition with Paul before anything else.** Clipchamp has no SSML; a misread word is fixed
only by respelling it. Known misreads: "sidebar" -> "side by" (write "side bar"); initialisms
are read letter by letter (write "P R", "quick" for QUIC). Paul often edits the wording
himself in the right rail; re-measure the clips after he does.

## Cutting dead air

After Paul's edits, find gaps between clips longer than about 2 s, and look at what the
picture does there (`ffmpeg -ss <t> -t 15 -i demo-cut.mp4 -vf "fps=1,scale=480:-1,tile=5x3"
-frames:v 1 sheet.png`, frames left to right a second apart; this ffmpeg has no drawtext).
Cut only stretches where nothing changes on screen. Keep a short gap where an action plays out.

To cut a stretch from A to B:
1. Click the video clip to select it, click the ruler at A, click the scissors (316,548).
2. Select the piece right of A, click the ruler at B, scissors again.
3. Click the A-B piece, press Delete. A hatched gap is left.
4. Hover the gap: a trash icon, "Delete this gap", appears in it. Click it; later footage
   moves left. TTS clips do NOT move with it.
5. Drag every narration clip after B left by B - A, earliest first.

The tail: split at the last line's end plus a second, select the piece after, Delete.

## Gotchas

- The bottom-right timeline button toggles the timeline away. If the timeline vanishes,
  click it (about 1167,802) to bring it back.
- Freezes: inserting one (right-click the clip on the timeline -> Freeze frame) ripples later
  footage right, but stretching an existing one overwrites the footage after it. Prefer
  longer sleeps in the take script, or longer `--hold`, over freezes.

## Export (only when Paul says export)

Export (top right) -> 1080p, file name `Sidebar mod - <feature>` (triple-click the name,
type), Export. It renders, then uploads to OneDrive `Clipchamp/<project>/Exports`; wait for
"Your video is ready to share". Report the file name, length and size, and leave the tab on
that page for Paul to share from. Never click Share or Copy link yourself.
