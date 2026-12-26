import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";
import { saveBot } from "../../apps/api/src/bots.ts";

for (const width of [1280, 375])
  test(
    "carry a verified interview summary into a separate editing assignment at " +
      width +
      "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-reuse-"));
      const { app, db, s, worker } = await createServer({
        home,
        worker: false,
        seed: false,
        webDist: fileURLToPath(
          new URL("../../apps/web/dist/", import.meta.url),
        ),
      });
      const received: { text: string; root: string }[] = [];
      const report = "客户希望减少重复通知，改为每日摘要。";
      saveBot(db, { name: "编辑", role: "撰写更新说明", provider: "codex" });
      s.adapters.codex.start = async (c) => {
        received.push({ text: c.instruction, root: c.workspace });
        if (received.length === 1) {
          mkdirSync(join(c.workspace, "reports"));
          writeFileSync(join(c.workspace, "reports", "访谈摘要.md"), report);
          writeFileSync(join(c.workspace, "数据.csv"), "n\n4");
          writeFileSync(join(c.workspace, "raw.txt"), "a".repeat(50000));
        }
        c.emit({ type: "run.started", key: "start", title: "开始" });
        c.emit({
          type: "agent.message",
          key: "reply",
          title: received.length === 1 ? "已整理访谈" : "可改用每日摘要",
        });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        await page.setViewportSize({ width, height: 895 });
        await page.goto(url + "/#chat");
        const draft = page.getByRole("textbox", { name: "发到主对话" });
        const attach = (name: string, text: string) =>
          page.getByLabel("选择任务文件").setInputFiles({
            name,
            mimeType: "text/plain",
            buffer: Buffer.from(text),
          });
        const send = page.getByRole("button", { name: "发送", exact: true });
        await draft.fill(
          "整理访谈\n交付文件：reports/访谈摘要.md\n交付文件：数据.csv\n交付文件：raw.txt",
        );
        await attach("原文.txt", "仅原任务可见 PRIVATE_SOURCE");
        await send.click();
        const count = () => db.all("SELECT * FROM assignment_documents").length;
        await expect.poll(count).toBe(1);
        await worker.tick();
        await page.reload();
        const files = page.getByRole("region", { name: "交付文件核查" });
        const reuse = files.getByRole("button", {
          name: "将 reports/访谈摘要.md 加入草稿",
        });
        await expect(reuse).toBeVisible();
        await expect(
          files.getByRole("button", { name: "将 raw.txt 加入草稿" }),
        ).toHaveCount(0);
        const text = "@编辑 根据访谈摘要撰写更新说明";
        await draft.fill(text);
        await attach("口径.txt", "不超过 50 字");
        await expect(
          page.getByRole("button", { name: /移除.*口径/ }),
        ).toBeVisible();
        await reuse.click();
        const chip = page.getByRole("button", { name: /移除.*访谈摘要/ });
        await expect(chip).toBeVisible();
        await expect(draft).toHaveValue(text);
        await expect(
          page.getByRole("button", { name: /移除.*口径/ }),
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath("reuse-" + width + ".png"),
        });
        await reuse.click();
        await expect(page.getByRole("alert")).toContainText("已有同名文件");
        writeFileSync(join(received[0].root, "数据.csv"), "n\n9");
        await files
          .getByRole("button", { name: "将 数据.csv 加入草稿" })
          .click();
        await expect(page.getByRole("alert")).toContainText("文件已变更");
        await page.reload();
        await expect(draft).toHaveValue(text);
        await expect(chip).toHaveCount(1);
        expect(count()).toBe(1);
        expect(received).toHaveLength(1);
        await send.click();
        await expect.poll(count).toBe(2);
        await worker.tick();
        expect(received).toHaveLength(2);
        const next = received[1];
        expect(next.root).not.toBe(received[0].root);
        expect(next.text).toContain("撰写更新说明");
        expect(next.text).toContain("不超过 50 字");
        expect(next.text).toContain(report);
        expect(next.text).not.toMatch(/PRIVATE_SOURCE|原文.txt|数据.csv/);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

test("a checked PDF reuses the local selection dialog and can be cancelled without modifying the draft", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-reuse-"));
  const { app, db, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });

  try {
    await page.setContent(
      '<section style="break-after: page">Exclude this section</section><section>Key findings</section>',
    );
    const pdf = await page.pdf();
    s.adapters.codex.start = async (c) => {
      writeFileSync(join(c.workspace, "会议.pdf"), pdf);
      c.emit({ type: "run.started", key: "start", title: "开始" });
      c.emit({ type: "agent.message", key: "reply", title: "已生成" });
      c.emit({ type: "run.completed", key: "done", title: "完成" });
    };
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const draft = page.getByRole("textbox", { name: "发到主对话" });
    await draft.fill("整理会议纪要\n交付文件：会议.pdf");
    await page
      .getByLabel("选择任务文件")
      .setInputFiles({
        name: "议程.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("讨论议题"),
      });
    const send = page.getByRole("button", { name: "发送", exact: true });
    await send.click();
    await expect
      .poll(() => db.all("SELECT * FROM assignment_documents").length)
      .toBe(1);
    await worker.tick();
    await page.reload();
    const add = page.getByRole("button", { name: "将 会议.pdf 加入草稿" });
    await draft.fill("翻译结论");
    await add.click();
    const dialog = page.getByRole("dialog", { name: "预览任务资料" });
    await expect(dialog).toContainText("Exclude this section");
    await page.keyboard.press("Escape");
    await expect(draft).toHaveValue("翻译结论");
    await expect(page.getByRole("button", { name: /移除.*会议/ })).toHaveCount(
      0,
    );
    await add.click();
    await dialog.getByLabel("起始页", { exact: true }).fill("2");
    await dialog.getByLabel("结束页", { exact: true }).fill("2");
    await expect(dialog).toContainText("Key findings");
    await dialog.getByRole("button", { name: "添加所选内容" }).click();
    await expect(page.getByRole("button", { name: /移除.*会议/ })).toHaveCount(
      1,
    );
    expect(db.all("SELECT * FROM agent_runs").length).toBe(1);
    const pending = page.waitForRequest(
      (r) =>
        r.url().endsWith("/conversation/messages") && r.method() === "POST",
    );
    await send.click();
    const sent = (await pending).postDataJSON();
    expect(sent.documents[0].name).toBe("会议.pdf");
    expect(sent.documents[0].text).toContain("Key findings");
    expect(JSON.stringify(sent)).not.toMatch(/Exclude|%PDF|讨论议题/);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
