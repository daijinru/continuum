import { botCapabilities,saveCapabilities } from "./bot-capabilities.ts";
import {
  botFolders,
  saveFolders,
  validateFolderAccess,
} from "./bot-folders.ts";
import { botUsage, saveLimits } from "./bot-budget.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { mainBotInput } from "../../../packages/contracts/src/bots.ts";
import type { Store, Row } from "./db.ts";
import type { Service } from "./service.ts";

export function mainBot(db: Store) {
  return db.must(`SELECT b.*
    FROM main_bot m JOIN bots b ON b.id=m.bot_id`);
}

export function mainBotView(s: Service) {
  const { id, role, memory, provider } = mainBot(s.db);
  const folders = botFolders(s.db, id).map(({ path, writable }) => ({
    path,
    writable,
  }));
  return {
    ...botUsage(s.db, id),
    ...botCapabilities(s.db,id),
    id,
    role,
    memory,
    folders,
    provider,
  };
}

export function updateSettings(s: Service, patch: Row) {
  const previous = s.config();
  const { provider, ...config } = { ...previous, ...patch };
  if (provider !== previous.provider) {
    const { id } = mainBot(s.db);
    validateFolderAccess(provider, botFolders(s.db, id));
    s.db.run("UPDATE bots SET provider=? WHERE id=?", provider, id);
  }
  s.db.run("UPDATE settings SET config=?", JSON.stringify(config));
  return { ...config, provider };
}

export function saveMainBot(s: Service, body: unknown) {
  const profile=mainBotInput.parse(body);
  const { role, memory, folders, dailyRuns, dailyTokens, provider } = profile;
  return s.db.tx(() => {
    const { id } = mainBot(s.db);
    saveCapabilities(s.db,id,profile);
    if (folders) saveFolders(s.db, id, provider, folders);
    else validateFolderAccess(provider, botFolders(s.db, id));
    if (dailyRuns !== undefined || dailyTokens !== undefined) {
      const limits = botUsage(s.db, id);
      saveLimits(
        s.db,
        id,
        dailyRuns ?? limits.dailyRuns,
        dailyTokens ?? limits.dailyTokens,
      );
    }
    s.db.run(
      "UPDATE bots SET role=?,memory=?,provider=? WHERE id=?",
      redact(role),
      redact(memory),
      provider,
      id,
    );
    return mainBotView(s);
  });
}
