import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rulesUpTo } from "../lib/rounds.ts";
import { launch } from "./browser.ts";
import { checkPage, PAGE_CHECK_IDS } from "./checks.ts";
import { PAGE_MUTANTS } from "./mutants.ts";

const ids = rulesUpTo("page", 6).map((r) => r.id);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const reference = read("./reference.html");
let browser: Browser;
beforeAll(async () => void (browser = await launch()));
afterAll(() => browser.close());

describe.concurrent("hidden checks of the page", { timeout: 60_000 }, () => {
  it("REQ-CHECK-001: every rule has exactly one check and one deliberate break", () => {
    expect(PAGE_CHECK_IDS).toEqual(ids);
    expect(PAGE_MUTANTS.map((m) => m.rule)).toEqual(ids);
  });
  it.each(ids)("REQ-CHECK-002: a correct page passes %s", async (id) => {
    expect(await checkPage(browser, reference, [id])).toEqual({ [id]: null });
  });
  it.each(PAGE_MUTANTS.map((m) => [m.rule, m] as const))("REQ-CHECK-003: the check for %s notices its own break", async (id, { find, put }) => {
    expect(reference.split(find)).toHaveLength(2);
    const found = await checkPage(browser, reference.replace(find, () => put), [id]);
    expect(found[id]).not.toBeNull();
    expect(found[id]).not.toMatch(/Timeout|SyntaxError|never finished/);
  });
});
