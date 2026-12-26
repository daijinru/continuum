import { expect, test, type Page } from "@playwright/test";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

async function collect(
  page: Page,
  files: Record<string, string | Buffer>,
  run: (root: string) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "ct-output-"));
  const { app, db, s, worker } = await createServer({
    home,
    seed: false,
    worker: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  let root = "";
  s.adapters.codex.start = async (c) => {
    root = c.workspace;
    c.emit({ type: "run.started", key: "start", title: "开始" });
    for (const [file, data] of Object.entries(files)) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      c.emit({
        type: "file.changed",
        key: file,
        title: "写入文件",
        data: { status: "completed", path },
      });
    }
    writeFileSync(join(root, "unused.txt"), "临时草稿");
    c.emit({
      type: "agent.message",
      key: "summary",
      title: "已生成会议纪要和行动清单。",
    });
    c.emit({ type: "run.completed", key: "done", title: "完成" });
  };
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page
      .getByRole("textbox", { name: "发到主对话" })
      .fill("整理会议纪要，给我一份行动清单和决议摘要，文件名自定。");
    await page
      .getByLabel("选择任务文件")
      .setInputFiles({
        name: "速记.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("决定先发电子版。小乔负责提交电子稿。"),
      });
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect
      .poll(() => db.all("SELECT * FROM assignment_documents").length)
      .toBe(1);
    await worker.tick();
    await page.reload();
    await expect(page.getByText("本次任务生成的文档")).toBeVisible();
    await run(root);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}

for (const width of [1280, 375])
  test(
    "collect and download actual new documents at " + width + "px",
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 885 });
      const table = "负责人,行动\n小乔,提交电子稿";
      await collect(
        page,
        { "会议纪要.md": "决定先发电子版", "用稿/行动清单.csv": table },
        async () => {
          const receipt = page.getByRole("region", { name: "交付文件核查" });
          await expect(receipt).toContainText("会议纪要.md");
          await expect(receipt).toContainText("用稿/行动清单.csv");
          await expect(receipt).not.toContainText("unused.txt");
          await expect(
            receipt.getByRole("button", {
              name: "将 行动清单.csv 另存为 Excel",
            }),
          ).toBeVisible();
          await expect(
            receipt.getByRole("button", { name: "将 会议纪要.md 另存为 Word" }),
          ).toBeVisible();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          await page.screenshot({
            path: info.outputPath("collected-" + width + ".png"),
          });
          const pending = page.waitForEvent("download");
          await receipt
            .getByRole("button", { name: "下载 用稿/行动清单.csv 的副本" })
            .click();
          const download = await pending;
          expect(download.suggestedFilename()).toBe("行动清单.csv");
          expect(readFileSync(await download.path(), "utf8")).toBe(table);
        },
      );
    },
  );
