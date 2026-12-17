import { requireSource } from "../bot-connectors.ts";
import { botFolders, checkDestination } from "../bot-folders.ts";
import { Problem, now, uid, type Row } from "../db.ts";
import { language, say } from "../language.ts";
import type { Service } from "../service.ts";
import type { RuleInput } from "../../../../packages/contracts/src/connectors.ts";
import { acceptEvents, after, connectionView } from "./intake.ts";
import { github } from "./github/index.ts";
import { DeviceAuthorization } from "./github/device.ts";
import { GitHubAccounts } from "./github/accounts.ts";
import { GitLabAccounts, type GitLabOptions } from "./gitlab/accounts.ts";
import { gitlabProvider } from "./gitlab/api.ts";
import { keychain, type Credentials } from "./keychain.ts";
import { ReadFailure, type Connector } from "./provider.ts";

export type ConnectorOptions = { providers?: Connector[]; credentials?: Credentials; device?: DeviceAuthorization; gitlab?: GitLabOptions };
const interval = 5 * 60_000;
function failureMessage(state: string) {
  if (state === "gap") return say("Event history has a gap. Review it before choosing a new starting point.");
  if (state === "access") return say("Check the repository and its read permission, then reconnect.");
  return say("Source sync failed. Continuum will retry after the indicated time.");
}

