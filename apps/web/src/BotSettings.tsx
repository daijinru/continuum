import React from "react";
import type { BotDetail } from "../../../packages/contracts/src/bots.ts";
import { msg } from "./i18n.ts";

export function DailyLimits({
  bot,
}: {
  bot?: Pick<BotDetail, "dailyRuns" | "dailyTokens">;
}) {
  return (
    <>
      <div className="bot-limits">
        <label>
          {msg("Daily run limit")}
          <input
            type="number"
            name="dailyRuns"
            required
            min={0}
            max={1000000}
            defaultValue={bot?.dailyRuns ?? 0}
          />
        </label>
        <label>
          {msg("Daily token threshold")}
          <input
            type="number"
            name="dailyTokens"
            required
            min={0}
            max={1000000000000}
            defaultValue={bot?.dailyTokens ?? 0}
          />
        </label>
      </div>
      <small>
        {msg(
          "Zero means unlimited. Reported tokens only block new runs. Active runs can exceed the threshold.",
        )}
      </small>
    </>
  );
}

export function BotActions({
  close,
  create = false,
}: {
  close: () => void;
  create?: boolean;
}) {
  return (
    <footer className="bot-actions">
      <button type="button" onClick={close}>
        {msg("Cancel")}
      </button>
      <button className="primary">
        {msg(create ? "Create Bot" : "Save settings")}
      </button>
    </footer>
  );
}
