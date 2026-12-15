import React, { useState } from "react";
import { Folder, FolderOpen, X } from "lucide-react";
import type { BotFolder } from "../../../packages/contracts/src/bots.ts";
import { msg } from "./i18n.ts";
import { api, useData } from "./lib.tsx";

export function BotFolders({
  folders,
  main = false,
  change,
  claude,
}: {
  folders: BotFolder[];
  main?: boolean;
  change: (next: BotFolder[]) => void;
  claude: boolean;
}) {
  const { data } = useData<{
    service: { canChooseFolder: boolean };
    workspaces: { name: string; path: string; enabled: number }[];
  }>("/settings");
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const available = data?.workspaces.filter(
    (p) => p.enabled && !folders.some((f) => f.path === p.path),
  );
  const mixed =
    folders.some((f) => f.writable) && folders.some((f) => !f.writable);
  function add(raw: string) {
    const value = raw.replace(/\/+$/, "") || raw;
    if (!value) return;
    if (!folders.some((f) => f.path === value))
      change([
        ...folders,
        { path: value, writable: claude && !!folders[0]?.writable },
      ]);
    setPath("");
    setError("");
  }
  return (
    <section className="bot-folders" aria-label={msg("Working folders")}>
      {main && (
        <h3>
          <FolderOpen size={17} aria-hidden="true" />
          {msg("Working folders")}
          {folders.length > 0 && <span>{folders.length}</span>}
        </h3>
      )}
      <small>
        {msg(
          folders.length
            ? main
              ? "Main Bot uses these folders for its own work. An outside project runs separately."
              : "Use these folders for direct chats and assigned tasks."
            : "No folders selected. Use a separate folder.",
        )}
      </small>
      {folders.map((f, i) => (
        <div className="bot-folder" key={f.path}>
          <div>
            <Folder size={15} />
            <span>{f.path}</span>
            <button
              type="button"
              aria-label={msg("Remove folder") + " " + f.path}
              onClick={() => change(folders.filter((row) => row !== f))}
            >
              <X size={14} />
            </button>
          </div>
          <div>
            {i === 0 ? (
              <strong>{msg("Primary folder")}</strong>
            ) : (
              <button
                type="button"
                onClick={() =>
                  change([f, ...folders.filter((row) => row !== f)])
                }
              >
                {msg("Make primary")}
              </button>
            )}
            <select
              aria-label={msg("Folder access") + " " + f.path}
              value={f.writable ? "rw" : "ro"}
              onChange={(e) =>
                change(
                  folders.map((row) =>
                    claude || row === f
                      ? { ...row, writable: e.target.value === "rw" }
                      : row,
                  ),
                )
              }
            >
              <option value="ro">{msg("Read only")}</option>
              <option value="rw">{msg("Read and write")}</option>
            </select>
          </div>
        </div>
      ))}
      {folders.length > 0 && claude && (
        <small>
          {msg("Claude Code uses one access setting for all folders.")}
        </small>
      )}
      {folders.some((f) => f.writable) && (
        <small>
          {msg("Write access applies to every folder listed as writable.")}
        </small>
      )}
      {mixed && (claude || !folders[0].writable) && (
        <small className="error" role="alert">
          {msg(
            claude
              ? "Choose one access setting for all Claude folders."
              : "For mixed access, make a writable folder primary.",
          )}
        </small>
      )}
      {!!available?.length && (
        <select
          value=""
          aria-label={msg("Authorized projects")}
          onChange={(e) => add(e.target.value)}
        >
          <option value="" disabled>
            ＋ {msg("Authorized projects")}
          </option>
          {available.map((p) => (
            <option key={p.path} value={p.path}>
              {p.name} · {p.path}
            </option>
          ))}
        </select>
      )}
      <details>
        <summary>{msg("Add a local folder")}</summary>
        <div className="bot-add">
          <input
            aria-label={msg("Absolute project folder path")}
            value={path}
            placeholder="/Users/…/project"
            ref={(node) => {
              node?.setCustomValidity(
                path
                  ? msg("Add the folder or clear the path before saving.")
                  : "",
              );
            }}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add(path);
              }
            }}
          />
          <button type="button" disabled={!path} onClick={() => add(path)}>
            {msg("Add folder")}
          </button>
        </div>
        {data?.service.canChooseFolder && (
          <button
            type="button"
            disabled={choosing}
            onClick={async () => {
              setChoosing(true);
              setError("");
              try {
                const picked = await api("/workspaces/choose-folder", {});
                if (picked.path) add(picked.path);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setChoosing(false);
              }
            }}
          >
            {msg("Choose folder…")}
          </button>
        )}
        {error && (
          <small role="alert" className="error">
            {error}
          </small>
        )}
      </details>
    </section>
  );
}
