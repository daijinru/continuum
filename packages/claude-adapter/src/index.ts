import { fileResults } from "./file-results.ts";
import { LookupOutcomes } from "./lookup-outcomes.ts";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { LiveInput } from "./live-input.ts";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { maskSecrets } from "../../agent-core/src/index.ts";
import type {
  AgentAdapter,
  Context,
  TokenCounts,
} from "../../agent-core/src/index.ts";

const loginKeys = [
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
];
const connectionKeys = [
  ...loginKeys,
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
];
const modelKeys = [
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
];

// --restricted skips user settings as well as project settings. Desktop launches
// may lack shell exports. Keep credentials and the endpoint from one source.
function userConnection(): NodeJS.ProcessEnv {
  const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  if (!isAbsolute(dir)) return {};
  try {
    const settings = readFileSync(join(dir, "settings.json"), "utf8");
    const values = JSON.parse(settings)?.env;
    if (!values || !loginKeys.some((key) => values[key])) return {};
    // A shell may export the same login and endpoint without the gateway
    // headers. Never send those headers to a different endpoint or account.
    const explicit = connectionKeys.filter(
      (key) => process.env[key] !== undefined,
    );
    if (
      explicit.length &&
      (!process.env.ANTHROPIC_BASE_URL ||
        !loginKeys.some((key) => process.env[key]) ||
        explicit.some((key) => process.env[key] !== values[key]))
    )
      return {};
    const keys = explicit.length
      ? ["ANTHROPIC_CUSTOM_HEADERS", ...modelKeys]
      : [...connectionKeys, ...modelKeys];
    const config: NodeJS.ProcessEnv = {};
    for (const key of keys) {
      const value = values[key];
      if (value === undefined) continue;
      if (typeof value !== "string" || value.includes("\0")) return {};
      config[key] = value;
    }
    return config;
  } catch {
    // A missing or unreadable file still allows native Claude sign-in.
    return {};
  }
}

function cliEnvironment() {
  return {
    ...process.env,
    PATH: [
      process.env.PATH || "/usr/bin:/bin",
      join(homedir(), ".local/bin"),
    ].join(delimiter),
  };
}

function authenticatedEnvironment() {
  return { ...userConnection(), ...cliEnvironment() };
}

const exec = promisify(execFile);
export async function checkClaude() {
  const options = { env: cliEnvironment(), timeout: 5000 };
  let version = "";
  try {
    version = (await exec("claude", ["--version"], options)).stdout
      .trim()
      .slice(0, 100);
    const help = (await exec("claude", ["--help"], options)).stdout;
    if (
      !["--restricted", "--safe-mode", "--json-schema"].every((flag) =>
        help.includes(flag),
      )
    )
      return {
        installed: true,
        ready: false,
        version,
        detail: "请升级 Claude Code CLI",
      };
    const auth = await exec(
      "claude",
      ["--restricted", "--safe-mode", "auth", "status", "--json"],
      { ...options, env: authenticatedEnvironment() },
    );
    if (JSON.parse(auth.stdout).loggedIn !== true) throw Error();
    return {
      installed: true,
      ready: true,
      version,
      detail: "Claude Code 已登录",
    };
  } catch {
    return {
      installed: !!version,
      ready: false,
      version,
      detail: version
        ? "请检查 Claude Code 登录状态"
        : "未找到可运行的 Claude Code CLI",
    };
  }
}

// --bare would also disable subscription login. Keep authentication but isolate
// tools, hooks and project settings, including in the temporary router directory.
const common = [
  "-p",
  "--restricted",
  "--safe-mode",
  "--strict-mcp-config",
  "--disable-slash-commands",
];
type Result = {
  type: string;
  subtype: string;
  is_error: boolean;
  session_id: string;
  result?: string;
  structured_output?: unknown;
  usage?: Record<string, number>;
  modelUsage?: Record<string, unknown>;
};

