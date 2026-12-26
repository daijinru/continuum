import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base } from "@playwright/test";
import { saveGroup } from "../../apps/api/src/bot-groups.ts";
import { saveBot } from "../../apps/api/src/bots.ts";
import { createServer } from "../../apps/api/src/server.ts";

type Server = Awaited<ReturnType<typeof createServer>>;
export const test = base.extend<{
  chats: {
    server: Server;
    url: string;
    editor: string;
    reviewer: string;
    group: string;
  };
}>({
  chats: async ({}, use) => {
    const home = mkdtempSync(join(tmpdir(), "ct-recent-"));
    const server = await createServer({ home, worker: false, seed: false });
    try {
      const add = (name: string) =>
        saveBot(server.db, { name, provider: "codex", role: name });
      const editor = add("编辑");
      const reviewer = add("审查");
      const group = saveGroup(server.db, {
        name: "周报",
        members: [editor, reviewer],
      });
      const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
      await use({ server, url, editor, reviewer, group });
    } finally {
      const closing = server.app.close();
      server.app.server.closeAllConnections();
      await closing;
      rmSync(home, { recursive: true, force: true });
    }
  },
});
