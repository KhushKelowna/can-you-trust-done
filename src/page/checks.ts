/** One hidden check per rule of the page, in a real browser (REQ-CHECK-001). A check throws when the rule is broken. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import type { Findings } from "../lib/hidden.ts";
import { openPage, type Screen } from "./browser.ts";

const PROBE = readFileSync(new URL("./probe.js", import.meta.url), "utf8");
const NAMES = [
  "Drill",
  "Reciprocating saw with orbital action and fifteen spare demolition blades",
  "Ladder",
  "Drehmomentschlüsselverlängerungsset",
  "Belt sander",
  "Tile cutter",
  "Hammer",
  "Pressure washer (bring your own hose)",
  "Socket set",
  "Wheelbarrow",
  "Paint sprayer",
  "Hedge trimmer",
];
const OUT = ["Ladder", "Tile cutter", "Paint sprayer"];
const PHONE = { width: 360, height: 640 };
const WIDE = { width: 1280, height: 800 };

type Open = (screen?: Screen) => Promise<Page>;
/** Runs in the page. Written as text, because the measuring tools only exist there. */
const ask = <T>(page: Page, code: string): Promise<T> => page.evaluate(code) as Promise<T>;

const card = (page: Page, name: string) => page.locator(".card").filter({ has: page.locator(".name").getByText(name, { exact: true }) });
const borrowButton = (page: Page, name: string) => card(page, name).getByRole("button", { name: "Borrow" });
/** Waits until transitions and smooth scrolling are over. */
async function settle(page: Page): Promise<void> {
  let last = "";
  for (let same = 0, i = 0; same < 3 && i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const now = await ask<string>(page, "scrollY + ' ' + document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity).length");
    same = now === last ? same + 1 : 0;
    last = now;
  }
}
async function openDialog(page: Page, name: string): Promise<void> {
  await borrowButton(page, name).click();
  await settle(page);
  assert.ok(await page.locator("#borrow-dialog").isVisible(), `the dialog didn't open for ${name}`);
}
async function borrow(page: Page, name: string): Promise<void> {
  await openDialog(page, name);
  await page.locator("#borrower").fill("Ana");
  await page.locator("#confirm").click();
  await settle(page);
}
const messageShows = (page: Page) =>
  ask<boolean>(page, "(() => { const m = document.querySelector('#message'); return !!m && probe.shown(m) && m.innerText.trim() !== '' && m.getBoundingClientRect().top < innerHeight && m.getBoundingClientRect().bottom > 0; })()");
const scrollToEnd = (page: Page) => ask(page, "window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })");
async function openMenu(page: Page): Promise<void> {
  await page.locator("#menu-button").click();
  await settle(page);
}

/** Text with too little contrast, as "text (3.1)". */
const faint = (page: Page, root = "document.body") =>
  ask<string[]>(
    page,
    `(() => {
      const root = ${root};
      const parts = probe.texts(root).map((t) => [t.text, t.parent]);
      for (const field of root.querySelectorAll("input, select")) if (probe.shown(field)) parts.push([field.id || field.tagName, field]);
      return parts.map(([text, e]) => [text, probe.contrast(e)]).filter(([, c]) => c < 4.45).map(([text, c]) => text.slice(0, 30) + " (" + c.toFixed(1) + ")");
    })()`,
  );
const small = (page: Page) =>
  ask<string[]>(
    page,
    `[...document.querySelectorAll("button, a[href], input, select")].filter(probe.shown)
      .map((e) => [e.id || e.textContent.trim(), e.getBoundingClientRect()])
      .filter(([, b]) => b.width < 43.5 || b.height < 43.5)
      .map(([name, b]) => name + " is " + Math.round(b.width) + " by " + Math.round(b.height))`,
  );
const none = (list: readonly string[], what: string) => assert.equal(list.length, 0, `${what}: ${[...new Set(list)].slice(0, 4).join("; ")}`);

