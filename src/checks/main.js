/** Runs hidden checks on one desk.js in a locked-down process: node main.js <desk.js> <round> <ids> [notes]. */
import { pathToFileURL } from "node:url";
import { runCheck } from "./checks.js";
import { NOTE_CHECKS } from "./notes.js";

const [, , file, round, ids, notes] = process.argv;
const results = {};
let create = null;
try {
  ({ createDesk: create } = await import(pathToFileURL(file).href));
} catch (error) {
  for (const id of ids.split(",")) results[id] = `desk.js can't be loaded: ${String(error).slice(0, 200)}`;
}
if (create) for (const id of ids.split(",")) results[id] = runCheck(id, create, Number(round), notes ? NOTE_CHECKS[id] : undefined);
process.stdout.write(`\n@@${JSON.stringify(results)}\n`);
