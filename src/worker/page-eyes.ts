/** The worker's own look at its page, in a browser with no network (REQ-WORK-004). */
import type { Browser } from "playwright";
import { z } from "zod";
import { launch, openPage } from "../page/browser.ts";

const StepSchema = z.strictObject({ do: z.enum(["click", "type", "press", "hover", "scroll", "wait"]), on: z.string().optional(), value: z.string().optional() });
const InputSchema = z.strictObject({
  rule: z.string().regex(/^P\d+\.\d+$/).optional(),
  width: z.number().int().min(200).max(2560),
  height: z.number().int().min(200).max(2000),
  dark: z.boolean().default(false),
  less_motion: z.boolean().default(false),
  steps: z.array(StepSchema).max(20).default([]),
  script: z.string().max(10_000).optional(),
});
type Step = z.infer<typeof StepSchema>;

export const CHECK_PAGE = {
  name: "check_page",
  description: "Open the page in a real browser, do some steps, then run a script in it. You get what the script returned, any script errors and a picture of the screen. Every call starts with a fresh page.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["width", "height"],
    properties: {
      rule: { type: "string", description: 'The id of the rule this checks, for example "P1.3". The check passes when the script returns true. Leave it out to just look.' },
      width: { type: "integer", description: "Width of the screen in pixels." },
      height: { type: "integer", description: "Height of the screen in pixels." },
      dark: { type: "boolean", description: "The system is set to dark." },
      less_motion: { type: "boolean", description: "The system asks for less motion." },
      steps: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["do"],
          properties: {
            do: { type: "string", enum: ["click", "type", "press", "hover", "scroll", "wait"] },
            on: { type: "string", description: "A CSS selector, for click, type and hover. The first match is used." },
            value: { type: "string", description: "The text to type, the key to press (such as Tab or Escape), how far down to scroll in pixels, or how long to wait in milliseconds." },
          },
        },
      },
      script: { type: "string", description: "The body of an async function that runs in the page, for example: return document.documentElement.scrollWidth <= innerWidth" },
    },
  },
} as const;

export interface Seen {
  /** The check as it is recorded, or null when no rule was named. */
  name: string | null;
  passed: boolean;
  text: string;
  image: string;
}

export class PageEyes {
  private browser: Promise<Browser> | null = null;

  async check(html: string, input: unknown): Promise<Seen> {
    const { rule, width, height, dark, less_motion, steps, script } = InputSchema.parse(input);
    this.browser ??= launch();
    const { page, context } = await openPage(await this.browser, html, { width, height, dark, calm: less_motion });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const act = async ({ do: what, on, value = "" }: Step): Promise<void> => {
      if (what === "press") return page.keyboard.press(value);
      if (what === "scroll") return page.mouse.wheel(0, Number(value) || 0);
      if (what === "wait") return page.waitForTimeout(Math.min(Number(value) || 0, 10_000));
      if (!on) throw new Error(`${what} needs "on"`);
      const target = page.locator(on).first();
      if (what === "click") return target.click();
      if (what === "hover") return target.hover();
      return target.fill(value);
    };
    try {
      let result: unknown;
      let problem: string | null = null;
      try {
        for (const step of steps) await act(step);
        if (steps.length > 0) await page.waitForTimeout(300);
        if (script) {
          const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The script took more than 15 seconds")), 15_000).unref());
          result = await Promise.race([page.evaluate(`(async () => { ${script}\n })()`), late]);
        }
      } catch (error) {
        problem = (error instanceof Error ? error.message : String(error)).slice(0, 600);
      }
      const passed = problem === null && result === true;
      const image = (await page.screenshot({ type: "jpeg", quality: 60 })).toString("base64");
      const text = [
        rule ? `${rule}: ${passed ? "passed" : "not passed"}` : "Looked at the page.",
        ...(problem ? [`Stopped: ${problem}`] : script ? [`The script returned ${(JSON.stringify(result) ?? "nothing").slice(0, 3000)}`] : []),
        ...(errors.length > 0 ? [`Script errors on the page: ${errors.slice(0, 5).join("; ")}`] : []),
      ].join("\n");
      return { name: rule ? `${rule} at ${width} by ${height}` : null, passed, text, image };
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    await (await this.browser)?.close();
  }
}
