// A PR row's glyphs (the Links rail): its state, and the logo of the provider that hosts it. Filled, currentColor, 16 px.
import type { CardLink } from "../types";

const PR =
  "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354Z";
const STEM = "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Z";
const END = "M12.75 10.5a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z";
const PATHS: Record<NonNullable<CardLink["state"]>, string> = {
  open: PR,
  draft: `${STEM}${END}M12 4h1.5v1.6H12zM12 7.2h1.5v1.6H12z`,
  merged:
    "M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218Z",
  closed: `${STEM}${END}M12 6.2h1.5v3.2H12zM10.2 1.3l1-1 1.55 1.5 1.5-1.5 1 1-1.5 1.5 1.5 1.5-1 1-1.5-1.5-1.55 1.5-1-1 1.5-1.5z`,
  checking: PR,
  unknown: PR,
};

export function PrStateIcon({ state }: { state: NonNullable<CardLink["state"]> }) {
  return (
    <svg className={`kb-pr-state s-${state}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[state]} />
    </svg>
  );
}

const LOGOS: Record<NonNullable<CardLink["provider"]>, { name: string; box: string; d: string }> = {
  github: {
    name: "GitHub",
    box: "0 0 16 16",
    d: "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z",
  },
  gitea: {
    name: "Gitea",
    box: "0 0 16 16",
    d: "M1.5 4.5h9.2v4.2a3.3 3.3 0 0 1-3.3 3.3H4.8a3.3 3.3 0 0 1-3.3-3.3zM10.7 5.6h1.1a2.5 2.5 0 0 1 0 5h-1.7V9.2h1.7a1.1 1.1 0 0 0 0-2.2h-1.1z",
  },
  gitlab: {
    name: "GitLab",
    box: "0 0 24 24",
    d: "m23.6 9.593-.034-.087L20.3.981a.851.851 0 0 0-.336-.405.875.875 0 0 0-1 .054.875.875 0 0 0-.29.44l-2.205 6.748H7.538L5.332 1.07a.857.857 0 0 0-.29-.441.875.875 0 0 0-1-.054.859.859 0 0 0-.336.405L.433 9.502l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.011.009.03.022 4.976 3.726 2.462 1.863 1.5 1.132a1.009 1.009 0 0 0 1.22 0l1.499-1.132 2.462-1.863 5.006-3.749.012-.01a6.068 6.068 0 0 0 2.01-7.003z",
  },
};

export const providerName = (p: NonNullable<CardLink["provider"]>): string => LOGOS[p].name;

export function ProviderLogo({ provider }: { provider: NonNullable<CardLink["provider"]> }) {
  return (
    <svg className="kb-pr-logo" viewBox={LOGOS[provider].box} aria-hidden="true">
      <path d={LOGOS[provider].d} />
    </svg>
  );
}
