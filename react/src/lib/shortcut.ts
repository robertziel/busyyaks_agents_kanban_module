// A keyboard shortcut a host lets its user choose (the dictation key): a key by its POSITION (KeyboardEvent.code, so ⌥M
// still matches on a Mac where Option+M types "µ") plus the exact modifiers. Pure: matching, the label, and which
// combinations a page cannot own (the browser or the OS takes them first, or they mean something else everywhere).
import { t } from "../i18n/card";
import type { en } from "../i18n/card/en";

export type KeyCombo = { code: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean };

type KeyLike = { code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

export const matchesCombo = (e: KeyLike, c: KeyCombo): boolean =>
  e.code === c.code && e.altKey === c.alt && e.ctrlKey === c.ctrl && e.metaKey === c.meta && e.shiftKey === c.shift;

const MODIFIER_CODES = /^(Alt|Control|Meta|Shift|OS)(Left|Right)?$|^CapsLock$|^Fn/;

// "KeyM" → "M", "Digit4" → "4", "Space" → "Space" (in the locale's words), "F2" → "F2"
export function keyName(code: string): string {
  const m = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  if (code === "Space") return t("keys.space");
  return m ? m[1]! : code;
}

// the keys of a combination, one name each, modifiers first: ["⌥", "M"] on a Mac, ["Alt", "M"] elsewhere (a key cap
// per entry). An empty code (only modifiers held so far) gives the modifiers alone.
export function comboKeys(c: KeyCombo, mac: boolean): string[] {
  const names = mac ? ["⌃", "⌥", "⇧", "⌘"] : [t("keys.ctrl"), t("keys.alt"), t("keys.shift"), t("keys.win")];
  const held = [c.ctrl, c.alt, c.shift, c.meta];
  return [...names.filter((_, i) => held[i]), ...(c.code ? [keyName(c.code)] : [])];
}

// ⌃⌥⇧⌘M on a Mac, Ctrl+Alt+Shift+Win+M elsewhere
export const comboLabel = (c: KeyCombo, mac: boolean): string => comboKeys(c, mac).join(mac ? "" : "+");

export const isMac = (platform: string): boolean => /Mac|iPhone|iPad/i.test(platform);

const plain = { alt: false, ctrl: false, meta: false, shift: false };
// taken before the page sees them, or bound to something everywhere: [combo, why] (why = a catalogue key, without
// the combo: the page shows "<combo> — <why>")
const TAKEN: [KeyCombo, keyof typeof en][] = [
  [{ ...plain, code: "KeyS", meta: true }, "shortcut.savesPage"],
  [{ ...plain, code: "KeyS", ctrl: true }, "shortcut.savesPage"],
  [{ ...plain, code: "KeyM", meta: true }, "shortcut.minimises"],
  [{ ...plain, code: "KeyM", ctrl: true, shift: true }, "shortcut.profile"],
  [{ ...plain, code: "KeyM", meta: true, shift: true }, "shortcut.responsive"],
  [{ ...plain, code: "Space", ctrl: true }, "shortcut.inputSource"],
  [{ ...plain, code: "Space", meta: true }, "shortcut.spotlight"],
  [{ ...plain, code: "KeyW", meta: true }, "shortcut.closesTab"],
  [{ ...plain, code: "KeyW", ctrl: true }, "shortcut.closesTab"],
  [{ ...plain, code: "KeyT", meta: true }, "shortcut.opensTab"],
  [{ ...plain, code: "KeyT", ctrl: true }, "shortcut.opensTab"],
  [{ ...plain, code: "KeyQ", meta: true }, "shortcut.quits"],
  [{ ...plain, code: "KeyR", meta: true }, "shortcut.reloads"],
  [{ ...plain, code: "KeyR", ctrl: true }, "shortcut.reloads"],
  [{ ...plain, code: "KeyL", meta: true }, "shortcut.addressBar"],
  [{ ...plain, code: "KeyL", ctrl: true }, "shortcut.addressBar"],
  [{ ...plain, code: "KeyD", alt: true }, "shortcut.addressBarChrome"],
  [{ ...plain, code: "KeyF", alt: true }, "shortcut.browserMenu"],
  [{ ...plain, code: "KeyE", alt: true }, "shortcut.browserMenu"],
  [{ ...plain, code: "KeyD", ctrl: true, shift: true }, "shortcut.bookmarks"],
  [{ ...plain, code: "KeyD", meta: true, shift: true }, "shortcut.bookmarksMac"],
  [{ ...plain, code: "Tab", alt: true }, "shortcut.switchesWindows"],
  [{ ...plain, code: "F4", alt: true }, "shortcut.closesWindow"],
];
// the editors' own keys (Ctrl/⌘ + B I E K Enter)
const EDITOR = ["KeyB", "KeyI", "KeyE", "KeyK", "Enter"];

// why this combination cannot be the shortcut, or null when it can
export function comboRefusal(c: KeyCombo): string | null {
  if (!c.code || MODIFIER_CODES.test(c.code)) return t("shortcut.modifierAlone");
  const fn = /^F([1-9]|1[0-9]|2[0-4])$/.test(c.code);
  if (!fn && !c.alt && !c.ctrl && !c.meta) return t("shortcut.plainKey");
  if (["Escape", "Enter", "Tab", "Backspace"].includes(c.code))
    return t("shortcut.editorKey", { key: keyName(c.code) });
  if ((c.ctrl || c.meta) && !c.alt && !c.shift && EDITOR.includes(c.code)) return t("shortcut.editorFormat");
  const taken = TAKEN.find(([k]) =>
    matchesCombo({ code: k.code, altKey: k.alt, ctrlKey: k.ctrl, metaKey: k.meta, shiftKey: k.shift }, c),
  );
  return taken ? t(taken[1]) : null;
}

// a value read back from storage: a KeyCombo, or null when it is not one
export function parseCombo(v: unknown): KeyCombo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ok =
    typeof o.code === "string" &&
    o.code !== "" &&
    ["alt", "ctrl", "meta", "shift"].every((k) => typeof o[k] === "boolean");
  return ok
    ? {
        code: o.code as string,
        alt: o.alt as boolean,
        ctrl: o.ctrl as boolean,
        meta: o.meta as boolean,
        shift: o.shift as boolean,
      }
    : null;
}
