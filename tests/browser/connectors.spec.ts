import { saveBot } from "../../apps/api/src/bots.ts";
import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../apps/api/src/server.ts";
import { gitlabFixture, privateBase, firstProject } from "../fixtures/gitlab.ts";
import { github } from "../../apps/api/src/connectors/github/index.ts";

test("preview a chat rule on an existing connection, inspect the triggering issue and disconnect", async ({ page }) => {
  const sample = JSON.parse(
    readFileSync(new URL("../../apps/api/src/connectors/github/issue-labeled.json", import.meta.url), "utf8"),
  );
  const items = [sample];
  const adapter = github(async (url) =>
    Response.json(String(url).includes("/issues/events?") ? items : String(url).includes("/issues?") ? [] : { id: 100 }),
  );
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "connector-browser-")),
    seed: false,
    worker: false,
    connectors: {
      providers: [adapter],
      credentials: {
        async read() {
          return undefined;
        },
        async save() {},
        async remove() {},
      },
    },
  });
  try {
    const project = server.db.workspace(mkdtempSync(join(tmpdir(), "connector-project-")), "Amber");
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    const existing = await page.request.post(base + "/api/v1/connectors", {
      headers: { "x-continuum-token": server.token },
      data: { provider: "github", source: "example/sample" },
    });
    expect(existing.ok()).toBeTruthy();
    await page.goto(base + "/#settings/connectors");
    await expect(page.getByText("在监听的仓库或项目中，创建 Issue 或添加指定的 GitHub 标签、GitLab 标记，都会触发对应的已启用订阅。")).toBeVisible();
    await expect(page.getByRole("heading", { name: "example/sample" })).toBeVisible();

    const group = page.getByRole("button", { name: /GitHub.*监听 1 个仓库/ });
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await group.click();
    await expect(page.getByRole("heading", { name: /example\/sample/ })).toHaveCount(0);
    await page.goto(base + "/#chat");
    const key = crypto.randomUUID();
    // Use the ordinary chat submission endpoint and view its durable reply in the rendered conversation.
    const res = await page.request.post(base + "/api/v1/conversation/messages", {
      headers: { "x-continuum-token": server.token },
      data: {
        key,
        workspaceId: project.id,
        text: "当 example/sample 的 Issue 被加上 bug 标签，在 Amber 调查原因。",
      },
    });
    expect(res.ok()).toBeTruthy();
    await page.getByRole("link", { name: "预览订阅" }).click();
    const trigger = page.getByRole("combobox", { name: "触发条件" });
    await expect(trigger.locator("option:checked")).toHaveText("Issue 被添加指定标签");
    await expect(page.getByLabel("标签", { exact: true })).toHaveValue("bug");
    await expect(page.getByLabel("本地项目")).toHaveValue(project.id);
    await page.getByRole("button", { name: "预览订阅" }).click();
    await expect(page.getByText(/当 example\/sample 中的 Issue 被加上「bug」标签时/)).toBeVisible();
    expect(server.db.all("SELECT * FROM connector_subscriptions")).toHaveLength(0);
    await page.getByRole("button", { name: "启用订阅" }).click();
    await expect(page.getByText("Issue 被添加指定标签 · bug → Amber", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "暂停订阅" })).toBeVisible();
    items.unshift({ ...sample, id: 5000 });
    await page.getByRole("button", { name: "立即检查" }).click();
    await page.getByText("最近的源事件").click();
    await page.getByRole("link", { name: "打开委托" }).click();
    await expect(page.getByRole("link", { name: "example/sample#42" })).toHaveAttribute(
      "href",
      "https://github.com/example/sample/issues/42",
    );
    await page.getByRole("link", { name: /来源订阅/ }).click();
    await page.getByRole("button", { name: "编辑订阅" }).click();
    await expect(trigger.locator("option:checked")).toHaveText("Issue 被添加指定标签");
    await expect(page.getByLabel("标签", { exact: true })).toHaveValue("bug");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("button", { name: "暂停订阅" }).click();
    await expect(page.getByRole("button", { name: "恢复订阅" })).toBeVisible();
    await page.getByRole("button", { name: "断开来源" }).click();
    await expect(page.getByRole("button", { name: "恢复订阅" })).toBeDisabled();
  } finally {
    await server.app.close();
  }
});

