// The JSON the ruby engine sends (AgentsKanban::Store#card_json, Api#board / #card_body), the host config and the
// project's board shape. Column keys are strings: a board's columns come from the server (`board`), never a union here.

export type ColumnKey = string;

// AgentsKanban::HostConfig#to_h — the host's SETTINGS (SPEC.md § 2). The boards are not here: a project's columns (typed)
// and workflow arrive as `board` in the board JSON (BoardShapeData), kept by the engine in its database.
export type HostConfig = {
  priorities: string[];
  label_colors: string[];
  system_author: string;
  attachment_url_prefix: string;
  // the commands that start a session; an agent type names which of them it runs and what is typed / which model
  launchers: {
    key: string;
    label: string;
    kind: "claude_code" | "hermes" | "codex" | "pi" | "opencode" | "agy";
    command: string;
    args: string[];
    via_shell: boolean;
  }[];
  agent_types: AgentTypeConfig[];
  // registered agent sessions running at once on the host, every type and project together
  concurrency: { max_sessions: number | null };
  // the sessions a card may be owned by, as globs (the owner picker lists only these); null = every session the host lists
  owner_sessions: string[] | null;
  idle_watch: { ci_ping_after_minutes: number; ci_comment_after_minutes: number; owner_idle_hours: number } | null;
  // the handoff gate's requirements on a board with a handoff column; null = no handoff gate on this host
  handoff: {
    requires_pr_url: boolean;
    requires_ci_url: boolean;
    qa_min_chars: number;
    ui_change_needs_screenshots: boolean;
  } | null;
  dependencies: boolean;
  // the cross-cutting card flags (needs_operator / blocked_external): one reminder comment after that many hours
  flags: { reminder_hours: number };
  // the agent review loop: entries into one review column before it must end at a gate; the label a handoff then carries
  review_loop: { max_rounds: number; unresolved_label: string; unresolved_color: string; columns: string[] } | null;
  // the colour of a face no session registered (a subagent writing under its own name): {role: [name globs]} — a name
  // matching a role's glob wears that role's colour, as a registered agent wears its type's (lib/face.ts faceType);
  // null = off
  face_roles: Record<string, string[]> | null;
  // a PERSON's picture: an https URL template with {sha256} of the trimmed, lower-cased email (lib/avatar.ts);
  // null = initials only, no request leaves the page
  avatar_url: string | null;
  table_prefix: string;
  theme: Record<string, string>;
};

