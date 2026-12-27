import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("protected sources gate delivery success and repair actions", async ({
  page,
}) => {
  const data = ["unchanged", "changed", "unavailable"].map((state, i) => ({
    id: crypto.randomUUID(),
    seq: i + 1,
    role: "assistant",
    kind: "result",
    created: new Date().toISOString(),
    refs: [],
    body: "核查报告",
    fileRepair: "available",
    fileChecks: [
      {
        path: "report.csv",
        state: state === "unavailable" ? "empty" : "updated",
        protectedInputs: { count: 2, state },
      },
    ],
  }));
  await page.route("**/api/v1/conversation", (route) =>
    route.fulfill({ json: { data } }),
  );
  await page.goto("/#chat");
  const checks = page.getByRole("region", { name: "交付文件核查" });
  await expect(checks).toContainText([
    /已找到本次交付文件.*2 份受保护的原始文件均未改动.*report\.csv/s,
    /文件内容待复核.*原始文件有改动.*核对原件.*report\.csv/s,
    /文件内容待复核.*无法核实.*核对原件.*report\.csv/s,
  ]);
  await expect(checks.getByRole("button", { name: /补交/ })).toHaveCount(0);
});

for (const width of [1280, 375])
  test(
    "send data files with a task at " + width + "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-docs-"));
      const opened: string[] = [];
      const { app, db, s, worker } = await createServer({
        openDocument: async (path) => {
          opened.push(readFileSync(path, "utf8"));
        },
        home,
        worker: false,
        seed: false,
        webDist: fileURLToPath(
          new URL("../../apps/web/dist/", import.meta.url),
        ),
      });
      const inputs: string[] = [];
      s.adapters.codex.start = async (c) => {
        inputs.push(c.instruction);
        const records = JSON.parse(
          c.instruction
            .split("\n")
            .find((line) => line.startsWith('[{"name":"区域销售.csv"'))!,
        );
        const rows = records[0].text.trim().split("\n").slice(1);
        const total = rows.reduce(
          (sum: number, row: string) => sum + Number(row.split(",")[1]),
          0,
        );
        if (width > 400 || inputs.length > 1)
          writeFileSync(join(c.workspace, "汇总.md"), "合计 " + total);
        c.emit({ type: "run.started", key: "start", title: "开始" });
        c.emit({
          type: "agent.message",
          key: "reply",
          title: "华东 42，华北 31，合计 73。",
        });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        await page.setViewportSize({ width, height: 840 });
        await page.goto(url + "/#chat");
        const picker = page.getByLabel("选择任务文件");
        const input = page.getByRole("textbox", { name: "发到主对话" });
        const send = page.getByRole("button", { name: "发送", exact: true });
        const csv = {
          name: "区域销售.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("地区,数量\n华东,42\n华北,31"),
        };
        const note = {
          name: "报表要求.md",
          mimeType: "text/markdown",
          buffer: Buffer.from("最后一行写合计"),
        };
        await picker.setInputFiles({ ...note, buffer: Buffer.from([255]) });
        await expect(page.getByRole("alert")).toContainText("UTF-8");
        await picker.setInputFiles([csv, note]);
        await page.getByRole("button", { name: /移除.*报表要求/ }).click();
        await expect(send).toBeDisabled();
        await picker.setInputFiles(note);
        await expect(page.getByText(note.name, { exact: true })).toBeVisible();
        await input.fill("按要求汇总两个区域的销售数量，保存为 汇总.md");
        await page.reload();
        await expect(input).toHaveValue(
          "按要求汇总两个区域的销售数量，保存为 汇总.md",
        );
        await expect(page.getByText(csv.name, { exact: true })).toBeVisible();
        await page.screenshot({
          path: info.outputPath("task-documents-" + width + ".png"),
        });
        await send.click();
        await expect
          .poll(() => db.all("SELECT * FROM assignment_documents").length)
          .toBe(1);
        await worker.tick();
        expect(inputs[0]).toMatch(/华东,42.*最后一行写合计/s);
        await page.reload();
        await expect(page.getByText(csv.name, { exact: true })).toBeVisible();
        await expect(page.getByText(note.name, { exact: true })).toBeVisible();
        await expect(page.getByText(/华东,42/)).toHaveCount(0);
        const evidence = page.getByRole("region", { name: "交付文件核查" });
        await expect(evidence).toContainText(
          width > 400 ? "已新增或修改" : "未找到或无法访问",
        );
        if (width > 400) {
          await evidence
            .getByRole("button", { name: "汇总.md", exact: true })
            .click();
          await expect.poll(() => opened).toEqual(["合计 73"]);
        } else {
          await expect(page.getByText(/文件尚未交齐/)).toBeVisible();
        }
        await page.screenshot({
          path: info.outputPath("file-delivery-" + width + ".png"),
        });
        if (width === 375) {
          await evidence
            .getByRole("button", { name: "请原 Bot 补交未完成的文件" })
            .click();
          await expect(evidence).toContainText("已请求补交");
          await worker.tick();
          expect(inputs).toHaveLength(2);
          expect(inputs[1]).toContain("只补交以下文件");
          await page.reload();
          await expect(evidence).toHaveCount(2);
          await expect(evidence.last()).toContainText("已新增或修改");
          await expect(evidence.first()).toContainText("未找到或无法访问");
          await evidence
            .last()
            .getByRole("button", { name: "汇总.md", exact: true })
            .click();
          await expect.poll(() => opened).toEqual(["合计 73"]);
          await page.screenshot({ path: info.outputPath("file-repair.png") });
        }
        const copy = evidence
          .last()
          .getByRole("button", { name: "下载 汇总.md 的副本" });
        const pending = page.waitForEvent("download");
        await copy.click();
        const saved = await pending;
        expect(saved.suggestedFilename()).toBe("汇总.md");
        expect(readFileSync(await saved.path(), "utf8")).toBe("合计 73");
        await page.screenshot({
          path: info.outputPath("download-" + width + ".png"),
        });
        const [target] = db.all(
          "SELECT w.path FROM delivery_downloads d JOIN workspaces w ON w.id=d.workspace",
        );
        writeFileSync(join(target.path, "汇总.md"), "later change");
        await copy.click();
        await expect(page.getByText(/文件已变更或无法访问/)).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

test("a malformed JSON output has a repair action and no download until it parses", async ({
  page,
}, info) => {
  const home = mkdtempSync(join(tmpdir(), "ct-output-"));
  const { app, db, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  let runs = 0;
  s.adapters.codex.start = async (c) => {
    c.reference(c.thread || crypto.randomUUID(), c.id);
    c.emit({ type: "run.started", key: "start", title: "开始" });
    runs++;
    writeFileSync(
      join(c.workspace, "schedule.json"),
      runs === 1 ? '{"PRIVATE_FIELD":' : '{"time":"09:00","room":3}',
    );
    c.emit({ type: "agent.message", key: "reply", title: "排期已导出" });
    c.emit({ type: "run.completed", key: "done", title: "完成" });
  };
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 880 });
    await page.goto(url + "/#chat");
    await page
      .getByRole("textbox", { name: "发到主对话" })
      .fill("提取时间地点\n交付文件：schedule.json");
    await page
      .getByLabel("选择任务文件")
      .setInputFiles({
        name: "安排.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("九点，三号会议室"),
      });
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect
      .poll(() => db.all("SELECT * FROM assignment_documents").length)
      .toBe(1);
    await worker.tick();
    await page.reload();
    const check = page.getByRole("region", { name: "交付文件核查" });
    await expect(check).toContainText("JSON 语法有误");
    await expect(
      check.getByRole("button", { name: /下载|加入草稿/ }),
    ).toHaveCount(0);
    await expect(page.getByText(/PRIVATE_FIELD/)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("bad-json.png") });
    await check
      .getByRole("button", { name: "请原 Bot 补交未完成的文件" })
      .click();
    await expect(check).toContainText("已请求补交");
    await worker.tick();
    await page.reload();
    await expect(check).toHaveCount(2);
    await expect(check.last()).toContainText("JSON 语法正确");
    await expect(
      check.last().getByRole("button", { name: /下载/ }),
    ).toBeVisible();
    expect(runs).toBe(2);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("answer the asking member from Main chat and keep the exact question after reloading", async ({
  page,
}, info) => {
  const home = mkdtempSync(join(tmpdir(), "ct-ask-"));
  const { app, db, s, worker, conversation, token } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  const thread = crypto.randomUUID();
  const threads: (string | undefined)[] = [];
  s.adapters.claude.start = async (c) => {
    threads.push(c.thread);
    c.reference(
      c.thread || (threads.length === 1 ? thread : crypto.randomUUID()),
      c.id,
    );
    c.emit({ key: "start", type: "run.started", title: "start" });
    if (threads.length === 1)
      c.emit({
        key: "question",
        type: "agent.message",
        title: "待补充：哪个时区？",
        data: { followup: "哪个时区？" },
      });
    else
      c.emit({
        key: "reply",
        type: "agent.message",
        title: c.instruction.includes("上海时间")
          ? "上海时间已核对"
          : "未收到时区",
      });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  try {
    for (const name of ["会务", "文案"]) {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: { name, role: name, provider: "claude" },
      });
      expect(r.statusCode).toBe(200);
    }
    await conversation.send({
      key: crypto.randomUUID(),
      text: "@会务 核对时间\n→ @文案 起草邀请函",
    });
    await worker.tick();
    await worker.tick();
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url + "/#chat");
    const action = page.getByRole("button", { name: "答复 @会务 并继续" });
    await action.click();
    const input = page.getByRole("textbox", { name: "发到主对话" });
    await expect(input).toBeFocused();
    await page.reload();
    await expect(
      page.getByText("这里只能补充文字，团队会在原目录继续工作。"),
    ).toBeVisible();
    await input.fill("上海时间");
    await page.screenshot({ path: info.outputPath("team-question.png") });
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect
      .poll(() => db.all("SELECT * FROM review_answers").length)
      .toBe(1);
    await expect(action).toHaveCount(0);
    for (let i = 0; i < 3; i++) await worker.tick();
    await expect(page.locator('article[data-kind="result"]')).toContainText(
      "上海时间已核对",
    );
    expect(threads).toHaveLength(3);
    expect(threads[1]).toBe(thread);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a correction targets the live document author and remains visible when the reader starts", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-live-team-"));
  const { app, token, conversation, s, worker, db } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    for (const name of ["作者", "复核"]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: {
          name,
          role: name,
          provider: "codex",
          access: { readOnly: name === "复核" },
        },
      });
      expect(response.statusCode).toBe(200);
    }
    const runs: Parameters<typeof s.adapters.codex.start>[0][] = [];
    s.adapters.codex.start = async (ctx) => {
      runs.push(ctx);
      ctx.emit({ type: "run.started", title: "开始", key: "start" });
    };
    let times = 0;
    s.adapters.codex.steer = async (run, _thread, turn, _key, text) => {
      times++;
      expect(run).toBe(runs[0].id);
      expect(turn).toBe(run);
      expect(text).toContain("至少 86 分");
      return "accepted";
    };
    await conversation.send({
      key: crypto.randomUUID(),
      text: "@作者 汇总成绩\n→ @复核 检查",
      sharedTaskFolder: true,
      documents: [{ name: "成绩.txt", text: "A 90, B 85" }],
    });
    await worker.tick();
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(url + "/#chat");
    const button = page.getByRole("button", { name: "给 @作者 补充要求" });
    const panel = page.locator(".team-activity");
    await expect(panel).toBeVisible();
    await expect(button).toHaveCount(0);
    runs[0].reference(crypto.randomUUID(), runs[0].id);
    await button.click();
    await expect(panel).toContainText("@复核 也会");
    const submit = page.getByRole("button", { name: "发送给正在工作的作者" });
    await expect(submit).toBeDisabled();
    await page.getByLabel("给 @作者 的补充要求").fill("至少 86 分");
    await submit.click();
    await expect(panel).toContainText("执行器已确认本轮收到");
    expect(times).toBe(1);
    await page.reload();
    await expect(panel).toContainText("至少 86 分");
    runs[0].emit({ type: "agent.message", key: "final", title: "合格 A" });
    runs[0].emit({ type: "run.completed", key: "end", title: "完成" });
    await worker.tick();
    expect(runs[1].instruction).toContain("至少 86 分");
    await expect(button).toHaveCount(0);
    expect(db.all("SELECT * FROM document_supplements").length).toBe(1);
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  } finally {
    await app.close();
    rmSync(home, { force: true, recursive: true });
  }
});

