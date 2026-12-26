import React from "react";
import type { BotDetail } from "../../../packages/contracts/src/bots.ts";
import { Action, Form, api, field } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function ProjectUpdates({ bot }: { bot: BotDetail }) {
  if (!bot.updates || bot.conversation.archived) return null;
  const { connections, projects, current } = bot.updates;
  const thread = bot.conversation.id;
  const settings = current?.settings;
  const save = (next: object | null) =>
    api("/bots/" + bot.id + "/updates", {
      thread,
      version: current?.version ?? null,
      settings: next,
    });
  return (
    <details className="bot-learning project-updates">
      <summary>
        {msg("Proactive updates")}
        <small>
          {current ? msg("Watching for changes") : msg("Updates off")}
        </small>
      </summary>
      {current && current.thread !== thread ? (
        <a href={"#bots/" + bot.id + "/" + current.thread}>
          {msg("Open the topic receiving updates")}
        </a>
      ) : (
        <>
          <p>
            {msg(
              "New activity goes to this private topic. Checks run once a minute while Continuum is open. Changes are grouped at least 30 minutes apart. No task starts automatically.",
            )}
          </p>
          {current?.unavailable && (
            <p role="status">
              {msg(
                "A source is unavailable. Check access or select a different source.",
              )}
            </p>
          )}
          {current && (
            <Action run={() => save(null)}>
              {msg("Stop proactive updates")}
            </Action>
          )}
          {!connections.length && !projects.length ? (
            <p>
              {msg(
                "Grant recent connector activity or add a project folder in Edit Bot.",
              )}
            </p>
          ) : (
            <Form
              key={current?.version ?? "new"}
              onSubmit={async (f) => {
                await save({
                  connection: field(f, "connection") || null,
                  workspace: field(f, "workspace") || null,
                  file: field(f, "file"),
                  daily: Number(field(f, "daily")),
                  quietStart: Number(field(f, "quietStart")),
                  quietEnd: Number(field(f, "quietEnd")),
                });
              }}
            >
              {!!connections.length && (
                <label>
                  {msg("New or labeled issues")}
                  <select
                    name="connection"
                    defaultValue={settings?.connection ?? ""}
                  >
                    <option value="">{msg("Skip this source")}</option>
                    {connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.source}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!!projects.length && (
                <>
                  <label>
                    {msg("Project to watch")}
                    <select
                      name="workspace"
                      defaultValue={settings?.workspace ?? ""}
                    >
                      <option value="">{msg("Skip this source")}</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.path}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {msg("File relative to project")}
                    <input
                      name="file"
                      maxLength={180}
                      placeholder={msg("Leave blank for Git HEAD")}
                      defaultValue={settings?.file}
                    />
                  </label>
                  <small>
                    {msg(
                      "Watch a single file’s metadata or the current Git commit. No file contents or diffs are collected.",
                    )}
                  </small>
                </>
              )}
              <label>
                {msg("Daily update limit")}
                <input
                  type="number"
                  min={1}
                  max={10}
                  name="daily"
                  required
                  defaultValue={settings?.daily ?? 3}
                />
              </label>
              <small>
                {msg("Quiet hours use local time. Equal hours turn them off.")}
              </small>
              <div className="row">
                <label>
                  {msg("Quiet from")}
                  <input
                    type="number"
                    min={0}
                    max={23}
                    name="quietStart"
                    required
                    defaultValue={settings?.quietStart ?? 22}
                  />
                </label>
                <label>
                  {msg("Quiet until")}
                  <input
                    type="number"
                    min={0}
                    max={23}
                    name="quietEnd"
                    required
                    defaultValue={settings?.quietEnd ?? 8}
                  />
                </label>
              </div>
              <button type="submit">
                {msg(
                  current
                    ? "Save and reset baseline"
                    : "Start proactive updates",
                )}
              </button>
            </Form>
          )}
        </>
      )}
    </details>
  );
}