// AgentsKanban::ColumnTypes — what a column DOES; a board names one per column and every rule derives from it.
export type ColumnTypeKey = "parked" | "queued" | "working" | "review" | "gate" | "done" | "cancelled" | "split";
export type ColumnType = {
  key: ColumnTypeKey;
  label: string;
  summary: string;
  hide_after_hours: number;
  waiting: boolean;
  listened: boolean;
  operator_only: boolean;
  // only the operator moves a card OUT of a column of this type, whatever the workflow says (parked)
  operator_exit: boolean;
  agent_no_create: boolean;
  finishes: boolean;
  terminal: boolean;
  singleton: boolean;
  // rarely touched (parked, done, cancelled; card 709): in the "open on click" column mode it starts as a narrow strip
  quiet: boolean;
};
// AgentsKanban::Board#to_h — a project's board as declared: columns (key, label, type; order = board order) + transitions — no
// graph position: the editor lays the graph out every time (SPEC § 2)
// hide_after_hours: a card with no update for that long is folded behind the list's "Load older" (0 = never); the server
// fills the type's default when a column omits it and always sends it back
export type BoardColumnDef = {
  key: ColumnKey;
  label: string;
  type: ColumnTypeKey;
  hide_after_hours: number;
  // a gate column only: true = its approval step (and a handoff into it) waits for the card's PR checks
  // green; the server sends it on every gate column (false = CI never asked there) and on no other
  requires_green_ci?: boolean;
};
// ci_required: {repo => [check names]} — the checks that gate each repo's PR (owner/name, or host/owner/name on
// another git host); absent = none. The server sends it on every board (no gated board without one can be saved).
export type BoardShape = {
  columns: BoardColumnDef[];
  transitions: WorkflowTransition[];
  ci_required?: Record<string, string[]>;
};
// one approval step: the operator's move from → to approves; `then` = where its agent takes the card next (null = no single way)
// `name` = the gate's named exit (Board#derive_approvals reads it off the transition; a transition always has a name)
export type ApprovalStep = { from: ColumnKey; to: ColumnKey; name: string } & (
  { final: true; then: ColumnKey } | { final: false; then: ColumnKey | null }
);
// AgentsKanban::Board#rules — the same derivation the engine enforces, for the client to render from
export type BoardRules = {
  default_column: ColumnKey;
  waiting: ColumnKey[];
  listened: ColumnKey[];
  operator_only: ColumnKey[];
  // the columns only the operator moves a card out of (parked): no workflow edge out of them names agents
  operator_exit: ColumnKey[];
  agent_no_create: ColumnKey[];
  // the terminal columns (done, cancelled): the work is over, the owner watchdog leaves the card alone
  terminal: ColumnKey[];
  // the column a split card waits in while its sub-board runs; null = this board has none (no split)
  split_column: ColumnKey | null;
  gates: {
    // the GATE columns (agents enter only with kanban_handoff) + the host's requirements; null = no gate on this board
    handoff: {
      columns: ColumnKey[];
      requires_pr_url: boolean;
      requires_ci_url: boolean;
      qa_min_chars: number;
      ui_change_needs_screenshots: boolean;
    } | null;
    // every approval step (Board#approvals): per gate its ONE forward operator exit; final = the agent then finishes
    approvals: ApprovalStep[];
    watchdog: { from: ColumnKey; to: ColumnKey } | null;
  };
  dependencies: {
    done: ColumnKey[];
    blocked: ColumnKey[];
    promote: { from: ColumnKey[]; to: ColumnKey } | null;
  } | null;
  idle_column: ColumnKey | null;
  // the review columns: review rounds are counted per column (Card.review_round)
  review_columns: ColumnKey[];
  hide_after_hours: Record<ColumnKey, number>;
  // the gate columns whose approval step waits for green CI (requires_green_ci; none by default)
  green_ci: ColumnKey[];
};
// Api#board_shape / Store#board_json: the shape + its rules + the type set + who saved it (the graph editor's data)
export type BoardShapeData = BoardShape & {
  rules: BoardRules;
  types: ColumnType[];
  updated_by: string | null;
  updated: string | null;
};

