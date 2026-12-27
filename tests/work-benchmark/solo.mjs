import { finalUsage } from "./usage.mjs";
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
export async function solo({
  provider,
  path,
  prompt,
  timeout = 180000,
  model,
  effort,
  workload = "standard",
}) {
  let call;
  let started;
  const result = (status, reason) => finalUsage({
    status,
    models: call?.model ? [call.model] : [],
    tokens: call?.total ?? null,
    calls: call ? 1 : 0,
    usage: call
      ? [{ ...call, ms: Math.round(performance.now() - started) }]
      : [],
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
    !["light", "standard", "deep"].includes(workload) ||
    (model != null && (!modelName(model) || model.startsWith("-"))) ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 2147483647 ||
    typeof prompt !== "string" ||
    !prompt.trim()
  )
    return result("error", "Invalid benchmark configuration");

  // The adapters accept model or workload, but cannot force an effort.
  if (effort != null) return result("error", "Unsupported effort override");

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
  started = performance.now();
  call = {
    role: "writer",
    purpose: "write",
    attempt: 1,
    retry: false,
    ...(provider === "claude" && {
      providerRetries: 0,
      longestRetryGapMs: null,
    }),
    provider,
    model: null,
    effort: null,
    input: null,
    output: null,
    cachedInput: null,
    total: null,
    fallback: null,
  };
  try {
    adapter
      .start({
        id,
        workspace,
        folders: [{ path: workspace, writable: true }],
        instruction: prompt,
        model: model ?? undefined,
        workload,
        beforeTurnStart: () => !stopped,
        reference() {},
        selection({ model: name, effort, fallback }) {
          // The last selection supersedes a rejected default or CLI placeholder.
          call.model = modelName(name) ? name : null;
          call.effort = modelName(effort) ? effort : null;
          call.fallback = call.model || fallback ? !!fallback : null;
        },
        threadUsage(_thread, { input, output, cachedInput, total }) {
          // Keep the latest cumulative snapshot. Cached input is part of input.
          if (
            ![input, output, total].every(
              (n) => Number.isSafeInteger(n) && n >= 0,
            ) ||
            total < (call.total ?? 0)
          )
            return;
          call.input = input;
          call.output = output;
          call.total = total;
          call.cachedInput =
            Number.isSafeInteger(cachedInput) &&
            cachedInput >= 0 &&
            cachedInput <= input
              ? cachedInput
              : null;
        },
        emit({ key, type, data }) {
          if (
            provider === "claude" &&
            type === "agent.activity" &&
            data?.providerRetry === true &&
            Number.isSafeInteger(data.quietMs) &&
            data.quietMs >= 0
          ) {
            call.providerRetries++;
            call.longestRetryGapMs = Math.max(
              call.longestRetryGapMs ?? 0,
              data.quietMs,
            );
          }
          if (
            type === "input.requested" ||
            (type === "agent.message" && data?.followup)
          )
            finish("blocked", "Input required");
          else if (type === "approval.requested")
            finish("blocked", "Additional permission required");
          else if (type === "run.completed") finish("completed");
          else if (type === "run.failed" && key === "rejected")
            finish("error", "Provider rejected request");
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
