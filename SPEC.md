# agents_kanban — the contract

One kanban engine for boards that agents and an operator share, embedded by any host app (the suites cover Sequel on
SQLite and on Postgres, React 19; one host may mount several React apps). Nothing in it is a
server, a route, a daemon or a deploy; the host owns transport, auth, identity and capture. Where this file and the
code disagree, `ruby/` + `fixtures/` win and the fix starts there.

## 1. Ports (what a host injects)

| port | ruby | react |
|---|---|---|
| database | a Sequel `db` handle; tables from `AgentsKanban::Schema.migrate!(db, prefix:)`, run by the HOST's migration | — |
| host config | `AgentsKanban::HostConfig.load(path)` (YAML or JSON, § 2b) | arrives inside the board JSON (`config`) |
| boards | in the engine's tables (§ 2a): the host's data migration calls `BoardRepo#seed!` once with its template (`board.example.yml`) and its project slugs; `Store#board_of(slug)` from then on | arrives inside the board JSON (`board`: shape + rules + types) |
| markdown | any object with `card(md)` / `inline(md)` → HTML; `AgentsKanban::Markdown.new(attachment_url_prefix:)` is the shipped one (commonmarker, raw HTML dropped) | never renders markdown; shows `*_html` |
| clock | `clock: -> { epoch seconds }` on Store / Attachments / Notifier | `Date.now()` |
| projects | `boards: ->(slug) { exists? }` on Store (also the only slugs a board is instantiated for); `projects: ->(slug) { {slug:, path:, remote:} \| nil }` on Tools / Api; `backlog: ->(project, board) { BacklogMd.read(path, board:, status_map:) \| nil }` — the status map's values are column TYPES; a status whose type the board has no column of is an error on the task, never a refusal of the board read | the `slug` prop |
| identity | the ENTRY POINT: `Api` = the operator (`by:` = their name), `Tools` = agents (`author`), `Store` flags `agent:` / `operator:` | `me` prop (the operator's name) |
| delivery | `client` on Notifier / `sessions` on Tools and Api (`-> [live tmux session names]`): `notify(session:, socket:, text:)`, `agents`, `dialog(session:, socket:)`; raises `Delivery::Unavailable` / `Refused` | — |
| launch | `launcher:` on Api: `name(project:)` → a free tmux session name; `start(session:, project:, type:, launcher:, argv:, prompt_template:, vars:)` → the host's result Hash (it renders the prompt with `Launch.render(template, dir: …, **vars)` and types it); raises `Delivery::*`. `grace:` = seconds a registered session counts as running before it is live (the watchdog grace) | `LaunchApi` prop of `<LaunchBar>`: `launches(slug)`, `launch(slug, {type, launcher})` |
| dialog press | `press: ->(session:, socket:, hash:, key:)` on Api (the host's launcher `answer` op) | `api.dialogAnswer` |
| attachments | `root:` directory + `AttachmentPolicy.new(max_bytes:, types:)` from the host's settings | `api.attach` |
| transport | — | the `api: KanbanApi` prop (react/src/api.ts): every call the board makes |
| dictation | — | optional `dictation: DictationApi` prop of `<Board>` (react/src/lib/dictation.ts): `shortcut` (a `KeyCombo` or null, lib/shortcut.ts) + `transcribe(wav, prompt)` → `{text, words: [{word, start, end}]}` (16 kHz mono 16-bit WAV; `prompt` = the text confirmed so far), rejecting with the server's reason. The host's own route to its speech server (e.g. an OpenAI-compatible `/v1/audio/transcriptions`); absent = no mic anywhere |
| live agent line | — | optional `api.sessionsLive(id)` → `{sessions: {name → SessionLive}}` (react/src/types.ts): what the card's agent sessions do now — `state`, and while working `phase` (thinking · tool · writing · subagents · background), `elapsed_s`, `tokens`, `tool`, the `card` a comment tool writes on, `subagents`, `background` (optional: the background work a `background` phase waits on, e.g. `1 monitor`), `agents` (optional: its running subagents, `SubagentLive` `{name, description, elapsed_s, tokens}` each — `[]` = none run, absent / null = not read); a field the host cannot read is null. The open card dialog polls it every 3 s (`useLivePoll`); absent = no live line |
| board working glow | — | optional `api.boardLive(slug)` → `{sessions: {name → SessionLive}}` (`BoardLive`: no `present` — who is at work on a card is `boardPresence`), ONE answer for the whole board (at least each card's owner session): the board polls it every 3 s (`useLivePoll`); a card whose owner session is `working` with a `phase` glows blue (`.kb-card.agent-working`, token `--ak-working`), and every card with an owner session and an assignee carries a tag beside the assignee's face saying what that session does now (`.kb-owner-status`, `lib/agentLive.ts` `ownerStatus`: the phase / tool + elapsed · `needs you` · while idle what the card waits for — `waiting for your answer` / `waiting for CI` (`gate_hold`) / `blocked externally` / `waiting for you` — else `idle` / `finished` · `unknown` · `not running` when the session is missing from the answer; none for a card waiting for a worker, in a done / cancelled column, or while the poll fails); the answer is keyed on the slug (a board switch drops it at once) and dropped after 2 polls with no newer one ("live state unknown"); absent = no glow, no tag |
| checkout (git) | `git:` on `CardLinks.build` (required, no default — the engine runs no git): `branches(project)` → Set of branch names (local + remote-tracking, remote dropped), `default_ref(project)` → the checked-out branch ("HEAD" when detached / unborn), `files_at(project, refs, files)` → `{file => first ref that has it}` (paths with `..` are never asked); a port that cannot read the checkout raises | — |
| git host web URLs | optional `web:` on `CardLinks.build` and `CardLinks::Refs` (default: GitHub's, `CardLinks::Github`): `repo_url(remote)` → the repo's web URL or nil, `commit_url(remote, sha)`, `branch_url(repo, encoded_branch)`, `blob_url(repo, ref, path, project)` (nil = no file link: ref is "HEAD" on a detached or unborn checkout, which the project says), `pr_segment(repo)` (the PR path word: "pull" GitHub, "pulls" Gitea), `pr_repo?(repo)` (may a bare "PR #N" link to the repo of the card's pr_url: the port knows github.com / its own hosts only, so an agent-set pr_url never points them elsewhere) — a host with other git hosts passes one object that answers per remote's host | — |
| navigation | `card_path:` on `CardLinks::Refs`; `card_url: ->(slug, id) { absolute URL }` on Tools (required): every card a tool returns carries it as `url` | `navigate`, `projectHref`, `cardHref` props; `view` / `onView` own the URL |
| PR roles | `prs:` on Store (**required**, `ArgumentError` without it; a host whose cards carry no PRs answers `{}`): `pr_roles(card)` → `{role => {repos: ["owner/name", …] \| nil, required: bool, error: nil \| "why"}}` (`repos` = every repo a PR of that role may be on — a card may change several repos, e.g. a host and an engine it vendors; `nil` = any; `error` = the role takes no PR now: an assignment under it is refused with it) (raises `Delivery::Unavailable` with the reason when the host cannot say) — the roles `kanban_pr_assign` takes on that card, and the ones an agent must have at least one PR of before it moves the card out of a working column into review / a gate / done | `CardLink.group` (a sub-section of the rail: a PR's role) |
| launch plan | `AgentsKanban::Launch.plan(config, type:, session:, slug:, launcher:, cards:)` → `{argv, agent, prompt_template, vars, model}`; `Launch.render` | — |

## 2. Boards (in the database) and the host config (`config.example.yml`; `HostConfig`)

### 2a. A project's Board — `Board`, kept by `BoardRepo` (tables `boards`, `board_columns`, `board_transitions`)

A project's board is **data in the engine's tables**, edited by the operator in the graph editor (React `BoardEditor`,
the board's Workflow button) through `Api#board_shape` / `#board_shape_save` / `#board_shape_reset`, read by agents with
`kanban_workflow`. It is the value object every rule reads (`Store#board_of(slug)`); the host config carries settings only.

```
{ "columns":     [ { "key": "todo", "label": "To do", "type": "queued", "hide_after_hours": 72 }, … ],   # board order = list order
  "transitions": [ { "name": "Start work", "from": "todo", "to": "doing", "by": "any" }, … ] }
```

**Fold** (`hide_after_hours`): a card in the column with no update (`cards.updated_at`) for that many hours
is folded behind its list's "Load older" in the Board — a VIEW rule: nothing is archived, moved or hidden from agents.
Optional on input (absent = the type's default: `done` 24, `parked` 168, every other type 72), an integer
0..`Board::MAX_HIDE_HOURS` (0 = never folded), always present in `to_h`, `rules.hide_after_hours` ({key => hours}) and
`Api#board`'s `columns[].hide_after_hours`; edited per column in `BoardEditor` ("Fold after (h)"). The Board's default
order is "Last modified" (`updated` desc), drawn in day groups (Today / Yesterday / a date); a filter shows folded
matches too.

**Required CI checks** (`ci_required`; the board's third, optional top-level key): `{repo => [check names]}` — the status contexts / check runs that gate each repo's PR (`owner/name`, or `host/owner/name` on another git host; a `github.com` host is refused; repo names case-insensitive, the spelling written is kept; each list non-empty, unique, every name one line with no surrounding space — a name may hold commas, slashes, brackets and spaces, `CI / Tests (linux, arm64)`). ONE parser: `CiRequired.parse!` (`ci_required.rb`, stdlib only, loadable without any gem; `CiRequired.lookup(map, repo)`). Absent / `{}` = none; `Board#to_h` carries the key only when non-empty (a board without it stays byte-identical), `Board#ci_required` / `#ci_required_for(repo)` read it, `BoardRepo#json` / `Api#board_shape` return it always (`ci_required`, `{}` = none) and `Api#board_shape_save` takes it. Stored in `boards.ci_required` (Schema v23, JSON text, null = none). A save replaces the whole board: one WITHOUT the key clears the stored checks. The engine only STORES and validates it: which checks a host's CI port reads is the host's. **On save only**: `Store#board_save` refuses a board with a `requires_green_ci` gate and no `ci_required` (`column <keys>: requires_green_ci needs ci_required — the checks that gate each repo's PR ({repo => [check names]}); the board names none`); a stored board without it still LOADS (an upgrade must not break every gated board) and its gate answers through the ci port. The TEMPLATE never carries one (refused on save as the template and by `seed!`); `reset` to the template KEEPS the project's own; every rebuild of a board from rows (`rename_columns!`, `migrate_v3!`) keeps it. Edited in `BoardEditor` ("Required CI checks": a row per repo, its checks one per line); a row with no repo, a repo of no `owner/name` or `host/owner/name` shape, a repeated repo, no check or a repeated check is marked at its field and not sent (the editor tests the plain shape only: the grammar stays `CiRequired`'s, its refusal shown in the banner).

**Green CI** (`requires_green_ci`, a GATE column's own setting — was the host config's
`approval.requires_green_ci`): `true` = the approval step leaving this gate (`Board#approvals`, `from` = the gate) asks
the host's `ci:` port before it approves, and a `kanban_handoff` into the gate asks it before anything is written (both
below, host config `approval` row → "the green-CI gate"); the prefetch, the gate hold, the gate watch and the Force
button exist only for such a gate. Optional on input, **absent = `false` = CI is never asked there** (the default: a
board asks CI only where its workflow says so); `true` on a column of any other type is refused; `to_h` carries it only
when `true`; `rules.green_ci` = the gated columns; stored in `board_columns.requires_green_ci` (Schema v16, 0/1);
edited per gate in `BoardEditor` ("Requires green CI"; the gate's card then says "waits for you · CI"). A board with such a gate also names its **required CI checks** (`ci_required`, below): `Store#board_save` refuses one that names none. A Store with no
`ci:` port answering `approval_checks` refuses to save a board that sets it (`Store#board_save`), and raises
`ConfigError` if a stored one asks it. How to set one up: README § Use case: a gate that waits for green CI.

**Column types** (`ColumnTypes`): what a column DOES. Changing a column's type changes its rules.

| type | flags | the rules it carries |
|---|---|---|
| `parked` | quiet | nobody listens; agents create here (and, on a board with one, only here); **only the operator moves a card out** (`operator_exit`: an agent's move out is `Denied` whatever the workflow says — a reorder inside stays —, `kanban_claim` / `kanban_spawn` refuse a card there, no agent type `takes` it (`ConfigError`), and a transition out of it `by: agent\|any` — a `"*"` source included — is `Invalid` on save and on load; Schema v19 rewrote the stored ones); a gone owner is released in place; `dependencies.promote.from` (Backlog, Waiting) |
| `queued` | listened · one per board | released work cards return here (`gates.watchdog.to`); `dependencies.promote.to`; the lead's ownerless work, each card started by the lead's `kanban_spawn` (To do, Queued) |
| `working` | listened | a work column — several per board (In progress, Author response); the FIRST one is `gates.watchdog.from` and `idle_column`; a released card in any other working column stays |
| `review` | listened | a further work column, an agent's or the system's; no watchdog move; review ROUNDS are counted per LOOP column (`review_loop.columns`; Agent review) |
| `gate` | waiting · listened · operator-only | the card waits for the OPERATOR: agents enter only with `kanban_handoff` (the host's `handoff` requirements); the gate's ONE forward operator exit is an approval step (`gates.approvals`); an agent leaves only along a named agent transition, once approved (Human review, Local deploy check, Awaiting merge, Human Check, Ready to merge) |
| `done` | operator-only · agents cannot create · finishes · terminal · one · quiet | `dependencies.done`; agents enter only from a gate, approved (a board without a gate: anyone may finish a card) and never leave; keeps owner / assignee as history (Done, Merged) |
| `split` | not listened · one per board · only on a host with `sub_boards` | the card waits while its SUB-BOARD runs (§ 2c): its owner is kept, nobody is told to work it, no watchdog and no flag reminder touches it; entered only by `Store#split!` (`kanban_split`, `Api#split`), left only by the engine (the sub-board finished) or the operator (a transition out of it `by: operator`); an agent's move in or out, and an agent's create here, is `Denied`; a named workflow edge into or out of it `by: agent\|any` is `Invalid` on save and on load (a fan-out `to: "*"` may name it — the Store refuses the agent's move) |
| `cancelled` | operator-only · agents cannot create · terminal · one · quiet | stopped: only the operator moves a card in or out; finishes nothing (a child of a cancelled parent still waits); keeps owner / assignee as history (Cancelled) |

`quiet` is a VIEW default, no rule: a column people rarely touch. In the board's **open on click**
column mode it starts as a narrow strip (below, § React: column modes).

**Flags on a card, not types** (SPEC § 4): `needs_operator` (`kanban_ask`, a dialog on the owner's screen; the
operator's comment clears it) and `blocked_external` (`kanban_block(reason, url)` / `kanban_unblock`; the operator's
comment clears it too). A flagged card keeps its column and refuses agent moves; a `needs_operator` card counts as
waiting for the operator wherever it sits, a card only `blocked_external` waits for the world (another card, CI, a third
party) and is never counted as waiting for the operator — not even in a gate (`external`); a move into a terminal column
(Done, Cancelled) clears both.

**On hold, the operator's** (v15; `Store#hold`): the operator parks a card where it sits — it keeps its column
and leaves the flow: the board's normal view, every count and waiting list, every watch, and every agent's sight (§ 4).

**Acknowledged, the operator's** (card 907, v22; `Store#acknowledge`): the operator marks a card waiting in a gate as seen — it
keeps its column, owner, approval and CI watch, stays on the board and in agents' sight, and only stops counting as
waiting for the operator (§ 4). Not On hold.

**Actors** are not a column field: who acts in a column follows from its type and its transitions' `by` — a gate is
the operator's (only the operator's step leaves it), a review / working column belongs to whoever holds the named
agent edges out of it (the host's prompts name the Reviewer Agent for an agent-review column, the Author Agent for an
author-response column), parked is the operator's, queued the lead's (it starts a worker per card with `kanban_spawn`). Local v3: Backlog —
operator · To do — Team Lead · In progress, Local / Public: Author response — Author Agent · Local / Public: Agent
review — Reviewer Agent · Local: Merged — the Author Agent's merge + deploy (system) · Local / Public: Human review,
Local: Deploy check, Awaiting merge — operator.

**Derived** (`Board#rules`, the one derivation; the client gets the same JSON): `default_column` = the FIRST column;
`waiting` / `listened` / `operator_only` / `agent_no_create` / `terminal` = the columns whose type carries the flag;
`gates.handoff` = the gate columns (`columns`) + the host's parameters; `gates.approvals` = the approval STEPS, each
`{from, to, then, name, final}`: for every gate, its ONE named `by: operator` transition FORWARD (into a non-terminal
column later in board order — two or more forward exits are a choice of route, a backward exit (Changes requested,
Rework) or Cancel is never an approval: no step); `then` = the ONE named transition agents may take out of `to` that
is not into a working column (else null); `final` = `then` is the done column (the agent merges and finishes). Local
v4: Local: Human review → Local: Merged (then Local: Deploy check), Local: Deploy check → Public: Create PR ("Open
public PR"; then Public: Agent review), Public: Human review → Awaiting merge (then Done, final); coding board: Human Check → Ready to merge (then Merged, final).
`gates.watchdog` = the first working column → the queued column; `dependencies` (only when the host enforces them) =
done / blocked (queued + working + review) / promote (parked → queued); `idle_column` = the first working column;
`review_columns`; the watchdog's watched columns = the listened ones. (No spawn columns since lead-first boards: the
engine starts no session on its own.)

**Validation** (`Invalid` with the reason; an operator's save refused; a stored board the host no longer fits raises
on READ naming the project — never a stand-in): ≥ 1 column; keys `[a-z][a-z0-9_]{0,39}` unique; labels non-empty; a known
type each (a v2 type — `asks_operator`, `handoff`, `approved` — is named with the pointer to `BoardRepo#migrate_v3!`);
no graph position (an `x` / `y` is an unknown key, refused — the editor lays the graph out every time); at most one column of each singleton type (queued, done, cancelled); a gate column needs
the host's `handoff` (not null); two gates approving into one column refused; **exactly one done column** on every
board (what "finished" means: a card there finishes a parent, a session whose cards all sit there is finished —
`Store#owned_cards`); the transitions as `Workflow` validates them (below).

**Workflow** (`Workflow`): `{name, from, to, by}` — `from` a column key, a list or `"*"`; `to` a key or `"*"` (a fan-out,
named together with its column); `by` operator | agent | any. Refused: unknown column / actor, duplicate edge, one name →
two targets from one column (case-insensitive like the lookup), > 200. Every move (web, MCP, handoff, ask, approve) needs
an edge for the actor (`Store#move_check!`: agent gates → workflow → parent dependency; ask / handoff run it BEFORE
writing, so a refusal leaves nothing behind); `move(transition: "Start work")` resolves a name. The engine's own moves
bypass the graph (watchdog release, answer-by-comment, dialog question / expiry, dependency promotion). A card JSON
carries `transitions: [{name, to, to_label, by}]` out of its column (+ `comment: true` on a comment action).

**Comment actions**: an optional `comment: true` on a transition (absent = false; `false` is never written
out) makes it a COMMENT ACTION — the operator's comment box offers "Comment & <name> → <to label>" beside the plain
"Comment" (which moves nothing). Refused (`Invalid`): a non-boolean, `by: agent` (the comment box is the operator's),
`to: "*"` (one target). Stored in `board_transitions.comment` (Schema v18, 0/1). `Store#comment(id, body:, author:,
operator: true, transition:, column:)` — `transition` must name a comment action out of the card's column for the
operator (else `Denied` listing the column's comment actions) — posts the comment, then `move`s along that edge, in ONE
transaction: any refusal of the move (every rule `Store#move` asks, the green-CI step included) posts nothing. The owner
gets ONE ping (the comment + "moved A → B", the coalescing of § Pings). `Api#comment(id, {body, transition, column?})`
→ 201 + `counts` when the card moved; 422 with the reason. A comment action may be an approval step's own transition
("Approve" with a comment): the move is that explicit approval, so a gate with `requires_green_ci` still asks CI and
a refusal posts nothing. React: `KanbanApi.comment(id, body, move?)`,
`commentActions(card.transitions)`; the editor's transition panel has a "Comment action" checkbox (off and locked for
an agents-only edge or a fan-out).

**Repository** (`BoardRepo.new(db, tables:, host:, known:)`): `fetch(slug)` = the project's rows, else — only for a
slug the host's `known` port confirms is a project (never a ghost row) — the TEMPLATE (slug `""`) instantiated as the
project's own rows (an INSERT of the `boards` row: two processes racing on a first read both end up with the winner's
rows; recorded as the system author's copy; no template → `Invalid`); `save` validates the whole board,
refuses to drop a column that still holds cards (live or archived — a card references its key) naming them, then
replaces the rows in one transaction; `reset` = the template again (same refusal); `seed!(template:, projects:, by:)` =
**the migration**: the template row, a board for every
project without one — the template's columns + the project's legacy `workflows` row (the first workflow version) when
there is one, else the template's transitions — then the legacy table dropped; `migrate_v3!(cards_t:, activity_t:,
by:, reshape:)` = **the workflow v3 migration** (every stored board, the template too: the ask column removed and its
cards returned to the column of their last move into it, flagged; handoff / approved → gate; stale questions cleared;
`reshape` {slug => {board, cards: {old key => new key}}} replaces a board's shape and moves its cards; one transaction,
`Invalid` names any card or board it cannot place). `Store#board_json(slug)` →
`{columns, transitions, rules, types, updated_by, updated}`.

### 2b. The host config — `HostConfig` (all keys required; `idle_watch` / `handoff` / `approval` / `owner_sessions` / `review_loop` / `session_boards` / `sub_boards` may be null)

| key | the rule it drives |
|---|---|
| `priorities`, `label_colors` | the enums (`gray` required); `priorities` is also the RANK, first = highest (§ Priority orders our side) |
| `system_author` | signs engine entries (`watchdog`, `ping`, dialog `question`, the template's copies), prefixes pings `[name]` |
| `attachment_url_prefix` | `<prefix>/<id>` (view) and `<prefix>/<id>/download` in JSON, snippets, rendered markdown and the comment→attachment claim |
| `launchers` `[{key,label,kind,command,args,via_shell}]` | the COMMANDS: `Launch.argv(config, type:, launcher:, prompt:)` is built by the launcher's `kind` (`Launch::KINDS`, one class per CLI family): `claude_code` = `[command, *args, ("--model", model), *extra, prompt, "--remote-control", session]`; `hermes` = `[command, *args, ("-m", model), *extra, ("-q", prompt)]`; `codex` = `[command, *args, ("-m", model), *extra, prompt]`; `pi` = `[command, *args, ("--model", model), *extra, prompt]`; `opencode` = `[command, *args, *extra, ("--prompt", prompt)]` — its TUI takes no model flag, so `Kind#model_by_host?` is true and the host passes `plan[:model]` in its own per-run config; `agy` = `[command, *args, ("--model", model), *extra, ("-i", prompt)]` (hermes, codex, pi, opencode, agy: no remote control); wrapped in `bash -ic` when `via_shell`. `args` / `extra` may set no option the kind sets itself (claude_code: `--model`, `--remote-control`; hermes: `-m`/`--model`, `-q`/`--query`/`--query-file`; codex: `-m`/`--model`; pi: `--model`; opencode: `-m`/`--model`, `--prompt`; agy: `--model`, `-i`/`--prompt-interactive`/`-p`/`--print`/`--prompt`); claude_code's appended pair is LAST and wins (Claude Code takes a repeated option's last value — measured on 2.1.317). `Launch.plan` carries `kind` + `remote_control` (what the host checks came up) |
| `agent_types` `[{key,label,launchers,model,prompt,agent_name,session_name,takes,max,max_per_project,under?,standalone?,launchable?,launch_label?,max_cards?}]` | WHAT a session is (the library ships none). `launchers`: the keys it may run (no default: a start names one — the UI's menu, `Api#launch`'s `launcher`, `kanban_register`'s `launcher` — or the type has only one; several and none named → `Invalid` with the keys: nothing picks one); `model`: `--model` value (`HostConfig::MODEL`: a letter or digit, then letters, digits and `. _ : / -`, so a `provider/id` passes and no option or path does) or null, or a map launcher key → value / null naming every launcher of the type (`AgentType#model_for`: a gateway launcher picks its own model); `prompt`: template typed after the start or null, placeholders `{slug} {dir} {session} {agent} {type} {cards}`; `agent_name`: the author name the session acts as, must contain `{session}` (`Store#session_for_author` resolves it back); `session_name`: the tmux name (must contain `{slug}`); `takes`: column TYPES whose ownerless cards the session ADOPTS at registration and from then on (the intake rule, `Store#adopt_ownerless`, on every board's columns of those types; fewest owned cards wins; the new owner is pinged) — on a lead-first host the lead takes the work types too, so an ownerless card is the lead's (one `assigned` ping) and it decides who works it; `under` (optional; LEAD-FIRST BOARDS): the lead type a session of this type runs under — such a session exists ONLY while the board's lead RUNS: started by the operator's `Api#launch` or by the lead's `kanban_spawn`, or registered by hand (`kanban_register`) while a lead the host started runs — the host vouches for it, the agent passes no key; it runs the lead's launcher (`Store#launcher_for!`: another one asked for → `Denied` 422, never swapped) and its registration carries `lead_id` = the lead's (Schema v12's `CHECK (needs_lead = 0 OR lead_id IS NOT NULL)` refuses the row without one); no lead running → `Denied` "launch the lead first", from the operator too. The lead type must have `max_per_project: 1`, list no launcher the type lacks, and be under none and not standalone (one level). `standalone` (optional, bool): a PLAIN session that runs without a lead — `prompt: null` and `takes: []` required. `launchable` (optional, bool, absent = true): `false` = the Launch bar never offers the type (`Api#launches` types carry `launchable`) and `Api#launch` refuses it (422) — only its lead's `kanban_spawn` starts one (a worker for a card); needs `under`. `launch_label` (optional, null = the label): the Launch bar button's text and the board's "no lead: press …" (`Api#launches` types and `Api#board` `lead` carry it) — the label stays the type's name everywhere else; refused on a type with `launchable: false`. EVERY type is a lead (some type is `under` it), `under` one, or `standalone` — anything else is a `ConfigError` (no type runs leaderless by omission: a revision that drops `under` is refused when saved, when loaded and by the host's launcher). `spawns_for` / `spawn_launcher` / `launcher_follows` are REMOVED (`ConfigError` naming what replaced them): the engine starts nothing on its own; `max` / `max_per_project`: caps (null / 0 = none); `max_cards` (optional, null/absent = no cap, else an integer >= 1, refused on a lead type — it owns many cards by design): the most OPEN cards (`Store#open_cards_of`: owned, not archived, not in a terminal column) one session of the type owns — a worker: 1, one worker per card (`Store#create` / `claim` / `set_owner` / `register_session` / `adopt_ownerless` below) |
| `concurrency` `{max_sessions}` | registered agent sessions running at once on the host: `Store#launch_check!` refuses the (N+1)th with who runs; `Store#concurrency` is the UI's `running / cap` |
| `owner_sessions` | `null` or session-name globs: `Store#set_owner` / `#claim` refuse a session that matches none; the React owner picker lists only matching sessions |
| `progress_watch` | `{stale_minutes}` (the key required; `null` = off, else an integer ≥ 1): the progress watch (§ 4 Progress watch, `Store#progress_watch_pass`) |
| `worker_watch` | `{wait_minutes}` (the key required; `null` = off, else an integer ≥ 1): a card waiting for a worker that long pings the board's running lead once and then counts as waiting for the operator (§ 4 A lead is never an assignee, `Store#worker_watch_pass`) |
| `idle_watch` | `null` or `{ci_ping_after_minutes (N), ci_comment_after_minutes (M), owner_idle_hours (X)}` on every board's WORKING column (`Store#idle_watch_pass`, needs the host's `ci:` port): PR checks all finished and no non-system activity for N min → ONE owner ping per CI completion, M min later still silent → ONE comment by `system_author`; a live owner with no activity and no commit for X h → ONE comment per idle stretch |
| `handoff` | `null` or `{requires_pr_url, requires_ci_url, qa_min_chars, ui_change_needs_screenshots}`: what `Store#handoff` requires on a board with a gate column (`qa` ≥ `qa_min_chars`, http(s) URLs required per flag, ≥ 1 picture attached when `ui_change` and the flag). A gate column on a host with `null` is refused on read |
| (`approval`) | **removed** (the key is refused, naming the move): whether a step asks CI is its gate column's `requires_green_ci` (§ 2). **The green-CI gate**: at a gate with `requires_green_ci`, every explicit approval (`Store#approve` = the Approve button, or `Store#move` with the step's own transition name) asks the host's `ci:` port (`Store.new(ci:)`, `approval_checks(card, step)` → the `pr_checks` answer for the PR that step is about; `step` = `{from, to, then, name, final}`) and is refused (`Invalid`, nothing moved or logged) unless `state` is `success` (an answer's `reason:` = the host's own refusal, e.g. a prerequisite PR not merged, said instead of the CI wording): no PR, `pending`, `failure`, `stuck` (the host's word for a check pending longer than it allows: red like `failure` — the gate watch pings the owner once per `finished_at`, the moment it became stuck), not read yet, no checks, or the port raising `Delivery::Unavailable` → the refusal names the step, the PR and what it saw. A board that sets it is refused on save by a Store without that port. **Prefetch** (Approve never waits for a CI read): the same question is asked, its answer discarded, for a card handed off into a gate an approval step leaves from (`Store#handoff`: see **Handoff on green CI**) and, on every `Notifier#watch` pass, for every unarchived card the operator can Approve — sitting in such a gate, or UNAPPROVED in a gate an approval step leads into (`Store#approve` approves it in place; card #511: such a card was never asked) (`Store#approval_pending`, the list `Store#approval_pending_cards` → `[[card, step]]` for a host's freshness guard; `Store#approval_prefetch_pass` → `[[id, state \| "no PR" \| "unavailable: <why>" \| "failed: <error>" \| "skipped: <why>"]]`; an unavailable or failed one (the port raised: the pass goes on to the next card) is logged once per change of reason and once when it answers again, the others still asked; every other gate card (approved, or a gate with no step) is listed `skipped` and logged once per change of why — nothing in a gate is silent) — a host that answers asynchronously (a poller answering recent requests) keeps every gated card's answer fresh; a card that left the gate is no longer asked; the same pass is the gate watch (§ 9, Schema v10: approvable now). **Handoff on green CI**: a `kanban_handoff` into a gate an approval step leaves from asks the same question BEFORE anything is written, for the card as it will sit there (the gate's column, the handoff's `pr_url`, and `handoff_ci_url` = its `ci_url` — a key only a handoff carries: a host may refuse a `ci_url` that is not the build of the head handed over, while an Approve or a watch pass asks only about the head's CI, so a rebuild never parks a card), and is refused (`Invalid`, nothing written) unless `state` is `success` — or `pending` with a non-empty `head:` (CI still running on the head handed over; a `reason:` on it is the host's wording of the run, not a refusal): `not handed off (→ <gate>): <PR> of card #N — <state>; hand off once CI is green` (unread → "CI not read yet (asked now — hand off again in a minute)", the port unavailable → "CI state … is unknown"; `pending` with no head, `failure`, `stuck`, `nochecks` and any other state's `reason:` stay refused). Green → the card arrives ready and the operator's Approve answers at once. Running → the card arrives HELD (`gate_state` = the hold, e.g. "PR #7: CI is still running", `gate_head` = that head, the handoff line adds "CI still running — waits in the gate until green"): the Approve still refuses anything but green, the gate watch logs "ready for your approval" once it turns green and pings the owner once when it turns red, and green on another head holds it as "new commits since the handoff". **Handoff in place**: a handoff with no transition from a card sitting UNAPPROVED in a gate whose approval waits for green CI (no agent edge leaves it: `handoff_targets` empty), or naming the card's own column, re-hands it there — the same checks, no move, the line "handed to <gate> again (in place): …", `gate_head` / `gate_state` re-pinned (a fix after red, new commits reviewed since the handoff). Refused (`Denied`) for an approved card, a flagged one (needs_operator, blocked), and anywhere else (a column that is not such a gate). **Needs rebase** (card 497): a green answer may carry `rebase: {state, base, base_sha}` — the PR's checks are green and nothing else refuses it, but it conflicts with its base (the host's word in `state`, e.g. `conflicts`; a rebase: missing any of the three strings is the port's error → refused). An explicit approval is then ACCEPTED: the card moves along the step (or is approved in place), a `ci_watches` row kind `rebase` records the mark (gate activity "needs rebase: PR #N conflicts with <base> (<sha7>) — approved; …"), card JSON gains `needs_rebase` = `{pr, state, base, base_sha, at}` (null = none), and the ONE approve ping says "approved: rebase onto <base> (<sha7>), re-run CI, then merge" — merge the base in, resolve keeping both sides, run the gates and a reviewer on the resolution, merge only once CI is green on the new head; a conflict it cannot resolve is a `kanban_ask` naming the files. While marked, any agent move out of the column but back to a working column (the next handoff, the move to done) asks the step's checks live and is refused (`Denied`, with what holds it: the conflict, CI pending / red / unknown) until they are green with no `rebase:` — then the mark clears ("needs rebase cleared: CI green at <head7> …") and the move goes on; every `Notifier#watch` pass asks each marked card the same (`Store#rebase_watch_pass` → `[[id, :cleared \| "held: <why>"]]`, logged once per change); a clear by the watch pass sends the owner ONE ping (reason `rebase_cleared`: "needs rebase cleared on PR #N …: CI green on <head7> — merge now, then …"), none while it holds, none when the agent's own move cleared it. The hold runs after every other move rule — the agent rules, the workflow, the blocks (a move refused anyway asks no CI and clears no mark); the mark's `ref` (the card's nth) is allocated in a savepoint and retried on a unique-key collision. Any move out of the column ends the mark. Every other refusal (draft, base, auto-merge, computing, red / pending / unread CI) is unchanged; a drag or a Force (CI not asked) marks nothing; a HANDOFF of a conflicting PR is still refused (`… — PR #N conflicts with <base> (<sha7>): rebase it and re-run CI; hand off once CI is green`): only the approval moves conflicts after it. A host answers a marked card (it carries `needs_rebase`) whose step PR has since merged with that merge's CI, so a card merged before a watch pass cleared its mark is not held for good. **Approve once CI is green** (v24): `Store#approve(when_green: true)`, `Store#move(when_green: true)` (the step's own name) and the comment action's `when_green: true` (`Api` bodies `when_green`: true | false | absent, anything else 422; with `approved: false` or `force: true` 422) turn the refusal of a RUNNING CI (`pending`, `unpolled`, `stuck`, no `reason:` of the host's) into a STORED approval — an explicit choice of the operator, never implied, refused for an agent (`Denied`) and with Force. The checks are asked live once; green approves at once as ever; failure, `nochecks`, a host `reason:`, no PR, an unavailable port, a PR already off the handoff's head, or a run with no head to pin (`gate_head`, else the answer's) are refused with today's wording. Stored: `cards.approve_when_green_at` / `_by` / `_head` (Schema v24), one `gate` activity line ("approval stored by X: … goes through once CI is green (…)"; storing again keeps the first), the card counts as held (`held`, never `waiting`), card JSON `approve_when_green` = `{by, at, head}` | null and `gate_waits_ci` (the hold is one a stored approval waits out — a client never reads `gate_hold`'s words). The `Notifier#watch` approval pass carries it out through the button's own code (`Store#move` / in-place approval with `through:`), approved by who stored it, the first time the step's answer is green AT the pinned head (a green answer naming no head keeps it waiting: fail closed) with no question or block open (re-checked inside the writing transaction: a cancel wins); the `approve` line says "went through on green CI; approval stored <time>", no "ready for your approval" line. Red keeps it (a green re-run of the same head goes through; the owner's `gate_red` ping as today); the PR's head moving, a handoff in place pinning another head (the same head keeps it), any other move out of the column, archive, split, Force or a drag clear it with a line; `Store#unapprove` cancels it (no move); an approval refused when it goes through (a dependency, a rule) clears it with the reason and the card waits for the operator; a port that is unavailable changes nothing; a hold keeps it. |
| `dependencies` | `true` = parent dependencies are ENFORCED on every board (`Board#rules.dependencies`); `false` = parents are recorded and shown only |
| `flags` | `{reminder_hours}`: a card flagged `needs_operator` / `blocked_external` that long gets ONE reminder comment by `system_author` (+ a ping to its owner) per flag (`Store#flag_reminders`, the notifier's watch pass) |
| `review_loop` | `null` or `{max_rounds, unresolved_label, unresolved_color, columns}`: `columns` = the LOOP columns (review column keys; any other review column — a coding board's QA — counts no rounds and has no limit). Entering a loop column from a work column or a gate counts a ROUND for it (`cards.review_rounds`; entering a work column by any move other than a named agent edge of the REVIEW column left — Rework out of a review column or a gate, Deploy failed, Start work (also after the operator parked a card at the limit in To do / Backlog) — starts over); at `max_rounds` an agent's loop move (loop → work, work → loop) is `Denied` naming the gate to hand the card to, and a handoff out of the loop column must give `review_summary` — the reviewer's SUMMARY counts `{fixed, resolved_by_argument, needs_human, open}`, integers ≥ 0, exactly those keys (missing or malformed → `Invalid`): it puts `unresolved_label` on the card (created on the board with `unresolved_color` when missing) only when `needs_human + open` is above 0, and the handoff line names the counts. The operator's move from a gate into the work column a loop column feeds by a named agent edge (Changes requested) allows exactly ONE more round of that loop (`review_rounds._rereview`), then the card goes back to the gate without the label; so does the operator's drag from the loop column itself into that work column once the rounds are used up (no gate is reachable from the work column: the limit would leave the author no move) — below the limit that drag changes nothing. The "0 open threads" exit is the agents' rule (the host's prompts): the engine counts rounds, it reads no review threads. `null` = every review column counts rounds, nothing limited |
| `session_boards` | `null` or `{slug_prefix, idle_hours, board}`: a board of ONE agent session, attached to no project. `slug_prefix` `[a-z][a-z0-9_-]*:` (e.g. `session:`); the board's slug = prefix + the tmux session name (`Store::SESSION`); a host project slug starting with the prefix is shadowed. `board` = its shape `{columns, transitions}`, validated as a Board when the Store starts (`ConfigError`; a gate column refused: nobody but its session acts on it). MCP `kanban_session_board(tmux_session, author)` (listed only when configured; the session must be live) → `Store#session_board!` creates it from `board` on the first call (never from the project template: `BoardRepo`'s `known` refuses a session slug), brings an archived one back (its cards stay archived) or touches it → the `kanban_board` JSON + `session`, `state` (`created` \| `restored` \| `touched`). Every tool touching a session board through ANY field (`project`, `id`, `parent`, `comment_id`, `checklist_id`, `item_id`, `attachment_id` — each record read by its own id) is `Denied` unless the caller IS the session: `tmux_session` = it, verified live (the `sessions` port), else `author` = the agent name (or session name) of its OPEN registration — a bare author string names nobody. Both given and `author` is the agent of ANOTHER open registration → `Denied` (one call names one caller); `kanban_session_board` opens only the caller's own board by the same rule. Identity stays what every kanban tool trusts (one MCP bearer): this keeps sessions apart, it is no defence against a hostile agent. `kanban_register` / `kanban_pr_assign` / `kanban_pr_unassign` / `kanban_ask` / `kanban_block` / `kanban_unblock` on one → `Invalid` (nobody but its session acts there); the operator's `Api` is READ-ONLY on its records (`Api::SESSION_READ_ONLY`: every card / comment / checklist / item / attachment / label mutation → 422); its shape is not saved / reset (`Invalid`). The watchdog, the intake, the idle watch, a failed launch's release and the dialog question's card choice skip session boards (`Store#project_cards`): their cards stay their session's. Activity = the `boards` row's `updated_at` (created / restored / opened) and any activity entry on its cards NOT by `system_author` (pings, reminders, archive lines are the engine's, not the session's); flag reminders skip session cards; the pass re-reads the activity inside its transaction (a touch in between keeps the board); `idle_hours` without any → `Store#session_boards_expire_pass` (the notifier's watch pass) archives every live card (an `archive` entry by `system_author`) and sets `boards.archived_at` — nothing is deleted; a card tool on it then says it was archived and how to open it again. Operator: `Api#session_boards(archived:)` → `{idle_hours, slug_prefix, session_boards: [{slug, session, archived, last_activity, expires, columns, cards}]}` (404 when off); React `SessionBoards` draws it read-only (`focus: {session, card}` marks a board and a card and scrolls the card into view: a session card's link) |
| `table_prefix` | `""` or `[a-z][a-z0-9_]*_`; the engine's tables are `<prefix>cards` … |
| `theme` | `{"--ak-*": value}` (an allowlist of CSS value characters, quotes paired, parentheses balanced, no `/*`; refused at load) applied as inline custom properties on the board's `.ak-root` and copied onto every Select menu from its trigger; `--ak-board-height` fixes the board's height; `--ak-step-overhang` (default 12px) = how far the left / right step buttons hang outside the lists, `0px` for a host with no gutter beside the board |

`HostConfig#digest` = sha256 of the canonical JSON the client receives (`to_h`); a host may pin it.

### 2c. Sub-boards — `HostConfig#sub_boards`, `Store#split!`, `kanban_split`

A card too big for one PR is SPLIT into a board of its own; its sub-cards run there, each with the whole board workflow.

- Host key `sub_boards`: `null` (off) or `{separator, board}`. `separator` is `~` (the only one: a project slug never holds it);
  `board` = the shape `{columns, transitions}` every sub-board is created from, validated as a Board when the Store starts
  (`ConfigError`). The shipped coding fixture has Backlog, To do, In progress, Agent review, Author, Human review, Awaiting
  merge, Subtickets, Done, Cancelled: a sub-PR is merged into the epic's branch through the sub-board's own human gate; the
  gate to Done is an Awaiting merge gate because a gate -> done edge is no approval step (`derive_approvals`).
- A sub-board's slug is `<parent slug>~<card id>` (nested: `proj~829~901`); card ids stay global. `Store#root_slug(slug)` = the
  part before the first separator. Its row (`boards`, with `branch`) is made by the first split; it exists while the epic card
  is live on its parent board (archived / unknown epic or parent -> `Invalid` like an unknown project).
- `Store#split!(id, by:, branch:, agent:)` -> `{slug, state: created|reopened|split, branch}`. The card must be live (not
  archived, not on hold, not terminal, not flagged), on a board with a split column, on a project board or a sub-board (never a
  session board); an agent (`agent: true`) must also own it and be in a work column. The card moves into the split column
  (`cards.split_from` = the column it left), its approval / gate fields are cleared, an activity line says so. `branch` is a git
  branch name (letters, digits, `. _ / -`, <= 200, no `..`, no leading `-` / `/`, no trailing `/` / `.lock`). A card already split
  answers its slug (`split`); a card the operator took out and split again reopens the same board (`reopened`, cards kept).
  `split!` of a card whose sub-board exists, has cards and has ALL of them finished is `Invalid` ("every card on <slug> is
  finished: add the new sub-cards there first, then split again"): a sub-board takes cards while its epic is live, so the flow
  is create, then split; the check runs after a move / archive / hold, never at a split.
  `Store#move` refuses any entry into a split column, the operator's too (`Invalid`, "use Split into sub-board (kanban_split) to
  enter <label>"): only `split!` places a card there, so every card in it has a sub-board that brings it back. `kanban_split`
  (agent) is `Denied` unless the caller is the card's owner session (see the tool). A split whose sub-board slug would be longer
  than `Schema::SLUG_MAX` (255, the `project_slug` columns) is `Invalid`.
- Finish: when a sub-board has >= 1 live card and every live card is in a done or cancelled column — after a move, an archive or a
  hold — the epic returns to `split_from`, `split_from` is cleared, an activity line counts done / cancelled and the epic's owner
  gets a `sub_board_done` ping. An empty sub-board returns nothing (archiving its last card finishes it: the epic returns); a HELD sub-card is unfinished, an
  archived one is gone; a card added later splits nothing again. The check never raises inside the sub-card's move / archive /
  hold: a `split_from` column that no longer exists leaves the epic in the split column with a line on it and a `sub_board_done`
  ping; a board save / reset that would remove or rename a column a live split card returns to is `Invalid` naming the card.
- Acknowledge (card 907, § 4): the split column is no waiting column, so an epic waiting there cannot be acknowledged; a split is
  a move to another column and ends an acknowledgement, which the epic's return to its gate does not bring back; a sub-card waiting in
  its sub-board's gate is acknowledged like any card.
- Who may act: everywhere a session's `project_slug` is compared with a card's, the ROOT slug is compared: a session of `g/r`
  works the cards of `g/r~N`, one of another project is refused. The lead's intake (`adopt_ownerless`), the dispatch list and
  the watch passes cover the sub-boards of the lead's project. `kanban_spawn` of a sub-board card is LEAD ONLY like any card
  (the host-proven lead key; the card's root slug must be the lead's project): the epic's owner has no spawn right. `kanban_register` refuses a
  sub-board slug.
- Tools / API: `kanban_split(id, branch, tmux_session, author)` (listed only with `sub_boards`; the live `tmux_session` must be the card's owner session and, with an assignee, that session's registered agent = author = assignee, else `Denied` — an author string alone proves nothing) -> `{project, state, branch, card}`;
  `POST /cards/:id/split {branch}` -> the same (`Api#split`; read-only on a session board); `kanban_board` / `Api#board` of a
  sub-board carry `epic` `{id, slug, title, column, branch}` and `parents` `[{slug, epic_id, title}]` (root first); a card's JSON
  carries `split_from` and `sub_board` `{slug, branch, total (held cards included), done, cancelled, held, columns:[{key,label,count}]}` (one grouped query
  per board). The board's `rules` carry `split_column`.
- React: the chip "Subtickets done/total" (done + cancelled) and a segmented bar on a split card; the chip links through the
  host's optional `subBoardHref(slug)` (no port: a plain chip); a board with `epic` shows its breadcrumb, parent card and branch;
  the card dialog's "Split into sub-board" form calls the optional `api.split(id, branch)` (absent: no button); the form is a
  full row of the actions grid, its branch field is named by its label, described by the branch rule and marked invalid, and
  a disabled Split says why. The split column takes no "+ Add a card" (the list menu and the `n` key skip it), draws its dot
  in the sub-board hue by type (`kb-t-split`; a column with no hue of its own gets a neutral dot), and a sub-card's dialog
  names its parent card ("Sub-board of #id title", opening that card on the board that holds it through the host's `cardHref`; no port: unlinked) instead of the raw slug. The dialog's
  chip is a link with an arrow (`Open sub-board`), hover and focus styles, on skin tokens.

## 3. Tables (`Schema`, v24)

`cards` (+ `parent_id`, `metadata` JSON text since v2), `card_activity`, `board_labels`, `checklists`,
`checklist_items`, `card_pings`, `card_attachments`, `session_dialogs`, `agent_sessions` (v3: `session`, `socket`,
`project_slug`, `type_key`, `launcher_key`, `agent_name`, `launched_by`, `launched_at`, `last_seen_at`, `ended_at`,
`end_reason`), `ci_watches` (v4), `boards` / `board_columns` / `board_transitions` (v6, § 2a; `project_slug ""` = the
template; v7 adds `board_columns.hide_after_hours`, null = the type's default; v8 adds the card FLAGS — `blocked_at`,
`blocked_author`, `blocked_reason`, `blocked_url`, `flag_reminded_at` (`needs_operator` is `asked_at`) — and
`review_rounds` (JSON `{review column => entries}`); v9 drops `board_columns.x` / `y` (the editor lays the graph out,
nothing about it is stored); v10 adds `cards.gate_head` (the approval PR's head the handoff's green answer carried) and
`cards.gate_state` (the last watch pass's view of the card's gate: `ready` or its hold); v21 adds `cards.split_from` (the column a split card came from while it waits in the split column) and `boards.branch` (a sub-board's git branch: what its sub-PRs target, § 2c); v11 adds `boards.archived_at` (a session board hidden after `session_boards.idle_hours` idle, § 2b); v12 adds
`agent_sessions.lead_id` (the lead registration a session runs under), `needs_lead` (0/1: its type is `under` a lead),
`lead_key_digest` (a lead's key, SHA-256 hex) and the CHECK `needs_lead = 0 OR lead_id IS NOT NULL`; v13 adds the progress watch's stretch on the card — `cards.progress_at`, `progress_marks` (JSON `{kind => {key, text, at}}`), `progress_pinged_at`, `progress_commented_at`, `progress_stale_at`, `progress_error`; v14 is a data step (no DDL): `cards.metadata.prs` becomes a list (§ 9 v14); v15 adds `cards.on_hold_at` /
`on_hold_by` (§ 9 v15); v22 adds `cards.ack_at` / `ack_by` (§ 9 v22); v24 adds `cards.approve_when_green_at` / `_by` / `_head` (§ 9 v24: a stored approval, null = none); v16 adds `board_columns.requires_green_ci` (0/1, null = 0: a gate asks CI only where its board says so, § 2 Green CI — no data step, every gate starts at 0); v17 adds `cards.worker_wait_at` / `worker_wait_told_at` and clears every lead assignee (§ 9 v17); v23 adds `boards.ci_required` (JSON text, null = none: the board's required CI checks, § 2 — no data step); v18 adds `board_transitions.comment` (0/1, null = 0: a comment action, § 2 Comment actions — no data step); v5's `workflows` is carried over and dropped by `BoardRepo#seed!`) — epochs as integers. `migrate!(db, prefix:,
to: VERSION)`: a host migration is PINNED to the step it introduced (`to: 5` still creates `workflows`, `to: 6` the
boards tables), so a fresh DB replays the host's migrations step by step and a rollback lands on that version's shape, JSON as text, done flags 0/1, portable DDL (`text: true` where > 255 chars may occur). `migrate!` is idempotent by introspection; the
host's own ledger records each run. Prefix `""` = the unprefixed table names (a host whose tables already carry them needs no data move).

## 4. Store rules that are NOT config

- Limits: title 200, labels 12 × 40, assignee 80, item 1000, question 8000, options ≤ 8 × 200, metadata 8000 JSON chars.
- A comment's `*_html` is the markdown port's output; agents (Tools) get markdown only (`*_html` stripped).
- The shipped markdown renders a body whose FIRST line is the review loop's header (`[<Role> Agent] · STATUS · round n ·
  key: value …`, then ` — note`) as a badge strip `div.ak-chead` (`data-role`; `.ak-chead-status` `data-tone` ok / bad / warn /
  human / info; `.ak-chead-tag` `data-key`, `data-severity` blocker / major / minor / nit; `.ak-chead-note`), escaped; the
  stored markdown is unchanged. `CardLinks.linkify` shows a GitHub PR / issue / commit URL written out as its own link text
  as a chip on that same URL (`repo#61`, `repo@abc1234`); a link with its own text stays as written.
- Card mentions: a `card` chip carries `data-card-id="<id>"`; `CardLinks.card_mention_parts(text, refs)` splits a PLAIN
  text (a question's option) at the cards it names by the same rule (`[{text}, {text, card}]`, joined = the text), sent by
  the host as the card's `question_option_parts`. The React `CardPeek` (mounted once by the host with its card read,
  listening on the document) opens a panel with that card's title, column, flags, labels, who, the start of its
  description for anything carrying `data-card-id` — the chips, the option buttons, the dialog's dependency line, and
  whatever the host marks; one read per card per ttl, a failed read shown as its reason.
- A card face (`decorate`d card JSON) carries `media` = its newest live picture attachment `{id, filename, content_type, url}` (an
  inline image type, an SVG included; newest by created, then id; none → null); the React face shows it under the cover so a card is
  found by its picture.
- Attachment JSON carries `image` (png / jpeg / gif / webp / svg: an `<img>`) and `video` (`AttachmentPolicy::INLINE_VIDEOS`:
  mp4 / webm, recognised by their bytes — WebM = an EBML header with DocType `webm`, Matroska is refused): both are
  served inline (`Api#attachment_file` `inline`, `AttachmentPolicy::INLINE`); every other type only downloads. The
  React dialog shows a video as a thumbnail (its first frame, `preload="metadata"`) with a play button; a click — or a
  click on its file chip in rendered markdown — plays it in the lightbox with the browser's controls. The host's page
  CSP must allow `media-src` its own origin, and the host should answer `Range` requests so the player can seek.
- An SVG is a picture only as an `<img>` (a browser runs no script and loads no external resource in an SVG used as an
  image); the React dialog never inlines one in the DOM. Opened on its own URL it is a document, so the rule is the
  engine's, not the host's: `Api#attachment_file`'s 200 answer carries `headers:` (`AttachmentPolicy.headers`:
  `Content-Type` (`image/svg+xml` for an inline SVG, `application/octet-stream` for an SVG or HTML file that is not inline, else the stored type), `X-Content-Type-Options: nosniff` and a Content-Security-Policy — `SVG_CSP` for an inline SVG, which allows inline
  styles and `data:` images / fonts but no script and no fetch; `CSP` = `default-src 'none'; sandbox` for every other
  file and for any download), and the host MUST send exactly those with the bytes, inline and download. An inline SVG
  is `image/svg+xml`; its `/download` stays an attachment. An SVG's `<img>` (tile, lightbox, card face — told by `media.content_type` —, and a picture in a description / comment / question, marked by the dialog from the card's attachments) carries `.kb-svg`: contained whole in its box on a white plate
  (a transparent drawing with dark text stays readable in the dark skin), and in the lightbox sized to the available
  box, so a viewBox-only SVG or one with no size is not 300x150 or 0 px. A file chip of any picture or video in a
  rendered comment (a link to the download) opens the lightbox like a video's does; a modifier click keeps the link.
  An SVG is not a handoff screenshot: `Store::SCREENSHOT_TYPES` stays png / jpeg / webp / gif, and the dialog's
  screenshot count leaves SVGs out.
- The lightbox steps through the card's pictures and videos in the attachments row's order (newest first): ‹ / › buttons
  beside it (dimmed at the first / last), ← / → anywhere in it except inside the video player (they seek there) or a
  field, and a swipe across it; the caption counts `n / total`. A card with one picture or video, and a picture that is
  not one of the card's attachments, open alone, without them.
- A comment claims the author's own unlinked attachments it references; deleting the comment unlinks, never deletes.
- Pings: one pending per card + session (a burst coalesces into the newest row nothing may have been typed from: any other may sit in the session's input, recognised by its exact text, so its text never changes; past `MAX_PING_TEXT` it opens the next pending row, no event is cut). **Delivery** (`Store#next_pings`): per session ONE attempt per pass; the order is (a) a row something may already have been typed from, (b) the operator's own rows (`answer`, `approve`, the operator's comment, `move`, `relay`), (c) lead events, (d) the rest (`acknowledge` among them: not urgent, it never passes an answer or an approval), oldest first within each; the later rows wait for it, the give-up (counted from when the row could first be tried) releases the next, and a waiting row's `ping_json` carries `queued_behind: N` (the owner panel: "queued behind N earlier pings"). The `notify` port's answer may carry `typed: false` = nothing reached the session's input; absent or anything else, and a call that raised `Delivery::Unavailable`, counts as typed; never to the owner's own author; `relay` when a card
  gains an owner (the operator's undelivered comments since the last agent comment).
  - `acknowledge`: pressing Acknowledge queues ONE ping to the card's owner session (none without an owner, none
    for the undo or a repeat, none to the owner's own author): who acknowledged, the card, its column and project; the
    operator knows it waits there, so do not remind them; the acknowledgement needs no reply and no move; carry on when
    something new happens; it ends by itself when the wait changes (`acknowledged` on `kanban_card` says whether it
    holds). Default rank: it never passes an answer or an approval.
- **A lead is never a card's assignee**. A lead (a type some type is `under`) OWNS the cards it adopts —
  their pings reach it and it routes them — but only workers are ASSIGNEES. Refused with `Denied` naming the rule
  (`Store::NO_LEAD_ASSIGNEE`): `Store#update` / `#create` with a lead's agent name (or tmux session) as `assignee` — a
  lead is any registration, open or ended, of a lead type (read off the registry, never off the name) —, `#claim` by a
  lead's session or naming a lead, and `#register_session` of a lead type with `for_cards`. Adoption at registration and
  by the intake (`#adopt_ownerless`) sets the lead as owner and leaves the assignee empty (logged "· waiting for a
  worker"); the assignee fill skips a lead owner; a card the lead creates is owned by it with no assignee; `kanban_ask`
  by a lead on an ownerless card makes it the owner, unassigned. **Waiting for a worker** (`Store#waiting_for_worker?`)
  = an open, unflagged, unheld project card in a column a lead type `takes`, not terminal, with no assignee: card JSON
  `waiting_for_worker: {since, stale} | null`, board / boards JSON `workerless` (count), `Api#waiting` `workerless`
  (groups like `external`) — never in `waiting` / `total` until the watch escalates it. The adopting lead gets one
  `lead_dispatch` ping (a lead event, `LEAD_PINGS`). **Dispatch**: the lead gives each such card to an IDLE worker —
  MCP `kanban_assign_worker(id, worker_session, tmux_session, author)`, lead only (proven as `kanban_spawn` is), the
  worker = an open registration UNDER that lead (`lead_id`), on its board, alive, owning no open card
  (`Store#idle_workers`; a refusal names the idle ones) → owner + assignee = the worker, the operator's unheard comments
  relayed, one `worker_assigned` ping — or starts a new one with `kanban_spawn`. `kanban_board` carries `dispatch:
  {waiting_for_worker: [ids], lead, idle_workers: [{session, agent, type}]}` (the live list unreadable →
  `idle_workers: null` + `idle_error`). **Watch** (`Store#worker_watch_pass`, Notifier step 3f): each pass stamps
  `worker_wait_at` on a card that starts waiting and clears both stamps on one that stops; with `worker_watch.wait_minutes`
  = N, a card waiting N min → ONE `lead_dispatch` ping to the board's running lead (none runs → said on the card: "press
  Launch") + a `worker` entry, `worker_wait_told_at` set: from then on it waits for the operator (`waits_for_operator?`,
  `waiting_for_worker.stale` = "no worker for M min (since HH:MM)", a `⌛` badge) until it gets a worker.
- **The running lead hears about its workers** (`Store::LEAD_PINGS`): one ping to the OPEN lead registration
  (`lead_id` of the owner's registration) when a card's worker asks (`lead_ask`), hands off (`lead_handoff`), blocks
  (`lead_block`), when its session ends holding open cards (`lead_session_end`: one ping on the first, naming all, for
  `kanban_spawn` only those a worker can act on, the rest as waiting for the operator; a session holding none is not told), and on the progress watch's first step (`lead_progress`). Never on a comment; none
  when the lead is the actor, the card is on hold or no lead runs. A row of its own for the lead's session: it does not
  wait for the worker's turn, `next_pings` serves sessions holding a lead ping first, and the watchdog's release fails only the gone
  session's pending pings.
- Session dialogs (Claude Code's prompts; Hermes's dangerous-command panel, only with its `⚠ ❯` prompt row under it; the scan reads an owner whose pane has `waiting_for` or a screen state `blocked`): one `question` per (session, hash); an answered one is not re-posted within 120 s; a key is pressed
  only through the host's `press` and only while the hash still matches (the launcher re-reads the screen). The hash leaves out Claude Code's
  ticking "will automatically block this request in M:SS" countdown — it is not the dialog.
  A dialog is asked only once it has stayed on the screen `session_dialogs.settle_seconds` (the Notifier's first read
  → a read that much later, same hash); never on a card in an operator-only column (the pending ping's card, else the
  session's newest card outside them; none → nothing is asked); it FLAGS the card `needs_operator` where it sits (no
  move); the question quotes the owner's latest agent comment on that card within `session_dialogs.context_minutes`,
  or says the agent gave no reason. While any dialog is on the screen a ping waits — asked or not, it is never typed
  into the dialog. A pressed key (`answer_dialog`) or an expired dialog clears the flag; the card stays.
- Approval steps (`gates.approvals`): the operator's move of a card from a step's `from` (a gate) into its `to`
  (`Store#approve` = that move; a drag along any edge does the same) sets `approved_at` / `approved_by`, logs an
  `approve` entry and pings the owner (`approve` reason: a final step's "Merge it now…", another's "it moved A → B. Do
  the next step now, then move the card to `then`…"); an ownerless card is the lead's (its `takes`). The operator's drag
  (a column, or the catch-all edge) is never refused by the green-CI gate (`requires_green_ci`): it approves, and the `approve`
  entry ends "(dragged: CI not asked)"; an Approve the gate refuses ends ". A drag into <to> approves without asking
  CI". **Force** (`Store#approve(force: true)`, `Api#approve` body `force: true`, the operator's only — no MCP tool;
  `Store#move(force:, agent: true)` → `Denied`): the same approval, move (or in-place approval) and ping without the
  green-CI gate (no CI or PR-state question); every other refusal stays; the `approve` entry ends "(forced: CI not
  asked)" and the owner's ping says it was approved with Force and CI was not asked — read the PR's checks first, and
  take the next step (a final step: the merge) only once they are green (a drag along the step pings the same).
  `force: true` with `approved: false`, not a boolean, or at a gate without `requires_green_ci` (its Approve
  asks no CI) → 422. A move into `to`
  from anywhere else approves nothing — when `to` is itself a GATE (Awaiting merge, Ready to merge: agents never leave
  one unapproved) `Store#approve` approves the card IN PLACE: the step's CI question, `approved_at` / `approved_by`, the
  `approve` entry ending "(approved in <to>)", the same ping, no move (an approved card there: `Invalid` "already
  approved"); in a `to` that is no gate nothing holds an agent, so there is nothing to approve. `Store#unapprove`
  moves a card in a step's `to` back to its gate while it is still approved — the operator's undo: it needs no workflow
  edge back, the move entry ends "(approval withdrawn)"; not in a step's `to`, or not approved → `Invalid` saying which
  (never a silent no-op). Moving an approved card anywhere but a terminal column withdraws the approval (terminal:
  history); a gate re-entered by a drag holds no `approved_at`, `gate_head` or `gate_state` of an earlier visit.
  **Chained gate** (`Board#chained_gate?`): a column that an approval step leads into AND the next step
  leaves (Local: Merged between "Approve" and "Open public draft"). Approving the next step moves the card out, so an
  approval on a card sitting there is never the next step's: the approval ENDS on arrival — `move` writes no
  `approved_at` / `approved_by` (the `approve` entry ends "— the approval ends here: <C> is the gate of <next>, which the
  operator approves"; the owner is still pinged to carry out the step that led in); every read of a stored approval
  (`Store#approved?`: card JSON `approved` / `approved_by`, `carried_on`, the approved queue, `approval_pending`, the
  progress watch, a handoff in place) treats one found there (rows from before) as none; `Store#unapprove` there is
  `Invalid` (the step already ran — nothing to withdraw; it never moves the card back). The React dialog shows "Approved by" /
  Withdraw only where the step shown is the one INTO the card's column.
- **The operator is never stuck** (`ruby/test/operator_unstuck_test.rb`): on a board with the
  operator's catch-all edge a drag between any two columns goes through — a flagged card (`needs_operator` /
  `blocked_external` hold agents only; the operator's comment clears both), at the review round limit, with CI red.
  What still refuses an operator, each with the reason and the way out: an archived card (restore it), a move the
  board's own workflow has no operator edge for (the workflow is the operator's data: the board editor), a child
  entering a blocked column while its parent is unfinished on a host with `dependencies: true` (the refusal names a
  parent that is archived or in a terminal column that finishes nothing — "never finishes" — and ends "clear the
  card's parent to end the wait"), a move into a split column (way out: Split into sub-board — the operator's API `split`; a
  card in the split column leaves by a drag out, which clears `split_from`).
  An agent is refused the move `from` → `to` of every step ("that is the approval"); `kanban_*` has no approve tool.
- A gate: an agent enters only with `kanban_handoff` (the gate the card's column has a named agent transition into;
  several → `transition` / `column`; none → `Denied` naming the board's gates) and leaves only along a named (not
  catch-all) agent transition, only while `approved_at` is set; else "only the operator moves a card out of …" / "sits
  in … without the operator's approval". Agents enter a done column only that way, and never a cancelled one.
- FLAGS (`needs_operator`, `blocked_external`): `Store#ask` sets `question` / `asked_at` / `asked_by` and moves
  NOTHING (an owner session is required; a question on a terminal card is refused); the operator's comment on a card
  with an open question (and no dialog) is the ANSWER: `clear_question`, an `answer` entry, ONE `answer` ping, the
  card stays. `Store#block(reason:, url:)` sets `blocked_*` (both required, http(s) URL), `#unblock(note:)` clears; so
  does the operator's comment on a blocked card (a `flag` entry); a move into a terminal column clears both flags.
  While either flag is set an agent's move (any, handoff included) is `Denied`; the operator moves freely; the watchdog releases a flagged
  card like any other (it stays flagged). `Store#flag_reminders` (every watch pass): a card flagged for
  `flags.reminder_hours` with `flag_reminded_at` null gets ONE `comment` by `system_author` + a ping; a new ask / block
  resets the reminder. `Store#flagged_counts(slugs)` = `needs_operator` cards outside the waiting columns per project;
  `Store#needs_operator?(card)` = an open question; `Store#external?(card)` = blocked_external with no open question
  (`Store#waiting_counts` `external` = those per project — the one count `Api#board` and `#boards` both carry).
- ON HOLD (`Store#hold(id, by:, on_hold:)`, the operator's only — `Api#hold`; no MCP tool): sets `on_hold_at` /
  `on_hold_by` and releases the card's owner session + assignee (logged `hold` "put on hold in <column> — owner session
  … released"), drops its pending pings (`failed`, "card put on hold"). A held card is out of `Store#live` (the board,
  `counts`, `waiting_*`, `flagged_counts`, `owned_cards`, `adopt_ownerless`, the spawn pool, terminal events) and of every
  watch (`watch_owners`, `flag_reminders`, the idle / progress / PR / rebase watches, the approval prefetch, the session
  dialog's card): `Store#board(slug, on_hold: true)` is its only view, `on_hold_count(slug)` the toggle's count.
  `delivery` = "none: on hold"; `set_owner` refuses it ("release it first"); an agent's `move` / `claim` gets
  `no card N`. Tools answers every call that reaches a held card through any field (`id`, `parent`, `comment_id`,
  `checklist_id`, `item_id`, `attachment_id`) with `no card N` / `no comment N` / … — the words of a missing record —
  and `kanban_board` (archived too) leaves it out. The operator moves it by hand (it stays on hold); a move into a
  terminal column ends the hold with the flags. Released → `on_hold_at` null, at the bottom of its column, ownerless
  (`adopt_ownerless`: the lead takes it like any ownerless card). Refused on an archived card, a terminal column's card
  and a session board's card. A card with cards waiting for it MAY be held (card 928: a hold is undone by a release); the
  operator chooses the chain with it: `Store#hold(id, by:, on_hold:, also: [ids])` holds (or releases) the card and every
  id of `also` in ONE transaction, each with exactly the effects of its own hold / release (owner released, pings dropped,
  activity line, sub-board check, adoption after a release). Every id of `also` must be in the card's chain
  (`Store#chain`) and holdable (to release: on hold) — else `Invalid` naming the id and the reason, nothing changes. A
  held card is never a NEW parent (`parent!`: "on hold: release it first"), never in `children` / a card's `children`
  count, never in `members` or agents-at-work presence, and `kanban_pr_assign` of a PR it holds is refused without its id
  ("the PR of another card"). A card that waits for a held card keeps its parent: the operator sees it (`waits_for`,
  `on_hold: true`); an agent never does (Tools: `waits_for` / `blocks` entries on hold are left out, `parent` is null and
  `blocked_by` omits it, the activity lines "waits for card #N" / "parent: #N" read "a card on hold", and a refusal because
  of an enforced held parent says "a card on hold" without its id).
- LINKS (card 928, `Store#card_links`, card JSON `waits_for` / `blocks`, decorated cards): `waits_for` = the card's parent (on
  every host, `dependencies` or not; an archived parent stays, `archived: true`) and the cards its `blocked_external`
  reason names while it is blocked; `blocks` = the live cards whose parent it is and the blocked ones whose reason
  names it. Entry `{id, title, column, column_label, done, on_hold, via: "parent" | "blocked"}`; same board only, never
  the card itself, one entry per card (a block that names it wins over the parent link, so a card that is a child AND names its parent shows `via: "blocked"`), ordered by id, `done` = in a done column of its board; `blocks` leaves out every card in a terminal column (done or cancelled: it waits for nothing), `waits_for` keeps a cancelled parent. A reason
  names a card by `CardLinks.card_ids_in`: the chip rule (`card #N`, or a bare `#N`; never `PR #N`, a comment, nor the
  bare number of the card's own PR). A constant number of queries per `decorate` call. `blocked_by` keeps its meaning:
  the ENFORCED unfinished parents (empty where `dependencies` is false).
- CHAIN (`Store#chain(card)`, the operator's card body `chain: {dependents, blockers}` — never Tools): `dependents` =
  everything that waits for the card, directly or through others; `blockers` = everything it waits for, the same way
  (transitive over the links, cycle-safe, walking through held cards). Entry = a link entry without `via`, with `holdable`
  (not archived, not in a terminal column, not on hold, not on a session board); each side ordered by id, `dependents` first in the object.
- ACKNOWLEDGE (`Store#acknowledge(id, by:, acknowledged: true)`, the operator's only — `Api#acknowledge`; no MCP tool): sets
  `ack_at` / `ack_by` on a live card waiting in a gate (a waiting column), logged `acknowledge` "acknowledged the wait in
  <column>" (undo: "undid the acknowledgement of the wait in <column>"); not progress, changes nothing else (column,
  owner, assignee, position, approval, CI watch) except one ping to the owner session when pressed (§ 4 Pings:
  `acknowledge`; the undo sends nothing). `Invalid` naming the reason: archived, on hold, session board,
  an open question ("answer it"), blocked externally, not in a waiting column; the same value again is a no-op with no log
  line; undo is allowed on any acknowledged card. The split column (§ 2c) is no waiting column: an epic waiting there is refused ("not a waiting column") and offered
  no button; splitting an acknowledged gate card is a move to another column, so it ends the acknowledgement, and the epic waits for
  the operator again when its sub-board returns it to that gate; a sub-card waiting in its sub-board's own gate is acknowledged
  like any card and leaves the same counts. It suppresses only the "sits in a waiting column" clause of
  `Store#waits_for_operator?`: an open question, `progress_stale` and `worker_stale` still count. Precedence in the lists:
  question → waiting; blocked_external → `external`; a CI hold → `held`; carried on → `approved`; then `acknowledged`.
  It ends with the wait, in the same transaction as the write that changes it: `Store#place` with another column (a move by any
  actor, an approval along a step, a withdraw, a comment action, `promote_children`; a reorder inside the column keeps
  it), `handoff` (in place too), `approve_in_place`, `hold` and `archive`. A column key rename keeps it; the watchdog
  moves only a working column's card, never a gate card, so a release keeps it. `Store#waiting_cards` gains `acknowledged`
  (`since` = `ack_at`), `waiting_counts` `acknowledged`.
- An agent never creates a card in an operator-only column (`Board#agent_closed?`: the gates, cancelled and — on a
  board with a gate — the done column): it creates, works, then `kanban_handoff`s.
- `kanban_handoff` and `kanban_ask` speak in normal comments: a handoff logs its one-line `handoff` event (PR · CI) AND a
  `comment` by the agent ("**Handed to <column>** · PR · CI" + the QA); an ask logs a `comment` ("**Question for the
  operator:**" + the question + options) and a `flag` entry — no `question` entry (that kind is the session-dialog
  relay's). The waiting list shows a handed-off card's first QA line (`handoff_first_line`), a question's first line
  (`question_first_line`), a blocker's (`blocked_first_line`).
- The board editor refuses to retype a column that holds cards into a waiting type (a gate) — the cards would wait for
  the operator unasked — like it refuses removing one.
- Watchdog: a card is released only when its owner session is GONE from a fresh snapshot for `grace` seconds; a
  stale snapshot releases nothing. Every column of their board but the terminal ones is scanned
  (`Board#owner_watched_columns`; parked included — a released parked card only loses owner + assignee); only a card in
  the FIRST working column moves (→ the queued column): a finished or cancelled card keeps its owner and assignee as
  history.
- Parent: same board, live, not on hold, not self, no cycle; `blocked_by` = the unfinished parents (0 or 1 today; only where `dependencies` is true); `waits_for` / `blocks` (§ 4 LINKS) list the parent and what it blocks on every host.
- Agent sessions (`agent_sessions`): one open registration per session name (`Store#register_session`, refused twice);
  registering ADOPTS the board's ownerless live cards in the type's `takes` columns (owner = the session, assignee =
  its agent name, logged, the operator's undelivered comments relayed); `sessions_sync(live, grace:)` ends a
  registration not in a fresh live list once it is older than `grace`; running = open AND (live OR younger than
  `grace`); `launch_check!` refuses in this order: `concurrency.max_sessions`, the type's `max`, its `max_per_project`.
  A launch waits for no pass: `Team#start` reads the open registrations that were seen up once (`last_seen_at`, set when
  the host's start answers) or are older than `grace`, then the live list, and ends those not in it (`end_gone`; a
  session still starting within the grace is never ended, a sessions port that raises ends nothing). The name the host
  then gives is free, so cards it still owns (not archived, not on hold, non-terminal columns) were an ended session's;
  `register_session(name_free:)` settles them in the registration's transaction, so a refused registration changes none.
  **A** — no `for_cards`, and the name was last registered with the same project and type: the new registration takes
  them over where they are (owner and column stay, assignee = its agent, nil for a lead; first in `adopted`, so the
  prompt lists them). **B** — everything else (a spawn, another type, another project): released exactly as the watchdog
  does it, `watchdog.from → watchdog.to` included. So a relaunched lead has all its cards again; a worker spawned under
  a dead worker's name gets its own card only, the others go back to the lead (`adopt_ownerless`). Either way the
  operator's comments nobody got are not lost: whenever a card is released from a session (the watchdog, this
  settlement, `kanban_spawn`, a failed start's adopted cards), a comment held by a `pending` or `failed` ping of that
  session and by no `sent` ping on the card, to any session, is marked undelivered and relayed to the next owner (a ping
  sent before the comment was written never counts as carrying it). A pending ping of a card taken over stays and
  reaches the new session. `kanban_register` does none of this: its session is alive; the watchdog ends the registration
  of a session whose cards it releases; a failed start ends the registration and releases what it adopted, while the
  cards the name held before the launch stay with it — those it took over back to their socket, assignee and
  `owner_missing_since`, their pending pings left pending — so the next launch takes them over, or the watchdog releases
  them after its grace (`give_back`). `kanban_spawn` waits for no pass either: for a card another session owns it
  reconciles the same way (`Store#reconcile`), and an owner that was registered, has no open registration left and is
  not live loses THIS card as the watchdog takes it (`release_dead_owner`, move included, its unheard comments relayed
  to the new worker) before the normal checks; a live or still starting owner, and one the board never registered, are
  refused. A spawn refused after that (a cap, a failed start) leaves the card released.
- A card an agent creates is owned by its session — unless the session's type caps its cards
  (`agent_types[].max_cards`) and it owns that many open ones: then the card is created ownerless, assignee nil
  (`created_by` stays; the log says why) and the lead dispatches it like any ownerless card — filing cards is not
  refused. A capped session is refused (`Denied`, nothing written) a `claim` or `set_owner` onto a further card and a
  `register_session(for_cards:)` with more cards than the cap; adoption (`register_session`'s `takes`,
  `adopt_ownerless`) never gives it more than the cap. The cap counts the session's cards on its project's board AND
  its sub-boards (§ 2c), and a split card stays open: at `max_cards: 1` the epic's worker files the sub-cards
  ownerless and the lead dispatches them. An unregistered session has no type: no cap. `Store#create(owner_session:)` (Tools: `tmux_session`, or an
  `author` that is a registered agent name) — `Tools` create an agent `kanban_create` that resolves to no session (a session the host did not launch) OWNERLESS, `created_by` = author, the create log saying "not owned: …"; a named `tmux_session` must still be live.
  Only on the board that session is registered for: a card it creates on ANOTHER project's board is ownerless (the
  creator is `created_by` only; that project's intake and sessions take it), and `Store#claim` refuses a session
  registered for another project. An unregistered session cannot be checked.
- PR references (`PR #N`, `pull/N`) resolve against the handoff `pr_url`'s repo (GitHub or Gitea; the link keeps that
  URL's path word, `pull` or `pulls`), else the host's `project[:remote]` —
  which the host sets to the repo the work is PUSHED to (e.g. the branch's push remote), not necessarily origin.
- Link chips for a URL written out in text (`CardLinks.linkify`, `github_url_chip`) stay GitHub's: a Gitea PR URL in
  prose is a plain link. The `unassigned_pr_mentions` report reads both URL forms.
- **Progress watch** (`progress_watch.stale_minutes` = N; `Store#progress_watch_pass`, Notifier watch step 3e — the
  watchers beside the watchdog, the flag reminders, the idle watch and the PR watch): every unarchived project card in a
  `working` or `review` column that is not flagged. Progress = its newest activity entry of the kinds `comment`, `move`,
  `checklist`, `attachment` not by `system_author` (`Store::PROGRESS_KINDS`: an edit, an owner change, a terminal event,
  an archive / restore or a flag is not progress), or a change in the evidence of the Store's `ci:` port —
  `progress(card)` → `[{kind:, key:, text:}]` (each kind once; `key` = the state, e.g. a sha; `text` = how a human
  reads it) and `progress_kinds` → `[String]`, both or neither (else `ConfigError`); a key that differs from the stored
  one, or a kind not stored before, is progress at that pass (`progress_marks`). A kind the port stops answering is kept,
  marked `gone` (never shown as evidence): back with the same key it is no progress. The stretch only moves FORWARD
  (`progress_at` grows): a vanished mark or a deleted comment never restarts the steps. A port without them → card activity
  only; the board JSON's `progress_watch` says so (`{stale_minutes, evidence: ["card activity", …kinds], port}`, null
  = off). No progress for N min → ONE `progress` ping to the owner naming the last evidence ("last: comment #N at
  HH:MM · PR o/r#5 head abc1234 since HH:MM · …") and a `progress` entry (no owner → said there); N min after the ping
  → ONE `comment` by `system_author`; N min after the comment → `progress_stale_at`: the card waits for the operator
  (`waits_for_operator?`, the counts, `waiting_cards` with `since` = that step; card JSON / waiting card
  `progress_stale` = "no progress for M min (since HH:MM)"; a `⌛` badge on the face). Each step once per stretch;
  progress starts a new stretch (read at the next pass). A card leaving the scope forgets its stretch and marks; a card
  the port cannot answer (ANY error it raises, or a malformed list) is skipped and said (`"unavailable: <why>"`, the
  Notifier logs it once per change of reason; `cards.progress_error` = card JSON `progress_error` until it answers
  again), its stretch kept.
- **Approved gate cards**: the watch also covers a card its agent must carry on (`Store#agents_next_step?`:
  approved, owned, unflagged, in a waiting gate with an agent's named way on; a CI hold does not take it out). Its
  stretch starts no earlier than the approval. At the last step it waits for the operator and stops being `carried_on`.
- **The nudge on an approved card**, in any column an approval puts it (review, working or gate): the first ping asks the
  CI of the step that approved it (`approval_into`); red, pending or conflicting is said as a hold, a row not read yet (`unpolled`, in the port's `reason:` words when it gives one)
  or a port that cannot answer as unread ("read its checks before its next step"), never "take its next step". A step whose
  gate has no `requires_green_ci` asks nothing and says so. Each `Notifier#watch` pass asks that step for every such card
  (`Store#approved_ci_pass`, the answer discarded), so a host that polls only recent requests keeps its rows read.
- **One voice per quiet card**: on a card the progress watch covers (on, and in its scope) the idle watch never
  comments — neither its CI comment nor its idle-owner comment; its CI ping ("CI finished — hand off or fix") still
  goes. Off, or outside the scope, the idle watch comments as before.
- **Watchers never abort the watch pass**: after the watchdog, each watcher (flag reminders, session boards, idle watch,
  approval prefetch, PR watch, progress watch, dialog scan) runs on its own — one that raises is logged
  `<watcher> skipped: <class>: <message>` for that pass; the others still run and `Notifier#watch` returns the released
  cards.
- Open session-dialog questions are expired (`expire_dialogs`) when the session's screen no longer shows that dialog
  (clear, a different dialog, the session gone): closed by the system author, the card's dialog, question and flag
  cleared; the card stays where it is. An unreadable screen is not a verdict.

## 5. JSON shapes

Card: `Store#card_json` (board face) + `description`, `description_html`, `qa_html`, `question_html`, `checklists`
on a single card; `parent`, `children`, `blocked_by` (the enforced unfinished parents), `waits_for` / `blocks` (§ 4 LINKS), `metadata`, `transitions`,
`needs_operator` (bool), `blocked` (`{reason, url, by, at}` | null), `review_round` (the rounds in the card's current
review column | null) always. Board: `Api#board` — `columns:
[{column,label,type,operator_only,cards}]`, `labels`, `config` (the host config), `board` (§ 2a: `{columns, transitions,
rules, types, updated_by, updated}`), `agents` (`Store#agent_types`: agent name → the type key it registered as on this project, the newest registration winning; also on the card body — a name no session registered under is absent, its face drawn with no type colour), `archived?`, `backlog_md`, `columns_order`, `waiting_columns`, `listened_columns`,
`priorities`, `label_colors`, `waiting` (the waiting columns' cards + the `needs_operator` cards elsewhere; never a held
or an `external` one), `held`, `external` (cards only blocked_external, any column), `flagged` + the
host's `board_extras`; 422 `{error}` when the stored board no longer fits the host.
`Api#boards` → `{columns, columns_order, waiting_columns (the template's), waiting, held, external, boards: [{project,
columns, columns_order, waiting_columns, counts, total, waiting, held, external, acknowledged, flagged, backlog_md}]}`; `Api#waiting` → `{waiting_columns,
total, projects: [{slug, count, waiting_columns, cards: [{id, title, column, column_label, since, needs_operator,
blocked, question_first_line, blocked_first_line, handoff_first_line}]}]}` (flagged cards first — in any column —
then each board's waiting columns; projects with a question first), `held` (the gate cards waiting for CI), `acknowledged` (gate cards the operator acknowledged, card 907: aside, never in `total`),
`external` (the cards only blocked_external, oldest block first; `Store#waiting_cards` `external`), both `[{slug, count,
cards}]` and never in `total`, and
`launch_failures: [{id, session, project, type, launcher, launched_by, ended, reason}]` = `Store#launch_failures`: the
registrations on those projects whose start failed (end_reason `start failed: …` — a launch or a lead's spawn whose claude
never came up) in the last `LAUNCH_FAILURE_WINDOW_S` (a day), the newest `LAUNCH_FAILURES_SHOWN` (10), newest first — a new one
changes the rev; and `lead_ends: [{id, session, project, type, launcher, ended, reason}]` = `Store#lead_ends`: the boards
whose LEAD ended on its own (end_reason `Store::GONE`, "gone from the host's session list": killed, crashed, closed —
never the operator's stop) in the same window with no registration of that type since (lead-first boards:
nothing relaunches it, the operator presses Launch); the React `LaunchFailureAlert` (its `leadEnds`) opens a modal `<dialog>` (top layer) for the ids the viewer has not dismissed (a per-viewer id set in localStorage), with the host's `--ak-*` tokens resolved on `<html>`. Board shape: `Api#board_shape` / `#board_shape_save {columns,
transitions}` / `#board_shape_reset` → `Store#board_json`. Single card:
`{card (attachments = list), activity, pings}` + `card_extras`. Launches: `Api#launches(slug)` → `{types: [{key, label,
launchers: [{key,label,model}], model, takes, max, max_per_project, prompt, running, running_here, under, follows: {type,session,launcher} | null}], concurrency: {max_sessions,
running, free, sessions, types} | null, sessions_error}` (`follows` = the running lead a type `under` one runs under; null
with `under` set = no lead runs: the bar greys it); `Api#launch(slug, {type, launcher?}, by:)` → `Team#start` → 201
`{session, type, launcher, agent, lead (the lead session it runs under | null), adopted: [card], result (the host's),
concurrency, sessions_error}` (a live list that cannot be read after the start: `concurrency: null` and
`sessions_error`, the answer stays 201) · 422 refused (the cap, an unknown type) · 503 the
port unreachable; `Api#sessions` → `{concurrency, registered, ended, sessions_error}`. Every refusal: `{error}` with 404 / 413 / 422 / 503.

## 6. React

`<Board api me slug view onView onChanged? navigate? projectHref? cardHref? dictation? cardTerminals? prPreview? summary? className? />` renders the board (its
columns from `board.columns`, never a constant) and the card dialog inside `.ak-root` with `config.theme` inline; the
Workflow button opens `BoardEditor`: an SVG graph (`lib/graph.ts`) of the columns as typed nodes and the transitions
as labelled arrows, **laid out by dagre** (`@dagrejs/dagre`, the React port's one runtime dependency, MIT): **top to
bottom** along the board order (every edge is oriented along it; an arrow against it is drawn back up, dashed; columns
reached from one column and not from each other sit side by side in one rank — a branch; a column nothing comes down
into hangs under the one before it), each node a card (its type's icon in a tinted tile, its full label — wrapped at words
onto as many lines of `MAX_LINE` characters as it needs, never cut —, the type line in mono, a status pill from its type's rules: "waits for you" for a
waiting column, "✓ done" for one that finishes, "✕ closed" for another terminal one — `typeBadge`), on a dotted
canvas. Every route is **orthogonal** (`Route.back` marks one against the board order): it leaves its source on the top
or bottom side facing it and ends on its target's (ends on one side spread apart), runs vertically, and turns only in
the gaps between ranks, each horizontal run on a track of its own (a gap too crowded for its tracks lays the graph out
again, the ranks apart by what it lacked; still crowded after the retries → `Layout.warnings` names the gap and
the editor shows it — never a silently degraded drawing; a column type the editor has no icon for shows
"unknown type: <key>" on its card), so no two transitions run along one line; every edge label is a mono pill on its route's
vertical run, a box of its own in the layering so it never sits on a node or another label. Hubs: a transition with
one or two sources is one labelled arrow per source; `BUNDLE_FROM` (3) or more sources, up to half the columns, join a
junction pill carrying the one label with a single arrow into the target; more than half the columns ("Cancel from
every state") is a note on the target node, no lines; `"*"` ones are listed, not drawn. **The layout is automatic and
nothing about the drawing is stored** (schema v9 dropped `board_columns.x` / `y`): every open lays the graph out again.
The graph is as wide as its widest rank and runs down: the default view is its whole width at a zoom (≤ 1) never below
`MIN_TEXT_ZOOM` = 11 px ÷ the smallest graph font, i.e. no text under 11 px; the box scrolls down; − / + leave that
zoom, Fit returns to it. A node can be dragged aside for the session only (the arrows follow, Auto-layout puts it
back; never saved) — add / rename / retype (Select) / delete a column (the server's refusal with the card ids shown
verbatim), connect two nodes by dragging from a node's port (on its right side; shown and live on the card hovered, focused or selected) or "+ Transition", click an arrow, bundle
or note to edit name / from / to / by or delete it, ↑ ↓ for the board order
(= the graph's top-to-bottom order), Save (the whole draft, validated server-side) / Discard / Reset to template; on a
phone the graph scrolls and zooms above the lists. A board read refused (422) shows the reason and a reset button. The card dialog's
"Transition" list = the operator's transitions out of the card's column (`operatorMoves`), sent as `{transition, column}`: one per target, the first declared name — and, at a gate with `requires_green_ci` (`rules.green_ci`), in a step's `from` BOTH edges into the step's `to`: the step's own (asks CI) and the first other one, labelled "… (CI not asked)" (the free move is never hidden behind the gated one). A card in an approval step's `from` shows the primary approve button (the gate:
"✓ Approve to merge"; a step: "✓ Approve → <to label>"; the tooltip names `to` and `then` from the board); approved in
its `to`, who / when + "Withdraw approval" (a small button apart from where Approve sits; it only opens a confirm modal, focus on "Keep approval", and the modal's own confirm is the one thing that sends the withdrawal); beside the approve button, at a gate with `requires_green_ci`, a
**Force · skip CI** button (`kb-force-btn`: a dashed warning-hue pill with a skip icon, never green; `forceTitle`) sends
`approve(id, true, true)` — no confirm on the Force itself: the approval can be withdrawn (after its confirm) and the agent is told to wait for green CI;
at that gate the Approve button, the step's own transition and "comment & <step>" ALWAYS send `when_green: true` (`whenGreen`; the view can be a minute old, so no refusal for a running CI reaches the operator), the label reads "Approve once CI passes" while the card's `gate_waits_ci` is true, and a stored approval (`approve_when_green`) replaces the button with "Approved by X · time: goes through once CI passes", the hold beneath and a Cancel button (`approve(id, false)`), Force still beside it, plus a `kb-stored` chip on the tile; unapproved in a `to` that is a gate, the same button approving in place ("the card stays in <to>"; `lib/workflow.ts` `stepAt` / `approveLabel` / `approveTitle` / `approvedNext`). A collapsed list is a drop target: a card dropped on its strip lands at the bottom of that column. **Column modes** (`lib/fold.ts`): a three-icon switch in the board header, per viewer (localStorage `kb-fold-mode`, every board): **all open** (every column open; a list menu's Collapse folds one, kept per board in `kb-collapsed:<slug>`) · **open on click** (a column of a `quiet` type starts as a strip; a click opens it, Collapse folds any; kept per board in `kb-fold:<slug>` `{column: folded}`, nothing stored = the type's default) · **one at a time** (one column open, every other a strip; opening a strip folds the open one; kept per board in `kb-open:<slug>`, nothing stored = the first column that is not `quiet`). Each icon says its mode on hover and as its description (`aria-describedby`); storage refused = the modes still switch for the visit; a stored `kb-fold-mode` that is none of the three is never read as one: no mode is pressed, the header says the stored value is not a mode, nothing folds and the list menu's Collapse is off until the viewer picks one. A folded list shows its cards as tiles (status colour, `#N`, the assignee's face, the owner's status on one line ending in "…" when longer than the tile); a click opens its list (in the mode's own way) and brings that card into view, focused and lit. A list that opens from a strip grows into place and one that folds narrows into its strip (240 ms, a scale + fade; none under reduced motion). `view` = `{card, panel, archived}` — the host keeps it
(e.g. `?card=&panel=&archived=`). `KanbanApi` (react/src/api.ts) is the full list of calls. `<LaunchBar api slug onLaunched? compact? initial? />` renders one split pill
per agent type (the type's launchers in its menu) and `running / cap` from `Api#launches`; a pill is greyed with the cap
it hits (`lib/launch.ts`), the server's 422 shown verbatim. It draws nothing until the port answers — unless the host hands
in the `LaunchesData` it already holds as `initial`: that is drawn in the first render, then replaced by the port's answer. No `innerHTML` except `Html` injecting the server's `*_html`. Styles: `kanban.css` (required) + `base.css` (the `.btn/.tag/.flash/…`
primitives, for a host without its own).

## 7. Invariants (break one and a suite fails)

1. No column key, label, tool wording, URL prefix, table name, author name or launcher command is a literal in the
   engine or the components — every one is read from the host config or the project's board; a column's rules derive
   from its TYPE in one place (`Board#rules`; fixtures prove two boards on one engine).
2. The suite passes on SQLite and Postgres unchanged (same tests, `DATABASE_URL`).
3. `config.example.yml` carries every `HostConfig::KEYS` key and `board.example.yml` is a valid board on it (`host_config_test`).
4. The ruby `Tools` names and the React badge rules read the same gate keys.
5. `--remote-control <session>` is the LAST pair of every `claude_code` launch argv, named after the session, never configurable away (a `hermes`, `codex`, `pi`, `opencode` or `agy` launcher has no remote control; its host checks the pane runs the command) — the one effective name even when a profile function adds its own.
6. The library ships no agent type, no model id, no prompt: `agent_types` is the host's (`config_test`); a template with an unknown placeholder, or one rendered with a value missing, raises.
7. No card an agent creates through `Tools` is ownerless, except one made by a session at its type's `max_cards` (`max_cards_test`); no session is counted as running that the engine did not register; no launch exceeds `concurrency.max_sessions` (`store_test`, `api_test`, `tools_test`).

## 8. Session rules — why (failures seen on the first host)

| what went wrong | the rule that makes it impossible or loud |
|---|---|
| 1 after a reboot the watchdog released a project's cards; the next session for it listened to nothing until somebody claimed by hand | a launch REGISTERS the session for its project and type before it starts; registration adopts the project's ownerless cards in the type's `takes` columns (engine, not prompt); the prompt's `{cards}` tells the agent what it owns |
| 2 an agent created a card and never claimed it; the operator's moves reached nobody | `kanban_create` by an agent is owned by its session from the insert (`tmux_session`, or the registered `agent_name` as author) — a session the host did not launch (neither) files it ownerless for the board's lead, never refused |
| 3 an agent asked in plain chat; the card never reached Human input | the ask gate takes `tmux_session` (claim + ask in one call); `Tools#instructions` is the MCP server's instruction text, worded from the config, for every host; the type's prompt template carries the same rule. What the engine cannot see (a question typed in chat) it cannot move — the prompt is the remaining lever, now config |
| 4 a dialog question from the day before still attached to a card | `expire_dialogs` runs before every delivery and in every watch pass: a dialog no longer on the screen closes its question and returns the card to work |
| 5 three uncoordinated sessions for one project | `concurrency.max_sessions` + `agent_types[].max` / `max_per_project` refuse the launch with who runs; the UI greys the pill with the cap it hits |
| 6 the agent's picture of the board was wrong (column) | `column_label` on every card JSON; the registration result and the prompt name each adopted card with its column |
| 7 a board's lead was killed (systemd-oomd, 2026-11-15) and the engine spawned 7 workers for its cards over 19 h — a team with nobody leading it, and nobody told | LEAD-FIRST: the engine starts no session on its own (`Team#start` is the one caller of the host's `start`, reached only by the operator's `Api#launch` and the lead's `kanban_spawn`; `test/no_leadless_spawn_test.rb`); a session `under` a lead needs the running lead (`CHECK (needs_lead = 0 OR lead_id IS NOT NULL)`); every type is a lead, under one or a declared standalone plain session; a lead's key is held by the host's launcher (its state, never the session, a JSON answer or a log) and checked by the host when the lead calls `kanban_spawn` — the agent handles no key; a guard against cooperative agents, not authentication (one MCP bearer can name any tmux session); any lead end but the operator's stop is `lead_ends`; a lead gone on its own is `lead_ends` on the waiting list and the board says "no lead: press Launch" — nothing relaunches it |
| 8 five cards sat 1–3 h with their builder subagents idle; the owner (the lead running them) stayed alive and busy, so no watcher fired | the progress watch looks at the CARD, not the session: no card activity and no new PR head / CI / branch commit for N min → owner ping, then a comment, then the card waits for the operator |
| 9 a worker filed 16 audit cards (each owned by its session); the operator prioritised them and the one worker started 8 of them while the lead's dispatch never saw them | `agent_types[].max_cards` (a worker: 1): at its cap a session's next `kanban_create` is ownerless (the lead dispatches it), `kanban_claim` / owner pick / spawn / adoption beyond it are refused (`test/max_cards_test.rb`) |

## 9. Breaking changes for hosts (config / API)

Newest first; a heading names the `Schema::VERSION` step when the change brought one.

### No schema step — the launch bar's first frame, a list's menu button under a finger (React only)

- New optional `<LaunchBar initial>`: the `LaunchesData` the host already holds for the slug (busyyaks: the launches
  come with its projects page). The bar draws it in its first render and replaces it with what `LaunchApi#launches`
  answers; read once, at mount. Without it the bar draws nothing until the port answers, as before — a port is a promise
  even when it resolves at once, so that was one empty frame, and the row holding the bar changed size when the pills
  arrived. A port that fails still shows its error in place of the pills (the host's copy is never presented as the
  engine's answer). `useFetch(fn, deps, initial?)` is the same seed for any resource: `data` from the first render,
  `loading` false.
- On a touch screen (`pointer: coarse`) a list's `⋯` button (`kb-menu-btn`, drawn 24 × 22 px) answers on 32 × 32 px,
  through an `::after` that paints nothing and stays inside the list's own padding. A mouse keeps the exact box. Nothing
  for a host to do.

### Schema v24 — a stored approval: "approve once CI is green"

- `cards.approve_when_green_at` (Integer epoch) + `approve_when_green_by` (String) + `approve_when_green_head` (String, the
  PR head the approval is pinned to — the same shape as `gate_head`): all three set or all null. Additive, no data step:
  a host migration calls `migrate!(db, prefix:, to: 24)`; its rollback drops the three columns (a stored approval is lost:
  the card waits for the operator again).
- Written by `Store#approve` / `#move` / `#comment` with `when_green: true`; carried out by `Store#approval_prefetch_pass`
  (§ 2, the `(approval)` row); cleared by every other move out of the column, archive, split, Force, a drag,
  `Store#unapprove`, a moved head, a handoff in place at another head. Card JSON: `approve_when_green`, `gate_waits_ci`.
- Rollback: a v23 engine ignores the columns.

### Schema v23 — a board names its required CI checks

- `boards.ci_required` (text JSON `{repo => [checks]}`, null = none): the checks that gate each repo's PR, stored with
  the board (§ 2 Required CI checks). No data step: every board starts with none. `Board` takes an optional
  `ci_required` key (`Board::OPTIONAL_KEYS`); `BoardRepo#write` on a table before v23 stores the board without it.
- `Store#board_save` refuses a board with a `requires_green_ci` gate and no `ci_required`; a stored one still loads.
  `BoardRepo#reset` keeps the project's own; the template carries none.
- A host that kept the checks in its own config (busyyaks: `ci.required`) moves them into each project's board and
  drops its key — the engine reads none of it.
- Rollback: an engine before v23 ignores the column (and refuses a board file that carries the key).

### Schema v22 — Acknowledge a gate wait

- `cards.ack_at` (Integer) + `ack_by` (String), additive: a host migration calls `migrate!(db, prefix:, to: 22)`; its
  rollback drops the two columns (an acknowledged card waits for the operator again).
- `Api#acknowledge(id, {acknowledged: true|false}, by:)` → the card body (422 on an unknown field, a non-boolean or a refusal
  — `Store#acknowledge`, § 4); the host routes it (busyyaks: `POST /api/cards/:id/acknowledge`). Card JSON `acknowledged:
  {at, by} | null`; `Api#waiting` carries an `acknowledged` aside group `[{slug, count, cards}]` (never in `total`; each card
  carries `acknowledged`, `since` = the acknowledgement); `Api#board` / `#boards` carry the count `acknowledged`.
- React: `KanbanApi.acknowledge?(id, acknowledged)` (optional: absent = no button), `Card.acknowledged`,
  `BoardData.acknowledged?`; the card dialog's Acknowledge / Undo acknowledge beside Put on hold (shown for an acknowledged
  card, or a `waiting` card in a waiting column with no question: `acknowledgeOffer`), and a muted "acknowledged" badge
  (title: by whom, when) on the face in place of the needs-you one.

### Schema v21 — sub-boards

- `cards.split_from` (text, null) and `boards.branch` (text, null): § 2c. Both are added by `migrate!(to: 21)` (idempotent).
- New REQUIRED host key `sub_boards` (`null` = off, the old behaviour); a host adds the key. New column type `split` (a board
  with one needs `sub_boards`); new MCP tool `kanban_split` (only listed when configured); `Api#split`; card JSON `split_from`,
  `sub_board`; board JSON `epic`, `parents`; `rules.split_column`. React: optional host port `subBoardHref`, optional
  `KanbanApi.split`, `ColumnTypeKey` + `"split"`.
- Rollback: a v20 engine ignores the columns; a stored split column fails its board's validation, so remove it first.

### Schema v20 — a comment carries its run's metrics

- `card_activity.metrics` (JSON text, null = none read): what the agent's run that wrote a comment cost — `model`,
  `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `duration_ms`, `tool_calls`, `cost_usd`;
  each null when the host could not read it (never estimated, never 0 for unknown).
- `Store#comment_metrics(comment_id, metrics)` — a HOST port: the host reads the run off the agent's own record and
  sets it (again = replaced). `Invalid`: a key outside `Store::METRIC_KEYS`, a count that is not a whole number ≥ 0, a
  blank model, an operator's comment, not a comment. No tool and no API sets it.
- A comment's JSON gains `metrics` (the object, or null). The card dialog shows one chip beside the author of an
  agent's comment (model · tokens); a click / tap grows that same chip downward into one box with the rest, floating
  over the comment (nothing below moves), and a click on the chip, its ×, Escape, a click elsewhere or a resize folds
  it; an operator's comment and one with no metrics show none. Above the activity, one more such chip sums the runs of
  the card's agent comments per model — work that wrote no comment is in none of them, and the chip says so: Σ tokens
  · agent comments; a table of comments, input, output and cache read per model and the
  total; a sum with a run nobody could read is "—", never partial); none when no comment has metrics.
- Rollback: a v19 engine ignores the column.

### Schema v19 — only the operator moves a card out of a parked column

- A data step, no DDL: `Schema.parked_exits!(db, prefix:, by:, now:)` (run by `migrate!(to: 19)`) rewrites every stored
  board (template, projects, session boards) so no transition `by: agent|any` leaves a column whose type is
  `operator_exit` (parked): its parked sources become a transition of the same name `by: operator` right after it (left
  out where an operator edge of that name and target already leaves them), its other sources keep their `by` (a `"*"`
  source becomes the list of the other columns — a column the operator adds later is in no such list: the operator
  adds it to the agents' catch-all, or gives it its own transitions, by design: a way for agents is always declared).
  Idempotent; the changed boards record `by` / `now` as their last
  save. A host that keeps each board in a file must write the migrated board back
  to it, else its next file sync is refused by the new rule. Rollback: nothing to undo (a v18 engine reads the result).
- `Board` refuses an agent way out of a parked column (`Invalid`, naming the transition) on save AND on load: a stored
  board v19 did not rewrite (a hand-edited file) no longer loads. `ColumnTypes` gains the flag `operator_exit`
  (`types[]`, `rules.operator_exit`); `HostConfig` refuses an agent type whose `takes` names `parked`.
- `Store#move` (agent) refuses any move out of a parked column before reading the workflow (`Denied`; a reorder inside
  it stays); `Store#claim` and `register_session(for_cards:)` / `kanban_spawn` refuse a parked card. On a board with a
  parked column an agent creates cards there only (`Store#create` `Denied` elsewhere; a board without one — a session
  board — is unchanged). Dependencies: only the OPERATOR's finish of a parent promotes its parked children
  (`promote_children`); an agent's leaves them parked. A host whose
  agents worked a parked column (a Waiting column, say) retypes it `queued` or has the operator move cards out.
- Agents: the `parked` summary, the MCP `instructions` and `kanban_move` say only the operator moves a card out.

### Schema v18 — comment actions

- `board_transitions.comment` (Integer 0/1, null = 0): a host migration calls `migrate!(db, prefix:, to: 18)`; no
  data step — no transition is a comment action until a board sets `comment: true` (§ 2 Comment actions).
- `Api#comment` takes `transition` (+ `column`) beside `body`; the React port's `KanbanApi.comment` takes an optional
  third argument `{transition, column}` — a host binding it passes both on. The comment box's button reads
  "Comment" (was "Save").

### Schema v17 — a lead is never a card's assignee

- New REQUIRED host config key `worker_watch: {wait_minutes: N | null}` (null = off; missing / extra sub-key / not null
  or an integer ≥ 1 → `ConfigError`).
- `cards.worker_wait_at`, `cards.worker_wait_told_at` (Integer). Data step `Schema.lead_assignees!`: every OPEN card (not
  archived, not in a `done` / `cancelled` column) whose assignee is the agent name of a registration of a lead type
  loses the assignee (owner kept) with an activity line by `migration` ("assignee cleared by the v17 migration: …").
  `migrate!(…, to: 17, lead_types: [keys])` — `lead_types` is required once an open card is assigned to a registered
  agent. A host's rollback calls `Schema.lead_assignees_down!`: refused while any card carries that line.
- Behaviour: § 4 A lead is never a card's assignee. New MCP tool `kanban_assign_worker` (listed with `kanban_spawn`); new
  ping reasons `lead_dispatch` (a lead event) and `worker_assigned`. Card JSON / `Api#waiting` cards:
  `waiting_for_worker`; board, boards and waiting JSON: `workerless`. React: `Card.waiting_for_worker` (face + CardPeek:
  "waiting for a worker", `.kb-held.kb-workerless`; escalated: the `⌛` `.kb-stale` badge), `BoardData.workerless` (header
  pill "N waiting for a worker").
- A host whose tests or tools read the lead as an adopted card's assignee: the assignee is now empty; the owner is the lead.

### No schema step — launchable, launch_label, an ended lead's old name, register only when asked

- Host config `agent_types[]` takes two more optional keys: `launchable` (false = only its lead's `kanban_spawn` starts
  one: the Launch bar leaves it out, `Api#launch` refuses it 422; needs `under`) and `launch_label` (the Launch bar
  button's text). A config without them reads as before (every type offered, the button says the label).
- `Api#launches` types carry `launchable` + `launch_label`; `Api#board` `lead` carries `launch_label`, and its `ended`
  carries `old_name`: the name a launch of the lead type gets now (`HostConfig#session_name`) when the ended session's
  name does not start with it (registered under an earlier `session_name`), else null. React: `LaunchType.launchable`
  / `launch_label` (required), `BoardLead.launch_label` / `ended.old_name`; `offered`, `buttonText`, `leadEnded`
  (lib/launch) — the bar draws `offered(types)`, the banner `leadEnded(ended)`.
- Agent-facing text: no instruction tells a session that was not launched to call `kanban_register` — the MCP
  instructions say a session started by hand is not registered and does not register itself (it works the board only
  when the operator asks); `kanban_register`'s description starts "Only when the operator explicitly asks you to"; the
  lead-type refusal says "do not register" (`tools_test` "a session started by hand is never told to register itself").

### Schema v16 — green CI is a gate column's setting

- `board_columns.requires_green_ci` (Integer 0/1, null = 0) — what the host config's `approval.requires_green_ci` was,
  now per gate column (§ 2 Green CI). No data step: after the migration NO gate asks CI until the operator (or the
  board's file, on a host that keeps one) sets it on the gates that should. `HostConfig` refuses the `approval` key,
  naming the move.

### Schema v15 — On hold

- `cards.on_hold_at` (Integer) + `on_hold_by` (String): a host migration calls `migrate!(db, prefix:, to: 15)`; its
  rollback drops the two columns (a held card becomes a live card again).
- `Api#hold(id, {on_hold: true|false, also?: [card ids]}, by:)` → the card body (422 on an unknown field, a non-boolean, an `also` that is not a list of integers, an `also` card outside the chain or not holdable, an archived or a
  finished card; card 928); the body's `chain` is § 4 CHAIN; the host routes it (busyyaks: `POST /api/cards/:id/hold`). `Api#board` / `#board_rev` take
  `on_hold:` (the On hold view) and the board JSON carries `view` (`board` | `on_hold`) + `on_hold_count`; card JSON
  `on_hold: {at, by} | null`.
- React: `KanbanApi.hold?(id, onHold)` (optional: absent = no toggle, no button), `board` / `boardRev` opts
  `onHold?`, `BoardView.onHold?` (busyyaks binds it to the URL). The header's "On hold · N" toggle swaps the columns
  for the held cards (no composer there); the card dialog's Put on hold / Release hold.
- Agents: no tool, no wording — a held card does not exist for them.

### Card 928 — what a card waits for / blocks; hold with the chain (React)

- Types: `Card.waits_for?` / `blocks?` (`CardRelation`: `{id, title, column, column_label, done, on_hold, via, archived?}`),
  `CardData.chain?` (`{dependents, blockers}` of `ChainEntry` = a relation without `via` + `holdable`);
  `KanbanApi.hold?(id, onHold, also?: number[])`.
- The tile (`CardItem`): directly under the title (`TileRelations`, `lib/relations.ts` `tileRows`), a `.kb-rel` block with at
  most two rows, "⧗ Waits for" (an unfinished parent and every card a block names; a finished block target is ticked and
  muted, a finished parent is no wait) and "⤳ Blocks" — a label and a glyph, not colour alone. A chip is a full-line button
  (`data-card-id`, so CardPeek works) of two lines: the column's dot (`kb-c-<column>`), `#id`, the column's label, ✓ / "on hold";
  then the title at the chip's full width with an ellipsis; at most three per row, then "+N more" that opens the tile's own card. A chip's click never opens the tile's
  card: the linked card is brought into view with the strip's `reveal` (its list unfolded when folded); a card the view does
  not show (on hold, filtered, behind "Load older", archived) opens its dialog. Hovering or focusing a tile rings the cards
  it links to (`kb-lit-waits` solid, `kb-lit-blocks` dashed; a class on those tiles only, no re-render). The blocked badge
  reads just "⛔ blocked" (the reason in its title) when its reason's cards are chips (`reasonIsChips`); the old
  "waits for #N" badge is gone.
- The card dialog: the sidebar `kb-deps` line is replaced by a "Dependencies" section above the description (`Dependencies`:
  the same two groups, each headed with its count ("Blocks · 30"), id · title · column pill · ✓ when done · "on hold" · "archived"; a click opens that card; a group of more than 5 shows its first 5 rows and a "Show all N" / "Show fewer" button (`aria-expanded`) that expands it in place). CardPeek's
  "waits for" lists id + title from `waits_for`.
- Put on hold / Release hold: with no other holdable (to release: held) card in `CardData.chain` it goes at once, as
  before; else `HoldChainModal` (a `<dialog>` opened with `showModal` above the card dialog; Esc, Cancel and a click on the backdrop close it, a click inside its box never does; the title and the buttons stay in view while a long list scrolls; the box is at most `min(100vh - 32px, 640px)` high and a border above the buttons is the scroll cue; each group's legend reads "<ticked> of <total>" and a group of several cards has one button that ticks all of it, or unticks all when all are ticked; the focus returns to the button that opened it however it ends; with no other card ticked "Hold N cards" is not drawn and "Hold only #N" is the primary button; at phone width the buttons stack at full width, the primary first) lists
  the card, "Wait for this card" (ticked) and "This card waits for" (not ticked), a checkbox row each; "Hold only #N" /
  "Hold N cards" (release: "Release only #N" / "Release N cards") call `api.hold(id, onHold, also)`; a refusal stays in the
  modal with the server's reason.

### Schema v14 — a card's PRs are a list (kanban_pr_assign adds, kanban_pr_unassign removes)

- `kanban_pr_assign(id, pr_url, role, author)` → `Store#assign_pr(id, url:, role:, by:)`: the agent that opened a PR
  assigns it to its card. The card's metadata `prs` is a **list** `[{url, repo, number, role, by, at}]` (oldest first),
  any number per role and per repo; assigning ADDS — the same URL under the same role (any case) is a no-op, nothing is
  replaced or dropped. Logged as an `update` line `PR <role>: <url>`. `pr_url` must be
  `https://github.com/<owner>/<repo>/pull/<n>` (GitHub) or `https://<host>/<owner>/<repo>/pulls/<n>` (Gitea; `/pull/<n>`
  is read on a non-GitHub host too; `<host>` a DNS name with an optional `:port`; no userinfo, query or fragment). A
  PR's **repo id** (the entry's `repo`, and what the `prs:` port's `repos` hold) is `owner/name` on github.com and
  `<host>/owner/name` (host lowercase) on any other host; a PR on a host no role lists is refused by the role check.
  One PR (same number, either path word) still belongs to one card. `role` a lowercase word (`a-z 0-9 _ -`, ≤ 32). The MCP `instructions`
  tell agents to assign every PR, on every repo the card changes, at once. A host reads a card's PRs from this list only,
  never from branch names or PR numbers in text.
- Refused (`Invalid`), nothing written: a role the `prs:` port does not list for the card ("role … is not one this
  project reads (<roles>)"); a PR whose `owner/name` (any case) is in none of the role's `repos` ("a <role> PR is on
  <repos>, not on <other>"); the role's `error`; the URL already on this card under another role ("kanban_pr_unassign it
  first"); the URL already a PR of another unarchived card whose column is not of type `cancelled` (naming that card: a
  PR belongs to one card); the port raising ("the PR roles of card #N cannot be read: <why>"); the metadata growing past
  `MAX_METADATA` ("… with its PRs — unassign the PRs that are not this card's"). Every check runs inside the writer's
  transaction (a refusal rolls back, then raises).
- `kanban_pr_unassign(id, pr_url, author, reason)` → `Store#unassign_pr(id, url:, by:, reason:, agent: true)`, and the
  operator's `Api#pr_unassign(id, {pr_url, reason}, by:)` (`agent: false`): the ONLY way a PR leaves a card. `reason`
  required (≤ 500). The entry moves to metadata `prs_removed` (`+ removed_by, removed_at, reason`), logged
  `PR <role> unassigned: <url> — <reason>`. An agent unassigns only a PR whose `by` is itself, or any on a card whose
  assignee it is (`Denied` otherwise, naming who may); the operator any. Not on a session board (`PROJECT_ONLY`).
- An agent move (`kanban_move`, `kanban_handoff`) from a `working` column into a `review` / `gate` / `done` one is
  `Denied` while a `required` role has no PR in the list ("card #N has no <role> PR assigned — … kanban_pr_assign(…)
  before it leaves <column>"); a PR of any of the role's repos counts. The operator's drag is never refused by it — its
  move line says what it skipped (`In progress → QA (dragged: no local PR)`, or `(dragged: PR roles unknown — <why>)`).
- Metadata `prs` / `prs_removed` (and the never-released `prs_replaced`) are written only by these two: `Store#create` /
  `#update` with any of them → `Invalid` (agents and the operator alike); an update that replaces the metadata keeps the
  card's own PR keys (`metadata: null` clears everything else). A `prs` in the pre-list `{role => url}` shape, or that
  is not a list of `{url, role}`, is refused with what it is (never read as empty).
- Data step (no DDL): `Schema.migrate!(db, prefix:, to: 14, prs:)` runs `Schema.prs_to_lists!` (`prs:` = the Store's
  PR roles port, required once a card holds the old shape) — each `{role => value}` becomes one entry per PR the value
  names: a full PR URL, or text naming several (every full PR URL, and a bare `/pull/N` after one = the same repo; the
  remaining prose dropped only when it holds no other `github.com` / `/pull/` / `http` link, else raise); a role the
  port does not list for that card (an old `engine` / `mirror` key) is mapped to the ONE port role whose `repos` holds
  that PR's repo (several → raise naming the card, the value and the candidates; none → raise, unless the port answers
  the optional `unread_reason(card, role, repo)` with a reason: then the PR becomes a `prs_removed` entry, removed_by
  `migration`, that reason, and the card gets an `update` line "PR <role> removed by the v14 migration: <url> —
  <reason>" — kept and visible, never active; `migrate!(…, now:)` dates it). Then `by` / `at` = the author / time of the card's newest `PR <role>: <url>` line (`null` when none
  says: never guessed); a `prs_replaced` entry becomes a `prs_removed` one (reason "replaced under the one-PR-per-role
  rule"); idempotent; a value that is no PR URL raises and no card is written. The host's rollback:
  `Schema.prs_to_roles!` — an entry whose role `up` mapped (an old `engine` key, `local` on a plain project that reads
  only `pr`; the same PR under several old keys is ONE entry) carries `from_roles` = the old keys and goes back under
  them exactly — refused (`ArgumentError` naming the cards, nothing written) while a card would hold two PRs under one
  key or holds any `prs_removed`.
- `Store#unassigned_pr_mentions` → `[{card, project, column, url, seen}]`: a report for a human to confirm, never acted
  on — the PR URLs each open card (not archived, not done / cancelled, not a session board) names in its `pr_url`,
  description, comments and handoffs that are not in its `prs` (`seen` = where first named). Reads only.
- The `ci:` port's answer `head` may name several PRs' heads joined by `+` (one per PR, the host's order); a hold says
  each shortened to 7.
- React: `CardLink.unassign` (a row the host marks as an assigned PR) + the optional `KanbanApi.prUnassign(id, prUrl,
  reason)` → the rail's row gets an "×" (`Unassign <label>`, `aria-expanded`) that opens ONE line IN the row: the
  reason box (required: blank → Unassign disabled, nothing sent) + Unassign; Enter sends the trimmed reason, Escape or
  the × again closes it (Escape never reaches the dialog; neither while a request runs); the call's refusal is said
  under the box (`role="alert"`), the form stays, the caret back in the box (read-only while sent, the × disabled);
  done → the card reloads and the focus goes to the rail. No browser prompt / confirm. No `prUnassign` on the port =
  no action. `CardLinks`' `onUnassign(link, reason)` resolves to `null` (done) or the refusal's text.
- React: a PR row — `CardLink.state` (`open | draft | merged | closed | checking | unknown`: the row's glyph and colour),
  `title` (null / absent = not read: the label alone), `provider` (`github | gitea | gitlab`: its logo, a compact button that
  opens the PR there). `CardLink.preview` (a PR the host can show in the page) + the optional `<Board prPreview>` prop,
  `({card, link, onClose}) => ReactNode` (`KanbanHostValue.prPreview`, null when absent): a plain click on the row opens
  what the host answers, rendered inside the card dialog until `onClose` (with a modifier, or the middle button, the link
  is followed). The host draws its own modal `<dialog>` there (the top layer: Escape is its own), may use the engine's
  `MarkdownEditor` in it (`dictate` = the host's dictation) and posts what the operator writes through its own routes.
  While a `<dialog>` is open inside the card the dictation key does not reach the card's comment box. No prop = a link.
- React: `CardLink.group` — the Links rail lists a link with a group in its own sub-section of its family's, named by
  the family's short name ("PRs · local", "PRs · public"), in first-seen order; a grouped row leaves out the tag that
  only repeats its group (`rowTags`; never its only tag); `LinkGroup.fold` — the PR sections never fold behind
  "+N more" (every PR of the card is listed).
- React: a PR row's label `#N <repo>` is drawn as the number (strong) + the repo, which wraps at `_ - . /` instead of
  ending in an ellipsis (`prLabelParts`; the link's accessible name stays the whole label). `CardLink.struck` — history (a PR
  taken off the card): the label struck through, on one line. Chip text = its tone mixed 70 % towards the ink (≥ 4.5:1
  on its tint). On a phone the grouped rail spans the dialog's side columns.

### Schema v13 — the progress watch

- New REQUIRED host config key `progress_watch: {stale_minutes: N | null}` (null = off; a missing key, a missing or extra
  sub-key, or a value that is not null or an integer ≥ 1 → `ConfigError`). A host adds it, and a migration calling
  `migrate!(db, prefix:, to: 13)` (the stretch columns on `cards`).
- The Store's `ci:` port may answer `progress(card)` + `progress_kinds` (both or neither, § 4 Progress watch).
- `Notifier#watch` step 3e logs `progress watch: card N <step>` / `card N: <why>` (once per reason) / `card N answered again`.
  Every watcher after the watchdog is guarded on its own: a raising one logs `<watcher> skipped: <class>: <message>`
  (before, a Delivery error in any of them logged `watchdog skipped` and returned no released cards).
- Card JSON: `progress_error` (string | null).
- Card JSON + `Api#waiting` cards: `progress_stale` (string | null); board JSON: `progress_watch`. React: `Card.progress_stale`
  (`⌛` badge `.kb-stale` on the face and in `CardPeek`), `BoardData.progress_watch`.

### Schema v12 — lead-first boards

- `agent_types[].spawns_for`, `spawn_launcher` and `launcher_follows` are REMOVED: `ConfigError` names what
  replaced them. `Api#spawn_pass`, `Store#spawn_queue` / `spawn_backoff?` / `spawn_note`, `Store#followed_launcher`,
  `Board#spawn_columns` / `spawner_for`, `HostConfig#spawn_types`, `Notifier.new(spawner:)` and `rules.spawn_columns`
  are gone. The engine starts NO session on its own.
- New `agent_types[].under: <lead type>` (replaces `launcher_follows`): a session of the type exists only under the
  board's RUNNING lead, on its launcher. New `standalone: true` (a plain session: `prompt: null`, `takes: []`). Every type
  must be a lead, `under` one, or standalone (`ConfigError` otherwise).
- A lead's ownerless work: give the lead type the work column types in `takes` (e.g. `[queued, working, review, gate]`)
  — it adopts ownerless cards (one `assigned` ping) and starts a worker per card with the new MCP tool
  `kanban_spawn(id, type, tmux_session, author)` (listed only on a host with a lead type; `Tools.new` takes
  `launcher:` — the same LAUNCH port as `Api` — and raises `ArgumentError` on a `kanban_spawn` without it).
- The host's launcher port: `start` now also gets `lead_key:` (a lead: its key — the host KEEPS it, in its own state,
  never in the session's environment, a log or an answer; nil otherwise) and `lead:` (the lead's tmux session a session
  under a lead runs under, nil otherwise — the host refuses the start unless it started that lead, for that project, and
  it runs); and the port answers `lead_key(session:)` → the key it keeps for a lead it started, or raises
  `Delivery::Refused`. `kanban_spawn` / `kanban_register` ask it and `Store#lead_by_key!` compares the digest
  (constant time); the agent never sees or passes a key. This is a guard against cooperative agents starting sessions
  without their lead, NOT authentication (residual below).
- `kanban_register` of a type `under` a lead: refused unless the board's lead runs and the host vouches for it. A
  LEAD type is never registered by hand: `kanban_register` refuses it (`Denied`, "a lead is started only by the
  operator's Launch") — a terminal session that called itself the lead would adopt the board's ownerless cards.
  `Store#register_session(lead_id:, from_owner:, key_to:)`: `key_to` receives a lead's key (never the
  returned Hash); a type under a lead without the open lead registration → `Denied`.
- `Store#lead_ends`: every lead end in the window but `Store::OPERATOR_STOP` ("stopped by the operator" — a host's Stop
  passes it to `end_session`) and a failed start (that is a launch failure).
- Residual: `tmux_session` names the caller (one MCP bearer on localhost) — a session that names the lead's tmux session
  is not told apart from the lead; the key shows the named lead is the one the host started, not who calls. Binding
  a caller to its session needs per-session MCP credentials (not in this schema step).
- `AgentType#launcher!(nil)`: the type's only launcher, else `Invalid` (no `spawn_launcher`).
- `Api#waiting` adds `lead_ends`; `Api#board` adds `lead` (`Store#lead_state`: `{type, label, session, ended}`; `error`
  when the sessions port is down; null on a host with no lead type or an Api without a sessions port); `Api#launches`
  types carry `under` (not `launcher_follows`); `Api#launch` answers `lead`.
- `Schema::VERSION` 12: a host migration calling `migrate!(to: 12)` (adds the three `agent_sessions` columns + the CHECK).
- React: `AgentTypeConfig.under` (not `spawns_for` / `launcher_follows` / `spawn_launcher`), `LaunchType.under`,
  `AgentTypeConfig.standalone`, `BoardRules` without `spawn_columns`, `BoardData.lead` (`BoardLead`: the board's "no lead:
  press Launch" line), `LeadEnd` + `LaunchFailureAlert leadEnds`, `RegisteredSession.lead_id`, `LaunchResult.lead`;
  `launchBlocked` greys a type under a lead while none runs.

### No schema step — the board's working glow (React only)

- New optional `KanbanApi.boardLive(slug)` (§ 1): the board polls it every 3 s (`useLivePoll`, as the live agent line) —
  one call for the whole board, never one per card. A card whose OWNER session is `working` with a phase read off its
  screen (thinking · tool · writing · subagents · background; `lib/agentLive.ts` `workingPhase`) gets `.kb-card.agent-working`: a
  blue frame + a soft pulsing glow in the new token `--ak-working` (light `#0a84ff`, dark `#409cff`; a host maps it in
  its `theme`), steady under `prefers-reduced-motion`, its aria-label "— its agent is thinking / running a tool /
  writing / waiting on its subagents / waiting on its background work". No glow for a working session with no phase (no evidence), an idle / blocked / unknown
  one, no owner, a card in a `done` / `cancelled` column (finished work), or before the first answer; a board switch drops the old
  board's answer at once (`useLivePoll` `key`), an answer with no newer one for 2 polls is dropped (`staleAfter`: the header
  shows `agents · live state unknown: no answer for 6 s`); a failed poll clears every glow (the last answer is never shown) and the
  header shows `agents · <the reason>` (`.kb-agents-err`). A card that needs the operator (`waiting`) shows only its red
  highlight: needs-you wins. Nothing changes for a host without the port.

### No schema step — the owner status tag (React only)

- Each card face with an owner session and an assignee shows, beside the assignee's face (`.kb-who`), a tag
  `.kb-owner-status t-<tone>` worded by `lib/agentLive.ts` `ownerStatus` from the same `boardLive` answer as the glow:
  a working session's phase or tool + elapsed (blue), `needs you` for a session stopped on a dialog and `waiting for your answer` for an idle
  session whose card has a question open (red), an idle / finished session's other card flag (amber: `waiting for CI` = `gate_hold` · `blocked externally`
  · `waiting for you`), else `idle` / `finished` / the host's `unknown` (faint), and `not running` for an owner session
  the answer lacks. Its title names the session and the full reason. Under that row, one tag per subagent the owner
  session runs (the host's `SessionLive.agents`; `lib/agentLive.ts` `ownerSubagents`, `components/Subagents.tsx`), drawn
  like the owner's tag (`.kb-subtag`, blue): what it was sent to do (its description, else its name; up to two lines) · how
  long it has run, beside its face coloured by its role (`face_roles`), eyes at work; its title = name · description ·
  elapsed · tokens (`subagentTag`); at most 4, the rest a `+N` tag whose title names them. No tag without an owner or an assignee, on a card
  waiting for a worker, in a `done` / `cancelled` column, before the first answer or after a failed poll. Nothing
  changes for a host without `boardLive`.

### No schema step — the PR watch

- The `ci:` port on Store may answer `closed_prs(card)` → `[{role:, number:, repo: (optional), closed_at: epoch, why:
  String} | {error: String}]`: the PRs assigned to the card that are closed WITHOUT merging, `why` = the host's words
  (e.g. `base deleted`, `head deleted`, `by <login>`), and one `{error:}` per assigned PR it could not read — said next
  to the closes, so a closed PR never hides another PR's failed read; asking also keeps every PR assigned to the card
  watched by the host. It raises `Delivery::Unavailable` / `Refused` when it cannot say at all. A port without it → no
  PR watch. A close whose `closed_at` is not a positive Integer, whose `why` is blank, or with no `role` / `number` is
  refused as the port's error (logged like an `{error:}`), never told: a host that does not know a close's time or
  reason yet answers nothing for that PR until it does.
- `Notifier#watch` step 3d (`Store#pr_watch_pass` → `[[id, :closed | :closed_nobody | "unavailable: <why>"]]`): every
  unarchived project card outside its board's terminal columns is asked. Each close is told ONCE (`ci_watches` kind
  `pr_closed:<role>:<repo>#<n>` — a card holds several PRs per role —, ref = `closed_at`: a reopened PR
  closed again is a new close; one recorded under the older `pr_closed:<role>` key is not told again): a `comment` by
  `system_author` "PR <repo>#N (<role>) closed without merging (<why>) — pinged <owner>" (or "no owner session to ping") and a `pr_closed`
  ping to the owner session. A close told while the card had no owner session is not pinged when an owner adopts the
  card later (the comment stays on the card; the relay carries only the operator's comments). A card the port cannot
  read is logged once per change of reason (`pr watch: card N: <why>`, every reason of the card in one line), the other
  cards and the card's other PRs are still watched.

### No schema step — card terminals

- `Store#card_sessions(id)` → the open registrations working on a card (its owner session, then each registration whose
  agent name is the assignee; `session_json` + `owner`), and `Store#terminal_event(session:, socket:, by:, text:)` → one
  `terminal` event by the operator on every live card the session works on — owns, or is assigned to its agent
  name (a session with no open registration: `Denied`).
  A host that shows an agent session's screen records each open / take control / release with it.
- New optional `<Board cardTerminals>` prop, `(card: CardFull) => ReactNode`: the card dialog shows what it renders for
  the open card in a **Terminals** section (after the description); absent, or `null` for that card = no section. The
  engine renders nothing of its own there — the host draws its live terminals of the card's agent sessions.
  `KanbanHostValue.cardTerminals` (null when absent; a host that builds the value itself adds it).

### No schema step — folded summary, compact launch bar (React only)

- New optional `<Board summary>`: `"full"` (default: a pill per column, then total, waiting for you, waiting for CI) or
  `"folded"`: waiting for you and waiting for CI first; then the non-empty columns, consecutive
  columns whose labels share a `<Group>: ` prefix (≥ 2 columns on the board) as one pill naming its non-empty members
  (`lib/summary.ts` `foldSummary`); the empty columns behind one `+N empty` toggle (`aria-expanded`; unfolded = every
  column in board order); total last. Groups come from the board's labels only.
- New optional `<LaunchBar compact>`: smaller `＋ <Type>` buttons (the `＋` is `aria-hidden`: the accessible names are the
  type labels), the launcher label short and mono. Behaviour unchanged.

### No schema step — agent faces

- Board JSON and the card body carry `agents` (agent name → registered type key). The React `Avatar` draws any
  identity that is not an email address (and not the operator, `me`) as a face (`AgentFace`, `lib/face.ts`): two eyes,
  their shape hashed from the name, on a disc coloured by the TYPE; a person keeps the initials. Moods (sleeping · idle ·
  working · thinking · tool · writing · subagents · background · blocked) come from the host's `SessionLive` and are shown by the eyes
  alone (blink, look up, squint, read along, glance, look down aside with slow blinks, wide, closed); static under `prefers-reduced-motion`.
- Host config `face_roles` (required; null or `{role: [name globs]}`): a face whose name no session registered (a
  subagent's own name) wears the colour of the first role whose glob matches it (`faceType`: the registered type, else
  the role, else none). Config, never a name the code knows.
- Host config `avatar_url` (required; null or an https template with `{sha256}`): a PERSON's picture, the hex SHA-256
  of the trimmed, lower-cased email (Gravatar's scheme); the image shows when the URL answers one, else the initials
  (no picture on record). null = initials only, no request leaves the page.
- `SessionsLive.present: PresentAgent[]` (required once a host has `sessionsLive`; the engine never derives it — no owner stand-in; a failed poll shows nobody) (`{session, agent, type, live, why: blocked|tool|activity}`): the card's agents
  at work on it NOW — `Store#presence(slug, live:)` from the host's live reading: an open registration of the project,
  live state working or blocked, whose running tool names the card (`why: tool`) or whose agent name wrote on the card
  since its turn began (now − `elapsed_s`; no elapsed → no activity rule; `why: activity`), or — stopped on a
  dialog (state blocked) — the card it last wrote on since it registered (`why: blocked`); ownership alone is not
  presence; the card dialog shows them as a "here now" row. New optional
  `KanbanApi.boardPresence(slug)` → `{cards: {id → PresentAgent[]}}`: the board polls it and shows the present agents'
  faces on each card face, entering and leaving as they come and go. Absent port → no presence, never guessed.

### No schema step — the live agent line (React only)

- New optional `KanbanApi.sessionsLive(id)` (§ 1): the open card dialog polls it every 3 s (`lib/live.ts` `useLivePoll`:
  tab visible, a poll in flight not overlapped until it has been pending for 5 intervals (a stalled connection then no
  longer blocks the next), the last good value kept beside a failed poll's error; n failed polls in a row wait
  `pollDelay` = 3 s × 2^n, at most 30 s, until one succeeds). A screen reader hears only the state when it changes
  (`liveAnnounce`: "<session> is working / is waiting for you / is idle", in a visually hidden `aria-live` span), never
  the counter. Above the newest comment, the
  owner session's line (`li.kb-agent-live`): its name and what it does — `thinking… · 42s`,
  `writing… · 1m 5s · ↓ 1.2k tokens` (the host names writing only from evidence, e.g. a rising token count), `running Bash`, `waiting for its subagents · 1 subagent` (no turn of its own), `waiting on 1 monitor` (phase `background`: its turn ended, work it started in the background — a watch, a shell — still runs and wakes it; the card face's tag `⏳ 1 monitor · 6m` — `elapsed_s` = how long it has waited, when the host read it, so presence's "wrote on the card this turn" rule skips it: a waiting session is not at work on a card), `writing a comment on this card` (a comment tool whose `card` is
  this card), `waiting for you (a dialog or question)` (blocked), `idle`, `state unknown`, `· N subagents`
  (`lib/agentLive.ts` `liveLine`); a failed poll shows `live status: <the reason>`. A pulsing dot (`.kb-live-dot.on`)
  marks the newest comment of each session whose turn runs now (`liveDots`: the author resolved to its session as the
  agent links do — its own name, or the card's assignee → its owner session). Nothing changes for a host without the port.

### No schema step — dictation (React only)

- New optional `<Board dictation>` prop (`DictationApi`, § 1): the card dialog's comment box gets a mic button, and
  `DictationApi.shortcut` (a `KeyCombo` the host's user picks, or null = the button only) anywhere in an open card
  is push-to-talk, caught on the window in the capture phase while a card is open (wherever the focus is: an editor that keeps its keys, a menu, the body; the key's own character, e.g. ⌥M's "µ", prevented): held = recording, released (the key or one of its modifiers, or the window losing the focus) =
  stopped; key auto-repeat ignored; released before the mic opened = stopped once it opens. Matched by key position (`KeyboardEvent.code`, so ⌥M still matches where Option+M types "µ").
  `lib/shortcut.ts`: `matchesCombo`, `comboLabel` (⌥M / Alt+M), `comboRefusal` (combos the browser, the OS or the
  editor owns — ⌘S, ⌘M, Ctrl+W, … — and plain keys that would fire while typing), `parseCombo`.
  Windows (`startDictation`): each re-hears `OVERLAP_SEC` (0.4 s) before the last confirmed word's end (the overlap is
  dropped again, `appendNew`); only words ending `STABLE_SEC` (1 s) before the window's end are confirmed; a window below
  `SILENCE_RMS` is never sent; zero-length words and a pass that is the prompt's tail are the model's echo, not speech
  (`heardWords`); no window is longer than `MAX_WINDOW_SEC` (30 s, the least a host's size limit must accept): a server
  that failed or answered slowly while you talked gets the oldest 30 s, which then confirms (over `FORCE_CONFIRM_SEC`),
  and stop() sends a longer unconfirmed tail in windows of at most 30 s. A failed final pass rejects with
  `DictationFailed` (`confirmed`, `retry()` goes on from the window that failed).
  The editor: Save / the send key wait while it dictates (the send key stops it), Esc and the backdrop stop it instead of
  closing the card, a failed final pass keeps the recording and offers Retry or Discard (the confirmed words stay, the
  rest is dropped) — until then the text is read-only and Save / the send key / uploads / a new recording wait —; no dictation
  starts while an upload runs, no upload while it dictates; a recording that heard nothing says so (`onDictatingChange`). The words appear at
  the caret while you speak (`lib/dictation.ts`: a 2.5 s sliding window, LocalAgreement-2 confirms the words two passes
  agree on, a 25 s window with no agreement is confirmed whole, stop sends the rest once); the text is read-only while it
  records; a failed pass shows the reason and retries, a failed final pass is shown and keeps the text confirmed so far.
  `KanbanHostValue.dictation` (null when absent; a host that builds the value itself adds it), `MarkdownEditor`
  `dictate` / `dictateToggle` (a `DictateHandle {toggle, hold}`), `openMic`, `startDictation`, `composeDictation`, `pcmToWav`.
- The quick-add ("+ Add a card") gets the same mic beside Add (card 662): the words land in its box while you speak
  (read-only, Add off), and once the recording stops the card is created at once — title = `splitCard`'s, description =
  the whole spoken text (`lib/card.ts` `dictatedCard`) — and its dialog opens (`onView({card})`). A failed final pass
  creates nothing, keeps the words confirmed so far in the box and says why; a recording that heard nothing says so.
  Text typed before the mic opened stays in front of the words; Cancel, Escape or the box closing another way (another
  list's add, `n`) lets the recording and a final pass still answering go — nothing is created (`useDictation`, the
  plain-field dictation shared with the title).
- The card dialog's title and description dictate too (card 662): the title has its own mic (`Dictate title`; words after
  its text, read-only while it records, a blur saves nothing until the recording stops, then the title is saved), the
  description editor is a `MarkdownEditor` with `dictate` (its Save waits; an editor opened with `autoFocus` starts with
  the caret at the end of its text, so the words go after the description, never in front of it). In any editor Esc while it records stops the
  dictation instead of cancelling the editor; Esc / the backdrop stop whichever field dictates instead of closing the
  card (one slot per field: a field going idle frees only its own). One microphone at a time: a field that starts
  dictating stops the one already recording, whose words land as usual. The host's shortcut still dictates into the comment box, or into the description while its text has the focus.
- The control (`components/MicButton.tsx`, phases `idle starting rec stt done` on `data-phase`): while it listens the
  mic is a pill — a stop square, 7 level bars and the elapsed time — and the formatting tools and the paperclip are
  disabled and step aside (the text is read-only). The bars and the pill's halo show the REAL microphone level:
  `MicCapture.level()` = the RMS of the newest `LEVEL_SAMPLES` (512) samples (an AnalyserNode; 0 once released), read
  once per animation frame while recording only, mapped by `meterLevel` (dB, `METER_FLOOR_DB` … `METER_CEIL_DB` → 0 … 1)
  and spread by `levelBars` (the middle bar = the newest reading, the edges older and lower). The words not confirmed
  yet are tinted behind the text (`.mde-ghost`, placed by `pendingRange`); `stt` = a turning ring and a wave; a
  dictation that ended without an error settles as `done` (a check, the text glows once) for 1.4 s — a failed one
  never does. Accessible names unchanged ("Dictate" / "Stop dictation", `aria-pressed`; `aria-disabled` while
  starting / transcribing, so the keyboard focus stays on it). `prefers-reduced-motion`: the same states, still.
  `comboKeys` (lib/shortcut.ts) = a combination's keys one by one, for key caps.

### No schema step — the send key (React only, busyyaks card 710)

- Which key sends what is typed is the viewer's choice (`lib/sendKey.ts`), as in Slack: `enter` (the default) = Enter
  sends, Shift+Enter (and Alt+Enter) is a new line; `mod` = Enter is a new line, Ctrl+Enter (⌘+Enter on a Mac) sends.
  Ctrl/⌘+Enter sends in both. Never while an input method composes (`isComposing`, or Safari's `keyCode` 229): Enter
  there picks the candidate (`isSendKey`).
- It applies to every box with something to send: each `MarkdownEditor` given `onSubmit` (comment, comment edit — an
  emptied one saves nothing —, description, checklist item edit — an emptied one saves nothing), the new checklist item and the quick-add ("+ Add a card"; with `mod`, Enter puts the
  description on the next line, `splitCard`). A `MarkdownEditor` with no `onSubmit` keeps Enter a new line. The
  card title stays one line (Enter saves it).
- Nothing chosen = `enter`, except on a touch-only device (`(hover: none) and (pointer: coarse)`: a phone, a tablet —
  its on-screen keyboard has no Shift+Enter) = `mod`, so Enter there stays a new line and the button sends
  (`defaultSendKey`). A stored choice wins on every device.
- One choice per browser: localStorage `ak-send-key` (`enter` | `mod`, anything else = the default), shared live by
  every editor on the page (`useSendKey`) and every tab (the `storage` event); storage missing or refused = the default,
  and a choice made still applies until the page reloads.
- `SendKeyToggle`: a small square (the return-arrow icon, `aria-label` "Send key: <current>") at the trailing edge of
  each such box's button row — the comment row shows it while the box is empty too —; it opens a `menu` of the two
  choices (`menuitemradio`, the current one checked, ↑ ↓ move, Escape closes the menu and never the card), fixed to the
  viewport above the button (below it when the room above is short), closed by a click outside, a scroll or a resize.
  The comment row's hint and the description's hint say the current choice (`sendKeyLabel`). So does the shortcuts overlay's editors line (`?`).

### Schema v11 — session boards

- New REQUIRED host key `session_boards` (`null` = off, the old behaviour): § 2b. A host adds the key and a migration
  `Schema.migrate!(db, prefix:, to: 11)` (`boards.archived_at`).
- New MCP tool `kanban_session_board` (only listed when configured), `Api#session_boards`, React `SessionBoards` +
  `sessionBoardLanes` / `secondsLeft` / `leftLabel`, types `SessionBoard*`. `Tools#call` refuses another session's use of
  a session board (`Denied`). `Attachments#card_id_of`, `Store#comment_card_id` / `#checklist_card_id` / `#item_card_id`.
- The `card_url` port is called with a session board's slug too (`<prefix><session>`): the host links it to its own
  page for session boards.

### PRs assigned to cards: the idle watch (no schema step)

- `Store#idle_watch_pass`: a card whose PR the `ci:` port cannot answer (`pr_checks` raising `Delivery::Unavailable` /
  `Refused`, e.g. a bad assignment) is skipped and returned as `[id, "CI skipped: <why>"]` (the notifier logs
  `idle watch: CI skipped: <why> on card N`); the other cards are still watched. It used to end the whole pass
  (`idle watch skipped: <why>`); `last_commit_at` raising still does.

### Approved and carried on is not waiting for the operator (no schema step)

- A card in a waiting gate the operator APPROVED (`approved_at`), whose next step is its agent's named transition
  (`Board#agent_next(column)`: the gate's one agent way on, not back to a work column — Awaiting merge → Merge → Done on
  `local_v4`), waits for its agent, not for the operator (`Store#carried_on?`): `Api#board` / `#boards` `waiting` and
  `Api#waiting` `total` / `projects` leave it out and carry it as `approved` (a count on the boards; `[{slug, count,
  cards}]` in `Api#waiting`; `since` = the approval); `Store#waiting_cards` gains `approved`, `Store#waiting_counts` `approved`; card JSON
  `carried_on` = `{next_column, next_label, final}` | null, `waiting` false. Every `Api#waiting` card carries
  `approved`, `approved_by`, `owner_session` and `carried_on` (`Store#carried_on_json`, the one predicate). Precedence:
  needs_operator (a question) → waiting; blocked_external → `external`; a CI hold → `held`; no owner session → waiting
  (nobody carries it on: "approved · no agent"); else `approved`. An unapproved card in the same gate still waits (the
  operator's Approve in place). Leaving the gate (the agent's move, or the operator's withdraw) ends it.
- React: `Card.carried_on` (a "✓ approved · <owner> merging" / "→ <next>" badge, `carriedOnText`), `BoardData.approved`
  ("N approved · agent on it" beside "waiting for you").

### Priority orders our side (no schema step)

- Rank = the card's `priority` index in `priorities` (first = highest); none ranks last (`Store#priority_rank`); a
  stored priority the host no longer lists is refused when the Store starts (`check_priorities!`: `ConfigError` naming the
  value and its cards — never inside a shared pass), and `priority_rank` raises `Invalid` on one (never read as none). Order only: nothing is
  refused, held or skipped for it.
- Adoption: `register_session` (a type's `takes`) and `adopt_ownerless` take the cards by rank, then column, position,
  id — a lead's `adopted` (its launch prompt's `{cards}`) and its `assigned` pings list the high cards first. The ping
  to a lead about a worker that ended lists its cards by rank.
- Pings: `next_pings` / `ping_order` — within each class (typed · operator · lead · rest) the higher-priority card's
  row first, then the oldest; a row something may already have been typed from stays first. Across sessions: the
  urgent class, then the head row's card rank, then the oldest.
- The approved queue: the cards approved into the same column of a board (`approved_step`: their agents carry each
  on — merge it, take the next step), by rank → `approved_at` → id (`Store#approved_queues`). Card JSON
  `approved_queue` = `{column, position (1 = next), of, ahead: [{id, priority}]}` | null (decorated cards). The approve
  ping of a card with cards ahead names them as of that approval ("Approved queue in <column> at this approval: n of m by priority, ahead of it: card #a
  (high). A card ahead that can go now goes first; one held … does not hold this one"). `approved_ci_pass` asks by
  rank. React: a "⇅ queue n/m" badge on the card face while it shares the column (`approvedQueueText`).

### blocked_external is not waiting for the operator (no schema step)

- A card flagged only `blocked_external` waits for the world (another card, CI, a third party), not for the operator:
  `Api#board` / `#boards` `waiting` and `Api#waiting` `total` / `projects` leave it out — in a gate too — and carry it as
  `external` (a count on the boards, `[{slug, count, cards}]` in `Api#waiting`); `Store#waiting_cards` gains
  `external`, `Store#waiting_counts` `external`, `Store#flagged_counts` counts `needs_operator` only. A card that is
  blocked AND asks still waits for the operator (the question does). Agents still cannot move a blocked card, the spawn
  queue still skips it, the reminder still fires.
- React: `BoardData.external` is not shown as a pill (nothing in it is the operator's to do); each
  blocked card carries its `⛔ blocked: <reason>` badge.

### Public: Create PR on the local board (no schema step)

- Fixture `local_v4.board.json` = the private local-repo board: `local_v3` + column `public_create_pr` "Public:
  Create PR" (type working) between Local: Deploy check and Public: Agent review. The operator's "Open public PR"
  now goes Local: Deploy check → Public: Create PR (its approval step's `then` = Public: Agent review); the agent
  builds, audits and opens the public PR there, then takes the new agent transition "Public PR opened" → Public:
  Agent review (round 1 of the public loop: entered from a work column). Cancel and Rework list the new column.
  `local_v3.board.json` stays, frozen: the column rename's target, read by hosts' pinned migrations. A board is
  data: a host reshapes a stored board with the editor's own call (`BoardRepo#save`).
- "Public PR opened" is a plain agent transition: the engine checks no PR on a move (no transition carries a
  condition). The public PR is enforced one step on, where it matters: the handoff into Public: Human review is
  refused until the final approval step's checks — the public PR's — are read and green (§ 2 `approval`, Handoff
  on green CI), so no card reaches the operator's public review without an open public PR. The scope, accepted: the
  agent review loop (Public: Agent review ↔ Author response) can be entered before a public PR exists, by an agent
  that takes the transition early; the host's worker prompt orders it after the PR is opened, and nothing it does
  there reaches the operator before that check.
- The card dialog's approve button names its step: `✓ <transition name> → <column>` ("✓ Open public PR →
  Public: Create PR"; a final step `✓ <name> to merge`), `approveLabel` in `lib/workflow`; the tooltip starts with
  the name.
- `foldGraph(base, maxWidth, maxHeight = Infinity)` / `layoutGraph` `maxHeight`: the editor passes its box
  height (read again 120 ms after a resize settles); splits whose rows are wider than the box are skipped undrawn.

### Card URLs for agents; the links rule

- `Tools.new` takes a required `card_url: ->(slug, id) { the absolute URL that opens the card on the host's board }`
  (missing → `ArgumentError` at boot). Every card a tool returns (`kanban_card`'s `card`, `kanban_board`'s cards and
  `archived`, every card row a mutation answers) gains `url`.
- `Tools#instructions` ends with `Tools::LINKS`: per reference, decide what it is and link to where it lives, read from
  data (a card → its `url`, a PR → its own repo, a commit → the repo that holds it, …); in chat no `#` before a number.

### Column rename (no schema step)

- New `BoardRepo#rename_columns!(columns:, transitions:, cards_t:, activity_t:, by:, slugs:)`: a host's data
  migration renames columns (`{old key => {"key" => new key, "label" => new label}}`, either or both) and transitions
  (`{old name => new name}`, on the boards holding a renamed column) on every stored board (the template too), or on
  `slugs` only. Cards (archived too), their `review_rounds` keys and their move / create entries follow; a board that
  already holds a new key is refused. Its down calls it again with the inverse maps.
- Fixtures: `local_v3.board.json` was the private local-repo board (now `local_v4`, above; keys `local_agent_review`, `local_author`,
  `local_human_review`, `local_merged_pr`; labels `Local: …`; transition `Open local PR`). `mirror_v3.board.json` stays,
  frozen: the workflow v3 migration's target, read by hosts' pinned v3 migrations. `mirror_v2*.board.json` are now
  `legacy_v2*.board.json`. A host whose `review_loop.columns` named `mirror_agent_review` renames it with its boards.

### Schema v10 — approvable now; the review SUMMARY counts at the round limit

- A card in an approval gate counts as waiting for the operator only while its Approve would pass NOW (`Store#gate_hold`
  → nil, else why: the step's checks not green / unreadable, or its PR moved on from the head the handoff saw). A held
  card is "waiting for CI": `Api#board` / `#boards` `waiting` leave it out and carry `held` (the count); `Api#waiting`
  and `Store#waiting_cards` move it from the list to `held`; card JSON gains `gate_hold`. A flagged card counts as
  before. The ci: port's answer may carry `head:` (the PR head sha); the handoff stores it (`cards.gate_head`) and
  `cards.gate_state = "ready"` (the hold when handed off on a running CI); the operator's Approve on a PR that moved on from that head is refused ("… hand it back
  for review"). Any move but the handoff clears both. Reads take `gate_state` (the watch pass's last view, so a change
  shows within one watch pass and a read asks the port nothing); only a card with nothing recorded is asked live.
- The notifier's prefetch pass is also the gate watch: an answer in state `failure` (whatever the host's `reason:`) →
  ONE `gate_red` ping to the owner per CI completion (`ci_watches` kind `gate_red`, ref = its `finished_at`); a hold
  cleared → one `gate` activity "ready for your approval". `Store#approval_prefetch_pass` rows gain a third element
  (the event: `:red`, `:red_nobody` — no owner session —, `:ready` or nil).
- `kanban_handoff` / `Store#handoff` take `review_summary` (the reviewer's SUMMARY counts `{fixed, resolved_by_argument,
  needs_human, open}`, integers ≥ 0): required at the review round limit (missing / malformed → `Invalid`); the
  `unresolved` label goes on only when `needs_human + open` is above 0; the handoff line names the counts.
- A host pins it with a new migration (`Schema.migrate!(to: 10)`).
- React: `Card.gate_hold` (a "⏳ <why>" badge), `BoardData.held` ("N waiting for CI" beside "waiting for you").
- Card JSON `waiting` (decorated cards): the card waits for the operator NOW — `Store#waits_for_operator?`, the one rule
  `waiting_counts` counts by (a question open, wherever it sits; or in a waiting column, approvable now and not only
  blocked_external). React highlights it (`cardFaceClass` → `kb-card needs-you`: red frame + tint, a "needs you" badge),
  so the cards the "N waiting for you" count names stand out on the board itself.

### No default launcher

- A start that names no launcher no longer runs the type's FIRST one. `AgentType#launcher!(nil)` → the type's new
  optional `spawn_launcher`, else its only launcher, else `Invalid` ("agent type X runs a, b and none was named …").
  Hit by: `Api#spawn_pass` with no session to follow (the card waits, owner note `spawn refused: …`), `Api#launch`
  without `launcher` (422), `Launch.argv` / `plan` without `launcher:`. A host whose spawning types list several
  launchers adds `spawn_launcher: <key>` to them.
- `kanban_register` / `Store#register_session` (a session started elsewhere): new optional `launcher`; none named →
  the type's only launcher, else refused (`AgentType#registered_launcher!`) — `spawn_launcher` never applies.
- `HostConfig#launcher(key)`: the key is required (nil / "" → `Invalid` with the keys).
- React: `AgentTypeConfig.spawn_launcher?`.

### Schema v9 — the workflow graph lays itself out

- `board_columns.x` / `y` are dropped: a board column is `{key, label, type, hide_after_hours?}`; an `x` / `y` in a
  save is refused as an unknown key; `Board.auto_layout` is gone. A host pins it with a new migration
  (`Schema.migrate!(to: 9)`; rollback `Schema.restore_xy!`, which puts the v8 shape back).
- React: `BoardEditor` lays the graph out with dagre on every open, folded into rows that fit its box, at the zoom that
  shows the whole graph (never below `MIN_TEXT_ZOOM`); Save sends no position; a drag is a nudge for the session.
  `lib/graph` exports `layoutGraph(columns, transitions, {typeLabel, maxWidth, maxHeight})` = `foldGraph(rankGraph(columns,
  transitions, {typeLabel}), maxWidth, maxHeight)` (dagre runs in `rankGraph`, once per draft; a resize only re-folds), `withMoved`,
  `pathOf` (a polyline with rounded corners), `MIN_TEXT_ZOOM`; `@dagrejs/dagre` is the port's one runtime dependency.

### Schema v8 — workflow v3: a fixed type set, gates, flags, review loops

- Column types: `asks_operator`, `handoff` and `approved` are GONE; `gate` and `cancelled` are new; `working` is no
  longer a singleton (the first working column is the watchdog's / idle watch's). A stored board with a v2 type
  refuses to load: the host's data migration runs `Schema.migrate!(to: 8)` then `BoardRepo#migrate_v3!(cards_t:,
  activity_t:, by:, reshape:)` once (SPEC § 2a). `ColumnTypes::LEGACY` names the mapping.
- `rules.gates.ask` and `rules.gates.approve` are gone; `rules.gates.handoff` is `{columns: [...], …}` (a list, not
  one column); `rules.gates.approvals` is derived per gate (§ 2a); new `rules.terminal`, `rules.review_columns`.
  `Board#ask` / `#approve` / `#ask_column` / `#handoff_column` are gone (`#gate_columns`, `#handoff_targets`,
  `#terminal?`, `#gate?`, `#working?`, `#review?`).
- `HostConfig`: new required keys `flags` ({reminder_hours}) and `review_loop` (nullable; `columns` = its loop columns); `agent_types[].takes` /
  `spawns_for` name the new types (e.g. a lead: `[queued, working, review, gate]`).
- `Schema::VERSION` 8 (the card flags + `review_rounds`): a host migration pinned `to: 8`.
- Store: `ask` flags the card and moves nothing (`move(ask:)` is gone); `handoff(transition:, column:)` picks the gate;
  new `block` / `unblock` / `flag_reminders` / `flagged_counts` / `flagged?`; the operator's comment answers a flagged
  card in place; `unapprove` only while approved. Card JSON: `needs_operator`, `blocked`, `review_round`.
- Api: `board` / `boards` carry `waiting` (flagged included) and `flagged`; `waiting` rows carry `needs_operator`,
  `blocked`, `blocked_first_line`. Tools: `kanban_ask` is always listed (no column needed); new `kanban_block` /
  `kanban_unblock`; `kanban_handoff` takes `transition` / `column`. Notifier: the watch pass runs `flag_reminders`.
- React: `ColumnTypeKey` / `BoardRules` follow; a host that built `rules` itself drops `ask` / `approve` and adds
  `terminal`, `review_columns`, `handoff.columns`.

### Approval steps

- `rules.gates.approvals` (new, always a list) carries every approval step; `rules.gates.approve` is unchanged. The
  React `BoardRules` type requires it — a host that builds `rules` itself (tests) adds it. `Api#approve` / the
  `approve(id, approved)` port are unchanged: the step is the card's column. A host that read `gates.approve` to show
  an approve button reads `gates.approvals` instead.

### Boards in the database (Schema 6)

- `BoardConfig` is gone: `AgentsKanban::HostConfig.load(path)` loads the host config (§ 2b). The keys `columns`,
  `default_column`, `waiting`, `listened`, `operator_only`, `agent_no_create`, `gates`, `workflow` are REFUSED at
  load (they live in the database now); `idle_watch` lost `column`; new required keys `handoff` (the gate's
  parameters or null) and `dependencies` (true / false); `agent_types[].takes` / `spawns_for` name column TYPES.
- `Schema::VERSION` 6: a host migration calling `migrate!` again (adds `boards`, `board_columns`, `board_transitions`),
  then `BoardRepo.new(db, tables:, host:).seed!(template:, projects:, by:)` ONCE with the host's template board
  (`board.example.yml`'s shape, e.g. `fixtures/boards/coding.board.json`) and its project slugs — every existing project gets its
  own rows (its `workflows` row's transitions when it had one), the `workflows` table is dropped. A project added later
  gets the template's copy on first use. No template row = every board read raises.
- Store: `config:` is a `HostConfig`; `Store#board_of(slug)` / `#boards_for` / `#board_template` / `#board_json(slug, board:)` /
  `#board_save` / `#board_reset`; `#counts(slug = nil, slugs:, boards:)`, `#empty_counts(slug)`, `#waiting_cards(slugs)` →
  `WaitingCards(by_slug, boards)` (replaces `in_column`; the boards it read, the template included, for the caller to reuse);
  `#owned_cards(slugs)` → `{[session, socket] => {project_slug, since, cards: [light rows + column_type, finishes]}}` per
  OPEN registration — only the cards it came to own since it registered (a reused tmux name inherits nothing); a session
  with no open registration is absent (unknown). A host's "is this session finished?" = ≥ 1 card and all of them finish;
  `workflow*` methods gone. A page reads each board ONCE (`Api#board`, `#boards`, `#waiting`: one `board_transitions` query).
- `Schema.migrate!(db, prefix:, to:)`: pin every host migration to its step (SPEC § 3); `BacklogMd.read(path, board:,
  status_map:)` maps statuses to column TYPES.
- Api: `workflow` / `workflow_save` / `workflow_reset` → `board_shape` / `board_shape_save {columns, transitions}` /
  `board_shape_reset`; `boards` and `waiting` answer per-board columns; `board` carries `board` and 422s when the stored
  board no longer fits the host (`workflow_error` gone); the `backlog:` port takes `(project, board)`.
- Tools: `kanban_workflow` returns the board shape (+ rules, types); `column` arguments carry no enum (a project's
  columns differ); `kanban_handoff` / `kanban_ask` are always listed and refuse on a board without the column; the
  descriptions are worded from the TEMPLATE board. `BacklogMd.read(path, board:, status_map:)`.
- Content boards: `Done` is now a `done` column (operator-only: agents may still finish a card there — no approved
  column — but never move one out of it, and cannot create there); `Queued` and `Blocked` are listened (watched by the
  watchdog, "no listener" on the face); the board runs a catch-all transition (`Move: * → *`) in place of "no workflows".
- React: `BoardConfig` → `HostConfig`; `BoardData.board` (`BoardShapeData`); `Card.transitions` always present;
  `KanbanApi.workflow*` → `boardShape` / `boardShapeSave` / `boardShapeReset`; `WorkflowEditor` → `BoardEditor`;
  `useKanbanHost().board`; `colLabel(board, key)`; `LaunchType.takes` are column types.

### Agent types and the session registry (Schema 3)

- `launchers[]` lost `prompt`; `agent_types` (non-empty) and `concurrency` are required keys → `BoardConfig.load` fails until added.
- `Launch.argv(config, session:, key:)` → `Launch.argv(config, type:, session:, launcher:)`; new `Launch.plan` / `Launch.render`.
- `Schema::VERSION` 3: a host migration calling `migrate!` again (adds `agent_sessions`).
- `Tools`: `kanban_create` by an agent needs `tmux_session` or a registered author (else refused); new `kanban_register`; `kanban_ask` takes `tmux_session`; `Tools#instructions`; `Tools.new(grace:)`.
- `Api.new(sessions:, launcher:, grace:)` for `launches` / `launch` / `sessions` (optional: a host without them keeps the rest).
- React: `BoardConfig.launchers` shape, `agent_types`, `concurrency`; new `LaunchBar`, `LaunchApi`, `lib/launch.ts`.

## 10. Select menus inside a modal `<dialog>`

Select menus inside a modal `<dialog>` portal into that dialog (the top layer hid a `<body>` menu) and stay inside its box.
