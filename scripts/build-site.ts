/** Builds the results page into site/ from the recorded runs. No model is called (REQ-SITE). */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { ARMS } from "../src/lib/report.ts";
import { resultsPage, type ArmRun } from "../src/site/site.ts";
import { WORDS } from "../src/site/words.ts";
import { at, listRuns, readArm } from "./files.ts";

const runs: ArmRun[] = [];
for (const run of await listRuns()) {
  for (const arm of ARMS) {
    const recorded = await readArm(run, arm);
    if (recorded.sessions.length > 0) runs.push({ run, arm, ...recorded });
  }
}
await mkdir(at("site"), { recursive: true });
await writeFile(at("site/index.html"), resultsPage(runs, WORDS, await readFile(at("src/site/site.css"), "utf8")));
console.log(`site/index.html, from ${runs.reduce((sum, r) => sum + r.sessions.length, 0)} sessions`);
