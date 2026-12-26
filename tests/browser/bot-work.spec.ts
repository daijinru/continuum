import { expect } from "@playwright/test";
import type { Context } from "../../packages/agent-core/src/index.ts";
import {writeFileSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {saveBot} from "../../apps/api/src/bots.ts";
import {checkUpdates} from "../../apps/api/src/bot-updates.ts";
import { test } from "./chat-fixture.ts";

test("Main Bot can opt into a file team before sending, including after reload", async ({
  chats,
  page,
}, info) => {
  const { server, url } = chats;
  const ids = ["统计员", "复核员"].map((name) =>
    saveBot(server.db, {
      name,
      provider: "codex",
      role: name,
      automatic: true,
    }),
  );
  saveBot(server.db, {
    name: "绑定成员",
    role: "其他项目",
    provider: "codex",
    automatic: true,
    folders: [{ path: server.db.home, writable: false }],
  });
  let plan = "";
  server.conversation.route = async (input) => {
    plan = JSON.stringify(input);
    return [
      {
        type: "work",
        target: "",
        text: input.text,
        at: "",
        cadence: "once",
        notify: "always",
        team: ids.map((botId, i) => ({
          botId,
          task: i ? "复核金额" : "统计金额",
          parallel: false,
          readOnly: i === 1,
        })),
      },
    ];
  };
  const inputs: string[] = [];
  let total = "";
  server.s.adapters.codex.start = async (c) => {
    inputs.push(c.instruction);
    const file = join(c.workspace, "统计.txt");
    if (inputs.length === 1 && c.folders?.[0].writable)
      writeFileSync(file, "73");
    if (inputs.length === 2 && c.folders?.[0].writable === false)
      total = readFileSync(file, "utf8");
    c.reference(crypto.randomUUID(), c.id);
    c.emit({ type: "run.started", key: "start", title: "开始" });
    c.emit({
      type: "agent.message",
      key: "reply",
      title:
        inputs.length === 1
          ? "分区处理完毕，见 `统计.txt`"
          : "核对合计 " + total,
    });
    c.emit({ type: "run.completed", key: "done", title: "完成" });
  };
  await page.goto(url + "/#chat");
  await page.getByLabel("选择任务文件").setInputFiles({
    name: "金额.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("A,42\nB,31"),
  });
  const toggle = page.getByRole("checkbox", {
    name: "让主 Bot 为这些文件组队",
  });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  const folder = page.getByRole("checkbox", { name: "为本次任务新建共用目录" });
  await expect(folder).not.toBeChecked();
  await expect(page.getByText(/候选成员为/)).toContainText("绑定成员");
  await folder.check();
  await page
    .getByRole("textbox", { name: "发到主对话" })
    .fill("核对两地区的总金额\n交付文件：统计.txt");
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(folder).toBeChecked();
  await expect(page.getByText(/候选成员为/)).not.toContainText("绑定成员");
  await expect(page.getByText(/候选成员为/)).toContainText("统计员");
  await page.screenshot({ path: info.outputPath("shared-folder.png") });
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect
    .poll(() => server.db.all("SELECT * FROM bot_tasks").length)
    .toBe(2);
  expect(plan).not.toContain("绑定成员");
  expect(plan).not.toContain("金额.csv");
  expect(plan).not.toContain("A,42");
  for (let i = 0; i < 3; i++) await server.worker.tick();
  expect(inputs).toHaveLength(2);
  for (const input of inputs) expect(input).toContain("A,42");
  await page.reload();
  expect(total).toBe("73");
  await expect(page.getByText(/核对合计 73/).first()).toBeVisible();
  await expect(page.getByText(/已找到本次交付文件/)).toBeVisible();
  await expect(toggle).toHaveCount(0);
});

test("proactive update starts a private conversation without sending on behalf of the user", async ({
  chats,
  page,
}, info) => {
  const { server, url } = chats;
  const root = server.db.home;
  const bot = saveBot(server.db, {
    name: "项目助手",
    role: "跟进项目",
    provider: "codex",
    folders: [{ path: root, writable: false }],
  });
  const file = join(root, "progress.txt");
  writeFileSync(file, "first");
  await page.goto(url + "/#bots/" + bot);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("会话详情").click();
    await button("Bot 设置").click();
    await page.locator(".project-updates summary").click();
  };
  await open();
  await page.getByLabel("关注的项目").selectOption({ index: 1 });
  await page.getByLabel("项目内的文件相对路径").fill("progress.txt");
  await page.getByLabel("开始小时").fill("0");
  await page.getByLabel("结束小时").fill("0");
  await button("开启主动提醒").click();
  await expect(button("停止主动提醒")).toBeVisible();
  await button("关闭").click();
  writeFileSync(file, "updated without exposing content");
  await checkUpdates(server.s);
  await expect(page.getByText(/需要我帮你核对影响范围/)).toBeVisible();
  await expect(page.locator(".bot-user")).toHaveCount(0);
  await button("起草跟进要求").click();
  await expect(
    page.getByRole("textbox", { name: "发消息给 项目助手" }),
  ).toHaveValue("请帮我核对这次变化的影响范围。");
  await page.screenshot({ path: info.outputPath("proactive-update.png") });
  expect(server.db.all("SELECT * FROM agent_runs")).toHaveLength(0);
  await open();
  await button("停止主动提醒").click();
  await expect(button("开启主动提醒")).toBeVisible();
});

