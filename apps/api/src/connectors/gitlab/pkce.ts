import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { Problem } from "../../db.ts";
import { say } from "../../language.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
type Status = "pending" | "exchanging" | "authorized" | "denied" | "expired" | "failed";
type Attempt = {
  instance: string;
  id: string;
  state: string;
  status: Status;
  expires: number;
  account?: string;
  timer?: NodeJS.Timeout;
  listener: Server;
};

export class GitLabPKCE {
  port: number;
  private active?: Attempt;
  private exchange?: Promise<void>;
  private clock: () => number;
  constructor(port = 43891, clock = Date.now) {
    this.port = port;
    this.clock = clock;
  }
  private expire() {
    const attempt = this.active;
    if (attempt?.status === "pending" && attempt.expires <= this.clock()) {
      attempt.status = "expired";
      clearTimeout(attempt.timer);
      attempt.listener.close();
    }
  }
  redirect(base: string) {
    // Distinct registered callbacks bind each authorization response to its issuing instance.
    return "http://127.0.0.1:" + this.port + "/oauth/gitlab/" + hash(base).slice(0, 24);
  }
  configuredRedirect(base: string, input?: string) {
    if (input === undefined) return this.redirect(base);
    const url = URL.parse(input);
    if (
      !url ||
      !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/[^?#\\\s]*)?$/.test(input) ||
      url.port === "0"
    )
      throw new Problem(
        say("Enter a local HTTP callback with a path, such as http://127.0.0.1:43891/oauth/gitlab."),
      );
    return input;
  }
  authorizing(instance: string) {
    this.expire();
    return this.active?.instance === instance && ["pending", "exchanging"].includes(this.active.status);
  }
  async start(
    application: { instance: string; base: string; clientId: string; redirect: string },
    finish: (code: string, verifier: string, redirect: string) => Promise<string>,
  ) {
    this.expire();
    if (this.active && ["pending", "exchanging"].includes(this.active.status))
      throw new Problem(say("A GitLab sign-in is already in progress."), 409);
    const { instance, base, clientId, redirect } = application;
    const callback = new URL(redirect);
    let verifier = randomBytes(48).toString("base64url");
    const listener = createServer();
    const attempt: Attempt = {
      instance,
      id: randomUUID(),
      state: randomBytes(32).toString("base64url"),
      status: "pending",
      expires: this.clock() + 5 * 60_000,
      listener,
    };
    this.active = attempt;
    listener.on("request", (req, res) => {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Connection", "close");
      res.setHeader("Referrer-Policy", "no-referrer");
      this.expire();
      const url = URL.parse(req.url ?? "/", redirect);
      if (
        !url ||
        req.method !== "GET" ||
        req.headers.host !== callback.host ||
        url.origin !== callback.origin ||
        url.pathname !== callback.pathname ||
        url.searchParams.get("state") !== attempt.state ||
        attempt.status !== "pending" ||
        this.active !== attempt
      ) {
        res.writeHead(400).end("Invalid GitLab callback.");
        return;
      }
      const code = url.searchParams.get("code");
      clearTimeout(attempt.timer);
      listener.close();
      if (!code || url.searchParams.has("error")) {
        attempt.status = url.searchParams.get("error") === "access_denied" ? "denied" : "failed";
        verifier = "";
        res.end("GitLab sign-in ended. Return to Continuum. 请返回 Continuum。");
        return;
      }
      attempt.status = "exchanging";
      this.exchange = (async () => {
        try {
          attempt.account = await finish(code, verifier, redirect);
          attempt.status = "authorized";
        } catch {
          attempt.status = "failed";
        } finally {
          verifier = "";
          res.end(
            attempt.status === "authorized"
              ? "Connected. Return to Continuum. 已授权，请返回 Continuum。"
              : "Sign-in failed. Return to Continuum to retry. 授权失败，请返回 Continuum 重试。",
          );
        }
      })();
    });
    try {
      await new Promise<void>((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(
          Number(callback.port || 80),
          callback.hostname === "[::1]" ? "::1" : "127.0.0.1",
          () => {
            listener.off("error", reject);
            resolve();
          },
        );
      });
    } catch {
      this.active = undefined;
      throw new Problem(
        say(
          "The GitLab callback port is unavailable. Edit the callback in Continuum and GitLab or free the port and try again.",
        ),
        409,
      );
    }
    listener.unref();
    attempt.timer = setTimeout(
      () => {
        attempt.status = "expired";
        verifier = "";
        listener.close();
      },
      Math.max(0, attempt.expires - this.clock()),
    );
    attempt.timer.unref();
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: "code",
      scope: "read_api",
      state: attempt.state,
      code_challenge: hash(verifier),
      code_challenge_method: "S256",
    });
    return { id: attempt.id, url: base + "/oauth/authorize?" + query };
  }
  status(id: string) {
    this.expire();
    if (this.active?.id !== id) return { status: "expired" };
    return { status: this.active.status, account: this.active.account };
  }
  cancel(id: string) {
    if (this.active?.id === id && this.active.status === "exchanging") return false;
    if (this.active?.id === id && this.active.status === "pending") {
      clearTimeout(this.active.timer);
      this.active.listener.close();
      this.active = undefined;
    }
    return true;
  }
  async stop() {
    if (this.active) this.cancel(this.active.id);
    await this.exchange;
  }
}
