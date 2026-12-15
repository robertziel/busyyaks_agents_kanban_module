import { describe, expect, it } from "vitest";
import { holdOffer, linkedIds, reasonIsChips, tileRows } from "../src/lib/relations";
import type { CardChain, CardRelation, ChainEntry } from "../src/types";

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

describe("tileRows", () => {
  it("is null without links", () => {
    expect(tileRows({})).toBeNull();
    expect(tileRows({ waits_for: [], blocks: [] })).toBeNull();
  });
  it("leaves a finished parent out and keeps a finished block target", () => {
    const rows = tileRows({
      waits_for: [rel(1, { done: true }), rel(2, { via: "blocked", done: true }), rel(3)],
      blocks: [],
    })!;
    expect(rows.waits.shown.map((r) => r.id)).toEqual([2, 3]);
  });
  it("shows three chips and counts the rest", () => {
    const rows = tileRows({ waits_for: [], blocks: [1, 2, 3, 4, 5].map((i) => rel(i)) })!;
    expect(rows.blocks.shown.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(rows.blocks.more).toBe(2);
    expect(rows.waits.shown).toEqual([]);
  });
});

describe("reasonIsChips / linkedIds", () => {
  it("is true only when a blocked reason names a card", () => {
    expect(reasonIsChips({ waits_for: [rel(1)] })).toBe(false);
    expect(reasonIsChips({ waits_for: [rel(1, { via: "blocked" })] })).toBe(true);
    expect(reasonIsChips({})).toBe(false);
  });
  it("lists the linked ids by kind", () => {
    expect(linkedIds({ waits_for: [rel(1)], blocks: [rel(2), rel(3)] })).toEqual({ waits: [1], blocks: [2, 3] });
  });
});

describe("holdOffer", () => {
  const chain: CardChain = {
    dependents: [entry(2), entry(3, { holdable: false, on_hold: true })],
    blockers: [entry(4, { holdable: false })],
  };
  it("offers the holdable cards for a hold", () => {
    expect(holdOffer(chain, false)).toEqual({ dependents: [entry(2)], blockers: [] });
  });
  it("offers the held cards for a release", () => {
    expect(holdOffer(chain, true)).toEqual({ dependents: [chain.dependents[1]], blockers: [] });
  });
  it("is null with nothing to offer", () => {
    expect(holdOffer({ dependents: [], blockers: [] }, false)).toBeNull();
    expect(holdOffer(undefined, false)).toBeNull();
    expect(holdOffer({ dependents: [entry(2, { holdable: false })], blockers: [] }, false)).toBeNull();
  });
});
