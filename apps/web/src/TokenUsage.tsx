import { locale, msg } from "./i18n.ts";
import React from "react";
import type { Data } from "./lib.tsx";

export const tokenTotal = (u: Data) =>
  u.total === null ? msg("No usage recorded") : `${u.total.toLocaleString(locale())} tokens`;

export function TokenUsage({ label, usage }: { label: string; usage: Data }) {
  return (
    <div className="listrow">
      <div className="grow">
        <strong>{label}</strong>
        {usage.total !== null && (
          <p>{msg("Input ")}{usage.input.toLocaleString(locale())}{msg(" · Output")}{" "}
            {usage.output.toLocaleString(locale())}
          </p>
        )}
      </div>
      <span>{tokenTotal(usage)}</span>
    </div>
  );
}
