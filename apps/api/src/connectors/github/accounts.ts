import { Problem, uid, type Store } from "../../db.ts";
import { say } from "../../language.ts";
import type { Credentials } from "../keychain.ts";
import { ReadFailure } from "../provider.ts";
import { DeviceAuthorization, type Grant } from "./device.ts";

export class GitHubAccounts {
  private pending = Promise.resolve();
  private db: Store;
  private device: DeviceAuthorization;
  private credentials: Credentials;
  constructor(db: Store, device: DeviceAuthorization, credentials: Credentials) {
    this.db = db;
    this.device = device;
    this.credentials = credentials;
  }
  current(): string | undefined {
    return this.db.one(
      "SELECT id FROM github_accounts WHERE client_id=? AND current=1",
      this.device.app?.clientId ?? "",
    )?.id;
  }
  // A rotated refresh token can only be used once. The manager and all watches share this lock.
  private serialize<T>(work: () => Promise<T>) {
    const result = this.pending.then(work);
    this.pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async remember(grant: Grant) {
    if (grant.clientId !== this.device.app?.clientId) throw new ReadFailure("access");
    const user = await this.device.userId(grant.access);
    return this.serialize(async () => {
      this.db.run(
        "INSERT OR IGNORE INTO github_accounts(id,client_id,github_user) VALUES(?,?,?)",
        uid(),
        grant.clientId,
        user,
      );
      const id: string = this.db.must(
        "SELECT id FROM github_accounts WHERE client_id=? AND github_user=?",
        grant.clientId,
        user,
      ).id;
      await this.credentials.save(id, this.device.encode(grant));
      this.db.tx(() => {
        this.db.run("UPDATE github_accounts SET current=0 WHERE client_id=? AND current=1", grant.clientId);
        this.db.run("UPDATE github_accounts SET current=1 WHERE id=?", id);
      });
      return id;
    });
  }
  access(id: string) {
    return this.serialize(async () => {
      const stored = await this.device.loadGrant(id, this.credentials);
      if (!stored || typeof stored === "string" || stored.clientId !== this.device.app?.clientId)
        throw new ReadFailure("access");
      return stored.access;
    });
  }
  async catalog(id: string) {
    if (
      !this.db.one(
        "SELECT 1 FROM github_accounts WHERE id=? AND client_id=?",
        id,
        this.device.app?.clientId ?? "",
      )
    )
      throw new Problem(say("GitHub authorization expired. Start again."), 403);
    try {
      const access = await this.access(id);
      return { access, repositories: await this.device.available(access) };
    } catch (error) {
      if (error instanceof Problem) throw error;
      if (error instanceof ReadFailure && error.state === "access")
        throw new Problem(say("GitHub authorization expired. Start again."), 403);
      throw new Problem(
        say("Could not verify this source. Check connectivity or API limits and try again."),
        503,
      );
    }
  }
}
