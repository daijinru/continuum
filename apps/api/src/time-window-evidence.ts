import { tableSubtotals } from "./table-subtotals.ts";
import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { canReadProjectInput, projectRequest } from "./project-request.ts";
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

function readInput(root: string, name: string) {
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
  return text;
}

// Re-read the selected project for each worker. Never use a writer's
// account of a calculation as the reviewer's source of evidence.
export function projectTableEvidence(db: Store, run: Row) {
  const request = projectRequest(db, run);
  if (!request || !canReadProjectInput(db, run.id)) return "";
  const input = timeWindowInput(request);
  if (!input && !request.includes("=")) return "";
  const root = deliveryWorkspace(db, run.id);
  if (!root) return "";
  const details = [];
  if (input) {
    const { name, seconds } = input;
    const text = readInput(root, name);
    if (text)
      details.push(
        tableIntervals(text, /\.tsv$/i.test(name) ? "\t" : ",", seconds),
      );
  }
  details.push(tableSubtotals(request, (name) => readInput(root, name)));
  const detail = details.filter(Boolean).join("\n");
  return detail ? "\n\n" + detail + "\n" : "";
}
