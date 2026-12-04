// Things that come and go (the agents at work on a card): one that left stays in the list, marked `leaving`, until
// its exit animation ends — the caller's onAnimationEnd calls `gone(key)`. Under prefers-reduced-motion nothing
// lingers: it is gone at once.
import { useCallback, useState } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

export type Lingering<T> = { key: string; item: T; leaving: boolean };

// pure: the items now + what left since `prev` (kept in `leavers` until gone)
export function linger<T>(
  prev: readonly T[],
  leavers: Map<string, T>,
  items: readonly T[],
  keyOf: (t: T) => string,
  instant: boolean,
): Lingering<T>[] {
  const here = new Set(items.map(keyOf));
  if (instant) leavers.clear();
  else for (const p of prev) if (!here.has(keyOf(p))) leavers.set(keyOf(p), p);
  for (const k of here) leavers.delete(k);
  return [
    ...items.map((item) => ({ key: keyOf(item), item, leaving: false })),
    ...[...leavers].map(([key, item]) => ({ key, item, leaving: true })),
  ];
}

export function useLingering<T>(
  items: readonly T[],
  keyOf: (t: T) => string,
): { shown: Lingering<T>[]; gone: (key: string) => void } {
  // state, not refs: the previous items and the leavers are adjusted during render (React's documented pattern); a
  // render React throws away changes nothing — no leaver is lost
  const [prev, setPrev] = useState<readonly T[]>([]);
  const [leavers, setLeavers] = useState(() => new Map<string, T>());
  const next = new Map(leavers);
  const shown = linger(prev, next, items, keyOf, window.matchMedia(REDUCED).matches);
  if (prev.length !== items.length || prev.some((p, i) => !Object.is(p, items[i]))) {
    setPrev(items);
    setLeavers(next);
  }
  const gone = useCallback((key: string) => {
    setLeavers((m) => {
      if (!m.has(key)) return m;
      const n = new Map(m);
      n.delete(key);
      return n;
    });
  }, []);
  return { shown, gone };
}
