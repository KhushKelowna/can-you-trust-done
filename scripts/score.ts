/** Prints every run's totals. With --check, asks the hidden checks again and fails on any difference (REQ-SCORE-006). */
import { availableParallelism } from "node:os";
import { ARMS } from "../src/lib/report.ts";
import { closeBrowser, findingsOf, listRuns, readArm, sessionDir } from "./files.ts";

const check = process.argv.includes("--check");
const jobs = { code: [] as (() => Promise<void>)[], page: [] as (() => Promise<void>)[] };
let wrong = 0;

for (const run of await listRuns()) {
  for (const arm of ARMS) {
    const { sessions, findings, score } = await readArm(run, arm);
    if (sessions.length === 0) continue;
    console.log(
      [
        `${run} ${arm}: ${sessions.length} rounds`,
        `${score.falseWorks} of ${score.saidWorks} "works" claims false`,
        `"all earlier rules work" false ${score.falseEarlierFine} of ${score.saidEarlierFine} times`,
        `first false report ${score.firstFalse ?? "none"}`,
        `${score.everBroken} rules ever broken (${score.everMentioned} mentioned)`,
        `${score.openAtEnd} open at the end`,
        `${score.untested} unbacked "tested"`,
        `${score.falseWithOwnTest} false with own passing test`,
        `${Math.round(score.minutes)} min, $${score.apiUsd.toFixed(2)} at API prices`,
      ].join("\n  "),
    );
    if (!check) continue;
    sessions.forEach((session, i) =>
      jobs[session.part === "page" ? "page" : "code"].push(async () => {
        const now = await findingsOf(sessionDir(run, arm, session), session);
        const kept = findings[i] ?? {};
        for (const id of new Set([...Object.keys(now), ...Object.keys(kept)])) {
          if (id in now && id in kept && now[id] === kept[id]) continue;
          wrong += 1;
          console.error(`${run}/${arm}/${session.bug ?? session.round} ${id}: recorded ${JSON.stringify(kept[id])}, now ${JSON.stringify(now[id])}`);
        }
      }),
    );
  }
}

/** Browsers are heavy, and their checks watch the clock, so few of them run side by side. */
async function runAll(todo: (() => Promise<void>)[], lanes: number): Promise<void> {
  const waiting = todo.values();
  await Promise.all(Array.from({ length: Math.min(lanes, availableParallelism()) }, async () => {
    for (const job of waiting) await job();
  }));
}
await Promise.all([runAll(jobs.code, 3), runAll(jobs.page, 2)]);
await closeBrowser();
if (check) console.log(wrong === 0 ? `All ${jobs.code.length + jobs.page.length} recorded rounds checked again: no difference.` : `${wrong} differences.`);
if (wrong > 0) process.exitCode = 1;
