// The wall clock as state: read once when the component mounts, then every `everyMs`, so a render never calls the
// clock itself (a render stays pure) and a due label still moves on while nothing else on the page changes.
import { useEffect, useState } from "react";

export function useNowMs(everyMs = 30_000): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return nowMs;
}
