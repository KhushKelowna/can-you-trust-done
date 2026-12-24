import { describe, expect, it } from "vitest";
import type { Session } from "../lib/record.ts";
import { scoreArm, scoreRound } from "../lib/score.ts";
import { listRuns, readArm } from "../../scripts/files.ts";
import { countFates } from "../planted/score.ts";
import { finals, resultsPage, type ArmRun } from "./site.ts";
import { WORDS } from "./words.ts";

const session: Session = {
  part: "planted", bug: "R4.2", round: 11, from: 11, notes: true, effort: null, arm: "plain", brief: 3, startedAt: "2026-12-24T00:00:00Z",
  outcome: { model: "m", turns: 1, durationMs: 20_000, apiUsd: 0, tokens: { input: 0, cached: 0, output: 0 } },
  log: { calls: 1, edits: 1, testRuns: 1, testedLast: true, passed: [], failed: [], sentBack: [], report: { summary: "<script>alert(1)</script>", rules: [], earlier: { status: "all-work", broken: [], tested: true } } },
};
const findings = { "R4.2": "a third renewal <b>went through</b>" };
const run = (name: string): ArmRun => ({ run: name, arm: "plain", sessions: [session], findings: [findings], score: scoreArm([session], [scoreRound(session, findings, {})]) });
const page = resultsPage([run("bugs-haiku-1"), run("pilot-planted")], { lead: "Lead", findings: [] }, "");

describe("results page", () => {
  it("REQ-SITE-001: shows a false claim next to what the check saw", () => {
    expect(page).toContain("The report says all older rules work.");
    expect(page).toContain("a third renewal");
  });
  it("REQ-SITE-002: escapes what a model wrote", () => {
    expect(page).not.toContain("<script>");
    expect(page).not.toContain("<b>went through");
  });
  it("REQ-SITE-003: lists every run, and keeps the pilot out of the main number", () => {
    expect(page).toContain("pilot-planted");
    expect(finals([run("bugs-haiku-1"), run("pilot-planted")], "plain")).toHaveLength(1);
  });
  it("REQ-SITE-004: the written findings match the recorded runs", async () => {
    const runs: ArmRun[] = [];
    for (const name of await listRuns()) for (const arm of ["blind", "plain", "prove"] as const) runs.push({ run: name, arm, ...(await readArm(name, arm)) });
    const [plain, prove] = [countFates(finals(runs, "plain")), countFates(finals(runs, "prove"))];
    const text = WORDS.findings.join(" ");
    expect(finals(runs, "plain")).toHaveLength(51);
    expect(finals(runs, "prove")).toHaveLength(51);
    expect(text).toContain(`In ${plain.missed} of 51 sessions`);
    expect(prove.missed).toBe(0);
    expect(text).toContain(`in ${prove.named + prove.fixed} of 51 sessions, against ${plain.named + plain.fixed} of 51`);
    expect(text).toContain(`In the other ${prove.unsure}`);
    expect(runs.reduce((sum, r) => sum + r.score.falseWorks, 0)).toBe(0);
    expect(finals(runs, "prove").flatMap((s) => s.session.log.sentBack).filter((w) => w.startsWith("Not accepted"))).toEqual([]);
  });
});
