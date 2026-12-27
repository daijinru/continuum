import { taskFileAccess } from "./bot-capabilities.ts";
import {
  botFolders,
  canUseProject,
  canWriteTeamProject,
} from "./bot-folders.ts";
import { routingBots } from "./bots.ts";
import { Problem, type Row, type Store } from "./db.ts";
import { say } from "./language.ts";
import { mainBot } from "./main-bot.ts";
import type { Intent } from "./main-model.ts";

// Describe only the effective access. Main Bot can use a separately selected
// project. A one-off team grant can narrow, but never elevate, a Bot's access.
export function projectFileRouting(
  db: Store,
  project: Row,
  projectOnly: boolean,
  candidates: Row[],
) {
  const main = mainBot(db);
  const roster = (bots: Row[], owner: Row) => {
    function access(bot: Row) {
      const mode = taskFileAccess(db, bot.id, bot.provider);
      if (mode !== "write") return mode;
      const folders = botFolders(db, bot.id);
      if (projectOnly && bot.id !== owner.id)
        return canWriteTeamProject(folders, project.path) ? "write" : "read";
      return folders.some((f) => f.id === project.id && !f.writable)
        ? "read"
        : "write";
    }
    return new Map(
      [owner, ...bots].map((b) => [b.id as string, access(b)] as const),
    );
  };
  const before = roster(candidates, main);
  return {
    access: before,
    mainFileAccess: before.get(main.id),
    verify(action: Intent) {
      const after = roster(
        routingBots(db).filter(
          (b) => projectOnly || canUseProject(db, b.id, project.id),
        ),
        mainBot(db),
      );
      const fail = () =>
        new Problem(
          say(
            "Check file access for this project. Choose a writer and give any reviewer read access. No work started.",
          ),
          409,
        );
      const current = (id: string) => {
        const access = after.get(id);
        if (!access || access !== before.get(id)) throw fail();
        return access;
      };
      if (!action.team?.length) {
        if (current(action.botId || main.id) !== "write") throw fail();
        return;
      }
      let writer = false;
      for (const step of action.team) {
        const access = current(step.botId);
        if (step.reportOnly && step.readOnly) continue;
        if (step.readOnly) {
          if (access === "inline") throw fail();
        } else {
          if (access !== "write") throw fail();
          writer = true;
        }
      }
      if (!writer) throw fail();
    },
  };
}

// A file editing tool by itself does not make a report a software change.
// Never infer this from an output extension alone. This predicate can ask
// for a second opinion but cannot remove any delivery requirement.
const software =
  /开发|代码|源码|程序|软件|修复|单测|测试|脚本|构建|编译|命令|依赖|配置|接口|实现功能|新增功能|\b(?:code|develop|program|implement|fix|build|test\w*|script|config\w*|package|tsconfig|jsconfig|api|npm|pnpm|git)\b/iu;

export function officeRequest(
  db: Store,
  project: string,
  text: string,
  outputs: string[],
) {
  if (
    !outputs.length ||
    software.test(text) ||
    db.one("SELECT 1 FROM project_checks WHERE workspace_id=?", project) ||
    !/条款|正文|标题|段落|标点|编号|清单|纪要|明细|报表|表格|统计|汇总|分组|人数|\b(?:clauses?|paragraphs?|headings?|spreadsheet|meeting minutes)\b/iu.test(
      text,
    )
  )
    return false;
  const files = Array.from(
    text.matchAll(/[\p{L}\p{N}_./-]+\.[a-z][\w-]*\b/giu),
    (m) => m[0],
  );
  return (
    (outputs.some((p) =>
      /\.(?:md|markdown|docx|txt|csv|tsv|xlsx|pdf)$/i.test(p),
    ) ||
      (files.some((p) => /\.[tc]sv$/i.test(p)) &&
        outputs.every((p) => /^[\p{L}\p{N}_-]+\.json$/iu.test(p)))) &&
    files.some(
      (p) => !outputs.includes(p) && /\.(?:txt|md|markdown|csv|tsv)$/i.test(p),
    ) &&
    [...files, ...outputs].every((p) =>
      /\.(?:txt|md|markdown|docx|csv|tsv|xlsx|pdf|json)$/i.test(p),
    )
  );
}

export function documentPair(action: Intent | undefined, development: boolean) {
  if (
    !action ||
    action.type !== "work" ||
    action.botId ||
    action.target ||
    action.cadence !== "once" ||
    action.at ||
    action.team?.length !== 2 ||
    action.team.some((s) => software.test(s.task) || s.reportOnly)
  )
    return;
  const [writer, reader] = action.team;
  if (
    writer.botId !== reader.botId &&
    !writer.readOnly &&
    writer.development === development &&
    reader.readOnly &&
    !reader.development &&
    !reader.parallel
  )
    return [writer.botId, reader.botId];
}