export class Connectors {
  service: Service;
  providers: Map<string, Connector>;
  credentials: Credentials;
  device: DeviceAuthorization;
  accounts: GitHubAccounts;
  gitlab: GitLabAccounts;
  pending = new Map<string, Promise<unknown>>();
  timer?: ReturnType<typeof setInterval>;
  constructor(service: Service, options: ConnectorOptions = {}) {
    this.service = service;
    this.providers = new Map((options.providers ?? [github()]).map((p) => [p.info.id, p]));
    this.credentials = options.credentials ?? keychain;
    this.device = options.device ?? new DeviceAuthorization();
    this.gitlab = new GitLabAccounts(this.db, this.credentials, options.gitlab);
    this.accounts = new GitHubAccounts(this.db, this.device, this.credentials);
  }
  get db() {
    return this.service.db;
  }
  view() {
    const gitlab = this.gitlab.view();
    return {
      gitlab,
      providers: [...this.providers.values(), ...gitlab.accounts.map(a => this.provider("gitlab:" + a.id))].map(p => p.info),
      ...connectionView(this.db),
      githubCanManage: !!this.accounts.current() || !!this.legacyGitHubConnections().length,
      githubInstallUrl: this.device.app ? "https://github.com/apps/" + this.device.app.slug + "/installations/new" : null,
    };
  }
  connection(id: string) {
    return this.db.must("SELECT * FROM connector_connections WHERE id=?", id);
  }
  provider(id: string) {
    if (id.startsWith("gitlab:")) {
      const account = this.gitlab.account(id.slice(7));
      return gitlabProvider(account.id, account.base, this.gitlab.request);
    }
    const p = this.providers.get(id);
    if (!p) throw new Problem(say("Unknown connector."));
    return p;
  }
  async serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(task);
    this.pending.set(key, next);
    try {
      return await next;
    } finally {
      if (this.pending.get(key) === next) this.pending.delete(key);
    }
  }
  key(c: Row) {
    return c.provider + "/" + c.source;
  }
  start() {
    const tick = () => {
      this.device.discardExpired();
      for (const { id } of this.db.all("SELECT id FROM gitlab_accounts WHERE state='removing'")) {
        if (!this.pending.has("gitlab-management/" + id)) void this.removeGitLab(id).catch(() => {});
      }
      const due = this.db.all(
        `SELECT * FROM connector_connections WHERE state IN ('ready','retry','disconnecting')
        AND next_check<=? ORDER BY next_check LIMIT 8`,
        now(),
      );
      for (const c of due) {
        if (this.pending.size >= 2 || this.pending.has(this.key(c))) continue;
        const job = c.state === "disconnecting" ? this.disconnect(c.id) : this.sync(c.id);
        void job.catch(() => {});
      }
    };
    tick();
    this.timer = setInterval(tick, 10000);
    this.timer.unref();
  }
  async stop() {
    clearInterval(this.timer);
    this.device.attempts.clear();
    await this.gitlab.pkce.stop();
    await Promise.allSettled(this.pending.values());
  }

  private legacyGitHubConnections() {
    return this.db.all(`SELECT * FROM connector_connections WHERE provider='github' AND github_account IS NULL
      AND has_secret!=0 AND state NOT IN ('disconnected','disconnecting') ORDER BY last_success DESC`);
  }
  // A shared watch has no per-repository secret. Keep the old marker until Keychain
  // confirms deletion so an interrupted upgrade can finish cleanup on its next sync.
  private async clearReplacedSecret(id: string) {
    await this.credentials.remove(id);
    this.db.run("UPDATE connector_connections SET has_secret=0 WHERE id=?", id);
  }
  async managementAccount() {
    const current = this.accounts.current();
    if (current) return current;
    for (const candidate of this.legacyGitHubConnections()) {
      const account = await this.serial(this.key(candidate), async () => {
        const saved = this.accounts.current();
        if (saved) return saved;
        const c = this.connection(candidate.id);
        if (c.github_account || ["disconnected","disconnecting"].includes(c.state)) return;
        try {
          const grant = await this.device.loadGrant(c.id, this.credentials);
          if (!grant || typeof grant === "string" || !grant.installation || grant.clientId !== this.device.app?.clientId) return;
          const id = await this.accounts.remember(grant);
          this.db.run("UPDATE connector_connections SET github_account=?,github_installation=?,has_secret=1 WHERE id=?", id, grant.installation, c.id);
          await this.clearReplacedSecret(c.id);
          return id;
        } catch (error) {
          if (!(error instanceof ReadFailure) || error.state !== "access") throw error;
        }
      });
      if (account) return account;
    }
    return this.accounts.current() ?? null;
  }
  async watchRepositories(account: string, sources: string[]) {
    const { access, repositories } = await this.accounts.catalog(account);
    const allowed = new Map(repositories.map(r => [r.name.toLowerCase(), r]));
    return this.applyWatches(sources.map(s => s.toLowerCase()), async source => {
      const repo = allowed.get(source);
      if (!repo) throw new Problem(say("Choose a repository granted to the Continuum GitHub App."), 403);
      return this.connect("github", source, { access, account, installation: repo.installation, repository: repo.id });
    });
  }
  watchGitLab(account: string, sources: string[]) {
    return this.serial("gitlab-management/" + account, async () => {
      const { token, projects } = await this.gitlab.catalog(account);
      const allowed = new Map(projects.map(p => [p.path_with_namespace, p.id]));
      return this.applyWatches(sources, async source => {
        const repository = allowed.get(source);
        if (!repository) throw new Problem(say("Choose a project from this GitLab account."), 403);
        return this.connect("gitlab:" + account, source, { access: token, repository, gitlab: true });
      });
    });
  }
  removeGitLab(account: string) {
    return this.serial("gitlab-management/" + account, async () => {
      if (this.gitlab.account(account).state === "disconnected") return true;
      this.db.run("UPDATE gitlab_accounts SET state='removing' WHERE id=?", account);
      for (const row of this.db.all("SELECT id FROM connector_connections WHERE provider=? AND state!='disconnected'", "gitlab:" + account))
        await this.disconnect(row.id);
      await this.gitlab.remove(account);
      return true;
    });
  }
  private async applyWatches(sources: string[], connect: (source: string) => Promise<string>) {
    const results = [];
    for (const source of new Set(sources)) {
      try {
        const id = await connect(source);
        results.push({ source, id });
      } catch (error) {
        results.push({ source, error: error instanceof Problem ? error.message : say("The service could not process this request.") });
      }
    }
    return results;
  }

  async connect(provider: string, input: string, device?: { access: string; repository: number } & (
    { secret: string } | { account: string; installation: number } | { gitlab: true }
  )) {
    if (provider.startsWith("gitlab:") && !(device && "gitlab" in device))
      throw new Problem(say("Choose a project from this GitLab account."), 403);
    const adapter = this.provider(provider),
      source = adapter.normalize(input);
    return this.serial(provider + "/" + source, async () => {
      let old = this.db.one(
        "SELECT * FROM connector_connections WHERE provider=? AND source=? AND state!='disconnected'",
        provider,
        source,
      );
      let identity: string, cursor: string;
      try {
        identity = await adapter.identify(source, device?.access);
        if (device && identity !== String(device.repository)) throw new ReadFailure("access");
        if (old && identity !== old.identity) throw new ReadFailure("access");
        old ??= this.db.one(
          "SELECT * FROM connector_connections WHERE provider=? AND source=? AND identity=?",
          provider,
          source,
          identity,
        );
        // Validate issue read permission even when reusing a saved cursor.
        const head = (await adapter.read(source, device?.access, null)).cursor;
        cursor = !old || old.state === "disconnected" || old.state === "disconnecting" ? head : old.cursor;
      } catch (error) {
        if (error instanceof ReadFailure && error.state === "access")
          throw new Problem(failureMessage("access"));
        throw new Problem(
          say("Could not verify this source. Check connectivity or API limits and try again."),
          503,
        );
      }
      const id = old?.id ?? uid();
      // A pending cleanup record lets a restart remove a credential from interrupted setup.
      if (!old)
        this.db.run(
          `INSERT INTO connector_connections(id,provider,source,identity,state,cursor,next_check)
        VALUES(?,?,?,?,'disconnecting',?,?)`,
          id,
          provider,
          source,
          identity,
          cursor,
          now(),
        );
      const shared = device && "account" in device ? device : undefined;
      const replacedSecret = !!(old?.has_secret || (old && !old.github_account && old.state === "disconnecting"));
      if (device && "secret" in device) await this.credentials.save(id, device.secret);
      else if (!device && old && (old.has_secret || old.state === "disconnecting")) await this.credentials.remove(id);
      const state = old?.state === "gap" ? "gap" : "ready";
      this.db.run(
        `UPDATE connector_connections SET github_account=?,github_installation=?,cursor=?,has_secret=?,state=?,failures=0,next_check=?,
        last_success=CASE WHEN last_success IS NULL OR state='disconnected' THEN ? ELSE last_success END WHERE id=?`,
        shared?.account ?? null,
        shared?.installation ?? null,
        cursor,
        Number(shared ? replacedSecret : !!device && "secret" in device),
        state,
        now(),
        now(),
        id,
      );
      if (shared && replacedSecret) await this.clearReplacedSecret(id);
      return id as string;
    });
  }
  async read(c: Row, baseline = false) {
    if (["disconnected", "disconnecting"].includes(c.state))
      throw new Problem(say("Reconnect this source first."));
    if (c.state === "access" || (c.state === "gap" && !baseline)) throw new Problem(failureMessage(c.state));
    if (c.state === "retry" && c.next_check > now()) throw new Problem(failureMessage("retry"), 429);
    try {
      const adapter = this.provider(c.provider);
      let token: string | undefined;
      if (c.provider.startsWith("gitlab:")) {
        token = await this.gitlab.access(c.provider.slice(7));
      } else if (c.github_account) {
        if (c.has_secret) await this.clearReplacedSecret(c.id);
        const access = await this.accounts.access(c.github_account);
        token = await this.device.verifyInstallation(access, c.github_installation, c.identity);
      } else if (c.has_secret) {
        token = c.provider === "github"
          ? await this.device.credential(c.id, c.identity, this.credentials)
          : await this.credentials.read(c.id);
      }
      // Early profiles did not record credential presence (-1). Resolve it on a successful read.
      if ((c.has_secret === 1 && !token) || (await adapter.identify(c.source, token)) !== c.identity)
        throw new ReadFailure("access");
      const batch = await adapter.read(c.source, token, baseline ? null : c.cursor);
      this.db.tx(() => {
        acceptEvents(this.service, c.id, batch.events);
        this.db.run(
          "UPDATE connector_connections SET cursor=?,has_secret=?,state='ready',last_success=?,next_check=?,failures=0 WHERE id=?",
          batch.cursor,
          Number(!c.provider.startsWith("gitlab:") && !c.github_account && !!token),
          now(),
          after(interval),
          c.id,
        );
      });
    } catch (err) {
      const f = err instanceof ReadFailure ? err : new ReadFailure("retry");
      this.db.run(
        "UPDATE connector_connections SET state=?,failures=failures+1,next_check=? WHERE id=?",
        f.state,
        after(Math.max(f.retryAfter, Math.min(interval * 2 ** Math.min(c.failures, 6), 3600000))),
        c.id,
      );
      throw new Problem(failureMessage(f.state), 503);
    }
  }
  async sync(id: string, baseline = false) {
    return this.serial(this.key(this.connection(id)), async () => {
      const c = this.connection(id);
      if (baseline && c.state !== "gap") throw new Problem(say("Only a history gap can be rebaselined."));
      await this.read(c, baseline);
      return true;
    });
  }
  async disconnect(id: string) {
    return this.serial(this.key(this.connection(id)), async () => {
      if (this.connection(id).state === "disconnected") return true;
      this.db.tx(() => {
        this.db.run(
          "UPDATE connector_connections SET state='disconnecting',next_check=? WHERE id=?",
          after(interval),
          id,
        );
        this.db.run(
          "UPDATE connector_subscriptions SET enabled=0,revision=revision+1 WHERE connection_id=? AND enabled=1",
          id,
        );
      });
      if (!this.connection(id).provider.startsWith("gitlab:")) await this.credentials.remove(id);
      this.db.run("UPDATE connector_connections SET state='disconnected',has_secret=0,github_account=NULL,github_installation=NULL WHERE id=?", id);
      return true;
    });
  }
  rule(input: RuleInput) {
    const c = this.connection(input.connection);
    return this.serial(this.key(c), async () => {
      const event = this.provider(c.provider).info.events.find((e) => e.type === input.event);
      if (!event) throw new Problem(say("Unsupported event."));
      if (event.field && !input.filter) throw new Problem(say("Enter a value for the subscription filter."));
      if (!event.field && input.filter) throw new Problem(say("This event does not take a filter."));
      if (input.botId) this.db.must("SELECT id FROM custom_bots WHERE id=?",input.botId);
      const prior = !input.id && this.db.one("SELECT s.*,b.bot_id FROM connector_subscriptions s LEFT JOIN subscription_bots b ON b.subscription_id=s.id WHERE s.id=?", input.key);
      if (prior) {
        if (
          prior.connection_id === c.id &&
          prior.event_type === input.event &&
          prior.filter === input.filter &&
          prior.project_id === input.project &&
          prior.bot_id === (input.botId ?? null) &&
          prior.instruction === input.instruction
        )
          return input.key;
        throw new Problem(say("Subscription changed. Refresh and try again."), 409);
      }
      // Drain the old rules first. Activation begins at the observed boundary, including on resume.
      await this.read(this.connection(c.id));
      return this.db.tx(() => {
        if (!this.db.projects().some((p) => p.id === input.project && p.enabled))
          throw new Problem(say("Choose an authorized project."));
        requireSource(this.db,input.botId,c.id);
        if (input.botId) checkDestination(botFolders(this.db,input.botId),input.project);
        if (input.id) {
          if (
            !this.db.run(
              `UPDATE connector_subscriptions SET event_type=?,filter=?,project_id=?,instruction=?,language=?,revision=revision+1
            WHERE id=? AND connection_id=? AND revision=?`,
              input.event,
              input.filter,
              input.project,
              input.instruction,
              language(),
              input.id,
              c.id,
              input.revision ?? -1,
            ).changes
          )
            throw new Problem(say("Subscription changed. Refresh and try again."), 409);
        } else this.db.run(
          "INSERT INTO connector_subscriptions VALUES(?,?,?,?,?,?,?,1,1)",
          input.key,
          c.id,
          input.event,
          input.filter,
          input.project,
          input.instruction,
          language(),
        );
        const id = input.id ?? input.key;
        this.db.run("DELETE FROM subscription_bots WHERE subscription_id=?", id);
        if (input.botId) this.db.run("INSERT INTO subscription_bots VALUES(?,?)", id, input.botId);
        return id;
      });
    });
  }
  async toggle(id: string, revision: number, enabled: boolean) {
    const rule = this.db.must("SELECT * FROM connector_subscriptions WHERE id=?", id);
    const apply = () => {
      if(enabled)requireSource(this.db,this.db.one("SELECT bot_id FROM subscription_bots WHERE subscription_id=?",id)?.bot_id,rule.connection_id);
      if (
        !this.db.run(
          "UPDATE connector_subscriptions SET enabled=?,revision=revision+1 WHERE id=? AND revision=?",
          Number(enabled),
          id,
          revision,
        ).changes
      )
        throw new Problem(say("Subscription changed. Refresh and try again."), 409);
      return true;
    };
    if (!enabled) return apply();
    const c = this.connection(rule.connection_id);
    return this.serial(this.key(c), async () => {
      await this.read(this.connection(c.id));
      return apply();
    });
  }
}
