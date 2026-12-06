import { z } from "zod";
import { getGitHub } from "./http.ts";
import { Problem, uid } from "../../db.ts";
import { say } from "../../language.ts";
import { ReadFailure } from "../provider.ts";
import type { Credentials } from "../keychain.ts";

export type GithubApp = { clientId: string; slug: string };
export function githubApp(env = process.env): GithubApp | undefined {
  const clientId = env.CONTINUUM_GITHUB_CLIENT_ID;
  const slug = env.CONTINUUM_GITHUB_APP_SLUG;
  if (clientId === undefined && slug === undefined)
    return { clientId: "Iv23lixlaDQksrhdAh8K", slug: "continuum-workbench" };
  if (!clientId || !slug) return;
  if (/^[a-zA-Z0-9_.-]{8,80}$/.test(clientId) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    return { clientId, slug };
}
const token = z.string().regex(/^[A-Za-z0-9_.-]{1,1024}$/);
const duration = z.number().int().positive();
const grantResponse = z.object({
  access_token: token,
  expires_in: duration.optional(),
  refresh_token: token.optional(),
  refresh_token_expires_in: duration.optional(),
});
const storedGrant = z.object({
  clientId: z.string(),
  access: token,
  expires: z.number().nullable(),
  refresh: token.optional(),
  refreshExpires: z.number().optional(),
  installation: z.number().int().positive().optional(),
});
export type Grant = Omit<z.infer<typeof storedGrant>, "installation">;
const prefix = "device1_";
type Repo = { id: number; name: string; installation: number };
type Attempt = {
  deadline: number;
  next: number;
  interval: number;
  code: string;
  phase: "pending" | "choose" | "denied" | "expired";
  grant?: Grant;
  saving?: boolean;
  saved?: { name: string; id: string };
  account?: string;
};
const repo = z.object({ id: z.number().int().positive(), full_name: z.string() });
const installation = z.object({ id: z.number().int().positive(), app_slug: z.string() });

export class DeviceAuthorization {
  app?: GithubApp;
  request: typeof fetch;
  clock: () => number;
  attempts = new Map<string, Attempt>();
  constructor(app = githubApp(), request = fetch, clock = Date.now) {
    this.app = app;
    this.request = request;
    this.clock = clock;
  }
  async oauth(path: string, params: Record<string, string>) {
    const res = await this.request("https://github.com/login/" + path, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new ReadFailure("retry");
    return await res.json();
  }
  discardExpired() {
    for (const [id, attempt] of this.attempts)
      if (attempt.deadline <= this.clock() && !attempt.saving) this.attempts.delete(id);
  }
  async start() {
    if (!this.app) throw new Problem(say("GitHub browser authorization has not been configured."), 503);
    this.discardExpired();
    if (this.attempts.size >= 32)
      throw new Problem(say("Too many pending authorizations. Try again later."), 429);
    const result = await this.oauth("device/code", { client_id: this.app.clientId, scope: "offline_access" });
    if (result.error)
      throw new Problem(say("GitHub could not start device authorization. Check the app registration."), 503);
    const data = z
      .object({
        device_code: z.string().min(1),
        user_code: z.string().min(1),
        expires_in: duration,
        interval: duration.default(5),
        verification_uri: z.literal("https://github.com/login/device"),
      })
      .parse(result);
    const id = uid(),
      now = this.clock(),
      deadline = now + data.expires_in * 1000;
    this.attempts.set(id, {
      deadline,
      next: now + data.interval * 1000,
      interval: data.interval,
      code: data.device_code,
      phase: "pending",
    });
    return { id, userCode: data.user_code, expiresAt: deadline, interval: data.interval };
  }
  private toGrant(result: unknown, clientId: string): Grant {
    const data = grantResponse.parse(result),
      now = this.clock();
    return {
      clientId,
      access: data.access_token,
      expires: data.expires_in ? now + data.expires_in * 1000 : null,
      refresh: data.refresh_token,
      refreshExpires: data.refresh_token_expires_in ? now + data.refresh_token_expires_in * 1000 : undefined,
    };
  }
  async poll(id: string) {
    const attempt = this.attempts.get(id);
    if (!attempt || (!attempt.saving && this.clock() >= attempt.deadline)) {
      this.attempts.delete(id);
      return { phase: "expired", interval: 0 };
    }
    if (attempt.phase !== "pending") return { phase: attempt.phase, interval: 0 };
    const remaining = Math.ceil((attempt.next - this.clock()) / 1000);
    if (remaining > 0)
      return { phase: "pending", interval: Number.isFinite(remaining) ? remaining : attempt.interval };
    attempt.next = Infinity;
    try {
      const r = await this.oauth("oauth/access_token", {
        client_id: this.app!.clientId,
        device_code: attempt.code,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      if (!this.attempts.has(id) || this.clock() >= attempt.deadline) {
        this.attempts.delete(id);
        return { phase: "expired", interval: 0 };
      }
      if (r.error === "slow_down") attempt.interval = Math.max(attempt.interval + 5, Number(r.interval) || 0);
      else if (r.error === "access_denied") attempt.phase = "denied";
      else if (
        ["expired_token", "token_expired", "incorrect_device_code", "bad_verification_code"].includes(r.error)
      )
        attempt.phase = "expired";
      else if (r.error && r.error !== "authorization_pending")
        throw new Problem(say("GitHub could not complete authorization. Start again."), 422);
      else if (!r.error) {
        attempt.grant = this.toGrant(r, this.app!.clientId);
        attempt.phase = "choose";
        attempt.deadline = this.clock() + 600000;
      }
      if (attempt.phase !== "pending") attempt.code = "";
      return { phase: attempt.phase, interval: attempt.interval };
    } finally {
      attempt.next = this.clock() + attempt.interval * 1000;
    }
  }
  cancel(id: string) {
    const attempt = this.attempts.get(id);
    if (attempt?.saving) throw new Problem(say("The connection is being saved."), 409);
    this.attempts.delete(id);
    return true;
  }
  private ready(id: string) {
    const attempt = this.attempts.get(id);
    if (!attempt || attempt.phase !== "choose" || !attempt.grant || attempt.deadline <= this.clock())
      throw new Problem(say("GitHub authorization expired. Start again."), 410);
    return { attempt, grant: attempt.grant };
  }
  private async *pages(path: string, access: string) {
    for (let page = 1; ; page++) {
      const { data, more } = await getGitHub(this.request, path + "?per_page=100&page=" + page, access);
      yield data;
      if (!more) return;
    }
  }
  private async *repositories(access: string, installationId: number) {
    for await (const page of this.pages("user/installations/" + installationId + "/repositories", access))
      for (const r of z.array(repo).parse(page.repositories))
        yield { id: r.id, name: r.full_name, installation: installationId };
  }
  async list(id: string) {
    return this.available(this.ready(id).grant.access);
  }
  async available(access: string) {
    const list: Repo[] = [];
    for await (const page of this.pages("user/installations", access))
      for (const inst of z.array(installation).parse(page.installations)) {
        if (inst.app_slug !== this.app!.slug) continue;
        for await (const r of this.repositories(access, inst.id)) list.push(r);
      }
    return list;
  }
  async userId(access: string) {
    const { data } = await getGitHub(this.request, "user", access);
    return String(z.number().int().positive().parse(data.id));
  }
  async saveAccount(id: string, persist: (grant: Grant) => Promise<string>) {
    const previous = this.attempts.get(id);
    if (previous?.account && previous.deadline > this.clock()) return previous.account;
    const { attempt, grant } = this.ready(id);
    if (attempt.saving) throw new Problem(say("The connection is being saved."), 409);
    attempt.saving = true;
    try {
      attempt.account = await persist(grant);
      attempt.grant = undefined;
      return attempt.account;
    } finally {
      attempt.saving = false;
    }
  }
  async finish(
    id: string,
    source: string,
    connect: (r: Repo, access: string, stored: string) => Promise<string>,
  ) {
    const previous = this.attempts.get(id);
    if (previous?.saved && previous.saved.name === source && previous.deadline > this.clock())
      return previous.saved.id;
    const { attempt, grant } = this.ready(id);
    if (attempt.saving) throw new Problem(say("The connection is being saved."), 409);
    attempt.saving = true;
    try {
      const r = (await this.list(id)).find((r) => r.name.toLowerCase() === source.toLowerCase());
      if (!r) throw new Problem(say("Choose a repository granted to the Continuum GitHub App."), 403);
      const key = await connect(r, grant.access, this.encode(grant, r.installation));
      attempt.saved = { name: source, id: key };
      attempt.grant = undefined;
      return key;
    } finally {
      attempt.saving = false;
    }
  }
  encode(grant: Grant, installation?: number) {
    return prefix + Buffer.from(JSON.stringify({ ...grant, installation })).toString("base64url");
  }
  async loadGrant(id: string, credentials: Credentials) {
    const value = await credentials.read(id);
    if (!value?.startsWith(prefix)) return value;
    let bundle: unknown;
    try {
      bundle = JSON.parse(Buffer.from(value.slice(prefix.length), "base64url").toString());
    } catch {
      throw new ReadFailure("access");
    }
    const parsed = storedGrant.safeParse(bundle);
    if (!parsed.success) throw new ReadFailure("access");
    let grant: Grant = parsed.data;
    if (grant.expires !== null && grant.expires <= this.clock() + 60000) {
      if (!grant.refresh || (grant.refreshExpires !== undefined && grant.refreshExpires <= this.clock()))
        throw new ReadFailure("access");
      const r = await this.oauth("oauth/access_token", {
        client_id: grant.clientId,
        grant_type: "refresh_token",
        refresh_token: grant.refresh,
      });
      if (r.error)
        throw new ReadFailure(
          ["bad_refresh_token", "invalid_grant", "incorrect_client_credentials"].includes(r.error)
            ? "access"
            : "retry",
        );
      grant = this.toGrant(r, grant.clientId);
      await credentials.save(id, this.encode(grant, parsed.data.installation));
    }
    return { ...grant, installation: parsed.data.installation };
  }
  async verifyInstallation(access: string, installationId: number, identity: string) {
    for await (const r of this.repositories(access, installationId))
      if (String(r.id) === identity) return access;
    throw new ReadFailure("access");
  }
  async credential(id: string, identity: string, credentials: Credentials) {
    const grant = await this.loadGrant(id, credentials);
    if (!grant || typeof grant === "string") return grant;
    if (!grant.installation) throw new ReadFailure("access");
    return this.verifyInstallation(grant.access, grant.installation, identity);
  }
}
