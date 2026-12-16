import { lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { maskSecrets, type Context } from "../../agent-core/src/index.ts";
import type { DynamicToolSpec } from "../generated/v2/DynamicToolSpec.ts";
import type { CommandExecOutputDeltaNotification } from "../generated/v2/CommandExecOutputDeltaNotification.ts";
import type { SandboxPolicy } from "../generated/v2/SandboxPolicy.ts";
import type { Rpc } from "./rpc.ts";

// A formatter targeting a *.test.ts file is not a test run.
export function isTestCommand(argv: string[]) {
  const [first, ...args] = argv;
  const runner =
    first
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.(cmd|exe)$/i, "") ?? "";
  if (
    args.some((a) =>
      ["--help", "--version", "--listTests", "--collect-only"].includes(a),
    )
  )
    return false;
  if (/^(?:vitest|jest|pytest|rspec|ctest|mocha)$/.test(runner)) return true;
  if (/^(?:node|deno|bun)$/.test(runner) && args.includes("--test"))
    return true;
  if (/^python[0-9.]*$/.test(runner))
    return args[0] === "-m" && /^(pytest|unittest)$/.test(args[1]);
  if (
    !/^(?:npm|npx|yarn|pnpm|bun|deno|cargo|go|make|dotnet|gradle|gradlew|mvn|playwright)$/.test(
      runner,
    )
  )
    return false;
  const task = args.find(
    (a) => !a.startsWith("-") && !["run", "exec", "run-script"].includes(a),
  );
  return (
    !!task && /^(?:test|tests|jest|vitest|e2e|pytest)(?:$|[:.-])/.test(task)
  );
}

export const checkTool = {
  type: "function",
  name: "continuum_check",
  description:
    "Run one foreground test, typecheck or build in the project sandbox. Waits up to 10 minutes and returns exit status and a short log. Pass argv directly, without shell syntax.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["argv"],
    properties: { argv: { type: "array", items: { type: "string" } } },
  },
} satisfies DynamicToolSpec;

function reply(text: string, success = false) {
  return { success, contentItems: [{ type: "inputText", text }] };
}

// Some project tools use the temporary root itself as a cache. Give each
// process an owned directory, without granting access to system temp folders.
function scratchDirectory(root: string) {
  if (realpathSync(root) !== root) throw Error("项目目录已变更");
  const path = mkdtempSync(join(root, ".continuum-check-"));
  const owned = lstatSync(path);
  return {
    path,
    async cleanup() {
      const current = lstatSync(path, { throwIfNoEntry: false });
      if (!current) return;
      if (
        !current.isDirectory() ||
        current.dev !== owned.dev ||
        current.ino !== owned.ino ||
        realpathSync(path) !== path
      )
        throw Error("Temporary directory changed");
      await rm(path, { recursive: true, force: true, maxRetries: 2 });
    },
  };
}

// Commands stay on this turn's app-server connection, never in the host shell.
// The server terminates streaming processes on disconnect, even after a crash.
export class ProjectChecks {
  private rpc: Pick<Rpc, "call">;
  private context: Context;
  private policy: Extract<SandboxPolicy, { type: "workspaceWrite" }>;
  private active?: string;
  private cancelled = false;
  private calls = new Set<string>();
  private tail = Buffer.alloc(0);
  private truncated = false;

  constructor(
    rpc: Pick<Rpc, "call">,
    context: Context,
    policy: Extract<SandboxPolicy, { type: "workspaceWrite" }>,
  ) {
    this.rpc = rpc;
    this.context = context;
    this.policy = policy;
  }

  output(chunk: CommandExecOutputDeltaNotification) {
    if (!this.active || chunk.processId !== this.active) return;
    const data = Buffer.concat([
      this.tail,
      Buffer.from(chunk.deltaBase64, "base64"),
    ]);
    this.truncated ||= chunk.capReached || data.length > 16384;
    this.tail = data.subarray(-16384);
  }