test("project knowledge shows its source and can be corrected and forgotten", async ({
  chats,
  page,
}, info) => {
  const { server, url, editor } = chats;
  server.s.adapters.codex.start = async (c) => {
    c.reference("test", c.id);
    c.emit({ key: "start", type: "run.started", title: "test" });
    c.emit({ key: "reply", type: "agent.message", title: "已核对本周统计。" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  server.worker.derive = async () => [
    {
      kind: "project",
      topic: "周报口径",
      summary: "按自然周统计周报",
      evidence: "周报按自然周统计",
      previous: "",
    },
  ];
  await page.goto(url + "/#bots/" + editor);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("会话详情").click();
    await button("Bot 设置").click();
    await page.locator(".bot-study summary").click();
  };
  await open();
  await button("开启项目归纳").click();
  await expect(button("暂停归纳和使用")).toBeVisible();
  await button("关闭").click();
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  await draft.fill("这份周报按自然周统计，核对一下数字");
  await draft.press("Enter");
  await expect(page.getByText(/已排队 · 将按顺序/)).toBeVisible();
  await server.worker.tick();
  await server.worker.tick();
  await server.worker.studying;
  await open();
  const note = page.getByLabel("周报口径");
  await expect(note).toHaveValue("按自然周统计周报");
  await expect(page.getByRole("link", { name: "来源 1" })).toHaveAttribute(
    "href",
    /message\/1\/.+\/question$/,
  );
  await button("保存纠正").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("project-study.png") });
  await note.fill("按工作周统计周报");
  await button("保存纠正").click();
  await expect(page.locator(".bot-study")).toContainText("已手动纠正");
  await button("忘记这条").click();
  await expect(note).toHaveCount(0);
});

