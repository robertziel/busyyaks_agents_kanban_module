// SUB-BOARDS: a split card wears a "Subtickets done/total" chip and a segmented bar from its `sub_board`
// rollup; the chip links through the host's optional subBoardHref (no port = a plain chip); a sub-board's own board
// (data.epic / data.parents) shows its breadcrumb + parent card + branch; the card dialog offers "Split into sub-board"
// only with api.split and a split column, and sends the typed branch.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Board, type BoardView, type KanbanApi } from "../src";
import type { BoardData, Card, CardData, SubBoardRollup } from "../src/types";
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

const rollup: SubBoardRollup = {
  slug: "g/r~1",
  branch: "epic/qemu",
  total: 4,
  done: 1,
  cancelled: 1,
  held: 1,
  columns: [
    { key: "todo", label: "To do", count: 1 },
    { key: "done", label: "Done", count: 1 },
    { key: "cancelled", label: "Cancelled", count: 1 },
  ],
};
const epic = card({ id: 1, title: "Qemu mode", sub_board: rollup });
const plain = card({ id: 2, title: "Plain one" });

function api(extra: Partial<BoardData>, withSplit: boolean, splitColumn: string | null) {
  const calls: string[] = [];
  const data = (): BoardData => {
    const d = boardData(coding, [epic, plain]);
    return { ...d, ...extra, board: { ...d.board, rules: { ...d.board.rules, split_column: splitColumn } } };
  };
  const cardData = (id: number): CardData => ({
    card: { ...(id === 1 ? epic : plain), attachments: [], description: "", description_html: "", checklists: [] },
    activity: [],
    pings: [],
    links: [],
  });
  const no = () => Promise.reject(new Error("not in this test"));
  const a: KanbanApi & { calls: string[] } = {
    calls,
    board: () => Promise.resolve(data()),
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
  if (withSplit)
    a.split = (id, branch) => {
      calls.push(`split ${id} ${branch}`);
      return Promise.resolve({ project: `g/r~${id}`, state: "created", branch, card: epic });
    };
  return a;
}

function Host({
  api,
  href,
  card,
}: {
  api: KanbanApi;
  href?: (slug: string) => string;
  card?: (slug: string, id: number) => string;
}) {
  const [view, setView] = useState<BoardView>({ card: null, panel: null, archived: false });
  return (
    <Board
      api={api}
      me="me"
      slug="g/r"
      view={view}
      onView={(c) => setView((v) => ({ ...v, ...c }))}
      subBoardHref={href}
      cardHref={card}
    />
  );
}

describe("a split card's rollup", () => {
  it("shows the finished count and one bar segment per column that holds sub-cards", async () => {
    const { container } = render(<Host api={api({}, false, null)} />);
    const chip = await screen.findByText("Subtickets 2/4");
    expect(chip.title).toContain("epic/qemu");
    expect(chip.title).toContain("1 on hold"); // a held sub-card is in the total (the epic waits for it), not in the count
    const segs = container.querySelectorAll(".kb-subbar .kb-subseg");
    expect([...segs].map((s) => [s.className, (s as HTMLElement).style.flexGrow])).toEqual([
      ["kb-subseg kb-c-todo", "1"],
      ["kb-subseg kb-c-done", "1"],
      ["kb-subseg kb-c-cancelled", "1"],
    ]);
    expect(container.querySelectorAll(".kb-subchip")).toHaveLength(1);
  });

  it("is a plain chip without the host's subBoardHref and a link with it", async () => {
    const { unmount } = render(<Host api={api({}, false, null)} />);
    expect((await screen.findByText("Subtickets 2/4")).tagName).toBe("SPAN");
    unmount();
    render(<Host api={api({}, false, null)} href={(s) => `/boards/${s}`} />);
    const link = await screen.findByText("Subtickets 2/4");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/boards/g/r~1");
  });
});

describe("the epic's card dialog", () => {
  const chipInDialog = async () => {
    fireEvent.click(await screen.findByText("Qemu mode"));
    const head = await waitFor(() => {
      const h = document.querySelector(".kb-dhead");
      if (!h) throw new Error("dialog not open");
      return h as HTMLElement;
    });
    return head.querySelector(".kb-subchip");
  };

  it("links its sub-board through the host's port", async () => {
    render(<Host api={api({}, false, null)} href={(s) => `/boards/${s}`} />);
    const chip = await chipInDialog();
    expect(chip?.tagName).toBe("A");
    expect(chip?.getAttribute("href")).toBe("/boards/g/r~1");
    expect(chip?.textContent).toBe("Subtickets 2/4›"); // the arrow says it opens something
    expect(chip?.getAttribute("aria-label")).toBe("Open sub-board: Subtickets 2/4");
    expect(chip?.getAttribute("title")).toContain("Open sub-board");
  });

  it("shows a plain chip without the port, and none on a card that was never split", async () => {
    const { unmount } = render(<Host api={api({}, false, null)} />);
    const plainChip = await chipInDialog();
    expect(plainChip?.tagName).toBe("SPAN");
    expect(plainChip?.textContent).toBe("Subtickets 2/4"); // nothing to open: no arrow
    unmount();
    render(<Host api={api({}, false, null)} />);
    fireEvent.click(await screen.findByText("Plain one"));
    await screen.findByRole("heading", { name: /Actions/ });
    expect(document.querySelector(".kb-dhead .kb-subchip")).toBeNull();
  });
});

describe("a sub-board's own board", () => {
  const sub: Partial<BoardData> = {
    epic: { id: 7, slug: "g/r~3", title: "Qemu mode", column: "subtickets", branch: "epic/qemu" },
    parents: [
      { slug: "g/r", epic_id: null, title: null },
      { slug: "g/r~3", epic_id: 3, title: "Outer" },
    ],
  };

  it("names the parent card and its branch and links the parents through the port", async () => {
    render(<Host api={api(sub, false, null)} href={(s) => `/boards/${s}`} />);
    const nav = await screen.findByRole("navigation", { name: "Sub-board path" });
    expect(within(nav).getByRole("heading").textContent).toBe("Sub-board of #7 Qemu mode");
    expect(within(nav).getByText("epic/qemu")).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Outer" }).getAttribute("href")).toBe("/boards/g/r~3");
    expect(within(nav).getByText("g/r").tagName).toBe("SPAN"); // the root board has no epic card: not a sub-board link
  });

  it("is absent on a project board", async () => {
    render(<Host api={api({}, false, null)} />);
    await screen.findByText("Plain one");
    expect(screen.queryByRole("navigation", { name: "Sub-board path" })).toBeNull();
  });

  it("names its boards without links when the host has no sub-board page", async () => {
    render(<Host api={api(sub, false, null)} />);
    const nav = await screen.findByRole("navigation", { name: "Sub-board path" });
    expect(within(nav).queryByRole("link")).toBeNull();
    expect(within(nav).getByText("Outer")).toBeTruthy();
  });
});

describe("Split into sub-board", () => {
  it("sends the typed branch through api.split", async () => {
    const a = api({}, true, "qa");
    render(<Host api={a} />);
    fireEvent.click(await screen.findByText("Plain one"));
    fireEvent.click(await screen.findByRole("button", { name: /Split into sub-board/ }));
    const go = await screen.findByRole("button", { name: "Split" });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Branch the sub-PRs target"), { target: { value: " epic/x " } });
    fireEvent.click(go);
    await waitFor(() => expect(a.calls).toEqual(["split 2 epic/x"]));
  });

  it("is offered only with api.split and a board that has a split column", async () => {
    for (const [withSplit, col] of [
      [false, "qa"],
      [true, null],
    ] as const) {
      const { unmount } = render(<Host api={api({}, withSplit, col)} />);
      fireEvent.click(await screen.findByText("Plain one"));
      await screen.findByRole("heading", { name: /Actions/ });
      expect(screen.queryByRole("button", { name: /Split into sub-board/ })).toBeNull();
      unmount();
    }
  });
});

// the form is a full row of the phone's two-column actions grid, the branch field says its
// rule and why Split is disabled, the split column takes no new card, and a sub-card's dialog names its parent card
describe("the design critic's findings", () => {
  const css = readFileSync(join(__dirname, "..", "src", "styles", "kanban.css"), "utf8");
  const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));

  it("D1: the Split form spans the whole row of the actions grid, its input and button on one line", () => {
    expect(rule(".ak-root .kb-split-form")).toMatch(/grid-column: 1 \/ -1/);
    expect(rule(".ak-root .kb-split-row")).toMatch(/display: flex/);
  });

  it("D6: the branch input is named by its label and described by the rule; an invalid one says so and Split says why", async () => {
    const a = api({}, true, "qa");
    render(<Host api={a} />);
    fireEvent.click(await screen.findByText("Plain one"));
    fireEvent.click(await screen.findByRole("button", { name: /Split into sub-board/ }));
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Branch the sub-PRs target" });
    const rule = document.getElementById(input.getAttribute("aria-describedby") ?? "");
    expect(rule?.textContent).toContain("A git branch name");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    const go = screen.getByRole<HTMLButtonElement>("button", { name: "Split" });
    expect(go.disabled).toBe(true);
    expect(go.title).toContain("A git branch name"); // the reason the button is off
    fireEvent.change(input, { target: { value: "bad..name" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(rule?.className).toContain("bad");
    expect(go.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "epic/ok-1" } });
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(go.disabled).toBe(false);
    expect(go.title).toBe("");
  });

  it("D3: the split column has no + Add a card, the others do", async () => {
    render(<Host api={api({}, true, "qa")} />);
    await screen.findByText("Plain one");
    const cols = [...document.querySelectorAll<HTMLElement>(".kb-col[data-col]")];
    expect(cols.length).toBeGreaterThan(2);
    for (const c of cols) {
      const adds = c.querySelectorAll(".kb-add-btn").length;
      expect([c.dataset.col, adds]).toEqual([c.dataset.col, c.dataset.col === "qa" ? 0 : 1]);
    }
  });

  it("D2: the split column's dot has the split hue, by type, whatever its key", async () => {
    render(<Host api={api({}, true, "qa")} />);
    await screen.findByText("Plain one");
    expect(document.querySelector('.kb-col[data-col="qa"]')?.classList.contains("kb-t-split")).toBe(true);
    expect(document.querySelector('.kb-col[data-col="doing"]')?.classList.contains("kb-t-split")).toBe(false);
    expect(rule(".ak-root .kb-t-split")).toMatch(/--kc: var\(--ak-vivid-teal\)/);
  });

  it("D5: a sub-card's dialog names its parent card, linked to the board that holds it, not the raw slug", async () => {
    const sub: Partial<BoardData> = {
      epic: {
        id: 7,
        slug: "g/r~7",
        title: "Qemu mode",
        column: "subtickets",
        branch: "epic/qemu",
      },
      parents: [{ slug: "g/r", epic_id: null, title: null }],
    };
    render(<Host api={api(sub, false, null)} />);
    fireEvent.click(await screen.findByText("Plain one"));
    const head = await waitFor(() => {
      const h = document.querySelector(".kb-dhead");
      if (!h) throw new Error("dialog not open");
      return h as HTMLElement;
    });
    expect(head.querySelector(".kb-dhead-epic")?.textContent).toBe("Sub-board of #7 Qemu mode");
    expect(head.textContent).not.toContain("g/r~");
    expect(head.querySelector("a.kb-dhead-epic")).toBeNull(); // no card-link port: named, not linked
  });

  it("D5: it opens the epic card on the board that holds it, through the card-link port (none: unlinked)", async () => {
    const sub: Partial<BoardData> = {
      epic: { id: 7, slug: "g/r~3~7", title: "Qemu mode", column: "subtickets", branch: "epic/qemu" },
      parents: [
        { slug: "g/r", epic_id: null, title: null },
        { slug: "g/r~3", epic_id: 3, title: "Outer" },
      ],
    };
    render(<Host api={api(sub, false, null)} card={(s, id) => `/boards/${s}?card=${id}`} />);
    fireEvent.click(await screen.findByText("Plain one"));
    const link = await waitFor(() => {
      const l = document.querySelector(".kb-dhead a.kb-dhead-epic");
      if (!l) throw new Error("no link");
      return l;
    });
    expect(link.getAttribute("href")).toBe("/boards/g/r~3?card=7");
  });
});
