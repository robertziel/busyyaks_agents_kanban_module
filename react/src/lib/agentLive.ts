// The card dialog's live agent line (SPEC § 9): what a session does now, worded from the host's SessionLive. Pure, so
// the wording is tested without a DOM. A field the host could not read is left out, never guessed.
import type { Card, ColumnTypeKey, SessionLive, SubagentLive } from "../types";
import { t } from "../i18n/board";
import { moodOf, type Mood } from "./face";

export type LiveLine = { text: string; tone: "working" | "blocked" | "idle" | "unknown"; running: boolean };

export function elapsed(s: number | null): string | null {
  if (s === null) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return t("time.hoursMinutes", { h, m });
  if (m) return t("time.minutesSeconds", { m, s: sec });
  return t("time.seconds", { n: sec });
}

// the largest unit only: what a small label has room for ("44m", "2h", "42s")
export function elapsedShort(s: number | null): string | null {
  if (s === null) return null;
  if (s >= 3600) return t("time.hours", { n: Math.floor(s / 3600) });
  if (s >= 60) return t("time.minutes", { n: Math.floor(s / 60) });
  return t("time.seconds", { n: s });
}

// A session's name as a small label shows it: the part that tells it from its neighbours. Sessions of one board start
// with the project's name (the slug, or its last part, with every other character as "_"), so that prefix is dropped;
// what is still longer than `max` is cut in the MIDDLE — the end (the number, the role) is what differs. The full name
// stays in the tooltip and the details.
export function shortSession(session: string, project: string, max = 14): string {
  const norm = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  let name = session;
  for (const prefix of [norm(project), norm(project.split("/").pop()!)]) {
    if (
      prefix &&
      session.length > prefix.length + 1 &&
      session.startsWith(prefix) &&
      /[_-]/.test(session[prefix.length]!)
    ) {
      name = session.slice(prefix.length + 1);
      break;
    }
  }
  if (name.length <= max) return name;
  const tail = Math.ceil((max - 1) * 0.65);
  return `${name.slice(0, max - 1 - tail)}…${name.slice(-tail)}`;
}

const COMMENT_TOOL = /(?:^|·\s*)kanban_(?:comment|comment_edit|ask|attach|handoff)$/;

// The line in parts (the agent-at-work strip shows each on its own): what it does, in words, and the counters the
// host read. cardId: the open card — a comment tool writing on it reads "writing a comment on this card".
// `brief` = the same in a word or two, what a small label has room for: the tool's OWN name (the last part of
// "server · tool"), never the counters.
export type LiveParts = LiveLine & { what: string; brief: string; meta: string[] };

// a session state the host names, in words: the known ones translated, any other shown as the host wrote it
export function stateWord(state: string): string {
  switch (state) {
    case "working":
      return t("live.state.working");
    case "blocked":
      return t("live.state.blocked");
    case "idle":
      return t("live.state.idle");
    case "finished":
      return t("live.state.finished");
    case "unknown":
      return t("live.state.unknown");
    default:
      return state;
  }
}

export function liveParts(l: SessionLive, cardId: number): LiveParts {
  if (l.state === "blocked") {
    const what = t("live.blocked");
    return { what, brief: t("live.needsYou"), meta: [], text: what, tone: "blocked", running: true };
  }
  if (l.state !== "working") {
    const tone = l.state === "idle" || l.state === "finished" ? "idle" : "unknown";
    const what = l.state === "unknown" ? t("live.stateUnknown") : stateWord(l.state);
    return { what, brief: stateWord(l.state), meta: [], text: what, tone, running: false };
  }
  let what: string;
  let brief: string = l.phase ? t(`live.phase.${l.phase}`) : t("live.state.working");
  if (l.phase === "thinking") what = t("live.thinking");
  else if (l.phase === "writing") what = t("live.writing");
  else if (l.phase === "subagents") what = t("live.subagents");
  else if (l.phase === "background") {
    // its turn ended; what it started in the background runs and wakes it — waiting on its own work, not idle
    what = l.background ? t("live.backgroundOn", { what: l.background }) : t("live.background");
    // the card face's tag has room for ~12em: the hourglass says waiting, the count what on (the tooltip says it whole)
    brief = l.background ? `⏳ ${l.background}` : t("live.backgroundBrief");
  } else if (l.phase === "tool") {
    brief = l.tool ? l.tool.split("·").pop()!.trim() : t("live.phase.tool");
    if (l.tool && COMMENT_TOOL.test(l.tool))
      what =
        l.card === cardId
          ? t("live.commentHere")
          : l.card === null
            ? t("live.comment")
            : t("live.commentOn", { card: l.card });
    else what = l.tool ? t("live.runningTool", { tool: l.tool }) : t("live.runningATool");
  } else what = t("live.state.working");
  const meta = [elapsed(l.elapsed_s), l.tokens ? t("live.tokens", { tokens: l.tokens }) : null];
  if (l.subagents) meta.push(t("live.subagentCount", { n: l.subagents }));
  const shown = meta.filter((b): b is string => !!b);
  return { what, brief, meta: shown, text: [what, ...shown].join(" · "), tone: "working", running: true };
}

