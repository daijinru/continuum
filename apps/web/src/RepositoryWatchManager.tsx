import React, { useEffect, useRef, useState } from "react";
import { CircleCheck } from "lucide-react";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { api, useApp } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { RepositoryPicker } from "./RepositoryPicker.tsx";

type WatchResult = { source: string; id: string } | { source: string; error: string };

export function RepositoryWatchManager({
  account,
  provider = "github",
  installUrl,
  target,
  connections,
  fresh,
  reauthorize,
  close,
  authorize,
}: {
  account: string;
  provider?: string;
  installUrl?: string;
  target?: string;
  connections: ConnectorView["connections"];
  fresh: boolean;
  reauthorize: boolean;
  close: () => void;
  authorize?: () => void;
}) {
  const isGitLab = provider.startsWith("gitlab:");
  const base = "/connectors/" + (isGitLab ? "gitlab" : "github") + "/accounts/" + account;
  const [watched, setWatched] = useState(
    () =>
      new Map(
        connections
          .filter(
            (c) =>
              !reauthorize &&
              c.provider === provider &&
              !["disconnected", "disconnecting"].includes(c.state) &&
              (!target || c.source === target.toLowerCase()),
          )
          .map((c) => [c.source, c.id]),
      ),
  );
  const [selected, setSelected] = useState(() => [...watched.keys()]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const initial = useRef(fresh && !watched.size);
  const mounted = useRef(false);
  const { update, notice } = useApp();

  async function reload() {
    setLoading(true);
    try {
      const rows: { name: string }[] = await api(base + "/repositories", {});
      if (!mounted.current) return;
      const names = [...new Set(rows.map((r) => isGitLab ? r.name : r.name.toLowerCase()))].filter(
        (name) => !target || name === target.toLowerCase(),
      );
      const suggest = initial.current && names.length === 1;
      if (names.length) initial.current = false;
      setAllowed(names);
      setSelected((previous) =>
        suggest ? names : previous.filter((name) => watched.has(name) || names.includes(name)),
      );
      setError("");
      setListFailed(false);
    } catch (e) {
      if (mounted.current) {
        setError((e as Error).message);
        setListFailed(true);
      }
    } finally {
      if (mounted.current) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
    };
  }, [account, target]);

  const additions = selected.filter((name) => !watched.has(name));
  const removals = [...watched.keys()].filter((name) => !selected.includes(name));
  async function save() {
    setSaving(true);
    setError("");
    const next = new Map(watched);
    const errors: string[] = [];
    if (additions.length) {
      try {
        const results: WatchResult[] = await api(base + "/watch", { sources: additions });
        for (const row of results) {
          if ("id" in row) next.set(row.source, row.id);
          else errors.push(row.source + " · " + row.error);
        }
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    for (const name of removals) {
      try {
        await api("/connectors/" + watched.get(name) + "/disconnect", {});
        next.delete(name);
      } catch (e) {
        errors.push(name + " · " + (e as Error).message);
      }
    }
    update();
    if (!mounted.current) return;
    setWatched(next);
    setSaving(false);
    if (errors.length) setError(errors.join("\n"));
    else {
      notice(msg("Updated watched repositories"));
      close();
    }
  }
  const choices = [...new Set([...allowed, ...watched.keys()])];
  return (
    <>
      {!listFailed && (
        <p className="github-authorized" role="status">
          <CircleCheck size={16} aria-hidden="true" />
          {msg("Authorized")}
        </p>
      )}
      <RepositoryPicker isGitLab={isGitLab}
        repositories={choices}
        selected={selected}
        disabled={saving || loading || !choices.length}
        onToggle={(name) =>
          setSelected((previous) =>
            previous.includes(name) ? previous.filter((n) => n !== name) : [...previous, name],
          )
        }
      />
      {!loading && !listFailed && !choices.length && (
        <p>{msg(isGitLab ? "This account has no member projects." : "No authorized repository is available. Check the installation, then reload.")}</p>
      )}
      {removals.length > 0 && (
        <p>{msg("Stopping a watch pauses its subscriptions and keeps its history.")}</p>
      )}
      <button
        className="primary"
        disabled={saving || loading || (!additions.length && !removals.length)}
        onClick={() => void save()}
      >
        {msg("Save watched repositories")}
      </button>
      <button disabled={saving} onClick={close}>
        {msg("Cancel")}
      </button>
      <div className="actions github-repository-access">
        {installUrl && <a href={installUrl} target="_blank" rel="noreferrer">
          {msg("Manage GitHub installation")}
        </a>}
        <button disabled={saving || loading} onClick={() => void reload()}>
          {msg("Reload authorized repositories")}
        </button>
        {authorize && listFailed && !saving && (
          <a href="https://github.com/login/device" target="_blank" rel="noreferrer" onClick={authorize}>
            {msg("Reauthorize with GitHub")}
          </a>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
