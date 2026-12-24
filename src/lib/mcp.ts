/** A minimal MCP server over JSON-RPC 2.0, one line in and at most one line out. Ported from ai-exploratory-tester. */
import { z } from "zod";

export const SERVER_NAME = "folder";
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

const RequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const CallSchema = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) });

export interface ToolResult {
  text: string;
  /** A picture for the model, as base64 JPEG. */
  image?: string;
  isError: boolean;
}
type CallTool = (name: string, input: unknown) => Promise<ToolResult>;

export async function handleLine(line: string, tools: readonly unknown[], call: CallTool): Promise<string | null> {
  const failure = (id: string | number | null, code: number, message: string) => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return failure(null, -32700, "Parse error");
  }
  const parsed = RequestSchema.safeParse(data);
  if (!parsed.success) return failure(null, -32600, "Invalid request");
  const { id, method, params = {} } = parsed.data;
  // A notification has no id and never gets an answer.
  if (id === undefined) return null;
  const success = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const asked = params["protocolVersion"];
    return success({
      protocolVersion: typeof asked === "string" ? asked : DEFAULT_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: SERVER_NAME, version: "1.0.0" },
    });
  }
  if (method === "ping") return success({});
  if (method === "tools/list") return success({ tools });
  if (method === "tools/call") {
    const wanted = CallSchema.safeParse(params);
    if (!wanted.success) return failure(id, -32602, "tools/call needs a name");
    const result = await call(wanted.data.name, wanted.data.arguments);
    return success({ content: [{ type: "text", text: result.text }, ...(result.image ? [{ type: "image", data: result.image, mimeType: "image/jpeg" }] : [])], isError: result.isError });
  }
  return failure(id, -32601, `Method not found: ${method}`);
}
