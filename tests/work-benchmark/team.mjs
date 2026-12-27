import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../../apps/api/src/server.ts";
import { botTasks } from "../../apps/api/src/bot-tasks.ts";
import { modelName } from "./solo.mjs";
import {
  requiredCheckProgress,
  documentReview,
  documentVerdictLine,
  reviewDecision,
} from "../../apps/api/src/team-verification.ts";

// Also usable on a retained run. This reads the persisted receipt and never
// asks a model to judge its own answer again.
export function evidence(db, root, rows, check) {
  const gate = db.one(
    "SELECT * FROM team_verifications LEFT JOIN team_corrections USING(root) WHERE root=?",
    root,
  );
  const reader = rows.findLast(
    (r) => r.readOnly && !r.reportOnly && r.stage > 0,
  );
  const verdict = reviewDecision(
    documentVerdictLine(reader?.reply ?? ""),
  ).decision;
  const review =
    gate?.state ??
    (documentReview(rows)
      ? "flagged"
      : verdict === "通过"
        ? "passed"
        : "unconfirmed");
  const delivery = db.one(
    "SELECT receipt FROM delivery_checks WHERE origin=?",
    "plan:" + root,
  );
  return {
    review,
    ...(check
      ? { check: (gate && requiredCheckProgress(db, gate, rows)) || "missing" }
      : {
          fileChecks: JSON.parse(delivery?.receipt ?? "[]").map((c) => c.state),
        }),
  };
}

export async function team({ home, path, prompt, timeout, writer, check }) {
  const { app, db, worker, token } = await createServer({
    home,
    seed: false,
    worker: false,
  });
  const start = Date.now();
  const reviewer = writer === "codex" ? "claude" : "codex";
  async function post(url, payload) {
    const res = await app.inject({
      url: "/api/v1" + url,
      method: "POST",
      payload,
      headers: { "x-continuum-token": token },
    });
    if (res.statusCode !== 200) throw new Error(url + " " + res.statusCode);
    return res.json().data;
  }
  function result(status, reason, rows = []) {
    const calls = db.all("SELECT model,total FROM model_calls");
    return {
      status,
      reason,
      writer,
      members: rows.map((r) => [
        r.provider,
        r.status,
        r.readOnly ? "read" : "write",
      ]),
      models: [...new Set(calls.map((r) => r.model).filter(modelName))],
      tokens:
        calls.length && calls.every((c) => c.total != null)
          ? calls.reduce((n, c) => n + c.total, 0)
          : null,
      calls: calls.length,
    };
  }
  try {
    const ids = [];
    for (const [name, provider, role, readOnly] of [
      [
        "执行员",
        writer,
        check
          ? "负责实际开发，修复代码并核对规则。"
          : "负责处理业务资料，计算并写入指定成果文件。",
        false,
      ],
      [
        "复核员",
        reviewer,
        "独立只读复核，打开实际文件核对原始输入和交付，指出具体错误。",
        true,
      ],
    ]) {
      ids.push(
        await post("/bots", {
          name,
          provider,
          role,
          automatic: true,
          folders: [{ path, writable: !readOnly }],
          access: { readOnly },
        }),
      );
    }
    const workspaceId = db.workspace(path).id;
    if (check)
      await post("/workspaces/" + workspaceId + "/check", {
        argv: check,
        once: true,
      });
    await post("/conversation/messages", {
      key: randomUUID(),
      workspaceId,
      documentTeam: ids,
      documents: [{ name: "brief.txt", text: prompt }],
      text:
        "请安排两人先后协作。先由执行员" +
        (check
          ? "开发修复源码，使用系统预设验收测试。"
          : "按要求实际写文件。") +
        "随后由复核员只读打开原始资料和交付文件，独立核实并在回复末行明确写出验收结论。\n" +
        prompt,
    });
    const root = db.one("SELECT root FROM bot_team_briefs")?.root;
    if (!root) return result("blocked", "no-team");
    for (;;) {
      await worker.tick();
      const rows = botTasks(db, root);
      const receipt = db.one(
        "SELECT kind FROM main_messages WHERE origin=?",
        "plan:" + root,
      );
      if (rows.some((r) => r.question || r.status === "waiting_approval"))
        return result("blocked", "needs-input", rows);
      if (receipt) {
        if (rows.some((r) => r.status !== "succeeded"))
          return result("error", "member-failed", rows);
        if (
          rows[0]?.provider !== writer ||
          rows[0].readOnly ||
          !rows.some(
            (r) =>
              r.provider === reviewer &&
              r.readOnly &&
              !r.reportOnly &&
              r.stage > rows[0].stage &&
              r.reply,
          )
        )
          return result("blocked", "missing-handoff", rows);
        return {
          ...result("completed", undefined, rows),
          receipt: receipt.kind,
          ...evidence(db, root, rows, check),
        };
      }
      if (Date.now() - start >= timeout)
        return result("timeout", "team-deadline", rows);
      await wait(400);
    }
  } catch (error) {
    if (/^\/[\w/-]+ \d{3}$/.test(error.message))
      return result("error", error.message);
    throw error;
  } finally {
    await app.close();
  }
}
