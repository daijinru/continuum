import { z } from "zod";
import type { Context, ToolExtension } from "../../agent-core/src/index.ts";
import type { DynamicToolSpec } from "../generated/v2/DynamicToolSpec.ts";
import type { Rpc } from "./rpc.ts";
import type { BatchReader } from "./read-batch.ts";
import type { ProjectChecks } from "./check.ts";

export type Hosts = {
  reader?: BatchReader;
  checks?: ProjectChecks;
  rpc: Rpc;
  c: Context;
};
const name = (t: ToolExtension) => "bot_" + t.name;
export function extensionTools(s: Hosts): DynamicToolSpec[] {
  return (s.c.extensions ?? [])
    .filter((t) => (t.kind === "read" ? s.reader : s.checks) && t.authorized())
    .map((t) => ({
      type: "function",
      name: name(t),
      description:
        t.description +
        (t.kind === "read"
          ? " Optional query is a literal search term."
          : " Runs a fixed sandbox check. Wait for its result."),
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: [],
        properties: t.kind === "read" ? { query: { type: "string" } } : {},
      },
    }));
}
const search = z
  .object({ query: z.string().trim().min(1).max(120).optional() })
  .strict();
const empty = z.object({}).strict();
function denied() {
  return {
    success: false,
    contentItems: [
      {
        type: "inputText",
        text: "Tool unavailable or arguments invalid. No action taken.",
      },
    ],
  };
}
export async function invokeExtension(
  s: Hosts,
  tool: string,
  id: string,
  args: unknown,
) {
  const t = s.c.extensions?.find((t) => name(t) === tool);
  if (!t || !t.authorized() || s.c.withdrawalRequested?.()) return denied();
  const record = () =>
    s.c.emit({
      key: "extension:" + id,
      type: "team.activity",
      title: "调用扩展工具 · " + t.name,
      data: { extension: t.name, kind: t.kind },
    });
  if (t.kind === "read" && s.reader) {
    const parsed = search.safeParse(args);
    if (!parsed.success) return denied();
    const query = parsed.data.query;
    record();
    return s.reader.read(s.rpc, s.c, id, {
      slices: t.spec.map((path) =>
        query ? { path, find: [query] } : { path, start: 1, end: 60 },
      ),
    });
  }
  if (t.kind === "check" && s.checks && empty.safeParse(args).success) {
    record();
    return s.checks.run(id, { argv: t.spec });
  }
  return denied();
}