  cancel() {
    this.cancelled = true;
    if (this.active)
      return this.rpc.call(
        "command/exec/terminate",
        { processId: this.active },
        5000,
      );
  }

  async run(callId: string, args: unknown) {
    const argv =
      args && typeof args === "object" && "argv" in args ? args.argv : null;
    if (
      !callId ||
      this.calls.has(callId) ||
      this.active ||
      this.cancelled ||
      this.context.withdrawalRequested?.()
    )
      return reply(
        "Check unavailable, busy or already requested. No new process started.",
      );
    if (
      !Array.isArray(argv) ||
      !argv.length ||
      argv.length > 256 ||
      !argv.every(
        (a) => typeof a === "string" && !a.includes("\0") && a.length <= 4096,
      ) ||
      !argv[0]
    )
      return reply("Expected a non-empty argument vector.");
    this.calls.add(callId);
    const processId = randomUUID();
    this.active = processId;
    this.tail = Buffer.alloc(0);
    this.truncated = false;
    const start = Date.now();
    this.context.emit({
      key: "checking:" + processId,
      type: "team.activity",
      title: "正在运行项目检查，等待进程结束",
    });
    let exitCode: number | undefined;
    let diagnostic = "";
    let scratch: ReturnType<typeof scratchDirectory> | undefined;
    try {
      scratch = scratchDirectory(this.context.workspace);
      const result = await this.rpc.call(
        "command/exec",
        {
          processId,
          command: argv,
          cwd: this.context.workspace,
          sandboxPolicy: this.policy,
          streamStdoutStderr: true,
          disableOutputCap: true,
          timeoutMs: 600000,
          env: {
            CI: "1",
            TMPDIR: scratch.path,
            TEMP: scratch.path,
            TMP: scratch.path,
          },
        },
        615000,
      );
      if (Number.isInteger(result?.exitCode)) exitCode = result.exitCode;
    } catch (e) {
      diagnostic = maskSecrets(String(e)).slice(0, 300);
    } finally {
      if (scratch) {
        try {
          await scratch.cleanup();
        } catch {
          diagnostic += " 检查临时目录未清理，请核实目录归属。";
        }
      }
      this.active = undefined;
    }
    const elapsedMs = Date.now() - start;
    const status = this.cancelled
      ? "已取消"
      : exitCode === 0
        ? "通过"
        : exitCode === 124 || /timed? ?out|超时/i.test(diagnostic)
          ? "超时或退出码 124"
          : exitCode == null
            ? "未能确认结果"
            : "失败";
    const passed = !this.cancelled && exitCode === 0;
    const title =
      "项目检查" + status + " · " + Math.ceil(elapsedMs / 1000) + "s";
    const command = maskSecrets(JSON.stringify(argv)).slice(0, 480);
    const log = maskSecrets(
      stripVTControlCharacters(this.tail.toString()),
    ).trim();
    const blocked =
      !passed &&
      /\b(?:EACCES|EPERM|EROFS|ENOSPC|ENETUNREACH)\b|operation not permitted|permission denied/i.test(
        log + " " + diagnostic,
      );
    const checkType = isTestCommand(argv) ? "test" : "other";
    const checkId = createHash("sha256")
      .update(JSON.stringify(argv))
      .digest("hex");
    this.context.emit({
      key: "checked:" + processId,
      type: "team.activity",
      title,
      data: {
        command,
        exitCode,
        passed,
        elapsedMs,
        managedCheck: true,
        checkId,
        checkType,
        blocked,
      },
    });
    const limit = passed ? 650 : 2000;
    return reply(
      [
        title,
        "exitCode=" + (exitCode ?? "unknown"),
        diagnostic,
        this.truncated || log.length > limit
          ? "[log truncated, inspect specific failures if needed]"
          : "",
        log.slice(-limit),
      ]
        .filter(Boolean)
        .join("\n"),
      passed,
    );
  }
}
