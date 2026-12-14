import {
  botFolders,
  saveFolders,
  validateFolderAccess,
} from "./bot-folders.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { mainBotInput } from "../../../packages/contracts/src/bots.ts";
import type { Store, Row } from "./db.ts";
import type { Service } from "./service.ts";

export function mainBot(db: Store) {
  return db.must(`SELECT b.*, m.chat_model chatModel,m.work_model workModel
    FROM main_bot m JOIN bots b ON b.id=m.bot_id`);
}

export function mainBotView(s: Service) {
  const { id, role, memory, chatModel, workModel } = mainBot(s.db);
  const { chatProvider, workProvider } = s.config();
  const folders = botFolders(s.db, id).map(({ path, writable }) => ({
    path,
    writable,
  }));
  return {
    id,
    role,
    memory,
    folders,
    chatProvider,
    workProvider,
    chatModel,
    workModel,
  };
}

// Settings and the main chat editor share one pair of provider choices.
// Changing a provider in Settings clears only its old model override.
export function updateSettings(s: Service, patch: Row) {
  const previous = s.config();
  const next = { ...previous, ...patch };
  s.db.run("UPDATE settings SET config=?", JSON.stringify(next));
  if (previous.workProvider !== next.workProvider) {
    validateFolderAccess(next.workProvider, botFolders(s.db, mainBot(s.db).id));
    s.db.run(
      "UPDATE bots SET provider=? WHERE id IN (SELECT bot_id FROM main_bot)",
      next.workProvider,
    );
    s.db.run("UPDATE main_bot SET work_model=''");
  }
  if (previous.chatProvider !== next.chatProvider)
    s.db.run("UPDATE main_bot SET chat_model=''");
  return next;
}

export function saveMainBot(s: Service, body: unknown) {
  const {
    role,
    memory,
    folders,
    chatProvider,
    workProvider,
    chatModel,
    workModel,
  } = mainBotInput.parse(body);
  return s.db.tx(() => {
    if (folders) saveFolders(s.db, mainBot(s.db).id, workProvider, folders);
    updateSettings(s, { chatProvider, workProvider });
    s.db.run(
      "UPDATE bots SET role=?,memory=? WHERE id IN (SELECT bot_id FROM main_bot)",
      redact(role),
      redact(memory),
    );
    s.db.run(
      "UPDATE main_bot SET chat_model=?,work_model=?",
      chatModel,
      workModel,
    );
    return mainBotView(s);
  });
}