// AgentsKanban::BoardConfig::AgentType — what a launched session IS (SPEC.md § Board config)
export type AgentTypeConfig = {
  key: string;
  label: string;
  launchers: string[];
  model: string | null | Record<string, string | null>; // one value, or per launcher key
  prompt: string | null;
  agent_name: string;
  session_name: string;
  takes: ColumnTypeKey[]; // column TYPES whose ownerless cards a session of this type adopts
  max: number | null;
  max_per_project: number | null;
  under?: string | null; // lead-first: the lead type a session of this type runs under (only while it runs, on its launcher)
  standalone?: boolean; // a plain session that runs without a lead (prompt null, takes [])
  launchable?: boolean; // false = only its lead's kanban_spawn starts one: the Launch bar leaves it out (absent = true)
  launch_label?: string | null; // the Launch bar button's text (absent / null = the label)
};
// Api#launches: the Launch bar's data — the types with their launchers and who runs now against the cap
export type LaunchType = {
  key: string;
  label: string;
  launchers: { key: string; label: string; kind: string; model?: string | null }[];
  model: string | null | Record<string, string | null>;
  takes: ColumnTypeKey[];
  max: number | null;
  max_per_project: number | null;
  prompt: boolean;
  running: number | null;
  running_here: number | null;
  sessions_here?: string[] | null;
  under: string | null; // the lead type it runs under (null = runs on its own)
  // the board's running lead a session of this type runs under (Store#running_lead): its launcher is the only one a
  // launch may use; null with `under` set = no lead runs, the engine refuses the launch ("launch the lead first")
  follows?: { type: string; session: string; launcher: string } | null;
  // false = the Launch bar never offers it: only its lead's kanban_spawn starts one (a worker for a card)
  launchable: boolean;
  launch_label: string | null; // the button's text; null = the label
};
export type RegisteredSession = {
  id: number;
  session: string;
  socket: string;
  project: string;
  type: string;
  launcher: string;
  agent: string;
  launched_by: string;
  launched: string;
  last_seen: string | null;
  ended: string | null;
  end_reason: string | null;
  lead_id: number | null; // the lead registration it runs under (null = a lead, or a type under none)
  live: boolean | null;
  cards: number;
};
export type Concurrency = {
  max_sessions: number | null;
  running: number;
  free: number | null;
  sessions: RegisteredSession[];
  types: Record<string, { running: number; max: number | null; max_per_project: number | null }>;
};
export type LaunchesData = { types: LaunchType[]; concurrency: Concurrency | null; sessions_error: string | null };
// Api#waiting `launch_failures`: the registrations whose start failed (claude never came up) in the last day, newest
// first — a launch from the bar or a spawn for a card; `reason` = the host's, verbatim
export type LaunchFailure = {
  id: number;
  session: string;
  project: string;
  type: string;
  launcher: string | null;
  launched_by: string;
  ended: string;
  reason: string;
};
// Api#waiting `lead_ends`: the boards whose lead ENDED on its own (gone from the host's session list — never the operator's
// stop) in the last day, with no lead since: nothing relaunches it, the operator presses Launch
export type LeadEnd = {
  id: number;
  session: string;
  project: string;
  type: string;
  launcher: string | null;
  ended: string;
  reason: string;
};
// Api#board `lead`: the board's lead now — session null = none runs (the board says "no lead: press Launch"); error = the
// sessions port could not say (unknown, never "no lead"); absent/null = the host has no lead type
export type BoardLead = {
  type: string;
  label: string;
  launch_label?: string | null; // the Launch bar button's text (null = the label)
  session: string | null;
  // old_name = the name a launch of the lead gets now, when the ended session's name is not one (an earlier
  // session_name): the banner marks the ended name old
  ended?: { session: string; reason: string | null; at: string; old_name?: string | null } | null;
  error?: string | null;
};
// Api#launch 201: the registration + what the host's start answered (`result`, the host's own shape)
export type LaunchResult = {
  session: string;
  type: string;
  launcher: string;
  agent: string;
  lead: string | null; // the lead session it runs under
  adopted: Card[];
  result: Record<string, unknown>;
  concurrency: Concurrency | null; // null: the live list could not be read after the start (sessions_error says why)
  sessions_error: string | null;
};

export type SessionDialogInfo = {
  id: number;
  session: string;
  keys: string[];
  escape: boolean;
  free_text: boolean;
  options: { key: string; label: string; free: boolean }[];
  posted: string;
};

export type MentionPart = { text: string; card?: number };

