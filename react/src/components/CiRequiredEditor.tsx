// The board editor's "Required CI checks" section: one row per repo — its id (owner/name, or host/owner/name
// on another git host) and its checks, ONE PER LINE (a name may hold commas, slashes and brackets). Saved with the board.
// `errors` = what is wrong with each row (rowErrors), shown under the field once the first Save was refused.
import { t as tr } from "../i18n/board";
import { newCiId, type CiRow, type RowErrors } from "../lib/ciRequired";

const REPO_MESSAGE = {
  missing: "editor.ciRepoMissing",
  shape: "editor.ciRepoShape",
  duplicate: "editor.ciRepoDuplicate",
} as const;
const CHECKS_MESSAGE = { none: "editor.ciChecksNone", twice: "editor.ciChecksTwice" } as const;

export function CiRequiredEditor({
  rows,
  errors,
  onChange,
}: {
  rows: CiRow[];
  errors: Record<number, RowErrors>;
  onChange: (rows: CiRow[]) => void;
}) {
  const set = (id: number, patch: Partial<CiRow>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <section className="kb-be-panel kb-ci" aria-label={tr("editor.ci")}>
      <h3>{tr("editor.ci")}</h3>
      <p className="muted">{tr("editor.ciHint")}</p>
      {rows.length === 0 && <p className="muted">{tr("editor.ciNone")}</p>}
      {rows.map((r, i) => {
        const e = errors[r.id] ?? {};
        const repoName = r.repo.trim();
        return (
          <div className="kb-ci-row" key={r.id}>
            <div className="kb-ci-head">
              <label className="kb-side-field">
                <span>{tr("editor.ciRepo")}</span>
                <input
                  value={r.repo}
                  placeholder={tr("editor.ciRepoPlaceholder")}
                  aria-label={tr("editor.ciRepoAria", { n: i + 1 })}
                  aria-invalid={e.repo ? true : undefined}
                  aria-describedby={e.repo ? `kb-ci-${r.id}-repo-err` : undefined}
                  onChange={(ev) => set(r.id, { repo: ev.target.value })}
                />
              </label>
              <button
                type="button"
                className="btn small kb-ci-remove"
                aria-label={
                  repoName ? tr("editor.ciRemoveRepoAria", { repo: repoName }) : tr("editor.ciRemoveAria", { n: i + 1 })
                }
                onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
              >
                {tr("editor.ciRemove")}
              </button>
            </div>
            {e.repo && (
              <p className="kb-ci-err" id={`kb-ci-${r.id}-repo-err`}>
                {tr(REPO_MESSAGE[e.repo])}
              </p>
            )}
            <label className="kb-side-field">
              <span>{tr("editor.ciChecks")}</span>
              <textarea
                rows={3}
                value={r.checks}
                placeholder={tr("editor.ciChecksPlaceholder")}
                aria-label={tr("editor.ciChecksAria", { n: i + 1 })}
                aria-invalid={e.checks ? true : undefined}
                aria-describedby={e.checks ? `kb-ci-${r.id}-checks-err` : undefined}
                onChange={(ev) => set(r.id, { checks: ev.target.value })}
              />
            </label>
            {e.checks && (
              <p className="kb-ci-err" id={`kb-ci-${r.id}-checks-err`}>
                {tr(CHECKS_MESSAGE[e.checks])}
              </p>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="btn small"
        onClick={() => onChange([...rows, { id: newCiId(), repo: "", checks: "" }])}
      >
        {tr("editor.ciAdd")}
      </button>
    </section>
  );
}
