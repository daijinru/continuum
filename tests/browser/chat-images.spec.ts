import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

async function paste(page: Page) {
  return page
    .getByRole("textbox", { name: "发到主对话" })
    .evaluate(async (el) => {
      const canvas = document.createElement("canvas");
      canvas.width = 90;
      canvas.height = 40;
      canvas.getContext("2d")!.fillText("图中 85", 10, 20);
      const data = canvas.toDataURL();
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((value) => resolve(value!)),
      );
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File([blob], "clipboard.png", { type: blob.type }),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
      return data;
    });
}

test("named screenshot review shows the exact recipients and requires fresh confirmation", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-image-team-"));
  const { app, token, worker, s, db } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const actual: string[][] = [];
    const folders: { path: string; writable: boolean }[] = [];
    for (const provider of ["codex", "claude"]) {
      const name = provider === "codex" ? "设计" : "质量";
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: { name, role: name, provider },
      });
      expect(response.statusCode).toBe(200);
      s.adapters[provider].start = async (ctx) => {
        actual.push(ctx.imageUrls ?? []);
        if (ctx.folders) folders.push(...ctx.folders);
        ctx.emit({ key: "start", type: "run.started", title: provider });
        ctx.emit({ key: "end", type: "agent.message", title: "对比完成" });
        ctx.emit({ key: "done", type: "run.completed", title: "完成" });
      };
    }
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 834 });
    // Reproduce entering both steps before the initial recipient list loads.
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/v1/settings*", async (route) => {
      await ready;
      await route.continue();
    });
    await page.goto(url + "/#chat", { waitUntil: "domcontentloaded" });
    const input = page.getByRole("textbox", { name: "发到主对话" });
    await input.fill("@设计 看图\n→ @质量 复查");
    const a = await paste(page);
    await expect(page.locator("#composer-projects")).toBeVisible();
    release();
    const accept = page.getByRole("checkbox", {
      name: "把这些图片发给每位点名的 Bot",
    });
    const send = page.getByRole("button", { name: "发送", exact: true });
    await expect(accept).not.toBeChecked();
    await expect(send).toBeDisabled();
    const label = page.locator(".file-team");
    await expect(label).toContainText("@设计 (Codex)");
    await expect(label).toContainText("@质量 (Claude Code)");
    await expect(page.locator("#composer-projects")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "下一步" })).toBeVisible();
    await accept.check();
    await expect(send).toBeEnabled();
    const shared = page.getByRole("checkbox", { name: "为交付文件新建共用目录" });
    await expect(shared).not.toBeChecked();
    await shared.check();
    await input.fill("@设计 核对两张图\n→ @质量 复查");
    await expect(accept).not.toBeChecked();
    await accept.check();
    const b = await paste(page);
    await expect(page.getByAltText("待发送图片 2")).toBeVisible();
    await expect(accept).not.toBeChecked();
    await accept.check();
    await page.reload();
    await expect(accept).not.toBeChecked();
    await accept.check();
    await expect(shared).not.toBeChecked();
    await shared.check();
    await expect(label).toContainText("由 @设计 写文件");
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await send.click();
    await expect
      .poll(() => db.all("SELECT * FROM image_team_steps").length)
      .toBe(2);
    for (let i = 0; i < 3; i++) await worker.tick();
    expect(folders).toHaveLength(2);
    expect(folders[0].writable).toBe(true);
    expect(folders[1]).toMatchObject({path: folders[0].path, writable:false});
    expect(actual).toEqual([
      [a, b],
      [a, b],
    ]);
    await expect(accept).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(home, { force: true, recursive: true });
  }
});

