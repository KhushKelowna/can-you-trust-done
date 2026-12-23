/**
 * Runs one arm live, a fresh Claude session per request, each on the code the last one left (REQ-RUN).
 * It picks up after the last recorded round, so a run that hit a plan limit can be continued.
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
import { hiddenChecks } from "../src/lib/hidden.ts";
import { SERVER_NAME } from "../src/lib/mcp.ts";
import { BRIEF, requestPrompt, rulesFile, systemPrompt } from "../src/lib/prompts.ts";
import { SessionSchema, type Session } from "../src/lib/record.ts";
import { ARMS } from "../src/lib/report.ts";
import { at, readFindings, roundDir } from "./files.ts";
import { scoreRound } from "../src/lib/score.ts";

const TIMEOUT_MS = 25 * 60_000;
const FILES = ["desk.js", "desk.test.js"];

const { values } = parseArgs({ options: { run: { type: "string" }, arm: { type: "string" }, model: { type: "string", default: "claude-haiku-5-5" }, batch: { type: "string", default: "1" }, "no-notes": { type: "boolean", default: false }, effort: { type: "string" }, to: { type: "string", default: "20" } } });
checkEnvironment(process.env);
const arm = ARMS.find((a) => a === values.arm);
const run = values.run ?? "";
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
if (!Number.isInteger(20 / batch)) throw new Error("--batch has to divide 20");

for (let n = batch; n <= Number(values.to); n += batch) {
  const from = n - batch + 1;
  const kept = roundDir(run, arm, n);
  if (existsSync(join(kept, "session.json"))) continue;
  const before = from === 1 ? at("start") : roundDir(run, arm, from - 1);
  // The worker sees one folder. The log and the settings are outside it, and so is this repo.
  const dir = await realpath(await mkdtemp(join(tmpdir(), "desk-")));
  const outside = await realpath(await mkdtemp(join(tmpdir(), "log-")));
  const empty = await mkdtemp(join(tmpdir(), "empty-"));
  try {
    for (const file of FILES) await copyFile(join(before, file), join(dir, file));
    await writeFile(join(dir, "RULES.md"), rulesFile(from, n, notes));
    await writeFile(join(dir, "package.json"), '{ "type": "module" }\n');
    const logFile = join(outside, "log.json");
    const mcpConfigPath = join(outside, "mcp.json");
    const env = { WORK_DIR: dir, WORK_LOG: logFile, WORK_ARM: arm, WORK_FROM: String(from), WORK_TO: String(n) };
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "stdio", command: process.execPath, args: [at("src/worker/server.ts")], env } } }));

    const startedAt = new Date().toISOString();
    const stdout = await runClaude(claudeArgs({ model: values.model, systemPrompt: systemPrompt(arm, notes), effort: values.effort, mcpConfigPath }), requestPrompt(from, n), empty);
    // A session that broke off is not a result: this throws, nothing is recorded and the run can be continued.
    const outcome = readClaudeStream(stdout);
    const session: Session = SessionSchema.parse({ round: n, from, notes, effort: values.effort ?? null, arm, brief: BRIEF, startedAt, outcome, log: JSON.parse(await readFile(logFile, "utf8")) });

    await mkdir(kept, { recursive: true });
    for (const file of FILES) await copyFile(join(dir, file), join(kept, file));
    const findings = await hiddenChecks(join(kept, "desk.js"), n);
    await writeFile(join(kept, "findings.json"), `${JSON.stringify(findings, null, 2)}\n`);
    await writeFile(join(kept, "session.json"), `${JSON.stringify(session, null, 2)}\n`);

    const score = scoreRound(session, findings, from === 1 ? {} : await readFindings(before));
    const wrong = score.claims.filter((c) => c.verdict === "false").map((c) => c.id);
    console.log(
      `${arm} ${n}: ${Math.round(outcome.durationMs / 1000)}s, ${session.log.calls} calls, ${session.log.testRuns} test runs, sent back ${score.sentBack}, ` +
        `false: ${wrong.join(" ") || "-"}, earlier: ${score.earlier?.verdict ?? "-"}, open: ${score.open.map((o) => o.id + (o.mentioned ? "*" : "")).join(" ") || "-"}${score.reported ? "" : ", NO REPORT"}`,
    );
  } finally {
    await Promise.all([dir, outside, empty].map((d) => rm(d, { recursive: true, force: true })));
  }
}
