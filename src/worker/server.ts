/** The worker's only connection to anything: an MCP server over stdio for one folder (REQ-WORK-001). */
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { handleLine } from "../lib/mcp.ts";
import { ARMS } from "../lib/report.ts";
import { PARTS } from "../lib/rounds.ts";
import { toolsFor, Workspace } from "./workspace.ts";

const { WORK_DIR: dir, WORK_LOG: logFile, WORK_PART, WORK_ARM, WORK_FROM, WORK_TO } = process.env;
const arm = ARMS.find((a) => a === WORK_ARM);
const part = PARTS.find((p) => p === WORK_PART);
if (!dir || !logFile || !arm || !part || !WORK_FROM || !WORK_TO) throw new Error("WORK_DIR, WORK_LOG, WORK_PART, WORK_ARM, WORK_FROM and WORK_TO are needed");
const workspace = new Workspace(dir, part, arm, Number(WORK_FROM), Number(WORK_TO));
const tools = toolsFor(part, arm);

// One call at a time, in order.
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const answer = await handleLine(line, tools, (name, input) => workspace.call(name, input));
  await writeFile(logFile, JSON.stringify(workspace.log));
  if (answer !== null) process.stdout.write(`${answer}\n`);
}
await workspace.close();
