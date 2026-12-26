import { BotExtensions, type Grants } from "./BotExtensions.tsx";
import React, { useState } from "react";
import { ShieldCheck, ChevronDown } from "lucide-react";
import {
  defaultAccess,
  type BotAccess,
} from "../../../packages/contracts/src/bots.ts";
import { msg, type Message } from "./i18n.ts";

export function accessSummary(provider: string, settings = defaultAccess) {
  if (provider === "claude" && !settings.claudeFiles)
    return msg("No file tools");
  return settings.readOnly
    ? msg("Read only")
    : msg("Follow folder permissions");
}

export function BotAccessSettings({
  provider,
  value,
  change,
  extensions,
  setExtensions,
}: {
  provider: string;
  value: BotAccess;
  change: (a: BotAccess) => void;
  extensions: Grants;
  setExtensions: (value: Grants) => void;
}) {
  const [open, setOpen] = useState(false);
  const claude = provider === "claude";
  function toggle(
    key: keyof BotAccess,
    label: Message,
    help: Message,
    disabled = false,
  ) {
    return (
      <label className="bot-auto bot-permission">
        <span>
          {msg(label)}
          <small>{msg(help)}</small>
        </span>
        <input
          aria-label={msg(label)}
          type="checkbox"
          disabled={disabled}
          checked={!disabled && value[key]}
          onChange={(e) => change({ ...value, [key]: e.target.checked })}
        />
      </label>
    );
  }
  return (
    <details
      className="bot-options"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open)
          e.currentTarget.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary>
        <ShieldCheck size={17} />
        <span>{msg("Tools and permissions")}</span>
        <small>
          {accessSummary(provider, value)}
          {extensions.length > 0 &&
            !claude &&
            " · " + msg("{0} extensions", extensions.length)}
        </small>
        <ChevronDown size={16} />
      </summary>
      <div className="cap-fields">
        {toggle(
          "readOnly",
          "Force read-only access",
          "Prevent writes in every working folder, including the separate folder.",
        )}
        {claude ? (
          <>
            {toggle(
              "claudeFiles",
              "Claude file tools",
              "Disable to chat without Read, Glob, Grep, Edit or Write.",
            )}
            {toggle(
              "claudeSearch",
              "File search",
              "Allow Glob and Grep. Read stays available for known files.",
              !value.claudeFiles,
            )}
            {toggle(
              "checks",
              "Preset sandbox tests",
              "Run only a saved project test in the local Codex sandbox before development and after hand-in. No desktop tests or shell tools.",
              value.readOnly || !value.claudeFiles,
            )}
          </>
        ) : (
          <>
            {toggle(
              "batchRead",
              "Batch file reading",
              "Expose continuum_read for targeted reads across files.",
            )}
            {toggle(
              "checks",
              "Managed checks",
              "Allow continuum_check and preset acceptance checks when the workspace permits writes.",
              value.readOnly,
            )}
            {toggle(
              "desktop",
              "Authorized desktop tests",
              "Requires a separate local grant for the exact test command.",
              value.readOnly || !value.checks,
            )}
            <small>
              {msg(
                "These switches control Continuum tools. Codex built-in commands remain subject to the sandbox.",
              )}
            </small>
          </>
        )}
        {open && (
          <BotExtensions
            value={extensions}
            change={setExtensions}
            access={value}
            claude={claude}
          />
        )}
        <small>
          {msg(
            "Limits apply on the next run. Changing them starts a fresh CLI thread and does not grant folder access.",
          )}
        </small>
      </div>
    </details>
  );
}