test("a rejected review stays visible above lengthy reports and still offers the original file", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-quote-"));
  const { app, token, conversation, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    for (const name of ["Entry", "Audit"]) {
      const bot = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: {
          name,
          role: name,
          provider: "codex",
          access: { readOnly: name === "Audit" },
        },
      });
      expect(bot.statusCode).toBe(200);
    }
    s.adapters.codex.start = async (c) => {
      const writer = c.folders?.[0].writable;
      if (writer)
        writeFileSync(join(c.workspace, "quote.json"), '{"total":280}');
      c.reference(crypto.randomUUID(), c.id);
      c.emit({ type: "run.started", key: "start", title: "start" });
      c.emit({
        type: "agent.message",
        key: "message",
        title: writer
          ? "原始记录".repeat(250)
          : "合计多记 10 元\n验收结论：不通过",
      });
      c.emit({ type: "run.completed", key: "done", title: "done" });
    };
    await conversation.send({
      key: crypto.randomUUID(),
      text: "@Entry 录入\n→ @Audit 复核\n交付文件：quote.json",
      documents: [{ name: "fixture.txt", text: "example" }],
      sharedTaskFolder: true,
    });
    for (let i = 0; i < 3; i++) await worker.tick();
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const problem = page.locator('article[data-kind="problem"]');
    await expect(problem.getByText(/@Audit 复核未通过/)).toBeVisible();
    const files = problem.getByRole("region", { name: "交付文件核查" });
    await expect(files).toContainText("文件内容待复核");
    await expect(files).toContainText("JSON 语法正确");
    await expect(
      files.getByRole("button", { name: /下载 quote.json/ }),
    ).toBeVisible();
    await page.setViewportSize({ width: 375, height: 780 });
    const revise = files.getByRole("button", { name: "请原作者修订" });
    await revise.click();
    const dialog = page.getByRole("dialog", { name: "请原作者修订" });
    await expect(dialog).toContainText("quote.json");
    await expect(dialog).toContainText("fixture.txt");
    await expect(dialog).toContainText("@Entry");
    await expect(dialog).toContainText("@Audit");
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const submit = dialog.getByRole("button", { name: "提交修订并复核" });
    await expect(submit).toBeDisabled();
    await dialog.getByRole("button", { name: "取消" }).click();
    await revise.click();
    const changes = dialog.getByLabel("修改要求");
    await changes.fill("交付文件：extra.json");
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText("保留原来的文件名");
    await changes.fill("修正合计");
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect(files).toContainText("已请原作者修订");
    await expect(files.getByRole("button", { name: /下载 quote.json/ })).toBeVisible();
    await page.reload();
    await expect(files).toContainText("已请原作者修订");
    await expect(revise).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("returning a project file for revision requires explicit confirmation on a phone", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  const path = "reports/weekly-inventory-reconciliation.json";
  const original = '{"total":280}';
  const requests: unknown[] = [];
  const message = {
    id,
    seq: 1,
    role: "assistant",
    kind: "problem",
    created: new Date().toISOString(),
    refs: [],
    body: "合计多记 10 元，复核未通过。",
    fileRepair: "available",
    repairTeam: { writer: "录入", reviewer: "核价", revise: path },
    fileChecks: [
      {
        path,
        state: "updated",
        format: "json",
        bytes: original.length,
        downloadable: true,
        protectedInputs: { count: 1, state: "unchanged" },
      },
    ],
  };
  await page.route("**/api/v1/conversation", (r) =>
    r.fulfill({ json: { data: [message] } }),
  );
  await page.route(`**/api/v1/conversation/messages/${id}/download-file`, (r) =>
    r.fulfill({ contentType: "application/octet-stream", body: original }),
  );
  await page.route(`**/api/v1/conversation/messages/${id}/repair-files`, (r) => {
    requests.push([r.request().method(), r.request().postDataJSON()]);
    return r.fulfill({ json: { data: true } });
  });
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto("/#chat");
  const files = page.getByRole("region", { name: "交付文件核查" });
  const revise = files.getByRole("button", { name: "退回修订" });
  const copy = files.getByRole("button", { name: `下载 ${path} 的副本` });
  await expect(revise).toBeVisible();
  await expect(files.getByRole("button", { name: /补交/ })).toHaveCount(0);
  expect(await files.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await revise.click();
  const dialog = page.getByRole("dialog", { name: "原地修订项目文件？" });
  await expect(dialog).toContainText("原地更新 " + path);
  await expect(dialog).toContainText("先下载副本");
  await expect(dialog).toContainText("@录入 将修订一次，@核价 将只读复核一次");
  await expect(dialog).toContainText("模型额度");
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await copy.click();
  const saved = await pending;
  expect(readFileSync(await saved.path(), "utf8")).toBe(original);
  await revise.click();
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "提交修订并复核" }).click();
  await expect(dialog).toHaveCount(0);
  // A delayed conversation refresh must not re-enable the confirmed action.
  await expect(files).toContainText("已请求修订");
  await expect(revise).toHaveCount(0);
  await expect(copy).toBeVisible();
  message.fileRepair = "requested";
  await page.reload();
  await expect(files).toContainText("已请求修订");
  await expect(revise).toHaveCount(0);
  expect(requests).toEqual([["POST", { revise: path }]]);
});

