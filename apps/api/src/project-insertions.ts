import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { approvedEdits } from "./ordered-insertions.ts";
import { readSource, type Source } from "./protected-inputs.ts";
import type { Requirement } from "./delivery-requirements.ts";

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
  const approved = approvedEdits(base, changes);
  if (!approved) return;
  const { pairs } = approved;
  // Do not infer a literal, complete edition from a request for placement.
  const exact =
    commands.some((c) =>
      /^(?:替换是整条替换，)?未改动(?:的)?文字(?:及|和)标点保持不变$/u.test(c),
    ) &&
    /^请?(?:交付|提交)\s+\S+?，(?:保留原标题，)?去掉条款定位编号，按(?:合并|修订|修改)后的顺序从\s*1\s*开始编号，(?:格式为\s*，)?每条独占一行(?:，不加空行)?$/u.test(
      output[0],
    ) &&
    (!output[0].includes("格式为") ||
      request
        .split(/[。；;\n]/u)
        .some(
          (line) =>
            line.includes(target.path) &&
            /格式为\s*[「“"]1[.、)]\s*条款正文[」”"]/u.test(line),
        )) &&
    !/仅列|只列|只交|仅交|部分条款|仅保留|只保留|只需|选取|节选|摘要|精简|简写|删减|可省略|筛选|概括|附注|翻译|额外|附加|解释|不必|无需|不用|不要保持|例外/u.test(
      prose,
    );
  const clauses = exact && approved.clauses;
  if (!pairs.length && !clauses) return;
  const rule = target.requirement;
  if (!rule || rule.kind === "text")
    target.requirement = {
      kind: "text",
      compact: false,
      ...rule,
      ...(pairs.length && { pairs }),
      ...(clauses && { clauses }),
    };
}
