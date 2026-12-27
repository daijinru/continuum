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
