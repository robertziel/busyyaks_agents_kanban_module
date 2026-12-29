# Changelog

All notable changes to busyyaks_agents_kanban_module are recorded here. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `agy` launch kind (`AgentsKanban::Launch::Agy`): launches Antigravity CLI with `--model` and `-i <prompt>`, reserving `--model`, `-i`, `--prompt-interactive`, `-p`, `--print`, and `--prompt` from custom `args`.

### Fixed

- Launch works at once after a session died on its own (or right after a stop): it is no longer refused as already registered or running. The same type launched again under its name takes over its cards where they are (a lead has them all again); a worker spawned under a dead worker's name gets its own card, the others go back to the lead. The operator's comments it never got are relayed, a comment some session already received is not sent again. A start that fails leaves the cards it took over as they were. `kanban_spawn` for a card whose worker died works at once. A card released from a dead session (the watchdog too) keeps its unheard comments for the next owner.
- A launch that started the session answers 201 even when the live list cannot be read right after (`concurrency: null` with `sessions_error`), no longer a 503.
- Updated `simplecov` to 1.4.0 (fixes GHSA-22cm-mw22-5p4v, GHSA-4cj5-hmwx-r888, GHSA-v34c-wjr3-v6v9) and accepted RFC 6750 bearer token characters (`.`, `-`, `+`, `/`, `=`, `~`) in `scripts/ci/lib/github-api.sh` so GitHub Actions tokens pass token validation.

## [0.6.0] - 2026-12-24

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.6.0 (the two always carry the same version).

### Added

