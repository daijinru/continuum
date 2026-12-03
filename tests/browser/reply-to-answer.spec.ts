import { expect, test, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("A saved explanation and its next live reply can open the original records", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-reply-to-answer-"));
  const { app, conversation, db, s, worker } = await createServer({
    home, worker: false, seed: false, webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const goal = s.commission("盘点样品", randomUUID());
    s.adapters.codex.start = async ctx => {
      ctx.emit({ key: "start", type: "run.started", title: "Started" });
      ctx.emit({ key: "report", type: "agent.message", title: "本次盘点有一份留样。", data: { structuredDelivery: true } });
      ctx.emit({ key: "done", type: "run.completed", title: "Done" });
    };
    await worker.tick();
    const run = db.must("SELECT id FROM agent_runs WHERE goal_id=?", goal.id).id;
    const result = db.must("SELECT id FROM main_messages WHERE origin=?", "run:" + run).id;
    const openRecords = async (answer: Locator) => {
      const toggle = answer.getByRole("button", { name: "关联记录" });
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
      const links = answer.locator(".chat-sources a");
      await expect(links).toHaveCount(2);
      await expect(links.first()).toContainText(goal.title);
      await expect(links.first()).toHaveAttribute("href", "#goal/" + goal.id);
      await expect(links.last()).toHaveAttribute("href", "#run/" + run);
      return links;
    };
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
    await openRecords(answer);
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
    await openRecords(next);
    await page.reload();
    const sent = page.locator("article.user").filter({ hasText: followup });
    await expect(sent.locator(".reply-quote")).toContainText(explanation);
    const reloadedLinks = await openRecords(next);
    await reloadedLinks.first().click();
    await expect(page.getByRole("heading", { name: goal.title, exact: true })).toBeVisible();
    await page.goBack();
    const runLink = (await openRecords(next)).last();
    await runLink.click();
    await expect(page).toHaveURL(url + "/#run/" + run);
    await expect(page.getByRole("heading", { name: "运行详情" })).toBeVisible();
  } finally {
    await page.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