function counts({ usage }: Result): TokenCounts | undefined {
  if (!usage) return;
  const {
    input_tokens: fresh,
    cache_creation_input_tokens: created = 0,
    cache_read_input_tokens: cached = 0,
    output_tokens: output,
  } = usage;
  if (
    ![fresh, created, cached, output].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return;
  const input = fresh + created + cached;
  return { input, output, total: input + output, cachedInput: usage.cache_read_input_tokens };
}

function success(event: Result) {
  return (
    event.type === "result" &&
    event.subtype === "success" &&
    event.is_error === false
  );
}

export async function interpretClaude(
  cwd: string,
  prompt: string,
  schema: object,
  meter: (u: TokenCounts) => void,
) {
  const invocation = exec(
    "claude",
    [
      ...common,
      "--output-format",
      "json",
      "--no-session-persistence",
      "--system-prompt",
      "Classify the supplied data only. Do not perform the assignment. Return the requested JSON via StructuredOutput.",
      "--tools",
      "",
      "--json-schema",
      JSON.stringify(schema),
    ],
    {
      cwd,
      env: authenticatedEnvironment(),
      timeout: 75000,
      killSignal: "SIGKILL",
      maxBuffer: 512_000,
    },
  );
  invocation.child.stdin?.on("error", () => {});
  invocation.child.stdin?.end(prompt);
  let failed = false;
  const { stdout } = await invocation.catch((error) => {
    failed = true;
    return { stdout: error.stdout };
  });
  const event: Result = JSON.parse(stdout);
  const usage = counts(event);
  if (usage) meter(usage);
  if (failed || !success(event) || event.structured_output == null)
    throw Error("Claude Code returned no structured output");
  return event.structured_output;
}

// The CLI fixes its cap at spawn. Use actual handoff progress, never a
// member's self-assessment. Leave space to answer in the same invocation.
export function inspectionRounds(budget: number, scope?: Context["inspection"]) {
  const base = Math.max(1, Math.floor(budget / 36_000));
  if (!scope) return Math.min(12, base);
  const extra = scope === "local" ? 1 : 2;
  return Math.max(1, Math.min(12, base + extra, Math.floor(budget / 22_000)));
}

// A report may fill in the optional field even when nothing is pending.
// Match the entire value. A condition like “无发票时如何处理？” still asks for input.
function requestedInput(reply: string) {
  const value = /(?:^|\n)待补充[：:]\s*([^\n]+)$/.exec(reply.trim())?.[1]?.trim();
  if (!value || /^(?:无|暂无|没有|无需补充|无须补充|不需要补充|none|n\/a|no (?:further |additional )?input (?:is )?(?:needed|required))[。.!！]?$/iu.test(value))
    return undefined;
  return value;
}

function userMessage(c: Context) {
  const content = [
    {
      type: "text",
      text:
        c.instruction +
        (c.runBudget ? "\n本轮预算 "+c.runBudget+" tokens（含缓存输入）。先检索定位，合并独立查阅，大文件按行分段。续聊或压缩后核对已有成果，只补缺口。预留验证和交付用量，未完成时说明进度、证据和下一步。" : "") +
        "\n\n仅使用当前目录内的文件工具。若无法完成，请说明限制。若需要用户补充资料才能继续，末尾另起一行写「待补充：」和具体问题。无需补充时省略该行。",
    },
    ...(c.imageUrls ?? []).map((url) => {
      const match = /^data:(image\/[\w+.-]+);base64,(.+)$/.exec(url);
      if (!match) throw Error("Claude Code 图片格式无效");
      return {
        type: "image",
        source: { type: "base64", media_type: match[1], data: match[2] },
      };
    }),
  ];
  return (
    JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n"
  );
}

type Session = {
  child: ChildProcess;
  stopped: boolean;
  live?: LiveInput;
  withdrawn?: () => boolean;
};
export class ClaudeAdapter implements AgentAdapter {
  private sessions = new Map<string, Session>();
  private checking = new Map<string, AbortController>();

  // A preset runs outside the Claude process. Keep it interruptible even
  // before spawning the child and after its stdout has closed.
  private async projectTest(c: Context, phase: "baseline" | "final") {
    const controller = new AbortController();
    this.checking.set(c.id, controller);
    let failed = false;
    try {
      await c.runSandboxTest!(phase, controller.signal);
      if (!controller.signal.aborted && !c.withdrawalRequested?.()) {
        // A long baseline can outlive the grant. Revalidate before edits.
        if (phase === "final" || c.requiredTest?.authorize(c.workspace, false))
          return true;
        failed = true;
      }
    } catch {
      failed = !controller.signal.aborted;
    } finally {
      this.checking.delete(c.id);
    }
    c.emit(failed
      ? { key: "check-error", type: "run.failed", title: "项目预设测试无法运行，请检查 Codex CLI 和项目测试授权" }
      : { key: "check-stop", type: "run.interrupted", title: "项目预设测试已停止，验收尚未完成" });
    return false;
  }

  private replay?: Promise<boolean>;

  private supportsReplay() {
    return (this.replay ??= exec("claude", ["--help"], {
      env: cliEnvironment(),
      timeout: 5000,
    })
      .then(({ stdout }) => stdout.includes("--replay-user-messages"))
      .catch(() => false));
  }

  async steer(
    run: string,
    thread: string,
    turn: string,
    key: string,
    text: string,
  ) {
    const session = this.sessions.get(run);
    if (
      run !== turn ||
      !session?.live ||
      session.stopped ||
      session.withdrawn?.()
    )
      return "rejected" as const;
    return session.live.send(thread, key, text);
  }

  processRoots() {
    const roots = new Map<number, string>();
    for (const [run, { child }] of this.sessions)
      if (child.pid) roots.set(child.pid, run);
    return roots;
  }

  async start(c: Context) {

    const extra = c.folders?.filter(f=>f.path!==c.workspace).map(f=>f.path) ?? [];
    const readOnly = c.tools?.claudeFiles===false || (c.folders && !c.folders.some(f=>f.writable));
    const fileTools = c.tools?.claudeFiles===false || (c.teamStep==="report" && readOnly) ? [] :
      ["Read", ...(c.tools?.claudeSearch===false?[]:["Glob","Grep"]), ...(readOnly?[]:["Edit","Write"])];
    if (c.folders && (!c.folders.some(f=>f.path===c.workspace) ||
      c.folders.some(f=>f.writable) && c.folders.some(f=>!f.writable)))
      throw Error("Unsupported Claude folder permissions");
    // Repeated input grows on each tool round. Bound read-only exploration
    // independently of the live token guard. Writers may be mid-edit.
    const budget = c.teamBudget ?? c.runBudget;
    const working = c.teamStep === "work" || !!c.runBudget;
    const rounds = readOnly && working && budget
      ? inspectionRounds(budget, c.inspection) : 0;
    const input = rounds ? userMessage({ ...c, instruction: c.instruction +
      "\n只读最多 " + rounds + " 轮（含交卷）。合并独立读取，证据充分或重复查阅无进展就立即交卷。仅为核实具体缺口追加查阅，最后一轮只输出结论与缺口，禁止再调用工具。" }) : userMessage(c);
    const id = c.thread || randomUUID();
    const liveInput =
      c.liveInput && (!c.teamStep || (c.liveDocument && c.teamStep==="work" && !readOnly)) && (await this.supportsReplay())
        ? c.liveInput
        : undefined;
    if (c.beforeTurnStart ? !c.beforeTurnStart() : c.withdrawalRequested?.()) {
      c.emit({
        key: "withdrawn",
        type: "run.interrupted",
        title: "委托已撤回，本轮未启动",
      });
      return;
    }
    if (c.runSandboxTest && c.requiredTest?.captureBaseline &&
        !await this.projectTest(c, "baseline")) return;
    c.selection?.({ model: c.model ?? "Claude Code" });
    const child = spawn(
      "claude",
      [
        ...common,
        ...(c.model ? ["--model",c.model] : []),
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        ...(liveInput ? ["--replay-user-messages"] : []),
        ...(rounds ? ["--max-turns", String(rounds)] : []),
        "--tools",
        fileTools.join(","),
        ...(fileTools.length && extra.length ? ["--add-dir", ...extra] : []),
        "--permission-mode",
        readOnly ? "dontAsk" : "acceptEdits",
        c.thread ? "--resume" : "--session-id",
        id,
      ],
      {
        cwd: c.workspace,
        env: authenticatedEnvironment(),
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    // A team hands off one final answer. Private chats retain each turn.
    let revisedReply: string | undefined;
    const live = liveInput && new LiveInput(id, child.stdin, (key,status,reply)=>{
      if (c.liveDocument && status==="continued" && reply) revisedReply=reply;
      liveInput(key,status,reply);
    });
    const session: Session = {
      child,
      stopped: false,
      live,
      withdrawn: c.withdrawalRequested,
    };
    this.sessions.set(c.id, session);
    let result: Result | undefined;
    let usageTotal: TokenCounts | undefined;
    let continuation = false;
    let missing = false;
    let authRejected = false;
    let activity = 0;
    let lastEvent = performance.now();
    let overBudget = false;
    let warned = false;
    const seen = new Set<string>();
    const reportedTools = new Set<string>();
    const lookups = new LookupOutcomes(fileTools);
    const pendingWrites = new Map<string, { write: "Write" | "Edit"; candidate: string }>();
    let writes = 0;
    let preview: TokenCounts = { input: 0, output: 0, total: 0, cachedInput: 0 };
    child.on("error", (e: NodeJS.ErrnoException) => {
      missing = e.code === "ENOENT";
    });
    child.once("spawn", () => {
      c.emit({
        key: "start",
        type: "run.started",
        title: "Claude Code 已启动",
        ...(rounds && { data: { rounds } }),
      });
    });
    // Do not store verbose transcripts, tool arguments, stderr or credentials.
    createInterface({ input: child.stdout }).on("line", (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event?.session_id !== id || session.stopped) return;
      const acceptResult = live?.accept(event);
      if (event.type === "system" && event.subtype === "init") {
        c.reference(id, !c.liveInput || live ? c.id : undefined);
        if (live && !result)
          c.emit({
            key: "live-input",
            type: "agent.activity",
            title: "Claude Code 已可接收补充",
          });
        if (typeof event.model === "string")
          c.selection?.({ model: event.model });
      }
      // Time between observed CLI events is not a measure of network latency.
      // Never persist an error body, request details or an authentication code.
      const direct = !event.isReplay && !event.parent_tool_use_id && !event.agent_id;
      if (direct) {
        const now = performance.now();
        if (event.type === "system" && event.subtype === "api_retry") {
          authRejected = event.error_status === 401;
          c.emit({
            key: "activity:" + ++activity,
            type: c.teamStep ? "team.activity" : "agent.activity",
            title: "Claude Code 正在重试请求",
            data: { providerRetry: true, quietMs: Math.max(0, Math.round(now - lastEvent)) },
          });
        }
        lastEvent = now;
      }
      // A tool invocation is only an attempt. Match a top-level success in
      // this session, then keep only the verified workspace-relative path.
      if (direct && event.type === "user" && Array.isArray(event.message?.content)) {
        for (const data of lookups.finish(event.message.content)) {
          const operation = { Read: "读取文件", Glob: "查找文件", Grep: "搜索内容" }[data.lookup];
          c.emit({
            key: "activity:" + ++activity,
            type: "team.activity",
            title: operation + (data.outcome === "failed" ? "失败" : "完成"),
            data,
          });
        }
        for (const { request, failed } of fileResults(pendingWrites, event.message.content)) {
          const { write, candidate } = request;
          if (failed) {
            c.emit({
              key: "activity:" + ++activity,
              type: "team.activity",
              title: write === "Write" ? "写入文件失败" : "修改文件失败",
              data: { write, outcome: "failed" },
            });
            continue;
          }
          const path = c.verifiedWrite?.(candidate);
          if (path) c.emit({
            key: "write:" + ++writes,
            type: "file.changed",
            title: "文件变更 · " + path,
            unit: "file:" + path,
            path,
            data: { status: "completed", path },
          });
        }
      }
      // Accept only a deliberately published, single-line checkpoint. Ignore drafts and private blocks.
      if (working && event.type === "assistant" && Array.isArray(event.message?.content)) {
        const tools = event.message.content.filter((part: { type?: string } | null) => part?.type === "tool_use");
        const messageId = event.message.id;
        if (c.teamStep && typeof messageId === "string" && messageId) {
          for (const part of event.message.content) {
            if (part?.type !== "text" || typeof part.text !== "string") continue;
            const note = /^阶段成果[：:][ \t]*([^\r\n]+)$/u.exec(part.text.trim())?.[1]?.trim();
            if (note) {
              c.emit({key:"checkpoint:"+messageId,type:"team.checkpoint",
                title:maskSecrets(note).slice(0,480)});
              break;
            }
          }
        }
        const usage = counts(event.message);
        // One assistant message may arrive in multiple content blocks.
        // The result event remains the sole source of recorded usage.
        const duplicate = seen.has(messageId);
        if (!duplicate && typeof messageId === "string" && messageId && usage) {
          seen.add(messageId);
          if (Number.isSafeInteger(preview.total + usage.total)) {
            preview = {
              input: preview.input + usage.input,
              output: preview.output + usage.output,
              total: preview.total + usage.total,
              cachedInput: preview.cachedInput == null || usage.cachedInput == null
                ? undefined : preview.cachedInput + usage.cachedInput,
            };
          }
        }
        // A text block can carry usage before any tool blocks arrive. Dedup
        // tools independently. Keep identifiers and arguments out of events.
        const progress = (title: string) => c.emit({
          key: "activity:" + ++activity, type: "team.activity", title,
          ...(seen.size && { data: { ...preview } }),
        });
        if (!tools.length && !duplicate && messageId && usage) progress("正在整理结果");
        for (const [index, tool] of tools.entries()) {
          const key = typeof tool.id === "string" && tool.id
            ? "call:" + tool.id
            : messageId ? JSON.stringify([messageId, tool.name, index]) : undefined;
          if (key && reportedTools.has(key)) {
            if (direct) {
              lookups.repeated(tool.id, tool.name);
              const prior = pendingWrites.get(tool.id);
              if (prior && (prior.write !== tool.name || prior.candidate !== tool.input?.file_path))
                pendingWrites.delete(tool.id);
            }
            continue;
          }
          if (key) reportedTools.add(key);
          if (direct && (!result || live)) lookups.record(tool.id, tool.name);
          if (direct && (!result || live) && !readOnly && c.verifiedWrite &&
              typeof tool.id === "string" && tool.id && tool.id.length <= 256 && pendingWrites.size < 256 &&
              (tool.name === "Write" || tool.name === "Edit") &&
              typeof tool.input?.file_path === "string" && tool.input.file_path && tool.input.file_path.length <= 1024)
            pendingWrites.set(tool.id, { write: tool.name, candidate: tool.input.file_path });
          progress(tool.name === "Write" ? "正在写入项目文件"
            : tool.name === "Edit" ? "正在修改项目文件"
            : ["Read", "Glob", "Grep"].includes(tool.name) ? "正在查阅项目文件" : "正在使用工具");
        }
        // Allow a final answer to land. Stop only when another tool cycle starts.
        if (c.runBudget && preview.total >= c.runBudget * 0.75 && !warned) {
          warned = true;
          c.emit({key:"budget-warning",type:"team.activity",title:"本轮已使用至少 75% 的预算",data:{...preview}});
        }
        if (tools.length && budget && preview.total >= budget) {
          overBudget = true;
          void this.interrupt(c.id);
        }
      }
      if (event.type === "result" && (!live || acceptResult)) {
        lookups.clear();
        pendingWrites.clear();
        // Streamed results report usage per turn. Retain the initial answer,
        // with each continuation displayed on its own supplement.
        const usage = counts(event);
        if (usage)
          usageTotal =
            live && usageTotal
              ? {
                  input: usageTotal.input + usage.input,
                  output: usageTotal.output + usage.output,
                  total: usageTotal.total + usage.total,
                  cachedInput:
                    usageTotal.cachedInput != null && usage.cachedInput != null
                      ? usageTotal.cachedInput + usage.cachedInput
                      : undefined,
                }
              : usage;
        if (live && result) continuation = true;
        else {
          result = event;
          if (live && live.waiting)
            c.emit({
              key: "live-draining",
              method: "claude/input_closed",
              type: "agent.activity",
              title: "Claude Code 正在处理已提交的补充",
            });
        }
      }
    });
    child.once("close", async (code) => {
      this.sessions.delete(c.id);
      live?.close();
      if (session.stopped) {
        c.emit({
          key: "stop",
          type: "run.interrupted",
          title: !overBudget ? "Claude Code 已停止" : c.runBudget
            ? "本轮预算已用完，Claude Code 已停止。请核对进度后继续。"
            : "已达到本步协作预算，Claude Code 已停止，验证尚未完成",
        });
        return;
      }
      if (result) {
        if (usageTotal) c.threadUsage?.(id, usageTotal);
        if (rounds && result.subtype === "error_max_turns") {
          c.emit({ key: "round-limit", type: "run.interrupted",
            title: "只读探索已到轮次上限，尚未交卷",
            data: { budgetStop: true } });
          return;
        }
        const model = Object.keys(result.modelUsage ?? {})[0];
        if (model) c.selection?.({ model });
      }
      if (
        // A failed continuation has its own unresolved receipt. Keep the
        // valid initial reply even if that later turn exits nonzero.
        (code !== 0 && !continuation) ||
        !result ||
        !success(result) ||
        typeof result.result !== "string" ||
        !result.result.trim()
      ) {
        c.emit({
          key: "error",
          type: "run.failed",
          title: missing
            ? "未找到可运行的 Claude Code CLI"
            : authRejected
              ? "Claude Code 服务拒绝了认证（HTTP 401），请检查服务地址、凭据和自定义请求头"
              : "Claude Code 未返回有效结果，请检查登录、额度和 CLI 版本",
        });
        return;
      }
      c.reference(id, c.id);
      const answer = revisedReply ?? result.result;
      const followup = requestedInput(answer);
      c.emit({
        key: "reply",
        type: "agent.message",
        title: answer,
        data: { phase: "final_answer", followup },
      });
      if (!followup && c.runSandboxTest && !await this.projectTest(c, "final")) return;
      c.emit({
        key: "done",
        type: "run.completed",
        title: "Claude Code 已完成",
      });
    });
    child.stdin.on("error", () => live?.close());
    if (live) live.start(input);
    else child.stdin.end(input);
  }

  async interrupt(run: string) {
    this.checking.get(run)?.abort();
    const session = this.sessions.get(run);
    if (!session || session.stopped) return;
    session.stopped = true;
    session.live?.close();
    session.child.kill("SIGTERM");
    const timeout = setTimeout(() => session.child.kill("SIGKILL"), 3000);
    timeout.unref();
    session.child.once("close", () => clearTimeout(timeout));
  }
  async respond() {
    throw Error("Claude Code 不支持交互审批");
  }
  // A saved session is resumable, but cannot prove how the last process ended.
  async reconcile() {
    return "unknown" as const;
  }
  close() {
    for (const controller of this.checking.values()) controller.abort();
    for (const run of this.sessions.keys()) void this.interrupt(run);
  }
}