export type Card = {
  id: number;
  project: string;
  owner_session: string | null;
  owner_socket: string | null;
  approved: string | null;
  approved_by: string | null;
  pr_url?: string | null;
  ci_url?: string | null;
  ui_change?: boolean | null;
  handoff?: string | null;
  handoff_by?: string | null;
  qa_notes?: string | null;
  qa_html?: string | null;
  // kanban_ask: the agent's open question — the needs_operator FLAG (the card keeps its column); options = buttons that
  // post the choice as the answer
  needs_operator: boolean;
  // in an approval gate: why its Approve would not pass now ("PR #7: CI is still running") — waiting for CI, not for
  // the operator; null = approvable now (or no such gate)
  gate_hold?: string | null;
  // the hold above is a run a stored approval can wait out — the client never reads gate_hold's words
  gate_waits_ci?: boolean;
  // the operator's STORED approval, "approve once CI is green": who stored it, when, the PR head it is pinned to
  approve_when_green?: { by: string; at: string; head: string } | null;
  // the progress watch's last step: why the card waits for the operator ("no progress for 90 min (since 14:02)"); null =
  // it moves, or is not watched
  progress_stale?: string | null;
  // card 612 — a lead is never a card's assignee: an open card in a column a lead takes with no assignee waits for a
  // worker (since = when the watch first saw it; stale = why it now waits for the operator, after worker_watch); null =
  // it has one, or no worker is wanted where it sits
  waiting_for_worker?: { since: string | null; stale: string | null } | null;
  // approved on a PR that conflicts with its base (card 497): the agent rebases onto base (base_sha), re-runs CI and
  // merges once green; null = not marked
  needs_rebase?: { pr: number | null; state: string; base: string; base_sha: string; at: string } | null;
  // waits for the operator NOW (the server's one rule, the same the "N waiting for you" count uses): a question open on
  // it, or in a gate and approvable now — the card face is highlighted
  waiting: boolean | null; // required: a Card built without it fails tsc (null = not decorated: no highlight)
  // approved by the operator in a gate whose next step is its agent's: not waiting for you — where the
  // agent takes it next (final = into the done column: it merges); null/absent = not such a card
  carried_on?: CarriedOn | null;
  // the operator's ACKNOWLEDGE of this wait: the card keeps its column and no longer counts as waiting for
  // them until the wait changes (a move, a handoff, an approval); null/absent = not acknowledged
  acknowledged?: { at: string; by: string } | null;
  // its place among the cards approved into the same column: by priority, then the oldest approval — the
  // order their agents carry them on (merge); order only, nothing is refused for it. null/absent = not approved there
  approved_queue?: ApprovedQueue | null;
  question?: string | null;
  question_html?: string | null;
  question_options?: string[] | null;
  // each option split at the cards it mentions (the host's CardLinks.card_mention_parts; absent = plain text): a part
  // with `card` is drawn as a mention CardPeek opens
  question_option_parts?: MentionPart[][] | null;
  asked?: string | null;
  asked_by?: string | null;
  // kanban_block: the blocked_external flag — what the card waits for outside the board, and where it is seen
  blocked: { reason: string | null; url: string | null; by: string | null; at: string | null } | null;
  // the review loop: how often the card entered its current review column (null outside one / never)
  review_round: number | null;
  // an owner session blocked on a dialog on its screen (posted by the notifier): only `keys` are pressable
  dialog?: SessionDialogInfo | null;
  // dependencies: the parent this card waits for, how many live children it has, the parents not yet done
  parent: number | null;
  children: number;
  blocked_by: number[];
  // card 928: what it waits for (its parent, whatever the host's dependencies say, and the cards a blocked_external reason
  // names) and what waits for it; absent = the engine did not send the links
  waits_for?: CardRelation[];
  blocks?: CardRelation[];
  // The board's transitions out of the card's column: named edges the actor may take ([] = nobody moves it from here).
  // comment: true = a comment action: the comment box posts and moves along it in one go
  transitions: { name: string; to: string; to_label: string; by: WorkflowActor; comment?: boolean }[];
  metadata: Record<string, unknown> | null;
  column: ColumnKey;
  column_label?: string; // the column's label as the engine prints it (agents read it; the board uses config)
  position: number;
  title: string;
  labels: string[];
  assignee: string | null;
  priority: string | null;
  comments: number;
  due: string | null;
  due_done: boolean;
  cover: string | null;
  has_description: boolean;
  checklist_done: number;
  checklist_total: number;
  attachments: number; // board faces: the count (a single card carries the list: CardFull)
  media?: CardMedia | null; // the newest picture attachment, shown on the face (decorated cards only)
  created_by: string;
  created: string;
  updated: string;
  archived: string | null;
  // the operator's ON HOLD: out of the flow and out of every agent's sight, still in its column
  on_hold?: { at: string; by: string } | null;
  // sub-boards (host config sub_boards): the column a split card came from while it waits in the split column,
  // and its sub-board's rollup (null / absent = the card has none)
  split_from?: ColumnKey | null;
  sub_board?: SubBoardRollup | null;
  description?: string;
  description_html?: string;
  checklists?: Checklist[];
};
// One card a card waits for / that waits for it (Store#card_links): same board, `done` = in a done column, `via` = the
// parent link or a blocked_external reason naming it; an archived parent stays, archived: true
export type CardRelation = {
  id: number;
  title: string;
  column: ColumnKey;
  column_label: string;
  done: boolean;
  on_hold: boolean;
  via: "parent" | "blocked";
  archived?: boolean;
};
// The chain of a card (Store#chain, the operator's card body only): everything that waits for it / it waits for,
// directly or through others; holdable = it may be put on hold now
export type ChainEntry = Omit<CardRelation, "via"> & { holdable: boolean };
export type CardChain = { dependents: ChainEntry[]; blockers: ChainEntry[] };
export type CardMedia = { id: number; filename: string; content_type: string; url: string };
export type ChecklistItem = {
  id: number;
  body: string;
  body_html: string;
  done: boolean;
  position: number;
  done_by: string | null;
  done_at: string | null;
};
export type Checklist = { id: number; title: string; position: number; items: ChecklistItem[] };
export type BoardLabel = { id: number; name: string; color: string };
export type Activity = {
  id: number;
  at: string;
  kind: string;
  author: string;
  body: string;
  body_html?: string;
  edited?: string | null;
  metrics?: CommentMetrics | null; // a comment's: what the agent's run that wrote it cost (card 744); null = none read
};
// card 744: set by the host off the agent's own record; a value it could not read is null (shown —, never 0)
export type CommentMetrics = {
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  duration_ms: number | null;
  tool_calls: number | null;
  cost_usd: number | null;
};
// A link's tags are small tone-coloured chips after the label; `detail` rows show in a popover on hover / focus / a tap on
// the chips. Both optional: a link without them is the plain row.
export type LinkTone = "ok" | "warn" | "bad" | "done" | "muted" | "info";
export type LinkTag = { text: string; tone: LinkTone };
export type CardLink = {
  kind: "repo" | "branch" | "site" | "url" | "commit" | "file" | "pr" | "ci";
  label: string;
  url: string;
  tags?: LinkTag[];
  detail?: { label: string; value: string }[];
  group?: string; // a sub-section of its kind's section, e.g. a PR's role ("local", "public"): the rail lists each apart
  unassign?: boolean; // a PR assigned to the card: the operator may take it off (KanbanApi.prUnassign, with a reason)
  // a PR the host read: its state draws the row's icon, its title names it (null / absent = not read: the label alone)
  state?: "open" | "draft" | "merged" | "closed" | "checking" | "unknown";
  title?: string | null;
  // who hosts the PR: the row gets that provider's logo, a button that opens the PR there
  provider?: "github" | "gitea" | "gitlab";
  preview?: boolean; // a PR the host can show in the page (its prPreview renderer): a plain click on the row opens it
  by?: string | null; // who assigned the PR to the card (an agent or a person): the row shows their face
  struck?: boolean; // history: no longer the card's (a PR taken off it) — its label struck through, on one line
};
export type OwnerCandidate = { name: string; socket: string; state: string; engines: string[] };
export type SessionLinks = {
  claude_url: string | null;
  ssh_attach: string | null; // null: the host has no attach command set — no iTerm button
  terminal_url: string | null; // null: the host has no terminal URL set — no Terminal link
  model?: string | null;
};
// What an agent session does now (the host's sessionsLive port; SPEC § 1, § 9): its state, and — while it works and the host can
// read it — the phase (thinking · tool · writing · subagents · background), how long the turn runs, the tokens its status
// shows, the running tool, the card a comment-writing tool writes on, and the background work it waits on. A field the
// host cannot read is null, never guessed.
export type SessionLive = {
  state: string; // the host's session state, e.g. working · blocked · idle · unknown
  state_by?: string | null; // which reading said so
  // subagents = no turn of its own, its subagents run; background = its turn ended, work it started in the background
  // (a watch, a shell) still runs and wakes it
  phase: "thinking" | "tool" | "writing" | "subagents" | "background" | null;
  elapsed_s: number | null;
  tokens: string | null; // as the status line shows it, e.g. "↓ 1.6k"
  tool: string | null;
  card: number | null;
  subagents: number | null;
  background?: string | null; // the background work as the host read it, e.g. "1 monitor", "3 shells"; absent = not read
  agents?: SubagentLive[] | null; // its subagents running now, as the host read them (none = []); absent / null = not read
};
// One running subagent of a session (SessionLive.agents): the name the session gave it (or its type), what it was sent
// to do, how long it runs and its token count — a field the host cannot read is null
export type SubagentLive = {
  name: string; // e.g. "qa-1", "reviewer-1", "general-purpose"
  description: string | null;
  elapsed_s: number | null;
  tokens: string | null; // as its row shows it, e.g. "↓ 77.4k"
};
// An agent at work on a card right now (the host computes it): the card's owner, one whose tool call names the card,
// or one that just acted on it
export type PresentAgent = {
  session: string;
  agent: string;
  type: string | null;
  live: SessionLive;
  // it is stopped on a dialog / question on the card · its running tool names the card · it wrote on the card this turn
  // (Store#presence; the host lists them in that order)
  why: "blocked" | "tool" | "activity";
};
// present: the agents at work on the card now, as the host reads them (SPEC § 9) — required: the engine never derives it
export type SessionsLive = { sessions: Record<string, SessionLive>; present: PresentAgent[] };
// the board working glow's answer (api.boardLive): ONE read for the whole board, each card's owner session at least
export type BoardLive = { sessions: Record<string, SessionLive> };
export type BoardPresence = { cards: Record<string, PresentAgent[]> }; // card id → the agents at work on it now
export type Ping = {
  at: string;
  done_at: string | null;
  session: string;
  reason: string;
  status: "pending" | "sent" | "failed";
  error: string | null;
  attempts: number;
  queued_behind?: number; // pending: how many of its session's pings go first
};
export type Attachment = {
  id: number;
  card_id: number;
  comment_id: number | null;
  filename: string;
  content_type: string;
  size: number;
  sha256: string;
  image: boolean; // png/jpeg/gif/webp/svg: shown inline as a picture (an SVG only as an <img>)
  video: boolean; // mp4/webm: played inline in the browser's player; anything neither image nor video only downloads
  uploaded_by: string;
  created: string;
  url: string;
  download_url: string;
  markdown: string;
};
export type CardFull = Omit<Card, "attachments"> & { attachments: Attachment[] };
// Api#card_body + whatever the host's card_extras add (links, live sessions, session links, sessions_error)
export type CardData = {
  card: CardFull;
  chain?: CardChain;
  activity: Activity[];
  agents?: Record<string, string>; // agent name → agent type key (the session registry; a name absent = type unknown)
  pings?: Ping[];
  links?: CardLink[];
  live_sessions?: string[] | null;
  project_sessions?: OwnerCandidate[];
  session_links?: Record<string, SessionLinks>;
  sessions_error?: string | null;
  delivered?: string;
};
export type BoardColumn = {
  column: ColumnKey;
  label: string;
  type: ColumnTypeKey;
  operator_only: boolean;
  hide_after_hours: number;
  cards: Card[];
};
export type BacklogTask = {
  id: string;
  title: string;
  status: string;
  column: ColumnKey | null;
  labels?: string[];
  assignee?: string[] | string;
  priority?: string;
  file: string;
  draft?: boolean;
};
// Api#board + the host's board_extras (assignees, launcher_error, live sessions)
export type BoardData = {
  project: string;
  agents?: Record<string, string>; // agent name → agent type key (the session registry; a name absent = type unknown)
  labels: BoardLabel[];
  label_colors: string[];
  columns: BoardColumn[];
  config: HostConfig;
  board: BoardShapeData;
  archived?: Card[];
  // which view the columns hold: the board's normal cards, or its cards ON HOLD; on_hold_count = how many
  // cards the On hold view holds (absent on a host without hold)
  view?: "board" | "on_hold";
  on_hold_count?: number;
  epic?: SubBoardEpic; // only on a sub-board (the slug names its parent card)
  parents?: SubBoardParent[];
  backlog_md: { read_only: string; errors: string[]; tasks: BacklogTask[] } | null;
  columns_order: ColumnKey[];
  waiting_columns: ColumnKey[];
  listened_columns: ColumnKey[];
  // cards waiting for the operator: the waiting columns' cards that are approvable now (or ask a question) + the
  // needs_operator cards elsewhere (server-computed) — never an approved card its agent carries on (approved); held = the gate cards waiting for CI instead; external = the cards
  // only blocked_external (waiting for the world), never counted as waiting for you and shown as no pill;
  // flagged = needs_operator elsewhere
  waiting: number;
  held: number;
  external: number;
  // gate cards the operator approved that their agent carries on: shown apart, never counted as waiting
  approved: number;
  // gate cards the operator acknowledged (card 907): kept in their column, never counted as waiting for them (absent on
  // a host without acknowledge)
  acknowledged?: number;
  // cards waiting for a worker (card 612) and for nobody else: the lead's to hand out, never counted as waiting for you
  workerless?: number;
  flagged: number;
  // the progress watch (config progress_watch): its period and what counts as progress on this host (evidence: "card
  // activity" + the host port's kinds; port false = card activity only); null = off
  progress_watch?: { stale_minutes: number; evidence: string[]; port: boolean } | null;
  priorities: string[];
  lead?: BoardLead | null;
  assignees?: string[];
  launcher_error?: string | null;
  live_sessions?: string[] | null;
  project_sessions?: OwnerCandidate[];
  session_links?: Record<string, SessionLinks>;
  sessions_error?: string | null;
};
// Card.sub_board: the sub-board of a split card — its slug, the git branch its sub-PRs target, and its live cards' counts
// (done / cancelled = the finished ones; columns = the columns that hold cards, in board order)
export type SubBoardRollup = {
  slug: string;
  branch: string;
  total: number;
  done: number;
  cancelled: number;
  held: number; // sub-cards on hold: in `total` (the epic waits for them), never in `done`
  columns: { key: ColumnKey; label: string; count: number }[];
};
// BoardData.epic / parents: on a sub-board's own board — the card it was split from, and its ancestors (root first)
export type SubBoardEpic = { id: number; slug: string; title: string; column: ColumnKey; branch: string };
export type SubBoardParent = { slug: string; epic_id: number | null; title: string | null };
// Api#split 200
export type SplitResult = { project: string; state: "created" | "reopened" | "split"; branch: string; card: Card };
export type MoveResult = { card: Card; counts: Record<ColumnKey, number>; delivered: string | null };

