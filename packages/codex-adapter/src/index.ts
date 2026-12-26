import { extensionTools, invokeExtension } from "./extensions.ts";
import { readTool, BatchReader } from "./read-batch.ts";
import { checkTool, ProjectChecks } from "./check.ts";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { realpathSync, lstatSync } from "node:fs";
import { resolve, relative, isAbsolute, dirname } from "node:path";
import { expireCatalog, modelCatalog, modelRejected, selectModel } from "./models.ts";
import type { ModelSelection } from "../../agent-core/src/index.ts";
import { Rpc, RpcRejection, type Packet } from "./rpc.ts";
import { codexEnvironment } from "./cli.ts";
import { deliverySchema, readDelivery } from "./delivery.ts";
import {
  redact,
  maskSecrets,
  teamReport,
  ApprovalScopeChanged,
  type AgentAdapter,
  type Context,
  type RunStatus,
} from "../../agent-core/src/index.ts";
import type { ThreadItem } from "../generated/v2/ThreadItem.ts";
import type { ThreadTokenUsageUpdatedNotification } from "../generated/v2/ThreadTokenUsageUpdatedNotification.ts";
import type { ToolRequestUserInputParams } from "../generated/v2/ToolRequestUserInputParams.ts";
import type { ToolRequestUserInputResponse } from "../generated/v2/ToolRequestUserInputResponse.ts";
import type { ThreadReadResponse } from "../generated/v2/ThreadReadResponse.ts";
import type { TurnCompletedNotification } from "../generated/v2/TurnCompletedNotification.ts";
import type { CommandExecutionRequestApprovalResponse } from "../generated/v2/CommandExecutionRequestApprovalResponse.ts";
export function workspacePolicy(c: Pick<Context,"workspace"|"folders">) {
  const roots = c.folders?.filter(f=>f.writable).map(f=>f.path) ?? [c.workspace];
  if (!roots.length) return {type:"readOnly",networkAccess:false} as const;
  // Workspace-write always includes cwd, even if omitted from writableRoots.
  if (!roots.includes(c.workspace)) throw Error("The primary folder must be writable");
  return {type:"workspaceWrite",writableRoots:roots,networkAccess:false,
    excludeTmpdirEnvVar:true,excludeSlashTmp:true} as const;
}

