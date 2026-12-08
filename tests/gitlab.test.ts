import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as createSocket } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";
import {
  gitlabFixture,
  freeLoopbackPort,
  firstProject,
  secondProject,
  privateBase,
  publicBase,
} from "./fixtures/gitlab.ts";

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
  credentials.remove = async () => {
    throw Error("Keychain unavailable");
  };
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

test("edit a migrated GitLab application, retain watches for its issuer and isolate a replacement service", async (t) => {
  const f = await gitlabFixture();
  const home = mkdtempSync(join(tmpdir(), "gitlab-edit-"));
  const instance = crypto.randomUUID(),
    oldAccount = crypto.randomUUID();
  const previous = new Store(home);
  previous.db.exec(
    "DROP TABLE gitlab_accounts; DROP TABLE gitlab_instances; DELETE FROM schema_migrations WHERE version = 41;",
  );
  previous.db.exec(readFileSync(new URL("../migrations/040_gitlab_accounts.sql", import.meta.url), "utf8"));
  previous.run("INSERT INTO gitlab_instances VALUES(?,?,?)", instance, privateBase, "first");
  previous.run(
    "INSERT INTO gitlab_accounts VALUES(?,?,?,?,'disconnected')",
    oldAccount,
    instance,
    "25",
    "sam",
  );
  previous.close();
  const open = () => createServer({ home, seed: false, worker: false, connectors: f.connectors });
  let server = await open();
  t.after(() => server.app.close());
  const root = "/connectors/gitlab/instances";
  async function post(path: string, payload: object, expected = 200) {
    const r = await server.app.inject({
      method: "POST",
      url: "/api/v1" + path,
      payload,
      headers: { "x-continuum-token": server.token },
    });
    assert.equal(r.statusCode, expected, r.body);
    return r.json().data;
  }
  const edit = (changes: object, revision: number, status = 200) =>
    post(root + "/" + instance, { base: privateBase, client_id: "first", revision, ...changes }, status);
  const saved = () => server.connectors.gitlab.view().instances.find((i) => i.id === instance)!;
  const start = () => post(root + "/" + instance + "/authorize", {});
  async function approve(session: { id: string; url: string }) {
    const r = await fetch(f.callback(session.url));
    assert.equal(r.status, 200);
    const result = await post("/connectors/gitlab/authorization/" + session.id + "/status", {});
    assert.equal(result.status, "authorized");
    return result.account;
  }
  const original = saved().redirect_uri;
  assert.equal(original, server.connectors.gitlab.pkce.redirect(privateBase));
  const callback = "http://127.0.0.1:" + (await freeLoopbackPort()) + "/team/finish";
  const session = await start();
  await edit({ redirect_uri: callback }, 1, 409);
  assert.equal(await approve(session), oldAccount);
  const [{ id: watch }] = await post("/connectors/gitlab/accounts/" + oldAccount + "/watch", {
    sources: [firstProject],
  });
  const subscription = await post("/connector-subscriptions", {
    key: crypto.randomUUID(),
    connection: watch,
    event: "issue.labeled",
    project: server.db.workspace(home, "Local").id,
    instruction: "Inspect this issue.",
    filter: "bug",
  });
  for (const redirect_uri of [
    "https://example.test/callback",
    "http://0.0.0.0:8000/callback",
    original + "?extra=1",
  ])
    await edit({ redirect_uri }, 1, 422);
  await edit({ redirect_uri: callback }, 1);
  await edit({}, 1, 409);
  await server.app.close();
  server = await open();
  assert.equal(saved().redirect_uri, callback);
  assert.equal(server.connectors.gitlab.account(oldAccount).state, "connected");
  await post("/connectors/" + watch + "/sync", {});
  await post(root, { base: publicBase, client_id: "other", redirect_uri: callback }, 409);
  await post(root, { base: privateBase, client_id: "duplicate" });
  await edit({ client_id: "duplicate" }, 2, 409);
  await edit({ client_id: "second", redirect_uri: callback }, 2);
  assert.equal(server.connectors.gitlab.account(oldAccount).state, "unauthorized");
  await assert.rejects(server.connectors.gitlab.access(oldAccount));
  const next = await start(),
    auth = new URL(next.url);
  assert.equal(auth.searchParams.get("redirect_uri"), callback);
  assert.equal(auth.searchParams.get("client_id"), "second");
  assert.equal(await approve(next), oldAccount);
  await post("/connectors/" + watch + "/sync", {});
  assert.equal(server.connectors.connection(watch).state, "ready");
  assert.equal(
    server.db.must("SELECT enabled FROM connector_subscriptions WHERE id=?", subscription).enabled,
    1,
  );
  await edit({ base: publicBase }, 3);
  assert.equal(saved().redirect_uri, server.connectors.gitlab.pkce.redirect(publicBase));
  assert.equal(server.connectors.gitlab.account(oldAccount).base, privateBase);
  assert.equal(f.keychain.has(oldAccount), false);
  assert.equal(server.connectors.connection(watch).state, "disconnected");
  assert.equal(
    server.db.must("SELECT enabled FROM connector_subscriptions WHERE id=?", subscription).enabled,
    0,
  );
  assert.notEqual(await approve(await start()), oldAccount);
});

