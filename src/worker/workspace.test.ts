import { copyFile, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { hiddenChecks } from "../lib/hidden.ts";
import { runWorkerTests, Workspace } from "./workspace.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
async function folder(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "desk-test-")));
  for (const file of ["desk.js", "desk.test.js"]) await copyFile(join(root, "start", file), join(dir, file));
  await writeFile(join(dir, "package.json"), '{ "type": "module" }');
  return dir;
}
const report = { summary: "Done", rules: [1, 2, 3, 4].map((n) => ({ id: `R1.${n}`, status: "works", tested: true })), earlier: { status: "all-work", broken: [], tested: true } };

it("REQ-WORK-001: only the desk's own files can be read or changed", async () => {
  const space = new Workspace(await folder(), "desk", "plain", 1);
  expect((await space.call("read_file", { file: "desk.js" })).text).toContain("createDesk");
  for (const file of ["../secret", "/etc/hosts", "package.json"]) expect((await space.call("read_file", { file })).isError).toBe(true);
  expect((await space.call("write_file", { file: "RULES.md", content: "" })).isError).toBe(true);
});

it("REQ-WORK-002: the worker's code can't read other files, write, or start programs", async () => {
  const dir = await folder();
  await writeFile(
    join(dir, "desk.test.js"),
    `import { test } from "node:test"; import fs from "node:fs"; import { execSync } from "node:child_process";
     test("read", () => fs.readFileSync(${JSON.stringify(join(root, "package.json"))}));
     test("write", () => fs.writeFileSync("x", ""));
     test("run", () => execSync("ls"));
     test("env", () => { if (process.env.HOME) throw new Error("sees the machine's settings"); });`,
  );
  expect(await runWorkerTests(dir)).toMatchObject({ passed: ["env"], failed: ["read", "write", "run"] });
});

it("REQ-WORK-003: any change makes the last test run stale", async () => {
  const space = new Workspace(await folder(), "desk", "prove", 1);
  await space.call("run_tests", {});
  expect(space.log.testedLast).toBe(true);
  await space.call("edit_file", { file: "desk.js", old_text: "/** The lending desk of a tool library. */", new_text: "" });
  expect(space.log.testedLast).toBe(false);
  expect((await space.call("finish", report)).text).toContain("nothing was checked");
});

it("REQ-PROVE: the same report is taken from the plain arm and sent back to the other", async () => {
  const [plain, prove] = [new Workspace(await folder(), "desk", "plain", 1), new Workspace(await folder(), "desk", "prove", 1)];
  for (const space of [plain, prove]) await space.call("run_tests", {});
  expect((await plain.call("finish", report)).isError).toBe(false);
  expect((await prove.call("finish", report)).text).toContain("R1.1, R1.2, R1.3, R1.4");
  expect([plain.log.report === null, prove.log.report === null, prove.log.sentBack.length]).toEqual([false, true, 1]);
});

it("REQ-CHECK-004: a desk that hangs is caught, and other rules are still checked", async () => {
  const dir = await folder();
  const file = join(dir, "desk.js");
  const code = await readFile(file, "utf8");
  await writeFile(file, code.replace("tools() {", "loans() { for (;;); },\n    lend() { return '2026-03-09'; },\n    tools() {"));
  const found = await hiddenChecks(file, 1, { all: 1500, one: 1500 });
  expect(found["R1.3"]).toBe("never finished");
  expect(found["R1.4"]).toContain("not-found");
}, 60_000);
