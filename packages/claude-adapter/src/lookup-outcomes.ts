type Operation = "Read" | "Grep" | "Glob";
type Outcome = { lookup: Operation; outcome: "completed" | "failed" };

// Local to one CLI invocation. IDs correlate blocks in memory only.
// No content or arguments are needed to know whether a tool completed.
export class LookupOutcomes {
  private readonly pending = new Map<string, Operation>();
  private readonly enabled: string[];
  constructor(tools: string[]) {
    this.enabled = tools;
  }

  record(id: unknown, tool: unknown) {
    if (typeof id !== "string" || !id || id.length > 256) return;
    const previous = this.pending.get(id);
    if (previous) return this.repeated(id, tool);
    if (
      (tool === "Read" || tool === "Grep" || tool === "Glob") &&
      this.enabled.includes(tool) &&
      this.pending.size < 256
    )
      this.pending.set(id, tool);
  }

  repeated(id: unknown, tool: unknown) {
    if (typeof id === "string" && this.pending.get(id) !== tool)
      this.pending.delete(id);
  }

  finish(content: unknown[]) {
    const results = new Map<string, Outcome>();
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const {
        type,
        tool_use_id: id,
        is_error: error,
      } = block as Record<string, unknown>;
      if (type !== "tool_result" || typeof id !== "string") continue;
      const lookup = this.pending.get(id);
      if (!lookup) {
        results.delete(id);
        continue;
      }
      this.pending.delete(id);
      if (error === undefined || typeof error === "boolean")
        results.set(id, { lookup, outcome: error ? "failed" : "completed" });
    }
    return [...results.values()];
  }

  clear() {
    this.pending.clear();
  }
}
