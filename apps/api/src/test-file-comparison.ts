import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { checksAllowed, goalAccess } from "./bot-capabilities.ts";
import type { Store } from "./db.ts";
import { projectGrant } from "./project-checks.ts";
import { requestLines } from "./request-lines.ts";
import { productPath } from "./work-products.ts";

export function declaredCheck(text: string) {
  const commands = [];
  for (const line of requestLines(
    text.replace(quotedBlocks, " ").replace(quotedPassages, " "),
  ))
    for (const part of line.commands) {
      const match =
        /^\s*(?:验收命令|测试命令|test command|acceptance command)\s*(?:是|为|[:：]|is)\s*(.+?)\s*$/iu.exec(
          part,
        );
      if (match) commands.push(match[1]);
    }
  return commands.length === 1 ? commands[0] : undefined;
}

// The file must already be the literal operand of the project test. Don't
// infer paths from scripts, shell strings, globs or a worker's proposed test.
export function protectedTestPath(text: string, argv: string[]) {
  if (
    argv.length !== 3 ||
    argv[0] !== "node" ||
    argv[1] !== "--test" ||
    declaredCheck(text) !== argv.join(" ")
  )
    return;
  const path = argv[2];
  if (
    !/^[\p{L}\d_][\p{L}\d_.-]{0,110}\.(?:test|spec)\.[cm]?[jt]s$/iu.test(
      path,
    ) ||
    productPath(".", path) !== path ||
    /(?:secrets?|token|credentials?|password|private[_.-]?key)/iu.test(path)
  )
    return;
  let keep = false;
  const prose = text.replace(quotedBlocks, " ").replace(quotedPassages, " ");
  if (
    /[?？]|(?:禁止|不得|不要|不许|不可|请勿|不能|别)(?:读|访问|打开|查看)|\b(?:never|don't|do not) (?:read|open|access)\b/iu.test(
      prose,
    )
  )
    return;
  for (const line of requestLines(prose))
    for (const sentence of line.commands) {
      if (
        /(?:^|[，,])\s*(?:请?(?:不|不得|不要|请勿|禁止)(?:改|修改|改动)测试(?:文件)?|保持测试(?:文件)?不变|keep (?:the )?tests?(?: files?)? unchanged)\.?\s*$/iu.test(
          sentence,
        )
      )
        keep = true;
      else if (
        /(?:修改|改动|更改|更新|调整|重写)(?:该|这些)?测试|\b(?:edit|change|update) (?:the )?tests?\b/iu.test(
          sentence,
        )
      )
        return;
    }
  return keep ? path : undefined;
}

function canRead(db: Store, id: string) {
  const access = goalAccess(db, id);
  return db.must("SELECT provider FROM goals WHERE id=?", id).provider ===
    "codex"
    ? access.batchRead
    : access.claudeFiles;
}

export function authorizedTest(
  db: Store,
  root: string,
  workspace: string,
  dir: string,
  author: string,
  reader: string,
) {
  if (
    !checksAllowed(db, author) ||
    !canRead(db, author) ||
    !canRead(db, reader)
  )
    return;
  const id = db.one(
    `SELECT p.id FROM project_checks p
    WHERE p.workspace_id=? AND p.desktop=0 AND
      (EXISTS(SELECT 1 FROM team_checks c WHERE c.root=? AND c.check_id=p.id)
       OR EXISTS(SELECT 1 FROM check_retries r WHERE r.root=? AND r.grant_id=p.id AND r.state='passed'))`,
    workspace,
    root,
    root,
  )?.id;
  if (id) return projectGrant(db, id, workspace).authorize(dir, false)?.argv;
}
