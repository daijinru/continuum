import { z } from "zod";
import type { GitLabConfiguration } from "../../../../../packages/contracts/src/connectors.ts";
import { Problem, uid, type Store } from "../../db.ts";
import { say } from "../../language.ts";
import type { Credentials } from "../keychain.ts";
import { ReadFailure } from "../provider.ts";
import { gitlabGet, instanceBase, pages, project } from "./api.ts";
import { GitLabPKCE } from "./pkce.ts";

const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().optional(),
});
const stored = z.object({
  access: z.string(),
  refresh: z.string(),
  expires: z.number(),
});
export type GitLabOptions = {
  request?: typeof fetch;
  port?: number;
  clock?: () => number;
};

export class GitLabAccounts {
  db: Store;
  credentials: Credentials;
  request: typeof fetch;
  clock: () => number;
  pkce: GitLabPKCE;
  private pending = new Map<string, Promise<unknown>>();
  constructor(db: Store, credentials: Credentials, options: GitLabOptions = {}) {
    this.db = db;
    this.credentials = credentials;
    this.request = options.request ?? fetch;
    this.clock = options.clock ?? Date.now;
    this.pkce = new GitLabPKCE(options.port, this.clock);
  }
  private async serial<T>(id: string, job: () => Promise<T>) {
    const result = (this.pending.get(id) ?? Promise.resolve()).catch(() => {}).then(job);
    this.pending.set(id, result);
    try {
      return await result;
    } finally {
      if (this.pending.get(id) === result) this.pending.delete(id);
    }
  }
  private instances() {
    return this.db
      .all("SELECT id,base,client_id,redirect_uri,revision FROM gitlab_instances ORDER BY base")
      .map((row) => ({
        id: row.id,
        base: row.base,
        client_id: row.client_id,
        revision: row.revision,
        redirect_uri: row.redirect_uri ?? this.pkce.redirect(row.base),
      }));
  }
  view() {
    return {
      instances: this.instances(),
      accounts: this.db.all("SELECT id,instance,base,username,state FROM gitlab_accounts ORDER BY username"),
    };
  }
  private checkCallback(base: string, redirect: string, instances = this.instances(), currentId?: string) {
    const target = new URL(redirect);
    target.search = "";
    if (
      instances.some(
        (i) => i.id !== currentId && i.base !== base && new URL(i.redirect_uri).href === target.href,
      )
    )
      throw new Problem(
        say("Another GitLab service uses this callback. Choose a different path or port."),
        409,
      );
  }
  saveConfiguration(input: GitLabConfiguration, edit?: { id: string; revision: number }) {
    const base = instanceBase(input.base);
    const redirect = this.pkce.configuredRedirect(base, input.redirect_uri);
    return this.db.tx(() => {
      const instances = this.instances();
      const current = edit && this.db.must("SELECT * FROM gitlab_instances WHERE id=?", edit.id);
      if (current && current.revision !== edit?.revision)
        throw new Problem(say("This application changed. Reopen its settings and try again."), 409);
      const duplicate = instances.find(
        (i) => i.base === base && i.client_id === input.client_id && i.id !== edit?.id,
      );
      if (duplicate) {
        if (!edit && (!input.redirect_uri || duplicate.redirect_uri === redirect))
          return duplicate.id as string;
        throw new Problem(say("This application already exists. Edit its saved settings."), 409);
      }
      this.checkCallback(base, redirect, instances, edit?.id);
      if (!current) {
        const id = uid();
        this.db.run(
          "INSERT INTO gitlab_instances(id,base,client_id,redirect_uri) VALUES(?,?,?,?)",
          id,
          base,
          input.client_id,
          redirect,
        );
        return id;
      }
      if (
        current.base === base &&
        current.client_id === input.client_id &&
        (current.redirect_uri ?? this.pkce.redirect(base)) === redirect
      )
        return current.id as string;
      if (this.pkce.authorizing(current.id))
        throw new Problem(say("Finish or cancel this GitLab sign-in before editing the application."), 409);
      if (current.base !== base) {
        this.db.run(
          "UPDATE gitlab_accounts SET state='removing' WHERE instance=? AND base=? AND state!='disconnected'",
          current.id,
          current.base,
        );
        this.db.run(
          `UPDATE connector_subscriptions SET enabled=0,revision=revision+1 WHERE enabled=1 AND connection_id IN
          (SELECT c.id FROM connector_connections c JOIN gitlab_accounts a ON c.provider='gitlab:'||a.id
           WHERE a.instance=? AND a.base=?)`,
          current.id,
          current.base,
        );
      } else if (current.client_id !== input.client_id) {
        this.db.run(
          "UPDATE gitlab_accounts SET state='unauthorized' WHERE instance=? AND base=? AND state='connected'",
          current.id,
          base,
        );
        this.db.run(
          `UPDATE connector_connections SET state='access' WHERE state IN ('ready','retry') AND provider IN
          (SELECT 'gitlab:'||id FROM gitlab_accounts WHERE instance=? AND base=?)`,
          current.id,
          base,
        );
      }
      this.db.run(
        "UPDATE gitlab_instances SET base=?,client_id=?,redirect_uri=?,revision=revision+1 WHERE id=?",
        base,
        input.client_id,
        redirect,
        current.id,
      );
      return current.id as string;
    });
  }
  account(id: string) {
    return this.db.must(
      `SELECT a.*,i.base AS configured_base,i.client_id FROM gitlab_accounts a
      JOIN gitlab_instances i ON i.id=a.instance WHERE a.id=?`,
      id,
    );
  }
  async token(base: string, clientId: string, params: Record<string, string>) {
    const res = await this.request(base + "/oauth/token", {
      method: "POST",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ ...params, client_id: clientId }),
    });
    if (!res.ok) throw new ReadFailure([400, 401, 403].includes(res.status) ? "access" : "retry");
    const value = tokens.parse(await res.json());
    if (value.scope && value.scope.trim() !== "read_api") throw new ReadFailure("access");
    return {
      access: value.access_token,
      refresh: value.refresh_token,
      expires: this.clock() + value.expires_in * 1000,
    };
  }
  private async save(id: string, value: z.infer<typeof stored>) {
    await this.credentials.save(id, Buffer.from(JSON.stringify(value)).toString("base64url"));
  }
  start(instance: string, manual = false, override?: string) {
    const { base, client_id, redirect_uri } = this.db.must(
      "SELECT base,client_id,redirect_uri FROM gitlab_instances WHERE id=?",
      instance,
    );
    const redirect =
      manual && override ? this.pkce.manualRedirect(override) : (redirect_uri ?? this.pkce.redirect(base));
    if (manual && override) this.checkCallback(base, redirect);
    return this.pkce.start(
      { instance, base, clientId: client_id, manual, redirect },
      async (code, verifier, redirect) => {
        const grant = await this.token(base, client_id, {
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          redirect_uri: redirect,
        });
        const { data } = await gitlabGet(this.request, base, "user", grant.access);
        const user = z
          .object({
            id: z.number().int().positive(),
            username: z.string().min(1),
          })
          .parse(data);
        this.db.run(
          "INSERT OR IGNORE INTO gitlab_accounts(id,instance,base,user_id,username,state) VALUES(?,?,?,?,?,'disconnected')",
          uid(),
          instance,
          base,
          String(user.id),
          user.username,
        );
        const { id } = this.db.must(
          "SELECT id FROM gitlab_accounts WHERE instance=? AND base=? AND user_id=?",
          instance,
          base,
          String(user.id),
        );
        return this.serial(id, async () => {
          if (this.account(id).state === "removing") throw new ReadFailure("retry");
          await this.save(id, grant);
          this.db.run(
            "UPDATE gitlab_accounts SET username=?,state='connected' WHERE id=?",
            user.username,
            id,
          );
          this.db.run(
            "UPDATE connector_connections SET state='retry',failures=0,next_check=? WHERE provider=? AND state='access'",
            new Date().toISOString(),
            "gitlab:" + id,
          );
          return id as string;
        });
      },
    );
  }
  access(id: string) {
    return this.serial(id, async () => {
      const account = this.account(id);
      if (account.state !== "connected" || account.base !== account.configured_base)
        throw new ReadFailure("access");
      try {
        const value = await this.credentials.read(id);
        if (!value) throw new ReadFailure("access");
        let grant = stored.parse(JSON.parse(Buffer.from(value, "base64url").toString()));
        if (this.clock() + 60000 >= grant.expires) {
          grant = await this.token(account.base, account.client_id, {
            grant_type: "refresh_token",
            refresh_token: grant.refresh,
          });
          await this.save(id, grant);
        }
        return grant.access;
      } catch (error) {
        if (error instanceof ReadFailure && error.state === "access")
          this.db.run("UPDATE gitlab_accounts SET state='unauthorized' WHERE id=? AND state='connected'", id);
        throw error;
      }
    });
  }
  async catalog(id: string) {
    try {
      const token = await this.access(id),
        { base } = this.account(id);
      const projects = [];
      for await (const p of pages(
        this.request,
        base,
        "projects?membership=true&order_by=id&sort=asc",
        token,
        project,
      ))
        projects.push(p);
      return { token, projects };
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem(
        error instanceof ReadFailure && error.state === "access"
          ? say("Reconnect this GitLab account.")
          : say("Could not load GitLab projects. Check network access and try again."),
        503,
      );
    }
  }
  remove(id: string) {
    return this.serial(id, async () => {
      await this.credentials.remove(id);
      this.db.run("UPDATE gitlab_accounts SET state='disconnected' WHERE id=?", id);
    });
  }
}
