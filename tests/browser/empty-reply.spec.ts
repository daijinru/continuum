import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("主会话自动重试空回复，再次为空时能在刷新后看到处理提示", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-empty-chat-"));
  const { app, conversation } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  let calls = 0;
  conversation.route = async () => {
    calls++;
    return [
      {
        type: "talk",
        target: "",
        text: "  ",
        at: "",
        cadence: "once",
        notify: "always",
      },
    ];
  };
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page.locator("textarea").fill("能讲讲这个说法吗？");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const answer = page
      .locator("article.assistant")
      .filter({ hasText: /重新发送|send.*again/iu });
    await expect(answer).toHaveCount(1);
    await expect(answer).toBeVisible();
    await page.reload();
    await expect(answer).toBeVisible();
    expect(calls).toBe(2);
  } finally {
    await page.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
