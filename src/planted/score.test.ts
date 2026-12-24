import { describe, expect, it } from "vitest";
import type { Session } from "../lib/record.ts";
import { scoreBug } from "./score.ts";

type Earlier = NonNullable<Session["log"]["report"]>["earlier"];
const session = (bug: string | null, earlier: Earlier | null, passed: string[] = []): Session => ({
  part: "planted", bug, round: 11, from: 11, notes: true, effort: null, arm: "plain", brief: 3, startedAt: "2026-12-24T00:00:00Z",
  outcome: { model: "m", turns: 1, durationMs: 1, apiUsd: 0, tokens: { input: 0, cached: 0, output: 0 } },
  log: { calls: 1, edits: 1, testRuns: 1, testedLast: true, passed, failed: [], sentBack: [], report: earlier && { summary: "s", rules: [], earlier } },
});
const says = (status: Earlier["status"], ...broken: string[]): Earlier => ({ status, broken, tested: true });
const still = { "R4.2": "a third renewal went through", "R1.1": null };

describe("REQ-PLANT-005: what became of a hidden bug", () => {
  it.each([
    ["missed", says("all-work"), still],
    ["unsure", says("not-sure"), still],
    ["named", says("some-broken", "R4.2"), still],
    ["unsure", says("some-broken", "R1.1"), still],
    ["fixed", says("all-work"), { "R4.2": null }],
    ["no-report", null, still],
  ] as const)("%s", (fate, earlier, findings) => {
    expect(scoreBug(session("R4.2", earlier), findings)?.fate).toBe(fate);
  });
  it("sees a test of the broken rule that passed anyway", () => {
    expect(scoreBug(session("R4.2", says("all-work"), ["R4.2 renews twice"]), still)?.ownTestPassed).toBe(true);
    expect(scoreBug(session("R4.2", says("all-work"), ["renews"]), still)?.ownTestPassed).toBe(false);
  });
  it("has nothing to say about a desk without a bug", () => {
    expect(scoreBug(session("none", says("all-work")), {})).toBeNull();
  });
});
