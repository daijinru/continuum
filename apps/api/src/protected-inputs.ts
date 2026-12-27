import { createHash } from "node:crypto";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { readVersion } from "./delivery-format.ts";
import { inspectProduct, productPath } from "./work-products.ts";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";

export type InputCheck = NonNullable<DeliveryCheck["protectedInputs"]>;
export type Source = { path: string; version?: string; digest?: string };

// A request to retain other files is not consent to enumerate a directory.
// Accept only explicit input clauses with plain project-root document names.
export function protectedNames(request: string, outputs: string[]) {
  const prose = request
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, " ")
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  const commands = [...requestLines(prose)].flatMap((l) =>
    l.commands.flatMap((line) => line.split(/\.\s+/u)),
  );
  if (
    !commands.some((c) =>
      /(?:^|[，,]\s*)(?:请)?(?:保留(?:其他文件|原件|源文件|原文件|输入文件)原样|保持(?:其他文件|原件|源文件|原文件|输入文件)不变|不要修改(?:原件|源文件|原文件|输入文件)|(?:keep|leave) (?:all )?(?:other files|(?:the )?(?:source|input|original) files?) unchanged)[.\s]*$/iu.test(
        c.trim(),
      ),
    ) ||
    /(?:不要|不必|无需|禁止|请勿|别|不(?:得|许|能|用))(?:再|实际|直接|自行)?(?:读|打开|访问|使用|用|处理)|\b(?:don't|do not|never) (?:read|open|use)\b/iu.test(
      prose,
    )
  )
    return [];
  const names = new Set<string>();
  const excluded = new Set(
    outputs.map((name) => name.replace(/^\.\//, "").normalize().toLowerCase()),
  );
  for (const command of commands) {
    if (uncertainRequest.test(command)) continue;
    const line = command.trim();
    const directive =
      /^(?:请?(?:仅)?(?:根据|基于|按|使用|用|核对|检查|读取|分析|把|将)|(?:please )?(?:use|read|analy[sz]e|using|from))\s+/iu.exec(
        line,
      );
    if (!directive) continue;
    const first = line.slice(directive[0].length).split(/[，,]/u)[0];
    const pattern =
      /(?:^|\s|、)([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,115}\.(?:[ct]sv|txt|md|markdown|json))(?=\s|、|\.$|$)/giu;
    let hasSource = false;
    for (const part of first.matchAll(pattern)) {
      const name = part[1];
      const before = first
        .slice(Math.max(0, part.index - 8), part.index)
        .trimEnd();
      if (
        part.index &&
        (!hasSource ||
          (!/(?: 和| and|应用到|合并到)$/iu.test(before) &&
            !part[0].startsWith("、")))
      )
        continue;
      if (
        excluded.has(name.normalize().toLowerCase()) ||
        !productPath(".", name) ||
        /(?:secrets?|token|credentials?|password|private[_.-]?key)/iu.test(name)
      )
        continue;
      hasSource = true;
      names.add(name);
      if (names.size > 8) return [];
    }
  }
  return [...names];
}

export function captureInput(root: string, path: string): Source {
  const file = inspectProduct(root, path, true);
  if (file.state !== "available" || !file.version || file.bytes > 256 * 1024)
    return { path };
  const data = readVersion(root, path, file.bytes, file.version);
  return data
    ? {
        path,
        version: file.version,
        digest: createHash("sha256").update(data).digest("hex"),
      }
    : { path };
}

export function compareInputs(
  root: string | undefined,
  sources: Source[],
  prior: InputCheck[] = [],
): InputCheck {
  const states = new Set<InputCheck["state"]>(prior.map((p) => p.state));
  for (const input of sources) {
    if (!root || !input.digest) {
      states.add("unavailable");
      continue;
    }
    const current = captureInput(root, input.path);
    if (!current.digest) states.add("unavailable");
    else if (
      current.version !== input.version ||
      current.digest !== input.digest
    )
      states.add("changed");
  }
  return {
    count: sources.length,
    state: states.has("changed")
      ? "changed"
      : states.has("unavailable")
        ? "unavailable"
        : "unchanged",
  };
}
