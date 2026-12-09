import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("Three project choices in chat offer a memory and the confirmed project is suggested next time", async ({
  page,
}) => {
  const live = process.env.CONTINUUM_LIVE_PROJECT_CHOICES === "1";
  if (live) test.setTimeout(360000);
  const root = mkdtempSync(join(tmpdir(), "ct-project-choices-"));
  const { app, db, conversation } = await createServer({
    home: join(root, "data"),
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const path = join(root, "blue");
    mkdirSync(path);
    const blue = db.workspace(path, "蓝库");
    const greenPath = join(root, "green");
    mkdirSync(greenPath);
    const green = db.workspace(greenPath, "绿库");
    if (!live)
      conversation.route = async (input) => [
        {
          type: "work",
          text: String(input.text),
          target: "",
          project: "?",
          subject: "水仙",
          activity: input.observeProjectChoice ? "日志" : "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const select = page.getByLabel("这项委托使用的项目");
    const remember = page.getByRole("button", {
      name: "记住这个项目",
      exact: true,
    });
    const send = async (text: string) => {
      await page.getByRole("textbox", { name: "发到主对话" }).fill(text);
      await page.getByRole("button", { name: "发送", exact: true }).click();
      await expect(select).toBeVisible({ timeout: live ? 90000 : 5000 });
    };
    for (const text of [
      "核查水仙今天的日志，请从项目目录读取日志文件。",
      "调查水仙昨天的日志，请在已有项目里核对文件。",
      "统计水仙本周日志中的错误，请读取本地项目文件。",
    ]) {
      await send(text);
      await expect(remember).toHaveCount(0);
      await select.selectOption(blue.id);
      await select.locator("xpath=ancestor::form").getByRole("button").click();
      await expect(select).toHaveCount(0);
    }
    await expect(remember).toBeVisible();
    await expect(
      page.getByRole("button", { name: "这项选择不再提醒" }),
    ).toBeVisible();
    expect(db.all("SELECT id FROM chat_memory")).toHaveLength(0);
    expect(db.all("SELECT id FROM goals")).toHaveLength(3);
    await page.reload();
    await remember.click();
    await expect(remember).toHaveCount(0);
    await send("检查水仙最新的日志，请从本地项目读取文件。");
    await expect(select).toHaveValue(blue.id);
    const reason = page.locator("details.project-memory-reason");
    await expect(reason.locator("summary")).toContainText("蓝库");
    await reason.locator("summary").click();
    await expect(reason.locator("li")).toHaveCount(3);
    await expect(reason.locator("li").first()).toContainText("核查水仙今天的日志");
    await reason.getByRole("button", {name:"纠正这条规则"}).click();
    await reason.getByLabel("本次建议及以后匹配时使用的项目").selectOption(green.id);
    await reason.getByRole("button", {name:"保存纠正"}).click();
    await expect(select).toHaveValue(green.id);
    await expect(reason).toContainText(/当前规则.*绿库/);
    expect(db.all("SELECT id FROM goals")).toHaveLength(3);
    await page.reload();
    await expect(select).toHaveValue(green.id);
    await select.locator("xpath=ancestor::form").getByRole("button").click();
    await expect(select).toHaveCount(0);
    expect(db.must("SELECT workspace_id FROM goals ORDER BY rowid DESC LIMIT 1").workspace_id).toBe(green.id);
  } finally {
    await page.close();
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("The memory manager shows learning, reviews chat suggestions and explains a saved rule's last use", async ({page}) => {
  const live = process.env.CONTINUUM_LIVE_PROJECT_CHOICES === "1";
  if (live) test.setTimeout(360000);
  const root = mkdtempSync(join(tmpdir(), "ct-memory-panel-"));
  const {app,db,conversation,token} = await createServer({
    home:join(root,"data"),worker:false,seed:false,
    webDist:fileURLToPath(new URL("../../apps/web/dist/",import.meta.url)),
  });
  try {
    mkdirSync(join(root,"project"));
    const project = db.workspace(join(root,"project"),"日志排查");
    const url = await app.listen({host:"127.0.0.1",port:0});
    await page.goto(url + "/#settings");
    await page.getByRole("link",{name:"打开记忆管理"}).click();
    await expect(page).toHaveURL(/#memory$/);
    await expect(page.getByRole("heading",{name:"记忆管理",exact:true})).toBeVisible();
    await expect(page.getByText("还没有已保存的记忆。",{exact:false})).toBeVisible();
    await page.getByRole("button",{name:"切换到英文"}).click();
    await expect(page.getByRole("heading",{name:"Memory manager",exact:true})).toBeVisible();
    await expect(page.getByText("No memories saved yet.",{exact:false})).toBeVisible();
    await page.getByRole("button",{name:"Switch to Simplified Chinese"}).click();
    const request = async (path:string, payload?:object) => {
      const res = await app.inject({url:"/api/v1"+path,method:payload?"POST":"GET",headers:{"x-continuum-token":token},payload});
      expect(res.statusCode,res.body).toBe(200);
      return res.json().data;
    };
    const ask = async (name:string,n:number) => {
      const text = "请核查产品「"+name+"」的日志，从已有项目中读取第"+n+"批记录。";
      if (!live) conversation.route = async () => [{type:"work",text,project:"?",subject:name,activity:"日志",target:"",at:"",cadence:"once",notify:"always"}];
      await request("/conversation/messages",{key:crypto.randomUUID(),text});
      return (await request("/conversation")).at(-1);
    };
    for (const name of ["水仙","青荷"]) {
      for (let i=1;i<=3;i++) {
        const card = await ask(name,i);
        await request("/conversation/projects/"+card.id,{kind:"select",workspaceId:project.id});
        if (name==="水仙" && i===1) await expect(page.getByText("已选择 1 / 3 次")).toBeVisible();
      }
    }
    const pending = page.locator(".memory-block").filter({has:page.getByRole("heading",{name:/待确认/})});
    const orchid = pending.locator(".listrow").filter({hasText:"水仙"});
    await expect(orchid).toContainText("日志排查");
    await orchid.getByRole("button",{name:"采纳建议"}).click();
    await expect(orchid).toHaveCount(0);
    const saved = page.locator(".memory-block").filter({has:page.getByRole("heading",{name:/已保存的记忆/})});
    const rule = saved.locator(".listrow").filter({hasText:"水仙"});
    await expect(rule).toContainText("来自重复的项目选择");
    await rule.locator("summary").click();
    await expect(rule.locator("li")).toHaveCount(3);
    await ask("水仙",4);
    await expect(rule).toContainText(/最近建议于.*第4批记录/);
    if (process.env.SCREENSHOT_DIR) {
      await page.locator(".memory-manager").screenshot({path:join(process.env.SCREENSHOT_DIR,"memory-manager.png")});
    }
    await pending.getByRole("button",{name:"这项选择不再提醒"}).click();
    await expect(pending.locator(".listrow")).toHaveCount(0);
    await page.reload();
    await expect(rule).toContainText("日志排查");
    await expect(pending.getByText(/暂无待确认建议/)).toBeVisible();
    const offers = (await request("/conversation")).filter((row:{origin:string}) => row.origin.startsWith("project-memory-suggestion:"));
    expect(offers).toHaveLength(2);
    expect(offers.every((row:{resolvedBy:string}) => row.resolvedBy)).toBe(true);
    await page.setViewportSize({width:390,height:760});
    await expect(rule.getByRole("button",{name:"编辑记忆"})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await page.close();
    await app.close();
    rmSync(root,{recursive:true,force:true});
  }
});
