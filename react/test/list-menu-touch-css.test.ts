import { readFileSync } from "node:fs";
import { join } from "node:path";

// A list's ⋯ button is drawn 24 × 22px: under a finger. On a touch screen it answers on 32 × 32px through a box of
// its own that paints nothing; a mouse keeps the exact box. jsdom lays nothing out, so the rules are read from
// kanban.css — with the room the box may take: it stays inside its own list and short of what stands beside it.
const css = readFileSync(join(__dirname, "..", "src", "styles", "kanban.css"), "utf8");
const rule = (selector: string, from = 0) => {
  const at = css.indexOf(`${selector} {`, from);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};
const px = (text: string, property: string) => {
  const m = new RegExp(`${property}: ([^;]+);`).exec(text);
  expect(m, property).not.toBeNull();
  return m![1]!.split(" ").map((v) => parseFloat(v));
};

describe("a list's menu button on a touch screen", () => {
  const face = rule(".ak-root .kb-menu-btn");
  const touch = css.slice(css.indexOf("/* a list's menu button under a finger"));
  const block = touch.slice(touch.indexOf("@media (pointer: coarse) {"), touch.indexOf("\n}\n") + 2);

  it("keeps its drawn size; only a touch screen gets the larger box", () => {
    expect(px(face, "width")).toEqual([24]);
    expect(px(face, "height")).toEqual([22]);
    expect(block).toMatch(/^@media \(pointer: coarse\) \{/);
    // the one ::after of the button in the stylesheet is the one in that block
    expect(css.split(".kb-menu-btn::after")).toHaveLength(2);
    expect(block).toContain(".ak-root .kb-menu-btn::after {");
  });

  it("answers on 32 × 32px through a box of its own that paints nothing", () => {
    expect(block).toMatch(/\.ak-root \.kb-menu-btn \{\s*position: relative;\s*\}/);
    const box = block.slice(block.indexOf(".ak-root .kb-menu-btn::after {"));
    const own = box.slice(box.indexOf("{") + 1, box.indexOf("}"));
    expect(own.replace(/\s+/g, " ").trim()).toBe('content: ""; position: absolute; inset: -5px -4px;');
    const [y, x] = px(own, "inset") as [number, number];
    expect(24 - 2 * x).toBe(32);
    expect(22 - 2 * y).toBe(32);
  });

  it("stays inside its list and short of the count beside it", () => {
    const own = block.slice(block.indexOf(".ak-root .kb-menu-btn::after {"));
    const [y, x] = px(own, "inset").map((v) => -v) as [number, number];
    const [top, right, bottom] = px(rule(".ak-root .kb-col > header"), "padding") as [number, number, number];
    const [list] = px(rule(".ak-root .kb-col"), "padding") as [number];
    const [gap] = px(rule(".ak-root .kb-col > header"), "gap") as [number];
    expect(y).toBeLessThanOrEqual(top + list); // up: the header's and the list's own padding
    expect(y).toBeLessThanOrEqual(bottom); // down: the header's padding, never the first card
    expect(x).toBeLessThanOrEqual(right + list); // right: never the next list
    expect(x).toBeLessThanOrEqual(gap); // left: the gap to the count, which is not a control
  });
});
