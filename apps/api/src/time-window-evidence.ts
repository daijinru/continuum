import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { goalAccess } from "./bot-capabilities.ts";
import type { Store, Row } from "./db.ts";
import { deliveryWorkspace, requestedOutputs } from "./delivery-checks.ts";
import { readVersion } from "./delivery-format.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { tableIntervals } from "./table-intervals.ts";
import { inspectProduct } from "./work-products.ts";

// Select from the user's own input directive. A duration elsewhere in the
// message, an example or an output path cannot authorize another file.
export function timeWindowInput(text: string) {
  const prose = text
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, " ")
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  if (
    !/\.[ct]sv\b/iu.test(prose) ||
    /(?:不要|不必|无需|禁止|请勿|别|不(?:得|许|能|用))(?:再|实际|直接|自行)?(?:读|打开|访问|使用|用|处理)|\b(?:don't|do not|never) (?:read|open|use)\b/iu.test(
      prose,
    )
  )
    return;
  const names = new Set<string>();
  const durations = new Set<number>();
  for (const { commands } of requestLines(prose))
    for (const part of commands) {
      const match =
        /^\s*(?:请?(?:用|使用|根据|基于|读取|分析|核对)|(?:please )?(?:use|read|analy[sz]e|using|from))\s+([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,115}\.[ct]sv)(?=\s|[,，]|$)/iu.exec(
          part,
        );
      if (match && !uncertainRequest.test(part)) names.add(match[1]);
      for (const duration of part.matchAll(
        /(?<![\d.+-])(\d{1,5})\s*(小时|分钟|hours?\b|minutes?\b)/giu,
      )) {
        if (uncertainRequest.test(part)) return;
        durations.add(
          Number(duration[1]) * (/小时|hour/i.test(duration[2]) ? 3600 : 60),
        );
      }
    }
  const [name] = names,
    [seconds] = durations;
  if (
    names.size !== 1 ||
    durations.size !== 1 ||
    !seconds ||
    !/(?:小时|分钟)(?:以)?内|\bwithin\s+\d+\s*(?:hours?|minutes?)\b/iu.test(
      prose,
    ) ||
    /(?:secrets?|token|credentials?|password|private[_.-]?key)/iu.test(name) ||
    requestedOutputs(text).includes(name) ||
    [...prose.matchAll(/[\p{L}\p{N}_./\\-]+\.[ct]sv\b/giu)].some(
      (m) => m[0] !== name,
    )
  )
    return;
  return { name, seconds };
}

// Fresh project assignments only. A reviewer gets a fresh pinned read of the
// original source, never the writer's copy, path suggestions or computed totals.
export function timeWindowEvidence(db: Store, run: Row) {
  if (run.thread_id) return "";
  const request = db.one(
    `SELECT m.body FROM agent_runs a JOIN run_workspaces w ON w.run_id=a.id
    LEFT JOIN bot_tasks t ON t.goal_id=a.goal_id
    JOIN main_refs r ON r.goal_id=coalesce(t.root,a.goal_id)
    JOIN main_messages m ON m.id=r.message_id AND m.project_id=w.workspace_id
    WHERE a.id=? AND m.role='user' AND m.reply_to IS NULL
    AND NOT EXISTS(SELECT 1 FROM main_refs other WHERE other.message_id=m.id AND other.goal_id<>r.goal_id)
    AND NOT EXISTS(SELECT 1 FROM main_refs ref JOIN main_messages newer ON ref.message_id=newer.id
      WHERE ref.goal_id=r.goal_id AND newer.role='user' AND newer.seq>m.seq)
    AND NOT EXISTS(SELECT 1 FROM assignment_documents d WHERE d.goal_id=r.goal_id)
    AND NOT EXISTS(SELECT 1 FROM agent_runs prev WHERE prev.goal_id=a.goal_id AND prev.id<>a.id)
    AND ((t.root IS NULL AND EXISTS(SELECT 1 FROM main_tasks h WHERE h.goal_id=a.goal_id AND h.mode='work' AND h.cadence='once'))
      OR (t.task_key=a.key AND EXISTS(SELECT 1 FROM bot_team_briefs WHERE root=t.root)
        AND NOT EXISTS(SELECT 1 FROM bot_task_reports WHERE task_key=t.task_key)))
    ORDER BY m.seq LIMIT 1`,
    run.id,
  );
  if (!request) return "";
  const input = timeWindowInput(request.body);
  if (
    !input ||
    (run.provider === "codex" && !goalAccess(db, run.goal_id).batchRead)
  )
    return "";
  const root = deliveryWorkspace(db, run.id);
  if (!root) return "";
  const { name, seconds } = input;
  const item = inspectProduct(root, name, true);
  if (item.state !== "available" || !item.version || item.bytes > 16384)
    return "";
  const bytes = readVersion(root, name, item.bytes, item.version);
  if (!bytes) return "";
  const text = bytes.toString("utf8");
  if (
    !usableText(text) ||
    text.includes("\uFFFD") ||
    maskSecrets(text) !== text
  )
    return "";
  const detail = tableIntervals(
    text,
    /\.tsv$/i.test(name) ? "\t" : ",",
    seconds,
  );
  return detail ? "\n\n" + detail + "\n" : "";
}
