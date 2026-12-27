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
