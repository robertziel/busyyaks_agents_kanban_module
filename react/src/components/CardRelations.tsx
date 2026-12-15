// Card 928: what a card waits for and what waits for it — as two rows on the board's tile (one chip per card: its
// column's dot, #id, title, column) and as the "Dependencies" section of the card dialog. A chip is a real button
// carrying data-card-id (CardPeek reads it); clicking it never opens the tile's own card.
import { useState } from "react";
import type { CardRelation } from "../types";
import { t as tBoard } from "../i18n/board";
import { t as tCard } from "../i18n/card";
import { tileRows, type TileRow } from "../lib/relations";
import type { Card } from "../types";

type Kind = "waits" | "blocks";

function Chip({ r, kind, onLink }: { r: CardRelation; kind: Kind; onLink: (r: CardRelation) => void }) {
  const state = [r.done ? tBoard("rel.done") : null, r.on_hold ? tBoard("rel.held") : null].filter(Boolean).join(", ");
  return (
    <li>
      <button
        type="button"
        className={`kb-rel-chip kb-c-${r.column}${r.done ? " done" : ""}${r.on_hold ? " held" : ""}`}
        data-card-id={r.id}
        data-rel={kind}
        title={`#${r.id} ${r.title} · ${r.column_label}${state ? ` · ${state}` : ""}`}
        aria-label={tBoard("rel.open", { id: r.id, title: r.title, column: r.column_label })}
        onClick={(e) => {
          e.stopPropagation();
          onLink(r);
        }}
      >
        <span className="kb-rel-head">
          <i aria-hidden="true" />
          <b>#{r.id}</b>
          <em>{r.column_label}</em>
          {r.done && <span aria-hidden="true">✓</span>}
          {r.on_hold && <span className="kb-rel-held">{tBoard("rel.held")}</span>}
        </span>
        <span className="kb-rel-title">{r.title}</span>
      </button>
    </li>
  );
}

function Row({
  kind,
  row,
  onLink,
  onOpen,
}: {
  kind: Kind;
  row: TileRow;
  onLink: (r: CardRelation) => void;
  onOpen: () => void;
}) {
  if (row.shown.length === 0) return null;
  const label = tBoard(kind === "waits" ? "rel.waits" : "rel.blocks");
  return (
    <div className={`kb-rel-row kb-rel-${kind}`} role="group" aria-label={label}>
      <span className="kb-rel-label" aria-hidden="true">
        {kind === "waits" ? "⧗" : "⤳"} {label}
      </span>
      <ul>
        {row.shown.map((r) => (
          <Chip key={r.id} r={r} kind={kind} onLink={onLink} />
        ))}
      </ul>
      {row.more > 0 && (
        <button
          type="button"
          className="kb-rel-more"
          title={tBoard("rel.moreTitle", { n: row.more })}
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          {tBoard("rel.more", { n: row.more })}
        </button>
      )}
    </div>
  );
}

// The two rows under a tile's title (at most): nothing when the card has no links.
export function TileRelations({
  card,
  onLink,
  onOpen,
}: {
  card: Pick<Card, "waits_for" | "blocks">;
  onLink: (r: CardRelation) => void;
  onOpen: () => void;
}) {
  const rows = tileRows(card);
  if (!rows) return null;
  return (
    <div className="kb-rel">
      <Row kind="waits" row={rows.waits} onLink={onLink} onOpen={onOpen} />
      <Row kind="blocks" row={rows.blocks} onLink={onLink} onOpen={onOpen} />
    </div>
  );
}

const DEP_ROWS = 5; // rows a Dependencies group shows before "Show all N"

function DepGroup({ kind, rs, onOpen }: { kind: Kind; rs: CardRelation[]; onOpen: (id: number) => void }) {
  const [all, setAll] = useState(false);
  const long = rs.length > DEP_ROWS;
  const shown = long && !all ? rs.slice(0, DEP_ROWS) : rs;
  const label = tCard(kind === "waits" ? "deps.waits" : "deps.blocks");
  return (
    <div className={`kb-dep-group kb-rel-${kind}`}>
      <h4>
        {kind === "waits" ? "⧗" : "⤳"} {label} · {rs.length}
      </h4>
      <ul>
        {shown.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className={`kb-dep${r.done ? " done" : ""}${r.on_hold ? " held" : ""}`}
              data-card-id={r.id}
              onClick={() => onOpen(r.id)}
            >
              <b className="mono">#{r.id}</b>
              <span className="kb-dep-title">{r.title}</span>
              <span className={`kb-pill kb-c-${r.column}`}>
                <i />
                {r.column_label}
              </span>
              {r.done && <span title={tCard("deps.done")}>✓</span>}
              {r.on_hold && <span className="tag">{tCard("deps.held")}</span>}
              {r.archived && <span className="tag">{tCard("deps.archived")}</span>}
            </button>
          </li>
        ))}
      </ul>
      {long && (
        <button type="button" className="kb-rel-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? tCard("deps.showFewer") : tCard("deps.showAll", { n: rs.length })}
        </button>
      )}
    </div>
  );
}

// The card dialog's "Dependencies" section: the same two groups, every link (a finished parent too, ticked); a long
// group shows its first rows and expands in place.
export function Dependencies({
  card,
  onOpen,
}: {
  card: Pick<Card, "waits_for" | "blocks">;
  onOpen: (id: number) => void;
}) {
  const groups: [Kind, CardRelation[]][] = [
    ["waits", card.waits_for ?? []],
    ["blocks", card.blocks ?? []],
  ];
  return (
    <>{groups.map(([kind, rs]) => rs.length > 0 && <DepGroup key={kind} kind={kind} rs={rs} onOpen={onOpen} />)}</>
  );
}
