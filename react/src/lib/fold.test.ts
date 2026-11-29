import { describe, expect, it } from "vitest";
import type { ColumnType, ColumnTypeKey } from "../types";
import { accordionOpen, foldStore, foldedKeys, isFoldMode, setFolded, readFoldMode, type FoldState } from "./fold";

// the types as the server sends them, only `quiet` matters here (src/ tests travel with a host's vendored copy: no
// test/fixtures import)
const type = (key: ColumnTypeKey, quiet: boolean): ColumnType => ({
  key,
  label: key,
  summary: key,
  hide_after_hours: 72,
  waiting: false,
  listened: false,
  operator_only: false,
  operator_exit: false,
  agent_no_create: false,
  finishes: false,
  terminal: false,
  singleton: false,
  quiet,
});
const TYPES: ColumnType[] = [
  type("parked", true),
  type("queued", false),
  type("working", false),
  type("review", false),
  type("gate", false),
  type("done", true),
  type("cancelled", true),
];

const cols = [
  { key: "backlog", type: "parked" as const },
  { key: "todo", type: "queued" as const },
  { key: "doing", type: "working" as const },
  { key: "hr", type: "gate" as const },
  { key: "done", type: "done" as const },
  { key: "cancelled", type: "cancelled" as const },
];
const none: FoldState = { collapsed: [], fold: {}, open: null };

describe("column modes", () => {
  it("open: every column open until the viewer collapses one", () => {
    expect(foldedKeys("open", cols, TYPES, none)).toEqual([]);
    const s = setFolded("open", cols, TYPES, none, "doing", true);
    expect(foldedKeys("open", cols, TYPES, s)).toEqual(["doing"]);
    expect(foldedKeys("open", cols, TYPES, setFolded("open", cols, TYPES, s, "doing", false))).toEqual([]);
  });

  it("open: a stored key the board no longer has folds nothing", () => {
    expect(foldedKeys("open", cols, TYPES, { ...none, collapsed: ["gone"] })).toEqual([]);
  });

  it("click: the quiet types start folded, a click opens one, the choice is kept per column", () => {
    expect(foldedKeys("click", cols, TYPES, none)).toEqual(["backlog", "done", "cancelled"]);
    const s = setFolded("click", cols, TYPES, none, "done", false);
    expect(foldedKeys("click", cols, TYPES, s)).toEqual(["backlog", "cancelled"]);
    const t = setFolded("click", cols, TYPES, s, "doing", true);
    expect(foldedKeys("click", cols, TYPES, t)).toEqual(["backlog", "doing", "cancelled"]);
    expect(t.fold).toEqual({ done: false, doing: true });
  });

  it("accordion: one column open — the first that is not quiet by default; opening another folds it", () => {
    expect(foldedKeys("accordion", cols, TYPES, none)).toEqual(["backlog", "doing", "hr", "done", "cancelled"]);
    const s = setFolded("accordion", cols, TYPES, none, "done", false);
    expect(foldedKeys("accordion", cols, TYPES, s)).toEqual(["backlog", "todo", "doing", "hr", "cancelled"]);
    // folding the open one folds every list; folding a strip changes nothing
    expect(setFolded("accordion", cols, TYPES, s, "doing", true)).toBe(s);
    const all = setFolded("accordion", cols, TYPES, s, "done", true);
    expect(foldedKeys("accordion", cols, TYPES, all)).toEqual(cols.map((c) => c.key));
  });

  it("accordion: a stored column the board lost opens the default one; a board of quiet columns opens its first", () => {
    expect(accordionOpen(cols, TYPES, "gone")).toBe("todo");
    expect(accordionOpen([cols[0]!, cols[4]!], TYPES, null)).toBe("backlog");
    expect(accordionOpen([], TYPES, null)).toBeNull();
  });

  it("the three modes switch on the same stored choices: each keeps its own", () => {
    const s: FoldState = { collapsed: ["todo"], fold: { backlog: false }, open: "hr" };
    expect(foldedKeys("open", cols, TYPES, s)).toEqual(["todo"]);
    expect(foldedKeys("click", cols, TYPES, s)).toEqual(["done", "cancelled"]);
    expect(foldedKeys("accordion", cols, TYPES, s)).toEqual(["backlog", "todo", "doing", "done", "cancelled"]);
  });

  it("an unknown column type throws, never a guess", () => {
    expect(() => foldedKeys("click", [{ key: "x", type: "nope" as never }], TYPES, none)).toThrow(
      /not in the board's types/,
    );
  });

  it("isFoldMode accepts only the three modes", () => {
    expect(["open", "click", "accordion", "x", null].map(isFoldMode)).toEqual([true, true, true, false, false]);
  });

  it("readFoldMode: nothing stored = all open; stored text that is not a mode's JSON is named, never read as one", () => {
    expect(readFoldMode(null)).toEqual({ mode: "open", bad: null });
    expect(readFoldMode('"click"')).toEqual({ mode: "click", bad: null });
    expect(readFoldMode('"accordion"')).toEqual({ mode: "accordion", bad: null });
    // JSON that is no mode
    expect(readFoldMode('"x"')).toEqual({ mode: null, bad: '"x"' });
    expect(readFoldMode("42")).toEqual({ mode: null, bad: "42" });
    expect(readFoldMode('{"mode":"click"}')).toEqual({ mode: null, bad: '{"mode":"click"}' });
    // text that is not JSON at all — even a mode's bare name, or nothing
    expect(readFoldMode("sideways")).toEqual({ mode: null, bad: "sideways" });
    expect(readFoldMode("accordion")).toEqual({ mode: null, bad: "accordion" });
    expect(readFoldMode("")).toEqual({ mode: null, bad: "" });
  });

  it("foldStore: each mode stores only its own choice, per board", () => {
    const s: FoldState = { collapsed: ["a"], fold: { b: true }, open: "c" };
    expect(foldStore("open", "g/r", s)).toEqual(["kb-collapsed:g/r", ["a"]]);
    expect(foldStore("click", "g/r", s)).toEqual(["kb-fold:g/r", { b: true }]);
    expect(foldStore("accordion", "g/r", s)).toEqual(["kb-open:g/r", "c"]);
  });
});
