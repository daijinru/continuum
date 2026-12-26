import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "../apps/api/src/server.ts";

test("file text requires a live, readable reference and never returns partial or binary text", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-text-"));
  const { app, db, s, worker, token } = await createServer({
    home,
    worker: false,
    seed: false,
  });
  t.after(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  let root = "";
  s.adapters.codex.start = async (ctx) => {
    root = ctx.workspace;
    const path = join(root, "draft.md");
    writeFileSync(path, "完整正文");
    writeFileSync(join(root, "hidden.txt"), "unlisted");
    writeFileSync(join(root, "letter.pdf"), "not text");
    writeFileSync(join(root, "large.log"), Buffer.alloc(512 * 1024 + 1, 65));
    writeFileSync(join(root, "binary.txt"), Buffer.from([65, 0, 66]));
    writeFileSync(join(root, "encoding.csv"), Buffer.from([0x80]));
    writeFileSync(join(root, "empty.md"), "");
    ctx.emit({ type: "run.started", key: "start", title: "开始" });
    ctx.emit({ type: "file.changed", key: "file", title: "报告", path });
    ctx.emit({
      type: "agent.message",
      key: "reply",
      title: [
        "draft.md",
        "letter.pdf",
        "large.log",
        "binary.txt",
        "encoding.csv",
        "empty.md",
      ]
        .map((p) => "[" + p + "](" + p + ")")
        .join("\n\n"),
    });
    ctx.emit({ type: "run.completed", key: "done", title: "结束" });
  };
  s.commission("交付", crypto.randomUUID());
  await worker.tick();
  const artifact = db.must(
    "SELECT id FROM artifacts WHERE path=?",
    join(root, "draft.md"),
  ).id;
  const message = db.must(
    "SELECT id FROM main_messages WHERE body LIKE '%draft.md%'",
  ).id;
  const post = async (payload: object, status: number) => {
    const r = await app.inject({
      url: "/api/v1/conversation/file-text",
      method: "POST",
      headers: { "x-continuum-token": token },
      payload,
    });
    assert.equal(r.statusCode, status, r.body.slice(0, 180));
    assert.equal(r.headers["cache-control"], "no-store");
    return r.json().data;
  };
  assert.equal(await post({ artifact }, 200), "完整正文");
  assert.equal(await post({ message, path: "draft.md" }, 200), "完整正文");
  assert.equal(await post({ message, path: "empty.md" }, 200), "");
  await post({ artifact, path: "hidden.txt" }, 422);
  await post({ message, path: "hidden.txt" }, 404);
  await post({ message, path: "large.log" }, 413);
  for (const path of ["letter.pdf", "binary.txt", "encoding.csv"])
    await post({ message, path }, 422);
  const workspace = db.runWorkspace(
    db.must("SELECT run_id FROM artifacts WHERE id=?", artifact).run_id,
  );
  db.run("UPDATE workspaces SET enabled=0 WHERE id=?", workspace);
  await post({ artifact }, 422);
  await post({ message, path: "draft.md" }, 422);
  db.run("UPDATE workspaces SET enabled=1 WHERE id=?", workspace);
  const file = join(root, "draft.md");
  chmodSync(file, 0o700);
  await post({ artifact }, 422);
  rmSync(file);
  await post({ message, path: "draft.md" }, 404);
  writeFileSync(join(home, "outside.md"), "outside");
  symlinkSync(join(home, "outside.md"), file);
  await post({ artifact }, 404);
  await post({ message, path: "draft.md" }, 404);
});
