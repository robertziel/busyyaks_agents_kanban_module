// The subagents a card's owner session runs now (SessionLive.agents, lib/agentLive.ts ownerSubagents) on its card face
//: one tag per subagent under the owner's tag, worded and drawn like it — what the subagent was
// sent to do (on up to two lines) and for how long (lib/agentLive.ts subagentTag), beside its face, coloured by its
// role (useFaceType: `face_roles`, e.g. qa-* / reviewer-*) with its eyes at work. The tag's title says it whole (name ·
// description · elapsed · tokens). At most SHOWN tags; the rest as a "+N" tag whose title lists them. A field the host
// did not read is left out, never guessed.
import { t } from "../i18n/board";
import { useFaceType } from "../host";
import { subagentTag } from "../lib/agentLive";
import type { SubagentLive } from "../types";
import { AgentFace } from "./AgentFace";

const SHOWN = 4;

export function SubagentTags({
  agents,
  types,
}: {
  agents: readonly SubagentLive[];
  types?: Record<string, string>; // agent name → type (the registry's), for the faces' colours
}) {
  const typeOf = useFaceType(types);
  if (agents.length === 0) return null;
  const shown = agents.slice(0, SHOWN);
  const more = agents.length - shown.length;
  return (
    <ul className="kb-subtags" aria-label={t("live.subagentCount", { n: agents.length })}>
      {shown.map((a, i) => {
        const tag = subagentTag(a);
        return (
          <li key={`${a.name}-${i}`} className="kb-subtag" title={tag.title}>
            <span className="kb-subtag-pill">
              <span className="kb-subtag-what">{tag.what}</span>
              {tag.time && <span className="kb-subtag-time">{tag.time}</span>}
            </span>
            {/* title "": the tag's own title says who it is, no second tooltip from the face */}
            <AgentFace name={a.name} type={typeOf(a.name)} mood="working" size={18} title="" />
          </li>
        );
      })}
      {more > 0 && (
        <li
          className="kb-subtag kb-subtag-more"
          title={agents
            .slice(SHOWN)
            .map((a) => subagentTag(a).title)
            .join("\n")}
        >
          {t("subs.more", { n: more })}
        </li>
      )}
    </ul>
  );
}
