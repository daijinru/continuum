import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { post } from "../../apps/api/src/main-messages.ts";
import { createServer } from "../../apps/api/src/server.ts";

test("Reply on a saved chat explanation quotes that answer in the next follow-up", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-reply-to-answer-"));
  const { app, conversation, db } = await createServer({
    home, worker: false, seed: false, webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const result = post(db, "assistant", "result", "本次盘点有一份留样。", [], "fixture:" + randomUUID());
    const explanation = "留样是盘点后保存的样品。";
    const followup = "为什么要保存它？";
    const nextAnswer = "之后可以用这份样品核对批次。";
    conversation.route = async ({ replyText }) => [{
      type: "talk", text: replyText === explanation ? nextAnswer : explanation,
      target: "", at: "", cadence: "once", notify: "always",
    }];
    await conversation.send({ key: randomUUID(), text: "什么是留样？", replyTo: result });
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const answer = page.locator("article.assistant").filter({ hasText: explanation });
    const reply = answer.getByRole("button", { name: "回复这条", exact: true });
    await expect(reply).toBeVisible();
    await reply.click();
    const editor = page.getByRole("textbox", { name: "发到主对话" });
    await expect(editor).toBeFocused();
    await expect(page.locator(".reply-context")).toContainText(explanation);
    await editor.fill(followup);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const next = page.locator("article.assistant").filter({ hasText: nextAnswer });
    await expect(next.getByRole("button", { name: "回复这条", exact: true })).toBeVisible();
    await page.reload();
    const sent = page.locator("article.user").filter({ hasText: followup });
    await expect(sent.locator(".reply-quote")).toContainText(explanation);
  } finally {
    await page.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
