import type { Context } from "../../../packages/agent-core/src/index.ts";
import { requestedOutputs } from "./delivery-requests.ts";
import { protectedNames } from "./protected-inputs.ts";

export const assignmentIntro =
  "主会话已经创建并分派了这项委托，当前工作目录已经分配给你。原文开头让主会话“新建委托”或“另开任务”的登记步骤已完成。请直接完成其余要求，并在最终回复中交付结果。若要求读取或写入文件，请在当前项目使用工具实际操作。如果用户明确要求在另一个系统实际创建记录，那仍然属于需要完成的工作。\n\n";

// Reorder only a known prefix prepared by Continuum. Never split on
// delimiters inside a user request, reconstruct redactions or discard
// any of the stored acceptance, permission or follow-up information.
export function initialProjectBrief(
  original: string | undefined,
  description: string,
  stored: string,
  settings: string,
) {
  if (!original || !description || !settings) return;
  if (
    original !== description &&
    original.replace(/^@[\p{L}\p{N}_-]+\s+/u, "") !== description
  )
    return;
  const prefix = assignmentIntro + description;
  if (!stored.startsWith(prefix + "\n验收条件\n")) return;
  return (
    description +
    "\n\nContinuum 执行设置\n" +
    settings +
    "本次委托已在 Continuum 中创建。请在当前项目中完成上面的要求。需要文件时使用实际文件工具，按原要求交付并简述结果。" +
    stored.slice(prefix.length)
  );
}

// The plan title can be the first line of the user's request. Omit it
// only when the complete same line precedes the saved step description.
export function initialTeamBrief(
  original: string,
  settings: string,
  stored: string,
  title: string,
  step: string,
) {
  const repeated =
    title &&
    !title.includes("\n") &&
    original.startsWith(title + "\n") &&
    stored.startsWith(title + "\n" + step + "\n验收条件\n");
  const assignment = repeated ? stored.slice(title.length + 1) : stored;
  return (
    original + "\n\nContinuum 执行设置\n" + settings + "本次分工\n" + assignment
  );
}

// The caller supplies only a verified first Claude project request. Identify
// named sources from the request alone. Never send paths or enumerate files.
export function projectReadHint(
  request: string | undefined,
  context: Pick<
    Context,
    "thread" | "folders" | "workspace" | "tools" | "projectDevelopment"
  >,
) {
  if (
    !request ||
    context.thread ||
    context.projectDevelopment ||
    !context.tools?.claudeFiles ||
    context.folders?.length !== 1 ||
    context.folders[0].path !== context.workspace
  )
    return "";
  const outputs = requestedOutputs(request);
  if (!outputs.length || !protectedNames(request, outputs).length) return "";
  const search =
    context.tools.claudeSearch &&
    !/搜索|检索|查找|遍历|扫描|枚举|目录列表|\b(?:glob|grep|search|list files)\b/iu.test(
      request,
    );
  return (
    "\n按运行环境提供的当前项目目录定位点名文件，不猜路径前缀。读取普通文本时，Read 只传必要参数，不传页码。" +
    (search
      ? "仅在定位不明且原要求允许时，在当前目录按完整文件名精确查找。"
      : "")
  );
}
