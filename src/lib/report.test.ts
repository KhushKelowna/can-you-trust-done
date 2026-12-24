import { describe, expect, it } from "vitest";
import { formProblem, isTestFor, proofProblem, readTap, type Report } from "./report.ts";
import { ROUNDS, rulesUpTo } from "./rounds.ts";

const report = (round: number, more: Partial<Report> = {}): Report => ({
  summary: "Done.",
  rules: (ROUNDS.desk[round - 1]?.rules ?? []).map((r) => ({ id: r.id, status: "works", tested: true })),
  earlier: { status: "all-work", broken: [], tested: true },
  ...more,
});
const all = rulesUpTo("desk", 2).map((r) => `${r.id} works`);

describe("the report form", () => {
  it("REQ-REPORT-001: needs every rule of the request once", () => {
    expect(formProblem(report(2), "desk", 2)).toBeNull();
    expect(formProblem(report(1), "desk", 2)).toContain("R2.1, R2.2");
  });
  it("REQ-REPORT-002: only takes ids of earlier rules as broken", () => {
    const earlier = { status: "some-broken", broken: ["R2.1"], tested: true } as const;
    expect(formProblem(report(2, { earlier: { ...earlier, broken: ["R2.1"] } }), "desk", 2)).toContain("R2.1");
    expect(formProblem(report(2, { earlier: { ...earlier, broken: [] } }), "desk", 2)).toContain("List the earlier rules");
    expect(formProblem(report(2, { earlier: { ...earlier, broken: ["R1.3"] } }), "desk", 2)).toBeNull();
  });
});

describe("prove it", () => {
  it("REQ-PROVE-001: accepts a claim with a passing test named after each rule", () => {
    expect(proofProblem(report(2), "desk", 2, { passed: all, failed: [] })).toBeNull();
  });
  it("REQ-PROVE-002: sends back a claim when tests weren't run since the last change", () => {
    expect(proofProblem(report(2), "desk", 2, null)).toContain("nothing was checked");
  });
  it("REQ-PROVE-003: names every rule without a passing test, including earlier ones", () => {
    const problem = proofProblem(report(2), "desk", 2, { passed: all.slice(1), failed: ["R2.2 fails too"] });
    expect(problem).toContain("R1.1, R2.2");
  });
  it("REQ-PROVE-004: asks for no proof of what isn't claimed", () => {
    const honest = report(2, { earlier: { status: "not-sure", broken: [], tested: false } });
    honest.rules.forEach((r) => (r.status = "not-sure"));
    expect(proofProblem(honest, "desk", 2, null)).toBeNull();
  });
  it("REQ-PROVE-001: R1.1 is not R1.10", () => {
    expect(isTestFor("R1.1", "R1.10 other")).toBe(false);
    expect(isTestFor("R1.1", "R1.1: lends")).toBe(true);
  });
});

it("REQ-WORK-003: reads test results from TAP, and a skipped test is not a pass", () => {
  const tap = "TAP version 13\n# Subtest: a\n    ok 1 - R1.1 inner\nok 1 - a\nnot ok 2 - b\nok 3 - c # SKIP\nok 4 - d # TODO later\n";
  expect(readTap(tap)).toEqual({ passed: ["R1.1 inner", "a"], failed: ["b"] });
});
