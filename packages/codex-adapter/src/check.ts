import { lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { maskSecrets, type Context } from "../../agent-core/src/index.ts";
import type { DynamicToolSpec } from "../generated/v2/DynamicToolSpec.ts";
import type { CommandExecOutputDeltaNotification } from "../generated/v2/CommandExecOutputDeltaNotification.ts";
import type { SandboxPolicy } from "../generated/v2/SandboxPolicy.ts";
import type { Rpc } from "./rpc.ts";

// Only compare complete, unambiguous Vitest assertions. Line numbers, ANSI
// formatting and run durations may differ. Never store the raw transcript.
function testSummary(log: string, exit: number | undefined) {
  if (
    exit !== 1 ||
    /已隐藏|Unhandled (?:Error|Rejection)|Uncaught Exception|Failed Suites/i.test(
      log,
    )
  )
    return;
  const totals = [
    ...log.matchAll(/^\s*Tests\s+(\d+) failed \| (\d+) passed \((\d+)\)\s*$/gm),
  ];
  if (totals.length !== 1) return;
  const [, failed, passed, total] = totals[0].map(Number);
  const errors = [
    ...log.matchAll(/^\s*FAIL\s+([^\n]+)\n(AssertionError:[^\n]+)/gm),
  ];
  if (
    !failed ||
    failed > 10 ||
    failed + passed !== total ||
    errors.length !== failed ||
    (log.match(/^\s*FAIL\s/gm) ?? []).length !== failed
  )
    return;
  if (
    errors.some(
      ([, name, assertion]) =>
        !name.includes(" > ") ||
        /…|\.\.\.|deeply equal/.test(name + assertion) ||
        !assertion.startsWith("AssertionError: expected "),
    )
  )
    return;
  const cases = errors.map(([, name, assertion]) => [
    name.trim(),
    assertion.trim(),
  ]);
  return {
    testsPassed: passed,
    testsFailed: failed,
    assertionHash: createHash("sha256")
      .update(JSON.stringify(cases.sort()))
      .digest("hex"),
  };
}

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

// Classification only. The saved argv, directory and grant still have to
// match at dispatch. These tasks never qualify as desktop or test evidence.
export function checkKind(argv: string[]) {
  if (!argv.length) return "other";
  if (isTestCommand(argv)) return "test";
  const [runner, ...args] = argv;
  if (
    args.some((a) =>
      /^(?:--fix|--write|--watch|--help|--version)(?:=|$)/.test(a),
    )
  )
    return "other";
  if (/^(?:pnpm|npm|yarn|bun|make|cargo|go|dotnet)$/.test(runner)) {
    const task =
      args[0] === "run" || args[0] === "run-script" ? args[1] : args[0];
    if (
      /^(?:build|check|lint|typecheck|type-check|format:check)(?::[a-zA-Z0-9._-]+)*$/.test(
        task ?? "",
      )
    )
      return "validation";
  }
  const cmd =
    /^(?:pnpm|npm|yarn)$/.test(runner) && args[0] === "exec"
      ? args.slice(1)
      : argv;
  return cmd[0] === "tsc" && cmd.includes("--noEmit") ? "validation" : "other";
}

// A directory in Vitest's config slot is often a suite path with a missing
// config argument. Reject it before launch. Never rewrite arguments, infer a
// passing result or bypass the owner's exact command.
function invalidVitestConfig(argv: string[], workspace: string) {
  const runner = /^(pnpm|npm|yarn|bun)$/.test(argv[0])
    ? argv[1] === "exec"
      ? 2
      : 1
    : 0;
  if (argv[runner] !== "vitest") return false;
  const flag = argv.indexOf("--config", runner + 1);
  if (flag < 0) return false;
  const value = argv[flag + 1];
  if (!value || value.startsWith("-")) return true;
  const path = resolve(workspace, value);
  if (path !== workspace && !path.startsWith(workspace + sep)) return false;
  try {
    return realpathSync(path) === path && lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function validVector(argv: unknown): argv is string[] {
  return Array.isArray(argv) && !!argv[0] && argv.length <= 256 &&
    argv.every(a => typeof a === "string" && !a.includes("\0") && a.length <= 4096);
}

export const checkTool = {
  type: "function",
  name: "continuum_check",
  description:
    "Run a sandbox test, typecheck or build. Wait for the result without polling. Group distinct independent checks in one call: argv first, also up to three more argument vectors. Sequential, separate exit codes, no shell. Defaults to verification. Use diagnostic only for optional probes, never tests or project requirements.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["argv"],
    properties: {
      purpose: { type: "string", enum: ["verification", "diagnostic"] },
      argv: { type: "array", items: { type: "string" } },
      also: { type: "array", items: { type: "array", items: { type: "string" } } },
    },
  },
} satisfies DynamicToolSpec;

// Preserve the assertion even when the runner ends with timing and cache tips.
function failureSummary(log: string) {
  const at = log.search(/AssertionError|Expected:|Error:|FAIL\s/);
  return at < 0 ? log.slice(-900) : log.slice(at, at + 900);
}

function reply(text: string, success = false) {
  return { success, contentItems: [{ type: "inputText", text }] };
}

// Some project tools use the temporary root itself as a cache. Give each
// process an owned directory, without granting access to system temp folders.
function scratchDirectory() {
  const root = realpathSync(tmpdir());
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
  private terminating?: Promise<unknown>;
  private inFlight?: { key: string; result: Promise<ReturnType<typeof reply>> };
  private cancelled = false;
  private finishing = false;
  private sampled = false;
  private lastHint?: string;
  private calls = new Set<string>();
  private denied = new Set<string>();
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
    return this.terminateActive();
  }

  private terminateActive() {
    if (!this.active) return;
    this.terminating ??= this.rpc.call(
      "command/exec/terminate",
      { processId: this.active },
      5000,
    );
    return this.terminating;
  }

  // The dynamic tool has no route to the owner-only policy, even when its
  // arguments are identical. The adapter triggers this once after turn end.
  async run(callId: string, args: unknown) {
    if (!callId || this.calls.has(callId) || this.cancelled || this.finishing ||
        this.context.withdrawalRequested?.())
      return reply("Check unavailable, busy or already requested. No new process started.");
    const argv = args && typeof args === "object" && "argv" in args ? args.argv : null;
    const also = args && typeof args === "object" && "also" in args ? args.also : [];
    if (!Array.isArray(also) || also.length > 3 || ![argv, ...also].every(validVector))
      return reply("Expected argv and up to three additional argument vectors.");
    const purpose = args && typeof args === "object" && "purpose" in args ? args.purpose : "verification";
    const commands = [argv, ...also];
    const probe = purpose === "diagnostic";
    if (purpose !== "verification" && !probe) return reply("Unknown check purpose.");
    if (probe && commands.some(command =>
      checkKind(command) !== "other" || JSON.stringify(command) === this.context.requiredTest?.command
    )) return reply("Tests and project checks require verification. No process started.");
    if (new Set(commands.map(command => JSON.stringify(command))).size !== commands.length)
      return reply("Repeated command in batch. Submit distinct commands only. No process started.");

    // Join only an identical in-progress request on this turn. Never reuse
    // completed evidence, a baseline or a privileged post-turn execution.
    const key = JSON.stringify([purpose, commands]);
    if (this.inFlight?.key === key) {
      this.calls.add(callId);
      return this.inFlight.result;
    }
    if (this.inFlight || this.active)
      return reply("Another check is running. Wait for its result. Do not poll or restart it.");
    this.calls.add(callId);
    const result = this.batch(callId, commands, probe);
    this.inFlight = { key, result };
    try {
      return await result;
    } finally {
      this.inFlight = undefined;
    }
  }

  private async batch(callId: string, commands: string[][], probe: boolean) {
    if (commands.length === 1)
      return this.withProgress(callId, await this.execute(commands[0], undefined, false, 1, probe));
    const summaries: string[] = [];
    let passed = true;
    for (const command of commands) {
      const result = await this.execute(command, undefined, true, summaries.length+1, probe);
      passed &&= result.success;
      summaries.push(`[${summaries.length + 1}/${commands.length}] ${result.contentItems[0].text}`);
    }
    return this.withProgress(callId,reply(summaries.join("\n"), passed));
  }

  // One hint after the whole batch, without an extra provider turn or
  // overriding any tool failure. Re-evaluate when later edits stale a pass.
  private withProgress(callId: string, result: ReturnType<typeof reply>) {
    if (this.cancelled || !this.context.checkProgress) return result;
    const state = this.context.checkProgress();
    if (!state || state===this.lastHint || (state==="current" && !result.success)) return result;
    this.lastHint = state;
    const hint = {
      current: "已记录最新改动后的通过测试。对照原需求和项目要求，如无验证缺口请直接交卷。只补缺口，不重复探索。预设验收仍由系统执行。",
      stale: "仍缺改动后的有效测试或有过期检查。只补受影响的验证，保留未验证项。",
      failed: "仍有未通过的检查。只定位相关失败，按原参数复测，区分已有失败并报告。",
      blocked: "存在受阻检查。不要绕过权限或重试同一阻断，完成其他独立验证并说明限制。",
    }[state];
    if (state==="current") this.context.emit({
      key:"progress:"+callId,type:"team.activity",title:"已记录改动后的通过测试，正在核对交付范围",
    });
    return reply(result.contentItems[0].text + "\n" + hint,result.success);
  }

  async baseline() {
    const test = this.context.requiredTest;
    if (
      !test?.command ||
      test.desktop ||
      this.sampled ||
      this.finishing ||
      this.cancelled ||
      this.context.withdrawalRequested?.()
    )
      return;
    this.sampled = true;
    const grant = test.authorize(this.context.workspace, false);
    if (
      !grant ||
      grant.desktop ||
      JSON.stringify(grant.argv) !== test.command ||
      checkKind(grant.argv) !== "test"
    )
      return;
    await this.execute(
      grant.argv,
      {
        id: test.id,
        desktop: false,
        baseline: true,
      },
    );
  }

  async finishTest() {
    if (this.finishing) return;
    this.finishing = true;
    const test = this.context.requiredTest;
    if (!test || this.cancelled || this.context.withdrawalRequested?.()) return;
    let kind: ReturnType<typeof checkKind> = "other";
    try {
      if (test.command) kind = checkKind(JSON.parse(test.command));
      const grant = test.authorize(this.context.workspace, true);
      if (
        grant &&
        JSON.stringify(grant.argv) === test.command &&
        (!grant.desktop ||
          (kind === "test" &&
            this.policy.writableRoots.length === 1 &&
            this.policy.writableRoots[0] === this.context.workspace))
      ) {
        await this.execute(
          grant.argv,
          { id: test.id, desktop: grant.desktop },
        );
        return;
      }
    } catch {
      // Directory changes and expired authorizations must fail closed.
    }
    this.context.emit({
      key: "required-blocked",
      type: "team.activity",
      title: "项目验收受阻，请核对项目目录与测试授权",
      data: {
        managedCheck: true,
        checkId: test.command
          ? createHash("sha256").update(test.command).digest("hex")
          : "required:" + test.id,
        command: test.command && maskSecrets(test.command).slice(0, 480),
        checkType: kind,
        requiredId: test.id,
        blocked: true,
        passed: false,
      },
    });
  }

  private async execute(
    argv: unknown,
    required?: { id: string; desktop: boolean; baseline?: boolean },
    batch = false,
    batchIndex = 1,
    probe = false,
  ) {
    if ((!required && this.finishing) || this.active || this.cancelled ||
        this.context.withdrawalRequested?.())
      return reply("Check unavailable. No new process started.");
    if (!validVector(argv)) return reply("Expected a non-empty argument vector.");
    if (!required && invalidVitestConfig(argv, this.context.workspace))
      return reply(
        "Vitest --config 需要配置文件，测试目录应单独传入。请核实项目配置后重试，本次未启动检查。",
      );
    // Only suppress redundant attempts. Never normalize an authorization
    // or treat wrapped commands as the same successful test.
    let first = 0;
    if (argv[0] === "env" && /^(TMPDIR|TEMP|TMP)=/.test(argv[1])) {
      first = 1;
      while (/^(TMPDIR|TEMP|TMP)=/.test(argv[first])) first++;
    }
    const retryKey = JSON.stringify(argv.slice(first));
    if (!required && this.denied.has(retryKey))
      return reply(
        "同一检查已被环境限制阻止，本轮不再启动。继续其他验证，交付时列明阻断项。",
      );
    const checkType = checkKind(argv);
    const environment = required?.desktop ? "desktop" : "sandbox";
    const processId = randomUUID();
    this.active = processId;
    this.tail = Buffer.alloc(0);
    this.truncated = false;
    const start = Date.now();
    this.context.emit({
      key: "checking:" + processId,
      type: "team.activity",
      title:
        (required?.desktop ? "桌面" : "沙箱") +
        (required?.baseline
          ? " · 正在采集开工基线"
          : required
            ? " · 正在自动验收"
            : probe ? " · 正在运行可选诊断" : " · 正在运行项目检查"),
      data: {
        environment,
        checkType,
        ...(probe && { diagnostic: true }),
        checkStarted: new Date(start).toISOString(),
        ...(!required && {batchIndex}),
      },
    });
    let exitCode: number | undefined;
    let diagnostic = "";
    let dispatched = false;
    let scratch: ReturnType<typeof scratchDirectory> | undefined;
    try {
      if (realpathSync(this.context.workspace) !== this.context.workspace)
        throw Error("项目目录已变更");
      scratch = scratchDirectory();
      const roots = required
        ? [this.context.workspace]
        : this.policy.writableRoots;
      const sandboxPolicy: SandboxPolicy = required?.desktop
        ? { type: "dangerFullAccess" }
        : { ...this.policy, writableRoots: [...roots, scratch.path] };
      dispatched = true;
      const result = await this.rpc.call(
        "command/exec",
        {
          processId,
          command: argv,
          cwd: this.context.workspace,
          sandboxPolicy,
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
      // A transport error is not proof of process exit. Best effort only:
      // a disconnected app-server already owns shutdown of its children.
      if (dispatched) await this.terminateActive()?.catch(() => {});
    } finally {
      if (scratch) {
        try {
          await scratch.cleanup();
        } catch {
          diagnostic += " 检查临时目录未清理，请核实目录归属。";
        }
      }
      this.active = undefined;
      this.terminating = undefined;
    }
    const elapsedMs = Date.now() - start;
    const log = maskSecrets(
      stripVTControlCharacters(this.tail.toString()),
    ).trim();
    const counts =
      exitCode === 0 &&
      log.match(/^\s*Tests\s+(\d+) passed(?:\s*\|\s*(\d+) skipped)?/m);
    const focused =
      required?.desktop &&
      argv.includes("vitest") &&
      argv.some((a) =>
        /^(?:-t|--testNamePattern|--test-name-pattern)(?:=|$)/.test(a),
      );
    const empty =
      focused && exitCode === 0 && (!counts || Number(counts[1]) < 1);
    if (empty)
      diagnostic = "未确认有通过的 Vitest 用例，请核对筛选条件和测试报告。";
    const status = this.cancelled
      ? "已取消"
      : empty
        ? "未确认有通过用例"
        : exitCode === 0
          ? "通过"
          : exitCode === 124 || /timed? ?out|超时/i.test(diagnostic)
            ? "超时或退出码 124"
            : exitCode == null
              ? "未能确认结果"
              : "失败";
    const passed = !this.cancelled && !empty && exitCode === 0;
    const label =
      (focused
        ? "定向桌面测试"
        : required?.baseline
          ? "开工基线"
          : required
            ? checkType === "test"
              ? "预设测试"
              : "预设检查"
            : probe ? "可选诊断" : "项目检查") +
      status +
      " · " +
      Math.ceil(elapsedMs / 1000) +
      "s";
    const command = maskSecrets(JSON.stringify(argv)).slice(0, 480);
    const title =
      passed && counts
        ? label +
          " · " +
          counts[1] +
          " 项通过" +
          (counts[2] ? "，" + counts[2] + " 项跳过" : "")
        : label;
    const blocked =
      !passed &&
      (exitCode == null ||
        /\b(?:EACCES|EPERM|EROFS|ENOSPC|ENETUNREACH|EADDRINUSE|EAI_AGAIN)\b|operation not permitted|permission denied/i.test(
          log + " " + diagnostic,
        ));
    if (!required && blocked && exitCode != null) {
      this.denied.add(retryKey);
    }

    const checkId = createHash("sha256")
      .update(JSON.stringify(argv))
      .digest("hex");
    // Keep only a short, masked error line for sandbox repair, never the log.
    const errorLine = log.split("\n").find(line =>
      /error TS\d+|AssertionError|^\s*FAIL\s|\bError:/.test(line)
    )?.trim().slice(0,320);
    this.context.emit({
      key: "checked:" + processId,
      type: "team.activity",
      title,
      data: {
        command,
        ...(probe && { diagnostic: true }),
        exitCode,
        passed,
        elapsedMs,
        environment,
        ...(required?.baseline
          ? { baselineCheck: true }
          : { managedCheck: true }),
        ...(!this.truncated &&
          checkType === "test" &&
          !blocked &&
          !this.cancelled &&
          testSummary(log, exitCode)),
        checkId,
        ...(!required && !passed && errorLine && { failure: errorLine }),
        ...(required && {
          ...(!required.baseline && { requiredId: required.id }),
          desktop: required.desktop,
          ...(!passed && { failure: failureSummary(diagnostic || log) }),
        }),
        checkType,
        blocked,
      },
    });
    const comparison = !required && !blocked && exitCode === 1 && checkType === "test"
      ? this.context.checkComparison?.(checkId)
      : undefined;
    // Only shorten what the model sees. Each check already has its own
    // receipt, including the fingerprint used by baseline comparison.
    const limit = passed ? (counts ? 0 : batch ? 100 : 180) : batch ? 560 : 1800;
    const detail = batch && !passed && log.length > limit
      ? failureSummary(log).slice(0, limit - 100) + "\n… " + log.slice(-100)
      : limit ? log.slice(-limit) : "";
    return reply(
      [
        title,
        "exitCode=" + (exitCode ?? "unknown"),
        comparison,
        diagnostic,
        blocked
          ? "检查受环境限制。不要包装同一命令重复尝试。保留阻断证据，继续其他独立验证，交由用户配置所需的测试权限。"
          : "",
        this.truncated || (limit && log.length > limit)
          ? "[log truncated, inspect specific failures if needed]"
          : "",
        detail,
      ]
        .filter(Boolean)
        .join("\n"),
      passed,
    );
  }
}