test("request just the missing file from the writer and recheck both documents", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-team-repair-"));
  const { app, token, conversation, s, worker, db } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    for (const name of ["排版", "核价"]) {
      const bot = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: {
          name,
          role: name,
          provider: "codex",
          access: { readOnly: name === "核价" },
        },
      });
      expect(bot.statusCode).toBe(200);
    }
    const writers: boolean[] = [];
    s.adapters.codex.start = async (c) => {
      const writer = !!c.folders?.[0].writable;
      writers.push(writer);
      if (writer)
        writeFileSync(
          join(c.workspace, c.thread ? "index.json" : "menu.md"),
          c.thread ? '{"price":20}' : "cocoa 20",
        );
      c.reference(c.thread || crypto.randomUUID(), c.id);
      c.emit({ type: "run.started", key: "start", title: "start" });
      c.emit({
        type: "agent.message",
        key: "message",
        title: writer
          ? "已提交"
          : c.thread
            ? "验收结论：通过"
            : "验收结论：不通过",
      });
      c.emit({ type: "run.completed", key: "done", title: "done" });
    };
    await conversation.send({
      key: crypto.randomUUID(),
      text: "@排版 制作菜单\n→ @核价 复核全部\n交付文件：menu.md\n交付文件：index.json",
      documents: [{ name: "prices.txt", text: "cocoa 20" }],
      sharedTaskFolder: true,
    });
    for (let i = 0; i < 3; i++) await worker.tick();
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 830 });
    await page.goto(url + "/#chat");
    const receipts = page.getByRole("region", { name: "交付文件核查" });
    await receipts
      .getByRole("button", { name: "请 @排版 补交，再由 @核价 复核" })
      .click();
    await expect
      .poll(
        () =>
          db.all("SELECT * FROM reviewed_repairs WHERE recheck IS NOT NULL")
            .length,
      )
      .toBe(1);
    await expect(receipts.first()).toContainText("已请求补交");
    for (let i = 0; i < 3; i++) await worker.tick();
    await expect(receipts).toHaveCount(2);
    await expect(receipts.last()).toContainText("JSON 语法正确");
    await expect(
      receipts.first().getByRole("button", { name: /下载 index/ }),
    ).toHaveCount(0);
    await expect(
      receipts.last().getByRole("button", { name: /下载 index/ }),
    ).toBeVisible();
    expect(writers).toEqual([true, false, true, false]);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

