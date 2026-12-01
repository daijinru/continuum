// Open an existing plain project question from a pre-card conversation. Only
// the saved conversation is a fixture. The selection, worker and restarts run
// in the packaged application with the installed Codex.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Store } from "../apps/api/src/db.ts";
import { post } from "../apps/api/src/main-messages.ts";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-written-project-")));
const before = liveDesktop(root, process.argv[3] ? realpathSync(process.argv[3]) : executable);
const desktop = liveDesktop(root, executable);

function savedConversation() {
  const db = new Store(join(root, "data"));
  try {
    const projects = ["晨湾交接", "南巷交接"].map(name => {
      const path = join(root, name);
      mkdirSync(path);
      const marker = randomUUID();
      writeFileSync(join(path, "manifest.txt"), marker + "\n");
      return { ...db.workspace(path, name), marker };
    });
    const tail = "签收-" + randomUUID();
    const text = "核对本批交接单。在随后确定的项目里读 manifest.txt 的唯一一行，并把这行原样写入 checked.txt。"
      + "交接记录里列了两个可能的工作项目，请让我来选。最终回复中同时给我这行内容和签收编号 " + tail + "。";
    const original = post(db, "user", "message", text, [], "user:" + randomUUID());
    const question = post(db, "assistant", "question", "这项交接单核对要在哪个项目里执行？", [], "ack:" + original, original);
    for (let i = 0; i < 9; i++) {
      const u = post(db, "user", "message", "这张风景照片的序号是 " + i, [], "user:" + randomUUID());
      post(db, "assistant", "ack", "收到照片序号。", [], "ack:" + u, u);
    }
    return { projects, question, tail };
  } finally {
    db.close();
  }
}

try {
  const { projects: [selected, other], question, tail } = savedConversation();
  const findQuestion = async app => {
    await app.page.locator("[data-message-id]").first().waitFor();
    await app.page.locator(".chat-stream").evaluate(el => el.scrollTo({ top: 0 }));
    const row = app.page.locator('[data-message-id="' + question + '"]');
    await row.waitFor();
    return row;
  };
  await before.launch();
  const older = await findQuestion(before);
  if (process.argv[3]) assert.equal(await older.getByRole("button", { name: "回复这条" }).count(), 0);
  assert.equal((await before.api("/goals")).length, 0);
  await before.quit(false);

  await desktop.launch();
  const questionRow = await findQuestion(desktop);
  await questionRow.getByRole("button", { name: "回复这条" }).click();
  const accepted = desktop.page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/messages"));
  await desktop.send("用「" + selected.name + "」项目。");
  const response = await accepted;
  assert.equal(response.status(), 200);
  const replay = response.request().postDataJSON();
  assert.equal(replay.replyTo, question);
  const { data: receipt } = await response.json();
  const [goal] = await desktop.api("/goals");
  assert.equal(goal?.workspace_id, selected.id);
  const result = await until("所选项目的文件和原请求中的签收编号均已交付", async () => {
    const messages = (await desktop.api("/conversation")).filter(m => m.refs.some(ref => ref.id === goal.id));
    assert.ok(!messages.some(m => m.kind === "question"), "选定目录后再次索取输入");
    const delivered = messages.find(m => m.kind === "result");
    if (delivered) assert.ok(delivered.body.includes(selected.marker) && delivered.body.includes(tail));
    return delivered;
  }, 180000);
  assert.equal(readFileSync(join(selected.path, "checked.txt"), "utf8").trim(), selected.marker);
  assert.equal(existsSync(join(other.path, "checked.txt")), false);
  await desktop.quit(false);

  await desktop.launch();
  assert.deepEqual(await desktop.api("/conversation/messages", replay), receipt);
  const endpoint = "/conversation/projects/" + question;
  assert.equal((await desktop.api(endpoint, { kind: "select", workspaceId: selected.id })).id, receipt.id);
  assert.equal((await desktop.request(endpoint, { kind: "select", workspaceId: other.id })).status, 409);
  assert.equal((await desktop.api("/goals")).length, 1);
  assert.deepEqual((await desktop.api("/goals/" + goal.id + "/runs")).map(r => r.status), ["succeeded"]);
  assert.deepEqual((await desktop.api("/conversation")).filter(m => m.kind === "result").map(m => m.id), [result.id]);
  console.log("Typed project choice reached the original worker and delivered once across three launches.");
} finally {
  await before.quit(true);
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}