// One subagent's tag under its owner's, worded like the owner's: what it was sent to do (its
// description; none read → its name) and how long it has run, in the largest unit; the title says it whole — name ·
// description · elapsed · tokens, a field the host did not read left out
export function subagentTag(a: SubagentLive): { what: string; time: string | null; title: string } {
  const title = [a.name, a.description, elapsed(a.elapsed_s), a.tokens ? t("live.tokens", { tokens: a.tokens }) : null]
    .filter((b): b is string => !!b)
    .join(" · ");
  return { what: a.description ?? a.name, time: elapsedShort(a.elapsed_s), title };
}

// The subagents a card's OWNER session runs now (SessionLive.agents), for the card face's subagent tags: the
// same cards ownerStatus tags (an owner and an assignee, not waiting for a worker, not done / cancelled), while that
// session works; none read, none running, or a failed / unread poll → []
export function ownerSubagents(
  card: Pick<Card, "owner_session" | "assignee" | "waiting_for_worker">,
  column: ColumnTypeKey,
  sessions: Record<string, SessionLive> | null,
): SubagentLive[] {
  const s = card.owner_session;
  if (!sessions || !s || !card.assignee || card.waiting_for_worker || column === "done" || column === "cancelled")
    return [];
  const l = sessions[s];
  return l?.state === "working" ? (l.agents ?? []) : [];
}

export function liveLine(l: SessionLive, cardId: number): LiveLine {
  const { text, tone, running } = liveParts(l, cardId);
  return { text, tone, running };
}

// The session a comment's author runs in (as Bits' sessionFor: its own name, or the card's assignee → its owner session)
export function liveSessionOf(
  who: string,
  card: Pick<Card, "owner_session" | "assignee">,
  sessions: Record<string, SessionLive> | undefined,
): string | null {
  if (!sessions) return null;
  if (sessions[who]) return who;
  if (card.owner_session && who === card.assignee && sessions[card.owner_session]) return card.owner_session;
  return null;
}

// comment ids (newest first) → the newest comment of each session whose turn runs now: the one that gets the live dot
export function liveDots(
  comments: { id: number; author: string }[],
  card: Pick<Card, "owner_session" | "assignee">,
  sessions: Record<string, SessionLive> | undefined,
  cardId: number,
): Map<number, LiveLine & { session: string }> {
  const out = new Map<number, LiveLine & { session: string }>();
  const seen = new Set<string>();
  for (const c of comments) {
    const s = liveSessionOf(c.author, card, sessions);
    if (!s || seen.has(s) || !sessions) continue;
    seen.add(s);
    const line = liveLine(sessions[s]!, cardId);
    if (line.running) out.set(c.id, { ...line, session: s });
  }
  return out;
}

// comment ids (newest first) → the mood of the face on the newest comment of each session the host reads live: that
// one face moves, the same agent's older comments stay still
export function liveMoods(
  comments: { id: number; author: string }[],
  card: Pick<Card, "owner_session" | "assignee">,
  sessions: Record<string, SessionLive> | undefined,
): Map<number, Mood> {
  const out = new Map<number, Mood>();
  const seen = new Set<string>();
  for (const c of comments) {
    const s = liveSessionOf(c.author, card, sessions);
    if (!s || seen.has(s) || !sessions) continue;
    seen.add(s);
    const mood = moodOf(sessions[s]!);
    if (mood) out.set(c.id, mood);
  }
  return out;
}

