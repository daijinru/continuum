// A provider can publish several cumulative counters while working. A stop
// between snapshots leaves no final count. Keep identity, retries, elapsed
// time and any calls that had already ended, even on a failed assignment.
export function finalUsage(row) {
  const unfinished =
    ["timeout", "blocked"].includes(row.status) ||
    ["system.disconnected", "run.interrupted"].includes(row.reason);
  let partial = false;
  const usage = row.usage.map((call) => {
    // Older direct runs have a run status but no per-call status.
    if (
      call.status ? ["succeeded", "failed"].includes(call.status) : !unfinished
    )
      return call;
    partial = true;
    return {
      ...call,
      input: null,
      output: null,
      cachedInput: null,
      total: null,
    };
  });
  return partial ? { ...row, usage, tokens: null } : row;
}
