<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" width="560" alt="busyyaks_agents_kanban_module: the busyyaks yak carrying its stack of cards, beside a kanban board of three columns and the words kanban module">
  </picture>
</h1>

**The kanban board coding agents work on: cards, gates, agent sessions and `kanban_*` MCP tools —<br>
the board of [busyyaks](https://github.com/robertziel/busyyaks), vendored into any host as one
pinned sha.**

[![tests](https://img.shields.io/endpoint?url=https://gist.githubusercontent.com/robertziel/c8ad2b945aa9cbc99eddd0b28e98e400/raw/tests.json)](#development)
[![coverage](https://img.shields.io/endpoint?url=https://gist.githubusercontent.com/robertziel/c8ad2b945aa9cbc99eddd0b28e98e400/raw/coverage.json)](#development)
[![branch coverage](https://img.shields.io/endpoint?url=https://gist.githubusercontent.com/robertziel/c8ad2b945aa9cbc99eddd0b28e98e400/raw/branches.json)](#development)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Ruby 4.0](https://img.shields.io/badge/ruby-4.0-CC342D.svg)](#layout)
[![React 19](https://img.shields.io/badge/react-19-61DAFB.svg)](#layout)
[![SQLite · Postgres](https://img.shields.io/badge/db-SQLite%20%C2%B7%20Postgres-003B57.svg)](#layout)
[![MCP](https://img.shields.io/badge/MCP-kanban__*%20tools-8A2BE2.svg)](#what-a-host-gets)

[What a host gets](#what-a-host-gets) · [Ingest it](#ingest-it) · [Concepts](#concepts) · [Ruby](#using-it-ruby) ·
[React](#using-it-react) · [Development](#development) · [Contributing](#contributing) · [License](#license)

</div>

<p align="center">
  <img src="docs/images/board.webp" width="960" alt="A busyyaks project page. Outlined and labelled kanban module: the launch bar (Launch, Worker, Sub team and Plain buttons with their running counts) and the board (column counts, filters, and the columns Backlog, To do, In progress, QA and Human Check; a card in progress carries a question with three choices, each card shows the session that owns it). Dimmed as the busyyaks host: the header, the project title, the tmux session list and the agents sidebar">
</p>

<p align="center"><sub><b>The module inside busyyaks</b>, its reference host. Outlined: what this repo renders — the
launch bar and the board. Dimmed: the busyyaks host around it (navigation, session list, agents sidebar).</sub></p>

<p align="center">
  <img src="docs/images/card.webp" width="960" alt="A card dialog opened over the board, outlined as the kanban module: title, member, labels, priority, the description, a checklist half done, the activity log with the agent's comment and moves, the owner session panel and the card's actions. The busyyaks page behind it is dimmed">
</p>
<p align="center"><sub><b>Card dialog</b>: checklist, activity, the owner session.</sub></p>

<p align="center">
  <img src="docs/images/workflow-editor.webp" width="960" alt="The workflow editor dialog, outlined as the kanban module: the board's columns as typed nodes in a graph, the named transitions between them as labelled arrows, and the column list in board order with up and down buttons. The busyyaks page behind it is dimmed">
</p>
<p align="center"><sub><b>Workflow editor</b>: the board's columns and the named transitions between them, stored in the
database.</sub></p>

<p align="center">
  <img src="docs/images/launch-bar.webp" width="960" alt="The top of a busyyaks project page. Outlined as the kanban module: the launch bar, one button per agent type with its running count. Dimmed as the busyyaks host: the header, the project title, the tmux session list with its iTerm, Terminal and Stop buttons, and the agents sidebar">
</p>
<p align="center"><sub><b>Launch bar</b>: one button per agent type from the host's config, with its running count. The
session list under it is busyyaks's.</sub></p>

<sub>Screenshots of a throwaway busyyaks stack on synthetic data (`acme/*` repos, example sessions), in the light skin,
regenerated with busyyaks's
[`scripts/readme-images/`](https://github.com/robertziel/busyyaks/tree/main/scripts/readme-images) (it writes this
repo's images and logo too).</sub>

## The project

busyyaks is two repos that move together:

- [**busyyaks**](https://github.com/robertziel/busyyaks) — the panel: one
  dashboard and MCP server over every project on a box, its agents and their boards.
  - [**busyyaks_agents_kanban_module**](https://github.com/robertziel/busyyaks_agents_kanban_module) (**this repo**) —
    the kanban engine, vendored into the panel as `agents_kanban` (Ruby module `AgentsKanban`).

The module is built for and with busyyaks, its reference host: a board change is a PR here plus a busyyaks PR that
re-vendors it. It lives in **its own repo with its own history** so other projects can ingest it too. Hosts today:

| Host | Stack | Board |
|---|---|---|
| busyyaks (reference) | Hanami 2.3 + SQLite | one coding board per repo: Backlog → To do → In progress → QA → Human Check → Ready to merge → Merged; its private local-repo boards run two agent review loops (workflow v3, `fixtures/boards/local_v4.board.json`) |
| a content app | Rails + Postgres | a content board: Waiting → Queued → Running → Done, translation cards waiting for their article card |

## What a host gets

- **A board per project, stored in the database** — columns, their types and the named transitions between them,
  edited by the operator in a graph editor.
- **Agent sessions tied to cards** — a registry of the tmux sessions working the board, launches with concurrency caps,
  a watchdog that releases a card whose session is gone.
- **Lead-first boards** — a board starts with its lead (the operator's Launch) and only the lead starts its team
  (`kanban_spawn`; the host checks the named session is the lead it started — a guard against cooperative agents, not authentication: one MCP bearer can name any tmux session): a session `under` a lead exists only while that lead runs, and the
  engine starts nothing on its own. A lead that died is on the waiting list and the board says "no lead: press Launch".
  The lead owns what it adopts but is never a card's assignee: a card with no worker says "waiting for a worker", and the
  lead gives it to an idle worker (`kanban_assign_worker`) or starts one; waiting too long pings the lead and then waits
  for the operator (`worker_watch`).
- **Gates and flags** — an agent hands work over only through `kanban_handoff` (QA steps, PR, CI, screenshots) into a
  gate column; only the operator approves. A question for the operator (`kanban_ask`) or an external blocker
  (`kanban_block`) is a FLAG on the card: it keeps its place, agents wait, the operator's comment answers it, a
  reminder follows after 24 h.
- **A notifier** that types the operator's comments and answers into the owning session, and turns a session stuck on
  a permission dialog into a question on its card.
- **The `kanban_*` MCP tools** and their instructions, worded from the host's config.
- **The React board and card dialog** — drag and drop, checklists, labels, attachments, markdown rendered on the
  server, Trello keyboard shortcuts.

Host specifics stay in host config, not in the module's code.

## Ingest it

No gem, no npm package, on purpose: a host reads one sha in the open and vendors it.

1. **Copy** `ruby/`, `react/src/` and `fixtures/` at a sha into the host with a script of its own that pins the sha in
   a `VENDOR.md` and refuses to overwrite a copy that drifted from its pin (an edit belongs here, with its test).
   busyyaks's: `scripts/vendor-kanban-engine.sh`.
2. **Configure**: copy [`config.example.yml`](config.example.yml) (every host key, documented) to the host's config,
   e.g. `config/kanban.yml`.
3. **Migrate and seed**: a host migration calls `Schema.migrate!` pinned to its step, then `BoardRepo#seed!` with
   [`board.example.yml`](board.example.yml), the template board.
4. **Wire the server**: route the operator API to `Api` (every method returns `[status, body]`), serve `Tools` from
   the host's MCP endpoint, run `Notifier#deliver` / `#watch` in a loop.
5. **Mount the UI**: `<Board>` and `<LaunchBar>` over the host's own `KanbanApi` / `LaunchApi` adapters.

[`SPEC.md`](SPEC.md) is the contract; its § 8 says which failure each session rule closes.

## Concepts

A project's **board lives in the database**: its columns, their order and its **workflow** (named transitions: who
may move a card where); the graph editor lays the graph out itself, no position is stored. A project without one gets
the template's copy. Each column has a **type**, and the type decides every rule the column obeys:

| Type | Example columns | Rule |
|---|---|---|
| `parked` | Backlog, Waiting | nobody listens; an agent's new card starts here (on a board with one, only here); only the operator moves a card out (no workflow can give agents a way out — refused on save and load; no agent claims, spawns for or adopts a card here; only the operator's finish of a parent promotes its children) |
| `queued` | To do, Queued | work waiting for a session; a released card returns here; the lead starts a worker per card |
| `working` | In progress, Author response | a work column (several allowed): listened; the first one is where the watchdog releases from |
| `review` | QA, Agent review | a further work column; review rounds are counted per column (a round limit ends the loop) |
| `gate` | Human review, Local deploy check, Awaiting merge | waits for the operator; agents enter only through `kanban_handoff`; the operator's one forward exit approves; an agent leaves only once approved |
| `done` | Merged, Done | finished; finishes a parent card; keeps owner and assignee as history |
| `cancelled` | Cancelled | stopped; only the operator moves a card in or out |

**Host config** ([`config.example.yml`](config.example.yml)) holds what differs between hosts: the launchers (the
commands that start a session), the **agent types** (launchers, model, prompt template, agent name, the column types it
adopts, the lead it runs `under` or `standalone`, its caps), the concurrency cap, the sessions that may own a card (`owner_sessions`), the handoff
gate's requirements, parent dependencies, idle-watch timings, the table prefix, theme tokens, the system author and the
attachment route.

## Use case: a gate that waits for green CI

By default **no gate asks CI**: the operator's Approve and an agent's `kanban_handoff` go through whatever the PR's
checks say. A gate column opts in, one gate at a time, with `requires_green_ci: true` (it was the host-wide
`approval.requires_green_ci`, now refused in the host config).

**What it does at that gate** (SPEC § 2: Green CI, and the host config table's `(approval)` row = the green-CI gate)

| when | without it (default) | with `requires_green_ci: true` |
|---|---|---|
| `kanban_handoff` into the gate | moves the card | taken when the step's checks are green, or still running on the head handed over (the card waits held "waiting for CI"); unread / red / stuck → refused, the state said, nothing written. From inside the gate, before the approval, the agent hands off again in place to re-pin the head |
| the operator's **Approve** (or the step's own transition) | approves | refused until green; the refusal names the PR and its state — or, with `when_green` (the React dialog always sends it), CI still running stores the approval, which goes through by itself once CI is green at the same head |
| a drag along the step | approves | approves, logged "(dragged: CI not asked)"; the owner's ping says to read CI first |
| **Force** button | not shown | approves without asking CI, logged "(forced: CI not asked)" |
| waiting count | the card counts as waiting for you | counts only while its Approve would pass now; otherwise "waiting for CI" (`gate_hold`) |
| notifier watch pass | — | the step's checks asked ahead (prefetch), a red CI pings the owner once |

**Set it up**

1. The host builds its Store with a `ci:` port answering `approval_checks(card, step)` (SPEC § 1 Ports, § 2): it decides which
   PR and which checks a step reads — e.g. the PR head's checks at a review gate, the merge commit's checks at a gate
   after the merge. A Store without one refuses to save a board that sets the flag.
2. Turn it on for the gate: in the board's **Workflow** editor select the gate column and tick **Requires green CI**
   (its card then says "waits for you · CI"), Save. Or in the board JSON:

   ```json
   { "key": "deploy_check", "label": "Deploy check", "type": "gate", "requires_green_ci": true }
   ```

   Only a `gate` column takes it (`true` elsewhere is refused); a board with such a gate also names the checks that
   gate each repo's PR, under `ci_required` (`{"acme/widget": ["ci"]}`; in the editor: **Required CI checks**, one check
   per line) — saving the board without it is refused. The step it gates is the gate's one forward operator
   exit (`rules.gates.approvals`, `from` = this gate); `rules.green_ci` lists the gates that ask.
3. Check it: hand a card off into the gate while its PR is red — refused with the state; green — accepted, and the
   operator's Approve answers at once.

**Which gates** (a staging → main board, e.g. Staging: Human review → Staging: Merged → Staging: Deploy check →
Main: Human review → Awaiting merge): tick the gates where an approval on red CI would ship something broken —
typically the deploy check (the merged staging PR's merge commit must be green) and the main review (the main PR must
be green before it may merge). Leave a gate unticked where a human looks first and CI is not the question.

**Migrating from `approval.requires_green_ci`**: delete the key from the host config (it is refused, naming the move),
migrate to Schema v16, then tick the gates that should keep asking — after the migration none does.

## Layout

| Path | Holds |
|---|---|
| `ruby/` | `AgentsKanban`: `HostConfig`, `ColumnTypes`, `Board` + `Workflow`, `BoardRepo` (boards in the DB), `Schema`, `Store` (cards + session registry), `Api`, `Tools` (MCP), `Attachments`, `Markdown`, `SessionDialog`, `CardLinks`, `BacklogMd`, `Notifier`, `Launch`, `Rev` — minitest on SQLite and Postgres |
| `react/` | `Board`, `CardDialog`, `BoardEditor` (the workflow graph), `MarkdownEditor`, `LaunchBar` over injected `KanbanApi` / `LaunchApi`; `kanban.css` (+ `base.css`); the pure libs — vitest |
| `fixtures/` | board JSON shared by both test suites (`boards/coding*.json`: busyyaks's host config + board; `content*.json`; `local_v4.board.json`: the review-heavy board (`local_v3` its frozen predecessor); `legacy_v2*.board.json` + `mirror_v3.board.json`: the workflow v3 migration's frozen input and target) and captured session-dialog screens |
| `config.example.yml` · `board.example.yml` | every host key, documented · the template board |

## Using it (ruby)

```ruby
require "agents_kanban"
config = AgentsKanban::HostConfig.load("config/kanban.yml")

# in a host migration, pinned to the Schema::VERSION current when the migration is written
AgentsKanban::Schema.migrate!(db, prefix: config.table_prefix, to: 9)
AgentsKanban::BoardRepo.new(db, tables: AgentsKanban::Schema.tables(config.table_prefix), host: config,
                                known: ->(slug) { projects.exist?(slug) })
                       .seed!(template: YAML.safe_load_file("board.example.yml"), projects: slugs, by: "migration")

md    = AgentsKanban::Markdown.new(attachment_url_prefix: config.attachment_url_prefix)
store = AgentsKanban::Store.new(db, config: config, markdown: md, boards: ->(slug) { projects.exist?(slug) })
files = AgentsKanban::Attachments.new(store, root: dir,
                                      policy: AgentsKanban::AttachmentPolicy.new(max_bytes: n, types: list))

# the operator API: every method → [status, body]
api = AgentsKanban::Api.new(store: store, attachments: files, markdown: md, projects: ->(s) { … },
                            press: ->(**k) { launcher.answer(**k) }, sessions: -> { live_tmux_names },
                            launcher: my_launch_port, grace: 60)
status, body = api.move(id, { "column" => "doing" }, by: current_user)
api.board_shape(slug)                    # also board_shape_save / board_shape_reset
api.launches(slug)                       # the agent types vs the cap
api.launch(slug, { "type" => "lead", "launcher" => "claude" }, by: me)  # cap check, register + adopt, start

# MCP
tools = AgentsKanban::Tools.new(store: store, attachments: files, projects: …, sessions: -> { live_tmux_names },
                                card_url: ->(slug, id) { "https://board.example/…" },   # every card's `url`
                                launcher: my_launch_port)   # kanban_spawn (a lead starting its team) starts through it
tools.definitions / tools.instructions   # tools/list and the MCP instructions, worded for THIS board
tools.call("kanban_register", args)      # a JSON string; refusals raise Invalid / Denied

# the host's loop
AgentsKanban::Notifier.new(store, client: launcher_client, grace: 60).deliver # and .watch
AgentsKanban::Launch.plan(config, type: "worker", session: "articles-12", slug: "articles")  # argv + prompt
```

## Using it (react)

```tsx
import { Board, LaunchBar, type KanbanApi, type LaunchApi } from "./vendor/agents_kanban";
import "./vendor/agents_kanban/styles/kanban.css"; // + base.css if the host has no .btn / .tag / .flash

<Board api={myApi} me={email} slug={slug} view={{ card, panel, archived }} onView={setView} navigate={navigate} />
<LaunchBar api={myLaunchApi} slug={slug} onLaunched={(r) => flash(r.result)} /> // the agent types + running / cap
```

**Languages.** Every word the components write comes from a catalogue per locale (`src/i18n/<area>/<locale>.ts`,
English the shape): `LOCALES` = en, pl, ja, de, es, fr, ko. The host calls `setLocale(<its locale>)` before the first
render — which one is the host's business (busyyaks: the operator's pick, else the browser's language); the engine never
picks one, and nothing falls back: an unset locale, a missing key or a missing placeholder throws. A host builds its own catalogues with the same `messages({en, pl, …})` and checks them with
`catalogueProblems` (a missing / extra / empty key, a placeholder set or plural forms that differ) and
`lib/i18nScan.ts`'s `untranslated` (a word written in a `.tsx` instead of a catalogue). Data the server sends — card
titles, comments, column and transition labels, refusals — is shown as written.

## Development

Docker only, plus `flock` (util-linux; macOS: `brew install flock`) for the lint image; nothing else is installed on the host.

```bash
scripts/ci/test.sh all                # lint, Ruby on SQLite and Postgres, React, audit, secrets — what CI runs
# pre-commit: overcommit in Docker (RuboCop, ESLint, Prettier, gitleaks, ShellCheck)
git config core.hooksPath .githooks
scripts/hooks/run sign                # once per worktree, and after every change to .overcommit.yml
```

The single suites, formatting and lint rules, coverage floors and the hooks:
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

**CI**: two forges, one workflow, one script. [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs
`scripts/ci/test.sh all` on GitHub Actions (`ubuntu-latest`, every pull request, forks included, and every push to the
default branch) and on Gitea Actions (which reads the same file; the runner is the label in the repository variable
`CI_GATES_RUNNER`, required there and unused on GitHub). The one required check is `gates` (workflow `ci`): green only
when the config job and the tests both succeeded (a push to another branch skips every job, and its skipped `gates` is never called `gates`
(`gates-not-run-on-branch-push` where the forge evaluates it; GitHub lists a skipped job's name expression as written), so the required `gates` is only the run that ran). Jenkins is the maintainer's other runner (`Jenkinsfile`, status
`jenkins/ci`). On GitHub a private repository skips the workflow unless its variable `CI_ON_PRIVATE` is `true` (a skipped
check satisfies a required one: there, require `gates` only with `CI_ON_PRIVATE` set); the variable is not read elsewhere.
Off GitHub the `config` job refuses a public repository and a pull request from a fork; that refusal is in the pull
request's own copy of the workflow, so it guards against mistakes only: the runner must be reachable by trusted writers
only. Gitea needs a runner labelled `ubuntu-latest` (no Docker) for `config` and `gates`, else they queue silently, and
posts `ci / gates (pull_request)` and `ci / gates (push)`: a branch protection rule needs the full name with the event.
Repository variable `BADGE_GIST_ID` + secret `BADGE_GIST_TOKEN` publish the README badges after a push to the
default branch; unset, none are published.

**Docker access = root.** `scripts/ci/test.sh` starts containers on the Docker daemon (its socket,
`/var/run/docker.sock`), and access to the daemon is root on that host; the Ruby stages run the checkout's code as root
in a container with the checkout bind-mounted. Run it on a disposable machine (a GitHub-hosted runner) or on a CI host
that builds trusted branches only.

## Contributing

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) has the setup (hooks included), the checks a
pull request must pass (`scripts/ci/test.sh all` green; it needs Docker, whose socket is root on that machine; the same
gates run on your PR in GitHub Actions), the vendoring rule (a change lands here with its test; each host then
re-vendors the new sha, never editing its copy) and the commit style. Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## Security

Report a vulnerability privately, never in a public issue: [SECURITY.md](SECURITY.md) has how, what is supported and
what is in scope.

## License

[Apache License 2.0](LICENSE). The RuboCop rules in `config/rubocop/cookpad.yml` are Cookpad's style guide, CC BY 3.0:
[NOTICE](NOTICE). Dependency licenses: [docs/DEPENDENCY-LICENSES.md](docs/DEPENDENCY-LICENSES.md).
