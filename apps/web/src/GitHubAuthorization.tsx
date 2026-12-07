import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api, useApp } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { RepositoryWatchManager } from "./RepositoryWatchManager.tsx";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";

const verification = "https://github.com/login/device";
type Session = { id: string; userCode: string; expiresAt: number; interval: number };
export function GitHubAuthorization({ installUrl, target, canManage, connections, reauthorize }: {
  installUrl: string;
  target?: string;
  canManage: boolean;
  connections: ConnectorView["connections"];
  reauthorize: boolean;
}) {
  const [session, setSession] = useState<Session>();
  const [phase, setPhase] = useState<"idle" | "starting" | "pending" | "loading" | "choose">("idle");
  const [error, setError] = useState("");
  const [account, setAccount] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [fresh, setFresh] = useState(false);
  const current = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  const { update } = useApp();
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
  async function manage() {
    setPhase("loading");
    setError("");
    try {
      const id: string | null = await api("/connectors/github/manager", {});
      if (!mounted.current) return;
      setAccount(id ?? "");
      setFresh(false);
      setNeedsLogin(!id);
      setPhase(id ? "choose" : "idle");
    } catch (e) {
      if (mounted.current) {
        setError((e as Error).message);
        setPhase("idle");
      }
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
          const id: string = await api(url(session.id) + "/account", {});
          if (!active) return;
          current.current = undefined;
          setAccount(id);
          setFresh(true);
          setNeedsLogin(false);
          setSession(undefined);
          setError("");
          setPhase("choose");
          void api(url(session.id) + "/cancel", {}).catch(() => {});
          update();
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
  function close() {
    const id = current.current;
    current.current = undefined;
    setSession(undefined);
    setAccount("");
    setError("");
    setPhase("idle");
    if (id) void api(url(id) + "/cancel", {}).catch(() => {});
  }
  const useSaved = canManage && !needsLogin && !reauthorize;
  return (
    <div className="github-authorization" data-phase={phase}>
      {useSaved && ["idle", "loading", "choose"].includes(phase) && (
        <button aria-disabled={phase !== "idle"} onClick={() => {
          if (phase === "idle") void manage();
        }}>
          {msg("Manage watched repositories")}
        </button>
      )}
      {phase === "idle" && !useSaved && (
        <a
          className="btn primary"
          href={verification}
          target="_blank"
          rel="noreferrer"
          onClick={() => void start()}
        >
          {msg("Authorize with GitHub")}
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
      {phase === "loading" && <p role="status">{msg("Loading repositories…")}</p>}
      {phase === "choose" && account && (
        <RepositoryWatchManager account={account} installUrl={installUrl} target={target}
          connections={connections} fresh={fresh} reauthorize={reauthorize} close={close}
          authorize={() => { close(); setNeedsLogin(true); void start(); }} />
      )}
      {phase === "pending" && (
        <button onClick={close}>{msg("Cancel")}</button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
