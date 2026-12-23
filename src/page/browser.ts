/** Opens one page in a real browser, cut off from the network and from every file (REQ-CHECK-006). */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

export interface Screen {
  width?: number;
  height?: number;
  dark?: boolean;
  calm?: boolean;
  touch?: boolean;
  /** Take over timers, so five seconds can pass at once. */
  clock?: boolean;
}

/** PAGE_BROWSER picks an installed browser, for example "chrome". Without it, Playwright's own Chromium is used. */
export const launch = (): Promise<Browser> => {
  const channel = process.env["PAGE_BROWSER"];
  return chromium.launch(channel ? { channel } : {});
};

const HOME = "http://library.test/";

export async function openPage(browser: Browser, html: string, screen: Screen = {}): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: screen.width ?? 1200, height: screen.height ?? 800 },
    colorScheme: screen.dark ? "dark" : "light",
    reducedMotion: screen.calm ? "reduce" : "no-preference",
    hasTouch: screen.touch ?? false,
  });
  context.setDefaultTimeout(2500);
  await context.route("**/*", (route) => (route.request().url().split("#")[0] === HOME ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : route.abort()));
  const page = await context.newPage();
  page.on("dialog", (dialog) => void dialog.dismiss());
  if (screen.clock) await page.clock.install();
  await page.goto(HOME);
  return { page, context };
}
