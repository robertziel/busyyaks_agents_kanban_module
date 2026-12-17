// The transport PORT: the Board and the CardDialog call these and nothing else — no fetch, no URL, no CSRF, no
// router inside the library. A host implements it over its own JSON routes (busyyaks: /api/cards/:id/move with the
// session cookie + X-CSRF-Token; content_app: its Rails routes with the devise-jwt bearer). Every method resolves with the
// engine's JSON or rejects with an Error whose `status` (when known) and `message` are the server's {error} — the
// components show them verbatim, never a substitute.
import type {
  Attachment,
  BoardData,
  BoardShape,
  BoardShapeData,
  CardData,
  LaunchesData,
  SplitResult,
  LaunchResult,
  MoveResult,
  SessionsLive,
  BoardLive,
  BoardPresence,
} from "./types";

export type CardPatch = {
  title?: string;
  description?: string;
  labels?: string[];
  assignee?: string | null;
  priority?: string | null;
  due?: string | null;
  due_done?: boolean;
  cover?: string | null;
  parent?: number | null;
  metadata?: Record<string, unknown> | null;
};

export interface KanbanApi {
  // onHold: the board's ON HOLD view (its cards on hold, in the same columns) instead of its normal cards
  board(slug: string, opts: { archived: boolean; onHold?: boolean }): Promise<BoardData>;
  boardRev(slug: string, opts: { archived: boolean; onHold?: boolean }): Promise<string>;
  card(id: number): Promise<CardData>;
  cardRev(id: number): Promise<string>;
  // optional: what the card's agent sessions do now (the card dialog's live line; absent = the host offers none)
  sessionsLive?: (id: number) => Promise<SessionsLive>;
  // optional: what the board's agent sessions do now — ONE answer for the whole board (the owner session of each card
  // on it), polled every 3 s; a card whose owner session works glows blue (absent = no glow)
  boardLive?: (slug: string) => Promise<BoardLive>;
  // optional: the agents at work on each of the board's cards right now (the card faces; absent = none shown)
  boardPresence?: (slug: string) => Promise<BoardPresence>;
  createCard(slug: string, body: { title: string; column: string; description?: string }): Promise<CardData>;
  // when_green: with the step's own transition, CI still running stores the approval instead of refusing it
  move(
    id: number,
    body: { column?: string; transition?: string; position?: number; when_green?: boolean },
  ): Promise<MoveResult>;
  update(id: number, patch: CardPatch): Promise<CardData>;
  assign(id: number, assignee: string): Promise<CardData>; // "" unassigns
  archive(id: number, archived: boolean): Promise<CardData>;
  // optional: the operator puts a card ON HOLD / releases it (absent = the host offers no hold: no toggle,
  // no button)
  // also: the cards of its chain the operator confirmed, held / released with it in one request (card 928)
  hold?: (id: number, onHold: boolean, also?: number[]) => Promise<CardData>;
  // optional: the operator splits a card into a sub-board of its own (branch = what its sub-PRs target); absent =
  // the host offers no sub-boards: no button
  split?: (id: number, branch: string) => Promise<SplitResult>;
  // optional: the operator ACKNOWLEDGES a card's wait in a gate / undoes it (card 907): the card keeps its column and
  // stops counting as waiting for them until the wait changes (absent = the host offers none: no button)
  acknowledge?: (id: number, acknowledged: boolean) => Promise<CardData>;
  setOwner(id: number, session: string): Promise<CardData>; // "" clears
  // force: the operator's Force — approve without the green-CI gate (the gate column's requires_green_ci); only with approved true
  // whenGreen: CI still running stores the approval, which goes through once CI is green (never with force);
  // approve(id, false) also cancels a stored approval
  approve(id: number, approved: boolean, force?: boolean, whenGreen?: boolean): Promise<CardData>;
  // optional: the operator takes one assigned PR off the card, with the reason (logged on the card); absent = no action
  prUnassign?: (id: number, prUrl: string, reason: string) => Promise<CardData>;
  dialogAnswer(id: number, key: string): Promise<CardData>;
  // + delivered. move: a comment action out of the card's column — the comment posted and the card moved
  // along that transition in one go ({transition, column} sent with the body), or nothing (422 with the reason)
  comment(
    id: number,
    body: string,
    move?: { transition: string; column: string; when_green?: boolean },
  ): Promise<CardData>;
  commentUpdate(commentId: number, body: string): Promise<CardData>;
  commentDelete(commentId: number): Promise<CardData>;
  checklistCreate(cardId: number, title: string): Promise<CardData>;
  checklistUpdate(id: number, title: string): Promise<CardData>;
  checklistDelete(id: number): Promise<CardData>;
  itemCreate(checklistId: number, body: string): Promise<CardData>;
  itemUpdate(id: number, patch: { body?: string; done?: boolean }): Promise<CardData>;
  itemDelete(id: number): Promise<CardData>;
  itemConvert(id: number): Promise<CardData>;
  labelCreate(slug: string, name: string, color: string): Promise<unknown>;
  labelUpdate(id: number, patch: { name?: string; color?: string }): Promise<unknown>;
  labelDelete(id: number): Promise<unknown>;
  attach(cardId: number, file: File, onProgress?: (fraction: number) => void): Promise<Attachment>;
  attachmentDelete(id: number): Promise<CardData>;
  markdownPreview(body: string, inline: boolean): Promise<string>; // → html
  // a project's board shape (its columns with types + its workflow, kept by the engine per project): read, save (validated
  // server-side as a whole; a column with cards cannot be dropped), reset to the template
  boardShape(slug: string): Promise<BoardShapeData>;
  boardShapeSave(slug: string, shape: BoardShape): Promise<BoardShapeData>;
  boardShapeReset(slug: string): Promise<BoardShapeData>;
}

// The LAUNCH port (the LaunchBar): the types and the cap for a board, and starting a session of a type. A host
// implements it over its own routes (busyyaks: GET /api/projects/:slug/launches, POST /api/launch).
export interface LaunchApi {
  launches(slug: string): Promise<LaunchesData>;
  launch(slug: string, body: { type: string; launcher: string }): Promise<LaunchResult>;
}

// An error the host's api may throw: the server's status + {error}. Any Error works; this one carries the status.
export class KanbanApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// "422 · title is required" / "network error" — what every error line in the board shows.
export const errMsg = (e: unknown): string => {
  if (e instanceof Error) {
    const s = (e as { status?: unknown }).status;
    return typeof s === "number" && s > 0 ? `${s} · ${e.message}` : e.message;
  }
  return String(e);
};