// what a screen reader announces for a live line: its tone in words, never the counter (it changes every poll)
export function liveAnnounce(l: LiveLine): string {
  return t(`live.announce.${l.tone}`);
}

// The board's working glow (SPEC § 9): the phase a card's OWNER session is in, read off the host's boardLive answer —
// only a working session with evidence of what it does (thinking · tool · writing · subagents · background) glows; idle, blocked,
// unknown, a working session with no phase (no evidence), no owner, a card in a done / cancelled column (finished work:
// its session works on something else), or a failed / unread poll (`sessions` null) → null.
export type WorkingPhase = Exclude<SessionLive["phase"], null>;
const WORKING: readonly WorkingPhase[] = ["thinking", "tool", "writing", "subagents", "background"];
export function workingPhase(
  card: Pick<Card, "owner_session">,
  column: ColumnTypeKey,
  sessions: Record<string, SessionLive> | null,
): WorkingPhase | null {
  if (!sessions || !card.owner_session || column === "done" || column === "cancelled") return null;
  const l = sessions[card.owner_session];
  if (!l || l.state !== "working" || l.phase === null) return null;
  return WORKING.includes(l.phase) ? l.phase : null;
}

// the face's words for it (title / aria): what the owner session does, never the counters
export function workingWords(phase: WorkingPhase): string {
  return t(`live.working.${phase}`);
}

// The card face's status tag beside the assignee's face: what its OWNER session does now, in a word or two, read off
// the host's boardLive answer — and, while that session has no turn of its own (idle / finished), what the card itself
// says it waits for (the server's flags: gate_hold = its CI, blocked = the world, needs_operator / waiting = you). A
// state the host could not read stays "unknown"; a session missing from the answer is "not running". No tag (null): no
// owner session or no assignee, a card waiting for a worker (its own badge says so), a done / cancelled column, or a
// failed / unread poll (`sessions` null: the header says why).
export type OwnerStatus = { text: string; tone: "working" | "blocked" | "wait" | "idle" | "unknown"; title: string };
export function ownerStatus(
  card: Pick<
    Card,
    "owner_session" | "assignee" | "gate_hold" | "blocked" | "needs_operator" | "waiting" | "waiting_for_worker"
  >,
  column: ColumnTypeKey,
  sessions: Record<string, SessionLive> | null,
): OwnerStatus | null {
  const s = card.owner_session;
  if (!sessions || !s || !card.assignee || card.waiting_for_worker || column === "done" || column === "cancelled")
    return null;
  const l = sessions[s];
  if (!l) return { text: t("owner.notRunning"), tone: "unknown", title: t("owner.notRunningTitle", { session: s }) };
  if (l.state === "blocked")
    return { text: t("live.needsYou"), tone: "blocked", title: t("owner.blockedTitle", { session: s }) };
  if (l.state === "working") {
    const p = liveParts(l, -1);
    const time = elapsedShort(l.elapsed_s);
    return {
      text: time ? t("owner.workingFor", { what: p.brief, time }) : p.brief,
      tone: "working",
      title: t("owner.workingTitle", { session: s, what: p.text }),
    };
  }
  const state = stateWord(l.state);
  if (l.state === "idle" || l.state === "finished") {
    const why = (text: string, detail: string): OwnerStatus => ({
      text,
      tone: "wait",
      title: t("owner.waitTitle", { session: s, state, detail }),
    });
    // a question open on the card needs the operator as much as a dialog on screen: red, like the card's needs-you
    if (card.needs_operator) return { ...why(t("owner.answer"), t("owner.answerDetail")), tone: "blocked" };
    if (card.gate_hold) return why(t("owner.ci"), card.gate_hold);
    if (card.blocked) return why(t("owner.blocked"), card.blocked.reason ?? t("owner.blockedDetail"));
    if (card.waiting) return why(t("owner.review"), t("owner.reviewDetail"));
    return {
      text: state,
      tone: "idle",
      title: l.state_by
        ? t("owner.isStateBy", { session: s, state, by: l.state_by })
        : t("owner.isState", { session: s, state }),
    };
  }
  return {
    text: state,
    tone: "unknown",
    title: l.state_by
      ? t("owner.stateBy", { session: s, state, by: l.state_by })
      : t("owner.state", { session: s, state }),
  };
}