for (const [title, path, format, count, hint] of [
  [
    "an incomplete purchase explains the selection check",
    "order.json",
    "wrong-selection",
    2,
    "低于安全库存的编号应各列一次",
  ],
  [
    "an incorrect purchase quantity explains the whole-box check",
    "order.json",
    "wrong-pack",
    2,
    "按安全库存缺口向上取整计算最少箱数，逐项核对采购件数。",
  ],
  [
    "an incomplete roster explains the identifier check",
    "stores.json",
    "wrong-coverage",
    1,
    "每个编号应恰好出现一次",
  ],
  [
    "an incomplete document explains the clause check",
    "guide.md",
    "wrong-clauses",
    2,
    "条款有无遗漏或重复",
  ],
] as const)
  test(title + " and offers repair without download", async ({ page }) => {
    const data = [
      {
        id: crypto.randomUUID(),
        seq: 1,
        role: "assistant",
        kind: "problem",
        created: new Date().toISOString(),
        refs: [],
        body: "核查文件",
        fileRepair: "available",
        fileChecks: [
          {
            path,
            state: "broken",
            format,
            protectedInputs: { count, state: "unchanged" },
          },
        ],
      },
    ];
    await page.route("**/api/v1/conversation", (route) =>
      route.fulfill({ json: { data } }),
    );
    await page.setViewportSize({ width: 375, height: 880 });
    await page.goto("/#chat");
    const checks = page.getByRole("region", { name: "交付文件核查" });
    await expect(checks).toContainText(hint);
    await expect(checks.getByRole("button", { name: /补交/ })).toBeVisible();
    await expect(
      checks.getByRole("button", { name: /下载|加入草稿/ }),
    ).toHaveCount(0);
  });
