import { expect, test } from "@playwright/test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

for (const [button, expected] of [
  ["仅允许这一次", "accept"],
  ["允许后续请求", "acceptForSession"],
  ["拒绝", "decline"],
]) {
  test(
    button + "通过本机 API 答复原请求，原线程继续并交付",
    async ({ page }) => {
      const root = mkdtempSync(join(tmpdir(), "continuum-click-approval-"));
      const project = join(root, "project"),
        oldPath = process.env.PATH;
      mkdirSync(project);
      // The fixture only sends its next event after receiving the exact wire reply.
      writeFileSync(
        join(root, "codex"),
        `#!${process.execPath}
const send = packet => console.log(JSON.stringify(packet));
const base = {threadId:"fixture-thread", turnId:"fixture-turn"};
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id,method,result} = JSON.parse(line);
  if (id === undefined) return;
  if (method === "turn/start") {
    const turn = {id:base.turnId, status:"inProgress"};
    send({id,result:{turn}});
    send({id:"command-1",method:"item/commandExecution/requestApproval",params:{
      ...base,itemId:"command",kind:"command",cwd:process.cwd(),command:"echo token=example-fixture"}});
  } else if (method) {
    send({id,result:{account:{},thread:{id:base.threadId}}});
  } else if (id === "command-1" && result.decision === ${JSON.stringify(expected)}) {
    send({method:"serverRequest/resolved",params:{threadId:base.threadId,requestId:id}});
    send({method:"item/completed",params:{...base,item:{type:"agentMessage",id:"reply",text:"审批后已继续完成核对"}}});
    send({method:"turn/completed",params:{threadId:base.threadId,turn:{id:base.turnId,status:"completed"}}});
  }
});
`,
        { mode: 0o700 },
      );
      process.env.PATH = root + ":" + oldPath;
      const { app, s, db } = await createServer({
        home: join(root, "data"),
        worker: false,
        seed: false,
        webDist: fileURLToPath(
          new URL("../../apps/web/dist/", import.meta.url),
        ),
      });
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        const goal = s.commission(
          "检查示例项目",
          crypto.randomUUID(),
          db.workspace(project).id,
        );
        const run = await s.start(goal.id, crypto.randomUUID());
        await page.goto(url + "/#chat");
        const approvals = page.locator(".chat-approvals");
        await expect(approvals.locator(".pending-decision")).toHaveText("1 项待审批");
        await approvals.getByRole("link", { name: "去处理" }).click();
        await expect(page.locator(".decision .pending-decision")).toHaveText("待处理");
        await page.getByRole("button", { name: "稍后处理" }).click();
        await expect(
          page.getByRole("button", { name: "稍后处理" }),
        ).toBeDisabled();
        await expect(
          page.getByRole("button", { name: "仅允许这一次" }),
        ).toHaveCount(0);
        const sessionApproval = page.getByRole("button", { name: "允许后续请求", exact: true });
        await expect(sessionApproval).toBeDisabled();
        if (expected !== "decline")
          await page
            .getByRole("button", { name: "在本机查看完整命令" })
            .click();
        await page.getByRole("button", { name: button, exact: true }).click();
        await expect.poll(() => s.run(run.id).status).toBe("succeeded");
        expect(db.must("SELECT count(*) n FROM agent_runs").n).toBe(1);
        expect(db.must("SELECT status FROM inbox_items").status).toBe(
          expected === "decline" ? "denied" : "approved",
        );
        if (expected === "acceptForSession") {
          await page.goto(url + "/#inbox/" + db.must("SELECT id FROM inbox_items").id);
          await expect(page.getByText("已允许本次及当前会话中匹配的后续请求", { exact: false })).toBeVisible();
          expect(s.goalGrant(goal.id)).toBeNull();
        }
        await page.goto(url + "/#chat");
        await expect(approvals.locator("summary")).toContainText("已处理 1 项审批");
        await expect(approvals.getByRole("link", { name: "去处理" })).toHaveCount(0);
        await expect(approvals.locator(".pending-decision")).toHaveCount(0);
        await expect(
          page.getByText("审批后已继续完成核对", { exact: true }).first(),
        ).toBeVisible();
      } finally {
        await page.close();
        await app.close();
        process.env.PATH = oldPath;
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
}