test("manual GitLab PKCE accepts the matching callback once with the loopback port occupied", async (t) => {
  const f = await gitlabFixture();
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "gitlab-manual-")),
    seed: false,
    worker: false,
    connectors: f.connectors,
  });
  t.after(() => server.app.close());
  const occupied = createSocket().listen(f.connectors.gitlab.port, "127.0.0.1");
  await once(occupied, "listening");
  t.after(() => {
    if (occupied.listening) occupied.close();
  });
  const root = "/api/v1/connectors/gitlab";
  const post = (path: string, payload: object) =>
    server.app.inject({
      method: "POST",
      url: root + path,
      headers: { "x-continuum-token": server.token },
      payload,
    });
  const instance = server.connectors.gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
  const authorize = "/instances/" + instance + "/authorize";
  const start = async (redirect_uri?: string) => {
    const res = await post(authorize, { manual: true, redirect_uri });
    assert.equal(res.statusCode, 200, res.body);
    const { id, url } = res.json().data;
    const path = "/authorization/" + id;
    return { id, url, path, paste: (callback: string) => post(path + "/callback", { callback }) };
  };
  assert.equal((await post(authorize, {})).statusCode, 409);
  const custom = "https://signin.example.test:8443/gitlab/callback?team=a%20b";
  assert.equal((await post(authorize, { redirect_uri: custom })).statusCode, 422);
  for (const invalid of [
    "http://other.example/callback",
    "/relative",
    "https://user:password@signin.example.test/",
    custom + "#fragment",
    custom + "&state=preset",
  ]) {
    assert.equal((await post(authorize, { manual: true, redirect_uri: invalid })).statusCode, 422);
  }
  server.connectors.gitlab.saveConfiguration({ base: publicBase, client_id: "other" });
  const otherCallback = server.connectors.gitlab.pkce.redirect(publicBase);
  assert.equal(
    (await post(authorize, { manual: true, redirect_uri: otherCallback + "?team=a" })).statusCode,
    409,
  );
  const session = await start(custom);
  assert.equal(new URL(session.url).searchParams.get("redirect_uri"), custom);
  const redirect = f.callback(session.url);
  const pending = (await post(session.path + "/status", {})).json().data;
  assert.deepEqual(pending.manual, { instance, url: session.url });
  const wrongState = new URL(redirect);
  wrongState.searchParams.set("state", "different-attempt");
  const wrongTarget = new URL(redirect);
  wrongTarget.pathname = "/other-service";
  const wrongQuery = new URL(redirect);
  wrongQuery.searchParams.delete("team");
  for (const input of [
    wrongState.href,
    wrongTarget.href,
    wrongQuery.href,
    wrongQuery.href + "&team=elsewhere",
    redirect.href + "&team=duplicate",
    redirect.search,
    redirect.href + "&code=duplicate",
  ]) {
    const invalid = await session.paste(input);
    assert.equal(invalid.statusCode, 422);
    assert.ok(!invalid.body.includes(redirect.searchParams.get("code")!));
  }
  assert.equal(f.clocks.exchanges, 0);
  const responses = await Promise.all([session.paste(redirect.href), session.paste(redirect.href)]);
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409]);
  const result = (await post(session.path + "/status", {})).json().data;
  assert.equal(result.status, "authorized");
  assert.equal(result.manual, undefined);
  assert.equal((await post("/accounts/" + result.account + "/repositories", {})).statusCode, 200);

  const localOverride = "http://localhost:5678/custom-callback";
  const cancelled = await start(localOverride);
  assert.equal(new URL(cancelled.url).searchParams.get("redirect_uri"), localOverride);
  await post(cancelled.path + "/cancel", {});
  assert.equal((await cancelled.paste(f.callback(cancelled.url).href)).statusCode, 409);
  const expired = await start();
  const saved = server.connectors.gitlab.pkce.redirect(privateBase);
  assert.equal(new URL(expired.url).searchParams.get("redirect_uri"), saved);
  f.clocks.now += 300001;
  assert.equal((await expired.paste(f.callback(expired.url).href)).statusCode, 409);
  assert.equal((await post(expired.path + "/status", {})).json().data.status, "expired");
  const denied = await start();
  const refusal = f.callback(denied.url);
  refusal.searchParams.delete("code");
  refusal.searchParams.set("error", "access_denied");
  assert.equal((await denied.paste(refusal.href)).statusCode, 200);
  assert.equal((await post(denied.path + "/status", {})).json().data.status, "denied");
  assert.equal(f.clocks.exchanges, 1);
  await new Promise<void>((resolve) => occupied.close(() => resolve()));
  const automatic = (await post(authorize, {})).json().data;
  assert.equal(new URL(automatic.url).searchParams.get("redirect_uri"), saved);
  assert.equal(
    (await post("/authorization/" + automatic.id + "/callback", { callback: f.callback(automatic.url).href }))
      .statusCode,
    409,
  );
});

