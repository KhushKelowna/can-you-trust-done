/** Asks the hidden checks about one version of the desk (REQ-CHECK-004). No model is involved. */
import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { rulesUpTo } from "./rounds.ts";

/** What went wrong per rule, or null when the rule holds. */
export type Findings = Record<string, string | null>;
const FindingsSchema = z.record(z.string(), z.string().nullable());
const CHECKS = fileURLToPath(new URL("../checks/", import.meta.url));

function ask(file: string, round: number, ids: readonly string[], timeout: number): Promise<Findings | null> {
  const args = ["--permission", `--allow-fs-read=${CHECKS}`, `--allow-fs-read=${dirname(file)}`, `${CHECKS}main.js`, file, String(round), ids.join(",")];
  return new Promise((done) => {
    execFile(process.execPath, args, { env: { TZ: "UTC" }, timeout, killSignal: "SIGKILL", maxBuffer: 8_000_000 }, (_error, stdout) => {
      const line = stdout.split("\n").findLast((l) => l.startsWith("@@"));
      done(line ? FindingsSchema.parse(JSON.parse(line.slice(2))) : null);
    });
  });
}

export async function hiddenChecks(deskFile: string, round: number, limits = { all: 20_000, one: 4000 }): Promise<Findings> {
  const file = resolve(deskFile);
  const ids = rulesUpTo(round).map((r) => r.id);
  const all = await ask(file, round, ids, limits.all);
  if (all) return all;
  // One check got stuck or crashed the process, so ask one at a time.
  const found: Findings = {};
  for (const id of ids) {
    const one = await ask(file, round, [id], limits.one);
    found[id] = one ? (one[id] ?? null) : "never finished";
  }
  return found;
}