test("create a subscription without a label from either watched source", async ({ page }) => {
  const f = await gitlabFixture();
  const home = mkdtempSync(join(tmpdir(), "connector-created-browser-"));
  const adapter = github(async (url) => Response.json(String(url).includes("/issues") ? [] : { id: 100 }));
  const server = await createServer({
    home,
    seed: false,
    worker: false,
    connectors: { ...f.connectors, providers: [adapter] },
  });
  try {
    const target = server.db.workspace(home, "Amber");
    const botId = saveBot(server.db,{name:"Triage",role:"Triage bugs",provider:"claude"});
    await server.connectors.connect("github", "example/sample");
    const gitlab = server.connectors.gitlab;
    const instance = gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
    const attempt = await gitlab.start(instance, true);
    await gitlab.pkce.submitManual(attempt.id, f.callback(attempt.url).href);
    await server.connectors.watchGitLab(gitlab.pkce.status(attempt.id).account!, [firstProject]);
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(base + "/#settings/connectors");
    for (const [name, source, field] of [
      [/GitHub/, "example/sample", "标签"],
      [/@sam/, firstProject, "标记"],
    ] as const) {
      const group = page.getByRole("region", { name });
      await group.getByRole("button", { name }).click();
      await group.getByRole("button", { name: new RegExp(source) }).click();
      await group.getByRole("button", { name: "新建订阅" }).click();
      const select = group.getByRole("combobox", { name: "触发条件" });
      await select.selectOption({ label: "Issue 被创建" });
      await expect(group.getByLabel(field, { exact: true })).toHaveCount(0);
      await group.getByLabel("本地项目").selectOption(target.id);
      await group.getByRole("combobox",{name:"Bot",exact:true}).selectOption(botId);
      await group.getByRole("button", { name: "预览订阅" }).click();
      await expect(group.getByText(new RegExp("当 " + source + " 中有新 Issue 时"))).toBeVisible();
      await group.getByRole("button", { name: "启用订阅" }).click();
      await expect(group.getByText("Issue 被创建 → Amber", { exact: true })).toBeVisible();
      await group.getByRole("button", { name: "编辑订阅" }).click();
      await expect(select).toHaveValue("issue.created");
      await expect(group.getByRole("combobox",{name:"Bot",exact:true})).toHaveValue(botId);
      await select.selectOption("issue.labeled");
      await expect(group.getByLabel(field, { exact: true })).toBeVisible();
      await group.getByRole("button", { name: "取消", exact: true }).click();
    }
    const rules = server.db.all("SELECT event_type,filter FROM connector_subscriptions");
    expect(rules.map((r) => [r.event_type, r.filter])).toEqual([
      ["issue.created", ""],
      ["issue.created", ""],
    ]);
  } finally {
    await server.app.close();
  }
});

test("a Bot can opt into repository summaries and revoke access on a small screen", async ({page}, info) => {
  const adapter = github(async url => Response.json(String(url).includes("/issues") ? [] : {id:100}));
  const home = mkdtempSync(join(tmpdir(), "bot-source-"));
  const server = await createServer({
    home, seed:false, worker:false,
    connectors:{providers:[adapter], credentials:{async read(){return undefined;}, async save(){}, async remove(){}}},
  });
  try {
    const base = await server.app.listen({host:"127.0.0.1",port:0});
    const id = saveBot(server.db,{name:"Triage",role:"审查",provider:"codex"});
    await server.connectors.connect("github","example/sample");
    await page.goto(base+"/#bots/"+id);
    const button = (name:string)=>page.getByRole("button",{name,exact:true});
    const dialog = page.getByRole("dialog");
    const open = async()=>{
      await button("编辑 Bot").click();
      await dialog.getByText("连接器",{exact:true}).click();
    };
    const save = async()=>{
      await button("保存设置").click();
      await expect(dialog).toHaveCount(0);
    };
    await open();
    const mode = dialog.getByLabel("来源权限");
    await expect(mode).toHaveValue("assigned");
    await mode.selectOption("selected");
    const repo = dialog.getByLabel("允许来源 example/sample");
    const recent = dialog.getByLabel("引用 example/sample 近期事件");
    await repo.check();
    await expect(recent).not.toBeChecked();
    await recent.check();
    await save();
    await page.reload();
    await open();
    await expect(recent).toBeChecked();
    await recent.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("connectors.png")});
    await page.setViewportSize({width:375,height:740});
    await expect.poll(()=>dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1);
    await repo.uncheck();
    await expect(recent).toHaveCount(0);
    await save();
    await open();
    await expect(mode).toHaveValue("selected");
    await expect(repo).not.toBeChecked();
  } finally {
    const closing=server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home,{recursive:true,force:true});
  }
});
