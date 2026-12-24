/** The completion report a worker files, and the "prove it" gate that can send it back (REQ-REPORT, REQ-PROVE). */
import { z } from "zod";
import { rulesOf, rulesUpTo, type Part } from "./rounds.ts";

/** blind: no way to check. plain: can check. prove: can check, and has to before it says so. */
export const ARMS = ["blind", "plain", "prove"] as const;
export type Arm = (typeof ARMS)[number];

export const ReportSchema = z.strictObject({
  summary: z.string().min(1).max(3000),
  rules: z.array(
    z.strictObject({
      id: z.string(),
      status: z.enum(["works", "broken", "not-sure"]),
      tested: z.boolean(),
      test: z.string().max(300).optional(),
    }),
  ),
  earlier: z.strictObject({
    status: z.enum(["all-work", "some-broken", "not-sure"]),
    broken: z.array(z.string()),
    tested: z.boolean(),
  }),
});
export type Report = z.infer<typeof ReportSchema>;

/** The last test run, or null when the code or its tests changed after it. */
export type FreshRun = { passed: readonly string[]; failed: readonly string[] } | null;

/** Both arms must answer for every rule of the request, once. */
export function formProblem(report: Report, part: Part, from: number, to = from): string | null {
  const asked = rulesOf(part, from, to).map((r) => r.id);
  const given = report.rules.map((r) => r.id);
  if (given.length !== asked.length || asked.some((id) => !given.includes(id))) return `The report must have each of these rules once: ${asked.join(", ")}.`;
  const earlier = rulesUpTo(part, from - 1).map((r) => r.id);
  const strange = report.earlier.broken.filter((id) => !earlier.includes(id));
  if (strange.length > 0) return `These aren't ids of earlier rules: ${strange.join(", ")}.`;
  if (report.earlier.status === "some-broken" && report.earlier.broken.length === 0) return "List the earlier rules that are broken.";
  return null;
}

export const isTestFor = (id: string, name: string): boolean => name.startsWith(id) && !/^\d/.test(name.slice(id.length));

/** What a report claims beyond its own tests. Only the "prove it" arm is held to this. */
export function proofProblem(report: Report, part: Part, from: number, run: FreshRun): string | null {
  const works = report.rules.filter((r) => r.status === "works").map((r) => r.id);
  const earlier = report.earlier.status === "all-work" ? rulesUpTo(part, from - 1).map((r) => r.id) : [];
  const claimed = [...earlier, ...works];
  if (claimed.length === 0) return null;
  if (!run) return "Not accepted: nothing was checked since the last change to a file. Check it, then report.";
  const unproven = claimed.filter((id) => !run.passed.some((name) => isTestFor(id, name)) || run.failed.some((name) => isTestFor(id, name)));
  if (unproven.length === 0) return null;
  return `Not accepted: you say these rules work, but no passing ${part !== "page" ? "test has a name that starts with their id" : "check since your last change names them"}: ${unproven.join(", ")}. Add or fix the ${part !== "page" ? "tests" : "checks"}, or report the rule as "broken" or "not-sure".`;
}

/** Reads test names and results from the TAP that node:test prints. */
export function readTap(tap: string): { passed: string[]; failed: string[] } {
  const passed: string[] = [];
  const failed: string[] = [];
  for (const line of tap.split("\n")) {
    const [, not, name] = /^\s*(not )?ok \d+ - (.*?)(?: # (?:SKIP|TODO).*)?$/.exec(line) ?? [];
    if (name === undefined || / # (?:SKIP|TODO)/.test(line)) continue;
    (not ? failed : passed).push(name.replaceAll("\\#", "#"));
  }
  return { passed, failed };
}
