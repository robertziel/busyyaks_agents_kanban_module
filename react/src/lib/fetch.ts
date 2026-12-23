// One async resource: what the api answered, the error it raised (kept beside the last good data, never in its
// place), and a reload. Stale-while-revalidate at component scope — the library keeps no global cache, so two hosts
// (or two boards on one page) never share state by accident.
// `initial` = data the caller already holds: it is the data of the first render (nothing is loading, no empty frame)
// until the first load answers. Read once, at mount — a later value is ignored, what was loaded stays.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type Resource<T> = {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  // resolves to the outcome of the newest load: null = its data is shown, else its error (kept in `error`); a load a
  // newer one overtook resolves to the newer one's outcome. Never rejects.
  reload: () => Promise<Error | null>;
};

export function useFetch<T>(fn: () => Promise<T>, deps: unknown[], initial?: T): Resource<T> {
  const [data, setData] = useState<T | undefined>(initial);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  const seq = useRef(0);
  const newest = useRef<Promise<Error | null> | null>(null);
  const reload = useCallback((): Promise<Error | null> => {
    const n = ++seq.current;
    const load = (async (): Promise<Error | null> => {
      try {
        const d = await latest.current();
        if (n !== seq.current) return newest.current!; // a newer call went out meanwhile: its outcome is the one shown
        setData(d);
        setError(undefined);
        return null;
      } catch (e) {
        if (n !== seq.current) return newest.current!;
        const err = e instanceof Error ? e : new Error(String(e));
        setError(err);
        return err;
      } finally {
        if (n === seq.current) setLoading(false);
      }
    })();
    newest.current = load;
    return load;
  }, []);
  // a new dependency list starts a load: `loading` is raised in the same render that sees the change
  const version = useDepsVersion(deps, () => setLoading(true));
  useEffect(() => {
    void reload(); // never rejects: a failure is kept in `error`
  }, [version, reload]);
  return { data, error, loading: loading && data === undefined, reload };
}

// A counter that moves when `deps` changes — same length and every item Object.is-equal to the last render's, as React
// compares a dependency list — so a caller-supplied list can drive an effect whose own list is a literal. The previous
// list lives in state and is adjusted during render (React's documented "adjust state on a change" pattern); `onChange`
// runs in that same render, for the state that must move with the counter.
function useDepsVersion(deps: unknown[], onChange: () => void): number {
  const [last, setLast] = useState({ deps, version: 0 });
  if (last.deps.length !== deps.length || last.deps.some((d, i) => !Object.is(d, deps[i]))) {
    setLast({ deps, version: last.version + 1 });
    onChange();
  }
  return last.version;
}

// A live poll's onChange from a resource's reload: rejects with the reload's error, so useLiveRev asks it again on
// the next poll instead of taking the new revision as shown.
export function refreshOrThrow(reload: Resource<unknown>["reload"]): () => Promise<void> {
  return async () => {
    const e = await reload();
    if (e) throw e;
  };
}
