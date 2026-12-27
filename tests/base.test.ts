import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../apps/api/src/db.ts";
import { timeline } from "../apps/api/src/main-conversation.ts";
import { canMove, redact } from "../packages/agent-core/src/index.ts";
test("数据库迁移可重复打开，同时只允许一个服务持有数据目录", () => {
  const path = mkdtempSync(join(tmpdir(), "continuum-"));
  const db = new Store(path);
  assert.throws(() => new Store(path));
  db.run("DROP TABLE team_reserves");
  db.run("DELETE FROM schema_migrations WHERE version=67");
  db.close();
  const upgraded = new Store(path);
  assert.deepEqual(upgraded.all("SELECT * FROM team_reserves"), []);
  upgraded.close();
  const reopened = new Store(path);
  assert.equal(reopened.all("SELECT * FROM schema_migrations").length, 103);
  reopened.close();
});
test("upgrading a version 75 database keeps automatic unread receipts", t => {
  const path = mkdtempSync(join(tmpdir(), "continuum-unread-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const db = new Store(path);
  db.db.exec(`
    DROP TRIGGER manual_unread_added;
    DROP TRIGGER manual_unread_removed;
    ALTER TABLE unread_replies DROP COLUMN manual;
    DELETE FROM schema_migrations WHERE version=76;
    INSERT INTO bot_groups VALUES('g','editor',1,'now');
    INSERT INTO bot_group_threads VALUES('t','g','draft','now');
    INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer)
      VALUES('turn','t',1,'review','now','ready');
  `);
  const receipt = db.must("SELECT id FROM unread_replies").id;
  db.close();
  const upgraded = new Store(path);
  try {
    assert.equal(upgraded.must("SELECT manual FROM unread_replies WHERE id=?", receipt).manual, 0);
    assert.equal(upgraded.must("SELECT count(*) n FROM unread_replies").n, 1);
  } finally {
    upgraded.close();
  }
});

for (const branch of ["answer text", "run withdrawals"]) {
  test(`Opening and reopening a version-30 database from the ${branch} branch preserves its records`, t => {
    const path = mkdtempSync(join(tmpdir(), "continuum-upgrade-"));
    t.after(() => rmSync(path, { recursive: true, force: true }));
    const legacy = new DatabaseSync(join(path, "continuum.sqlite"));
    const migrations = new URL("../migrations/", import.meta.url);
    const apply = (file: string) => legacy.exec(readFileSync(new URL(file, migrations), "utf8"));
    for (const file of readdirSync(migrations).filter(file => /^\d{3}_/u.test(file)).sort()) {
      const version = Number(file.slice(0, 3));
      if (version >= 30) break;
      apply(file);
      legacy.prepare("INSERT INTO schema_migrations VALUES(?, 'original')").run(version);
    }
    const hasAnswer = branch === "answer text";
    apply(hasAnswer ? "031_followup_answer_text.sql" : "030_run_withdrawals.sql");
    legacy.exec(`
      INSERT INTO schema_migrations VALUES(30,'original');
      INSERT INTO workspaces VALUES('w','Test','/test',1);
      INSERT INTO goals VALUES('g','Test','','','{}','completed',3,'w','demo','then','then');
      INSERT INTO main_tasks(goal_id,mode,cadence,clock,next_at,notify)
        VALUES('g','reminder','weekdays','11:45','2030-01-02T11:45:00.000Z','always');
      INSERT INTO agent_runs VALUES('r','g','demo','thread','turn','succeeded','','key','then','then','then');
      INSERT INTO main_messages(id,role,kind,body,created) VALUES
        ('q','assistant','question','Question','then'), ('a','user','text','Reply','then');
      INSERT INTO main_messages(id,role,kind,body,origin,created) VALUES('report','assistant','result','Report','run:r','then');
      INSERT INTO main_refs VALUES('report','g');
      INSERT INTO main_messages(id,role,kind,body,reply_to,created) VALUES
        ('ask','user','message','Explain','report','then'), ('explanation','assistant','ack','Details','ask','then');
      INSERT INTO followup_questions(message_id,run_id,question,answer_id) VALUES('q','r','Question','a');
    `);
    if (hasAnswer) legacy.exec("UPDATE followup_questions SET answer_text='kept reply'");
    else legacy.exec("INSERT INTO run_withdrawals VALUES('r'); INSERT INTO codex_turn_dispatch VALUES('r',1)");
    legacy.close();

    for (let open = 0; open < 2; open++) {
      const store = new Store(path);
      try {
        const schedule = store.must("SELECT * FROM main_tasks WHERE goal_id='g'");
        assert.deepEqual([schedule.cadence, schedule.clock, schedule.second_clock, schedule.next_at],
          ["weekdays", "11:45", null, "2030-01-02T11:45:00.000Z"]);
        assert.equal(store.must("SELECT answer_text FROM followup_questions WHERE answer_id='a'").answer_text,
          hasAnswer ? "kept reply" : null);
        assert.equal(store.all("SELECT run_id FROM run_withdrawals").length, hasAnswer ? 0 : 1);
        assert.equal(store.one("SELECT attempted FROM codex_turn_dispatch WHERE run_id='r'")?.attempted,
          hasAnswer ? undefined : 1);
        assert.equal(store.must("SELECT count(*) AS n FROM main_intake_answers").n, 0);
        assert.deepEqual(timeline(store, undefined, ["explanation"])[0].quotedRecords,
          { refs: [{ id: "g", title: "Test" }], run: "r" });
        assert.equal(store.must("SELECT count(*) AS n FROM schema_migrations WHERE version BETWEEN 30 AND 33").n, 4);
        assert.deepEqual(store.all("PRAGMA foreign_key_check"), []);
      } finally {
        store.close();
      }
    }
  });
}
test("终态和未知态转换，凭据脱敏", () => {
  assert.equal(canMove("succeeded", "running"), false);
  assert.equal(canMove("unknown", "succeeded"), true);
  assert.equal(redact("token=abcdef"), "token=[已隐藏]");
});

test("配置名查询在命令和 JSON 预览中保持可见，真实赋值仍然遮盖", () => {
  for (const quoted of ["'^EXAMPLE_TOKEN='", '"^EXAMPLE_TOKEN="', "'\"'\"'^EXAMPLE_TOKEN='\"'\"'"]) {
    const command = "rg -q " + quoted + " .env.local";
    for (const preview of [command, JSON.stringify({ command })]) {
      assert.equal(redact(preview), preview);
    }
    assert.equal(redact(command + " && echo token=fixture-value"), command + " && echo token=[已隐藏]");
  }
  for (const command of [
    "rg -q '^EXAMPLE_TOKEN=fixture-value' .env.local",
    "rg -q '^EXAMPLE_TOKEN='fixture-value .env.local",
    "rg -q '^EXAMPLE_TOKEN=' .env.local && rg -q '^OTHER_TOKEN=fixture-value' .env.local",
    "password=\"rg -q '^EXAMPLE_TOKEN=' fixture-value\"",
  ]) {
    assert.ok(!redact(command).includes("fixture-value"));
  }
});
