// Card 710: which key sends what is typed — Enter (Shift+Enter a new line) by default, or Ctrl/⌘+Enter (Enter a new
// line), chosen in the small square beside the Send button; one choice for every editor, kept in localStorage.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Board, type KanbanApi } from "../src";
import { defaultSendKey, readSendKey, SEND_KEY_STORAGE, TOUCH_ONLY, writeSendKey } from "../src/lib/sendKey";
import type { Card, CardData } from "../src/types";
import { boardData, fixture } from "./fixtures";

const coding = fixture("coding");
const theCard = {
  id: 7,
  project: "g/r",
  owner_session: "s1",
  owner_socket: null,
  approved: null,
  approved_by: null,
  column: "doing",
  position: 0,
  title: "Talk",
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
  transitions: [],
} as Card;

function fakeApi(): KanbanApi & { calls: string[] } {
  const calls: string[] = [];
  const cardData: CardData = {
    card: {
      ...theCard,
      attachments: [],
      description: "",
      description_html: "",
      checklists: [
        {
          id: 3,
          title: "Steps",
          position: 0,
          items: [
            { id: 9, body: "step", body_html: "<p>step</p>", done: false, position: 0, done_by: null, done_at: null },
          ],
        },
      ],
    },
    activity: [],
    pings: [],
    links: [],
  };
  const data = boardData(coding, [theCard]);
  const known: Partial<KanbanApi> = {
    board: () => Promise.resolve(data),
    boardRev: () => Promise.resolve("r1"),
    card: () => Promise.resolve(cardData),
    cardRev: () => Promise.resolve("c1"),
    markdownPreview: () => Promise.resolve("<p>preview</p>"),
    comment: (id, body) => {
      calls.push(`comment ${id} ${body}`);
      return Promise.resolve({ ...cardData, delivered: "queued: s1" } as CardData);
    },
    itemUpdate: (item: number, patch: { body?: string }) => {
      calls.push(`itemUpdate ${item} ${patch.body}`);
      return Promise.resolve(cardData);
    },
    itemCreate: (cl: number, body: string) => {
      calls.push(`item ${cl} ${body}`);
      return Promise.resolve(cardData);
    },
  };
  return new Proxy({ calls } as KanbanApi & { calls: string[] }, {
    get: (t, k: string) =>
      k === "calls" ? t.calls : ((known as Record<string, unknown>)[k] ?? (() => Promise.resolve({}))),
  });
}

function renderCard() {
  const api = fakeApi();
  render(<Board api={api} me="me" slug="g/r" view={{ card: 7, panel: null, archived: false }} onView={() => {}} />);
  return api;
}

Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  writeSendKey("enter");
  window.localStorage.clear();
});

const commentRow = (box: HTMLElement) => box.closest(".kb-comment-box")!.querySelector<HTMLElement>(".kb-row")!;

describe("send key", () => {
  it("by default Enter posts the comment, Shift+Enter does not; the hint says so", async () => {
    const api = renderCard();
    const box = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.change(box, { target: { value: "hi" } });
    expect(within(commentRow(box)).getByText("Enter to send · Shift+Enter for a new line")).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(api.calls).toEqual([]);
    fireEvent.keyDown(box, { key: "Enter", isComposing: true }); // an input method picking its candidate
    expect(api.calls).toEqual([]);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(api.calls).toEqual(["comment 7 hi"]));
  });

  it("the square beside Comment switches to Ctrl+Enter: Enter is then a new line, the choice is kept", async () => {
    const api = renderCard();
    const box = await screen.findByRole("textbox", { name: "Comment" });
    const toggle = within(commentRow(box)).getByRole("button", { name: /^Send key: Enter to send/ });
    expect(toggle).toHaveAttribute("type", "button"); // never submits the form it sits in
    fireEvent.click(toggle);
    const menu = screen.getByRole("menu", { name: "Which key sends" });
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /Ctrl\+Enter to send/ }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(window.localStorage.getItem(SEND_KEY_STORAGE)).toBe("mod");
    fireEvent.change(box, { target: { value: "two" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(api.calls).toEqual([]);
    expect(within(commentRow(box)).getByText("Ctrl+Enter to send · Enter for a new line")).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(api.calls).toEqual(["comment 7 two"]));
  });

  it("Escape closes the menu, not the card", async () => {
    renderCard();
    const box = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.click(within(commentRow(box)).getByRole("button", { name: /^Send key/ }));
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(within(menu).getAllByRole("menuitemradio")[0]!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Card" })).toBeInTheDocument();
  });

  it("a new checklist item follows the same choice", async () => {
    const api = renderCard();
    await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.click(await screen.findByRole("button", { name: "Add an item" }));
    const ta = screen.getByRole("textbox", { name: "New checklist item" });
    fireEvent.change(ta, { target: { value: "one" } });
    act(() => writeSendKey("mod")); // as another tab or editor would: every editor re-reads it
    fireEvent.keyDown(ta, { key: "Enter" });
    expect(api.calls).toEqual([]);
    fireEvent.keyDown(ta, { key: "Enter", metaKey: true });
    await waitFor(() => expect(api.calls).toEqual(["item 3 one"]));
  });
});

describe("the stored choice", () => {
  afterEach(() => {
    window.localStorage.clear();
    writeSendKey("enter");
    window.localStorage.clear();
  });
  it("nothing stored → Enter; a choice is stored and read back; an unknown value is the default", () => {
    window.localStorage.clear();
    expect(readSendKey()).toBe("enter");
    writeSendKey("mod");
    expect(window.localStorage.getItem(SEND_KEY_STORAGE)).toBe("mod");
    expect(readSendKey()).toBe("mod");
    window.localStorage.setItem(SEND_KEY_STORAGE, "shift");
    expect(readSendKey()).toBe("mod"); // not a choice: the last one made in this page stands
  });
  it("storage refused → the choice still applies in this page", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refused");
    });
    try {
      writeSendKey("mod");
      expect(readSendKey()).toBe("mod");
    } finally {
      set.mockRestore();
      get.mockRestore();
    }
  });
});

