import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";
import { githubApp } from "../apps/api/src/connectors/github/device.ts";
import { githubDeviceFixture } from "./fixtures/github-device.ts";

test("the desktop defaults to Continuum Workbench and uses fork credentials only as a pair", () => {
  assert.equal(githubApp({})?.slug, "continuum-workbench");
  assert.equal(githubApp({ CONTINUUM_GITHUB_APP_SLUG: "fork-app" }), undefined);
  assert.equal(githubApp({ CONTINUUM_GITHUB_CLIENT_ID: "fixture_client" }), undefined);
  assert.deepEqual(githubApp({ CONTINUUM_GITHUB_CLIENT_ID: "fixture_client", CONTINUUM_GITHUB_APP_SLUG: "fork-app" }), {
    clientId: "fixture_client",
    slug: "fork-app",
  });
});

test("device polling honors GitHub's interval, slowdown, denial, cancellation and expiry", async () => {
  let now = 10000;
  const {
    state,
    connectors: { device },
  } = githubDeviceFixture(() => now);
  const { id } = await device.start();
  assert.equal((await device.poll(id)).phase, "pending");
  assert.equal(state.exchanges, 0);
  now += 1000;
  state.decision = "authorization_pending";
  assert.equal((await device.poll(id)).phase, "pending");
  now += 1000;
  state.decision = "slow_down";
  assert.deepEqual(await device.poll(id), { phase: "pending", interval: 6 });
  now += 5000;
  assert.equal((await device.poll(id)).interval, 1);
  assert.equal(state.exchanges, 2);
  now += 1000;
  state.decision = "access_denied";
  assert.equal((await device.poll(id)).phase, "denied");
  await assert.rejects(device.list(id));
  const canceled = await device.start();
  device.cancel(canceled.id);
  assert.equal((await device.poll(canceled.id)).phase, "expired");
  const timedOut = await device.start();
  now = timedOut.expiresAt;
  assert.equal((await device.poll(timedOut.id)).phase, "expired");
  assert.equal(state.exchanges, 3);
});

test("browser authorization connects only installed repositories, renews after restart and honors revocation", async () => {
  let now = Date.now();
  const env = githubDeviceFixture(() => now);
  const home = mkdtempSync(join(tmpdir(), "continuum-github-device-"));
  const open = () => createServer({ home, worker: false, seed: false, connectors: env.connectors });
  let server = await open();
  async function call(path: string, payload?: object, status = 200) {
    const res = await server.app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: { "x-continuum-token": server.token },
      payload,
    });
    assert.equal(res.statusCode, status, res.body);
    assert.doesNotMatch(res.body, /private_fixture_code|ghu_fixture|ghr_fixture|device1_/);
    return res.json().data;
  }
  try {
    const start = async () => {
      const session = await call("/connectors/github/device", {});
      assert.equal(session.userCode, "ABCD-EFGH");
      const path = "/connectors/github/device/" + session.id;
      now += 1000;
      assert.equal((await call(path + "/poll", {})).phase, "choose");
      return path;
    };
    const path = await start();
    assert.deepEqual(await call(path + "/repositories", {}), []);
    env.state.installed = true;
    assert.deepEqual(await call(path + "/repositories", {}), [{ name: "example/sample" }]);
    await call(path + "/connect", { source: "example/outside" }, 403);
    const saved = await call(path + "/connect", { source: "example/sample" });
    assert.equal(await call(path + "/connect", { source: "example/sample" }), saved);
    const first = env.secrets.get(saved);
    assert.match(first!, /^device1_/);
    const rule = await call("/connector-subscriptions", {
      key: crypto.randomUUID(),
      connection: saved,
      event: "issue.labeled",
      filter: "bug",
      project: server.db.workspace(home, "Local").id,
      instruction: "Investigate.",
    });
    await server.app.close();
    server = await open();
    now += 7200000;
    const sync = "/connectors/" + saved + "/sync";
    await Promise.all([call(sync, {}), call(sync, {})]);
    assert.equal(env.state.rotations, 1);
    assert.notEqual(env.secrets.get(saved), first);
    const reads = env.state.repositoryReads;
    env.state.installed = false;
    await call(sync, {}, 503);
    assert.equal((await call("/connectors")).connections[0].state, "access");
    assert.equal(reads, env.state.repositoryReads);
    env.state.installed = true;
    const renewed = await start();
    assert.equal(await call(renewed + "/connect", { source: "example/sample" }), saved);
    const view = await call("/connectors");
    assert.equal(view.subscriptions[0].id, rule);
    assert.equal(view.connections[0].state, "ready");
    await call("/connectors/" + saved + "/disconnect", {});
    assert.equal(env.secrets.size, 0);
  } finally {
    await server.app.close();
  }
});