test("private learning shows a source and allows correction, pausing and forgetting", async ({
  chats,
  page,
}, info) => {
  const { server, url, editor } = chats;
  server.s.adapters.codex.start = async (c) => {
    c.reference("thread", c.id);
    c.emit({ key: "running", type: "run.started", title: "work" });
    c.emit({ key: "answer", type: "agent.message", title: "好的。" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  await page.goto(url + "/#bots/" + editor);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("会话详情").click();
    await button("Bot 设置").click();
    await page.locator("summary").filter({ hasText: "自动记忆私聊偏好" }).click();
  };
  await open();
  await button("开启自动记忆").click();
  await expect(button("暂停学习和使用")).toBeVisible();
  await button("关闭").click();
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  await draft.fill("以后用中文回答");
  await draft.press("Enter");
  await expect(page.getByText(/已排队 · 将按顺序/)).toBeVisible();
  await server.worker.tick();
  await expect(page.getByText("此 Bot 已记住 · 用中文回复")).toBeVisible();
  await open();
  const setting = page.getByLabel("纠正偏好");
  await expect(setting).toHaveValue("zh");
  await expect(page.locator(".bot-learning a")).toHaveAttribute(
    "href",
    new RegExp(editor + "/message/1/.+/question$"),
  );
  await page.screenshot({ path: info.outputPath("private-learning.png") });
  await setting.selectOption("en");
  await button("保存偏好").click();
  await expect(page.getByText(/已手动纠正/)).toBeVisible();
  await button("暂停学习和使用").click();
  await expect(button("开启自动记忆")).toBeVisible();
  await button("忘记这条").click();
  await expect(setting).toHaveCount(0);
});

test("Claude live input separates receipt from the answer and keeps a subsequent reply", async ({
  chats,
  page,
}, info) => {
  const { server, url } = chats;
  const bot = saveBot(server.db, {
    name: "校对",
    role: "核对文稿",
    provider: "claude",
  });
  let active: Context | undefined,
    extra = "";
  server.s.adapters.claude.start = async (c) => {
    active = c;
    c.reference("thread", c.id);
    c.emit({ key: "start", type: "run.started", title: "work" });
  };
  server.s.adapters.claude.steer = async (_run, _thread, _turn, key) => {
    extra = key;
    active!.liveInput!(key, "queued");
    return "pending" as const;
  };
  await page.goto(url + "/#bots/" + bot);
  const draft = page.getByRole("textbox", { name: "发消息给 校对" });
  await draft.fill("核对稿件");
  await draft.press("Enter");
  await expect(page.getByText(/已排队 · 将按顺序/)).toBeVisible();
  await server.worker.tick();
  await draft.fill("标题也改为简体");
  await page
    .getByRole("button", { name: "补充给运行中的 Claude Code" })
    .click();
  await expect(page.getByText(/已进入 Claude Code 队列/)).toBeVisible();
  active!.liveInput!(extra, "received");
  await expect(page.getByText(/Claude Code 已接收 · 等待答复/)).toBeVisible();
  active!.liveInput!(extra, "continued", "标题已统一为简体。");
  active!.emit({ key: "reply", type: "agent.message", title: "稿件已核对。" });
  active!.emit({ key: "done", type: "run.completed", title: "done" });
  await expect(page.getByText("稿件已核对。")).toBeVisible();
  await expect(page.getByText("标题已统一为简体。")).toBeVisible();
  await expect(page.getByText(/已在同一会话的后续轮次答复/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("claude-live.png") });
  expect(server.db.all("SELECT * FROM agent_runs")).toHaveLength(1);
});

test("live supplement and normal queued send are separate choices", async ({
  chats,
  page,
}, info) => {
  const { server, url, editor } = chats;
  const calls: string[] = [];
  server.s.adapters.codex.start = async (c) => {
    c.reference("thread", c.id);
    c.emit({ key: "running", type: "run.started", title: "work" });
  };
  server.s.adapters.codex.steer = async (_id, _thread, _turn, _key, text) => {
    calls.push(text);
    return calls.length === 1 ? "accepted" : "rejected";
  };
  await page.goto(url + "/#bots/" + editor);
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  await draft.fill("准备周报");
  await draft.press("Enter");
  await expect(page.getByText(/已排队 · 将按顺序/)).toBeVisible();
  await server.worker.tick();
  const add = page.getByRole("button", { name: "补充到本轮" });
  await expect(add).toBeVisible();
  await draft.fill("只写已经合并的改动");
  await add.click();
  await expect(page.getByText(/执行器已确认本轮收到/)).toBeVisible();
  await draft.fill("另外生成英文版");
  await draft.press("Enter");
  await expect(page.getByText(/已排队 · 将按顺序/)).toHaveCount(1);
  await draft.fill("按日期排序");
  await page.screenshot({ path: info.outputPath("live-supplement.png") });
  await add.click();
  await page.getByRole("button", { name: "排入下一轮" }).click();
  await expect(page.getByText(/已排队 · 将按顺序/)).toHaveCount(2);
  expect(calls).toEqual(["只写已经合并的改动", "按日期排序"]);
});

test("a private reviewer asks in place, resumes and leaves only the owner delivery", async ({
  chats,
  page,
}, info) => {
  const { server, url, editor } = chats;
  const calls: string[] = [];
  server.s.adapters.codex.start = async (c) => {
    calls.push(c.instruction);
    c.reference(c.thread || c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({
      key: "reply",
      type: "agent.message",
      title: ["初步检查", "审查已完成", "最终报告已核对"][calls.length - 1],
      data: calls.length === 1 ? { followup: "统计截止到哪一天？" } : {},
    });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  await page.goto(url + "/#bots/" + editor);
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  await draft.fill("保留我的私聊草稿");
  await page.getByRole("button", { name: "协作审查" }).click();
  await page.getByRole("checkbox", { name: /审查/ }).check();
  const shared = page.getByLabel("要共享的材料与审查要求");
  await expect(shared).toHaveValue("");
  await shared.fill("周报草稿共 3 项，请检查数字。");
  await page.getByRole("button", { name: "分享并开始审查" }).click();
  const progress = page.getByRole("region", { name: "审查进度" });
  await expect(progress).toContainText("编辑 · 负责人");
  await server.worker.tick();
  await server.worker.tick();
  await expect(page.getByText("等待你补充")).toBeVisible();
  const answer = page.getByLabel("统计截止到哪一天？");
  await answer.fill("到周五");
  await page.screenshot({ path: info.outputPath("private-review.png") });
  await page.getByRole("button", { name: "补充并继续" }).click();
  await expect(answer).toHaveCount(0);
  await server.worker.tick();
  await server.worker.tick();
  await server.worker.tick();
  await expect(page.getByText("最终报告已核对")).toHaveCount(1);
  await expect(draft).toHaveValue("保留我的私聊草稿");
  expect(calls).toHaveLength(3);
  expect(calls[1]).toContain("到周五");
  expect(calls[2]).toContain("审查已完成");
  expect(calls.join("")).not.toContain("保留我的私聊草稿");
  await page.reload();
  await expect(page.getByText("最终报告已核对")).toHaveCount(1);
});

test("a routine can be scheduled, edited, tested and paused in its own private topic", async ({
  chats,
  page,
}) => {
  const { url, editor } = chats;
  await page.goto(url + "/#bots/" + editor);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("会话详情").click();
  await button("Bot 设置").click();
  await page.getByText("例行任务与订阅", { exact: true }).click();
  await button("新建例行任务").click();
  await page.getByLabel("例行任务要求").fill("整理本周已合并的改动");
  await page.getByLabel("重复周期").selectOption("5");
  await page.getByLabel("时区").fill("Asia/Shanghai");
  await page.getByLabel("仅有相关变化时通知").check();
  await button("保存计划").click();
  const card = page.locator(".routines article").first();
  await expect(card).toContainText("每周五 · 09:00 · Asia/Shanghai");
  await button("修改计划").click();
  await page.getByLabel("执行时刻").fill("12:30");
  await button("保存计划").click();
  await expect(card).toContainText("12:30");
  await button("试跑").click();
  await expect(button("试跑")).toBeDisabled();
  await button("暂停计划").click();
  await card.locator("summary").click();
  await expect(card).toContainText("已取消");
  await button("恢复计划").click();
  await expect(button("试跑")).toBeEnabled();
});

test("contextual participation explains silence, clarification and read-only help", async ({
  chats,
  page,
}, info) => {
  const { server, url, editor, group } = chats;
  let calls = 0;
  server.conversation.assessGroup = async ({ text }) => {
    calls++;
    return text.includes("分工")
      ? { decision: "ask", botId: "", evidence: "分工" }
      : { decision: "help", botId: editor, evidence: "缺少摘要" };
  };
  await page.goto(url + "/#bots/" + editor);
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  const opt = page.getByRole("checkbox", {
    name: "根据职责和群聊上下文主动参与",
  });
  await expect(opt).not.toBeChecked();
  await opt.check();
  await page.getByRole("dialog").getByRole("button", { name: /保存/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(url + "/#groups/" + group);
  const draft = page.getByRole("textbox", { name: "发消息到群聊" });
  const send = async (text: string, label: string) => {
    await draft.fill(text);
    await draft.press("Enter");
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  };
  await send("收到", "暂不需要帮忙 · 未启动");
  await send("这份稿子的分工呢", "需要明确分工 · 未启动");
  await send("这份周报还缺少摘要", "职责与话题匹配 · 只读参与");
  await page.reload();
  await expect(page.getByText("职责与话题匹配 · 只读参与")).toHaveCount(1);
  expect(calls).toBe(2);
  const matched = page.getByText("职责与话题匹配 · 只读参与");
  await expect(matched).toBeVisible();
  await expect(matched).toBeInViewport();
  await expect(page.getByText("暂不需要帮忙 · 未启动")).toBeVisible();
  await page.screenshot({ path: info.outputPath("context-volunteer.png") });
});

test("group participation explains a quiet turn and a matched turn", async ({
  chats,
  page,
}) => {
  const { url, editor, group } = chats;
  await page.goto(url + "/#bots/" + editor);
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  await page.getByLabel("按关键词主动参与群聊").fill("周报, 会议记录");
  await page.getByRole("checkbox", { name: /允许在同一群话题/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: /保存/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(url + "/#groups/" + group);
  const draft = page.getByRole("textbox", { name: "发消息到群聊" });
  await draft.fill("你好");
  await draft.press("Enter");
  await expect(page.getByText("没有成员匹配 · 未启动")).toBeVisible();
  await draft.fill("整理周报");
  await draft.press("Enter");
  await expect(page.getByText("匹配群聊关键词")).toBeVisible();
  await page.reload();
  await expect(page.getByText("匹配群聊关键词")).toHaveCount(1);
});

test("a task record can be inspected and corrected in conversation details", async ({
  chats,
  page,
}) => {
  const { url, editor } = chats;
  await page.goto(url + "/#bots/" + editor);
  const open = async () => {
    await page.getByRole("button", { name: "会话详情" }).click();
    await page.getByRole("button", { name: "Bot 设置", exact: true }).click();
    await page.locator(".task-record summary").click();
  };
  await open();
  const requirements = page.getByLabel("已确认要求");
  await requirements.fill("只写合并的改动");
  await page.getByRole("button", { name: "保存任务记录" }).click();
  await expect(page.locator(".task-record summary")).toContainText("使用中");
  await page.reload();
  if (!(await page.locator(".task-record").count())) await open();
  await expect(requirements).toHaveValue("只写合并的改动");
  await requirements.fill("");
  await page.getByRole("button", { name: "保存任务记录" }).click();
  await expect(page.locator(".task-record summary")).not.toContainText(
    "使用中",
  );
});

test("a private follow-up can be withdrawn without losing the next draft", async ({
  chats,
  page,
}) => {
  const { url, editor } = chats;
  await page.goto(url + "/#bots/" + editor);
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  for (const text of ["整理周报", "只列合并的改动"]) {
    await draft.fill(text);
    await draft.press("Enter");
    await expect(draft).toHaveValue("");
    await expect(page.locator(".bot-request").last()).toHaveText(text);
  }
  await draft.fill("尚未发送");
  await expect(page.getByText(/将按顺序另起一轮/)).toHaveCount(2);
  await page.getByRole("button", { name: "撤回消息" }).last().click();
  await expect(page.getByText(/已撤回 · 未发送给 Bot/)).toBeVisible();
  await expect(draft).toHaveValue("尚未发送");
  await page.reload();
  await expect(page.getByRole("button", { name: "撤回消息" })).toHaveCount(1);
});
