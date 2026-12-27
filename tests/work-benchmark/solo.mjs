import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { maskSecrets } from "../../packages/agent-core/src/index.ts";
import { ClaudeAdapter } from "../../packages/claude-adapter/src/index.ts";
import { CodexAdapter } from "../../packages/codex-adapter/src/index.ts";

export function modelName(name) {
  return (
    typeof name === "string" &&
    /^[\w.-][\w./:[\]-]{0,119}$/.test(name) &&
    maskSecrets(name) === name
  );
}

// One fresh thread, no Bot profile, planner, tools from the library or reviewer.
// The caller grades the files independently of the CLI's completion signal.
export async function solo({ provider, path, prompt, timeout = 180000 }) {
  let model;
  let tokens = null;
  const result = (status, reason) => ({
    status,
    models: model ? [model] : [],
    tokens,
    ...(reason && { reason }),
  });
  let workspace;
  try {
    if (!isAbsolute(path) || !lstatSync(path).isDirectory())
      return result("error", "Invalid workspace");
    workspace = realpathSync(path);
  } catch {
    return result("error", "Workspace unavailable");
  }
  if (
    dirname(workspace) === workspace ||
    !["codex", "claude"].includes(provider) ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 2147483647 ||
    typeof prompt !== "string" ||
    !prompt.trim()
  )
    return result("error", "Invalid benchmark configuration");

  const adapter =
    provider === "claude" ? new ClaudeAdapter() : new CodexAdapter();
  const id = randomUUID();
  // start() can resolve before the first provider event. The deadline must
  // cover connection setup as well as the actual turn.
  const { promise, resolve } = Promise.withResolvers();
  let stopped = false;
  function finish(status, reason) {
    if (stopped) return;
    stopped = true;
    resolve(result(status, reason));
  }
  const timer = setTimeout(
    () => finish("timeout", "Deadline exceeded"),
    timeout,
  );
  try {
    adapter
      .start({
        id,
        workspace,
        folders: [{ path: workspace, writable: true }],
        instruction: prompt,
        beforeTurnStart: () => !stopped,
        reference() {},
        selection({ model: name }) {
          // The last selection supersedes a rejected default or CLI placeholder.
          if (modelName(name)) model = name;
        },
        threadUsage(_thread, { total }) {
          // Codex reports cumulative totals, Claude reports this invocation.
          if (Number.isSafeInteger(total) && total >= 0)
            tokens = Math.max(tokens ?? 0, total);
        },
        emit({ type, data }) {
          if (
            type === "input.requested" ||
            (type === "agent.message" && data?.followup)
          )
            finish("blocked", "Input required");
          else if (type === "approval.requested")
            finish("blocked", "Additional permission required");
          else if (type === "run.completed") finish("completed");
          else if (
            type === "run.failed" ||
            type === "run.interrupted" ||
            type === "system.disconnected"
          )
            finish("error", type);
        },
      })
      .catch(() => finish("error", "Provider start failed"));
    const outcome = await promise;
    if (outcome.status === "timeout" || outcome.status === "blocked")
      await Promise.race([
        adapter.interrupt(id).catch(() => {}),
        wait(1000, undefined, { ref: false }),
      ]);
    return outcome;
  } finally {
    clearTimeout(timer);
    adapter.close();
  }
}
