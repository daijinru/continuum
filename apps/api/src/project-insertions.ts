import { createHash } from "node:crypto";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { readVersion } from "./delivery-format.ts";
import { insertionPairs } from "./ordered-insertions.ts";
import { inspectProduct } from "./work-products.ts";
import type { Source } from "./protected-inputs.ts";
import type { Requirement } from "./delivery-requirements.ts";

function readSource(root: string, source: Source) {
  if (!source.version || !source.digest) return;
  const file = inspectProduct(root, source.path, true);
  if (
    file.state !== "available" ||
    file.version !== source.version ||
    file.bytes > 64 * 1024
  )
    return;
  const bytes = readVersion(root, source.path, file.bytes, source.version);
  if (
    !bytes ||
    createHash("sha256").update(bytes).digest("hex") !== source.digest
  )
    return;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return;
  }
}

// Only two explicitly named, protected local sources and a single ordered
// text output. Read neither file unless the user requested this operation.
export function addPlacementCheck(
  root: string,
  request: string,
  sources: Source[],
  targets: { path: string; requirement?: Requirement }[],
) {
  if (sources.length !== 2) return;
  const documents = targets.filter((t) =>
    /\.(?:md|markdown|txt)$/iu.test(t.path),
  );
  if (documents.length !== 1) return;
  const target = documents[0];
  const prose = request
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, " ")
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  const commands = [...requestLines(prose)].flatMap(({ commands }) =>
    commands.map((c) => c.trim()),
  );
  const edits = commands.filter((c) => /(?:应用到|合并到)/u.test(c));
  if (edits.length !== 1 || uncertainRequest.test(edits[0])) return;
  const source =
    /^请?(?:把|将)\s+(\S+)\s+(?:中|里)(?:已批准|获批)的(?:改动|修改|变更|修订)按批次(?:号)?(?:从小到大|升序|由小到大)(?:应用到|合并到)\s+(\S+)$/u.exec(
      edits[0],
    );
  if (
    !source ||
    sources[0].path !== source[1] ||
    sources[1].path !== source[2] ||
    sources.some((s) => !/\.(txt|md|markdown)$/iu.test(s.path))
  )
    return;
  const output = commands.filter((c) => c.includes(target.path));
  if (
    output.length !== 1 ||
    uncertainRequest.test(output[0]) ||
    !/^请?(?:交付|提交)\s+/u.test(output[0]) ||
    !/按(?:合并|修订|修改)后的顺序/u.test(output[0]) ||
    !/编号/u.test(output[0]) ||
    !/每条独占一行/u.test(output[0]) ||
    /可选|示例|建议|如果|重排|另行排序|分组|改写|润色/u.test(prose)
  )
    return;
  const changes = readSource(root, sources[0]),
    base = readSource(root, sources[1]);
  if (!changes || !base) return;
  const pairs = insertionPairs(base, changes);
  if (!pairs.length) return;
  const rule = target.requirement;
  if (!rule || rule.kind === "text")
    target.requirement = { kind: "text", compact: false, ...rule, pairs };
}
