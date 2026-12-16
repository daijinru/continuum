import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("Select a chat project by name or path and continue a result with only a project", async ({page}) => {
  const home = mkdtempSync(join(tmpdir(),"continuum-project-picker-"));
  const api = await createServer({home,worker:false,seed:false,
    webDist:fileURLToPath(new URL("../../apps/web/dist/",import.meta.url))});
  const first = api.db.workspace(mkdtempSync(join(home,"data-one-")),"Example-logs");
  const second = api.db.workspace(mkdtempSync(join(home,"archive-two-")),"Archive");
  api.conversation.route = async () => [{type:"work",target:"",text:"核对日志",project:"?",cadence:"once",notify:"always",at:""}];
  const starts: string[] = [];
  api.s.adapters.codex.start = async ctx => {
    starts.push(ctx.workspace);
    ctx.emit({key:"start",type:"run.started",title:"开始"});
    ctx.emit({key:"ask",type:"agent.message",title:"请提供日志目录",data:{followup:"请提供日志目录"}});
    ctx.emit({key:"end",type:"run.completed",title:"结束"});
  };
  try {
    const url = await api.app.listen({host:"127.0.0.1",port:0});
    await page.goto(url+"/#chat");
    const editor = page.getByRole("textbox",{name:"发到主对话"});
    await editor.fill("调查 sample@example.test");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await editor.fill("调查 sample@example.test @example logs");
    await expect(page.getByRole("option")).toHaveCount(1);
    const option = page.getByRole("option");
    const iconOffset = await option.locator("svg").evaluate(icon => {
      const row = icon.parentElement!;
      return icon.getBoundingClientRect().left - row.getBoundingClientRect().left - row.clientLeft;
    });
    expect(iconOffset).toBeCloseTo(await option.evaluate(row => parseFloat(getComputedStyle(row).paddingLeft)));
    await editor.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(editor).toHaveValue("调查 sample@example.test ");
    await expect(page.locator("article.user")).toHaveCount(0);
    await page.reload();
    await page.getByRole("button",{name:"在此目录开始"}).click();
    await expect(page.locator("article.assistant").filter({hasText:"Example-logs"})).toBeVisible();
    await api.worker.tick();
    await page.locator("article.assistant").filter({hasText:"请提供日志目录"}).getByRole("button",{name:"回复这条",exact:true}).click();
    await editor.fill("@archive-two");
    await page.getByRole("option",{name:/Archive/}).click();
    await expect(editor).toHaveValue("");
    await page.reload();
    await page.getByRole("button",{name:"在此目录继续调查"}).click();
    await expect(page.locator("article.assistant").filter({hasText:"将在「Archive」继续"})).toBeVisible();
    await api.worker.tick();
    expect(starts).toEqual([first.path,second.path]);
    api.conversation.parseMemory = async () => ({op:"save",kind:"project",subject:"Juniper",cue:"日志",value:""});
    await page.locator("article.assistant").filter({hasText:"请提供日志目录"}).last().getByRole("button",{name:"回复这条",exact:true}).click();
    await editor.fill("以后调查 Juniper 的日志都用这里，这次不用重跑。 @archive-two");
    await editor.press("Enter");
    await page.getByRole("button",{name:"发送",exact:true}).click();
    await expect(page.getByRole("button",{name:"确认更改记忆"})).toBeVisible();
    await api.worker.tick();
    expect(starts).toHaveLength(2);
    expect(api.db.all("SELECT id FROM goals")).toHaveLength(1);
  } finally {
    await page.close();
    await api.app.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("a narrow settings panel saves and revokes one exact project test",async ({page})=>{
  const home=mkdtempSync(join(tmpdir(),"ct-check-settings-"));
  const api=await createServer({home,worker:false,seed:false,
    webDist:fileURLToPath(new URL("../../apps/web/dist/",import.meta.url))});
  const project=api.db.workspace(mkdtempSync(join(home,"client-")),"Client");
  try{
    const url=await api.app.listen({host:"127.0.0.1",port:0});
    await page.setViewportSize({width:390,height:820});
    await page.goto(url+"/#settings");
    const panel=page.locator(".project-test");
    await panel.locator("summary").click();
    await panel.getByLabel("检查命令与参数，每行一项").fill("pnpm\ntest\nmy suite");
    await panel.getByRole("button",{name:"保存检查"}).click();
    await expect(panel).toContainText("仅下一轮研发");
    expect(JSON.parse(api.db.must("SELECT argv FROM project_checks WHERE workspace_id=?",project.id).argv)).toEqual(["pnpm","test","my suite"]);
    await page.reload();
    await panel.locator("summary").click();
    await expect(panel).toContainText("my suite");
    await panel.getByRole("button",{name:"撤销检查授权"}).click();
    await expect(panel.getByRole("button",{name:"保存检查"})).toBeVisible();
    await panel.getByLabel("执行环境").selectOption("desktop");
    await expect(panel).toContainText("本机权限");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    expect(api.db.all("SELECT * FROM project_checks")).toHaveLength(0);
    await panel.getByLabel("检查命令与参数，每行一项").fill("pnpm\nexec\nvitest\nrun\neditor.test.ts");
    await panel.getByLabel("仅运行匹配的 Vitest 用例").fill("draft Escape");
    await panel.getByRole("button",{name:"保存检查"}).click();
    await expect(panel).toContainText("draft Escape");
    const check=api.db.must("SELECT * FROM project_checks WHERE workspace_id=?",project.id);
    expect(check.desktop).toBe(1);
    expect(JSON.parse(check.argv)).toEqual(["pnpm","exec","vitest","run","editor.test.ts","-t","draft Escape"]);
  }finally{
    await page.close();
    await api.app.close();
    rmSync(home,{recursive:true,force:true});
  }
});
