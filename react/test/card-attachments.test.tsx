// The card dialog's attachments (card #542): ONE row of miniatures, newest first, the latest marked; each tile names
// the comment that shows it; a file no comment shows sits on its "attached" event, which stays visible with the
// details hidden (rendering with details hidden once threw: the event join was read before it was declared).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Board, type KanbanApi } from "../src";
import type { Activity, Attachment, Card, CardData } from "../src/types";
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

const file = (id: number, created: string, o: Partial<Attachment> = {}): Attachment => ({
  id,
  card_id: 7,
  comment_id: null,
  filename: `shot${id}.png`,
  content_type: "image/png",
  size: 2048,
  sha256: "x",
  image: true,
  video: false,
  uploaded_by: "agent-1",
  created,
  url: `/api/attachments/${id}`,
  download_url: `/api/attachments/${id}/download`,
  markdown: `![shot${id}.png](/api/attachments/${id})`,
  ...o,
});

const files = [
  file(1, "2026-11-18T10:00:00Z"), // in no comment: shown on its event
  file(2, "2026-11-18T11:00:00Z", { comment_id: 20 }),
  file(3, "2026-11-18T12:00:00Z", { filename: "run.log", content_type: "text/plain", image: false }),
];
const activity: Activity[] = [
  { id: 10, at: "2026-11-18T10:00:00Z", kind: "attachment", author: "agent-1", body: "attached shot1.png (2.0 KB)" },
  { id: 11, at: "2026-11-18T10:30:00Z", kind: "move", author: "agent-1", body: "moved to In progress" },
  {
    id: 20,
    at: "2026-11-18T11:00:00Z",
    kind: "comment",
    author: "agent-1",
    body: "![shot2.png](/api/attachments/2)",
    body_html: "<p>see</p>",
  },
  { id: 30, at: "2026-11-18T12:00:00Z", kind: "attachment", author: "agent-1", body: "attached run.log (2.0 KB)" },
];

const deleted: number[] = [];

function fakeApi(attachments: Attachment[] = files, events: Activity[] = activity): KanbanApi {
  const cardData: CardData = {
    card: { ...theCard, attachments, description: "", description_html: "", checklists: [] },
    activity: events,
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
    attachmentDelete: (id) => {
      deleted.push(id);
      return Promise.resolve(cardData);
    },
  };
  return new Proxy({} as KanbanApi, {
    get: (_t, k: string) => (known as Record<string, unknown>)[k] ?? (() => Promise.resolve({})),
  });
}

const renderDialog = (attachments?: Attachment[], events?: Activity[]) =>
  render(
    <Board
      api={fakeApi(attachments, events)}
      me="me"
      slug="g/r"
      view={{ card: 7, panel: null, archived: false }}
      onView={() => {}}
    />,
  );

