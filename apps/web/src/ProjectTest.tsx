import React, { useState } from "react";
import { msg } from "./i18n.ts";
import { Action, api, Form, field, type Data } from "./lib.tsx";

export function ProjectTest({
  project,
  home,
}: {
  project: Data;
  home: string;
}) {
  const [mode, setMode] = useState("once");
  const check = project.check;
  const url = "/workspaces/" + project.id + "/check";
  const label =
    check?.once_only && check.claimed
      ? check.finished
        ? "One-time test used"
        : "Assigned to one plan"
      : check?.desktop
        ? check.trusted
          ? "Desktop test ready"
          : "Local authorization needed"
        : check?.once_only
          ? "Next development plan"
          : "Every development plan";
  return (
    <details className="project-test">
      <summary>
        {msg("Acceptance test")}
        {check && <small> · {msg(label)}</small>}
      </summary>
      <p>
        {msg(
          "Continuum runs this test after Codex development and any correction, before independent review. Each run gets a private temporary directory.",
        )}
      </p>
      {check ? (
        <>
          <code>{JSON.parse(check.argv).join("\n")}</code>
          {!!check.desktop && (
            <p>
              {msg(
                "Desktop tests run project code, including Bot edits, with your local account permissions. Only trust projects you control.",
              )}
            </p>
          )}
          {!!check.desktop && !check.trusted && !check.claimed && (
            <>
              <p>
                {msg(
                  "Before sending the task, confirm the same arguments from a trusted Continuum checkout. Refresh Settings to verify.",
                )}
              </p>
              <code>
                node scripts/authorize-desktop-test.ts --trust-local-code
                DATA_DIR PROJECT_DIR -- COMMAND ARG...
              </code>
              <p>
                DATA_DIR <code>{home}</code>
              </p>
            </>
          )}
          <Action run={() => api(url, { revoke: check.id })}>
            {msg("Revoke test")}
          </Action>
        </>
      ) : (
        <Form
          onSubmit={async (f) => {
            const argv = field(f, "argv").split(/\r?\n/);
            await api(url, {
              argv,
              once: mode !== "always",
              desktop: mode === "desktop",
            });
          }}
        >
          <label>
            {msg("Command and arguments, one per line")}
            <textarea
              name="argv"
              rows={3}
              required
              placeholder={"pnpm\nrun\ntest"}
            />
          </label>
          <small>
            {msg(
              "Keep spaces inside arguments. Omit shell quotes and secrets.",
            )}
          </small>
          <label>
            {msg("Test environment")}
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="once">{msg("Sandbox · next plan")}</option>
              <option value="always">{msg("Sandbox · every plan")}</option>
              <option value="desktop">
                {msg("Desktop · next plan, requires terminal confirmation")}
              </option>
            </select>
          </label>
          {mode === "desktop" && (
            <p>
              {msg(
                "Desktop tests run project code, including Bot edits, with your local account permissions. Only trust projects you control.",
              )}
            </p>
          )}
          <button>{msg("Save test")}</button>
        </Form>
      )}
    </details>
  );
}
