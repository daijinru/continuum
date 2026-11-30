import { msg } from "./i18n.ts";
import React, { useEffect, useState } from "react";
import { api, Modal, useApp } from "./lib.tsx";

const pendingKey = "continuum-restarting-instance";
export function RestartService({
  instance,
  canRestart,
}: {
  instance: string;
  canRestart: boolean;
}) {
  const { notice } = useApp();
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [waiting, setWaiting] = useState(() => sessionStorage.getItem(pendingKey)),
    [error, setError] = useState("");

  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 120_000;
    const check = async () => {
      try {
        const r = await fetch("/api/v1/health", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(3000),
          ]),
        });
        const h = r.ok && (await r.json()).data;
        if (
          h?.ready === true &&
          typeof h.instance === "string" &&
          h.instance !== waiting
        ) {
          sessionStorage.removeItem(pendingKey);
          sessionStorage.setItem("continuum-restarted", "1");
          location.reload(); // load current assets and discard the previous session token
          return;
        }
      } catch {
        /* Connection loss during shutdown is expected. */
      }
      if (controller.signal.aborted) return;
      if (Date.now() < deadline) timer = setTimeout(check, 750);
      else {
        sessionStorage.removeItem(pendingKey);
        setWaiting(null);
        setError(
          msg("The new service has not confirmed it is ready. Refresh to check again or inspect the local service logs."),
        );
      }
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [waiting]);

  useEffect(() => {
    if (sessionStorage.getItem("continuum-restarted")) {
      sessionStorage.removeItem("continuum-restarted");
      notice(msg("Local service restarted and ready"));
    }
  }, [notice]);
  async function restart() {
    setConfirm(false);
    setBusy(true);
    setError("");
    sessionStorage.setItem(pendingKey, instance);
    try {
      const accepted = await api("/system/restart", { instance });
      setWaiting(accepted.instance);
    } catch (e) {
      if (e instanceof TypeError)
        setWaiting(instance); // lost response: check, don't resend
      else {
        sessionStorage.removeItem(pendingKey);
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        disabled={!canRestart || busy || !!waiting}
        onClick={() => setConfirm(true)}
      >
        {busy || waiting ? msg("Waiting for restart…") : msg("Restart service")}
      </button>
      {!canRestart && <p className="muted">{msg("This launch method does not support restarting from the page.")}</p>}
      {waiting && !error && (
        <p role="status">{msg("Waiting for the new service. This page will refresh automatically.")}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {confirm && (
        <Modal title={msg("Restart local service?")} close={() => setConfirm(false)}>
          <p>{msg("The page will disconnect briefly. Saved assignments and schedules are retained. Active work may be interrupted.")}</p>
          <div className="actions">
            <button onClick={() => setConfirm(false)}>{msg("Cancel")}</button>
            <button className="primary" onClick={restart}>{msg("Confirm restart")}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
