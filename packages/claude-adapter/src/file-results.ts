// Pair in memory only. Consume every matching ID even on malformed results,
// and finish the whole block before allowing a path to reach verification.
export function fileResults<T>(pending: Map<string, T>, blocks: unknown[]) {
  const results = new Map<string, { request: T; failed: boolean }>();
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const {
      type,
      tool_use_id: id,
      is_error: error,
    } = block as Record<string, unknown>;
    if (type !== "tool_result" || typeof id !== "string") continue;
    const request = pending.get(id);
    if (request === undefined) {
      results.delete(id);
      continue;
    }
    pending.delete(id);
    if (error === undefined || typeof error === "boolean")
      results.set(id, { request, failed: error === true });
  }
  return [...results.values()];
}
