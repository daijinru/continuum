import React from "react";
import type {
  BotAccess,
  Capabilities,
} from "../../../packages/contracts/src/bots.ts";
import type { ToolRecord } from "../../../packages/contracts/src/tool-library.ts";
import { Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";
export type Grants = NonNullable<Capabilities["extensions"]>;

export function BotExtensions({
  value,
  change,
  access,
  claude,
}: {
  value: Grants;
  change: (v: Grants) => void;
  access: BotAccess;
  claude: boolean;
}) {
  return (
    <div className="cap-fields tool-grants">
      <strong>{msg("Tool extensions")}</strong>
      {claude && (
        <small>
          {msg(
            "Extensions run on Codex only. Saved grants remain inactive on Claude Code.",
          )}
        </small>
      )}
      {(!claude || !!value.length) && (
        <GrantList
          value={value}
          change={change}
          access={access}
          claude={claude}
        />
      )}
    </div>
  );
}
function GrantList({
  value,
  change,
  access,
  claude,
}: {
  value: Grants;
  change: (v: Grants) => void;
  access: BotAccess;
  claude: boolean;
}) {
  const { data, error } = useData<ToolRecord[]>("/bot-tools");
  if (!data) return <Status error={error} />;
  if (!data.length)
    return <small>{msg("Add tools in Settings → Bot library.")}</small>;
  return (
    <>
      <small>
        {msg(
          "Grant up to eight tools. Checks also require a managed writable folder.",
        )}
      </small>
      {data.map((t) => {
        const grant = value.find((g) => g.id === t.id);
        const blocked =
          claude ||
          (t.kind === "read"
            ? !access.batchRead
            : access.readOnly || !access.checks);
        const stale = grant && grant.revision !== t.revision;
        return (
          <div className="source-card" key={t.id}>
            <label className="bot-auto">
              <span>
                {t.name}
                <small>{t.description}</small>
              </span>
              <input
                type="checkbox"
                aria-label={msg("Grant {0}", t.name)}
                checked={!!grant && !stale}
                disabled={!!stale || (!grant && (blocked || value.length >= 8))}
                onChange={(e) =>
                  change(
                    e.target.checked
                      ? [...value, { id: t.id, revision: t.revision }]
                      : value.filter((g) => g.id !== t.id),
                  )
                }
              />
            </label>
            <small>
              {t.kind === "read" ? msg("File lookup") : msg("Fixed sandbox check")}
            </small>
            <code>{t.spec.join(t.kind === "read" ? " · " : " ")}</code>
            {stale ? (
              <small>{msg("Definition changed. Reopen this panel.")}</small>
            ) : (
              blocked && (
                <small>{msg("Inactive under current permissions")}</small>
              )
            )}
          </div>
        );
      })}
    </>
  );
}
