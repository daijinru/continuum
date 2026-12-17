import { z } from "zod";
import {
  maskSecrets,
  type ToolExtension,
} from "../../../packages/agent-core/src/index.ts";
import {
  libraryRef,
  capabilities,
  type Capabilities,
} from "../../../packages/contracts/src/bots.ts";
import { toolDefinition } from "../../../packages/contracts/src/tool-library.ts";
import { botCapabilities, goalBot } from "./bot-capabilities.ts";
import { Problem, uid, type Store } from "./db.ts";
import { say } from "./language.ts";

const grants = `SELECT b.name,c.bot_id,c.settings,json_extract(e.value,'$.id') tool
  FROM bot_capabilities c JOIN bots b ON b.id=c.bot_id,json_each(c.settings,'$.extensions') e`;
export function listTools(db: Store) {
  const used = db.all(grants);
  return db.all("SELECT * FROM bot_tools ORDER BY name").map((t) => ({
    ...t,
    spec: JSON.parse(t.spec),
    bots: used
      .filter((r) => r.tool === t.id)
      .map((r) => ({ id: r.bot_id, name: r.name })),
  }));
}
function stale() {
  return new Problem(
    say("Tool changed. Review the current definition before granting access."),
    409,
  );
}
// Changing a command must never transfer old consent to new behavior.
function revoke(db: Store, id: string, revision: number, bot?: string) {
  if (
    !db.one("SELECT 1 FROM bot_tools WHERE id=? AND revision=?", id, revision)
  )
    throw stale();
  const owners = db.all(grants + " WHERE json_extract(e.value,'$.id')=?", id);
  for (const row of owners) {
    if (bot && row.bot_id !== bot) continue;
    const config = capabilities.parse(JSON.parse(row.settings));
    config.extensions = config.extensions?.filter((e) => e.id !== id);
    if (!config.extensions?.length) delete config.extensions;
    db.run(
      "UPDATE bot_capabilities SET settings=?,revision=revision+1 WHERE bot_id=?",
      JSON.stringify(config),
      row.bot_id,
    );
  }
}
const version = libraryRef.omit({ id: true });
export function removeTool(db: Store, id: string, body: unknown, one: boolean) {
  const { revision, bot } = one
    ? version.extend({ bot: z.string().uuid() }).parse(body)
    : { ...version.parse(body), bot: undefined };
  return db.tx(() => {
    revoke(db, id, revision, bot);
    if (!one) db.run("DELETE FROM bot_tools WHERE id=?", id);
    return id;
  });
}
export function saveTool(db: Store, body: unknown, id?: string) {
  const { definition, revision } = id
    ? version.extend({ definition: toolDefinition }).parse(body)
    : { definition: toolDefinition.parse(body), revision: 0 };
  const { name, description, kind, spec } = definition;
  const text = [name, description, ...spec].join(" ");
  if (
    maskSecrets(text) !== text ||
    /--?(token|password|secret|api-key)\b/i.test(text)
  )
    throw new Problem(say("Keep credentials out of tools."));
  return db.tx(() => {
    if (id) revoke(db, id, revision);
    if (
      db.one("SELECT 1 FROM bot_tools WHERE name=? AND id<>?", name, id ?? "")
    )
      throw new Problem(say("Tool name already in use."), 409);
    if (!id && db.must("SELECT count(*) n FROM bot_tools").n >= 128)
      throw new Problem(say("The library holds up to 128 tools."));
    const key = id ?? uid();
    db.run(
      `INSERT INTO bot_tools VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      revision=excluded.revision,name=excluded.name,description=excluded.description,kind=excluded.kind,spec=excluded.spec`,
      key,
      revision + 1,
      name,
      description,
      kind,
      JSON.stringify(spec),
    );
    return key;
  });
}

function permits(profile: Capabilities, kind: ToolExtension["kind"]) {
  return kind === "read"
    ? profile.access?.batchRead !== false
    : !profile.access?.readOnly && profile.access?.checks !== false;
}

export function grantedTools(
  db: Store,
  goal: string,
  live: () => boolean,
): ToolExtension[] {
  const owner = goalBot(db, goal);
  if (!owner) return [];
  const profile = botCapabilities(db, owner.bot_id);
  return (profile.extensions ?? []).flatMap((ref) => {
    const row = db.one(
      "SELECT * FROM bot_tools WHERE id=? AND revision=?",
      ref.id,
      ref.revision,
    );
    if (!row) return [];
    const tool = toolDefinition.parse({
      name: row.name,
      description: row.description,
      kind: row.kind,
      spec: JSON.parse(row.spec),
    });
    if (!permits(profile, tool.kind)) return [];
    // A run may outlive a grant. Check the exact tool and its parent permission
    // again, without suspending unrelated tools on the same Bot.
    return [
      {
        ...tool,
        authorized: () => {
          if (
            !live() ||
            !db.one(
              "SELECT 1 FROM bot_tools WHERE id=? AND revision=?",
              ref.id,
              ref.revision,
            )
          )
            return false;
          const current = botCapabilities(db, owner.bot_id);
          return (
            permits(current, tool.kind) &&
            !!current.extensions?.some(
              (t) => t.id === ref.id && t.revision === ref.revision,
            )
          );
        },
      },
    ];
  });
}
