import type { Context } from "../../../packages/agent-core/src/index.ts";
import { ProjectChecks } from "../../../packages/codex-adapter/src/check.ts";
import { Rpc } from "../../../packages/codex-adapter/src/rpc.ts";

// A new connection runs only command/exec. It never opens a model turn.
export async function runProjectCheck(
  ctx: Context,
  signal: AbortSignal,
  phase: "baseline" | "final" = "final",
) {
  if (signal.aborted || ctx.withdrawalRequested?.()) return;
  const rpc = new Rpc(
    (p) => {
      if (p.method === "command/exec/outputDelta") checks.output(p.params);
    },
    () => {},
    ctx.workspace,
  );
  const checks = new ProjectChecks(rpc, ctx, {
    type: "workspaceWrite",
    writableRoots: [ctx.workspace],
    networkAccess: false,
    excludeTmpdirEnvVar: true,
    excludeSlashTmp: true,
  });
  const stop = () => {
    void checks.cancel()?.catch(() => {});
    rpc.close();
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    await rpc.init(true);
    if (signal.aborted) return;
    if (phase === "baseline") await checks.baseline();
    else await checks.finishTest();
  } finally {
    signal.removeEventListener("abort", stop);
    rpc.close();
  }
}
