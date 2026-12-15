import { readFileSync } from "node:fs";
import { join } from "node:path";

// Card 928: a tile's link chips shrink with the column (jsdom lays nothing out, so the rules are read from kanban.css):
// the title ends in an ellipsis, the chip never grows past the tile, the colours are tokens, the focus is visible.
const css = readFileSync(join(__dirname, "..", "src", "styles", "kanban.css"), "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

describe("the relation chips", () => {
  it("a chip is one line of the tile, never wider than it", () => {
    const chip = rule(".ak-root .kb-rel-chip");
    for (const d of [/width: 100%/, /min-width: 0/, /max-width: 100%/]) expect(chip).toMatch(d);
    const title = rule(".ak-root .kb-rel-title");
    for (const d of [/min-width: 0/, /overflow: hidden/, /text-overflow: ellipsis/, /white-space: nowrap/])
      expect(title).toMatch(d);
    expect(rule(".ak-root .kb-rel-row ul")).toMatch(/list-style: none/);
  });

  it("the hold modal scrolls its list inside and has no padding of its own (a click in the box is no backdrop click)", () => {
    expect(rule(".ak-root .kb-hold-modal")).toMatch(/padding: 0/);
    const box = rule(".ak-root .kb-hold-box");
    for (const d of [
      /max-height: min\(calc\(100vh - 32px\), 640px\)/,
      /grid-template-rows: auto minmax\(0, 1fr\) auto/,
    ])
      expect(box).toMatch(d);
    expect(rule(".ak-root .kb-hold-body")).toMatch(/overflow-y: auto/);
    expect(rule(".ak-root .kb-hold-foot")).toMatch(/border-top: 1px solid var\(--ak-line\)/); // the scroll cue
    expect(rule(".ak-root .kb-hold-body:focus-visible")).toMatch(/outline: 2px solid rgba\(var\(--ak-accent-rgb\)/);
  });

  it("the highlight rings differ by style, and every colour is a token", () => {
    expect(rule(".ak-root .kb-card.kb-lit-waits")).toMatch(/solid/);
    expect(rule(".ak-root .kb-card.kb-lit-blocks")).toMatch(/dashed/);
    // drawn inside the tile: the list clips an outline that stands out at the tile's sides
    expect(rule(".ak-root .kb-card.kb-lit-waits")).toMatch(/outline-offset: -2px/);
    expect(rule(".ak-root .kb-card.kb-lit-blocks")).toMatch(/outline-offset: -2px/);
    const from = css.indexOf("card 928: what a card waits for");
    const block = css.slice(from, css.indexOf("/* ── Launch bar", from));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(block).not.toMatch(/\brgba?\(\d/);
  });

  it("a focused chip shows an outline", () => {
    expect(css).toMatch(/\.kb-rel-chip:focus-visible[^{]*\{[^}]*outline: 2px solid/);
  });
});
