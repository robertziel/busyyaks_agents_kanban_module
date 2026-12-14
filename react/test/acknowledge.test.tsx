// ACKNOWLEDGE (card 907): with the host's optional api.acknowledge, the card dialog offers "Acknowledge" on a card waiting
// in a gate and "Undo acknowledge" on an acknowledged one; the card face wears a muted "acknowledged" badge (title: by
// whom, when) instead of the needs-you one. A host without the port shows neither.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Board, type BoardView, type KanbanApi } from "../src";
import type { Card, CardData } from "../src/types";
import { boardData, fixture } from "./fixtures";

const coding = fixture("coding");

const card = (o: Partial<Card>): Card => ({
  id: 1,
  project: "g/r",
  owner_session: null,
  owner_socket: null,
  approved: null,
  approved_by: null,
  column: "human_check",
  position: 0,
  title: "Card",
  labels: [],
  assignee: null,
  priority: null,
  comments: 0,
  due: null,
  due_done: false,
  cover: null,
  has_description: false,
  checklist_done: 0,
  checklist_total: 0,
  attachments: 0,
  parent: null,
  children: 0,
  blocked_by: [],
  needs_operator: false,
  waiting: false,
  blocked: null,
  review_round: null,
  metadata: null,
  created_by: "op",
  created: "2026-11-01T10:00:00Z",
  updated: new Date().toISOString(),
  archived: null,
  on_hold: null,
  acknowledged: null,
  transitions: [],
  ...o,
});

const waits = card({ id: 1, title: "Waits in a gate", waiting: true });
const acked = card({
  id: 2,
  title: "Acknowledged one",
  waiting: false,
  acknowledged: { at: "2026-12-13T10:00:00Z", by: "op" },
});
const asks = card({ id: 3, title: "Asks", waiting: true, needs_operator: true });
const working = card({ id: 4, title: "Working", column: "doing" });
const all = [waits, acked, asks, working];

function api(withPort: boolean): KanbanApi & { calls: string[] } {
  const calls: string[] = [];
  const cardData = (id: number): CardData => ({
    card: { ...all.find((c) => c.id === id)!, attachments: [], description: "", description_html: "", checklists: [] },
    activity: [],
    pings: [],
    links: [],
  });
  const no = () => Promise.reject(new Error("not in this test"));
  const a: KanbanApi & { calls: string[] } = {
    calls,
    board: () => Promise.resolve(boardData(coding, all)),
    boardRev: () => Promise.resolve("r1"),
    card: (id) => Promise.resolve(cardData(id)),
    cardRev: () => Promise.resolve("c1"),
    createCard: no,
    move: no,
    update: no,
    assign: no,
    archive: no,
    setOwner: no,
    approve: no,
    dialogAnswer: no,
    comment: no,
    commentUpdate: no,
    commentDelete: no,
    checklistCreate: no,
    checklistUpdate: no,
    checklistDelete: no,
    itemCreate: no,
    itemUpdate: no,
    itemDelete: no,
    itemConvert: no,
    labelCreate: no,
    labelUpdate: no,
    labelDelete: no,
    attach: no,
    attachmentDelete: no,
    markdownPreview: () => Promise.resolve(""),
    boardShape: no,
    boardShapeSave: no,
    boardShapeReset: no,
  };
  if (withPort)
    a.acknowledge = (id, on) => {
      calls.push(`acknowledge ${id} ${String(on)}`);
      return Promise.resolve(cardData(id));
    };
  return a;
}

function Host({ api, initial }: { api: KanbanApi; initial?: BoardView }) {
  const [view, setView] = useState<BoardView>(initial ?? { card: null, panel: null, archived: false });
  return <Board api={api} me="me" slug="g/r" view={view} onView={(c) => setView((v) => ({ ...v, ...c }))} />;
}

const open = (id: number): BoardView => ({ card: id, panel: null, archived: false });

describe("Acknowledge", () => {
  it("the dialog offers Acknowledge on a card waiting in a gate and sends it through api.acknowledge", async () => {
    const a = api(true);
    render(<Host api={a} initial={open(1)} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Acknowledge$/ }));
    await waitFor(() => expect(a.calls).toContain("acknowledge 1 true"));
  });

  it("the button sits directly beside Put on hold, with a title saying what it does", async () => {
    const a = api(true);
    a.hold = () => Promise.reject(new Error("not in this test"));
    render(<Host api={a} initial={open(1)} />);
    const ack = await screen.findByRole("button", { name: /^Acknowledge$/ });
    const hold = screen.getByRole("button", { name: /Put on hold/ });
    expect(ack.previousElementSibling).toBe(hold);
    expect(ack.getAttribute("title")).toMatch(/Stops counting this wait as waiting for you/);
  });

  it("an acknowledged card offers Undo acknowledge", async () => {
    const a = api(true);
    render(<Host api={a} initial={open(2)} />);
    fireEvent.click(await screen.findByRole("button", { name: /Undo acknowledge/ }));
    await waitFor(() => expect(a.calls).toContain("acknowledge 2 false"));
  });

  it("no button on a card that asks a question or sits outside a waiting column", async () => {
    const a = api(true);
    const { unmount } = render(<Host api={a} initial={open(3)} />);
    await screen.findAllByText("Asks");
    expect(screen.queryByRole("button", { name: /Acknowledge/ })).toBeNull();
    unmount();
    render(<Host api={a} initial={open(4)} />);
    await screen.findAllByText("Working");
    expect(screen.queryByRole("button", { name: /Acknowledge/ })).toBeNull();
  });

  it("a host without api.acknowledge shows no button", async () => {
    render(<Host api={api(false)} initial={open(1)} />);
    await screen.findAllByText("Waits in a gate");
    expect(screen.queryByRole("button", { name: /Acknowledge/ })).toBeNull();
  });

  it("the card face wears a muted acknowledged badge titled by whom and when, not the needs-you one", async () => {
    render(<Host api={api(true)} />);
    const face = (await screen.findByText("Acknowledged one")).closest("li")!;
    expect(face.className).toContain("acknowledged");
    expect(face.className).not.toContain("needs-you");
    const badge = face.querySelector(".kb-acked")!;
    expect(badge.textContent).toBe("acknowledged");
    expect(badge.getAttribute("title")).toMatch(/^acknowledged by op at 2026-12-13/);
    expect(face.querySelector(".kb-needsyou")).toBeNull();
    const other = screen.getByText("Waits in a gate").closest("li")!;
    expect(other.querySelector(".kb-acked")).toBeNull();
    expect(other.querySelector(".kb-needsyou")).not.toBeNull();
  });
});
