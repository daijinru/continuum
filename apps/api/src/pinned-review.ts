import { checkKind } from "../../../packages/codex-adapter/src/check.ts";
import { checksAllowed } from "./bot-capabilities.ts";
import { Problem, type Store } from "./db.ts";
import { say } from "./language.ts";
import type { TeamStep } from "./main-model.ts";
import { projectGrant } from "./project-checks.ts";
import { requestsSourceEdit } from "./project-comparison.ts";
import { requestLines } from "./request-lines.ts";

// Match the user's own source change and command to an existing permission.
// Never construct a command, expand shell syntax or issue a grant from text.
export function pinnedReview(db: Store, project: string, text: string) {
  if (
    /[?？@]|只读|仅分析|仅讨论|示例|假设|(?:不(?:用|要|必|需要)|无需|别)(?:再)?(?:组队|分工|协作|复核|改|执行|运行|开始|动手)|独自|单独|一人|单人|一个人|先别|等我|\b(?:solo|alone|no team|read.only|do not|don't|wait for)\b/iu.test(
      text,
    )
  )
    return;
  const grant = db.one(
    `SELECT id,argv FROM project_checks WHERE workspace_id=? AND desktop=0
    AND (once_only=0 OR (NOT EXISTS(SELECT 1 FROM team_checks WHERE check_id=project_checks.id)
    AND NOT EXISTS(SELECT 1 FROM check_retries WHERE grant_id=project_checks.id)))`,
    project,
  );
  if (!grant || !requestsSourceEdit(text)) return;
  const argv: string[] = JSON.parse(grant.argv);
  if (checkKind(argv) !== "test" || argv.some((arg) => /\s/u.test(arg))) return;
  const commands = [];
  for (const line of requestLines(text))
    for (const part of line.commands) {
      const match =
        /^\s*(?:验收命令|测试命令|test command|acceptance command)\s*(?:是|为|[:：]|is)\s*(.+?)\s*$/iu.exec(
          part,
        );
      if (match) commands.push(match[1]);
    }
  return commands.length === 1 && commands[0] === argv.join(" ")
    ? (grant.id as string)
    : undefined;
}

export function hasReview(steps: TeamStep[]) {
  const writers = steps.filter((s) => !s.readOnly);
  const developer = writers[0];
  if (writers.length !== 1 || !developer.development || developer.reportOnly)
    return false;
  return steps.some(
    (s, i) =>
      i > steps.indexOf(developer) &&
      (!s.parallel || i === steps.length - 1) &&
      s.botId !== developer.botId &&
      s.readOnly &&
      !s.reportOnly &&
      !s.development,
  );
}

export const reviewRequired = () =>
  new Problem(
    say(
      "This edit needs the selected project test, a developer and an independent reviewer. Check the test and Bot permissions. No work started.",
    ),
    409,
  );

// Run inside intake's transaction. A revoked or already consumed grant, or a
// step that failed to reserve a real verification, rolls back the entire plan.
export function verifyReview(
  db: Store,
  root: string,
  project: string,
  id: string,
) {
  const gate = db.one(
    `SELECT t.goal_id FROM team_verifications v
    JOIN team_checks c ON c.root=v.root JOIN bot_tasks t ON t.task_key=v.developer
    WHERE v.root=? AND c.check_id=? AND v.reviewer IS NOT NULL`,
    root,
    id,
  );
  const grant = projectGrant(db, id, project);
  if (
    !gate ||
    !checksAllowed(db, gate.goal_id) ||
    grant.desktop ||
    !grant.authorize(db.allowed(project), false)
  )
    throw reviewRequired();
}
