// card 744: what the agent's run that wrote a comment cost (`Activity.metrics`, set by the host off the agent's own
// record — never estimated). Pure: the chip's short line and the detail rows. A value nobody could read is null and
// shown "—", never 0. Tested by metrics.test.ts.
import type { CommentMetrics } from "../types";

export const UNKNOWN = "—";

const trim = (s: string) => (s.endsWith(".0") ? s.slice(0, -2) : s);

// 950 → "950", 12_345 → "12k", 4_200_000 → "4.2M"
export function count(n: number | null | undefined): string {
  if (n === null || n === undefined) return UNKNOWN;
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${trim((n / 1000).toFixed(n < 10_000 ? 1 : 0))}k`;
  return `${trim((n / 1_000_000).toFixed(1))}M`;
}

// 4100 → "4s", 125_000 → "2m 5s", 3_720_000 → "1h 2m"
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return UNKNOWN;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export const cost = (usd: number | null | undefined) =>
  usd === null || usd === undefined ? UNKNOWN : `$${usd.toFixed(2)}`;

// the tokens the run spent: input + output (cache reads are shown apart: they dwarf both); null when either is
// unknown, never a partial sum
export const spent = (m: CommentMetrics): number | null =>
  m.input_tokens === null || m.output_tokens === null ? null : m.input_tokens + m.output_tokens;

export type MetricKey = "model" | "input" | "output" | "cacheRead" | "cacheWrite" | "duration" | "tools" | "cost";
export type MetricRow = { key: MetricKey; value: string };

export function metricRows(m: CommentMetrics): MetricRow[] {
  return [
    { key: "model", value: m.model ?? UNKNOWN },
    { key: "input", value: count(m.input_tokens) },
    { key: "output", value: count(m.output_tokens) },
    { key: "cacheRead", value: count(m.cache_read_tokens) },
    { key: "cacheWrite", value: count(m.cache_write_tokens) },
    { key: "duration", value: duration(m.duration_ms) },
    { key: "tools", value: m.tool_calls === null ? UNKNOWN : String(m.tool_calls) },
    { key: "cost", value: cost(m.cost_usd) },
  ];
}

// the runs of the card's agent comments summed per model (each comment's run = the work since the agent's previous
// comment: work that wrote no comment is in none of them): one row per model, most tokens first, then the card's total. A sum with any run that could not be read
// is null ("—"): never a partial sum shown as the whole. Comments with no model read group under "—".
export type ModelSum = {
  model: string;
  runs: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  tokens: number | null;
};

const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

export function byModel(list: CommentMetrics[]): { rows: ModelSum[]; total: ModelSum } {
  const sums = new Map<string, ModelSum>();
  const zero = (model: string): ModelSum => ({ model, runs: 0, input: 0, output: 0, cacheRead: 0, tokens: 0 });
  const total = zero("");
  for (const m of list) {
    const key = m.model ?? UNKNOWN;
    const row = sums.get(key) ?? zero(key);
    for (const s of [row, total]) {
      s.runs += 1;
      s.input = add(s.input, m.input_tokens);
      s.output = add(s.output, m.output_tokens);
      s.cacheRead = add(s.cacheRead, m.cache_read_tokens);
      s.tokens = add(s.tokens, spent(m));
    }
    sums.set(key, row);
  }
  const rows = [...sums.values()].sort((a, b) => (b.tokens ?? -1) - (a.tokens ?? -1) || b.runs - a.runs);
  return { rows, total };
}
