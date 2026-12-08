import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import type { AddressInfo } from "node:net";

export const privateBase = "https://gitlab.example.test:8443/tools/gitlab";
export const publicBase = "https://gitlab.com";
export const firstProject = "Group/Subgroup/One";
export const secondProject = "Group/Two";
const epoch = Date.parse("2026-01-01T12:00:00Z");
type Event = {
  id: number;
  action: string;
  created_at: string;
  label: { name: string } | null;
};

export async function freeLoopbackPort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = (socket.address() as AddressInfo).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

export async function gitlabFixture() {
  const port = await freeLoopbackPort();
  const keychain = new Map<string, string>();
  const grants = new Map<string, URL>();
  const tokens = new Map<string, string>();
  const user = { id: 25, username: "sam" };
  const clocks = { now: epoch, refreshes: 0, exchanges: 0, revoke: false };
  const events: Event[] = [];
  function label(id: number, action = "add", name = "bug") {
    events.push({
      id,
      action,
      created_at: new Date(clocks.now).toISOString(),
      label: { name },
    });
  }
  events.push(
    JSON.parse(
      readFileSync(
        new URL("../../apps/api/src/connectors/gitlab/issue-label-added.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const newIssue: {
    iid: number;
    created_at: string;
    updated_at: string;
    title: string;
    description: string | null;
    issue_type: string;
  } = JSON.parse(
    readFileSync(new URL("../../apps/api/src/connectors/gitlab/issue-created.json", import.meta.url), "utf8"),
  );
  const addedIssues: Array<typeof newIssue> = [];
  const projects = [firstProject, secondProject].map((path_with_namespace, i) => ({
    id: i + 11,
    path_with_namespace,
  }));
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const base = [privateBase, publicBase].find((value) => url.href.startsWith(value + "/"));
    assert.ok(base);
    assert.equal(init?.redirect, "error");
    const path = decodeURIComponent(url.pathname.slice(new URL(base).pathname.replace(/\/$/, "").length));
    if (path === "/oauth/token") {
      const body = init?.body as URLSearchParams;
      assert.equal(body.has("client_secret"), false);
      if (body.get("grant_type") === "refresh_token") {
        clocks.refreshes++;
        assert.equal(tokens.get(body.get("refresh_token")!), base);
        if (clocks.revoke) return Response.json({ error: "invalid_grant" }, { status: 400 });
        tokens.delete(body.get("refresh_token")!);
      } else {
        const auth = grants.get(body.get("code")!);
        assert.ok(auth);
        assert.equal(auth.origin, url.origin);
        assert.equal(body.get("client_id"), auth.searchParams.get("client_id"));
        assert.equal(body.get("redirect_uri"), auth.searchParams.get("redirect_uri"));
        assert.equal(
          createHash("sha256").update(body.get("code_verifier")!).digest("base64url"),
          auth.searchParams.get("code_challenge"),
        );
        grants.delete(body.get("code")!);
        clocks.exchanges++;
      }
      const access = "access_fixture_" + crypto.randomUUID(),
        refresh = "refresh_fixture_" + crypto.randomUUID();
      tokens.set(access, base);
      tokens.set(refresh, base);
      return Response.json({
        access_token: access,
        refresh_token: refresh,
        scope: "read_api",
        expires_in: 3600,
      });
    }
    const bearer = new Headers(init?.headers).get("Authorization")?.slice(7);
    assert.equal(tokens.get(bearer ?? ""), base);
    if (path === "/api/v4/user") return Response.json(user);
    if (path === "/api/v4/projects") {
      assert.equal(url.searchParams.get("membership"), "true");
      const page = Number(url.searchParams.get("page"));
      return Response.json([projects[page - 1]], {
        headers: { "x-next-page": page === 1 ? "2" : "" },
      });
    }
    for (const project of projects) {
      const projectPath = "/api/v4/projects/" + project.path_with_namespace;
      if (path === projectPath) return Response.json(project);
      if (path === projectPath + "/issues") {
        const rows = [
          { iid: 22, created_at: events[0].created_at, updated_at: events.at(-1)!.created_at, title: "Fixture", description: null },
          ...(project.path_with_namespace === firstProject ? addedIssues : []),
        ];
        const after = Date.parse(url.searchParams.get("updated_after") ?? "");
        const visible = Number.isFinite(after)
          ? rows.filter(row => Date.parse(row.updated_at) >= after)
          : rows.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 1);
        return Response.json(visible, { headers: { Date: new Date(clocks.now).toUTCString() } });
      }
      if (path === projectPath + "/issues/22/resource_label_events") return Response.json(events);
      if (addedIssues.some(row => path === projectPath + "/issues/" + row.iid + "/resource_label_events")) return Response.json([]);
    }
    throw Error("Unexpected fixture path " + path);
  };
  function callback(authorize: string) {
    const auth = new URL(authorize);
    assert.equal(auth.searchParams.get("scope"), "read_api");
    assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
    const url = new URL(auth.searchParams.get("redirect_uri")!);
    const code = crypto.randomUUID();
    grants.set(code, auth);
    url.searchParams.append("state", auth.searchParams.get("state")!);
    url.searchParams.append("code", code);
    return url;
  }
  return {
    user,
    newIssue,
    addedIssues,
    clocks,
    callback,
    keychain,
    label,
    connectors: {
      gitlab: { port, request, clock: () => clocks.now },
      credentials: {
        async read(id: string) {
          return keychain.get(id);
        },
        async save(id: string, value: string) {
          keychain.set(id, value);
        },
        async remove(id: string) {
          keychain.delete(id);
        },
      },
    },
  };
}
