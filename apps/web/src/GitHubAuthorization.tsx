import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, CircleCheck } from "lucide-react";
import { api, useApp } from "./lib.tsx";
import { msg, type Message } from "./i18n.ts";

const verification = "https://github.com/login/device";
type Session = { id: string; userCode: string; expiresAt: number; interval: number };
export function GitHubAuthorization({ installUrl, target, startLabel }: {
  installUrl: string;
  target?: string;
  startLabel: Message;
}) {
  const [session, setSession] = useState<Session>();
  const [phase, setPhase] = useState<"idle" | "starting" | "pending" | "choose" | "saving">("idle");
  const [error, setError] = useState("");
  const [repos, setRepos] = useState<string[]>();
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [selected, select] = useState("");
  const current = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  const { update, notice } = useApp();
  const url = (id: string) => "/connectors/github/device/" + id;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = current.current;
      current.current = undefined;
      if (id) void api(url(id) + "/cancel", {}).catch(() => {});
    };
  }, []);
  async function start() {
    setError("");
    setPhase("starting");
    try {
      const s: Session = await api("/connectors/github/device", {});
      if (!mounted.current) {
        void api(url(s.id) + "/cancel", {}).catch(() => {});
        return;
      }
      current.current = s.id;
      setSession(s);
      setPhase("pending");
    } catch (e) {
      if (mounted.current) {
        setPhase("idle");
        setError((e as Error).message);
      }
    }
  }
  async function list(id: string) {
    setLoadingRepos(true);
    try {
      const items: { name: string }[] = await api(url(id) + "/repositories", {});
      if (current.current !== id) return;
      const names = items
        .map((r) => r.name)
        .filter((n) => !target || n.toLowerCase() === target.toLowerCase());
      setRepos(names);
      select(names.length === 1 ? names[0] : "");
      setError("");
    } catch (e) {
      if (current.current === id) setError((e as Error).message);
    } finally {
      if (current.current === id) setLoadingRepos(false);
    }
  }
  useEffect(() => {
    if (!session || phase !== "pending") return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!active) return;
      try {
        const r = await api(url(session.id) + "/poll", {});
        if (!active) return;
        if (r.phase === "choose") {
          setPhase("choose");
          setError("");
          void list(session.id);
          return;
        }
        if (r.phase === "denied" || r.phase === "expired") {
          current.current = undefined;
          setSession(undefined);
          setPhase("idle");
          setError(
            r.phase === "denied"
              ? msg("GitHub authorization was declined.")
              : msg("The device code expired. Start again."),
          );
          return;
        }
        setError("");
        timer = setTimeout(poll, Math.max(1, r.interval) * 1000);
      } catch (e) {
        if (!active) return;
        if (Date.now() >= session.expiresAt) {
          current.current = undefined;
          setPhase("idle");
          setSession(undefined);
          setError(msg("The device code expired. Start again."));
          return;
        }
        setError((e as Error).message);
        timer = setTimeout(poll, Math.max(5, session.interval) * 1000);
      }
    };
    timer = setTimeout(poll, session.interval * 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [session, phase]);
  async function cancel() {
    if (!session) return;
    const id = session.id;
    current.current = undefined;
    setSession(undefined);
    setRepos(undefined);
    select("");
    setError("");
    setPhase("idle");
    await api(url(id) + "/cancel", {}).catch(() => {});
  }
  async function save() {
    if (!session || !selected) return;
    setPhase("saving");
    setError("");
    try {
      await api(url(session.id) + "/connect", { source: selected });
      if (!mounted.current) return;
      current.current = undefined;
      setPhase("idle");
      setSession(undefined);
      setRepos(undefined);
      select("");
      notice(msg("Now watching {0}", selected));
      update();
    } catch (e) {
      if (mounted.current) {
        setPhase("choose");
        setError((e as Error).message);
      }
    }
  }
  return (
    <div className="github-authorization" data-phase={phase}>
      {phase === "idle" && (
        <a
          className="btn primary"
          href={verification}
          target="_blank"
          rel="noreferrer"
          onClick={() => void start()}
        >
          {msg(startLabel)}
          <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      )}
      {phase === "starting" && <p role="status">{msg("Requesting a device code…")}</p>}
      {phase === "pending" && session && (
        <>
          <p className="connector-device-code">
            {msg("Enter this one-time code on GitHub:")}{" "}
            <strong>
              <code>{session.userCode}</code>
            </strong>
          </p>
          <a href={verification} target="_blank" rel="noreferrer">
            {msg("Open GitHub verification")}
          </a>{" "}
          <span role="status">{msg("Waiting for GitHub authorization…")}</span>
        </>
      )}
      {(phase === "choose" || phase === "saving") && session && (
        <>
          <p className="github-authorized" role="status">
            <CircleCheck size={16} aria-hidden="true" />{msg("Authorized")}
          </p>
          <label>
            {msg("Select a repository to watch")}
            <select disabled={loadingRepos || !repos?.length || phase === "saving"} value={selected} onChange={(e) => select(e.target.value)}>
              <option value="">{msg("Choose a repository")}</option>
              {repos?.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {repos?.length === 0 && (
            <p>{msg("No authorized repository is available. Check the installation, then reload.")}</p>
          )}
          <button className="primary" disabled={!selected || phase === "saving" || loadingRepos} onClick={() => void save()}>
            {msg("Watch this repository")}
          </button>
          <button disabled={phase === "saving"} onClick={() => void cancel()}>{msg("Cancel")}</button>
          <div className="actions github-repository-access">
            <a href={installUrl} target="_blank" rel="noreferrer">{msg("Manage GitHub installation")}</a>
            <button disabled={phase === "saving" || loadingRepos} onClick={() => void list(session.id)}>
              {msg("Reload authorized repositories")}
            </button>
          </div>
        </>
      )}
      {phase === "pending" && (
        <button onClick={() => void cancel()}>{msg("Cancel")}</button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
