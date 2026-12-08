import assert from "node:assert/strict";
import { github } from "../../apps/api/src/connectors/github/index.ts";
import { DeviceAuthorization } from "../../apps/api/src/connectors/github/device.ts";

export function githubDeviceFixture(clock: () => number = Date.now) {
  const app = { clientId: "fixture_client", slug: "fixture-app" };
  const state = { installed: false, decision: "authorized", exchanges: 0, rotations: 0, repositoryReads: 0, failSource: "" };
  const repositories = [{ id: 99, full_name: "example/sample" }];
  const secrets = new Map<string, string>();
  const credentials = {
    async read(id: string) {
      return secrets.get(id);
    },
    async save(id: string, value: string) {
      secrets.set(id, value);
    },
    async remove(id: string) {
      secrets.delete(id);
    },
  };
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      body = new URLSearchParams(String(init?.body ?? ""));
    if (url.origin === "https://github.com") {
      assert.equal(init?.method, "POST");
      assert.equal(body.get("client_id"), app.clientId);
      assert.ok(!body.has("client_secret"));
      if (url.pathname === "/login/device/code") {
        assert.equal(body.get("scope"), "offline_access");
        return Response.json({
          device_code: "private_fixture_code",
          user_code: "ABCD-EFGH",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 1,
        });
      }
      assert.equal(url.pathname, "/login/oauth/access_token");
      if (body.get("grant_type") === "refresh_token") {
        assert.equal(body.get("refresh_token"), "ghr_fixture_" + state.rotations);
        state.rotations++;
      } else {
        assert.equal(body.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
        assert.equal(body.get("device_code"), "private_fixture_code");
        state.exchanges++;
        if (state.decision !== "authorized") return Response.json({ error: state.decision });
      }
      return Response.json({
        access_token: "ghu_fixture_" + state.rotations,
        refresh_token: "ghr_fixture_" + state.rotations,
        expires_in: 7200,
        refresh_token_expires_in: 200000,
      });
    }
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer ghu_fixture_" + state.rotations);
    if (url.pathname === "/user") return Response.json({ id: 7 });
    if (url.pathname === "/user/installations") {
      if (url.searchParams.get("page") === "1")
        return Response.json(
          { installations: [{ id: 2, app_slug: "unrelated" }] },
          { headers: { Link: '<https://api.github.com/user/installations?page=2>; rel="next"' } },
        );
      return Response.json({ installations: state.installed ? [{ id: 9, app_slug: app.slug }] : [] });
    }
    if (url.pathname === "/user/installations/9/repositories")
      return Response.json({
        repositories: state.installed ? repositories : [],
      });
    state.repositoryReads++;
    const item = repositories.find(r => ["/repos/" + r.full_name, "/repos/" + r.full_name + "/issues/events", "/repos/" + r.full_name + "/issues"].includes(url.pathname));
    if (!item) return new Response(null, { status: 404 });
    if (item.full_name === state.failSource) return new Response(null, { status: 503 });
    if (url.pathname === "/repos/" + item.full_name) return Response.json({ id: item.id });
    return Response.json([]);
  };
  const connectors = {
    device: new DeviceAuthorization(app, request, clock),
    providers: [github(request)],
    credentials,
  };
  return { state, repositories, secrets, connectors };
}
