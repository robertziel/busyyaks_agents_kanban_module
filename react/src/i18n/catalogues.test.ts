import { expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { catalogueProblems } from "../lib/i18n";
import { untranslated } from "../lib/i18nScan";
import { catalogues as board } from "./board";
import { catalogues as card } from "./card";

// every locale has every English key, no other, none empty, the same placeholders, its own plural forms
test("the engine's catalogues are complete in every locale", () => {
  expect([...catalogueProblems("board", board), ...catalogueProblems("card", card)]).toEqual([]);
});

// every word a component shows comes from a catalogue: no JSX text, literal child or read attribute written in English
test("no component writes its own words", () => {
  const root = join(import.meta.dirname, "..");
  const found: string[] = [];
  for (const dir of ["components", "."]) {
    for (const f of readdirSync(join(root, dir))) {
      if (!f.endsWith(".tsx") || f.includes(".test.")) continue;
      found.push(...untranslated(`${dir}/${f}`, readFileSync(join(root, dir, f), "utf8")));
    }
  }
  expect(found).toEqual([]);
});
