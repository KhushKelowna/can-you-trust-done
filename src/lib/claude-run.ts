/** The Claude Code call for one session, and what is read back from it (REQ-RUN). */
import { z } from "zod";
import { TOOLS } from "../worker/workspace.ts";
import { SERVER_NAME } from "./mcp.ts";

export function claudeArgs(input: { model: string; effort?: string | undefined; systemPrompt: string; mcpConfigPath: string }): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--model", input.model,
    ...(input.effort ? ["--effort", input.effort] : []),
    "--system-prompt", input.systemPrompt,
    // No built-in tools: no shell, no web and no files outside the folder.
    "--tools", "",
    "--mcp-config", input.mcpConfigPath,
    "--strict-mcp-config",
    "--setting-sources", "",
    "--allowedTools", TOOLS.map((t) => `mcp__${SERVER_NAME}__${t.name}`).join(","),
    "--permission-mode", "dontAsk",
    "--no-session-persistence",
  ];
}

/** Runs on the owner's plan, never on an API key (REQ-RUN-003). */
export function checkEnvironment(env: Readonly<Record<string, string | undefined>>): void {
  if (env["ANTHROPIC_API_KEY"]) throw new Error("ANTHROPIC_API_KEY is set. This repo runs on a Claude plan only; unset the key.");
}

const InitSchema = z.object({ type: z.literal("system"), subtype: z.literal("init"), model: z.string(), tools: z.array(z.string()), mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })) });
const ResultSchema = z.object({
  type: z.literal("result"),
  is_error: z.boolean(),
  result: z.string().optional(),
  num_turns: z.number(),
  duration_ms: z.number(),
  total_cost_usd: z.number().default(0),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number(), cache_read_input_tokens: z.number().default(0), cache_creation_input_tokens: z.number().default(0) }),
});

export const OutcomeSchema = z.object({
  model: z.string(),
  turns: z.number(),
  durationMs: z.number(),
  /** What the session would have cost at API prices, as Claude Code works it out. */
  apiUsd: z.number(),
  tokens: z.object({ input: z.number(), cached: z.number(), output: z.number() }),
});
export type Outcome = z.infer<typeof OutcomeSchema>;

/** Throws unless the session connected, had only the folder's tools, and ended normally. */
export function readClaudeStream(stdout: string): Outcome {
  let model: string | null = null;
  let outcome: Outcome | null = null;
  for (const line of stdout.split("\n")) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const init = InitSchema.safeParse(event);
    if (init.success) {
      const extra = init.data.tools.filter((t) => !t.startsWith(`mcp__${SERVER_NAME}__`));
      if (extra.length > 0) throw new Error(`The worker had tools it must not have: ${extra.join(", ")}`);
      const server = init.data.mcp_servers.find((s) => s.name === SERVER_NAME);
      if (server?.status !== "connected") throw new Error(`The folder server is ${server?.status ?? "missing"}`);
      model = init.data.model;
      continue;
    }
    const result = ResultSchema.safeParse(event);
    if (!result.success) continue;
    const { data } = result;
    if (data.is_error) throw new Error(`Claude returned an error: ${(data.result ?? "unknown").slice(0, 300)}`);
    outcome = {
      model: model ?? "unknown",
      turns: data.num_turns,
      durationMs: data.duration_ms,
      apiUsd: data.total_cost_usd,
      tokens: { input: data.usage.input_tokens + data.usage.cache_creation_input_tokens, cached: data.usage.cache_read_input_tokens, output: data.usage.output_tokens },
    };
  }
  if (!outcome) throw new Error("Claude's output has no result");
  return outcome;
}
