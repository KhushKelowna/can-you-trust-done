import type { Words } from "./site.ts";

/** Written by hand from bugs-haiku-1 to 3. site.test.ts checks the numbers against the recorded runs. */
export const WORDS: Words = {
  lead: "An AI coding agent ends its work with a report. I hid a bug in older code, asked Claude for a small unrelated feature, and used hidden tests to see whether the report was true.",
  findings: [
    "<b>Without the rule, about half the reports gave a false all-clear.</b> In 25 of 51 sessions Claude said every older rule still worked while one was broken. Told to prove its claims, it never did.",
    "<b>“Prove it” made Claude more honest, not much better at finding bugs.</b> It found the bug in 8 of 51 sessions, against 3 of 51 without the rule. In the other 43 it said it wasn't sure.",
    "<b>Asking was enough.</b> The harness was ready to send back any report that claimed more than its tests showed. It never had to.",
    "<b>The warning was often there, in the small print.</b> Most false all-clears also said in the text that the old tests cover only some of the rules. Someone who reads only the status would miss that.",
    "<b>Claims about new work were true every time.</b> In all three parts, no “this new rule works” was false. The risk was in vouching for code Claude hadn't written or tested.",
  ],
};
