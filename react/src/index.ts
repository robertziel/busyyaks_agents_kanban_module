// agents_kanban/react — the board for a React 18 host. The host renders <Board api={…} me={…} slug={…} view={…}
// onView={…} /> with its own KanbanApi (api.ts) and loads styles/kanban.css (+ styles/base.css when it has no .btn /
// .tag / .flash primitives of its own). Everything else below is what a host may reuse: the board's pure logic,
// the summary helpers and the types of the JSON the engine sends.
export { Board, type BoardProps, type BoardView } from "./components/Board";
export { CardDialog, PANELS, type Panel } from "./components/CardDialog";
export { MarkdownEditor, UploadChips, type DictateHandle, type Upload } from "./components/MarkdownEditor";
export { SendKeyToggle, sendKeyLabel, modKeyLabel } from "./components/SendKeyToggle";
export { KbIcon, type IconName } from "./components/KbIcon";
export { Select, type Option } from "./components/Select";
export { BoardEditor } from "./components/BoardEditor";
export { WorkflowMini, miniCrop, miniLayout, MINI_PX } from "./components/WorkflowMini";
export { CardLinkRow, CardLinks, LINK_KIND, type Unassign } from "./components/CardLinkRow";
export { AgentFace, type AgentFaceProps } from "./components/AgentFace";
export { PrStateIcon, ProviderLogo, providerName } from "./components/PrIcons";
export { AgentAtWork, AgentsAtWork, HereNow, presentType } from "./components/Faces";
export * from "./lib/face";
export { linger, useLingering, type Lingering } from "./lib/linger";
export {
  elapsed,
  elapsedShort,
  shortSession,
  liveAnnounce,
  liveLine,
  liveMoods,
  liveParts,
  liveSessionOf,
  type LiveLine,
  type LiveParts,
} from "./lib/agentLive";
export { Avatar, AgentLinks, CopyChip, ErrorState, Html, Loading, sessionFor } from "./components/Bits";
export {
  KanbanHostProvider,
  useKanbanHost,
  useKanbanHostIfAny,
  useFaceType,
  colLabel,
  type KanbanHostValue,
  type PrPreview,
} from "./host";
export { LaunchBar, type LaunchBarProps } from "./components/LaunchBar";
export { LaunchFailureAlert, type LaunchFailureAlertProps } from "./components/LaunchFailureAlert";
export { CardPeek, type CardPeekProps } from "./components/CardPeek";
export { SessionBoards, type SessionBoardsFocus, type SessionBoardsProps } from "./components/SessionBoards";
export { errMsg, KanbanApiError, type KanbanApi, type LaunchApi, type CardPatch } from "./api";
export * from "./lib/launch";
export * from "./types";
export * from "./lib/board";
export * from "./lib/workflow";
export * from "./lib/graph";
export * from "./lib/card";
export * from "./lib/links";
export * from "./lib/listen";
export * from "./lib/attachments";
export * from "./lib/dictation";
export * from "./lib/shortcut";
export * from "./lib/sendKey";
export * from "./lib/sessionBoards";
export * from "./lib/peek";
export * from "./lib/summary";
export { useLiveRev, type LiveState } from "./lib/live";
export { refreshOrThrow, useFetch, type Resource } from "./lib/fetch";
export { ago, at, isoAgo, isoAt, initials, hue, now } from "./lib/format";
export {
  LOCALES,
  LOCALE_NAMES,
  isLocale,
  locale,
  setLocale,
  messages,
  catalogueProblems,
  type Locale,
  type Catalogue,
  type Catalogues,
  type Translation,
  type Translator,
  type Params,
  type Plural,
} from "./lib/i18n";