describe("card attachments", () => {
  it("one row of miniatures, the latest first and marked, each naming the comment that shows it", async () => {
    renderDialog();
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    const tiles = within(row).getAllByRole("listitem");
    expect(tiles.map((t) => t.getAttribute("data-attachment"))).toEqual(["3", "2", "1"]);
    expect(tiles[0]).toHaveClass("latest");
    expect(within(tiles[0] as HTMLElement).getByText("latest")).toBeInTheDocument();
    expect(
      within(tiles[1] as HTMLElement).getByRole("link", { name: "Show comment 20 for shot2.png" }),
    ).toHaveAttribute("href", "#a-20");
    expect(within(tiles[2] as HTMLElement).queryByRole("link", { name: /Show comment/ })).toBeNull();
    expect(within(tiles[0] as HTMLElement).getByRole("button", { name: "Delete run.log" })).toBeInTheDocument();
    // each tile names its file on screen too (touch has no hover)
    expect(tiles.map((t) => t.querySelector(".kb-tile-name")?.textContent)).toEqual([
      "run.log",
      "shot2.png",
      "shot1.png",
    ]);
  });

  it("with the details hidden: the events of files no comment shows stay, with their miniature; others go", async () => {
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Hide details" }));
    const ev = document.getElementById("a-10");
    expect(ev).not.toBeNull();
    expect(within(ev as HTMLElement).getByRole("button", { name: "Open shot1.png" })).toBeInTheDocument();
    expect(document.getElementById("a-30")).not.toBeNull(); // run.log: in no comment either
    expect(document.getElementById("a-11")).toBeNull(); // a plain event: hidden
    expect(document.getElementById("a-20")).not.toBeNull(); // the comment
  });

  it("a picture opens the lightbox with Download and Delete; Delete asks, then deletes that file and closes", async () => {
    renderDialog();
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(within(row).getByRole("button", { name: "Open shot2.png" }));
    const box = screen.getByRole("dialog", { name: "shot2.png" });
    expect(within(box).getByRole("link", { name: /Download/ })).toHaveAttribute("href", "/api/attachments/2/download");
    fireEvent.click(within(box).getByRole("button", { name: "Delete" }));
    expect(deleted).toEqual([]); // asked first
    // shot2.png is shown by comment 20: the confirm says that comment keeps a broken link
    expect(within(box).getByText(/^Delete\? comment #20 keeps a broken link/)).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(deleted).toEqual([2]));
    expect(screen.queryByRole("dialog", { name: "shot2.png" })).toBeNull();
  });

  it("the lightbox steps through the card's pictures and videos, newest first: arrows, ← / →, a swipe; files are skipped", async () => {
    const clip = file(4, "2026-11-18T13:00:00Z", {
      filename: "run.webm",
      content_type: "video/webm",
      image: false,
      video: true,
    });
    renderDialog([...files, clip]);
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(within(row).getByRole("button", { name: "Play run.webm" }));
    let box = screen.getByRole("dialog", { name: "run.webm" });
    expect(within(box).getByText("1 / 3")).toBeInTheDocument(); // run.webm, shot2, shot1 — run.log is no picture
    expect(within(box).getByRole("button", { name: "Previous" })).toBeDisabled();
    // ← / → inside the player seek the video: never a step
    fireEvent.keyDown(box.querySelector("video")!, { key: "ArrowRight" });
    expect(screen.getByRole("dialog", { name: "run.webm" })).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Next" }));
    box = screen.getByRole("dialog", { name: "shot2.png" });
    expect(within(box).getByText("2 / 3")).toBeInTheDocument();
    expect(within(box).getByRole("img", { name: "shot2.png" })).toHaveAttribute("src", "/api/attachments/2");
    // → from anywhere in the dialog; the last one reached: Next dimmed, the focus handed to Close (Esc still works)
    const next = within(box).getByRole("button", { name: "Next" });
    next.focus();
    fireEvent.keyDown(next, { key: "ArrowRight" });
    box = screen.getByRole("dialog", { name: "shot1.png" });
    expect(within(box).getByText("3 / 3")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Next" })).toBeDisabled();
    expect(document.activeElement).toBe(within(box).getByRole("button", { name: "Close picture" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" }); // past the last: stays
    expect(screen.getByRole("dialog", { name: "shot1.png" })).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    box = screen.getByRole("dialog", { name: "shot2.png" });
    // a swipe to the right shows the newer one
    fireEvent.touchStart(box, { touches: [{ clientX: 100 }] });
    fireEvent.touchEnd(box, { changedTouches: [{ clientX: 220 }] });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "run.webm" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "run.webm" })).toBeNull();
  });

  it("a card's only picture opens alone: no arrows, no count", async () => {
    renderDialog([files[0]!, files[2]!]);
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(within(row).getByRole("button", { name: "Open shot1.png" }));
    const box = screen.getByRole("dialog", { name: "shot1.png" });
    expect(within(box).queryByRole("button", { name: "Next" })).toBeNull();
    expect(within(box).queryByRole("button", { name: "Previous" })).toBeNull();
    expect(within(box).queryByText(/\d+ \/ \d+/)).toBeNull();
  });

  it("a swipe that starts on the video player or the caption never steps (it is the player's scrub, a button's tap)", async () => {
    const clip = file(4, "2026-11-18T13:00:00Z", {
      filename: "run.webm",
      content_type: "video/webm",
      image: false,
      video: true,
    });
    renderDialog([...files, clip]);
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(within(row).getByRole("button", { name: "Play run.webm" }));
    const box = screen.getByRole("dialog", { name: "run.webm" });
    for (const el of [box.querySelector("video")!, box.querySelector("figcaption")!]) {
      fireEvent.touchStart(el, { touches: [{ clientX: 220 }] });
      fireEvent.touchEnd(el, { changedTouches: [{ clientX: 60 }] });
      expect(screen.getByRole("dialog", { name: "run.webm" })).toBeInTheDocument();
    }
  });

  it("a picture in a comment that is no attachment of this card opens alone: no arrows, no count", async () => {
    const elsewhere: Activity = {
      id: 40,
      at: "2026-11-18T13:00:00Z",
      kind: "comment",
      author: "agent-1",
      body: "![elsewhere.png](/api/attachments/99)",
      body_html:
        '<p><a class="kb-att-img" href="/api/attachments/99" data-attachment="99"><img src="/api/attachments/99" alt="elsewhere.png"></a></p>',
    };
    renderDialog(files, [...activity, elsewhere]);
    await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(await screen.findByRole("img", { name: "elsewhere.png" }));
    const box = screen.getByRole("dialog", { name: "elsewhere.png" });
    expect(within(box).queryByRole("button", { name: "Next" })).toBeNull();
    expect(within(box).queryByRole("button", { name: "Previous" })).toBeNull();
    expect(within(box).queryByText(/\d+ \/ \d+/)).toBeNull();
  });

  it("a tile's comment link brings the comment into view: centred, top-aligned when tall, re-aligned while pictures load", async () => {
    const calls: { id: string; block?: ScrollLogicalPosition; behavior?: ScrollBehavior }[] = [];
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Element.prototype.scrollIntoView = function (this: Element, o?: boolean | ScrollIntoViewOptions) {
      const opts = typeof o === "object" ? o : {};
      calls.push({ id: this.id, block: opts.block, behavior: opts.behavior });
    };
    // every observer by what it watches: the comment list's is the jump's re-align
    const watching = new Map<Element, () => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private els: Element[] = [];
        constructor(private cb: () => void) {}
        observe(el: Element) {
          this.els.push(el);
          watching.set(el, this.cb);
        }
        disconnect() {
          for (const e of this.els) if (watching.get(e) === this.cb) watching.delete(e);
        }
        unobserve() {}
      },
    );
    const resized = () => watching.get(document.getElementById("a-20")!.parentElement!)?.();
    try {
      renderDialog();
      const link = await screen.findByRole("link", { name: "Show comment 20 for shot2.png" });
      fireEvent.click(link);
      await waitFor(() => expect(calls.filter((c) => c.id === "a-20")).toHaveLength(1));
      expect(calls.at(-1)).toEqual({ id: "a-20", block: "center", behavior: "instant" }); // instant, centred
      expect(document.activeElement).toBe(document.getElementById("a-20")); // focused: a screen reader hears it
      // the comment is now taller than its box (jsdom's box: the window), its pictures loaded: top-aligned, again
      const el = document.getElementById("a-20")!;
      el.getBoundingClientRect = () => ({ height: window.innerHeight }) as DOMRect;
      act(() => resized());
      expect(calls.at(-1)).toEqual({ id: "a-20", block: "start", behavior: "instant" });
      // the reader scrolls: no more re-aligning
      fireEvent.wheel(window);
      act(() => resized());
      expect(calls.filter((c) => c.id === "a-20")).toHaveLength(2);
    } finally {
      if (original) Object.defineProperty(Element.prototype, "scrollIntoView", original);
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });
});

// card 646: a handoff's screenshots ARE the card's attachments — shown once, in Attachments; the handoff panel
// carries only their count, a button that brings the Attachments list into view
describe("the handoff panel and the attachments", () => {
  function handoffApi(): KanbanApi {
    const handed = {
      ...theCard,
      column: "human_check",
      handoff: "2026-11-18T13:00:00Z",
      handoff_by: "agent-1",
      pr_url: "https://github.com/g/r/pull/5",
      ci_url: "https://ci.example/job/5",
      ui_change: true,
      qa_html: "<p>open the board</p>",
    } as Card;
    const cardData: CardData = {
      card: { ...handed, attachments: files, description: "", description_html: "", checklists: [] },
      activity,
      pings: [],
      links: [],
    };
    const data = boardData(coding, [handed]);
    const known: Partial<KanbanApi> = {
      board: () => Promise.resolve(data),
      boardRev: () => Promise.resolve("r1"),
      card: () => Promise.resolve(cardData),
      cardRev: () => Promise.resolve("c1"),
      markdownPreview: () => Promise.resolve("<p>preview</p>"),
    };
    return new Proxy({} as KanbanApi, {
      get: (_t, k: string) => (known as Record<string, unknown>)[k] ?? (() => Promise.resolve({})),
    });
  }

  it("shows no picture in the handoff, only the count, which jumps to Attachments", async () => {
    const scrolled: Element[] = [];
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      render(
        <Board
          api={handoffApi()}
          me="me"
          slug="g/r"
          view={{ card: 7, panel: null, archived: false }}
          onView={() => {}}
        />,
      );
      const panel = await screen.findByRole("region", { name: "Human Check handoff" });
      expect(within(panel).queryAllByRole("img")).toHaveLength(0);
      expect(panel.querySelector(".kb-handoff-shots")).toBeNull();
      const row = screen.getByRole("list", { name: "Attachments, newest first" });
      expect(within(row).getByRole("button", { name: "Open shot1.png" })).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole("button", { name: "UI change · 2 screenshots in Attachments ↓" }));
      expect(scrolled).toEqual([row]);
    } finally {
      if (original) Object.defineProperty(Element.prototype, "scrollIntoView", original);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});

// an SVG is a picture like a PNG — an <img> only — but no screenshot proof for a UI-change handoff
describe("an SVG attachment", () => {
  const svg = file(5, "2026-11-18T14:00:00Z", {
    filename: "bench.svg",
    content_type: "image/svg+xml",
    markdown: "![bench.svg](/api/attachments/5)",
  });
  const chipEvent: Activity = {
    id: 40,
    at: "2026-11-18T14:00:00Z",
    kind: "comment",
    author: "agent-1",
    body: "[bench.svg](/api/attachments/5/download) [run.log](/api/attachments/3/download)",
    body_html:
      '<p><a class="kb-file-chip" href="/api/attachments/5/download" data-attachment="5" download>bench.svg</a> ' +
      '<a class="kb-file-chip" href="/api/attachments/3/download" data-attachment="3" download>run.log</a></p>',
  };

  it("its tile is an <img> that opens the lightbox; both images carry the SVG class", async () => {
    renderDialog([...files, svg], [...activity, chipEvent]);
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    const tile = within(row).getByRole("button", { name: "Open bench.svg" });
    expect(tile.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/5");
    expect(tile.querySelector("img")).toHaveClass("kb-svg");
    fireEvent.click(tile);
    const img = document.querySelector<HTMLImageElement>(".kb-lightbox img")!;
    expect([img.getAttribute("src"), img.classList.contains("kb-svg")]).toEqual(["/api/attachments/5", true]);
    expect(document.querySelector(".kb-lightbox object, .kb-lightbox iframe, .kb-lightbox embed")).toBeNull();
  });

  it("a PNG's images carry no SVG class", async () => {
    renderDialog([...files, svg]);
    const row = await screen.findByRole("list", { name: "Attachments, newest first" });
    fireEvent.click(within(row).getByRole("button", { name: "Open shot2.png" }));
    expect(document.querySelector(".kb-lightbox img")).not.toHaveClass("kb-svg");
    expect(within(row).getByRole("button", { name: "Open shot2.png" }).querySelector("img")).not.toHaveClass("kb-svg");
  });

  it("its file chip in a comment opens the lightbox; a modifier click keeps the link; a text chip still downloads", async () => {
    renderDialog([...files, svg], [...activity, chipEvent]);
    const chip = await screen.findByText("bench.svg", { selector: "a.kb-file-chip" });
    expect(fireEvent.click(chip, { ctrlKey: true })).toBe(true); // not prevented: the browser follows the link
    expect(document.querySelector(".kb-lightbox")).toBeNull();
    expect(fireEvent.click(chip, { metaKey: true })).toBe(true);
    expect(document.querySelector(".kb-lightbox")).toBeNull();
    expect(fireEvent.click(await screen.findByText("run.log", { selector: "a.kb-file-chip" }))).toBe(true);
    expect(document.querySelector(".kb-lightbox")).toBeNull();
    expect(fireEvent.click(chip)).toBe(false); // prevented: the lightbox opens instead
    expect(document.querySelector(".kb-lightbox img")?.getAttribute("src")).toBe("/api/attachments/5");
  });

  it("its picture in a comment gets the SVG class (a viewBox-only SVG has no width of its own); a PNG's does not", async () => {
    const pics: Activity = {
      id: 41,
      at: "2026-11-18T14:00:00Z",
      kind: "comment",
      author: "agent-1",
      body: "x",
      body_html:
        '<p><a class="kb-att-img" href="/api/attachments/5" data-attachment="5"><img src="/api/attachments/5" alt="bench.svg" loading="lazy" /></a>' +
        '<a class="kb-att-img" href="/api/attachments/2" data-attachment="2"><img src="/api/attachments/2" alt="shot2.png" loading="lazy" /></a></p>',
    };
    renderDialog([...files, svg], [...activity, pics]);
    await screen.findByRole("list", { name: "Attachments, newest first" });
    const imgs = [...document.querySelectorAll<HTMLImageElement>(".kb-md-body a.kb-att-img img")];
    expect(imgs.map((i) => [i.getAttribute("alt"), i.classList.contains("kb-svg")])).toEqual([
      ["bench.svg", true],
      ["shot2.png", false],
    ]);
  });

  // the three places the dialog renders server markdown with pictures: description, question / answer, comment
  const pics =
    '<p><a class="kb-att-img" href="/api/attachments/5" data-attachment="5"><img src="/api/attachments/5" alt="bench.svg" loading="lazy" /></a>' +
    '<a class="kb-att-img" href="/api/attachments/2" data-attachment="2"><img src="/api/attachments/2" alt="shot2.png" loading="lazy" /></a></p>';
  const withPics = (description_html: string, events: Activity[]) => {
    const cardData: CardData = {
      card: { ...theCard, attachments: [...files, svg], description: "x", description_html, checklists: [] },
      activity: events,
      pings: [],
      links: [],
    };
    const known: Partial<KanbanApi> = {
      board: () => Promise.resolve(boardData(coding, [theCard])),
      boardRev: () => Promise.resolve("r1"),
      card: () => Promise.resolve(cardData),
      cardRev: () => Promise.resolve("c1"),
    };
    const api = new Proxy({} as KanbanApi, {
      get: (_t, k: string) => (known as Record<string, unknown>)[k] ?? (() => Promise.resolve({})),
    });
    render(<Board api={api} me="me" slug="g/r" view={{ card: 7, panel: null, archived: false }} onView={() => {}} />);
  };
  const classes = () =>
    [...document.querySelectorAll<HTMLImageElement>(".kb-md-body a.kb-att-img img")].map((i) => [
      i.getAttribute("alt"),
      i.classList.contains("kb-svg"),
    ]);

  it("its picture in the card description gets the SVG class; a PNG's does not", async () => {
    withPics(pics, []);
    await screen.findByRole("list", { name: "Attachments, newest first" });
    expect(classes()).toEqual([
      ["bench.svg", true],
      ["shot2.png", false],
    ]);
  });

  it("its picture in a question or an answer gets the SVG class; a PNG's does not", async () => {
    const q: Activity = {
      id: 42,
      at: "2026-11-18T14:00:00Z",
      kind: "question",
      author: "agent-1",
      body: "x",
      body_html: pics,
    };
    withPics("", [q]);
    await screen.findByRole("list", { name: "Attachments, newest first" });
    expect(classes()).toEqual([
      ["bench.svg", true],
      ["shot2.png", false],
    ]);
  });

  it("its picture in the open question (the operator's question box) gets the SVG class; a PNG's does not", async () => {
    const asked = {
      ...theCard,
      needs_operator: true,
      question: "q",
      question_html: pics,
      asked_by: "agent-1",
      asked: "2026-11-18T13:00:00Z",
    } as Card;
    const cardData: CardData = {
      card: { ...asked, attachments: [...files, svg], description: "", description_html: "", checklists: [] },
      activity: [],
      pings: [],
      links: [],
    };
    const known: Partial<KanbanApi> = {
      board: () => Promise.resolve(boardData(coding, [asked])),
      boardRev: () => Promise.resolve("r1"),
      card: () => Promise.resolve(cardData),
      cardRev: () => Promise.resolve("c1"),
    };
    const api = new Proxy({} as KanbanApi, {
      get: (_t, k: string) => (known as Record<string, unknown>)[k] ?? (() => Promise.resolve({})),
    });
    render(<Board api={api} me="me" slug="g/r" view={{ card: 7, panel: null, archived: false }} onView={() => {}} />);
    const box = await screen.findByRole("region", { name: "Question for you" });
    expect(
      [...box.querySelectorAll<HTMLImageElement>("a.kb-att-img img")].map((i) => [
        i.getAttribute("alt"),
        i.classList.contains("kb-svg"),
      ]),
    ).toEqual([
      ["bench.svg", true],
      ["shot2.png", false],
    ]);
  });

  it("is no screenshot of a UI-change handoff", async () => {
    const handed = {
      ...theCard,
      column: "human_check",
      handoff: "2026-11-18T13:00:00Z",
      handoff_by: "agent-1",
      pr_url: "https://github.com/g/r/pull/5",
      ci_url: "https://ci.example/job/5",
      ui_change: true,
      qa_html: "<p>x</p>",
    } as Card;
    const cardData: CardData = {
      card: { ...handed, attachments: [svg], description: "", description_html: "", checklists: [] },
      activity: [],
      pings: [],
      links: [],
    };
    const known: Partial<KanbanApi> = {
      board: () => Promise.resolve(boardData(coding, [handed])),
      boardRev: () => Promise.resolve("r1"),
      card: () => Promise.resolve(cardData),
      cardRev: () => Promise.resolve("c1"),
    };
    const api = new Proxy({} as KanbanApi, {
      get: (_t, k: string) => (known as Record<string, unknown>)[k] ?? (() => Promise.resolve({})),
    });
    render(<Board api={api} me="me" slug="g/r" view={{ card: 7, panel: null, archived: false }} onView={() => {}} />);
    await screen.findByRole("list", { name: "Attachments, newest first" });
    await screen.findByRole("region", { name: "Human Check handoff" });
    expect(document.querySelector(".kb-handoff-warn")).not.toBeNull();
    expect(screen.queryByText(/screenshots? in Attachments/)).toBeNull();
  });
});
