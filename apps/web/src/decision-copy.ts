import { msg, serviceLabel } from "./i18n.ts";
type Request = {
  kind?: string;
  title?: string;
  action?: string;
  reason?: string;
  risk?: string;
  provider?: string;
  masked_command?: number;
};
type Copy = {
  title: string;
  facts: string[];
  command?: string;
  raw: string;
  inspect: boolean;
};

// Presentation only. A description of observed operations is not a safety
// assessment and must never change the provider's approval decision.
export function decisionCopy(item: Request): Copy {
  const raw = item.action || "";
  let a;
  try {
    a = JSON.parse(raw);
  } catch {
    /* demo and manual requests can be plain text */
  }
  const base = { raw: a ? JSON.stringify(a, null, 2) : raw, inspect: false };
  if (item.kind === "input")
    return { ...base, title: msg("This assignment needs more information"), facts: [] };
  if (item.kind === "decision")
    return { ...base, title: msg("Verify whether this task actually finished"), facts: [raw] };
  if (item.masked_command)
    return {
      ...base,
      title: msg("Parts of this command preview are hidden"),
      facts: [],
    };
  if (item.risk?.includes("仅可拒绝"))
    return {
      ...base,
      inspect: true,
      title: msg("The full scope of this action cannot be verified"),
      facts: [msg("This request cannot be approved. Deny it to let the assistant try a different approach.")],
    };
  if (typeof a?.command === "string") {
    const cmd = a.command;
    const facts: string[] = [];
    // Only pair a named path with the adjacent read. Report unlink separately;
    // do not infer its target from a potentially reassigned variable.
    const read = cmd.match(
      /(?:^|\n)(\w+)\s*=\s*Path\((['"])([^'"\n]{1,200})\2\)\s*\n[^\n]{0,100}?\b\1\.read_(?:bytes|text)\(/,
    );
    const deletes =
      /\b(?:unlink|rmdir|remove|rmtree)\s*\(|(?:^|[\s;&|])rm\s/.test(cmd);
    if (read) facts.push(msg("Reads a file used by this task: {0}.", read[3]));
    if (deletes)
      facts.push(msg("The script includes deletion. If allowed, it may remove files or directories."));
    const url = cmd.match(/https?:\/\/[^\s'"<>\\]+/);
    if (url) facts.push(msg("The command contains this URL: {0}", url[0]));
    if (a.network || a.additionalPermissions)
      facts.push(msg("Network access or additional permissions are also requested. Review the full request."));
    if (!facts.length)
      facts.push(
        msg("The effects of this command could not be reliably determined. Review it before deciding."),
      );
    return {
      ...base,
      command: cmd,
      inspect:
        (!read && !deletes) ||
        !!(a.network || a.additionalPermissions),
      title: deletes
        ? (read ? msg("Allow the file read and deletion operation?") : msg("Allow a script that contains a deletion operation?"))
        : msg("Allow this assignment to run a command?"),
      facts,
    };
  }
  if (Array.isArray(a?.changes) && a.changes.length) {
    const actions: Record<string, string> = {
      add: msg("Add"),
      update: msg("Modify"),
      delete: msg("Delete"),
    };
    const facts = a.changes.map(
      (ch: { kind?: { type?: string; move_path?: string }; path?: string }) =>
        msg("{0}: {1}{2}", actions[ch?.kind?.type || ""] || msg("Change"), ch?.path || msg("Unknown path"), ch?.kind?.move_path ? ` → ${ch.kind.move_path}` : ""),
    );
    if (a.grantRoot) facts.push(msg("Directory grant requested: {0}", a.grantRoot));
    return {
      ...base,
      title: msg("Allow changes to {0} file(s)?", a.changes.length),
      facts,
    };
  }
  return {
    ...base,
    title: item.title ? (item.provider === "demo" ? serviceLabel(item.title) : item.title) : msg("Allow this action?"),
    facts: [],
    inspect: item.provider !== "demo",
  };
}
