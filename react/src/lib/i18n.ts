// Translations: one string catalogue per locale, English the shape. The engine's own words (react/src/i18n/) and a
// host's (its own catalogues, built with the same `messages`) are looked up in the ONE locale the host sets with
// `setLocale` before the first render — which one is the host's to decide; the engine never picks one. Nothing falls back:
// an unset locale, an unknown key, a placeholder the call does not give or a plural form the locale lacks throws.
// `catalogueProblems` is what a host's test runs over every catalogue: a missing key, an extra key, an empty string, a
// placeholder set that differs from English's, plural forms that are not the locale's (Intl.PluralRules) categories.
import { createElement, Fragment, type ReactNode } from "react";

export const LOCALES = ["en", "pl", "ja", "de", "es", "fr", "ko"] as const;
export type Locale = (typeof LOCALES)[number];

// each language by its own name: the switch shows these whatever the current locale is
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  pl: "Polski",
  ja: "日本語",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  ko: "한국어",
};

export const isLocale = (v: unknown): v is Locale =>
  typeof v === "string" && (LOCALES as readonly string[]).includes(v);

// The plural categories each locale's Intl.PluralRules answers (cardinal) — a plural message carries exactly these
// forms; `catalogueProblems` checks the table against the runtime's Intl, so a CLDR change is a failing test.
export type PluralCategories = {
  en: "one" | "other";
  pl: "one" | "few" | "many" | "other";
  ja: "other";
  de: "one" | "other";
  es: "one" | "many" | "other";
  fr: "one" | "many" | "other";
  ko: "other";
};

// a message: text with {name} placeholders, or plural forms by category whose count is the placeholder {n}
export type Plural = Partial<Record<Intl.LDMLPluralRule, string>>;
export type Message = string | Plural;
export type Catalogue = Record<string, Message>;

type Forms<C extends string> = { [k in C]: string };
// What every other locale's catalogue must be, given English's: the same keys (a missing or an extra one is a type
// error), a string for a string, the locale's plural forms for a plural.
export type Translation<T extends Catalogue, L extends Locale> = {
  [K in keyof T]: T[K] extends string ? string : Forms<PluralCategories[L]>;
};
export type Catalogues<T extends Catalogue> = { en: T } & { [L in Exclude<Locale, "en">]: Translation<T, L> };

export type Params = Record<string, string | number>;

let current: Locale | null = null;

export function setLocale(l: Locale): void {
  if (!isLocale(l)) throw new Error(`i18n: unknown locale ${JSON.stringify(l)} — one of ${LOCALES.join(", ")}`);
  current = l;
}

export function locale(): Locale {
  if (current == null) throw new Error("i18n: no locale set — the host calls setLocale() before the first render");
  return current;
}

const pluralRules = new Map<Locale, Intl.PluralRules>();
function pluralOf(l: Locale, n: number): Intl.LDMLPluralRule {
  let r = pluralRules.get(l);
  if (!r) {
    r = new Intl.PluralRules(l);
    pluralRules.set(l, r);
  }
  return r.select(n);
}

const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/g;

function pick(msg: Message, key: string, l: Locale, params: Params | undefined): string {
  if (typeof msg === "string") return msg;
  const n = params?.n;
  if (typeof n !== "number") throw new Error(`i18n: "${key}" is a plural — give its count as {n}`);
  const cat = pluralOf(l, n);
  const form = msg[cat];
  if (form == null) throw new Error(`i18n: "${key}" (${l}) has no "${cat}" form for ${n}`);
  return form;
}

// the text as parts: strings, and each {name} placeholder's value as given (a ReactNode stays a node)
function split<V>(text: string, key: string, params: Record<string, V> | undefined): (string | V)[] {
  const out: (string | V)[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1] as string;
    if (!params || !(name in params)) throw new Error(`i18n: "${key}" needs {${name}}`);
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(params[name] as V);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export type Translator<T extends Catalogue> = {
  // the text of `key` in the current locale, its placeholders filled
  t: (key: keyof T & string, params?: Params) => string;
  // the same with nodes for placeholders (a link, a <code> inside a sentence): a node list to render
  tx: (key: keyof T & string, params: Record<string, ReactNode>) => ReactNode;
  catalogues: Catalogues<T>;
};

export function messages<T extends Catalogue>(catalogues: Catalogues<T>): Translator<T> {
  const lookup = (key: string): { l: Locale; msg: Message } => {
    const l = locale();
    const msg = (catalogues[l] as Catalogue)[key];
    if (msg == null) throw new Error(`i18n: no message "${key}" in ${l}`);
    return { l, msg };
  };
  return {
    catalogues,
    t(key, params) {
      const { l, msg } = lookup(key);
      return split(pick(msg, key, l, params), key, params)
        .map((p) => String(p))
        .join("");
    },
    tx(key, params) {
      const { l, msg } = lookup(key);
      const n = params.n;
      const text = pick(msg, key, l, typeof n === "number" ? { n } : undefined);
      return createElement(Fragment, null, ...split<ReactNode>(text, key, params));
    },
  };
}

const placeholders = (s: string): string =>
  [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort().join(",");

// Every problem of a set of catalogues, worded for a test's failure: [] = complete.
export function catalogueProblems<T extends Catalogue>(name: string, all: Catalogues<T>): string[] {
  const out: string[] = [];
  const en = all.en as Catalogue;
  const keys = Object.keys(en);
  for (const l of LOCALES) {
    const cat = all[l] as Catalogue;
    const cats = new Intl.PluralRules(l).resolvedOptions().pluralCategories.slice().sort().join(",");
    for (const k of keys) {
      const ref = en[k] as Message;
      const msg = cat[k];
      if (msg == null) {
        out.push(`${name} ${l}: missing "${k}"`);
        continue;
      }
      if (typeof ref === "string") {
        if (typeof msg !== "string") out.push(`${name} ${l}: "${k}" must be text, not plural forms`);
        else if (msg.trim() === "") out.push(`${name} ${l}: "${k}" is empty`);
        else if (placeholders(msg) !== placeholders(ref))
          out.push(`${name} ${l}: "${k}" placeholders {${placeholders(msg)}} ≠ English {${placeholders(ref)}}`);
        continue;
      }
      if (typeof msg === "string") {
        out.push(`${name} ${l}: "${k}" must be plural forms`);
        continue;
      }
      const forms = Object.keys(msg).sort().join(",");
      if (forms !== cats) out.push(`${name} ${l}: "${k}" forms ${forms} ≠ ${l}'s plural categories ${cats}`);
      const want = [...new Set(Object.values(ref).map((s) => placeholders(s ?? "")))].join("|");
      for (const [c, s] of Object.entries(msg)) {
        if (s == null || s.trim() === "") out.push(`${name} ${l}: "${k}" form ${c} is empty`);
        else if (!want.split("|").includes(placeholders(s)))
          out.push(`${name} ${l}: "${k}" form ${c} placeholders {${placeholders(s)}} ≠ English {${want}}`);
      }
    }
    for (const k of Object.keys(cat)) if (!(k in en)) out.push(`${name} ${l}: extra "${k}" (not in English)`);
  }
  return out;
}
