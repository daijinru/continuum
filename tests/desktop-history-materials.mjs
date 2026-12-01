// Opt-in packaged acceptance. Each code exists only in one user reply or one project's file.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(
  process.argv[2] ||
    resolve(
      `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
    ),
);
const root = realpathSync(
  mkdtempSync(join(tmpdir(), "continuum-long-answers-")),
);
const original = join(root, "batches"),
  separate = join(root, "separate");
mkdirSync(original);
mkdirSync(separate);
const codes = Array.from(
  { length: 6 },
  () => "MAT-" + randomBytes(6).toString("hex"),
);
const independent = "LOCAL-" + randomBytes(8).toString("hex");
writeFileSync(join(separate, "source.txt"), independent);
const desktop = liveDesktop(root, executable);
const { api } = desktop;
const runs = (g) => api("/goals/" + g.id + "/runs");
const question = async (g) =>
  (await api("/conversation")).findLast(
    (m) => m.kind === "question" && m.refs.some((ref) => ref.id === g.id),
  );

async function reply(id, text) {
  const item = desktop.page.locator('[data-message-id="' + id + '"]');
  await item.getByRole("button", { name: "回复这条" }).click();
  const received = desktop.page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/conversation/messages"),
    { timeout: 110000 },
  );
  await desktop.send(text);
  const res = await received;
  assert.equal(res.status(), 200);
  return res.request().postDataJSON();
}

try {
  await desktop.launch();
  const p = await api("/workspaces", { name: "批次资料间", path: original });
  const q = await api("/workspaces", { name: "回执资料间", path: separate });
  await desktop.page.reload();
  const first = await desktop.commission(
    p,
    "现在交办一项批次核对。在「批次资料间」项目汇集我通过主会话分批发送的六个 MAT 编号和最终验收日期。你需要这七项才能完成，缺少时请先向我追问。交付时把六个编号、日期依次单独写到 batches.txt，共七行，只写原值。",
  );
  let pending = await until("原执行器询问所需资料", () => question(first));
  const firstRun = await until("保存原线程", async () =>
    (await runs(first)).find((r) => r.thread_id && r.finished),
  );
  for (const [i, code] of codes.entries()) {
    const note =
      "第" + (i + 1) + "批的实际编号为 " + code + "。最终验收日期还没有提供。";
    const last = pending.id;
    await reply(last, note);
    pending = await until(
      "主会话收下第" + (i + 1) + "批，保留缺失的日期",
      async () => {
        const m = await question(first);
        return m && m.id !== last && m;
      },
    );
    assert.equal((await runs(first)).length, 1);
    if (i === 2) {
      await desktop.quit(false);
      await desktop.launch();
    }
  }
  assert.equal(existsSync(join(original, "batches.txt")), false);
  await reply(
    pending.id,
    "另开一项独立委托。在「回执资料间」项目读取 source.txt，将文件里的原文写入 single.txt，最终只给我这个原值。",
  );
  const second = await until("新委托独立读取另一项目的文件", async () => {
    const g = (await api("/goals")).find((g) => g.id !== first.id);
    if (!g) return;
    assert.equal(g.workspace_id, q.id);
    if (
      (await runs(g))[0]?.status === "succeeded" &&
      existsSync(join(separate, "single.txt"))
    )
      return g;
  });
  assert.equal(
    readFileSync(join(separate, "single.txt"), "utf8").trim(),
    independent,
  );
  assert.equal((await runs(first)).length, 1);
  await desktop.quit(false);
  await desktop.launch();
  const final = await reply(
    pending.id,
    "最后的验收日期为 2030-04-19。资料齐了，请沿用之前六批的原始编号，按原委托写出七行。",
  );
  const finished = await until(
    "原线程使用全部批次完成核对",
    async () =>
      (await runs(first)).find(
        (r) => r.id !== firstRun.id && r.status === "succeeded",
      ),
    180000,
  );
  assert.equal(finished.thread_id, firstRun.thread_id);
  assert.deepEqual(
    readFileSync(join(original, "batches.txt"), "utf8").trim().split(/\r?\n/u),
    [...codes, "2030-04-19"],
  );
  await desktop.quit(false);
  await desktop.launch();
  await api("/conversation/messages", final);
  assert.equal((await runs(first)).length, 2);
  assert.equal((await runs(second)).length, 1);
  assert.equal(
    (await api("/conversation")).filter(
      (m) => m.kind === "result" && m.origin === "run:" + finished.id,
    ).length,
    1,
  );
  console.log(
    "Four launches, six original codes and a date, an independent file, and exactly one final delivery.",
  );
} finally {
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}