test("revising an image report requires new approval for both original recipients", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-img-revision-"));
  const { app, db, worker, token, s } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const received: string[][] = [];
    for (const provider of ["codex", "claude"]) {
      const name = provider === "codex" ? "制表" : "复核";
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/bots",
        headers: { "x-continuum-token": token },
        payload: { name, role: name, provider },
      });
      expect(response.statusCode).toBe(200);
      s.adapters[provider].start = async (c) => {
        received.push(c.imageUrls ?? []);
        c.emit({ key: "start", type: "run.started", title: "started" });
        if (provider === "codex")
          writeFileSync(
            join(c.workspace, "answer.md"),
            received.length === 1 ? "first" : "second",
          );
        c.emit({
          key: "reply",
          type: "agent.message",
          title:
            provider === "codex"
              ? "answer.md"
              : received.length === 2
                ? "读图错误\n验收结论：不通过"
                : "验收结论：通过",
        });
        c.emit({ key: "finish", type: "run.completed", title: "done" });
      };
    }
    await page.setViewportSize({ width: 375, height: 844 });
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page
      .getByRole("textbox", { name: "发到主对话" })
      .fill("@制表 回答\n→ @复核 核实\n交付文件：answer.md");
    const data = await paste(page);
    await page.getByLabel("把这些图片发给每位点名的 Bot").check();
    await page.getByLabel("为交付文件新建共用目录").check();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect
      .poll(() => db.all("SELECT * FROM image_team_steps").length)
      .toBe(2);
    for (let i = 0; i < 3; i++) await worker.tick();
    await page.reload();
    const open = page.getByRole("button", { name: "请原作者修订" });
    const dialog = page.getByRole("dialog", { name: "请原作者修订" });
    const approve = dialog.getByRole("checkbox", { name: /再次把这 1 张原图/ });
    const submit = dialog.getByRole("button", { name: "提交修订并复核" });
    for (const cancel of [true, false]) {
      await open.click();
      await expect(dialog.getByAltText("原图 1")).toBeVisible();
      await expect(dialog).toContainText("@制表 (Codex)");
      await expect(dialog).toContainText("@复核 (Claude Code)");
      await dialog.getByLabel("修改要求").fill("请更正数字");
      await expect(approve).not.toBeChecked();
      await expect(submit).toBeDisabled();
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await approve.check();
      if (cancel) await dialog.getByRole("button", { name: "取消" }).click();
      else await submit.click();
    }
    await expect
      .poll(() => db.all("SELECT * FROM image_revisions").length)
      .toBe(1);
    for (let i = 0; i < 3; i++) await worker.tick();
    expect(received).toEqual([[data], [data], [data], [data]]);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("粘贴、移除、发送截图；历史与执行器收到相同的原图", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-image-paste-"));
  const { app, db, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  const received: string[][] = [];
  s.adapters.codex.start = async (ctx) => {
    received.push(ctx.imageUrls ?? []);
    ctx.emit({ type: "run.started", key: "start", title: "开始" });
    ctx.emit({ type: "agent.message", key: "answer", title: "已分析图片" });
    ctx.emit({ type: "run.completed", key: "end", title: "完成" });
  };
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const send = page.getByRole("button", { name: "发送", exact: true });
    await paste(page);
    await page.getByRole("button", { name: "移除图片 1" }).click();
    await expect(send).toBeDisabled();
    for (const caption of ["", "读图"]) {
      const data = await paste(page);
      await expect(page.getByAltText("待发送图片 1")).toBeVisible();
      await page.reload();
      await expect(page.getByAltText("待发送图片 1")).toBeVisible();
      await page.getByRole("textbox", { name: "发到主对话" }).fill(caption);
      await send.click();
      await expect
        .poll(
          () => db.all("SELECT id FROM main_messages WHERE role='user'").length,
        )
        .toBe(received.length + 1);
      await worker.tick();
      expect(received.at(-1)).toEqual([data]);
      await page.reload();
      const button = page
        .getByRole("button", { name: "查看原图：发送的图片 1" })
        .last();
      await button.click();
      await expect(page.getByRole("dialog").getByRole("img")).toHaveJSProperty(
        "naturalWidth",
        90,
      );
      await page.getByRole("button", { name: "关闭", exact: true }).click();
    }
  } finally {
    await page.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("窄屏输入区同时保留回复对象、项目和四张图片", async ({ page }) => {
  const project = { id: crypto.randomUUID(), name: "工作台体验改进与发布说明", path: "/sample/workbench", enabled: 1 };
  const replyId = crypto.randomUUID();
  const reply = "工作台更新说明已整理好。请核对截图里的两处排版，再决定是否更新初稿。";
  const body = "请把这四张截图放在对应的改动说明下面。\n\n保留原始分辨率，周五审阅时会用到。";
  let total: number | null = null;
  await page.route("**/api/v1/settings", route => route.fulfill({ json: {
    data: { workspaces: [project], usage: { conversation: { total } } },
  } }));
  await page.route("**/api/v1/conversation", route => route.fulfill({ json: { data: [{
    id: replyId, seq: 1, created: "2026-11-26T09:00:00Z", role: "assistant",
    kind: "result", body: reply, refs: [{ id: project.id, title: project.name }], origin: "run:sample",
  }] } }));
  await page.route("**/api/v1/conversation/messages", route =>
    route.fulfill({ json: { data: { id: route.request().postDataJSON().key, seq: 2 } } }));
  await page.goto("/#chat");
  const usage = page.getByRole("link", { name: "查看主对话 token 用量明细" });
  await expect(usage).toContainText("暂无记录");
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(usage).toBeHidden();
  total = 0;
  await page.reload();
  await expect(usage).toContainText("0 tokens");
  const editor = page.getByRole("textbox", { name: "发到主对话" });
  await page.getByRole("button", { name: "回复这条" }).click();
  await editor.fill("@工作台");
  await page.getByRole("option", { name: /工作台体验改进/ }).click();
  await editor.fill(body);
  const drafts = page.locator(".draft-image");
  for (let i = 1; i <= 4; i++) {
    await paste(page);
    await expect(drafts).toHaveCount(i);
  }
  const send = page.getByRole("button", { name: "在此目录继续调查" });
  const progress = page.getByRole("button", { name: "问进度" });
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 568 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      for (const control of [editor, send, progress, usage, page.getByRole("button", { name: "取消关联" })]) {
        await expect(control).toBeInViewport({ ratio: 1 });
      }
      expect(await drafts.evaluateAll(items => new Set(items.map(item => item.getBoundingClientRect().top)).size)).toBe(1);
      expect((await editor.boundingBox())!.width).toBeGreaterThan(width / 2);
      expect((await usage.boundingBox())!.x).toBeGreaterThan((await progress.boundingBox())!.x + (await progress.boundingBox())!.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  const sent = page.waitForRequest(req => req.url().endsWith("/conversation/messages") && req.method() === "POST");
  await send.click();
  const payload = (await sent).postDataJSON();
  expect(payload).toMatchObject({ text: body, replyTo: replyId, workspaceId: project.id });
  expect(payload.images).toHaveLength(4);
});
