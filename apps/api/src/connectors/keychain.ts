import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Problem } from "../db.ts";
import { say } from "../language.ts";

export interface Credentials {
  read(id: string): Promise<string | undefined>;
  save(id: string, token: string): Promise<void>;
  remove(id: string): Promise<void>;
}
const exec = promisify(execFile);
const service = "Continuum connector";
function unavailable() {
  return new Problem(say("Could not access the macOS Keychain."), 503);
}
export const keychain: Credentials = {
  async read(id) {
    if (process.platform !== "darwin") return undefined;
    try {
      const result = await exec(
        "/usr/bin/security",
        ["find-generic-password", "-s", service, "-a", id, "-w"],
        { timeout: 15000 },
      );
      return result.stdout.trim();
    } catch (error) {
      if ((error as { code?: number }).code === 44) return undefined;
      throw unavailable();
    }
  },
  async save(id, token) {
    if (process.platform !== "darwin" || !/^[a-f0-9-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{1,4096}$/.test(token))
      throw unavailable();
    // Interactive command input keeps the credential out of the process argument list.
    await new Promise<void>((resolve, reject) => {
      const child = execFile("/usr/bin/security", ["-i"], { timeout: 15000 }, (err) =>
        err ? reject(unavailable()) : resolve(),
      );
      child.stdin?.on("error", () => reject(unavailable()));
      child.stdin?.end('add-generic-password -U -s "' + service + '" -a ' + id + " -w " + token + "\n");
    });
    if ((await this.read(id)) !== token) throw unavailable();
  },
  async remove(id) {
    if (process.platform !== "darwin") return;
    try {
      await exec("/usr/bin/security", ["delete-generic-password", "-s", service, "-a", id], {
        timeout: 15000,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 44) throw unavailable();
    }
  },
};
