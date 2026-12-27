import { operations } from "./operations.mjs";
import { office } from "./office.mjs";
import { development } from "./development.mjs";
import { settlements } from "./settlements.mjs";
import { allocations } from "./allocations.mjs";
import { decisions } from "./decisions.mjs";
import { publications } from "./publications.mjs";
import { planning } from "./planning.mjs";
import { bookings } from "./bookings.mjs";
import { repairs } from "./repairs.mjs";

export const original = [...operations, ...office, ...development];
export const extended = [
  ...settlements,
  ...allocations,
  ...decisions,
  ...publications,
  ...planning,
  ...bookings,
  ...repairs,
];

// Never expand a live run's cost just because the catalog grew. Validate
// the entire selection, including duplicates, before invoking any CLI.
export function selectTasks(tasks) {
  if (tasks === undefined) return original;
  const ids = tasks.split(",");
  const wanted = new Set(ids);
  const selected = [...original, ...extended].filter((task) =>
    wanted.has(task.id.slice(0, 2)),
  );
  if (
    !selected.length ||
    selected.length !== ids.length ||
    wanted.size !== ids.length
  )
    throw new Error("Choose distinct two-digit task IDs, e.g. --tasks 01,21");
  return selected;
}

export function businessPrompt(task) {
  return (
    task.request +
    "\n请在当前工作目录实际交付文件，仅写入指定成果文件，保留其他文件原样。不要联网、提交、发布。用中文简短回复。"
  );
}
