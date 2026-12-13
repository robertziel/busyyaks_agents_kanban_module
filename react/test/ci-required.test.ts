import { describe, expect, it } from "vitest";
import { mapOf, rowErrors, type CiRow } from "../src/lib/ciRequired";

// what the board editor's required-checks rows say is wrong, as kinds (the component words them)
const row = (id: number, repo: string, checks: string): CiRow => ({ id, repo, checks });

describe("rowErrors", () => {
  it("accepts the three spellings of a repo and a blank row", () => {
    const rows = [
      row(1, "acme/widget", "ci"),
      row(2, "gitea.example.test/acme/widget_mirror", "ci / ci"),
      row(3, "gitea.example.test:3000/acme/widget", "CI / Tests (linux, arm64)\nlint"),
      row(4, "  ", "\n  \n"),
    ];
    expect(rowErrors(rows)).toEqual({});
  });

  it("names a missing repo, a repo of the wrong shape, a repeated repo", () => {
    const rows = [
      row(1, "", "ci"),
      row(2, "acme", "ci"),
      row(3, "a/b/c/d", "ci"),
      row(4, "acme /widget", "ci"),
      row(5, "acme//widget", "ci"),
      row(6, "acme/widget", "ci"),
      row(7, " ACME/Widget ", "ci"),
    ];
    expect(rowErrors(rows)).toEqual({
      1: { repo: "missing" },
      2: { repo: "shape" },
      3: { repo: "shape" },
      4: { repo: "shape" },
      5: { repo: "shape" },
      7: { repo: "duplicate" },
    });
  });

  it("names a repo with no check and a check listed twice, beside a repo error of the same row", () => {
    expect(rowErrors([row(1, "acme/widget", "  \n"), row(2, "acme/other", "ci\nlint\nci"), row(3, "bad", "")])).toEqual(
      {
        1: { checks: "none" },
        2: { checks: "twice" },
        3: { repo: "shape", checks: "none" },
      },
    );
  });

  it("leaves a finer grammar (a github.com host, dots) to the server", () => {
    expect(rowErrors([row(1, "github.com/acme/widget", "ci"), row(2, "-x/y.", "ci")])).toEqual({});
  });
});

describe("mapOf", () => {
  it("drops blank rows and trims names and checks", () => {
    expect(mapOf([row(1, " acme/widget ", " ci \n\nlint"), row(2, "", "")])).toEqual({ "acme/widget": ["ci", "lint"] });
  });
});