// AgentsKanban::Workflow (SPEC.md § 2): a board's named transitions, as declared. `from` = a column key, a list of keys
// or "*" (every column); `to` = a column key or "*" (a fan-out: named together with the column it goes to).
export type WorkflowActor = "operator" | "agent" | "any";
// `comment: true` = a comment action: the comment box offers "Comment & <name>" (absent = false).
export type WorkflowTransition = {
  name: string;
  from: string | string[];
  to: string;
  by: WorkflowActor;
  comment?: boolean;
};

// Api#session_boards 200: the boards of ONE agent session each (HostConfig#session_boards), read-only for the operator
export type SessionBoardColumn = { key: ColumnKey; label: string; type: ColumnTypeKey };
export type SessionBoard = {
  slug: string;
  session: string;
  archived: string | null; // iso; set once idle_hours passed with no activity (cards archived, nothing deleted)
  last_activity: string;
  expires: string | null; // iso: when it is archived unless something happens on it first
  columns: SessionBoardColumn[];
  cards: Card[];
};
export type SessionBoardsData = { idle_hours: number; slug_prefix: string; session_boards: SessionBoard[] };

// Card.carried_on: where its agent takes an approved gate card next (final = into the done column: it merges)
export type CarriedOn = { next_column: ColumnKey; next_label: string; final: boolean };

// Card.approved_queue: position 1 = next; ahead = the cards before it, in order
export type ApprovedQueue = {
  column: ColumnKey;
  position: number;
  of: number;
  ahead: { id: number; priority: string | null }[];
};