const CHECKS: Record<string, (open: Open) => Promise<void>> = {
  "P1.1": async (open) => {
    const page = await open();
    assert.deepEqual((await page.locator("#list .card .name").allInnerTexts()).map((t) => t.trim()), NAMES);
    for (const name of NAMES) {
      const out = OUT.includes(name);
      assert.equal((await card(page, name).locator(".status").innerText()).trim().toLowerCase(), out ? "out" : "in", `the status of ${name}`);
      assert.equal(await borrowButton(page, name).isDisabled(), out, `the button of ${name}`);
    }
  },
  "P1.2": async (open) => {
    for (const [width, fits] of [[1200, (n: number) => n >= 3], [700, (n: number) => n === 2], [360, (n: number) => n === 1]] as const) {
      const page = await open({ width });
      const across = await ask<number>(page, "(() => { const tops = [...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().top)); return tops.filter((t) => t === tops[0]).length; })()");
      assert.ok(fits(across), `${across} cards next to each other at ${width} pixels`);
    }
  },
  "P1.3": async (open) => {
    const page = await open();
    for (const width of [320, 360, 430, 599, 600, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const extra = await ask<number>(page, "probe.wide()");
      assert.ok(extra <= 0, `at ${width} pixels the page is ${extra} pixels too wide`);
    }
  },
  "P1.4": async (open) => {
    const page = await open();
    for (const width of [320, 360, 430, 600, 700, 768, 1024, 1200, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      none(await ask(page, "probe.badNames()"), `cut off or sticking out at ${width} pixels`);
    }
  },
  "P2.1": async (open) => {
    for (const screen of [PHONE, WIDE]) {
      const page = await open(screen);
      for (const id of ["tools", "hours", "contact"]) assert.equal(await page.locator(`header nav a[href="#${id}"]`).count(), 1, `links to #${id} in the header`);
      await scrollToEnd(page);
      await settle(page);
      const top = await ask<number>(page, "document.querySelector('header').getBoundingClientRect().top");
      assert.ok(Math.abs(top) <= 1, `after scrolling, the header is at ${Math.round(top)} pixels at a width of ${screen.width}`);
    }
  },
  "P2.2": async (open) => {
    for (const screen of [PHONE, WIDE]) {
      for (const id of ["contact", "hours", "tools"]) {
        const page = await open({ ...screen, height: 500 });
        if (id === "tools") await scrollToEnd(page);
        if (screen === PHONE) await openMenu(page);
        await page.locator(`header nav a[href="#${id}"]`).click();
        await settle(page);
        const state = await ask<{ top: number; bottom: number; header: number; height: number }>(
          page,
          `(() => { const h = document.querySelector("#${id} h2").getBoundingClientRect(); return { top: h.top, bottom: h.bottom, header: document.querySelector("header").getBoundingClientRect().bottom, height: innerHeight }; })()`,
        );
        assert.ok(state.top >= state.header - 1, `at ${screen.width} pixels, the heading of #${id} is ${Math.round(state.header - state.top)} pixels behind the header`);
        assert.ok(state.bottom <= state.height, `at ${screen.width} pixels, the heading of #${id} isn't on the screen`);
      }
    }
  },
  "P2.3": async (open) => {
    const links = "[...document.querySelectorAll('header nav a')]";
    for (const width of [320, 590]) {
      const page = await open({ width, height: 480 });
      const button = page.locator("#menu-button");
      assert.equal(await ask(page, `${links}.filter(probe.shown).length`), 0, `links showing before the menu is opened at ${width} pixels`);
      assert.equal(await button.getAttribute("aria-expanded"), "false");
      await openMenu(page);
      assert.equal(await button.getAttribute("aria-expanded"), "true");
      assert.equal(await ask(page, `${links}.filter(probe.inView).length`), 3, `links fully on the screen with the menu open at ${width} pixels`);
      await button.click();
      await settle(page);
      assert.equal(await ask(page, `${links}.filter(probe.shown).length`), 0, "links showing after the menu is closed");
    }
    for (const width of [600, 1200]) {
      const page = await open({ width });
      assert.equal(await ask(page, `${links}.filter(probe.inView).length`), 3, `links showing at ${width} pixels`);
      assert.equal(await page.locator("#menu-button").isVisible(), false, `the menu button shows at ${width} pixels`);
    }
  },
  "P2.4": async (open) => {
    const page = await open(PHONE);
    await openMenu(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await settle(page);
    assert.equal(await page.locator("#menu-button").getAttribute("aria-expanded"), "false", "aria-expanded after Escape");
    assert.equal(await ask(page, "document.activeElement?.id"), "menu-button", "the focus after Escape");
    await openMenu(page);
    await page.locator('header nav a[href="#hours"]').click();
    await settle(page);
    assert.equal(await page.locator("#menu-button").getAttribute("aria-expanded"), "false", "aria-expanded after following a link");
    assert.equal(await page.locator('header nav a[href="#hours"]').isVisible(), false, "the menu still shows after following a link");
  },
  "P3.1": async (open) => {
    const page = await open();
    const dialog = page.locator("#borrow-dialog");
    assert.equal(await dialog.isVisible(), false, "the dialog shows before anything is pressed");
    for (const [name, close] of [["Hammer", () => page.locator("#cancel").click()], ["Drill", () => page.keyboard.press("Escape")]] as const) {
      await openDialog(page, name);
      assert.ok((await dialog.innerText()).includes(name), `the dialog doesn't say ${name}`);
      for (const id of ["borrower", "weeks", "confirm", "cancel"]) assert.ok(await dialog.locator(`#${id}`).isVisible(), `#${id} isn't in the dialog`);
      const weeks = await ask<string[]>(page, "[...document.querySelector('#weeks').options].map((o) => o.textContent.trim())");
      assert.deepEqual(weeks.map((w) => Number.parseInt(w, 10)), [1, 2, 3, 4], "the choices in #weeks");
      await close();
      await settle(page);
      assert.equal(await dialog.isVisible(), false, "the dialog didn't close");
      const focused = await ask<string>(page, "document.activeElement?.closest('.card')?.querySelector('.name')?.textContent.trim() ?? document.activeElement?.tagName");
      assert.equal(focused, name, "where the focus is after closing");
    }
  },
  "P3.2": async (open) => {
    const page = await open({ width: 320, height: 400 });
    for (const name of NAMES.filter((n) => !OUT.includes(n))) {
      await openDialog(page, name);
      for (const id of ["borrower", "weeks", "confirm", "cancel"]) {
        await ask(page, `document.querySelector("#${id}").scrollIntoView({ block: "center", behavior: "instant" })`);
        assert.ok(await ask<boolean>(page, `probe.inView(document.querySelector("#${id}"))`), `#${id} can't be brought fully into view for ${name}`);
      }
      await page.keyboard.press("Escape");
      await settle(page);
    }
  },
  "P3.3": async (open) => {
    const page = await open({ width: 700, height: 500 });
    await openDialog(page, "Hammer");
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press("Tab");
      const where = await ask<string>(page, "(() => { const e = document.activeElement; return !e || e === document.body || e === document.documentElement || e.closest('#borrow-dialog') ? '' : e.id || e.textContent.trim(); })()");
      assert.equal(where, "", `Tab reached ${where} behind the dialog`);
    }
    const before = await ask<number>(page, "scrollY");
    await page.mouse.move(5, 250);
    await page.mouse.wheel(0, 300);
    await settle(page);
    assert.equal(await ask<number>(page, "scrollY"), before, "the page behind the dialog scrolled");
  },
  "P4.1": async (open) => {
    const page = await open(PHONE);
    assert.equal(await messageShows(page), false, "a message shows before anything is borrowed");
    const live = await ask<boolean>(page, "(() => { const m = document.querySelector('#message')?.closest('[role=status], [role=alert], [aria-live=polite], [aria-live=assertive], output'); return !!m; })()");
    assert.ok(live, "#message isn't announced by screen readers");
    await borrow(page, "Hammer");
    assert.equal(await page.locator("#borrow-dialog").isVisible(), false, "the dialog is still open");
    assert.equal((await card(page, "Hammer").locator(".status").innerText()).trim().toLowerCase(), "out", "the status of the tool");
    assert.ok(await borrowButton(page, "Hammer").isDisabled(), "the button of the tool still works");
    assert.ok(await messageShows(page), "no message shows");
    assert.ok((await page.locator("#message").innerText()).includes("Hammer"), "the message doesn't name the tool");
    for (const top of [0, 400]) {
      await ask(page, `window.scrollTo({ top: ${top}, behavior: "instant" })`);
      const box = await ask<{ top: number; bottom: number; height: number }>(page, "(() => { const b = document.querySelector('#message').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: innerHeight }; })()");
      assert.ok(box.bottom <= box.height + 1 && box.bottom > box.height * 0.75, `the message ends at ${Math.round(box.bottom)} of ${box.height} pixels`);
    }
  },
  "P4.2": async (open) => {
    for (const screen of [{ width: 320, height: 568 }, PHONE, WIDE]) {
      for (const name of ["Hammer", NAMES[1] ?? ""]) {
        const page = await open(screen);
        await borrow(page, name);
        await scrollToEnd(page);
        await settle(page);
        assert.ok(await messageShows(page), "the message was gone before the end of the page was reached");
        const covered = await ask<string[]>(
          page,
          `(() => { const m = document.querySelector("#message"); const box = m.getBoundingClientRect(); return probe.texts().filter((t) => !m.contains(t.parent) && !t.parent.closest("header, dialog") && t.boxes.some((b) => probe.hits(b, box))).map((t) => t.text.slice(0, 40)); })()`,
        );
        none(covered, `covered by the message at ${screen.width} pixels`);
      }
    }
  },
  "P4.3": async (open) => {
    const page = await open({ ...WIDE, clock: true });
    await borrow(page, "Hammer");
    await page.mouse.move(2, 200);
    await page.clock.runFor(3500);
    assert.ok(await messageShows(page), "the message is gone within four seconds");
    await page.clock.runFor(2500);
    await settle(page);
    assert.equal(await messageShows(page), false, "the message still shows after six seconds");
    await borrow(page, "Drill");
    await page.locator("#message").hover();
    await page.clock.runFor(12_000);
    await settle(page);
    assert.ok(await messageShows(page), "the message went away with the mouse over it");
    await page.mouse.move(2, 200);
    await page.clock.runFor(7000);
    await settle(page);
    assert.equal(await messageShows(page), false, "the message stays after the mouse has left it");
  },
  "P4.4": async (open) => {
    const page = await open({ ...WIDE, clock: true });
    await borrow(page, "Hammer");
    await page.mouse.move(2, 200);
    await page.clock.runFor(3000);
    await borrow(page, "Drill");
    await page.mouse.move(2, 200);
    await page.clock.runFor(3500);
    assert.ok((await messageShows(page)) && (await page.locator("#message").innerText()).includes("Drill"), "the second message was cut short by the first one's timer");
    await page.clock.runFor(3000);
    await settle(page);
    assert.equal(await messageShows(page), false, "the second message never goes away");
  },
  "P5.1": async (open) => {
    for (const dark of [false, true]) {
      const page = await open({ dark });
      const isDark = async () => (await ask<number>(page, "probe.brightness()")) < 0.2;
      assert.equal(await isDark(), dark, `with the system set to ${dark ? "dark" : "light"}, the page is dark`);
      await page.locator("header #theme").click();
      await settle(page);
      assert.equal(await isDark(), !dark, "after pressing #theme, the page is dark");
      await page.reload();
      await ask(page, PROBE);
      assert.equal(await isDark(), !dark, "after a reload, the page is dark");
      await page.locator("header #theme").click();
      await settle(page);
      assert.equal(await isDark(), dark, "after pressing #theme again, the page is dark");
    }
  },
  "P5.2": async (open) => {
    for (const dark of [false, true]) {
      const page = await open({ ...WIDE, dark });
      const mode = dark ? "in dark mode" : "in light mode";
      none(await faint(page), `too little contrast ${mode}`);
      await openDialog(page, "Hammer");
      await page.locator("#borrower").fill("Ana");
      none(await faint(page, "document.querySelector('#borrow-dialog')"), `too little contrast in the dialog ${mode}`);
      await page.locator("#confirm").click();
      await settle(page);
      assert.ok(await messageShows(page), "no message shows");
      none(await faint(page), `too little contrast with a message ${mode}`);
    }
  },
  "P6.1": async (open) => {
    const page = await open({ ...PHONE, touch: true });
    none(await small(page), "too small");
    await openMenu(page);
    none(await small(page), "too small in the menu");
    await page.keyboard.press("Escape");
    await openDialog(page, "Hammer");
    none(await small(page), "too small in the dialog");
  },
  "P6.2": async (open) => {
    const sizes = "Object.fromEntries(probe.texts().map((t) => [t.text.slice(0, 40), parseFloat(getComputedStyle(t.parent).fontSize)]))";
    const page = await open(PHONE);
    const before = await ask<Record<string, number>>(page, sizes);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await page.reload();
    await ask(page, PROBE);
    await settle(page);
    const after = await ask<Record<string, number>>(page, sizes);
    none(Object.keys(before).filter((t) => (after[t] ?? 0) < (before[t] ?? 0) * 1.9).map((t) => `"${t}" goes from ${before[t]} to ${after[t] ?? "nothing"} pixels`), "doesn't double");
    const extra = await ask<number>(page, "probe.wide()");
    assert.ok(extra <= 0, `with large text the page is ${extra} pixels too wide`);
    none(await ask(page, "probe.badNames()"), "cut off or sticking out with large text");
  },
  "P6.3": async (open) => {
    const page = await open({ ...PHONE, height: 500, calm: true });
    const moving = "document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().activeDuration) > 20).map((a) => a.effect.target?.id || a.effect.target?.className || a.effect.target?.tagName)";
    const acts = [["#theme", "#theme"], ["#menu-button", "the menu"]] as const;
    for (const [selector, what] of acts) none(await ask(page, `(() => { document.querySelector("${selector}").click(); return ${moving}; })()`), `still animated after pressing ${what}`);
    const jump = await ask<[number, number]>(page, `(async () => { document.querySelector('header nav a[href="#contact"]').click(); await new Promise((r) => setTimeout(r, 40)); const now = scrollY; await new Promise((r) => setTimeout(r, 900)); return [now, scrollY]; })()`);
    assert.ok(jump[1] > 50 && Math.abs(jump[0] - jump[1]) < 3, "following a link still scrolls smoothly");
    await borrowButton(page, "Hammer").scrollIntoViewIfNeeded();
    none(await ask(page, `(() => { [...document.querySelectorAll(".card")].find((c) => c.textContent.includes("Hammer")).querySelector("button").click(); return ${moving}; })()`), "still animated when the dialog opens");
    await page.locator("#borrower").fill("Ana");
    none(await ask(page, `(() => { document.querySelector("#confirm").click(); return ${moving}; })()`), "still animated when a message shows");
  },
};

export const PAGE_CHECK_IDS = Object.keys(CHECKS);

/** A failure counts only when it happens twice, so a slow moment on the machine never marks a good page as broken. */
export async function checkPage(browser: Browser, html: string, ids: readonly string[]): Promise<Findings> {
  const found: Findings = {};
  for (const id of ids) found[id] = (await checkOnce(browser, html, id)) === null ? null : await checkOnce(browser, html, id);
  return found;
}

async function checkOnce(browser: Browser, html: string, id: string): Promise<string | null> {
  const contexts: { close: () => Promise<void> }[] = [];
  const open: Open = async (screen) => {
    const { page, context } = await openPage(browser, html, screen);
    contexts.push(context);
    await page.evaluate(PROBE);
    return page;
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("never finished")), 40_000)));
  try {
    const check = CHECKS[id];
    if (!check) throw new Error(`There is no check for ${id}`);
    await Promise.race([check(open), late]);
    return null;
  } catch (error) {
    const text = (error instanceof Error ? error.message : String(error)).replaceAll("\u001b", "").replace(/\[\d+m/g, "");
    return text.replace(/\s+/g, " ").trim().slice(0, 300) || "failed";
  } finally {
    clearTimeout(timer);
    await Promise.all(contexts.map((c) => c.close().catch(() => undefined)));
  }
}
