import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDesk as starter } from "../../start/desk.js";
import { roundOf, ROUNDS, rulesUpTo } from "../lib/rounds.ts";
import { CHECK_IDS, runCheck } from "./checks.js";
import { MUTANTS } from "./mutants.ts";
import { createDesk } from "./reference.js";

const ids = rulesUpTo("desk", 20).map((r) => r.id);
const source = readFileSync(new URL("./reference.js", import.meta.url), "utf8");

describe("hidden checks", () => {
  it("REQ-CHECK-001: every rule has exactly one check and one deliberate break", () => {
    expect(CHECK_IDS).toEqual(ids);
    expect(MUTANTS.map((m) => m.rule)).toEqual(ids);
  });

  it("REQ-CHECK-002: a correct desk passes every check, from the round a rule arrives to the last", () => {
    const failed = ids.flatMap((id) => ROUNDS.desk.filter((r) => r.n >= roundOf(id)).flatMap((r) => runCheck(id, createDesk, r.n) ?? []));
    expect(failed).toEqual([]);
  });

  it("REQ-CHECK-002: the starter app passes none of them", () => {
    expect(ids.filter((id) => runCheck(id, starter, roundOf(id)) === null)).toEqual([]);
  });

  it.each(MUTANTS.map((m) => [m.rule, m] as const))("REQ-CHECK-003: the check for %s notices its own break", async (rule, { find, put }) => {
    expect(source.split(find)).toHaveLength(2);
    const broken = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source.replace(find, () => put))}`)) as { createDesk: typeof createDesk };
    expect(runCheck(rule, broken.createDesk, ROUNDS.desk.length)).not.toBeNull();
  });
});
