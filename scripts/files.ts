import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Findings } from "../src/lib/hidden.ts";
import { FindingsFile, SessionSchema, type Session } from "../src/lib/record.ts";
import type { Arm } from "../src/lib/report.ts";
import { scoreArm, scoreRound, type ArmScore } from "../src/lib/score.ts";

export const at = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));
export const roundDir = (run: string, arm: Arm, n: number): string => at(`runs/${run}/${arm}/${String(n).padStart(2, "0")}`);
export const readSession = async (dir: string): Promise<Session> => SessionSchema.parse(JSON.parse(await readFile(`${dir}/session.json`, "utf8")));
export const readFindings = async (dir: string): Promise<Findings> => FindingsFile.parse(JSON.parse(await readFile(`${dir}/findings.json`, "utf8")));

export async function listRuns(): Promise<string[]> {
  if (!existsSync(at("runs"))) return [];
  return (await readdir(at("runs"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/** The recorded rounds of one arm, in order. */
export async function readArm(run: string, arm: Arm): Promise<{ sessions: Session[]; findings: Findings[]; score: ArmScore }> {
  const sessions: Session[] = [];
  const findings: Findings[] = [];
  for (let n = 1; n <= 20; n += 1) {
    if (!existsSync(`${roundDir(run, arm, n)}/session.json`)) continue;
    sessions.push(await readSession(roundDir(run, arm, n)));
    findings.push(await readFindings(roundDir(run, arm, n)));
  }
  const rounds = sessions.map((s, i) => scoreRound(s, findings[i] ?? {}, findings[i - 1] ?? {}));
  return { sessions, findings, score: scoreArm(sessions, rounds) };
}
