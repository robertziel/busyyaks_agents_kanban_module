// Card 928: what a card waits for / blocks — the tile's two rows, a chip's click, the highlight, the shortened badge,
// the dialog's Dependencies, and the hold modal (a card with a chain is held with the cards the operator ticks).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Board, type BoardView, type KanbanApi } from "../src";
import type { Card, CardChain, CardData, CardRelation, ChainEntry } from "../src/types";
import { boardData, fixture } from "./fixtures";

const coding = fixture("coding");

const card = (o: Partial<Card>): Card => ({
  id: 1,
  project: "g/r",
  owner_session: null,
  owner_socket: null,
  approved: null,
  approved_by: null,
  column: "doing",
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
  transitions: [],
  ...o,
});
const rel = (id: number, o: Partial<CardRelation> = {}): CardRelation => ({
  id,
  title: `Card ${id}`,
  column: "doing",
  column_label: "In progress",
  done: false,
  on_hold: false,
  via: "parent",
  ...o,
});
const entry = (id: number, o: Partial<ChainEntry> = {}): ChainEntry => ({
  id,
  title: `Card ${id}`,
  column: "doing",
  column_label: "In progress",
  done: false,
  on_hold: false,
  holdable: true,
  ...o,
});

function api(cards: Card[], chain?: CardChain, hold?: KanbanApi["hold"]): KanbanApi & { calls: string[] } {
  const calls: string[] = [];
  const cardData = (id: number): CardData => ({
    card: {
      ...cards.find((c) => c.id === id)!,
      attachments: [],
      description: "",
      description_html: "",
      checklists: [],
    },
    chain,
    activity: [],
    pings: [],
    links: [],
  });
  const no = () => Promise.reject(new Error("not in this test"));
  const a: KanbanApi & { calls: string[] } = {
    calls,
    board: () => Promise.resolve(boardData(coding, cards)),
    boardRev: () => Promise.resolve("r1"),
    card: (id) => {
      calls.push(`card ${id}`);
      return Promise.resolve(cardData(id));
    },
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
  if (hold) a.hold = hold;
  return a;
}

function Host({ api: a, initial }: { api: KanbanApi; initial?: BoardView }) {
  const [view, setView] = useState<BoardView>(initial ?? { card: null, panel: null, archived: false });
  return (
    <>
      <Board api={a} me="me" slug="g/r" view={view} onView={(c) => setView((v) => ({ ...v, ...c }))} />
      <output data-testid="open">{String(view.card)}</output>
    </>
  );
}

const open = () => screen.getByTestId("open").textContent;
const tile = (c: HTMLElement, id: number) => c.querySelector<HTMLElement>(`.kb-card[data-id="${id}"]`)!;

describe("the tile's relation rows", () => {
  const cards = [
    card({
      id: 1,
      title: "Child",
      waits_for: [
        rel(2, { title: "Parent", column: "qa", column_label: "QA" }),
        rel(3, { via: "blocked", done: true }),
      ],
      blocks: [rel(4), rel(5), rel(6), rel(7)],
    }),
    card({ id: 2, title: "Parent", column: "qa" }),
    card({ id: 4, title: "Four" }),
    card({ id: 3, title: "Three", column: "merged" }),
  ];

  it("two rows under the title: a labelled row per direction, a chip per card, three at most then +N", async () => {
    const { container } = render(<Host api={api(cards)} />);
    await screen.findByText("Child");
    const rows = tile(container, 1).querySelectorAll<HTMLElement>(".kb-rel .kb-rel-row");
    expect([...rows].map((r) => r.querySelector(".kb-rel-label")!.textContent)).toEqual(["⧗ Waits for", "⤳ Blocks"]);
    const waits = within(rows[0]!).getAllByRole("button");
    expect(waits.map((b) => b.getAttribute("data-card-id"))).toEqual(["2", "3"]);
    expect(waits[0]!.textContent).toBe("#2QAParent"); // line 1: dot, #id, column; line 2: the title
    expect(waits[0]!.querySelector(".kb-rel-head .kb-rel-title")).toBeNull();
    expect(waits[0]!.lastElementChild!.className).toBe("kb-rel-title");
    expect(waits[0]!.className).toContain("kb-c-qa");
    expect(waits[1]!.className).toContain("done"); // finished: ticked and muted
    expect(waits[1]!.textContent).toContain("✓");
    expect(rows[1]!.querySelectorAll(".kb-rel-chip")).toHaveLength(3);
    expect(within(rows[1]!).getByRole("button", { name: "+1 more" })).toBeInTheDocument();
    // the title sits before the tile's badges
    expect(tile(container, 1).querySelector(".kb-title")!.nextElementSibling!.className).toBe("kb-rel");
  });

  it("no links, no block; a finished parent is no wait", async () => {
    const plain = [
      card({ id: 1, title: "Plain" }),
      card({ id: 2, title: "Done parent", waits_for: [rel(1, { done: true })] }),
    ];
    const { container } = render(<Host api={api(plain)} />);
    await screen.findByText("Plain");
    expect(container.querySelector(".kb-rel")).toBeNull();
  });

  it("a child that also names its parent in a block shows the chip and the short badge, ticked once the parent is done", async () => {
    const blocked = { reason: "Waits for card #2 (PR #35) to be approved and merged", url: null, by: "a", at: null };
    const mk = (done: boolean) => [
      card({ id: 1, title: "Both", blocked, parent: 2, waits_for: [rel(2, { via: "blocked", done })] }),
      card({ id: 2, title: "Parent", column: done ? "merged" : "doing" }),
    ];
    const first = render(<Host api={api(mk(false))} />);
    await screen.findByText("Both");
    expect(screen.getByText("⛔ blocked")).toBeInTheDocument();
    expect(screen.queryByText(/Waits for card #2 \(PR/, { selector: ".kb-extblocked" })).toBeNull();
    expect(first.container.querySelectorAll(".kb-rel-chip.done")).toHaveLength(0);
    first.unmount();
    const { container } = render(<Host api={api(mk(true))} />);
    await screen.findByText("Both");
    const chip = within(tile(container, 1)).getByRole("button", { name: /Show card #2/ });
    expect(chip.className).toContain("done");
    expect(chip.textContent).toContain("✓");
  });

  it("a chip brings the linked card into view and never opens the tile's own card", async () => {
    const { container } = render(<Host api={api(cards)} />);
    await screen.findByText("Child");
    fireEvent.click(within(tile(container, 1)).getByRole("button", { name: /Show card #2/ }));
    await waitFor(() => expect(tile(container, 2).className).toContain("kb-changed"));
    expect(document.activeElement).toBe(tile(container, 2));
    expect(open()).toBe("null");
  });

  it("a card the view does not show opens its dialog; so does +N for the tile's own card", async () => {
    const { container } = render(<Host api={api(cards)} />);
    await screen.findByText("Child");
    fireEvent.click(within(tile(container, 1)).getByRole("button", { name: /Show card #6/ }));
    await waitFor(() => expect(open()).toBe("6"));
  });

  it("+N opens the tile's card", async () => {
    const { container } = render(<Host api={api(cards)} />);
    await screen.findByText("Child");
    fireEvent.click(within(tile(container, 1)).getByRole("button", { name: "+1 more" }));
    await waitFor(() => expect(open()).toBe("1"));
  });

  it("hovering a tile rings the cards it waits for (solid) and blocks (dashed); leaving clears them", async () => {
    const { container } = render(<Host api={api(cards)} />);
    await screen.findByText("Child");
    fireEvent.mouseEnter(tile(container, 1));
    expect(tile(container, 2).className).toContain("kb-lit-waits");
    expect(tile(container, 3).className).toContain("kb-lit-waits");
    expect(tile(container, 4).className).toContain("kb-lit-blocks");
    fireEvent.mouseLeave(tile(container, 1));
    expect(container.querySelectorAll(".kb-lit-waits, .kb-lit-blocks")).toHaveLength(0);
    act(() => tile(container, 1).focus());
    expect(tile(container, 2).className).toContain("kb-lit-waits");
    fireEvent.blur(tile(container, 1));
    expect(container.querySelectorAll(".kb-lit-waits, .kb-lit-blocks")).toHaveLength(0);
  });

  it("the blocked badge is the word when the reason's cards are chips, the reason otherwise", async () => {
    const blocked = { reason: "Waits for card #2 to merge", url: null, by: "a", at: null };
    const two = [
      card({ id: 1, title: "Named", blocked, waits_for: [rel(2, { via: "blocked" })] }),
      card({ id: 3, title: "Unnamed", blocked: { ...blocked, reason: "Jenkins is offline" } }),
    ];
    render(<Host api={api(two)} />);
    await screen.findByText("Named");
    const named = screen.getByText("⛔ blocked");
    expect(named.getAttribute("title")).toContain("Waits for card #2 to merge");
    expect(screen.getByText("⛔ blocked: Jenkins is offline")).toBeInTheDocument();
  });
});

describe("the dialog's Dependencies", () => {
  it("lists both groups: id, title, column, a tick when done, on hold", async () => {
    const c = card({
      id: 1,
      title: "Child",
      waits_for: [rel(2, { done: true, column: "merged", column_label: "Merged" }), rel(3, { on_hold: true })],
      blocks: [rel(4)],
    });
    render(<Host api={api([c])} initial={{ card: 1, panel: null, archived: false }} />);
    const sec = (await screen.findByRole("heading", { name: /Dependencies/ })).closest("section")!;
    const [done, held, blocks] = within(sec).getAllByRole("button");
    expect(done!.textContent).toBe("#2Card 2Merged✓");
    expect(held!.textContent).toContain("on hold");
    expect(blocks!.getAttribute("data-card-id")).toBe("4");
    expect(
      within(sec)
        .getAllByRole("heading", { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(["⧗ Waits for · 2", "⤳ Blocks · 1"]);
    fireEvent.click(blocks!);
    await waitFor(() => expect(open()).toBe("4"));
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => rel(10 + i));
  it("a long group shows five rows, its count, and expands in place; no toggle at five or fewer", async () => {
    const c = card({
      id: 1,
      title: "Hub",
      blocks: many(30),
      waits_for: many(5).map((r) => ({ ...r, id: r.id + 100 })),
    });
    render(<Host api={api([c])} initial={{ card: 1, panel: null, archived: false }} />);
    const sec = (await screen.findByRole("heading", { name: /Dependencies/ })).closest("section")!;
    expect(
      within(sec)
        .getAllByRole("heading", { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(["⧗ Waits for · 5", "⤳ Blocks · 30"]);
    const group = (k: string) => sec.querySelector<HTMLElement>(`.kb-dep-group.kb-rel-${k}`)!;
    expect(group("blocks").querySelectorAll(".kb-dep")).toHaveLength(5);
    expect(group("waits").querySelectorAll(".kb-dep")).toHaveLength(5);
    expect(within(group("waits")).queryByRole("button", { name: /Show/ })).toBeNull();
    const more = within(group("blocks")).getByRole("button", { name: "Show all 30" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(group("blocks").querySelectorAll(".kb-dep")).toHaveLength(30);
    const fewer = within(group("blocks")).getByRole("button", { name: "Show fewer" });
    expect(fewer).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(fewer);
    expect(group("blocks").querySelectorAll(".kb-dep")).toHaveLength(5);
  });

  it("is absent without links", async () => {
    render(<Host api={api([card({ id: 1 })])} initial={{ card: 1, panel: null, archived: false }} />);
    await screen.findAllByText("Card");
    expect(screen.queryByRole("heading", { name: /Dependencies/ })).toBeNull();
  });
});

describe("the hold modal", () => {
  const chain: CardChain = {
    dependents: [entry(2), entry(3, { holdable: false })],
    blockers: [entry(4, { title: "Upstream" })],
  };
  const c1 = card({ id: 1, title: "Middle" });
  const hosted = (a: KanbanApi) => render(<Host api={a} initial={{ card: 1, panel: null, archived: false }} />);

  it("holds at once when no other card of the chain can be held", async () => {
    const calls: unknown[][] = [];
    const a = api([c1], { dependents: [entry(2, { holdable: false })], blockers: [] }, (...args) => {
      calls.push(args);
      return Promise.resolve({} as CardData);
    });
    hosted(a);
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    await waitFor(() => expect(calls).toEqual([[1, true]]));
    expect(screen.queryByRole("dialog", { name: /on hold/ })).toBeNull();
  });

  it("lists the card, those that wait for it (ticked) and those it waits for (not ticked); Hold N sends the ticked ids", async () => {
    const calls: unknown[][] = [];
    const a = api([c1], chain, (...args) => {
      calls.push(args);
      return Promise.resolve({} as CardData);
    });
    hosted(a);
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    expect(calls).toEqual([]);
    // a click inside the box (between rows, on the title) never closes it: only the backdrop, the dialog itself, does
    fireEvent.click(within(modal).getByRole("heading"));
    fireEvent.click(modal.querySelector(".kb-hold-box")!);
    fireEvent.click(modal.querySelector(".kb-hold-body")!);
    expect(screen.getByRole("dialog", { name: "Put #1 on hold" })).toBeInTheDocument();
    const boxes = within(modal).getAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.map((b) => [b.closest("label")!.textContent, b.checked, b.disabled])).toEqual([
      ["#1MiddleIn progress", true, true],
      ["#2Card 2In progress", true, false],
      ["#4UpstreamIn progress", false, false],
    ]);
    expect(within(modal).getByText(/^Wait for this card/)).toBeInTheDocument();
    expect(within(modal).getByText(/^This card waits for/)).toBeInTheDocument();
    expect(within(modal).getByRole("button", { name: "Hold 2 cards" })).toBeInTheDocument();
    fireEvent.click(boxes[2]!);
    fireEvent.click(within(modal).getByRole("button", { name: "Hold 3 cards" }));
    await waitFor(() => expect(calls).toEqual([[1, true, [2, 4]]]));
  });

  it("each group shows 'ticked of total' and one button ticks all or none; confirming sends what is ticked", async () => {
    const calls: unknown[][] = [];
    const two: CardChain = {
      dependents: [entry(2), entry(3), entry(4)],
      blockers: [entry(7), entry(8)],
    };
    hosted(
      api([c1], two, (...args) => {
        calls.push(args);
        return Promise.resolve({} as CardData);
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    const legend = (re: RegExp) => within(modal).getByText(re);
    expect(legend(/^Wait for this card/).textContent).toContain("3 of 3");
    expect(legend(/^This card waits for/).textContent).toContain("0 of 2");
    // "none" in the dependents, "all" in the blockers: only the blockers are sent
    fireEvent.click(within(modal).getByRole("button", { name: "Select none: Wait for this card" }));
    fireEvent.click(within(modal).getByRole("button", { name: "Select all: This card waits for" }));
    expect(legend(/^Wait for this card/).textContent).toContain("0 of 3");
    expect(legend(/^This card waits for/).textContent).toContain("2 of 2");
    expect(within(modal).getByRole("button", { name: "Hold 3 cards" })).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole("button", { name: "Hold 3 cards" }));
    await waitFor(() => expect(calls).toEqual([[1, true, [7, 8]]]));
  });

  it("with nothing else ticked there is no 'Hold 1 cards' button: Hold only is the primary one", async () => {
    const calls: unknown[][] = [];
    hosted(
      api([c1], { dependents: [entry(2), entry(3)], blockers: [] }, (...args) => {
        calls.push(args);
        return Promise.resolve({} as CardData);
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    expect(within(modal).getByRole("button", { name: "Hold 3 cards" })).toHaveClass("primary");
    fireEvent.click(within(modal).getByRole("button", { name: "Select none: Wait for this card" }));
    expect(within(modal).queryByRole("button", { name: /Hold \d+ cards?/ })).toBeNull();
    const only = within(modal).getByRole("button", { name: "Hold only #1" });
    expect(only).toHaveClass("primary");
    fireEvent.click(only);
    await waitFor(() => expect(calls).toEqual([[1, true, []]]));
  });

  it("a group of one card has no all / none button", async () => {
    hosted(api([c1], { dependents: [entry(2)], blockers: [] }, () => Promise.resolve({} as CardData)));
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    expect(within(modal).queryByRole("button", { name: /Select (all|none)/ })).toBeNull();
  });

  // jsdom has no focus handling in showModal: the test puts the focus on a control of the modal first, as the browser
  // does, so that the opener only gets it back when the modal returns it
  describe("focus goes back to the button that opened the modal", () => {
    const opened = async (hold: KanbanApi["hold"]) => {
      hosted(api([c1], chain, hold));
      const opener = await screen.findByRole("button", { name: /Put on hold/ });
      opener.focus();
      fireEvent.click(opener);
      const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
      return { opener, modal };
    };
    const ok = () => Promise.resolve({} as CardData);

    it("after Cancel", async () => {
      const { opener, modal } = await opened(ok);
      const cancel = within(modal).getByRole("button", { name: "Cancel" });
      cancel.focus();
      fireEvent.click(cancel);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Put #1 on hold" })).toBeNull());
      // the modal hands the focus back in its effect cleanup, which React runs after the DOM is out: wait for it
      await waitFor(() => expect(document.activeElement).toBe(opener));
    });

    it("after Esc", async () => {
      const { opener, modal } = await opened(ok);
      within(modal).getByRole("button", { name: "Cancel" }).focus();
      fireEvent(modal, new Event("cancel", { cancelable: true }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Put #1 on hold" })).toBeNull());
      // the modal hands the focus back in its effect cleanup, which React runs after the DOM is out: wait for it
      await waitFor(() => expect(document.activeElement).toBe(opener));
    });

    it("after a confirmed hold", async () => {
      const { opener, modal } = await opened(ok);
      const go = within(modal).getByRole("button", { name: "Hold only #1" });
      go.focus();
      fireEvent.click(go);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Put #1 on hold" })).toBeNull());
      // the modal hands the focus back in its effect cleanup, which React runs after the DOM is out: wait for it
      await waitFor(() => expect(document.activeElement).toBe(opener));
    });
  });

  it("a click on the backdrop closes it, and the title and buttons stay outside the scrolling list", async () => {
    const long: CardChain = { dependents: Array.from({ length: 30 }, (_, i) => entry(10 + i)), blockers: [] };
    hosted(api([c1], long, () => Promise.resolve({} as CardData)));
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    const body = modal.querySelector(".kb-hold-body")!;
    expect(body.querySelectorAll("input[type=checkbox]")).toHaveLength(31);
    expect(body.contains(within(modal).getByRole("heading"))).toBe(false);
    expect(body.contains(within(modal).getByRole("button", { name: "Hold 31 cards" }))).toBe(false);
    fireEvent.click(modal);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Put #1 on hold" })).toBeNull());
  });

  it("Hold only sends no ids; Cancel holds nothing", async () => {
    const calls: unknown[][] = [];
    const a = api([c1], chain, (...args) => {
      calls.push(args);
      return Promise.resolve({} as CardData);
    });
    hosted(a);
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    let modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    fireEvent.click(within(modal).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Put #1 on hold" })).toBeNull());
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /Put on hold/ }));
    modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    fireEvent.click(within(modal).getByRole("button", { name: "Hold only #1" }));
    await waitFor(() => expect(calls).toEqual([[1, true, []]]));
  });

  it("a release offers the held cards of the chain", async () => {
    const calls: unknown[][] = [];
    const held = card({ id: 1, title: "Middle", on_hold: { at: "2026-11-20T10:00:00Z", by: "op" } });
    const a = api(
      [held],
      { dependents: [entry(2, { on_hold: true, holdable: false }), entry(3)], blockers: [] },
      (...args) => {
        calls.push(args);
        return Promise.resolve({} as CardData);
      },
    );
    hosted(a);
    fireEvent.click(await screen.findByRole("button", { name: /Release hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Release #1 from hold" });
    expect(within(modal).getAllByRole("checkbox")).toHaveLength(2); // the card and #2 only: #3 is not on hold
    expect(within(modal).getByRole("button", { name: "Release only #1" })).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole("button", { name: "Release 2 cards" }));
    await waitFor(() => expect(calls).toEqual([[1, false, [2]]]));
  });

  it("a refused call stays in the modal with the server's reason", async () => {
    const a = api([c1], chain, () => Promise.reject(new Error("card #2 is not in the chain of card #1")));
    hosted(a);
    fireEvent.click(await screen.findByRole("button", { name: /Put on hold/ }));
    const modal = await screen.findByRole("dialog", { name: "Put #1 on hold" });
    fireEvent.click(within(modal).getByRole("button", { name: "Hold 2 cards" }));
    expect(await within(modal).findByRole("alert")).toHaveTextContent("card #2 is not in the chain of card #1");
    expect(screen.getByRole("dialog", { name: "Put #1 on hold" })).toBeInTheDocument();
    expect(within(modal).getByRole("button", { name: "Hold 2 cards" })).not.toBeDisabled();
  });
});
