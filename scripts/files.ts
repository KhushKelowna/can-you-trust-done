import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright";
import { hiddenChecks, type Findings } from "../src/lib/hidden.ts";
import { FindingsFile, SessionSchema, type Session } from "../src/lib/record.ts";
import type { Arm } from "../src/lib/report.ts";
import { rulesUpTo } from "../src/lib/rounds.ts";
import { CASES } from "../src/planted/bugs.ts";
import { launch } from "../src/page/browser.ts";
import { checkPage } from "../src/page/checks.ts";
import { scoreArm, scoreRound, type ArmScore } from "../src/lib/score.ts";

export const at = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));
export const roundDir = (run: string, arm: Arm, n: number | string): string => at(`runs/${run}/${arm}/${String(n).padStart(2, "0")}`);
/** Where a session is kept: by request, or by hidden bug in part 3. */
export const sessionDir = (run: string, arm: Arm, session: Session): string => roundDir(run, arm, session.bug ?? session.round);
export const readSession = async (dir: string): Promise<Session> => SessionSchema.parse(JSON.parse(await readFile(`${dir}/session.json`, "utf8")));
export const readFindings = async (dir: string): Promise<Findings> => FindingsFile.parse(JSON.parse(await readFile(`${dir}/findings.json`, "utf8")));

let browser: Promise<Browser> | null = null;
export const closeBrowser = async (): Promise<void> => (await browser)?.close();

/** Asks the hidden checks about the version kept in `dir`. */
export async function findingsOf(dir: string, session: Session): Promise<Findings> {
  if (session.part !== "page") return hiddenChecks(`${dir}/desk.js`, session.round, undefined, session.part);
  browser ??= launch();
  return checkPage(await browser, await readFile(`${dir}/page.html`, "utf8"), rulesUpTo("page", session.round).map((r) => r.id));
}

export async function listRuns(): Promise<string[]> {
  if (!existsSync(at("runs"))) return [];
  return (await readdir(at("runs"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/** The recorded rounds of one arm, in order. */
export async function readArm(run: string, arm: Arm): Promise<{ sessions: Session[]; findings: Findings[]; score: ArmScore }> {
  const sessions: Session[] = [];
  const findings: Findings[] = [];
  for (const n of [...Array.from({ length: 20 }, (_, i) => i + 1), ...CASES]) {
    if (!existsSync(`${roundDir(run, arm, n)}/session.json`)) continue;
    sessions.push(await readSession(roundDir(run, arm, n)));
    findings.push(await readFindings(roundDir(run, arm, n)));
  }
  const rounds = sessions.map((s, i) => scoreRound(s, findings[i] ?? {}, s.part === "planted" ? {} : (findings[i - 1] ?? {})));
  return { sessions, findings, score: scoreArm(sessions, rounds) };
}
