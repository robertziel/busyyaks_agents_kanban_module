// Pure helpers for the workflow editor: a transition's `from` as the editor's checkboxes (column keys in board order)
// and back to the declared form the engine stores — "*" when every column is ticked, one key, else the list.
import { t as tr } from "../i18n/board";
import type { ApprovalStep, WorkflowTransition } from "../types";

export const ANY = "*";

export function fromKeys(from: string | string[], keys: string[]): string[] {
  if (from === ANY) return [...keys];
  const list = Array.isArray(from) ? from : [from];
  return list.filter((k) => keys.includes(k));
}

export function declareFrom(ticked: string[], keys: string[]): string | string[] {
  const ordered = keys.filter((k) => ticked.includes(k));
  if (ordered.length === keys.length) return ANY;
  return ordered.length === 1 ? ordered[0]! : ordered;
}

// A new row: from the first column to the second, anyone may take it — the name is the operator's to write.
export const blankTransition = (keys: string[]): WorkflowTransition => ({
  name: "",
  from: keys[0] ?? "",
  to: keys[1] ?? keys[0] ?? "",
  by: "any",
});

// The card dialog's Transition list: the transitions out of the card's column the OPERATOR may take (by operator / any),
// one entry per target column (the first declared name wins), each carrying the move to send — the transition's name and
// its column (the column names the target of a "*" fan-out, and makes the server take exactly this edge).
// `step` = the approval step out of the card's column, `gated` = the host asks green CI of an explicit approval: the
// step's own transition is then refused while CI is not green, so the operator's other edge into the same column (the
// catch-all "Move" — an approval that asks no CI, like a drag) is listed beside it, never hidden behind it.
export type OperatorMove = { value: string; label: string; move: { transition: string; column: string } };
type Out = { name: string; to: string; to_label: string; by: string };
export function operatorMoves(ts: Out[], step: ApprovalStep | null = null, gated = false): OperatorMove[] {
  const seen = new Set<string>();
  const moves: OperatorMove[] = [];
  for (const t of ts) {
    if (t.by === "agent") continue;
    const alongStep = !!step && gated && t.to === step.to;
    const free = alongStep && t.name.toLowerCase() !== step.name.toLowerCase();
    const value = free ? `${t.to}:free` : t.to;
    if (seen.has(value)) continue;
    seen.add(value);
    const label = tr(free ? "workflow.moveFree" : "workflow.move", { name: t.name, column: t.to_label });
    moves.push({ value, label, move: { transition: t.name, column: t.to } });
  }
  return moves;
}

// The comment box's actions: the transitions out of the card's column the board marks `comment: true` that
// the OPERATOR may take — "Comment & <name> → <column>", one per name + target, in the declared order. The workflow
// decides which a column offers; plain "Comment" (no move) is always the box's own.
export type CommentAction = { key: string; label: string; title: string; move: { transition: string; column: string } };
type CommentOut = Out & { comment?: boolean };
export function commentActions(ts: CommentOut[]): CommentAction[] {
  const seen = new Set<string>();
  const out: CommentAction[] = [];
  for (const t of ts) {
    if (!t.comment || t.by === "agent") continue;
    const key = `${t.name.toLowerCase()}:${t.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: tr("workflow.commentAction", { name: t.name, column: t.to_label }),
      title: tr("workflow.commentActionTitle", { name: t.name, column: t.to_label }),
      move: { transition: t.name, column: t.to },
    });
  }
  return out;
}

// ── approval steps (Board#approvals) ─────────────────────────────────────────────────────────

// The approval step a card is AT (the card dialog's approve box): waiting in the step's `from` (a gate); approved in
// its `to`; or sitting UNAPPROVED in a `to` that is itself a gate — the operator dragged it there from elsewhere, its
// agent never leaves a gate unapproved, so the operator approves it where it sits (`inPlace`, Store#approve).
export type StepAt = { step: ApprovalStep; inPlace: boolean };
export function stepAt(approvals: ApprovalStep[], gates: string[], column: string, approved: boolean): StepAt | null {
  const from = approvals.find((a) => a.from === column);
  if (from) return { step: from, inPlace: false };
  const into = approvals.find((a) => a.to === column);
  if (into && (approved || gates.includes(column))) return { step: into, inPlace: !approved };
  return null;
}

// The approve button's text: the step's own name (the gate's named exit — "Approve", "Open public PR", …), so the
// operator reads what the click starts; a final step merges; in place the card stays where it is.
// once: CI is still running (the card's gate_waits_ci) — the click stores the approval for when CI is green
export function approveLabel(step: ApprovalStep, label: (k: string) => string, inPlace = false, once = false): string {
  const { name } = step;
  if (once) return tr("approve.once", { name });
  if (step.final) return tr("approve.final", { name });
  return tr(inPlace ? "approve.inPlace" : "approve.to", { name, column: label(step.to) });
}

// The approve button's tooltip: where the card goes and what its agent is pinged to do — every column named off the board.
export function approveTitle(step: ApprovalStep, label: (k: string) => string, inPlace = false, once = false): string {
  const title = approveTitleBase(step, label, inPlace);
  return once ? tr("approve.onceTitle", { title }) : title;
}

function approveTitleBase(step: ApprovalStep, label: (k: string) => string, inPlace: boolean): string {
  const { name } = step;
  const where = inPlace
    ? tr("approve.where.stays", { column: label(step.to) })
    : step.final
      ? tr("approve.where.movesTo", { column: label(step.to) })
      : tr("approve.where.moves", { from: label(step.from), to: label(step.to) });
  if (step.final) return tr("approve.titleFinal", { name, where, then: label(step.then) });
  return step.then
    ? tr("approve.titleThen", { name, where, then: label(step.then) })
    : tr("approve.title", { name, where });
}

// The Force button's tooltip: the same step, CI not asked — the agent is told to read the checks first.
export function forceTitle(step: ApprovalStep, label: (k: string) => string): string {
  return tr("approve.forceTitle", { name: step.name, column: label(step.to) });
}

// at a gate that asks CI, every explicit approval — the Approve button, the step's own transition, a comment
// action of that name — asks to be STORED when CI is still running (the view can be a minute old: the server decides);
// any other move along the step is a drag and is never stored. true | undefined: the body field is sent only when true.
export function whenGreen(step: ApprovalStep | null, asksCi: boolean, transition?: string): true | undefined {
  if (!step || !asksCi) return undefined;
  if (transition === undefined) return true;
  return transition.toLowerCase() === step.name.toLowerCase() ? true : undefined;
}

// After the approval: what its agent does next.
export function approvedNext(step: ApprovalStep, label: (k: string) => string): string {
  if (step.final) return tr("approve.nextFinal", { then: label(step.then) });
  return step.then ? tr("approve.nextThen", { then: label(step.then) }) : tr("approve.next");
}
