import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";
import { saveBot } from "../../apps/api/src/bots.ts";

async function start() {
  const home = mkdtempSync(join(tmpdir(), "ct-browser-creator-"));
  const server = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
  return {
    ...server,
    url,
    async close() {
      await server.app.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

const draft = {
  name: "票据员",
  avatar: "🔍",
  role: "核对差旅票据",
  skill: { name: "票号去重", instructions: "按票号分组，标明重复项。" },
  firstTask: "核对票号 A1、A1、B2。",
  output: "files",
};

test("clarify, revise and confirm an editable Bot before sending its first private assignment", async ({
  page,
}) => {
  const { creator, db, s, worker, url, close } = await start();
  try {
    const prompts: string[] = [];
    creator.generate = async (prompt, meter, validate) => {
      prompts.push(prompt);
      expect(meter.provider).toBe("codex");
      if (prompts.length === 1)
        return validate({
          reply: "需要核对什么？",
          choices: ["差旅票据", "车辆记录"],
          draft: null,
        });
      const revised = prompts.length === 3;
      return validate({
        reply: revised ? "增加金额核对。" : "建议按票号去重。",
        choices: [],
        draft: revised
          ? {
              ...draft,
              name: "差旅员",
              skill: {
                ...draft.skill,
                instructions: "核对金额，列出重复票号。",
              },
            }
          : draft,
      });
    };
    const runs: string[] = [];
    s.adapters.claude.start = async (c) => {
      runs.push(c.instruction);
      c.reference(c.id, c.id);
      c.emit({ key: "start", type: "run.started", title: "start" });
      c.emit({ key: "reply", type: "agent.message", title: "重复的是 A1" });
      c.emit({ key: "done", type: "run.completed", title: "done" });
    };
    await page.goto(url + "/#chat");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const link = page.getByRole("link", { name: "Bot 创建助手" });
    await link.click();
    const input = page.getByRole("textbox", { name: "告诉创建助手你的需求" });
    await page.getByRole("button", { name: /核对报销/ }).click();
    await expect(input).toHaveValue(/报销表/);
    expect(prompts).toHaveLength(0);
    await input.fill("做一个核对助手");
    await button("生成草稿").click();
    await button("差旅票据").click();
    await expect(input).toHaveValue("差旅票据");
    await input.press("Enter");
    const name = page.getByLabel("Bot 名称");
    await expect(name).toHaveValue(draft.name);
    await expect(
      page.getByText("草稿已就绪。确认后才会创建 Bot。"),
    ).toBeVisible();
    expect(prompts[1]).toContain("做一个核对助手");
    await expect(page.getByText(/如需生成文件/)).toBeVisible();
    const write = page.getByRole("checkbox", {
      name: "允许在任务目录中写入文件",
    });
    const auto = page.getByRole("checkbox", { name: /允许主会话按职责/ });
    await expect(write).not.toBeChecked();
    await expect(auto).not.toBeChecked();
    await name.fill("差旅员");
    await auto.check();
    const executor = page.getByRole("combobox", { name: "执行方式" });
    await executor.selectOption("claude");
    await page.getByRole("link", { name: "主对话", exact: true }).click();
    await link.click();
    await expect(name).toHaveValue("差旅员");
    const create = button("创建并打开私聊");
    await page.getByLabel("补充修改要求").fill("还要核对金额");
    await expect(create).toBeDisabled();
    await button("更新草稿").click();
    await expect(
      page.getByRole("textbox", { name: "技能步骤与验收标准", exact: true }),
    ).toHaveValue(/核对金额/);
    expect(prompts[2]).toContain("差旅员");
    await expect(executor).toHaveValue("claude");
    await expect(auto).toBeChecked();
    await auto.uncheck();
    expect(db.all("SELECT * FROM bots")).toHaveLength(1);
    // A different window takes this name between drafting and confirmation.
    saveBot(db, { name: "差旅员", role: "other", provider: "codex" });
    await create.click();
    await expect(page.getByRole("alert")).toHaveText("这个 Bot 名称已被使用。");
    await name.fill("票据复核");
    const task = draft.firstTask + "只回复重复项。";
    await page
      .getByRole("textbox", { name: "试用任务", exact: true })
      .fill(task);
    await create.click();
    const message = page.getByPlaceholder("发消息给 票据复核");
    await expect(message).toHaveValue(task);
    await expect(
      page.getByRole("button", { name: /试用专属示例/ }),
    ).toHaveCount(0);
    await page.reload();
    await expect(message).toHaveValue(task);
    expect(db.all("SELECT * FROM user_messages")).toHaveLength(0);
    expect(db.all("SELECT * FROM agent_runs")).toHaveLength(0);
    const { data } = await (
      await page.request.get(
        url + "/api/v1/bots/" + page.url().split("/").at(-1),
      )
    ).json();
    expect(data).toMatchObject({
      provider: "claude",
      role: draft.role,
      automatic: false,
      folders: [],
      connectors: [],
      access: { readOnly: true, desktop: false },
      skills: [
        {
          enabled: true,
          name: draft.skill.name,
          instructions: "核对金额，列出重复票号。",
        },
      ],
    });
    await button("发送").click();
    await expect(message).toHaveValue("");
    await worker.tick();
    await expect(page.getByText("重复的是 A1", { exact: true })).toBeVisible();
    expect(runs).toHaveLength(1);
    for (const value of [draft.role, "核对金额，列出重复票号。", task])
      expect(runs[0]).toContain(value);
    await link.click();
    await page.reload();
    await expect(input).toHaveValue("");
    await expect(create).toHaveCount(0);
  } finally {
    await close();
  }
});

test("re-answer a saved question without disclosing or losing the edited draft", async ({
  page,
}) => {
  const { creator, url, close } = await start();
  try {
    const prompts: string[] = [];
    creator.generate = async (prompt, _meter, validate) => {
      prompts.push(prompt);
      if (prompts.length === 1)
        return validate({
          reply: "核对哪类内容？",
          choices: ["车票", "物流"],
          draft: null,
        });
      if (prompts.length === 3) return validate({});
      return validate({
        reply: "draft",
        choices: [],
        draft:
          prompts.length === 2
            ? draft
            : { ...draft, name: "运单员", role: "按运单核对物流" },
      });
    };
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const input = page.getByLabel("告诉创建助手你的需求");
    const name = page.getByRole("textbox", { name: "Bot 名称", exact: true });
    const changes = page.getByLabel("补充修改要求");
    const executor = page.getByRole("combobox", { name: "执行方式" });
    const write = page.getByRole("checkbox", {
      name: "允许在任务目录中写入文件",
    });
    const brief = page.locator(".creator-brief");
    const answer = page.getByLabel("新回答", { exact: true });
    const submit = button("按新回答起草");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url + "/#bot-creator");
    await input.fill("我需要核对助手");
    await button("生成草稿").click();
    await button("车票").click();
    await button("生成草稿").click();
    await name.fill("本地修改");
    await changes.fill("保留我的待改要求");
    await executor.selectOption("claude");
    await write.check();
    await page.reload();
    await page.getByText("原始需求与回答").click();
    await expect(brief.locator("dd")).toHaveText([
      "我需要核对助手",
      "核对哪类内容？",
      "车票",
    ]);
    await button("重新回答").click();
    await expect(answer).toHaveValue("车票");
    await expect(submit).toBeDisabled();
    await button("物流").click();
    await expect(answer).toHaveValue("物流");
    await button("返回当前草稿").click();
    await expect(name).toHaveValue("本地修改");
    await expect(changes).toHaveValue("保留我的待改要求");
    await page.getByText("原始需求与回答").click();
    await button("重新回答").click();
    await answer.fill("物流，按运单号");
    await page.reload();
    await expect(answer).toHaveValue("物流，按运单号");
    expect(prompts).toHaveLength(2);
    await submit.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(answer).toHaveValue("物流，按运单号");
    await submit.click();
    await expect(name).toHaveValue("运单员");
    expect(JSON.parse(prompts.at(-1)!.split("\n").at(-1)!)).toEqual({
      message: "物流，按运单号",
      context: { request: "我需要核对助手", question: "核对哪类内容？" },
    });
    await expect(executor).toHaveValue("claude");
    await expect(write).toBeChecked();
    await expect(changes).toHaveValue("保留我的待改要求");
    await page.reload();
    await page.getByText("原始需求与回答").click();
    await expect(brief.locator("dd").last()).toHaveText("物流，按运单号");
    await page.getByText(/对比版本/).click();
    await button("恢复整版").click();
    await expect(name).toHaveValue("本地修改");
    await expect(brief.locator("dd").last()).toHaveText("车票");
    await expect(changes).toHaveValue("保留我的待改要求");
    // Even if the fields now match, the two versions have different answers.
    await name.fill("运单员");
    await page
      .getByRole("textbox", { name: "职责", exact: true })
      .fill("按运单核对物流");
    await expect(page.getByText("对比版本 · 0 项不同")).toBeVisible();
    await button("恢复整版").click();
    await expect(brief.locator("dd").last()).toHaveText("物流，按运单号");
    await button("重新开始").click();
    await page.reload();
    await expect(input).toHaveValue("");
    await expect(brief).toHaveCount(0);
    expect(prompts).toHaveLength(4);
  } finally {
    await close();
  }
});

test("manual creation remains available and a failed draft can be retried at phone width", async ({
  page,
}) => {
  const { creator, db, url, close } = await start();
  try {
    let calls = 0;
    creator.generate = async (_prompt, _meter, validate) =>
      validate(++calls === 1 ? {} : { reply: "请确认", choices: [], draft });
    await page.goto(url + "/#chat");
    await page.getByRole("button", { name: "新建 Bot" }).click();
    await page.getByRole("link", { name: "用一句话让创建助手起草" }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "手动创建" }).click();
    // Wait for the editor to replace its loading dialog before dismissing it.
    const editor = page.getByRole("dialog", { name: "新建 Bot" });
    await expect(editor.getByLabel("Bot 名称")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    expect(calls).toBe(0);
    const input = page.getByRole("textbox", { name: "告诉创建助手你的需求" });
    const generate = page.getByRole("button", { name: "生成草稿" });
    await input.fill("帮我核对票据");
    await expect(generate).toBeEnabled();
    await input.press("Enter");
    await expect(page.getByRole("alert")).toContainText("没能生成完整配置");
    await page.reload();
    await expect(input).toHaveValue("帮我核对票据");
    await expect(generate).toBeEnabled();
    await input.press("Enter");
    await expect(page.getByLabel("Bot 名称")).toHaveValue(draft.name);
    const consent = page.getByRole("checkbox", {
      name: "允许在任务目录中写入文件",
    });
    await expect(consent).toBeInViewport();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await expect(page.getByText(/如需生成文件/)).toHaveCount(0);
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(375);
    await page.getByRole("button", { name: "重新开始" }).click();
    await expect(input).toHaveValue("");
    expect(calls).toBe(2);
    expect(db.all("SELECT * FROM bots")).toHaveLength(1);
  } finally {
    await close();
  }
});

test("refresh keeps unfinished edits and permissions without replaying a request", async ({
  page,
}) => {
  const { creator, db, url, close } = await start();
  try {
    let calls = 0;
    creator.generate = async (_prompt, _meter, validate) =>
      validate(
        ++calls === 1
          ? { reply: "哪种票据？", choices: ["交通", "住宿"], draft: null }
          : { reply: "draft", choices: [], draft },
      );
    await page.goto(url + "/#bot-creator");
    const input = page.getByLabel("告诉创建助手你的需求");
    await input.fill("  票据核对  ");
    await page.reload();
    await expect(input).toHaveValue("  票据核对  ");
    expect(calls).toBe(0);
    await page.getByRole("button", { name: "生成草稿" }).click();
    await page.getByRole("button", { name: "交通", exact: true }).click();
    await page.reload();
    await expect(page.getByText("哪种票据？")).toBeVisible();
    await expect(input).toHaveValue("交通");
    expect(calls).toBe(1);
    await page.getByRole("button", { name: "生成草稿" }).click();
    const name = page.getByLabel("Bot 名称");
    await name.fill("");
    await page
      .getByRole("textbox", { name: "技能步骤与验收标准", exact: true })
      .fill("核对票号\n");
    await page
      .getByRole("textbox", { name: "试用任务", exact: true })
      .fill("试试 A2");
    const provider = page.getByRole("combobox", { name: "执行方式" });
    const auto = page.getByRole("checkbox", { name: /按职责自动分派/ });
    const write = page.getByRole("checkbox", { name: /写入文件/ });
    await provider.selectOption("claude");
    await auto.check();
    await write.check();
    await page.getByLabel("补充修改要求").fill("按时间排序");
    await page.reload();
    await expect(name).toHaveValue("");
    await expect(
      page.getByRole("textbox", { name: "技能步骤与验收标准", exact: true }),
    ).toHaveValue("核对票号\n");
    await expect(
      page.getByRole("textbox", { name: "试用任务", exact: true }),
    ).toHaveValue("试试 A2");
    await expect(page.getByLabel("补充修改要求")).toHaveValue("按时间排序");
    await expect(provider).toHaveValue("claude");
    await expect(auto).toBeChecked();
    await expect(write).toBeChecked();
    await expect(
      page.getByRole("button", { name: "创建并打开私聊" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "重新开始" }).click();
    await page.reload();
    await expect(input).toHaveValue("");
    expect(calls).toBe(2);
    expect(db.all("SELECT * FROM bots")).toHaveLength(1);
    expect(db.all("SELECT * FROM agent_runs")).toHaveLength(0);
  } finally {
    await close();
  }
});

test("a corrupt or unwritable tab snapshot leaves the creator usable", async ({
  page,
}) => {
  const { url, close } = await start();
  try {
    await page.addInitScript(() => {
      const key = "continuum.bot-creator.v1";
      sessionStorage.setItem(key, JSON.stringify({ turn: {}, text: 42 }));
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException("Full", "QuotaExceededError");
        return save.call(this, k, v);
      };
    });
    await page.goto(url + "/#bot-creator");
    const input = page.getByLabel("告诉创建助手你的需求");
    await expect(input).toHaveValue("");
    await input.fill("本地暂存失败也能继续编辑");
    await expect(page.getByText(/无法暂存到当前标签页/)).toBeVisible();
    await expect(input).toHaveValue("本地暂存失败也能继续编辑");
    await expect(page.getByRole("button", { name: "生成草稿" })).toBeEnabled();
  } finally {
    await close();
  }
});

test("reuse only the selected skill as a local draft and keep the source separate", async ({
  page,
}) => {
  const { creator, db, url, close } = await start();
  try {
    let calls = 0;
    creator.generate = async () => {
      calls++;
      throw Error("unexpected model call");
    };
    const first = saveBot(db, {
      name: "归档",
      role: "整理现有清单",
      provider: "claude",
    });
    const selected = {
      name: "异常核对",
      instructions: "列出缺失项与对应依据。",
      enabled: true,
    };
    const second = saveBot(db, {
      name: "核对",
      role: draft.role,
      provider: "claude",
      avatar: draft.avatar,
      automatic: true,
      privateNote: "do not copy",
      memory: "private lessons",
      skills: [{ ...draft.skill, enabled: true }, selected],
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url + "/#bot-creator");
    await page.getByLabel("告诉创建助手你的需求").fill("改为核对物流");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("沿用已有 Bot").click();
    const source = page.getByLabel("选择已有 Bot");
    await expect(source).toHaveValue(first);
    await expect(page.getByText(/未复制技能/)).toBeVisible();
    await source.selectOption(second);
    const skill = page.getByLabel("沿用的技能");
    await skill.selectOption(selected.name);
    await expect(page.getByText(selected.instructions)).toBeVisible();
    expect(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await button("使用这份配置").click();
    await expect(page.getByLabel("补充修改要求")).toHaveValue("改为核对物流");
    await page.reload();
    await expect(page.getByLabel("Bot 名称")).toHaveValue("核对-2");
    await expect(
      page.getByRole("textbox", { name: "职责", exact: true }),
    ).toHaveValue(draft.role);
    await expect(page.getByLabel("技能名称")).toHaveValue(selected.name);
    await expect(
      page.getByRole("textbox", { name: "技能步骤与验收标准", exact: true }),
    ).toHaveValue(selected.instructions);
    expect(db.all("SELECT * FROM bots")).toHaveLength(3);
    await page.getByLabel("补充修改要求").fill("");
    await button("创建并打开私聊").click();
    await expect(page.getByPlaceholder("发消息给 核对-2")).toHaveValue(
      /虚构案例/,
    );
    const detail = async (id: string) =>
      (await (await page.request.get(url + "/api/v1/bots/" + id)).json()).data;
    expect(await detail(page.url().split("/").at(-1)!)).toMatchObject({
      role: draft.role,
      avatar: draft.avatar,
      provider: "codex",
      skills: [selected],
      automatic: false,
      access: { readOnly: true, desktop: false },
      memory: "",
      privateNote: "",
      folders: [],
      connectors: [],
    });
    expect(await detail(second)).toMatchObject({
      automatic: true,
      memory: "private lessons",
      privateNote: "do not copy",
      provider: "claude",
    });
    expect(calls).toBe(0);
    expect(db.all("SELECT * FROM agent_runs")).toHaveLength(0);
  } finally {
    await close();
  }
});

test("compare revisions after reload, restore a single skill field or swap complete versions locally", async ({
  page,
}) => {
  const { creator, url, db, close } = await start();
  try {
    let calls = 0;
    creator.generate = async (_prompt, _meter, validate) => {
      calls++;
      const next =
        calls === 1
          ? draft
          : {
              ...draft,
              role: "更新后职责",
              firstTask: "更新后试用任务",
              skill: { name: "更新后技能", instructions: "按日期排序。" },
            };
      return validate({ reply: "draft", choices: [], draft: next });
    };
    await page.goto(url + "/#bot-creator");
    const box = (name: string) =>
      page.getByRole("textbox", { name, exact: true });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await box("告诉创建助手你的需求").fill("核对发票");
    await button("生成草稿").click();
    await box("职责").fill("手动拟的职责");
    await box("技能步骤与验收标准").fill("按金额排序。");
    await box("补充修改要求").fill("按日期排序");
    await button("更新草稿").click();
    await expect(box("职责")).toHaveValue("更新后职责");
    await page.reload();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByText("对比版本 · 4 项不同").click();
    const compare = page.locator(".creator-versions");
    await expect(compare).toContainText("手动拟的职责");
    await expect(compare).toContainText("更新后职责");
    await button("恢复技能步骤与验收标准").click();
    await expect(box("技能名称")).toHaveValue("更新后技能");
    await expect(box("技能步骤与验收标准")).toHaveValue("按金额排序。");
    await expect(compare).toContainText("3 项不同");
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375);
    const provider = page.getByRole("combobox", { name: "执行方式" });
    await provider.selectOption("claude");
    const auto = page.getByRole("checkbox", { name: /自动分派/ });
    await auto.check();
    await box("试用任务").fill("手动改的试用题");
    await box("补充修改要求").fill("这段要求还没发");
    await button("恢复整版").click();
    await expect(box("职责")).toHaveValue("手动拟的职责");
    await expect(box("试用任务")).toHaveValue(draft.firstTask);
    await expect(box("补充修改要求")).toHaveValue("这段要求还没发");
    await expect(provider).toHaveValue("claude");
    await expect(auto).toBeChecked();
    await button("恢复整版").click();
    await expect(box("试用任务")).toHaveValue("手动改的试用题");
    expect(calls).toBe(2);
    expect(db.all("SELECT * FROM bots")).toHaveLength(1);
    await button("重新开始").click();
    await page.reload();
    await expect(compare).toHaveCount(0);
    await expect(box("告诉创建助手你的需求")).toHaveValue("");
  } finally {
    await close();
  }
});

test("only the last five pre-revision drafts survive, and a failed request leaves them in place", async ({
  page,
}) => {
  const { creator, url, close } = await start();
  try {
    const prompts: string[] = [];
    creator.generate = async (prompt, _meter, validate) => {
      prompts.push(prompt);
      return validate(
        prompts.length === 8
          ? {}
          : {
              reply: "draft",
              choices: [],
              draft: { ...draft, role: "职责第" + prompts.length + "稿" },
            },
      );
    };
    await page.goto(url + "/#bot-creator");
    const role = page.getByRole("textbox", { name: "职责", exact: true });
    for (let i = 1; i <= 8; i++) {
      const input = page.getByLabel(
        i === 1 ? "告诉创建助手你的需求" : "补充修改要求",
      );
      await input.fill("版本" + i);
      await page
        .getByRole("button", { name: i === 1 ? "生成草稿" : "更新草稿" })
        .click();
      if (i < 8) await expect(role).toHaveValue("职责第" + i + "稿");
    }
    await expect(page.getByRole("alert")).toContainText("没能生成完整配置");
    await page.reload();
    await page.getByText(/对比版本/).click();
    const versions = page.getByLabel("历史草稿");
    await expect(versions.locator("option")).toHaveCount(5);
    await versions.selectOption("4");
    await expect(page.locator(".creator-diff")).toContainText("职责第2稿");
    await expect(role).toHaveValue("职责第7稿");
    expect(prompts[7]).toContain("职责第7稿");
    expect(prompts[7]).not.toContain("职责第2稿");
    await page.getByRole("button", { name: "恢复整版" }).click();
    await expect(role).toHaveValue("职责第2稿");
    await expect(page.getByLabel("补充修改要求")).toHaveValue("版本8");
    expect(prompts).toHaveLength(8);
  } finally {
    await close();
  }
});

test("an optional role example refills empty conversations, never replaces pending input and can be removed", async ({
  page,
}) => {
  const { creator, db, url, close } = await start();
  try {
    creator.generate = async (_prompt, _meter, validate) =>
      validate({ reply: "draft", choices: [], draft });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await page.goto(url + "/#bot-creator");
    await page.getByLabel("告诉创建助手你的需求").fill("生成票据核对员");
    await button("生成草稿").click();
    const keep = page.getByRole("checkbox", {
      name: "将试用任务保留为私聊示例",
    });
    await expect(keep).not.toBeChecked();
    await keep.check();
    await page.reload();
    await expect(keep).toBeChecked();
    await button("创建并打开私聊").click();
    const input = page.getByPlaceholder("发消息给 " + draft.name);
    await expect(input).toHaveValue(draft.firstTask);
    const example = page.getByRole("button", { name: /试用专属示例/ });
    await expect(example).toBeDisabled();
    await input.fill("未发送的消息");
    await expect(example).toBeDisabled();
    await button("新建会话").click();
    await expect(input).toHaveValue("");
    await expect(example).toBeEnabled();
    await page.setViewportSize({ width: 375, height: 812 });
    await example.click();
    await expect(input).toHaveValue(draft.firstTask);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375);
    await page.setViewportSize({ width: 1280, height: 900 });
    await input.fill("这份草稿不能丢");
    const change = async (text: string) => {
      await button("编辑 Bot").click();
      await page.getByText("高级设置", { exact: true }).click();
      await page.getByRole("textbox", { name: "私聊示例" }).fill(text);
      await button("保存设置").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };
    await change("试用新票据");
    await expect(example).toContainText("试用新票据");
    await expect(input).toHaveValue("这份草稿不能丢");
    await change("");
    await expect(example).toHaveCount(0);
    await expect(input).toHaveValue("这份草稿不能丢");
    expect(db.all("SELECT * FROM agent_runs")).toHaveLength(0);
    expect(db.all("SELECT * FROM user_messages")).toHaveLength(0);
  } finally {
    await close();
  }
});

test("a change of Main Bot executor requires resubmission with the new executor visible", async ({
  page,
}) => {
  const { creator, app, token, url, close } = await start();
  try {
    const providers: string[] = [];
    creator.generate = async (_prompt, meter, validate) => {
      providers.push(meter.provider);
      return validate({
        reply: "Ready to review",
        choices: [],
        draft: { ...draft, name: "Auditor" },
      });
    };
    await page.addInitScript(() =>
      localStorage.setItem("continuum-language", "en"),
    );
    await page.goto(url + "/#bot-creator");
    await expect(page.getByText("Uses Main Bot's quota · Codex")).toBeVisible();
    const r = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: { "x-continuum-token": token },
      payload: { provider: "claude" },
    });
    expect(r.statusCode).toBe(200);
    const input = page.getByLabel("Message Bot Creator");
    await input.fill("Review expenses");
    await input.press("Enter");
    await expect(page.getByRole("alert")).toContainText("executor changed");
    await expect(
      page.getByText("Uses Main Bot's quota · Claude Code"),
    ).toBeVisible();
    await expect(input).toHaveValue("Review expenses");
    expect(providers).toHaveLength(0);
    await input.press("Enter");
    await expect(page.getByRole("combobox", { name: "Executor" })).toHaveValue(
      "claude",
    );
    expect(providers).toEqual(["claude"]);
  } finally {
    await close();
  }
});
