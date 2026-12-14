import { describe, expect, it } from "vitest";
import {
  activityAnchor,
  activityAnchorId,
  acknowledgeOffer,
  approvedQueueText,
  cardFaceClass,
  carriedOnText,
  jumpNeedsDetails,
  dictatedCard,
  splitCard,
  TITLE_MAX,
} from "./card";

describe("splitCard", () => {
  it("keeps a short line as the title", () => {
    expect(splitCard("  Fix radar tiles ")).toEqual({
      title: "Fix radar tiles",
      description: "",
    });
  });
  it("uses the first line as title and the rest as description", () => {
    expect(splitCard("Deploy shop\nthat deploys to shop.example.com (shop branch)\nthen smoke")).toEqual({
      title: "Deploy shop",
      description: "that deploys to shop.example.com (shop branch)\nthen smoke",
    });
  });
  it("cuts a long single line at its first sentence and keeps everything in the description", () => {
    const t =
      "Set up the Jenkins pipeline. It runs on every push to the shop branch that deploys to shop.example.com and posts the status back to GitHub so reviewers see it.";
    const r = splitCard(t);
    expect(r.title).toBe("Set up the Jenkins pipeline.");
    expect(r.description).toBe(t);
  });
  it("cuts a long line without sentences at a word boundary under the server limit", () => {
    const t = "word ".repeat(80).trim();
    const r = splitCard(t);
    expect(r.title.endsWith("…")).toBe(true);
    expect(r.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(r.description).toBe(t);
  });
});

describe("activity anchors", () => {
  it("reads only #a-<id> hrefs", () => {
    expect(activityAnchor("#a-148")).toBe(148);
    expect(activityAnchor("#a-x")).toBeNull();
    expect(activityAnchor("/projects/o/r?tab=board&card=10")).toBeNull();
    expect(activityAnchor("https://github.com/o/r/pull/148")).toBeNull();
    expect(activityAnchor(null)).toBeNull();
    expect(activityAnchorId(148)).toBe("a-148");
  });
  it("switches details on only for a hidden event on this card", () => {
    const act = [
      { id: 148, kind: "comment" },
      { id: 117, kind: "move" },
      { id: 120, kind: "handoff" },
    ];
    expect(jumpNeedsDetails(act, 120, false)).toBe(true);
    expect(jumpNeedsDetails(act, 148, false)).toBe(false);
    expect(jumpNeedsDetails(act, 117, false)).toBe(true);
    expect(jumpNeedsDetails(act, 117, true)).toBe(false);
    expect(jumpNeedsDetails(act, 999, false)).toBeNull();
  });
});

describe("cardFaceClass", () => {
  const idle = { dragging: false, busy: false, working: false };
  it("highlights a card only when the server says it waits for the operator", () => {
    expect(cardFaceClass({ id: 1, waiting: true }, idle)).toBe("kb-card needs-you");
    expect(cardFaceClass({ id: 1, waiting: false }, idle)).toBe("kb-card");
  });
  it("throws on an undecorated card instead of reading it as not waiting", () => {
    expect(() => cardFaceClass({ id: 7, waiting: null }, idle)).toThrow("card 7: no waiting on its face");
    expect(() => cardFaceClass({ id: 8 }, idle)).toThrow("card 8: no waiting on its face");
  });
  it("keeps the other states", () => {
    expect(cardFaceClass({ id: 1, waiting: true, cover: "red" }, { dragging: true, busy: true, working: false })).toBe(
      "kb-card dragging busy has-cover needs-you",
    );
  });
  it("glows a card whose owner session works, unless it needs the operator (needs-you wins)", () => {
    const working = { ...idle, working: true };
    expect(cardFaceClass({ id: 1, waiting: false }, working)).toBe("kb-card agent-working");
    expect(cardFaceClass({ id: 1, waiting: true }, working)).toBe("kb-card needs-you");
    expect(cardFaceClass({ id: 1, waiting: false }, idle)).toBe("kb-card");
  });
});

// a waiting card the operator acknowledged keeps its column and stops counting as waiting for them
describe("an acknowledged card's face", () => {
  const idle = { dragging: false, busy: false, working: false };
  it("is marked acknowledged and never needs-you (the server said waiting: false)", () => {
    const at = { at: "2026-12-13T10:00:00Z", by: "op" };
    expect(cardFaceClass({ id: 1, waiting: false, acknowledged: at }, idle)).toBe("kb-card acknowledged");
    expect(cardFaceClass({ id: 1, waiting: false, acknowledged: null }, idle)).toBe("kb-card");
  });
  it("a question that still waits wins over the mark", () => {
    const at = { at: "2026-12-13T10:00:00Z", by: "op" };
    expect(cardFaceClass({ id: 1, waiting: true, acknowledged: at }, idle)).toBe("kb-card needs-you");
  });
});

describe("acknowledgeOffer (the dialog's side button)", () => {
  const gates = ["human_check", "ready"];
  const base = { column: "human_check", waiting: true, needs_operator: false, archived: null, on_hold: null };
  const at = { at: "2026-12-13T10:00:00Z", by: "op" };
  it("offers Acknowledge on a card waiting in a waiting column", () => {
    expect(acknowledgeOffer(base, gates, true)).toBe("acknowledge");
  });
  it("offers Undo on an acknowledged card, whatever it became since", () => {
    expect(acknowledgeOffer({ ...base, waiting: false, acknowledged: at }, gates, true)).toBe("undo");
    expect(acknowledgeOffer({ ...base, column: "doing", acknowledged: at }, gates, true)).toBe("undo");
  });
  it("offers nothing: no port, not waiting, outside a waiting column, a question open, archived, on hold", () => {
    expect(acknowledgeOffer(base, gates, false)).toBeNull();
    expect(acknowledgeOffer({ ...base, waiting: false }, gates, true)).toBeNull();
    expect(acknowledgeOffer({ ...base, column: "doing" }, gates, true)).toBeNull();
    expect(acknowledgeOffer({ ...base, column: "subtickets", waiting: false }, gates, true)).toBeNull();
    expect(acknowledgeOffer({ ...base, needs_operator: true }, gates, true)).toBeNull();
    expect(acknowledgeOffer({ ...base, archived: "2026-12-01T00:00:00Z" }, gates, true)).toBeNull();
    expect(acknowledgeOffer({ ...base, on_hold: at }, gates, true)).toBeNull();
  });
});

// an approved gate card its agent carries on — never "needs you", its badge names who and where next
describe("carriedOnText", () => {
  it("names the owner and the merge on a final step", () => {
    expect(
      carriedOnText({ id: 1, owner_session: "shop_lead" }, { next_column: "done", next_label: "Done", final: true }),
    ).toBe("approved · shop_lead merging");
  });
  it("names the next column otherwise", () => {
    expect(
      carriedOnText(
        { id: 1, owner_session: "shop_lead" },
        { next_column: "deploy", next_label: "Deploy check", final: false },
      ),
    ).toBe("approved · shop_lead → Deploy check");
  });
  it("throws on a card nobody owns: the server never carries one on", () => {
    expect(() =>
      carriedOnText({ id: 7, owner_session: null }, { next_column: "done", next_label: "Done", final: true }),
    ).toThrow(/: carried_on without an owner session$/);
  });
});

// the approved queue on a card face — only while it shares its column with other approved cards
describe("approvedQueueText", () => {
  it("shows the position and names the cards ahead with their priority", () => {
    expect(
      approvedQueueText({
        column: "awaiting_merge",
        position: 2,
        of: 3,
        ahead: [{ id: 12, priority: "high" }],
      }),
    ).toEqual({ text: "queue 2/3", title: "approved queue by priority: 2 of 3 — ahead: #12 (high)" });
  });
  it("says next for the head, and nothing for a card alone or not queued", () => {
    expect(approvedQueueText({ column: "m", position: 1, of: 2, ahead: [] })?.title).toBe(
      "approved queue by priority: 1 of 2 — next",
    );
    expect(approvedQueueText({ column: "m", position: 1, of: 1, ahead: [] })).toBeNull();
    expect(approvedQueueText(null)).toBeNull();
  });
});

// card 662: a dictated quick-add is created at once, the description holding every word heard
describe("dictatedCard", () => {
  it("repeats a short text as the description", () => {
    expect(dictatedCard("  Fix the login button \n")).toEqual({
      title: "Fix the login button",
      description: "Fix the login button",
    });
  });
  it("cuts a long text's title as splitCard does and keeps the whole text below", () => {
    const t =
      "The board header wraps on phones. It should stay on one line and scroll sideways like the columns already do on every narrow screen we test.";
    expect(dictatedCard(t)).toEqual({ title: "The board header wraps on phones.", description: t });
  });
  it("keeps every line of a multi-line text in the description", () => {
    expect(dictatedCard("Title\r\nmore words")).toEqual({ title: "Title", description: "Title\nmore words" });
  });
  it("gives nothing for a blank text", () => {
    expect(dictatedCard(" \n ")).toEqual({ title: "", description: "" });
  });
});
