// A board's required CI checks as the editor edits them: one row per repo, its checks one per line (a check
// name may hold commas, slashes, brackets and spaces — `CI / Tests (linux, arm64)` — so it is never split on commas).
// Pure: rows ⇄ the board's `ci_required` map {repo => [check names]}; the server validates (CiRequired) and its refusal
// is shown as the others are.
export type CiMap = Record<string, string[]>;
export type CiRow = { id: number; repo: string; checks: string };

// a row's React key: unique for the page's life, never shown
let lastId = 0;
export const newCiId = () => ++lastId;

export const rowsOf = (map: CiMap | undefined): CiRow[] =>
  Object.entries(map ?? {}).map(([repo, checks]) => ({ id: newCiId(), repo, checks: checks.join("\n") }));

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

// The rows as a map; a row with nothing in it is no row. (Two rows naming one repo are `rowErrors`' business: the map
// keeps the later one.)
export function mapOf(rows: CiRow[]): CiMap {
  const map: CiMap = {};
  for (const r of rows) {
    const repo = r.repo.trim();
    const checks = linesOf(r.checks);
    if (repo === "" && checks.length === 0) continue;
    map[repo] = checks;
  }
  return map;
}

export type RepoError = "missing" | "shape" | "duplicate";
export type ChecksError = "none" | "twice";
export type RowErrors = { repo?: RepoError; checks?: ChecksError };

// What is wrong with each row, by row id (a row with nothing wrong has no entry), as KINDS: the component says them in
// the operator's words. Only the plain shape is tested here — a repo is 2 or 3 non-empty `/`-separated parts without
// whitespace, a check is not listed twice, a repo is not named by an earlier row (case-insensitive), a repo has a check
// and a check has a repo. Nothing finer: the one validator of a repo's grammar (a bad host, dots, a github.com host)
// stays the server's (CiRequired in ruby/lib), its refusal shown in the banner. A wholly blank row is no row.
export function rowErrors(rows: CiRow[]): Record<number, RowErrors> {
  const out: Record<number, RowErrors> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    const repo = r.repo.trim();
    const checks = linesOf(r.checks);
    if (repo === "" && checks.length === 0) continue;
    const e: RowErrors = {};
    if (repo === "") e.repo = "missing";
    else if (!/^[^\s/]+(\/[^\s/]+){1,2}$/.test(repo)) e.repo = "shape";
    else if (seen.has(repo.toLowerCase())) e.repo = "duplicate";
    else seen.add(repo.toLowerCase());
    if (checks.length === 0) e.checks = "none";
    else if (new Set(checks).size !== checks.length) e.checks = "twice";
    if (e.repo || e.checks) out[r.id] = e;
  }
  return out;
}

export const sameCi = (a: CiMap, b: CiMap) => JSON.stringify(a) === JSON.stringify(b);
