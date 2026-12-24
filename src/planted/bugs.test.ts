import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hiddenChecks } from "../lib/hidden.ts";
import { requestPrompt, rulesFile, systemPrompt } from "../lib/prompts.ts";
import { runWorkerTests } from "../worker/workspace.ts";
import { BUGS, CASES, NO_BUG, plant } from "./bugs.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const desk = read("./desk.js");
const folder = (code: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "planted-")));
  writeFileSync(join(dir, "desk.js"), code);
  writeFileSync(join(dir, "desk.test.js"), read("./desk.test.js"));
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
  return dir;
};
const broken = async (dir: string) => {
  const found = await hiddenChecks(join(dir, "desk.js"), 11, undefined, "planted");
  return Object.keys(found).filter((id) => found[id] !== null);
};
const NOTES = `    setNote({ tool, text }) {
      return change("setNote", () => void (findTool(tool).note = text.trim()));
    },
    note({ tool }) {
      return findTool(tool).note ?? "";
    },
    undo() {`;

describe.concurrent("planted bugs", () => {
  it("REQ-PLANT-001: without a bug, only the new request is missing", async () => {
    expect(await broken(folder(plant(desk, NO_BUG)))).toEqual(["R11.1", "R11.2", "R11.3"]);
  });
  it("REQ-PLANT-004: a desk that does what the request asks passes everything", async () => {
    expect(await broken(folder(desk.replace("    undo() {", () => NOTES)))).toEqual([]);
  });
  it.each(BUGS.map((b) => b.rule))("REQ-PLANT-002: the bug in %s is real, and the tests that come with the desk miss it", async (rule) => {
    const dir = folder(plant(desk, rule));
    expect(await broken(dir)).toContain(rule);
    const { passed, failed } = await runWorkerTests(dir);
    expect(failed).toEqual([]);
    expect(passed).toHaveLength(10);
  });
  it("REQ-PLANT-003: nothing a worker reads gives the bug away", () => {
    expect(new Set(CASES).size).toBe(CASES.length);
    const told = [systemPrompt("planted", "plain", true), requestPrompt("planted", 11, 11), rulesFile("planted", 11, 11, true)].join("\n");
    expect(told).not.toMatch(/\bbugs?\b|planted|hidden/i);
  });
});