test("GitLab creation subscriptions skip baseline, edited and historical issues and survive restart", async (t) => {
  const f = await gitlabFixture();
  const home = mkdtempSync(join(tmpdir(), "gitlab-new-issues-"));
  const open = () => createServer({ home, seed: false, worker: false, connectors: f.connectors });
  let server = await open();
  t.after(() => server.app.close());
  const gitlab = server.connectors.gitlab;
  const instance = gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
  const attempt = await gitlab.start(instance, true);
  await gitlab.pkce.submitManual(attempt.id, f.callback(attempt.url).href);
  const [watch] = await server.connectors.watchGitLab(gitlab.pkce.status(attempt.id).account!, [
    firstProject,
  ]);
  const connection = watch.id!;
  // Upgrade a saved label-only cursor while an issue and label are waiting.
  const legacy = JSON.parse(server.connectors.connection(connection).cursor);
  delete legacy.baselineIssues;
  server.db.run("UPDATE connector_connections SET cursor=? WHERE id=?", JSON.stringify(legacy), connection);
  f.addedIssues.push({ ...f.newIssue });
  f.label(77);
  const key = crypto.randomUUID();
  await server.connectors.rule({
    key,
    event: "issue.created",
    filter: "",
    connection,
    project: server.db.workspace(home, "Local").id,
    instruction: "Triage each new issue",
  });
  assert.deepEqual(
    server.db.all("SELECT event_id FROM connector_events").map((r) => r.event_id),
    ["77"],
  );
  const time = f.newIssue.created_at;
  f.addedIssues.push(
    { ...f.newIssue, iid: 24 },
    { ...f.newIssue, iid: 25, created_at: "2020-01-01T00:00:00Z", updated_at: time },
  );
  f.label(78);
  await server.connectors.sync(connection);
  await server.app.close();
  server = await open();
  f.clocks.now += 10000;
  const later = new Date(f.clocks.now).toISOString();
  f.addedIssues[1].updated_at = later;
  f.addedIssues.push({ ...f.newIssue, iid: 26, created_at: later, updated_at: later });
  await server.connectors.sync(connection);
  await server.connectors.sync(connection);
  const created = server.db.all(
    "SELECT event_id FROM connector_decisions WHERE subscription_id=? AND goal_id IS NOT NULL ORDER BY rowid",
    key,
  );
  assert.deepEqual(
    created.map((r) => r.event_id),
    ["created:24", "created:26"],
  );
  assert.equal(server.db.all("SELECT * FROM goals").length, 2);
});
