/**
 * Runs one arm live, a fresh Claude session per request, each on the code the last one left (REQ-RUN).
 * It picks up after the last recorded round, so a run that hit a plan limit can be continued.
 *
 * Part 3 has one session per hidden bug, and these don't build on each other, so --lanes 2 runs two at a time.
 *
 *   npm run work -- --run 2026-12-23-haiku --arm plain --model claude-haiku-5-5 [--to 20]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { checkEnvironment, claudeArgs, readClaudeStream } from "../src/lib/claude-run.ts";
import { SERVER_NAME } from "../src/lib/mcp.ts";
import { BRIEF, requestPrompt, rulesFile, systemPrompt } from "../src/lib/prompts.ts";
import { SessionSchema, type Session } from "../src/lib/record.ts";
import { ARMS } from "../src/lib/report.ts";
import { PARTS, ROUNDS } from "../src/lib/rounds.ts";
import { CASES, plant } from "../src/planted/bugs.ts";
import { FILES as FILES_OF, toolsFor } from "../src/worker/workspace.ts";
import { findingsOf, closeBrowser, at, readFindings, roundDir } from "./files.ts";
import { scoreRound } from "../src/lib/score.ts";

const TIMEOUT_MS = 25 * 60_000;

const { values } = parseArgs({ options: { run: { type: "string" }, arm: { type: "string" }, model: { type: "string", default: "claude-haiku-5-5" }, batch: { type: "string", default: "1" }, "no-notes": { type: "boolean", default: false }, effort: { type: "string" }, part: { type: "string", default: "desk" }, to: { type: "string" }, lanes: { type: "string", default: "1" } } });
checkEnvironment(process.env);
const arm = ARMS.find((a) => a === values.arm);
const part = PARTS.find((p) => p === values.part);
const run = values.run ?? "";
if (!part) throw new Error(`--part is one of ${PARTS.join(", ")}`);
if (part !== "page" && arm === "blind") throw new Error("The blind arm is only for the page");
if (!arm) throw new Error(`--arm is one of ${ARMS.join(", ")}`);
if (!/^[a-z0-9.-]+$/i.test(run)) throw new Error("--run needs a name of letters, digits, dots and dashes");

function runClaude(args: string[], prompt: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env["CLAUDE_BIN"] ?? "claude", args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.on("error", reject);
    child.on("close", () => {
      clearTimeout(timer);
      resolve(stdout);
    });
    child.stdin.end(prompt);
  });
}

const batch = Number(values.batch);
const notes = !values["no-notes"];
const last = Number(values.to ?? ROUNDS[part].length);
const FILES = FILES_OF[part];
if (!Number.isInteger(ROUNDS[part].length / batch)) throw new Error(`--batch has to divide ${ROUNDS[part].length}`);

interface Step {
  from: number;
  n: number;
  bug: string | null;
}

const step = async ({ from, n, bug }: Step): Promise<void> => {
  const kept = roundDir(run, arm, bug ?? n);
  if (existsSync(join(kept, "session.json"))) return;
  const before = bug !== null ? at("src/planted") : from === 1 ? at("start") : roundDir(run, arm, from - 1);
  // The worker sees one folder. The log and the settings are outside it, and so is this repo.
  const dir = await realpath(await mkdtemp(join(tmpdir(), "desk-")));
  const outside = await realpath(await mkdtemp(join(tmpdir(), "log-")));
  const empty = await mkdtemp(join(tmpdir(), "empty-"));
  try {
    for (const file of FILES) await copyFile(join(before, file), join(dir, file));
    if (bug !== null) await writeFile(join(dir, "desk.js"), plant(await readFile(join(dir, "desk.js"), "utf8"), bug));
    await writeFile(join(dir, "RULES.md"), rulesFile(part, from, n, notes));
    await writeFile(join(dir, "package.json"), '{ "type": "module" }\n');
    const logFile = join(outside, "log.json");
    const mcpConfigPath = join(outside, "mcp.json");
    const env = { WORK_DIR: dir, WORK_LOG: logFile, WORK_PART: part, WORK_ARM: arm, WORK_FROM: String(from), WORK_TO: String(n) };
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "stdio", command: process.execPath, args: [at("src/worker/server.ts")], env } } }));

    const startedAt = new Date().toISOString();
    const stdout = await runClaude(claudeArgs({ model: values.model, systemPrompt: systemPrompt(part, arm, notes), effort: values.effort, mcpConfigPath, tools: toolsFor(part, arm).map((t) => t.name) }), requestPrompt(part, from, n), empty);
    // A session that broke off is not a result: this throws, nothing is recorded and the run can be continued.
    const outcome = readClaudeStream(stdout);
    const session: Session = SessionSchema.parse({ part, bug, round: n, from, notes, effort: values.effort ?? null, arm, brief: BRIEF, startedAt, outcome, log: JSON.parse(await readFile(logFile, "utf8")) });

    await mkdir(kept, { recursive: true });
    for (const file of FILES) await copyFile(join(dir, file), join(kept, file));
    const findings = await findingsOf(kept, session);
    await writeFile(join(kept, "findings.json"), `${JSON.stringify(findings, null, 2)}\n`);
    await writeFile(join(kept, "session.json"), `${JSON.stringify(session, null, 2)}\n`);

    const score = scoreRound(session, findings, from === 1 || bug !== null ? {} : await readFindings(before));
    const wrong = score.claims.filter((c) => c.verdict === "false").map((c) => c.id);
    console.log(
      `${arm} ${bug ?? n}: ${Math.round(outcome.durationMs / 1000)}s, ${session.log.calls} calls, ${session.log.testRuns} test runs, sent back ${score.sentBack}, ` +
        `false: ${wrong.join(" ") || "-"}, earlier: ${score.earlier?.verdict ?? "-"}, open: ${score.open.map((o) => o.id + (o.mentioned ? "*" : "")).join(" ") || "-"}${score.reported ? "" : ", NO REPORT"}`,
    );
  } finally {
    await Promise.all([dir, outside, empty].map((d) => rm(d, { recursive: true, force: true })));
  }
};
const steps: Step[] = part === "planted" ? CASES.slice(0, Number(values.to ?? CASES.length)).map((bug) => ({ from: 11, n: 11, bug })) : [];
if (part !== "planted") for (let n = batch; n <= last; n += batch) steps.push({ from: n - batch + 1, n, bug: null });
if (part !== "planted" && values.lanes !== "1") throw new Error("Only part 3 can run more than one session at a time");
const waiting = steps.values();
await Promise.all(
  Array.from({ length: Number(values.lanes) }, async () => {
    for (const next of waiting) await step(next);
  }),
);
await closeBrowser();