- `<LaunchBar initial>` (and `useFetch(fn, deps, initial)`): the launches a host already holds are drawn in the bar's first render and replaced by what `LaunchApi#launches` answers. Without it the bar drew nothing for one frame even over a port that resolves at once, and the row holding it changed size when the pills arrived (busyyaks's Projects page: a layout shift of up to 0.17 on a phone).
- Approve once CI is green (Schema v24): at a gate that waits for green CI, an approval that finds CI still running is stored instead of refused (`Store#approve` / `#move` / `#comment` `when_green: true`, `Api` bodies `when_green`) and goes through by itself — approved by who stored it, same code as the button — on the first notifier pass that finds CI green at the pinned head. Card JSON `approve_when_green` {by, at, head} and `gate_waits_ci`; `unapprove` cancels it; a moved head, Force, a drag, archive or any other move clears it. React: the Approve button reads "Approve once CI passes" while CI runs, a stored approval shows who and when with a Cancel button, and a chip on the tile.
- A card shows what it waits for and what waits for it: card JSON `waits_for` / `blocks` (the parent on every host, whatever `dependencies` says, and the cards a `blocked_external` reason names), a hold that takes the cards of its chain with it (`Store#hold(also:)`, `Api#hold` `also`, the card body's `chain`). React: two rows under a tile's title ("Waits for" / "Blocks", a chip per card; a chip's click brings that card into view, hovering rings the linked cards), a "Dependencies" section in the card dialog replacing the sidebar line, and a modal that holds or releases the card with the cards of its chain; `KanbanApi.hold?(id, onHold, also?)`.

### Changed

- A session the host did not launch files cards ownerless instead of being refused: `kanban_create` with no `tmux_session` and an author that is no registered agent creates the card unowned (`created_by` = author, log "not owned: …"; `Store#create(unowned:)`), and the "no tmux session … is running" refusal names this way forward.
- "Withdraw approval" in the card dialog asks for a confirm: the button is small and apart from where Approve sits and only opens a modal (focus on "Keep approval"); its confirm sends the withdrawal. One click on it was the only sender of a withdrawal found for three unintended ones.
- A card with cards waiting for it can be put on hold: the "finish or detach them first" refusal is gone. Agents still see nothing of a held card: its links, its id in a child's parent, blocked_by and activity lines are left out.

### Fixed

- On a touch screen a list's `⋯` menu button answers on 32 × 32 px (it is drawn 24 × 22 px), through a box of its own that paints nothing and stays inside the list; a mouse keeps the exact box.
- A chained gate never shows the old approval as the next step's: in a column that one approval step leads into and the next leaves (Local: Merged), approving the first step no longer stores `approved_at` (the `approve` entry says the approval ends there), a stored one is read as none (`Board#chained_gate?`, `Store#approved?`), `unapprove` there is refused instead of moving the card back past work that ran, and the dialog offers the next step's button, not "Approved by" / Withdraw.

## [0.5.0] - 2026-12-14

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.5.0 (the two always carry the same version).

### Added

- CI: the one workflow `.github/workflows/ci.yml` also runs on Gitea Actions: jobs `config` · `tests` · `gates` (still the one required check), pushes of the default branch of any name, the tests runner from the repository variable `CI_GATES_RUNNER` off GitHub, README badges from a push to the default branch when `BADGE_GIST_ID` + the secret `BADGE_GIST_TOKEN` are set; off GitHub `config` refuses a public repository and a fork pull request, and the privacy skip (`CI_ON_PRIVATE`) applies on GitHub only, so `gates` never goes green by being skipped; `ruby/test/ci_workflow_test.rb` pins it.
- `agent_types[].max_cards` (optional, an integer >= 1, never on a lead type): the most open cards one session of the type owns. At its cap a session's next `kanban_create` is ownerless (the lead dispatches it); a claim, an owner pick, a spawn or an adoption beyond it is refused. A worker with `max_cards: 1` works one card.
- Sub-boards (Schema v21): a card is split into a board of its own (`proj~<card id>`), run there with the whole
  workflow, and returns to the column it came from when every live sub-card is done or cancelled. New host key
  `sub_boards`, column type `split`, MCP tool `kanban_split`, `Api#split`, `cards.split_from` / `boards.branch`; sessions
  of the root project act on its sub-boards; only the project's lead starts workers for them (`kanban_spawn`). React: the "Subtickets n/m" chip
  and bar, the sub-board header (breadcrumb, parent card, branch), "Split into sub-board", the optional `subBoardHref` port.
  The split form spans the phone's actions grid and names its branch rule; the split column has a dot and no "+ Add a card";
  a sub-card's dialog names its parent card; the chip is visibly a link.
- **Acknowledge** (schema v22, `Store#acknowledge`, `Api#acknowledge`): the operator marks a card waiting in a gate as seen — it keeps its column, owner, approval and CI watch and stops counting as waiting for them (card JSON `acknowledged: {at, by}`, `waiting_counts` / `waiting_cards` / board and boards `acknowledged`, an `acknowledged` group in `Api#waiting`) until its wait changes (a move to another column, a handoff, an approval); React: the card dialog's Acknowledge / Undo acknowledge (`KanbanApi.acknowledge?`) and a muted "acknowledged" badge on the face. Pressing it also tells the card's owner session once (reason `acknowledge`, default rank): the operator knows it waits, no reminders, no reply needed; the undo tells nobody.
- A board names its required CI checks (`ci_required`, Schema v23): `{repo => [check names]}` stored with the
  board (`boards.ci_required`), one parser (`CiRequired`, stdlib only), edited in the Workflow editor ("Required CI
  checks": a row per repo, one check per line, any characters in a name). `Store#board_save` refuses a board with a
  `requires_green_ci` gate and no `ci_required`; a stored board without it still loads. Reset to the template keeps
  the project's own; the template carries none. A row with no repo, a malformed or repeated repo, or no check (or a
  check twice) is marked at its field, focused, and not sent; the other refusals show in the banner.

### Changed

- An SVG attachment previews like a picture: a tile, the lightbox and the card face show it whole on a white plate (the card face JSON `media` gains `content_type`) as an `<img>`, and a file chip linking a picture opens the lightbox. `Api#attachment_file` answers the content type, CSP and nosniff headers every served file must carry (an inline SVG: no script); a host must send them with the bytes. An SVG is still no screenshot for a UI-change handoff.
  **Upgrade (security):** `attachment_file` now answers `inline: true` for an SVG. A host must send
  the answer's `headers:` before it takes this version, on the view and the download URL: without that CSP, an
  uploaded SVG opened on its own URL runs its scripts on the host's origin.
- A PR URL whose owner or repo segment is only dots (`..`) is refused by `kanban_pr_assign`; a card's `pr_url` is the base of "PR #N" references only on a host the web port knows (`pr_repo?(repo)`), else the card's own repo.
- A card's PR may be on any git host: `kanban_pr_assign` takes GitHub `/pull/N` and Gitea `/pulls/N` URLs; the stored
  repo is `owner/name` on github.com and `<host>/owner/name` elsewhere. A Gitea PR row gets its own logo.
  One PR is one repo and number, whichever path word its URL carries: `/pull/7` and `/pulls/7` are never two PRs (assign, another card, unassign).
- A host with other git hosts passes a web port (`web:` on `CardLinks.build` and `Refs`): the repo, branch, file, commit and PR links are built per host (GitHub `/tree` `/blob` `/pull`, Gitea `/src/branch` `/pulls`); the default is GitHub's as before.
- A host may send `null` for a session's `ssh_attach` or `terminal_url` (it has none set): the card leaves that
  button out instead of rendering one with an empty target.
- The card dialog's lightbox steps to the card's next or previous picture or video: ‹ / › beside it, ← / →, or a
  swipe on a phone; the caption shows which one of how many.
- The board header no longer shows the "N blocked externally" pill: a blocked card is nothing for the operator to do,
  and each one keeps its `⛔ blocked: <reason>` badge on its face. `BoardData.external` is still answered.
- The card face shows one tag per subagent its owner session runs, under the owner's tag and drawn like it: what the
  subagent was sent to do and for how long, beside its face coloured by its role; the tag's title adds its name and
  tokens (`SessionLive.agents`, optional; `SubagentTags`).
- **Hand off while CI runs**: a handoff into a gate whose approval waits for green CI is taken while the PR's CI still
  runs on the head handed over — the card waits in the gate held "waiting for CI", the Approve still waits for green,
  the gate watch says "ready for your approval" on green and pings the owner on red. Unread, red or stuck CI is refused
  as before. From inside such a gate, before the approval, the agent hands off again in place to re-pin the head.
- **React 19** (was 18): `peerDependencies` are now `^19.0.0` (the toolbar's `inert` is the boolean attribute React 19 renders; React 18 does not). A host on React 18 stays on 0.4.0.
- Every dependency at its latest stable release: commonmarker 3 (code blocks keep `<pre lang="…">`: `github_pre_lang` set), minitest 6 (+ minitest-mock), simplecov 1.3, RuboCop 1.93, Sequel 5.111; ESLint 10, eslint-plugin-react-hooks 7 (its new rules fixed in the components: refs read outside render, no setState in effects, a 30 s clock for due labels), Vitest 5, jsdom 31, jest-dom 8, TypeScript 6.0 (7.0 ships no compiler API, which the i18n scanner needs, and typescript-eslint does not support it yet), Prettier 3.10.
- The suite's images: Ruby 4.0, Node 26 LTS, PostgreSQL 19, ShellCheck 0.12.

### Fixed

- CI: the skipped `gates` job of a push to a non-default branch is never called `gates` (`gates-not-run-on-branch-push` where the forge evaluates the name; GitHub lists a skipped job's name expression as written): it was a second check run called `gates` (skipped) beside the pull request's green one, and tools reading the required check saw it as red; `ruby/test/ci_workflow_test.rb` pins it.
- `scripts/lint/image` builds the lint image one process at a time (`flock`, the lookup repeated under the lock): CI's lint and audit stages ran it at once and, on a host without the image, the second build failed with "image … already exists"; `ruby/test/lint_image_test.rb` pins it.
- The Workflow editor stays open when the board re-renders: each poll closed and reopened its dialog, so a field being typed in lost the focus within seconds.

## [0.4.0] - 2026-12-03

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.4.0 (the two always carry the same version).

### Changed

- The README screenshots show busyyaks's default look, the Aurora skin (board, card dialog, launch bar, workflow editor).

### Added

- **PR rows** in the card dialog's Links rail: the PR's state as a glyph and a colour, its title, number and repo, and the
  provider's logo as a compact button that opens it there. A click on a row the host marks `preview` opens the host's
  preview over the card (`<Board prPreview>`).
- Card markdown renders in time linear in its length (an unclosed Slack-style fence was quadratic).
- **More agent CLIs as launchers**: launcher kinds `codex` (Codex CLI: `-m <model>`, the prompt positional), `pi` (Pi:
  `--model <provider/id>`, the prompt positional) and `opencode` (OpenCode: `--prompt <prompt>`; its TUI has no model
  flag, so the host passes the model in its per-run config — `Kind#model_by_host?`). `Api#launches` lists each
  launcher's `kind`; `LaunchBar` takes an optional `launcherIcon(kind)` slot (unset: the labels alone, as before).
- **Column modes**: a three-icon switch in the board header — all open · open on click (columns of the new `quiet`
  types — parked, done, cancelled — start as narrow strips) · one at a time. A folded list shows its cards as small
  tiles (number, face, status); a tile's click opens the list and brings the card into view. Opening and folding
  animate (none under reduced motion). The choice is kept per viewer.

- **Comment metrics**: an agent's comment can carry what the run that wrote it cost — model, input / output / cache
  tokens, duration, tool calls, cost (`card_activity.metrics`, Schema v20). The host sets it with
  `Store#comment_metrics` from the agent's own record; a value it could not read is null and shown "—", never 0. The
  card dialog shows one chip (model · tokens) beside the author; a click or tap grows that same chip downward into
  one box with the rest, floating over the comment, and a click on the chip, its ×, Escape, a click elsewhere or a
  resize folds it; an operator's comment never has one. Above the activity, one more chip sums the runs of the card's
  agent comments per model (comments, input, output, cache read, the total; work that wrote no comment is not in it).

## [0.3.1] - 2026-11-28

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.3.1 (the two always carry the same version).

### Added

- **Translations**: the board, the card dialog, the workflow editor and the launch bar in English, Polish, Japanese,
  German, Spanish, French and Korean. The host picks the language (`setLocale`); dates, durations and numbers follow it.
  Each locale's catalogue is checked against English (missing, extra or empty keys, placeholders, plural forms), and a
  test fails on any word a component writes outside a catalogue.

## [0.3.0] - 2026-11-28

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.3.0 (the two always carry the same version).

### Added

- **Dictate a new card**: the "+ Add a card" box has the dictation mic beside Add (on a host that injects `dictation`).
  Once the recording stops, the card is created at once — its title cut from the words as a typed text is, its
  description the whole spoken text — and its dialog opens. A failed transcription creates nothing and says why.
- **Dictate a card's title and description**: the open card's title has its own mic (saved once the recording stops) and
  the description editor has the same mic as the comment box (Save waits for the final words). Esc while dictating stops
  the dictation instead of closing the editor or the card.

## [0.2.0] - 2026-11-26

Together with [busyyaks](https://github.com/robertziel/busyyaks) 0.2.0 (the two always carry the same version).

### Added

- **What a card's agent is doing, on the card face**: beside the assignee's face, a small tag says what its owner
  session does now — its phase or tool and for how long, `needs you` when it is stopped on a dialog, and while it is
  idle what the card waits for (`waiting for your answer`, `waiting for CI`, `blocked externally`, `waiting for you`),
  else `idle`; `not running` when the session is gone. Read from the board's existing `boardLive` poll; no tag while
  that poll fails or on a host without it.
- **The comment box stays at the bottom of the card**: in the card dialog the comment box (with the no-listener warning)
  sits at the card's bottom and stays there while the card scrolls, so writing a comment needs no scrolling; a long draft
  scrolls inside the box. A "Write a comment" button, shown on keyboard focus at the top of the card, jumps to it.
- **Comment actions**: a workflow transition with `comment: true` is offered in the card's comment box as
  "Comment & <name> → <column>" beside the plain "Comment" (was "Save"): the comment is posted and the card moves along
  that transition in one transaction (a refused move posts nothing), the owner gets one ping with both. Defined per
  transition in the board (editor: "Comment action"; Schema v18 `board_transitions.comment`), never in code; refused on
  an agents-only edge or a fan-out. `Api#comment` takes `transition` / `column`; `KanbanApi.comment(id, body, move?)`.
  The local_v4 fixture marks Changes requested, Deploy failed, Reopen and Rework; `board.example.yml` marks Fixes needed.
- **Priority orders our side**: a card's priority (the `priorities` order, none last) decides which card a session
  adopts first, which ping is typed first, and the **approved queue** — the cards approved into one column (Awaiting
  merge: the merge order) by priority, then the oldest approval. Card JSON `approved_queue` `{column, position, of,
  ahead}`; the approve ping names the cards ahead; a "⇅ queue n/m" badge on the card face. Order only, nothing refused.
- **A session waiting on its own background work is not idle**: `SessionLive.phase` `background` (+ optional
  `background`, e.g. `1 monitor`, `3 shells`) — its turn ended, but what it started in the background (a watch on its
  tests, a shell) still runs and wakes it. The card face's tag says `⏳ 1 monitor · 6m` (how long it has waited, when
  the host reads it), the live line `waiting on 1 monitor · 6m 37s`, the card glows as working, and the face wears its own mood (looking down aside, slow blinks).

### Changed (breaking for hosts)

- **BREAKING: only the operator moves a card out of a parked column — Schema v19.** An agent can no longer take a card
  out of a `parked` column (Backlog), along any transition (`*` included), nor claim or register a session for a card
  that sits in one. A workflow that gives `by: agent` or `by: any` a way out of a parked column is refused on save AND
  on load, naming the transition. On a board with a parked column an agent creates cards only there, and only the
  operator's finish of a parent promotes its parked children. Migration: a host migration `Schema.migrate!(db, prefix:,
  to: 19)` (= `Schema.parked_exits!`, a data step, no DDL) rewrites every stored board: each such transition becomes
  `by: operator`, and a `"*"` catch-all is split so agents keep it from every other column. Rollback: nothing to undo —
  a v18 engine reads the rewritten boards.

### Fixed

- **A handoff's screenshots show once**: the card dialog's handoff panel no longer repeats every picture attached to
  the card — they show in Attachments; the panel's "UI change · N screenshots in Attachments ↓" brings that list into
  view. `kanban_handoff` refuses a `qa` that links or embeds one of the card's attachments (nothing written), naming
  it.
- **A failed board refresh is retried**: `useLiveRev` takes a new revision as seen only once its refresh landed; a
  refresh that fails is asked again on the next poll and its error is the live state's ("refresh failed: …"), so a card
  moved on the server no longer stays in its old column. `useFetch.reload` resolves to its outcome; `refreshOrThrow`.

## [0.1.0] - 2026-11-25

The first public release, together with [busyyaks](https://github.com/robertziel/busyyaks) 0.1.0 (its reference host;
the two always carry the same version). Pre-1.0 (0.x): the host config keys, the `Api` / `Tools` surface and the
schema steps may still change, each change recorded here.

### Added

- **A type only its lead starts** (`agent_types[].launchable: false`): the Launch bar never offers it and `Api#launch`
  refuses it; its lead's `kanban_spawn` still starts one. **`launch_label`**: the Launch bar button's own text.
- **An ended lead of an old session name is marked old** on the board's no-lead banner (`lead.ended.old_name`).
- **The running lead hears about its workers**: one ping when a worker on its board asks, hands off,
  blocks or ends holding open cards, and on the progress watch's first step. None on a comment, when the lead acted or
  when no lead runs. A session's pings go one at a time: a row that may already sit in its input, then the operator's own,
  then lead pings, then the rest. Lead pings survive the watchdog's release of the worker.
- **The progress watch covers an approved gate card its agent must carry on**; at its last step the card waits for the
  operator instead of counting as "agent on it".
- **Hermes's dangerous-command panel is a session dialog**: `SessionDialog.parse` reads it from real
  screens (digits answer it; its countdown is never hashed; "Show full command" is shown, never clickable), and the
  notifier's dialog scan also reads a session whose screen shows `blocked` (Hermes keeps no status record).
- **On hold** (schema v15): the operator parks a card where it sits — `Store#hold` / `Api#hold`
  (`cards.on_hold_at` / `on_hold_by`). A held card keeps its column and leaves the flow: the board's normal view (the
  header's "On hold · N" toggle shows the held cards in the same columns), every count, waiting list and watch, and
  every agent's sight (Tools answers "no card N" through any field; `kanban_board` leaves it out). Putting it on hold
  releases its owner session and assignee and drops its pending pings; only the operator moves it; a terminal column
  ends the hold; released, it returns ownerless to the bottom of its column for the lead to adopt. React:
  `KanbanApi.hold?`, `BoardView.onHold?`, the card dialog's Put on hold / Release hold.
- **Attachments as one row of miniatures**: the card dialog's Attachments section is one sideways-scrolling row of
  tiles, newest first (`newestFirst`), the newest marked "latest"; each tile's caption has its file name, time and a
  link to the comment that shows it (`commentOf`); deleting a file a comment shows says that comment keeps a broken
  link. Pictures and videos open the lightbox, which now has a Delete (a picture or video
  tile has no delete of its own); any other file downloads and keeps a ✕ on its tile. An "attached" event whose file no
  comment shows keeps the tile in the timeline, also with details hidden (`eventFiles`). Runs of pictures in markdown
  render as one row (`kb-att-strip`, `AgentsKanban::Markdown#strips`). A tile's comment link (and every comment
  reference) lands on the entry: an instant scroll, top-aligned when the entry is taller than half its scroll box, the
  entry focused; re-aligned while the pictures above it load, for `JUMP_SETTLE_MS` (5 s) or until the reader scrolls,
  taps or types (`jumpTo`, `lib/card.ts`) — a picture loading later no longer moves the view.
- **Video player in attachments**: mp4 and webm attachments (`video/webm` is a new allowlist type, recognised by its
  EBML header's `webm` DocType; Matroska is refused) carry `video: true` in the attachment JSON and are served inline
  (`AttachmentPolicy::INLINE_VIDEOS`, `INLINE`). The card dialog shows each as a first-frame thumbnail with a play
  button; a click, or a click on its file chip in a comment, plays it in the lightbox with the browser's controls. A
  host's page CSP needs `media-src 'self'`; answering `Range` lets the player seek.
- **Workflow miniature**: the board header's Workflow button shows a small square icon (24 px, the button one header
  control high) before its "Workflow" label: a chunk of the board's real workflow tree, for illustration — the editor's
  own drawing (`layoutGraph`: the column cards with their type tiles, the arrows) through a square window on the
  board's first two columns (`miniCrop`); its title gives the counts. `WorkflowMini`, `miniCrop`, `miniLayout`,
  `MINI_PX` (24) exported.
- **Approve with rebase**: an approval whose green CI answer carries `rebase: {state, base, base_sha}` (the PR
  conflicts with its base) is accepted and marked needs rebase (card JSON `needs_rebase`); the one approve ping tells
  the owner to rebase, re-run CI and merge on green; its onward move waits until the step's checks are green with no
  conflict (`Store#rebase_watch_pass` clears the mark on the watch pass). A forced approval marks nothing.
- **Approved and carried on**: a gate card the operator approved whose next step is its agent's named transition
  (Awaiting merge after the final Approve) no longer counts as waiting for the operator. The boards, `Api#waiting` and
  `Store#waiting_counts` / `#waiting_cards` carry it apart as `approved`; card JSON `carried_on`; `Board#agent_next`;
  the board header says "N approved · agent on it" and the card face "✓ approved · <owner> merging". SPEC § 9.
- **Force approve**: the card dialog shows a **Force · skip CI** button (a dashed warning-hue pill with a skip icon)
  beside every approve button on a host with `approval.requires_green_ci` — the same approval without the green-CI
  gate. `Store#approve(force: true)`, `Api#approve` body `force: true` (operator only; no MCP tool; an agent move with
  `force` is `Denied`; refused on a host without the gate); the activity ends "(forced: CI not asked)" and the owner's
  ping says to take the next step only once the PR's checks are green. `KanbanApi.approve(id, approved, force?)`.
  SPEC § 4 + § 6.
- **Card-face picture**: decorated cards carry `media` = their newest live picture attachment (`{id, filename, url}`;
  png / jpeg / gif / webp, newest by `created_at` then id; `null` when none). The board face shows it under the cover
  at a fixed height, lazily loaded. SPEC § 4.
- **Working glow**: the optional `KanbanApi.boardLive(slug)` port (one answer for the whole board, polled every 3 s)
  makes a card whose owner session is working with a phase read off its screen (thinking · tool · writing · subagents)
  glow blue (`.kb-card.agent-working`, new token `--ak-working`). No glow without that evidence, for a card in a
  `done` / `cancelled` column, after a failed poll (the header shows `agents · <reason>`), after a board switch until
  the new board answers, or when no answer came for 2 polls (`agents · live state unknown`); needs-you wins; steady
  under reduced motion. `useLivePoll` takes `{key, staleAfter}`. SPEC § 1.
- **Agent faces**: `AgentFace` draws every agent identity as two eyes on a disc in its type's colour
  (`--ak-face-type-<type|role>`), its mood from the live state shown by the eyes alone (CSS only; a still pose under
  reduced motion). `Avatar`: an agent wears its face; a person shows their picture from `avatar_url`, else the initials.
  The card and board JSON carry `agents` (agent name → registered type; the newest registration wins); `owned_cards`
  adds `agent` and `type`.
- **Presence**: `Store#presence(slug, live:)` = the registered sessions at work on each card now (`why`: `blocked` on a
  dialog there · `tool` its running tool names the card · `activity` it wrote on the card this turn; ownership alone is
  not presence). The card dialog shows one small label per present agent (`AgentsAtWork`); the optional
  `KanbanApi.boardPresence(slug)` port puts their faces on the card faces. SPEC § 9.
- **The PR watch**: a `ci:` port that answers the optional `closed_prs(card)` → `[{role, number, closed_at, why} |
  {error}]` has every unarchived card outside a terminal column asked on each notifier watch pass
  (`Store#pr_watch_pass`, `Notifier#pr_watch`); a PR closed without merging is told ONCE per close (`ci_watches` kind
  `pr_closed:<role>`, ref = `closed_at`): a comment by `system_author` on the card and a `pr_closed` ping to the owner
  session, with the host's reason. A PR the port could not read (`{error}`) is said beside the closes; a close with no
  positive `closed_at` or a blank `why` is refused, never told. SPEC § 9.
- **`<Board summary="folded">`** and **`<LaunchBar compact>`**: a folded header — waiting for you /
  waiting for CI first, the empty columns behind `+N empty`, columns sharing a `<Group>: ` label prefix as one pill
  (`foldSummary`) — and smaller `＋ <Type>` launch buttons. Both optional; the defaults render as before. SPEC § 6.
- **A `stuck` CI answer**: the approval gate's `approval_checks` may answer `state: "stuck"` (a check
  pending longer than the host allows). It holds the gate and is red like `failure`: the gate watch pings the owner once
  per `finished_at`; refusals say "CI is stuck". A handoff asks the port with `handoff_ci_url` (its `ci_url`, not written
  yet) on the card — a key only a handoff carries — so a host can refuse a build URL that is not the head's at the handoff
  and never on an Approve.
- **`<Board cardTerminals>`**: an optional host renderer for the card dialog's **Terminals** section
  (the card's agent sessions as live terminals); absent or `null` for a card = no section. `KanbanHostValue.cardTerminals`.
  `Store#card_sessions(id)` (the open registrations working on a card) and `Store#terminal_event` (a `terminal` audit
  event on every card a registered session owns).
- **The live agent line**: an optional `KanbanApi.sessionsLive(id)` port; the open card dialog
  polls it and shows what the owner session does now (thinking / writing / running a tool / writing a comment on this
  card / waiting for you / idle, with the turn's time and tokens) above the newest comment, and a pulsing dot on each
  running session's newest comment. SPEC § 9.
- **`kanban_pr_assign(id, pr_url, role, author)`**: the agent that opened a PR assigns it to its
  card — metadata `prs.<role>` = the URL, merged into the card's metadata (`Store#assign_pr`). The MCP instructions
  tell agents to call it at once after opening a PR; a host reads a card's PRs from it, never from branch names or text.
- **PR roles port**: `Store.new(prs:)` → `pr_roles(card)` → `{role => {repos:, required:, error:}}`;
  `kanban_pr_assign` refuses a role the host does not read, a PR on a repo its role does not take, a PR already on
  another card; an agent cannot move a card out of a working column into review / a gate / done while a required role
  has no PR (an operator drag is never refused: its move line says `(dragged: no <role> PR)`). SPEC § 1, § 9 (v14).
- **The PR watch keys each PR**: `closed_prs` may name a PR's `repo`; the watch key is
  `pr_closed:<role>:<repo>#<n>` (several PRs of one role are several closes), a close recorded under the older
  `pr_closed:<role>` key is not told again.
- **`kanban_pr_unassign(id, pr_url, author, reason)`** + `Api#pr_unassign`: the only way a PR leaves
  a card; the reason is logged and the entry kept in metadata `prs_removed`. An agent unassigns its own assignment or
  any on a card it is the assignee of; the operator any.
- `Store#unassigned_pr_mentions`: the PR URLs open cards name in their own text but do not hold —
  a read-only report for a human to confirm (a PR is never assigned from text).
- React `CardLink.unassign` + optional `KanbanApi.prUnassign(id, prUrl, reason)`: the operator's
  unassign action on an assigned PR's rail row — the "×" opens one line in the row, reason + Unassign (Enter sends,
  Escape cancels, a refusal is said under the box); no browser prompt / confirm.
- React `CardLink.group` + `LinkGroup.fold`: the rail lists PRs per role ("PRs · local", the tag
  repeating the role left out) and never folds them; a PR row's `#N <repo>` label wraps at `_ - . /` instead of being
  cut; `CardLink.struck` draws history (a removed PR struck through, one line); chip
  text reads ≥ 4.5:1 on its tint; on a phone the rail spans the dialog's side columns.
- **Ruby port** (`AgentsKanban`, Ruby 3.4, Sequel on SQLite or Postgres): `Store` (cards, activity, labels,
  checklists, due dates, covers, parent cards, metadata), `BoardRepo` (each project's board in the database: columns,
  column types, named transitions; seeded from a template), `Schema` (migrations a host pins step by step), `Api` (the
  operator API, every method `[status, body]`), `Tools` (the `kanban_*` MCP tools and their instructions, worded from
  the host's config), `Attachments`, `Markdown` (server-side, raw HTML dropped), `CardLinks`, `BacklogMd` (read-only
  Backlog.md tasks).
- **Column types** that carry every rule (workflow v3, a fixed set): `parked`, `queued`, `working` (several per
  board), `review` (review rounds counted per column, a configurable limit), `gate`, `done`, `cancelled`.
- **Gates**: agents hand work over only through `kanban_handoff` into a gate; a gate's one forward operator exit is
  the approval; an agent leaves a gate only once approved; an approval can wait for green CI. Approval CI is read
  ahead for every gate card (`Store#approval_prefetch_pass`), a handoff into an approval gate is refused until that
  step's checks are green, Approve is refused on commits pushed after the handoff, and a card counts as waiting only
  while its Approve would pass (`Store#gate_hold`, schema v10).
- **Flags** instead of a Human input column: `kanban_ask` flags a card `needs_operator` where it sits (the operator's
  comment answers it), `kanban_block` / `kanban_unblock` flag an external blocker with a reason and a URL; flagged
  cards refuse agent moves, count as waiting for the operator and get one reminder after `flags.reminder_hours`.
  `BoardRepo#migrate_v3!` moves stored v2 boards (ask column → flags, handoff / approved → gate).
- **Column rename**: `BoardRepo#rename_columns!` renames column keys / labels and transitions on every stored board
  that holds them, the cards, their review rounds and their move entries following; the inverse maps undo it.
- **Agent sessions**: a registry of the sessions working each board, launches with concurrency caps per type and
  project, adoption and spawning by column type, a watchdog that releases the cards of a session that is gone.
- **Notifier**: types the operator's comments and answers into the owning session, and turns a session stopped on a
  permission dialog into a question on its card (`SessionDialog`), answered from the board.
- **React port** (React 18, TypeScript): `Board` (drag and drop, filters, list menus, keyboard shortcuts), `CardDialog`,
  `BoardEditor` (the workflow graph, laid out left to right by `@dagrejs/dagre` — the port's one runtime dependency, a
  host adds it to its package.json — with edge labels placed off the nodes and many-to-one transitions drawn as one
  bundle or a note, the ranks folded into rows so the whole board fits its box at ≥ 11 px text; `lib/graph` exports
  `layoutGraph` (= `foldGraph(rankGraph(…), maxWidth)`: dagre once, a fold per box width), `withMoved`, `planTransitions`, `pathOf` (a polyline with rounded corners), `wrapLabel`,
  `MIN_TEXT_ZOOM` in place of the hand-layout helpers `drawableEdges`, `edgePath`, `fitViewBox`, `nextPosition`,
  `NODE_W`, `NODE_H`), `MarkdownEditor`,
  `LaunchBar`, over injected `KanbanApi` / `LaunchApi` ports;
  `kanban.css` themed through `--ak-*` tokens.
- **Schema v9**: `board_columns.x` / `y` dropped — the graph layout is automatic and never stored; a board column is
  `{key, label, type, hide_after_hours?}` (an `x` / `y` is refused as an unknown key; `Board.auto_layout` is gone). A
  host pins it with a new migration (`Schema.migrate!(db, to: 9)`, rollback `Schema.restore_xy!`).
- **Host config** (`config.example.yml`): launchers, agent types, caps, gates, timings, table prefix, theme, every key
  documented and validated at load. The example is generic: no host names, no model names, `max_sessions: 0`. An
  agent type with no launcher given takes its `spawn_launcher`, else its only launcher, else the launch is refused —
  never a launcher the code picks.
- **Quality gates**: `scripts/ci/test.sh all` (RuboCop with Cookpad's style guide, ShellCheck, the Ruby suite on
  SQLite and Postgres with coverage floors, TypeScript, ESLint, Prettier, vitest, dependency audit, gitleaks) in
  Docker; a signed overcommit pre-commit hook; GitHub Actions runs the same `all` on the public repo.
- Community files: [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md),
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), issue and pull request templates, and [NOTICE](NOTICE).

### Fixed

- **CI: the React suite runs alone**: `scripts/ci/test.sh all` runs lint, both Ruby suites, audit and secrets at once,
  then `react` with the runner to itself. Beside the two Ruby suites it shared GitHub's 4 vCPUs and random tests timed
  out: runs 44430241873 (`feature/card-pr-lists`, 2026-11-19) and 45395693342 red, 45401030980 green with this change
  (`test.sh all` 2 min 11 s).
- **The Links rail never grows wider than itself**: a row's chips wrap among themselves and a chip
  wider than the row ends in an ellipsis (the popover has the full text); the rail's grid track is its own width. Many
  chips, or a long one (`base: feature/live-agent-status`), scrolled the whole rail sideways on a phone, its labels cut.

### Changed

- **Agent-facing text**: no tool text tells a session that was not launched to register itself: `kanban_register` is
  "only when the operator explicitly asks you to"; a session started by hand works the board only when the operator asks.
- **Green CI is a gate column's setting, off by default**: `requires_green_ci: true` on a GATE
  column (Board, Schema v16 `board_columns.requires_green_ci`, `rules.green_ci`, the editor's "Requires green CI"
  checkbox, the gate's card "waits for you · CI") makes the approval out of that gate and a handoff into it wait for
  green PR checks — the prefetch, gate hold, gate watch and Force exist only there. **Breaking**: the host config's
  `approval` key is removed and refused, naming the move; after the v16 migration no gate asks CI until its board sets
  it. A Store without a `ci:` port refuses to save a board that sets it. README § Use case: a gate that waits for green CI.
- **Board header, one grid**: summary pills, tools and filter controls share one height (28 px) on one row pitch; the
  summary rows sit over the filter row and the tools (live · Archived · Workflow · ?) end that row. Under 760 px it is
  one column: summary, filter, tools on one row. DOM (Tab) order = reading order: summary, filter, tools. The filter
  (`.kb-filter`) and the new `.kb-tools` are children of `.kb-head`; the header's `.spacer` is gone.
- **The idle watch skips only the card whose PR the `ci:` port cannot answer**: `[id, "CI skipped: <why>"]`
  for that card, the others still pinged — one bad assignment no longer silences the watch for every project.
- **Public: Create PR** on the private local-repo board (`fixtures/boards/local_v4.board.json`): "Open public PR" moves
  the card from Local: Deploy check into the new working column Public: Create PR, where the agent opens the public
  PR; the agent's "Public PR opened" moves it on to Public: Agent review; Cancel and Rework list it.
  `local_v3.board.json` is kept, frozen.
- The approve button names its step ("✓ Open public PR → Public: Create PR"), not always "Approve"; `ApprovalStep.name` is a
  `string` (a step is a named transition), no default.
- `splits(items, k, fits?)` has no cap: it yields only the splits whose runs fit, so the height fold searches every
  width-feasible split. `foldRows(base, rows)` is exported (one fold of a given split).
- The workflow graph's fold takes the box height too (`foldGraph(base, maxWidth, maxHeight)`): of the splits into rows
  that keep the width, the one that fits the height best — the 15-column local board shows whole at 1920 × 1080.
  Splits too wide are skipped undrawn; the editor re-folds 120 ms after a resize settles.

### Changed (breaking for hosts)

- **BREAKING: `Store.new` requires `prs:`** — the PR roles port, `pr_roles(card)` →
  `{role => {repos:, required:, error:}}`; without it the Store raises `ArgumentError` at construction. Migration: pass
  `prs:` (a host whose cards carry no PRs passes an object whose `pr_roles` answers `{}`). A host that wrote
  `metadata.prs` itself moves to `kanban_pr_assign` / `Store#assign_pr`.
- **BREAKING: a card's PRs are a list — Schema v14** (a card changes several repos and every
  PR must show). Metadata `prs` was `{role => url}` (one PR per role, re-assigning replaced it); it is now
  `[{url, repo, number, role, by, at}]` and `kanban_pr_assign` ADDS (it never replaces). A host that reads
  `metadata.prs.<role>` reads the list instead (every entry of the role). Migration: a host migration
  `Schema.migrate!(db, prefix:, to: 14, prs: <the Store's PR roles port>)` (= `Schema.prs_to_lists!`: text naming several
  PRs → one entry each, a role key the host does not read → the one host role whose repos hold the PR's repo, a PR in no
  role → `prs_removed` only when the port's optional `unread_reason` says why, anything else raises; rollback `Schema.prs_to_roles!`, refused while a card
  holds what v12 cannot); a `{role => url}` left unconverted is refused on read.
- **`face_roles` and `avatar_url` are required host-config keys** (null allowed; a bad value fails at load):
  `face_roles` = null or `{role: [name globs]}` (a subagent whose name matches wears that role's colour);
  `avatar_url` = null or an https template with `{sha256}` (the SHA-256 of the trimmed, lower-cased email, e.g.
  Gravatar with `d=404`). Add both before upgrading.
- **`SessionsLive.present` is required**: a `sessionsLive` answer without the `present` list is a failed read (the
  dialog says so), never "nobody is here".
- **The workflow graph runs top to bottom, as a flowchart**: `BoardEditor` draws each column as a
  card (type icon tile, label, mono type line, a status pill from `typeBadge`) on a dotted canvas; dagre lays it out
  top to bottom along the board order (branches side by side), every route orthogonal with its label as a pill on the
  line, a route against the board order dashed. `lib/graph`: `layoutGraph(columns, transitions, {typeLabel, badge})`
  is the whole layout (`typeLabel` required; a node dagre leaves unplaced throws; no fold: the graph scrolls down);
  `rankGraph`, `foldGraph`, `foldRows`, `splits` and the
  `maxWidth` / `maxHeight` options are gone; `Layout.rows` is gone; `Route.ortho` is replaced by `Route.back`. `Layout.warnings` lists what the drawing
  could not keep (shown in the editor); `LayoutOpts.retries`; `Layout.tries` counts the dagre layouts it took; `wrapLabel` wraps onto as many lines as a label needs;
  a dragged card's routes stay orthogonal (`withMoved`); the port is on the card's right side, live only on the card in
  focus. New
  exports: `typeBadge`, `labelW`, `nodeH`, `subY` and the card's offsets (`TILE`, `TILE_X`, `TEXT_X`, `TITLE_Y`, …).
- **`launchers[].kind` is required**: the CLI family the command is, one of `Launch::KINDS` —
  `claude_code` (the argv every launcher had so far: `--model`, the prompt, `--remote-control <session>` LAST) or
  `hermes` (`-m <model>`, `-q <prompt>`, no remote control). A host config without it fails `HostConfig` with
  `launchers[<key>].kind must be one of claude_code, hermes (got nil)`. **Migrating:** add `kind: claude_code` to
  every launcher — the argv stays byte for byte what it was. `Launch.argv` takes the prompt as `prompt:` (a host
  that passed it in `extra:` gets the same argv for `claude_code`; `hermes` needs `prompt:`), and `Launch.plan`
  carries `kind` + `remote_control` (what the host checks came up).
- **`CardLinks` runs no git.** `CardLinks.build` takes a required `git:` port (`branches`, `default_ref`, `files_at`;
  SPEC § 1): a checkout's repo config can make the git CLI run programs (filter drivers, textconv, fsmonitor), so how
  a host reads it — and inside which limits — is the host's. `CardLinks.branches`, `file_at?`, `default_ref` and
  `GIT_ENV` are gone; a host that passes no port fails on the first build (`ArgumentError`).

[0.6.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.6.0
[0.5.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.5.0
[0.4.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.4.0
[0.3.1]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.3.1
[0.3.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.3.0
[0.2.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.2.0
[0.1.0]: https://github.com/robertziel/busyyaks_agents_kanban_module/releases/tag/v0.1.0
