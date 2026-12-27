import { isAbsolute } from "node:path";
import { documentFile } from "../../../packages/contracts/src/message-files.ts";
import { quotedPassages } from "./assignment-text.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { productPath } from "./work-products.ts";

// Only relative document names reach normalization. No filesystem access.
function documentName(name: string | undefined) {
  if (!name || isAbsolute(name) || !documentFile.test(name)) return;
  return productPath(".", name);
}

function generatedReport(sentence: string) {
  const match =
    /^\s*请?(?:(?:根据|基于|用|按)[ \t]+([^，,：:]{1,180}?)[ \t]+)?生成(?:[\p{Script=Han}]{0,12}(?:单|表|报告|清单|文档|说明|摘要|报表|纪要))?[ \t]+([\p{L}\p{N}_./-]+)\s*(?=[，,]|$)/u.exec(
      sentence,
    );
  if (!match) return;
  const path = documentName(match[2]);
  // Accept a list of input paths, never a narrative about generating a file.
  if (match[1]) {
    const inputs = match[1].split(/、|[ \t]+和[ \t]+/u);
    for (const input of inputs) {
      const name = input.trim();
      if (!/^[\p{L}\p{N}_./-]+$/u.test(name)) return;
      const source = documentName(name);
      if (!source || source === path) return;
    }
  }
  return path;
}

function directDocument(sentence: string) {
  return /^\s*请?另?(?:提交|交付)[ \t]+([\p{L}\p{N}_./-]+)\s*(?=[，,]|$)/u.exec(
    sentence,
  )?.[1];
}

// A count introduces format clauses on this line only. Do not turn an
// incomplete list or arbitrary mentions in the body into required outputs.
export function countedDocuments(
  commands: string[],
  previous: string,
  line: string,
) {
  // The source context and the list may be separated by a full stop.
  // Check the original line too: requestLines filters out examples and
  // questions before they can become commands, but their scope still matters.
  const declaration =
    /^\s*请?交付\s*([1-8一二两三四五六七八])\s*[份个]文件\s*$/u;
  const start = commands.findIndex((command) => declaration.test(command));
  if (start < 0) return [];
  const sentence = commands[start].trim();
  const position = line.indexOf(sentence);
  if (position < 0) return [];
  const prefix = line.slice(0, position);
  const prose = line.replace(quotedPassages, "…");
  if (
    (prose.match(/交付\s*[\d一二两三四五六七八九十]+\s*[份个]文件/gu)?.length ??
      0) !== 1 ||
    /[?？]|仅讨论|先别执行|不要执行|无需交付/u.test(prose) ||
    (prefix.trim() &&
      (uncertainRequest.test(
        prefix.replace(
          /不要修改(?:原件|源文件|原文件|输入文件)(?=[。；;，,])/gu,
          "",
        ),
      ) ||
        /示例|例句|举例|例如|假设|建议|如果|若|可以|考虑|原文|引用|转述|可选|仅讨论|先不|交付|[「“『"'‘]/u.test(
          prefix,
        )))
  )
    return [];
  const count = declaration.exec(sentence)?.[1];
  if (!count) return [];
  const context = (previous + prefix).normalize().toLowerCase();
  const size =
    Number(count) || "一二三四五六七八".indexOf(count.replace("两", "二")) + 1;
  const paths = new Set<string>();
  for (const sentence of commands.slice(start + 1)) {
    const name =
      directDocument(sentence) ??
      /^\s*([\p{L}\p{N}_./-]+)(?:[ \t]*[，,][ \t]*|[ \t]+)(?:首行|标题|包含|只有|仅含|列出|记录)/u.exec(
        sentence,
      )?.[1];
    if (!name) continue;
    const path = documentName(name);
    if (
      !path ||
      context.includes(path.normalize().toLowerCase()) ||
      uncertainRequest.test(sentence) ||
      paths.has(path)
    )
      return [];
    paths.add(path);
  }
  return paths.size === size ? [...paths] : [];
}

// A direct command can introduce a named document before its format rules.
// Keep ambiguous lists, code and paths with spaces on the explicit-label path.
function requestedDocuments(commands: string[], names: Set<string>) {
  for (const sentence of commands) {
    if (uncertainRequest.test(sentence)) continue;
    const name = directDocument(sentence);
    const path = name ? documentName(name) : generatedReport(sentence);
    if (path) names.add(path);
  }
}

// Only a user-specified output counts. A file mentioned as source material or
// in the model's final answer must not quietly become a required deliverable.
export function requestedOutputs(text: string) {
  return deliveryRequests(text).outputs;
}

export function deliveryRequests(text: string) {
  const names = new Set<string>();
  let prose = false;
  let previous = "";
  for (const { line, commands } of requestLines(text)) {
    const explicit =
      /^\s*(?:交付文件|输出文件|deliverable|output file)\s*[:：]\s*(.+)$/iu.exec(
        line,
      );
    if (!explicit) {
      const count = names.size;
      for (const path of countedDocuments(commands, previous, line))
        names.add(path);
      requestedDocuments(commands, names);
      if (names.size > count) prose = true;
    }
    previous += line + "\n";
    if (!explicit && uncertainRequest.test(line)) continue;
    const match =
      explicit ??
      /(?:保存为|另存为|导出为|另存到|导出到|\bsave (?:it )?as\b|\bexport (?:it )?to\b)\s*([^,，。；;\n]+)[。.]?\s*$/iu.exec(
        line,
      );
    if (!match) continue;
    const raw = match[1].trim().replace(/[。.]+$/u, "");
    const quoted = /^(?:["“\x60「])(.+)(?:["”\x60」])$/u.exec(raw);
    const name = (quoted?.[1] ?? raw).trim();
    if (
      !explicit &&
      ((!quoted && /\s/u.test(name)) || !/\.[a-z0-9]{1,10}$/iu.test(name))
    )
      continue;
    names.add(name);
  }
  return { outputs: [...names], prose };
}
