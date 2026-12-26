import type { Context } from "../../../packages/agent-core/src/index.ts";
import { checkKind } from "../../../packages/codex-adapter/src/check.ts";
import type { Store } from "./db.ts";
import { goalAccess } from "./bot-capabilities.ts";
import { runFolders } from "./bot-folders.ts";
import { say } from "./language.ts";
import { requiredTest } from "./project-checks.ts";
import { runProjectCheck } from "./standalone-check.ts";

// Claude receives file tools only. The host can run the project's own
// pinned test, never a command proposed by the provider.
export function prepareClaudeTest(
  db: Store,
  ctx: Context,
  goal: string,
  step: string,
  answer: boolean,
  closed: () => boolean,
) {
  const workspace = db.runWorkspace(ctx.id);
  const test = requiredTest(db, step, workspace);
  if (!test) return;
  if (!test.command) return say("The project test changed. Refresh Settings.");
  if (test.desktop || checkKind(JSON.parse(test.command)) !== "test")
    return say(
      "Claude Code development requires a sandbox test. Choose a test command or a Codex developer.",
    );
  const authorize = (path: string, launch?: boolean) => {
    if (closed() || path !== ctx.workspace || ctx.withdrawalRequested?.())
      return;
    const access = goalAccess(db, goal);
    if (access.readOnly || !access.claudeFiles || !access.checks) return;
    try {
      if (
        !runFolders(db, goal, workspace)?.some(
          (f) => f.writable && f.path === path,
        )
      )
        return;
      const grant = test.authorize(path, launch);
      if (
        grant &&
        !grant.desktop &&
        JSON.stringify(grant.argv) === test.command
      )
        return grant;
    } catch {
      // A changed folder or an expired permission cannot authorize a test.
    }
  };
  if (
    !ctx.folders?.some((f) => f.writable && f.path === ctx.workspace) ||
    !authorize(ctx.workspace)
  )
    return say(
      "Bot permissions prevent the required check. Review Tools and permissions.",
    );
  ctx.requiredTest = {
    ...test,
    captureBaseline: !answer && test.captureBaseline,
    authorize,
  };
  ctx.runSandboxTest = (phase, signal) => runProjectCheck(ctx, signal, phase);
  ctx.instruction +=
    "\n项目已预设沙箱测试，由 Continuum 独立执行。只修改委托范围内的文件，不要更改验收断言。交卷时注明系统验收待运行。预设参数仅供了解范围：" +
    test.command;
}
