// Pure derivations for card 928: the tile's "Waits for" / "Blocks" rows, the badge that they replace, and the hold
// modal's candidates (the card's chain).
import type { Card, CardChain, CardRelation, ChainEntry } from "../types";

export const TILE_CHIPS = 3; // chips a tile shows per row; the rest is "+N" (opens the card)

export type TileRow = { shown: CardRelation[]; more: number };
export type TileRows = { waits: TileRow; blocks: TileRow };

// A finished parent is history, not a wait: the tile lists an unfinished parent and every card a block names (a
// finished one of those is shown ticked and muted).
export function tileRows(c: Pick<Card, "waits_for" | "blocks">): TileRows | null {
  const waits = (c.waits_for ?? []).filter((r) => !(r.via === "parent" && r.done));
  const blocks = c.blocks ?? [];
  if (waits.length === 0 && blocks.length === 0) return null;
  const row = (rs: CardRelation[]): TileRow => ({
    shown: rs.slice(0, TILE_CHIPS),
    more: Math.max(0, rs.length - TILE_CHIPS),
  });
  return { waits: row(waits), blocks: row(blocks) };
}

// the reason of a blocked_external card is shortened to "blocked" when its tile already shows the cards it names
export function reasonIsChips(c: Pick<Card, "waits_for">): boolean {
  return (c.waits_for ?? []).some((r) => r.via === "blocked");
}

// every card a tile's links point at, by kind of link: what the board highlights while the tile is hovered or focused
export function linkedIds(c: Pick<Card, "waits_for" | "blocks">): { waits: number[]; blocks: number[] } {
  return { waits: (c.waits_for ?? []).map((r) => r.id), blocks: (c.blocks ?? []).map((r) => r.id) };
}

export type HoldOffer = { dependents: ChainEntry[]; blockers: ChainEntry[] };

// The cards the hold modal lists besides the card itself: a hold offers the holdable ones, a release the ones on hold.
// null = nothing else to offer (the hold / release goes through at once).
export function holdOffer(chain: CardChain | undefined, release: boolean): HoldOffer | null {
  if (!chain) return null;
  const ok = (e: ChainEntry) => (release ? e.on_hold : e.holdable);
  const dependents = chain.dependents.filter(ok);
  const blockers = chain.blockers.filter(ok);
  return dependents.length + blockers.length > 0 ? { dependents, blockers } : null;
}
