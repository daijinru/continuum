import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
