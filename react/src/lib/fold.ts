// Which lists are folded into narrow strips (card 709): the viewer's COLUMN MODE decides the default, the viewer's
// clicks the rest. Pure: Board.tsx keeps the stored values (localStorage, per viewer) and asks here.
//
//   open       every column open; a list menu's Collapse folds one (`kb-collapsed:<slug>`: the folded keys)
//   click      a column of a quiet type (parked, done, cancelled: ColumnTypes `quiet`) starts folded; a click opens it,
//              Collapse folds any (`kb-fold:<slug>`: {column: folded}; nothing stored = the type's default)
//   accordion  one column open at a time, every other folded; opening a strip folds the open one (`kb-open:<slug>`:
//              the open key, "" = none; nothing stored = the first column that is not quiet)
import type { ColumnKey, ColumnType, ColumnTypeKey } from "../types";

export const FOLD_MODES = ["open", "click", "accordion"] as const;
export type FoldMode = (typeof FOLD_MODES)[number];

export type FoldState = {
  collapsed: ColumnKey[]; // mode open
  fold: Record<ColumnKey, boolean>; // mode click
  open: ColumnKey | null; // mode accordion: null = nothing stored
};

type Col = { key: ColumnKey; type: ColumnTypeKey };

export const isFoldMode = (v: unknown): v is FoldMode => (FOLD_MODES as readonly unknown[]).includes(v);

function quietOf(types: ColumnType[]): (t: ColumnTypeKey) => boolean {
  return (t) => {
    const type = types.find((x) => x.key === t);
    if (!type) throw new Error(`kanban: column type "${t}" is not in the board's types`);
    return type.quiet;
  };
}

// the accordion's open column: the stored one while the board still has it ("" = every list folded), else the first
// column that is not quiet, else the first column
export function accordionOpen(cols: Col[], types: ColumnType[], stored: ColumnKey | null): ColumnKey | null {
  if (stored === "") return null;
  if (stored !== null && cols.some((c) => c.key === stored)) return stored;
  const quiet = quietOf(types);
  return (cols.find((c) => !quiet(c.type)) ?? cols[0])?.key ?? null;
}

export function foldedKeys(mode: FoldMode, cols: Col[], types: ColumnType[], s: FoldState): ColumnKey[] {
  if (mode === "open") return cols.filter((c) => s.collapsed.includes(c.key)).map((c) => c.key);
  if (mode === "click") {
    const quiet = quietOf(types);
    return cols.filter((c) => s.fold[c.key] ?? quiet(c.type)).map((c) => c.key);
  }
  const open = accordionOpen(cols, types, s.open);
  return cols.filter((c) => c.key !== open).map((c) => c.key);
}

// the state after the viewer folds (fold = true) or opens one list, in that mode
export function setFolded(
  mode: FoldMode,
  cols: Col[],
  types: ColumnType[],
  s: FoldState,
  key: ColumnKey,
  fold: boolean,
): FoldState {
  if (mode === "open")
    return {
      ...s,
      collapsed: fold ? [...s.collapsed.filter((k) => k !== key), key] : s.collapsed.filter((k) => k !== key),
    };
  if (mode === "click") return { ...s, fold: { ...s.fold, [key]: fold } };
  if (fold) return accordionOpen(cols, types, s.open) === key ? { ...s, open: "" } : s;
  return { ...s, open: key };
}

// the stored mode, from the RAW localStorage text: nothing stored (null) = "open" (the board as it always was); the JSON
// of one of the three = that one; anything else — text that is not JSON, JSON that is no mode — is NOT read as a mode:
// `bad` names it, the board shows no mode chosen and says so until the viewer picks one; never a substitute the code
// picks (card 709)
export type StoredFoldMode = { mode: FoldMode; bad: null } | { mode: null; bad: string };
export function readFoldMode(raw: string | null): StoredFoldMode {
  if (raw === null) return { mode: "open", bad: null };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { mode: null, bad: raw };
  }
  return isFoldMode(v) ? { mode: v, bad: null } : { mode: null, bad: raw };
}

// what the mode's own choice is stored under, per board: [localStorage key, value]
export function foldStore(mode: FoldMode, slug: string, s: FoldState): [string, unknown] {
  if (mode === "open") return [`kb-collapsed:${slug}`, s.collapsed];
  if (mode === "click") return [`kb-fold:${slug}`, s.fold];
  return [`kb-open:${slug}`, s.open];
}
