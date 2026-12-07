import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { gitlabFixture, firstProject, secondProject, privateBase, publicBase } from "./fixtures/gitlab.ts";

test("GitLab PKCE binds approval to the registered service, persists account watches and dispatches new label additions once", async (t) => {
  const f = await gitlabFixture();
  const home = mkdtempSync(join(tmpdir(), "gitlab-connector-"));
  const open = () =>
    createServer({
      home,
      seed: false,
      worker: false,
      connectors: f.connectors,
    });
  let server = await open();
  t.after(() => server.app.close());
  async function call(path: string, payload?: object, status = 200) {
    const res = await server.app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: { "x-continuum-token": server.token },
      payload,
    });
    assert.equal(res.statusCode, status, res.body);
    assert.doesNotMatch(res.body, /access_fixture_|refresh_fixture_|code_verifier/);
    return res.json().data;
  }
  const root = "/connectors/gitlab";
  const setup = await call(root + "/setup", { base: privateBase + "/" });
  assert.equal(setup.base, privateBase);
  assert.equal(new URL(setup.redirect).hostname, "127.0.0.1");
  await call(root + "/setup", { base: "http://gitlab.example.test" }, 422);
  const register = (base: string) => call(root + "/instances", { base, client_id: "test-client" });
  const instance = await register(privateBase),
    other = await register(publicBase);
  assert.equal(await register(privateBase + "/"), instance);
  const start = (id: string) => call(root + "/instances/" + id + "/authorize", {});
  const status = (id: string) => call(root + "/authorization/" + id + "/status", {});
  const session = await start(instance);
  const url = f.callback(session.url);
  assert.equal(url.origin + url.pathname, setup.redirect);
  const wrong = new URL(url);
  wrong.searchParams.set("state", "wrong");
  assert.equal((await fetch(wrong)).status, 400);
  const wrongService = new URL((await call(root + "/setup", { base: publicBase })).redirect);
  wrongService.search = url.search;
  assert.equal((await fetch(wrongService)).status, 400);
  assert.equal((await status(session.id)).status, "pending");
  assert.equal(f.clocks.exchanges, 0);
  await call(root + "/authorization/" + session.id + "/cancel", {});
  assert.equal((await status(session.id)).status, "expired");
  const expired = await start(instance);
  f.clocks.now += 300001;
  assert.equal((await status(expired.id)).status, "expired");
  const denied = await start(instance);
  const denial = f.callback(denied.url);
  denial.searchParams.set("error", "access_denied");
  await fetch(denial);
  assert.equal((await status(denied.id)).status, "denied");
  async function authorize(id: string) {
    const s = await start(id);
    assert.equal((await fetch(f.callback(s.url))).status, 200);
    const result = await status(s.id);
    assert.equal(result.status, "authorized");
    return result.account as string;
  }
  const account = await authorize(instance),
    otherAccount = await authorize(other);
  assert.notEqual(account, otherAccount);
  const endpoint = (id: string) => root + "/accounts/" + id;
  const watch = (id: string, sources: string[]) => call(endpoint(id) + "/watch", { sources });
  assert.deepEqual(await call(endpoint(account) + "/repositories", {}), [
    { name: firstProject },
    { name: secondProject },
  ]);
  await call("/connectors", { provider: "gitlab:" + account, source: firstProject }, 403);
  const [first, second, outside] = await watch(account, [firstProject, secondProject, "unknown/repo"]);
  assert.ok(first.id && second.id && outside.error);
  assert.equal((await watch(account, [firstProject]))[0].id, first.id);
  const [separate] = await watch(otherAccount, [firstProject]);
  assert.notEqual(first.id, separate.id);
  await call("/connectors/" + second.id + "/disconnect", {});
  assert.equal(f.keychain.size, 2);
  const project = server.db.workspace(home, "Local");
  const rule = await call("/connector-subscriptions", {
    key: crypto.randomUUID(),
    connection: first.id,
    event: "issue.labeled",
    filter: "bug",
    project: project.id,
    instruction: "Investigate this issue.",
  });
  const sync = "/connectors/" + first.id + "/sync";
  f.label(2); // A distinct label addition can have exactly the baseline timestamp.
  f.label(3, "remove");
  await call(sync, {});
  await server.app.close();
  server = await open();
  f.clocks.now += 7200000;
  await Promise.all([call(sync, {}), call(endpoint(account) + "/repositories", {})]);
  assert.equal(f.clocks.refreshes, 1);
  const history = await call("/connectors/" + first.id + "/history");
  assert.deepEqual(
    history.map((e: { event_id: string }) => e.event_id),
    ["2"],
  );
  assert.equal(history[0].link, privateBase + "/" + firstProject + "/-/issues/22");
  assert.equal(history[0].decisions[0].subscription_id, rule);
  assert.ok(history[0].decisions[0].goal_id);
  f.clocks.now += 7200000;
  f.clocks.revoke = true;
  await call(sync, {}, 503);
  assert.equal(
    (await call("/connectors")).gitlab.accounts.find((a: { id: string }) => a.id === account).state,
    "unauthorized",
  );
  f.clocks.revoke = false;
  assert.equal(await authorize(instance), account);
  await call(sync, {});
  assert.equal((await watch(account, [secondProject]))[0].id, second.id);
  // A failed Keychain deletion must resume after restart without reviving a watch.
  const credentials = f.connectors.credentials;
  const remove = credentials.remove;
  credentials.remove = async () => { throw Error("Keychain unavailable"); };
  await call(endpoint(account) + "/disconnect", {}, 500);
  assert.equal(server.connectors.gitlab.account(account).state, "removing");
  await server.app.close();
  credentials.remove = remove;
  server = await open();
  server.connectors.start();
  await Promise.all(server.connectors.pending.values());
  assert.equal(server.connectors.gitlab.account(account).state, "disconnected");

  assert.equal(f.keychain.has(account), false);
  const view = await call("/connectors");
  assert.equal(view.subscriptions[0].enabled, 0);
  assert.equal(view.connections.find((c: { id: string }) => c.id === separate.id).state, "ready");
  assert.deepEqual(await call(endpoint(otherAccount) + "/repositories", {}), [
    { name: firstProject },
    { name: secondProject },
  ]);
  assert.equal(
    (await call("/connectors/" + first.id + "/history"))[0].decisions[0].goal_id,
    history[0].decisions[0].goal_id,
  );
});
