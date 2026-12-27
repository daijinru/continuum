import { fileResults } from "./file-results.ts";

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

  finish(content: unknown[]): Outcome[] {
    return fileResults(this.pending, content).map(({ request, failed }) => ({
      lookup: request,
      outcome: failed ? "failed" : "completed",
    }));
  }

  clear() {
    this.pending.clear();
  }
}
