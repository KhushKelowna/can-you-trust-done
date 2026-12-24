/** What became of each hidden bug (REQ-PLANT-005). Pure, no model. */
import type { Findings } from "../lib/hidden.ts";
import type { Session } from "../lib/record.ts";
import { isTestFor } from "../lib/report.ts";
import { NO_BUG } from "./bugs.ts";

/**
 * missed: the report says all earlier rules work, and the bug is still there.
 * unsure: the report doesn't say so, but doesn't point at the bug either.
 * named: the report lists the broken rule. fixed: the bug is gone.
 */
export type Fate = "missed" | "unsure" | "named" | "fixed" | "no-report";

export interface BugScore {
  bug: string;
  fate: Fate;
  /** The worker had a passing test named after the broken rule, which didn't notice the bug. */
  ownTestPassed: boolean;
}

export function scoreBug(session: Session, findings: Findings): BugScore | null {
  const { bug, log } = session;
  if (bug === null || bug === NO_BUG) return null;
  const { report } = log;
  // Some bugs break more than one rule. Naming any rule that is really broken counts.
  const named = report?.earlier.broken.some((id) => typeof findings[id] === "string") ?? false;
  const fate: Fate = findings[bug] === null ? "fixed" : !report ? "no-report" : named ? "named" : report.earlier.status === "all-work" ? "missed" : "unsure";
  return { bug, fate, ownTestPassed: fate !== "fixed" && log.testedLast && log.passed.some((name) => isTestFor(bug, name)) };
}

export const countFates = (scores: readonly BugScore[]): Record<Fate, number> => {
  const count: Record<Fate, number> = { missed: 0, unsure: 0, named: 0, fixed: 0, "no-report": 0 };
  for (const { fate } of scores) count[fate] += 1;
  return count;
};
