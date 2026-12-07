import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { Problem } from "../../db.ts";
import { say } from "../../language.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/[^?#\\\s]*)?$/;
const oauthResponseParams = [
  "state",
  "code",
  "error",
  "error_description",
  "error_uri",
  "iss",
  "access_token",
  "id_token",
];

function matchesRegisteredQuery(expected: URLSearchParams, received: URLSearchParams) {
  for (const key of new Set(expected.keys())) {
    const values = expected.getAll(key);
    const actual = received.getAll(key);
    if (values.length !== actual.length || values.some((value, index) => value !== actual[index]))
      return false;
  }
  return true;
}
type Status = "pending" | "exchanging" | "authorized" | "denied" | "expired" | "failed";
type Attempt = {
  instance: string;
  id: string;
  state: string;
  status: Status;
  expires: number;
  account?: string;
  timer?: NodeJS.Timeout;
  callback: URL;
  manualUrl?: string;
  listener?: Server;
  redeem?: (code: string) => Promise<string>;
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
  private release(attempt: Attempt) {
    attempt.redeem = undefined;
    attempt.manualUrl = undefined;
    clearTimeout(attempt.timer);
    attempt.listener?.close();
  }
  private expire() {
    const attempt = this.active;
    if (attempt?.status === "pending" && attempt.expires <= this.clock()) {
      attempt.status = "expired";
      this.release(attempt);
    }
  }
  redirect(base: string) {
    // Distinct registered callbacks bind each authorization response to its issuing instance.
    return "http://127.0.0.1:" + this.port + "/oauth/gitlab/" + hash(base).slice(0, 24);
  }
  configuredRedirect(base: string, input?: string) {
    if (input === undefined) return this.redirect(base);
    const url = URL.parse(input);
    if (!url || !loopback.test(input) || url.port === "0")
      throw new Problem(
        say("Enter a local HTTP callback with a path, such as http://127.0.0.1:43891/oauth/gitlab."),
      );
    return input;
  }
  manualRedirect(input: string) {
    const url = URL.parse(input);
    if (
      !url ||
      !(/^https:\/\/[^/?#@]+(?:[/?]|$)/i.test(input) || loopback.test(input.split("?")[0])) ||
      /[#\\\s\p{Cc}]/u.test(input) ||
      url.port === "0" ||
      oauthResponseParams.some((key) => url.searchParams.has(key))
    )
      throw new Problem(
        say(
          "Use a registered HTTPS or local HTTP callback without credentials, a fragment or OAuth response parameters.",
        ),
      );
    return input;
  }
  authorizing(instance: string) {
    this.expire();
    return this.active?.instance === instance && ["pending", "exchanging"].includes(this.active.status);
  }
  private async receive(attempt: Attempt, url: URL | null) {
    this.expire();
    if (this.active !== attempt || attempt.status !== "pending" || !attempt.redeem)
      throw new Problem(say("This sign-in is no longer waiting for a callback."), 409);
    const query = url?.searchParams;
    const codes = query?.getAll("code") ?? [];
    const errors = query?.getAll("error") ?? [];
    if (
      !url ||
      url.origin !== attempt.callback.origin ||
      url.pathname !== attempt.callback.pathname ||
      !matchesRegisteredQuery(attempt.callback.searchParams, url.searchParams) ||
      url.hash ||
      url.username ||
      url.password ||
      query?.getAll("state").length !== 1 ||
      query.get("state") !== attempt.state ||
      (errors.length ? errors.length !== 1 || !errors[0] : codes.length !== 1 || !codes[0])
    )
      throw new Problem(say("Paste the complete callback URL from this GitLab sign-in."));
    const redeem = attempt.redeem;
    this.release(attempt);
    if (errors.length) {
      attempt.status = errors[0] === "access_denied" ? "denied" : "failed";
      return;
    }
    // Claim this attempt before the asynchronous token exchange, for either callback path.
    attempt.status = "exchanging";
    this.exchange = (async () => {
      try {
        attempt.account = await redeem(codes[0]);
        attempt.status = "authorized";
      } catch {
        attempt.status = "failed";
      }
    })();
    await this.exchange;
  }
  async submitManual(id: string, callback: string) {
    const attempt = this.active;
    if (!attempt?.manualUrl || attempt.id !== id)
      throw new Problem(say("This sign-in is no longer waiting for a callback."), 409);
    await this.receive(attempt, URL.parse(callback));
    return true;
  }
  private async listen(attempt: Attempt, listener: Server) {
    const callback = attempt.callback;
    listener.on("request", async (req, res) => {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Connection", "close");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (req.method !== "GET" || req.headers.host !== callback.host) {
        res.writeHead(400).end("Invalid GitLab callback.");
        return;
      }
      try {
        await this.receive(attempt, URL.parse(req.url ?? "/", callback));
      } catch {
        res.writeHead(400).end("Invalid GitLab callback.");
        return;
      }
      res.end(
        attempt.status === "authorized"
          ? "Connected. Return to Continuum. 已授权，请返回 Continuum。"
          : attempt.status === "denied"
            ? "GitLab sign-in ended. Return to Continuum. 请返回 Continuum。"
            : "Sign-in failed. Return to Continuum to retry. 授权失败，请返回 Continuum 重试。",
      );
    });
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
    listener.unref();
  }
  async start(
    application: { instance: string; base: string; clientId: string; redirect: string; manual?: boolean },
    finish: (code: string, verifier: string, redirect: string) => Promise<string>,
  ) {
    this.expire();
    if (this.active && ["pending", "exchanging"].includes(this.active.status))
      throw new Problem(say("A GitLab sign-in is already in progress."), 409);
    const { instance, base, clientId, redirect, manual } = application;
    const verifier = randomBytes(48).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: "code",
      scope: "read_api",
      state,
      code_challenge: hash(verifier),
      code_challenge_method: "S256",
    });
    const url = base + "/oauth/authorize?" + query;
    const attempt: Attempt = {
      instance,
      id: randomUUID(),
      state,
      status: "pending",
      expires: this.clock() + 5 * 60_000,
      callback: new URL(redirect),
      manualUrl: manual ? url : undefined,
      redeem: (code) => finish(code, verifier, redirect),
    };
    this.active = attempt;
    if (!manual) {
      attempt.listener = createServer();
      try {
        await this.listen(attempt, attempt.listener);
      } catch {
        this.active = undefined;
        throw new Problem(
          say(
            "The GitLab callback port is unavailable. Try manual authorization or choose another callback port.",
          ),
          409,
        );
      }
    }
    attempt.timer = setTimeout(
      () => {
        attempt.status = "expired";
        this.release(attempt);
      },
      Math.max(0, attempt.expires - this.clock()),
    );
    attempt.timer.unref();
    return { id: attempt.id, url };
  }
  status(id: string) {
    this.expire();
    if (this.active?.id !== id) return { status: "expired" };
    const { status, account, instance, manualUrl } = this.active;
    return {
      status,
      account,
      manual: status === "pending" && manualUrl ? { instance, url: manualUrl } : undefined,
    };
  }
  cancel(id: string) {
    if (this.active?.id === id && this.active.status === "exchanging") return false;
    if (this.active?.id === id && this.active.status === "pending") {
      this.release(this.active);
      this.active = undefined;
    }
    return true;
  }
  async stop() {
    if (this.active) this.cancel(this.active.id);
    await this.exchange;
  }
}