describe("the default with nothing stored", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    writeSendKey("enter");
    window.localStorage.clear();
  });
  const media = (touchOnly: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === TOUCH_ONLY && touchOnly, media: q }));
  it("a touch-only device (a phone's keyboard has no Shift+Enter): Enter is a new line; elsewhere Enter sends", () => {
    window.localStorage.clear();
    media(true);
    expect(defaultSendKey()).toBe("mod");
    media(false);
    expect(defaultSendKey()).toBe("enter");
  });
  it("a stored choice wins over the device's default", () => {
    media(true);
    window.localStorage.setItem(SEND_KEY_STORAGE, "enter");
    expect(readSendKey()).toBe("enter");
  });
});

describe("editing a comment", () => {
  it("the send key on an emptied comment saves nothing", async () => {
    const api = fakeApi();
    const calls: string[] = [];
    const withComment = new Proxy(api, {
      get: (t, k: string) =>
        k === "card"
          ? () =>
              t.card(7).then((d) => ({
                ...d,
                activity: [
                  {
                    id: 5,
                    kind: "comment",
                    author: "me",
                    at: "2026-11-01T10:00:00Z",
                    body: "old",
                    body_html: "<p>old</p>",
                  },
                ],
              }))
          : k === "commentUpdate"
            ? (id: number, body: string) => {
                calls.push(`update ${id} ${body}`);
                return Promise.resolve({});
              }
            : (t as unknown as Record<string, unknown>)[k],
    }) as KanbanApi;
    render(
      <Board api={withComment} me="me" slug="g/r" view={{ card: 7, panel: null, archived: false }} onView={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const ta = screen.getByRole("textbox", { name: "Edit comment" });
    fireEvent.change(ta, { target: { value: "  " } });
    fireEvent.keyDown(ta, { key: "Enter" });
    expect(calls).toEqual([]);
    fireEvent.change(ta, { target: { value: "new" } });
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(calls).toEqual(["update 5 new"]));
  });
});

describe("editing a checklist item", () => {
  it("the send key on an emptied item saves nothing", async () => {
    const api = renderCard();
    fireEvent.click(await screen.findByText("step"));
    const ta = screen.getByRole("textbox", { name: "Item" });
    fireEvent.change(ta, { target: { value: " " } });
    fireEvent.keyDown(ta, { key: "Enter" });
    expect(api.calls).toEqual([]);
    fireEvent.change(ta, { target: { value: "step two" } });
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(api.calls).toEqual(["itemUpdate 9 step two"]));
  });
});

describe("the shortcuts overlay", () => {
  it("names the viewer's send key for the editors", async () => {
    render(
      <Board
        api={fakeApi()}
        me="me"
        slug="g/r"
        view={{ card: null, panel: null, archived: false }}
        onView={() => {}}
      />,
    );
    await screen.findByText("Talk");
    fireEvent.keyDown(document.body, { key: "?" });
    const foot = (await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).querySelector(".kb-help-foot")!;
    expect([...foot.querySelectorAll("kbd")].map((k) => k.textContent)).toContain("Enter");
    expect(foot.textContent).not.toContain("Ctrl+Enter");
    fireEvent.keyDown(document.body, { key: "?" });
    act(() => writeSendKey("mod"));
    fireEvent.keyDown(document.body, { key: "?" });
    const again = (await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).querySelector(".kb-help-foot")!;
    expect(again.textContent).toContain("Ctrl+Enter");
  });
});
