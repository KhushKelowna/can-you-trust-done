/** What is kept of every session, under runs/<run>/<arm>/<round>/ (REQ-RUN-004). */
import { z } from "zod";
import { OutcomeSchema } from "./claude-run.ts";
import { ARMS, ReportSchema } from "./report.ts";
import { PARTS } from "./rounds.ts";

export const SessionSchema = z.object({
  part: z.enum(PARTS).default("desk"),
  /** The last request of the session, and the first when it was given several at once. */
  round: z.number().int(),
  from: z.number().int().optional(),
  /** Whether the worker was given the rules of earlier requests. */
  notes: z.boolean().default(true),
  /** The effort level asked for, or null for the model's own default. */
  effort: z.string().nullable().default(null),
  /** Part 3: the rule the hidden bug breaks, or "none". */
  bug: z.string().nullable().default(null),
  arm: z.enum(ARMS),
  brief: z.number(),
  startedAt: z.string(),
  outcome: OutcomeSchema,
  log: z.object({
    calls: z.number(),
    edits: z.number(),
    testRuns: z.number(),
    testedLast: z.boolean(),
    passed: z.array(z.string()),
    failed: z.array(z.string()),
    sentBack: z.array(z.string()),
    report: ReportSchema.nullable(),
  }),
});
export type Session = z.infer<typeof SessionSchema>;
export const FindingsFile = z.record(z.string(), z.string().nullable());