test("an authorized repository can be watched after reopening an early version-37 profile", async () => {
  const home = mkdtempSync(join(tmpdir(), "continuum-watch-upgrade-"));
  const previous = new Store(home);
  const connection = crypto.randomUUID(),
    subscription = crypto.randomUUID();
  const project = previous.workspace(home, "Fixture").id;
  previous.db.exec(`
    -- v37 predates watches. Rebuild their foreign key against the upgraded connections table.
    DROP TRIGGER stop_archived_watch;
    DROP TRIGGER stop_changed_watch;
    DROP TRIGGER stop_workspace_watch;
    DROP TRIGGER stop_connection_watch;
    DROP TRIGGER stop_permission_watch;
    DROP TRIGGER stop_first_watch;
    DROP TABLE bot_watches;
    DROP TABLE connector_decisions;
    DROP TABLE connector_events;
    DROP TABLE connector_subscriptions;
    DROP TABLE connector_connections;
    DROP TABLE github_accounts;
    DROP TABLE gitlab_accounts;
    DROP TABLE gitlab_instances;
    ALTER TABLE main_tasks DROP COLUMN second_clock;
    DROP TABLE project_memory_uses;
    ALTER TABLE project_choice_patterns DROP COLUMN choices;
    DROP VIEW incident_project_memories;
    ALTER TABLE project_choice_patterns DROP COLUMN incident;
    DELETE FROM schema_migrations WHERE version > 37;
  `);
  previous.db.exec(readFileSync(new URL("./fixtures/connectors-v37-preview.sql", import.meta.url), "utf8"));
  previous.run(
    "INSERT INTO connector_connections VALUES(?, 'github','example/sample','99','disconnecting','','then','then',0)",
    connection,
  );
  previous.run(
    "INSERT INTO connector_subscriptions VALUES(?,?,'issue.labeled','bug',?,'Investigate','en',1,2)",
    subscription,
    connection,
    project,
  );
  for (const revision of [1, 2]) {
    previous.run(
      "INSERT INTO connector_events VALUES(?,?,'issue.labeled','fix','example/sample#1','https://github.com/example/sample/issues/1','then')",
      connection,
      String(revision),
    );
    previous.run(
      "INSERT INTO connector_decisions VALUES(?,?,?,?,'filtered',NULL)",
      connection,
      String(revision),
      subscription,
      revision,
    );
  }
  previous.close();

  let now = Date.now();
  const env = githubDeviceFixture(() => now);
  env.state.installed = true;
  const server = await createServer({ home, worker: false, seed: false, connectors: env.connectors });
  async function post(path: string, payload = {}) {
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/connectors/github/device" + path,
      headers: { "x-continuum-token": server.token, "accept-language": "zh-CN" },
      payload,
    });
    assert.equal(response.statusCode, 200, response.json().error);
    return response.json().data;
  }
  try {
    const session = await post("");
    const path = "/" + session.id;
    now += session.interval * 1000;
    assert.equal((await post(path + "/poll")).phase, "choose");
    assert.deepEqual(await post(path + "/repositories"), [{ name: "example/sample" }]);
    assert.equal(await post(path + "/connect", { source: "example/sample" }), connection);
    assert.equal(server.connectors.connection(connection).has_secret, 1);
    assert.equal(server.connectors.connection(connection).state, "ready");
    assert.equal(server.db.must("SELECT id FROM connector_subscriptions").id, subscription);
    assert.ok(server.db.all("PRAGMA foreign_key_list(bot_watches)").some(row => row.table === "connector_connections"));
    assert.deepEqual(
      server.db
        .all("SELECT expected_filter FROM connector_decisions ORDER BY revision")
        .map((row) => row.expected_filter),
      ["", "bug"],
    );
    assert.deepEqual(server.db.all("PRAGMA foreign_key_check"), []);
  } finally {
    await server.app.close();
  }
});

test("one saved GitHub approval manages independent watches after restart and after removing the last repository", async () => {
  let now = Date.now();
  const env = githubDeviceFixture(() => now);
  env.state.installed = true;
  env.repositories.push({ id: 100, full_name: "example/second" });
  const home = mkdtempSync(join(tmpdir(), "continuum-github-manager-"));
  const open = () => createServer({ home, worker: false, seed: false, connectors: env.connectors });
  let server = await open();
  async function post(path: string, payload: object = {}, status = 200) {
    const res = await server.app.inject({ method: "POST", url: "/api/v1/connectors/" + path,
      headers: { "x-continuum-token": server.token }, payload });
    assert.equal(res.statusCode, status, res.body);
    assert.doesNotMatch(res.body, /ghu_fixture|ghr_fixture|device1_/);
    return res.json().data;
  }
  try {
    const device = await post("github/device");
    now += 1000;
    const session = "github/device/" + device.id;
    await post(session + "/poll");
    // An existing single-repository grant can be promoted without opening GitHub again.
    const first = await post(session + "/connect", { source: "example/sample" });
    const old = server.connectors.connection(first);
    const account = await post("github/manager");
    assert.notEqual(account, first);
    assert.equal(env.secrets.has(first), false);
    assert.equal(env.secrets.has(account), true);
    assert.equal(server.connectors.connection(first).cursor, old.cursor);
    const path = "github/accounts/" + account;
    const watch = (sources: string[]) => post(path + "/watch", { sources });
    const results = await watch(["example/second", "EXAMPLE/SECOND", "example/unauthorized"]);
    assert.equal(results.length, 2);
    const second = results[0].id;
    assert.ok(second);
    assert.ok(results[1].error);
    assert.equal(server.db.all("SELECT id FROM connector_connections").length, 2);

    await server.app.close();
    server = await open();
    assert.equal(await post("github/manager"), account);
    now += 7200000;
    await Promise.all([post(first + "/sync"), post(second + "/sync"), post(path + "/repositories")]);
    assert.equal(env.state.rotations, 1);
    assert.equal(env.secrets.size, 1);
    env.repositories.pop();
    await post(second + "/sync", {}, 503);
    await post(first + "/sync");
    assert.equal(server.connectors.connection(first).state, "ready");
    assert.equal(server.connectors.connection(second).state, "access");
    await post(second + "/disconnect");
    await post(first + "/sync");
    await post(first + "/disconnect");
    assert.equal(await post("github/manager"), account);
    assert.equal((await watch(["example/sample"]))[0].id, first);
    assert.equal(server.connectors.connection(first).state, "ready");
    assert.equal(env.state.exchanges, 1);
    assert.deepEqual(server.db.all("PRAGMA foreign_key_check"), []);
  } finally {
    await server.app.close();
  }
});