class WithdrawnBeforeTurn extends Error {}
const exec = promisify(execFile);
export async function checkCodex() {
  let version = "";
  try {
    const options = { timeout: 5000, env: codexEnvironment() };
    version = (await exec("codex", ["--version"], options)).stdout.trim();
    const login = await exec("codex", ["login", "status"], options);
    if (!/logged in/i.test(login.stdout + login.stderr))
      throw Error("未检测到登录");
    const rpc = new Rpc(
      () => {},
      () => {},
    );
    try {
      await rpc.init();
      const account = await rpc.call("account/read", { refreshToken: false });
      if (!account.account) throw Error("App Server 未报告有效账号");
    } finally {
      rpc.close();
    }
    return {
      installed: true,
      ready: true,
      version,
      detail: "登录与协议握手均已验证",
    };
  } catch (e) {
    return {
      installed: !!version,
      ready: false,
      version,
      detail: version
        ? redact((e as Error).message).slice(0, 300)
        : "未找到可运行的 Codex CLI",
    };
  }
}
type Session = {
  rpc: Rpc;
  checks?: ProjectChecks;
  reader?: BatchReader;
  testing?: boolean;
  budgetState?: "warned" | "finishing" | "stopping";
  stopExploration?: boolean;
  estimatedBaseline?: number;
  readerUsage?: { spent: number; delta: number };
  delivered?: boolean;
  c: Context;
  thread?: string;
  turn?: string;
  awaitingStart?: Packet[];
  ended: boolean;
  items: Map<string, ThreadItem>;
  requests: Map<
    string,
    { id: string | number; canApprove?: () => boolean; allowSession?: boolean; questions?: string[];
      review?: { command: string; cwd: string; receipt?: { version: number; key: string } } }
  >;
};
function inside(root: string, path: string) {
  try {
    const rel = relative(root, realpathSync(resolve(root, path)));
    return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
  } catch {
    return false;
  }
}
function permittedFile(root: string, path: string) {
  if (!path || path.split("/").includes("..")) return false;
  let target = resolve(root, path);
  if (!relative(root, target) || relative(root, target).startsWith(".."))
    return false;
  while (target !== root) {
    try {
      lstatSync(target);
      return inside(root, target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
    target = dirname(target);
  }
  return true;
}
export class CodexAdapter implements AgentAdapter {
  sessions = new Map<string, Session>();
  processRoots() {
    const roots = new Map<number, string>();
    for (const [run, { rpc }] of this.sessions) {
      if (!rpc.closed && rpc.proc.pid) roots.set(rpc.proc.pid, run);
    }
    return roots;
  }
  async start(c: Context) {
    const rpc = new Rpc(
      (p) => this.packet(s, p),
      () => {
        if (!s.ended)
          c.emit({
            key: "disconnect",
            type: "system.disconnected",
            title: "Codex 连接中断，等待核对运行状态",
          });
        this.sessions.delete(c.id);
      },
      c.workspace,
    );
    const s: Session = {
      rpc,
      c,
      awaitingStart: [],
      ...(c.teamRecovery && {stopExploration:true, budgetState:"finishing" as const}),
      ended: false,
      items: new Map(),
      requests: new Map(),
    };
    this.sessions.set(c.id, s);
    try {
      const locked = c.managedCommission || !!c.folders;
      const sandboxPolicy = workspacePolicy(c);
      // Budget the growing part of a developer's thread. Counting the fixed
      // project/tool prefix can trigger repeated compaction on large projects.
      const working = c.teamStep === "work" || !!c.runBudget;
      const developer = working && sandboxPolicy.type === "workspaceWrite";
      const budget = c.teamBudget ?? c.runBudget;
      // The read helper has its own read-only sandbox. Managed writes are
      // never exposed on threads that require native command approvals.
      if (working && c.tools?.batchRead!==false) s.reader = new BatchReader();
      if (developer && locked && c.tools?.checks!==false) s.checks = new ProjectChecks(rpc,c,sandboxPolicy);
      const tools = [...(s.checks?[checkTool]:[]),...(s.reader?[readTool]:[]),...extensionTools(s)];
      await rpc.init(tools.length>0);
      const account = await rpc.call("account/read", { refreshToken: false });
      if (!account.account) throw Error("请先完成本机 Codex 登录");
      const policy = {
        ...(working || c.teamStep ? { config: developer ? {
          // Smaller runs should retain short evidence slices. Do not
          // accelerate compaction, which can itself force repeated reads.
          tool_output_token_limit: budget && budget <= 520_000 ? 900 : 1100,
          model_auto_compact_token_limit: 14000,
          model_auto_compact_token_limit_scope: "body_after_prefix",
        } : { tool_output_token_limit: 1800 } } : {}),
        cwd: c.workspace,
        sandbox: sandboxPolicy.type==="readOnly" ? "read-only" : "workspace-write",
        approvalPolicy: locked ? "never" : "on-request",
        approvalsReviewer: locked || process.env.CONTINUUM_MANUAL_APPROVALS === "1"
          ? "user" : "auto_review",
      } as const;
      const result = c.thread
        ? await rpc.call("thread/resume", { ...policy, threadId: c.thread })
        : await rpc.call("thread/start", { ...policy, ...(tools.length>0 && {dynamicTools:tools}) });
      s.thread = result.thread.id;
      c.reference(result.thread.id);
      if (c.requiredTest?.captureBaseline) await s.checks?.baseline();
      const instruction = [c.instruction];
      if (c.runBudget) instruction.push("本轮预算 "+c.runBudget+" tokens（含缓存输入）。预留验证和交付用量，未完成时说明进度、证据和下一步。");
      if (s.reader) instruction.push(
        (c.thread ? "沿用已有结论，仅在工具可用时使用以下批量能力。" : "") +
        "先检索定位。已知路径可用 continuum_read 查多个文件与测试（slices 最多 8 项，find 传字面词数组或用 start/end 行号）。压缩后先核对现有成果和遗漏，只补缺口。",
      );
      if (c.runBudget && developer && !s.checks) instruction.push(
        "先确认项目已有的检查脚本和配置，不猜测工具。长命令优先一次等待，保留原进程和退出码，不重复启动或频繁轮询。",
      );
      if (s.checks && c.projectDevelopment !== false) instruction.push(
        "先查项目脚本与配置，测试、类型检查与构建使用 continuum_check，前台命令直接传 argv。" +
        "仅额外探测可在启动前单独传 purpose=diagnostic，用户或项目要求的检查必须保留默认用途。不要猜测工具或改用途重试。" +
        (!c.thread ? "同一阶段独立检查优先一次提交，用 also 追加最多 3 组 argv，按序执行并逐条返回退出码。分开提交修改前后的检查。" : "") +
        "工具会等待退出并返回结果，无需轮询或重复启动。失败时定向修复再验证，遇环境限制不换壳重试。",
      );
      if (c.managedCommission)
        instruction.push("在委托目录内自行完成日常步骤，不请求提权，不绕过沙箱。若资料不可得，直接说明未完成的部分和需要用户提供的资料，不要让用户确认命令。仅当用户需要决定业务取舍时提出具体问题。");
      let structuredDelivery = result.modelProvider === "openai";
      const tier = c.workload ?? "standard";
      const catalog = await modelCatalog(result.modelProvider, c.workspace, rpc);
      const models = c.imageUrls?.length ? catalog.filter(model => model.inputModalities.includes("image")) : catalog;
      if (catalog.length && !models.length) throw new RpcRejection("当前模型不支持图片分析");
      const choice: ModelSelection = c.model ? {model:c.model} : selectModel(models, tier);
      const defaults: ModelSelection = { model: result.model, effort: result.reasoningEffort ?? undefined, fallback: true };
      const sendTurn = (override: ModelSelection) => {
        if (c.beforeTurnStart ? !c.beforeTurnStart() : c.withdrawalRequested?.())
          throw new WithdrawnBeforeTurn();
        return rpc.call("turn/start", {
          model: override.model,
          effort: override.effort,
          threadId: result.thread.id,
          ...(structuredDelivery ? { outputSchema: deliverySchema(c.id) } : {}),
          input: [
            {
              type: "text",
              text: [
                ...instruction,
                structuredDelivery
                  ? "将用户可见的完整回复原样写入 message，保留所需的 Markdown、代码、链接和格式。如果没有生成交付物，说明实际完成了什么、还有什么未完成。message 和 requiredInput 至少一项要有可阅读内容。若本轮工作因缺少用户资料或业务选择而停止，把必须让用户回答的具体问题写入 requiredInput。已经完成、有可选的下一步或只是受外部条件限制时，requiredInput 填空字符串。"
                  : "若本轮因缺少用户资料而停止，在最终回复末尾另起一行写「待补充：」和要用户回答的一个具体问题。可选建议不使用这一行。",
              ].join("\n\n"),
              text_elements: [],
            },
            ...(c.imageUrls ?? []).map((url) => ({
              type: "image" as const,
              url,
            })),
          ],
          approvalPolicy: policy.approvalPolicy,
          approvalsReviewer: policy.approvalsReviewer,
          sandboxPolicy,
        });
      };
      const sawTurnStart = () => !!s.turn || !!s.awaitingStart?.some(p => p.method === "turn/started");
      const startTurn = async (override: ModelSelection) => {
        try {
          return await sendTurn(override);
        } catch (e) {
          // Only an explicit pre-start format rejection is safe to retry.
          if (
            !structuredDelivery ||
            sawTurnStart() ||
            s.ended ||
            !(e instanceof RpcRejection) ||
            !/output[_ -]?schema|response[_ -]?format|json[_ -]?schema|structured output/i.test(
              e.message,
            ) ||
            !/unsupported|not support|unknown (?:field|parameter)|unrecognized|unexpected (?:field|parameter)/i.test(
              e.message,
            )
          )
            throw e;
          structuredDelivery = false;
          return sendTurn(override);
        }
      };
      c.selection?.(choice.model ? choice : defaults);
      let started;
      try {
        started = await startTurn(choice);
      } catch (e) {
        // A lost reply may hide an accepted turn. Never replay it.
        if (c.model || (c.imageUrls?.length && !models.some(model => model.model === result.model)) || !choice.model || !(e instanceof RpcRejection) || !modelRejected(e.message) || sawTurnStart() || s.ended) throw e;
        expireCatalog(result.modelProvider, c.workspace);
        c.selection?.(defaults);
        started = await startTurn({});
      }
      if (!s.ended) {
        s.turn = started.turn.id;
        c.reference(result.thread.id, started.turn.id);
        c.emit({
          key: "start",
          type: "run.started",
          title: "Codex 开始执行",
          method: "turn/start",
        });
        const pending = s.awaitingStart ?? [];
        s.awaitingStart = undefined;
        for (const packet of pending) this.packet(s, packet);
      }
    } catch (e) {
      if (e instanceof WithdrawnBeforeTurn && !s.turn && !s.ended) {
        s.ended = true;
        rpc.close();
        c.emit({key:"withdrawn-before-turn",type:"run.interrupted",title:"委托已撤回，本轮未启动"});
        return;
      }
      if (!s.turn && !s.awaitingStart?.length && !s.ended && e instanceof RpcRejection) {
        s.ended = true;
        c.emit({ key: "rejected", type: "run.failed", title: redact(e.message) });
      }
      if (!s.thread) s.ended = true;
      rpc.close();
      throw e;
    }
  }
  private packet(s: Session, p: Packet) {
    const a = p.params || {},
      method = p.method!,
      c = s.c;
    if (s.ended) return;
    if (method === "command/exec/outputDelta" && p.id === undefined) {
      s.checks?.output(a);
      return;
    }
    if(s.testing)return;
    const turn = method === "turn/started" || method === "turn/completed" ? a.turn?.id : a.turnId;
    // Notifications may precede the response or belong to another turn on a
    // resumed thread. Only this request's turn/start response identifies it.
    if (turn && s.thread && a.threadId === s.thread && s.awaitingStart) {
      s.awaitingStart.push(p);
      return;
    }
    const request = p.id !== undefined;
    if (
      !s.thread ||
      a.threadId !== s.thread ||
      (s.turn && turn && turn !== s.turn)
    ) {
      if (request)
        void s.rpc
          .send({
            id: p.id,
            error: {
              message: "Request is outside the active turn",
              code: -32602,
            },
          })
          .catch(() => s.rpc.close());
      return;
    }
    if (request) {
      if (method === "item/tool/call" && s.turn && a.turnId === s.turn &&
          ((typeof a.tool==="string" && a.tool.startsWith("bot_")) || (a.tool === checkTool.name && s.checks) || (a.tool === readTool.name && s.reader)) && !a.namespace && typeof a.callId === "string") {
        if (s.budgetState === "finishing" || s.budgetState === "stopping") {
          void s.rpc.send({id:p.id,result:{success:false,contentItems:[
            {type:"inputText",text:"已进入交卷阶段，停止新增工具调用，明确报告未验证项。"},
          ]}}).catch(() => s.rpc.close());
          return;
        }
        const pending = a.tool.startsWith("bot_")
          ? invokeExtension(s,a.tool,a.callId,a.arguments)
          : a.tool === readTool.name && s.reader
          ? s.reader.read(s.rpc,c,a.callId,a.arguments)
          : s.checks!.run(a.callId,a.arguments);
        void pending.then(result => {
          if (!s.ended) return s.rpc.send({id:p.id,result});
        }).catch(() => s.rpc.close());
        return;
      }
      if (method === "item/tool/requestUserInput") {
        const input = a as ToolRequestUserInputParams;
        const questions = input.questions.map((q) => ({
          id: q.id,
          question: q.question,
          options: q.options,
          other: q.isOther,
        }));
        const action = JSON.stringify(questions),
          key = JSON.stringify(p.id);
        if (
          questions.length &&
          action === redact(action) &&
          !input.questions.some((q) => q.isSecret)
        ) {
          s.requests.set(key, {
            id: p.id!,
            questions: questions.map((q) => q.id),
          });
          c.emit({
            key: "input:" + key,
            type: "input.requested",
            title: input.questions[0].header || "Codex 需要补充信息",
            method,
            approval: {
              id: key,
              kind: "input",
              blocking: input.isBlocking,
              action,
              reason: input.questions[0].question,
              scope: c.workspace,
              risk: "需补充信息",
            },
          });
        } else
          void s.rpc
            .send({
              id: p.id,
              error: {
                code: -32602,
                message: "Sensitive or unsupported input request",
              },
            })
            .catch(() => s.rpc.close());
      } else if (
        method === "item/commandExecution/requestApproval" ||
        method === "item/fileChange/requestApproval"
      ) {
        // Fail closed even if an app-server version unexpectedly asks for an
        // exception under "never". Do not mint a user decision or mark approval.
        if (c.managedCommission || c.folders) {
          void s.rpc.send({id:p.id,result:{decision:"decline"}}).catch(()=>s.rpc.close());
          c.emit({key:"boundary:"+JSON.stringify(p.id), type:"tool.permission_denied",
            title:"操作需要额外权限，已按委托边界拒绝",method});
          return;
        }
        const key = JSON.stringify(p.id),
          item = s.items.get(a.itemId);
        const command = method.includes("commandExecution");
        const metadata = {
          cwd: a.cwd,
          kind: a.kind,
          environmentId: a.environmentId,
          network: a.networkApprovalContext,
          additionalPermissions: a.additionalPermissions,
        };
        const action = command
          ? JSON.stringify({ command: a.command, ...metadata })
          : JSON.stringify({
              changes: item?.type === "fileChange" ? item.changes : [],
              grantRoot: a.grantRoot,
            });
        const inScope = () =>
          command
            ? !!a.command &&
              inside(c.workspace, a.cwd || c.workspace) &&
              (!a.kind || a.kind === "command")
            : item?.type === "fileChange" &&
              !a.grantRoot &&
              item.changes.length > 0 &&
              item.changes.every(
                (ch) =>
                  permittedFile(c.workspace, ch.path) &&
                  (ch.kind.type !== "update" ||
                    !ch.kind.move_path ||
                    permittedFile(c.workspace, ch.kind.move_path)),
              );
        const ordinary =
          !a.networkApprovalContext &&
          !a.additionalPermissions &&
          !a.grantRoot &&
          (a.availableDecisions == null ||
            (Array.isArray(a.availableDecisions) &&
              a.availableDecisions.includes("accept")));
        const publicCommand =
          typeof a.command === "string" ? maskSecrets(a.command) : a.command;
        const preview = redact(
          command && publicCommand !== a.command
            ? JSON.stringify({ command: publicCommand, ...metadata })
            : action,
        );
        const allowed = action === preview && inScope();
        const metadataText = JSON.stringify(metadata);
        const masked =
          command &&
          !allowed &&
          ordinary &&
          inScope() &&
          (!a.environmentId || a.environmentId === "local") &&
          typeof a.command === "string" &&
          (publicCommand !== a.command || maskSecrets(action) !== action) &&
          redact(metadataText) === metadataText;
        s.requests.set(key, {
          id: p.id!,
          canApprove: () => (allowed || masked) && inScope(),
          allowSession: ordinary && (!a.environmentId || a.environmentId === "local") &&
            (a.availableDecisions == null || a.availableDecisions.includes("acceptForSession")),
          review: masked
            ? { command: a.command, cwd: a.cwd || c.workspace }
            : undefined,
        });
        c.emit({
          key: "request:" + key,
          type: "approval.requested",
          title: command ? "Codex 请求执行命令" : "Codex 请求修改文件",
          method,
          unit: "approval:" + key,
          approval: {
            id: key,
            action: preview,
            reason: redact(a.reason || "此操作需要本次授权"),
            scope: c.workspace,
            risk: masked
              ? "命令预览已隐藏部分内容"
              : allowed
                ? "需审查"
                : "范围无法完整核验，仅可拒绝",
            // Only a user decision may answer these callbacks, never a stored grant.
            singleUse: true,
            maskedCommand: masked,
          },
        });
      } else
        void s.rpc
          .send({
            id: p.id,
            error: { code: -32601, message: "Unsupported capability" },
          })
          .catch(() => s.rpc.close());
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const { tokenUsage, turnId } = a as ThreadTokenUsageUpdatedNotification;
      const u = tokenUsage?.total;
      if (u && s.turn && turnId === s.turn)
        c.threadUsage?.(s.thread, {
          input: u.inputTokens, output: u.outputTokens, total: u.totalTokens, cachedInput: u.cachedInputTokens,
        });
      // Resumed threads report cumulative tokens. Charge the same delta as
      // the persistent usage ledger, including cached input.
      const budget = c.teamBudget ?? c.runBudget;
      const working = c.teamStep === "work" || !!c.runBudget;
      // Old threads may have no stored usage. Estimate only for the guard,
      // never write inferred per-run charges into the ledger.
      if (c.runBudget && c.thread && c.threadBaseline == null && s.turn && turnId===s.turn &&
          Number.isSafeInteger(u?.totalTokens) && Number.isSafeInteger(tokenUsage.last?.totalTokens) &&
          tokenUsage.last.totalTokens > 0 && u.totalTokens >= tokenUsage.last.totalTokens)
        s.estimatedBaseline ??= u.totalTokens - tokenUsage.last.totalTokens;
      const spent = u ? u.totalTokens - (c.threadBaseline ?? s.estimatedBaseline ?? 0) : 0;
      if (u && budget && s.turn && turnId === s.turn && !s.delivered &&
          Number.isSafeInteger(u.totalTokens) && s.budgetState !== "stopping") {
        const reader = working && c.folders?.every(f=>!f.writable);
        // Two consecutive expensive updates can leave too little room for
        // another tool cycle and the verdict. Ignore replays and regressions.
        let reserve = reader ? budget * 0.3 : Math.min(64_000, budget * 0.1);
        if (reader && spent > (s.readerUsage?.spent ?? 0)) {
          const delta = spent - (s.readerUsage?.spent ?? 0);
          if (s.readerUsage)
            reserve = Math.max(reserve, Math.min(budget * 0.5, 2 * Math.min(delta, s.readerUsage.delta)));
          s.readerUsage = { spent, delta };
        }
        if (spent >= budget) {
          s.budgetState = "stopping";
          void this.interrupt(c.id).catch(() => s.rpc.close());
        } else if (working && s.budgetState !== "finishing" && spent >= budget - reserve) {
          s.budgetState = "finishing";
          c.emit({key:"finish",type:"team.activity",title:"已预留交卷用量，正在整理证据与缺口"});
          void s.rpc.call("turn/steer", {threadId:s.thread,expectedTurnId:s.turn,
            input:[{type:"text",text:"现在直接按原格式交卷。停止工具调用，列明已核实依据和未验证项，证据不足不得通过。",text_elements:[]}]})
            .then(()=>{ if (reader) s.stopExploration = true; })
            .catch(()=>{ /* The final answer may already be in flight. */ });
        } else if (!s.budgetState && spent >= budget - (c.validationBudget ?? budget * 0.25)) {
          s.budgetState = "warned";
          c.emit({key:"budget-warning",type:"team.activity",title:c.validationBudget ? "已进入预留验证阶段，正在收尾检查" : "已使用至少 75% 的步骤预算，正在收尾验证"});
          void s.rpc.call("turn/steer", {threadId:s.thread,expectedTurnId:s.turn,
            input:[{type:"text",text:c.validationBudget
              ? "本步剩余 "+(budget-spent)+" tokens，已进入预留验证阶段。停止扩展范围，优先运行定向测试和类型检查，只修复新增失败，及时交付结果与未完成项。"
              : "Continuum 预算提醒：本步剩余不超过四分之一。请集中完成必要检查并及时交付证据，明确未验证项，不扩展范围。",text_elements:[]}]})
            .catch(() => { /* A completed turn cannot be steered. */ });
        }
      }
      return;
    }
    if (method === "serverRequest/resolved") {
      const key = JSON.stringify(a.requestId);
      s.requests.delete(key);
      c.emit({
        key: "closed:" + key,
        type: "provider.request_closed",
        title: "提供方已关闭请求",
        method,
        data: { request: key },
      });
      return;
    }
    if (method === "thread/status/changed") {
      c.emit({
        key: "status:" + crypto.randomUUID(),
        type: "run.status_changed",
        title: "线程状态更新",
        method,
        data: { status: a.status?.type },
      });
      return;
    }
    if (method === "turn/started") {
      s.turn = a.turn.id;
      c.reference(s.thread, a.turn.id);
      c.emit({
        key: "start",
        type: "run.started",
        title: "Codex 开始执行",
        method,
      });
      return;
    }
    if (method === "turn/completed") {
      const { turn } = a as TurnCompletedNotification;
      if (s.turn && s.turn !== turn.id) return;
      c.reference(s.thread, turn.id);
      const complete = () => {
        if(s.ended || s.rpc.closed)return;
        s.ended = true;
        const type = {
          completed: "run.completed",
          failed: "run.failed",
          interrupted: "run.interrupted",
          inProgress: "system.disconnected",
        }[turn.status];
        c.emit({
          key: "end:" + turn.id,
          type: s.budgetState === "stopping" ? "run.interrupted" : type,
          title: s.budgetState === "stopping" ? (s.stopExploration
            ? "只读探索已停止，尚未交卷"
            : c.runBudget ? "本轮预算已用完，Codex 已停止。请核对进度后继续。" : "已达到本步协作预算，Codex 已停止，验证尚未完成") : redact(
            turn.error?.message ||
              {
                completed: "本轮执行完成",
                failed: "执行失败",
                interrupted: "执行已中断",
                inProgress: "完成状态待核对",
              }[turn.status],
          ),
          method,
          data: { status: turn.status, ...(s.budgetState === "stopping" && {budgetStop:true}) },
        });
        s.rpc.close();
      };
      if(turn.status==="completed" && s.budgetState!=="stopping" && c.requiredTest && s.checks) {
        s.testing=true;
        void s.checks.finishTest().then(complete,()=>s.rpc.close());
      } else complete();
      return;
    }
    if (method === "turn/plan/updated") {
      c.emit({
        key: "plan:" + JSON.stringify(a.plan),
        unit: "plan:" + a.turnId,
        type: "plan.updated",
        title: "Codex 更新了工作计划",
        method,
      });
      return;
    }
    if (!["item/started", "item/completed"].includes(method)) return;
    const item = a.item as ThreadItem;
    if (!item) return;
    if (item.type === "fileChange" && method === "item/started")
      s.items.set(item.id, item);
    else if (method === "item/completed") s.items.delete(item.id);
    const key = method + ":" + item.id;
    if (method === "item/started") {
      // Native tools run inside Codex. Stop a reader that ignores the
      // finish steer, never interrupt a writer in the middle of an edit.
      if (s.stopExploration && !s.delivered && s.turn === a.turnId && s.budgetState === "finishing" &&
          ["commandExecution","mcpToolCall","webSearch","dynamicToolCall"].includes(item.type)) {
        s.budgetState = "stopping";
        void this.interrupt(c.id).catch(() => s.rpc.close());
      }
      if (item.type === "commandExecution")
        c.emit({
          key,
          type: "tool.started",
          title: "开始执行命令",
          method,
          data: { command: redact(item.command) },
        });
      return;
    }
    if (item.type === "contextCompaction") {
      s.reader?.reset();
      c.emit({ key, type: "context.compacted", title: "上下文已压缩", method });
      return;
    }
    if (item.type === "agentMessage") {
      const delivery =
        item.phase !== "commentary" ? readDelivery(item.text, c.id) : undefined;
      const question = (
        item.questions
          ?.map((q) =>
            q.options?.length
              ? q.title + "（" + q.options.join(" / ") + "）"
              : q.title,
          )
          .join("\n") ||
        (delivery
          ? delivery.requiredInput
          : item.phase !== "commentary" &&
            /(?:^|\n)待补充[：:]\s*([^\n]+)$/.exec(item.text.trim())?.[1]) || ""
      ).trim();
      const message = delivery?.message ?? item.text;
      const title = message.trim() ? message : question;
      if (!title) {
        c.emit({ key, type: "agent.empty_message", title: "执行器未返回消息正文", method });
        return;
      }
      if (item.phase === "final_answer" || delivery) s.delivered = true;
      c.emit({
        key,
        type: "agent.message",
        title: c.teamStep && item.phase !== "commentary" ? teamReport(title) : redact(title),
        data: {
          ...(item.phase ? { phase: item.phase } : {}),
          ...(item.delivery === "async" ? { delivery: "async" } : {}),
          ...(delivery ? { structuredDelivery: true } : {}),
          ...(question ? { followup: redact(question) } : {}),
        },
        method,
      });
    }
    if (item.type === "commandExecution") {
      const suite =
        /^(?:npm test|pnpm test|cargo test|pytest|python3? -m pytest|go test \.\/\.\.\.)$/.test(
          item.command.trim(),
        ) && typeof item.exitCode === "number";
      const passed = item.exitCode === 0;
      c.emit({
        key,
        type: suite ? "test.completed" : "tool.completed",
        unit: suite ? "suite:" + item.cwd + ":" + item.command : undefined,
        title: suite
          ? item.command + (passed ? " 通过" : " 失败")
          : "命令执行结束",
        method,
        data: {
          command: redact(item.command),
          exitCode: item.exitCode,
          status: item.status,
          ...(suite ? { passed } : {}),
        },
      });
    }
    if (item.type === "fileChange")
      for (const change of item.changes)
        c.emit({
          key: key + ":" + change.path,
          type: "file.changed",
          title: "文件变更 · " + change.path,
          unit: "file:" + change.path,
          path: item.status === "completed" ? change.path : undefined,
          method,
          data: { status: item.status, path: change.path },
        });
  }
  reviewCommand(id: string, request: string, version: number) {
    const s = this.sessions.get(id),
      entry = s?.requests.get(request);
    if (
      !s ||
      s.ended ||
      s.rpc.closed ||
      !entry?.review ||
      !entry.canApprove?.()
    )
      return;
    const review = entry.review;
    if (review.receipt?.version !== version)
      review.receipt = { version, key: randomUUID() };
    return {
      command: review.command,
      cwd: review.cwd,
      reviewKey: review.receipt.key,
    };
  }
  canApproveForSession(id: string, request: string) {
    const session = this.sessions.get(id);
    const entry = session?.requests.get(request);
    return !!(session && !session.ended && !session.rpc.closed && entry?.allowSession && entry.canApprove?.());
  }
  async respond(
    id: string,
    request: string,
    decision: "approve" | "approve_session" | "deny",
    allowMaskedCommand = false,
  ) {
    const s = this.sessions.get(id),
      entry = s?.requests.get(request);
    if (!s || s.rpc.closed || !entry) throw Error("请求已过期");
    if (
      decision !== "deny" &&
      (!entry.canApprove?.() || (entry.review && !allowMaskedCommand) ||
        (decision === "approve_session" && (!entry.allowSession || s.ended)))
    )
      throw new ApprovalScopeChanged("操作范围已改变，仅可拒绝");
    s.requests.delete(request);
    const result: CommandExecutionRequestApprovalResponse = {
      decision: decision === "approve_session" ? "acceptForSession" : decision === "approve" ? "accept" : "decline",
    };
    await s.rpc.send({ id: entry.id, result });
  }
  async answer(id: string, request: string, answers: Record<string, string>) {
    const s = this.sessions.get(id),
      entry = s?.requests.get(request);
    if (!s || !entry?.questions || s.rpc.closed) throw Error("输入请求已失效");
    const result: ToolRequestUserInputResponse = {
      answers: Object.fromEntries(
        entry.questions.map((k) => [k, { answers: [answers[k]] }]),
      ),
    };
    s.requests.delete(request);
    await s.rpc.send({ id: entry.id, result });
  }
  async steer(
    id: string,
    thread: string,
    turn: string,
    key: string,
    text: string,
  ): Promise<"accepted" | "rejected"> {
    const s = this.sessions.get(id);
    if (
      !s ||
      s.ended ||
      s.testing ||
      s.delivered ||
      s.rpc.closed ||
      s.thread !== thread ||
      s.turn !== turn ||
      s.requests.size ||
      s.budgetState === "stopping" ||
      s.budgetState === "finishing" ||
      s.c.withdrawalRequested?.()
    )
      return "rejected";
    try {
      const receipt = await s.rpc.call(
        "turn/steer",
        {
          threadId: thread,
          expectedTurnId: turn,
          clientUserMessageId: key,
          input: [{ type: "text", text, text_elements: [] }],
        },
        10000,
      );
      if (receipt?.turnId !== turn) throw Error("Missing turn acknowledgement");
      return "accepted";
    } catch (error) {
      if (error instanceof RpcRejection) return "rejected";
      throw error;
    }
  }
  async interrupt(id: string) {
    const s = this.sessions.get(id);
    if (!s?.thread || !s.turn) throw Error("当前无法中断");
    s.reader?.stop();
    if(s.testing) {
      s.ended=true;
      await s.checks?.cancel()?.catch(()=>{});
      s.c.emit({key:"end:"+s.turn,type:"run.interrupted",title:"项目验收已取消"});
      s.rpc.close();
      return;
    }
    await s.checks?.cancel()?.catch(() => {});
    await s.rpc.call("turn/interrupt", { threadId: s.thread, turnId: s.turn });
  }
  async reconcile(c: Context): Promise<RunStatus> {
    if (!c.thread || (!c.turn && !c.withdrawalRequested?.())) return "unknown";
    const rpc = new Rpc(
      () => {},
      () => {},
    );
    try {
      await rpc.init();
      const result: ThreadReadResponse = await rpc.call("thread/read", {
        threadId: c.thread,
        includeTurns: true,
      });
      // A thread can contain turns belonging to other runs. Reading its
      // transcript cannot establish which one received a missing response.
      if (result.thread.id !== c.thread || !c.turn) return "unknown";
      const turn = result.thread.turns.find((t) => t.id === c.turn);
      if (turn?.status === "inProgress" && c.withdrawalRequested?.()) {
        await rpc.call("turn/interrupt", {threadId:c.thread,turnId:turn.id});
        return "unknown";
      }
      if (turn && turn.status !== "inProgress") {
        const recovered: Session = {
          rpc,
          c,
          thread: c.thread,
          turn: c.turn,
          ended: false,
          items: new Map(),
          requests: new Map(),
        };
        for (const item of turn.items)
          this.packet(recovered, {
            method: "item/completed",
            params: { threadId: c.thread, turnId: c.turn, item },
          });
      }
      if (turn?.status === "completed") return "succeeded";
      if (turn?.status === "failed" || turn?.status === "interrupted")
        return turn.status;
      return "unknown";
    } catch (error) {
      // A thread accepted before any turn can be absent from the provider's
      // saved history. It is not evidence of a terminal outcome for an older run.
      if (!c.turn && error instanceof RpcRejection) return "unknown";
      throw error;
    } finally {
      rpc.close();
    }
  }
  close() {
    for (const s of this.sessions.values()) {
      s.ended = true;
      s.rpc.close();
    }
    this.sessions.clear();
  }
}
