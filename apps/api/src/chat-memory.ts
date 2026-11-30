import { redact } from "../../../packages/agent-core/src/index.ts";
import type { MemoryEdit } from "../../../packages/contracts/src/chat-memory.ts";
import { now, Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

export const memories = (db: Store) =>
  db.all(
    "SELECT * FROM chat_memory WHERE kind IS NOT NULL ORDER BY updated DESC,id",
  );

export function saveMemory(
  db: Store,
  id: string,
  edit: MemoryEdit,
  source: string | null = null,
) {
  const { kind, version } = edit;
  const [subject, cue, value] = [edit.subject, edit.cue, edit.value].map((s) =>
    redact(s),
  );
  const existing = db.one("SELECT * FROM chat_memory WHERE id=?", id);
  if (
    existing?.version === version + 1 &&
    existing.kind === kind &&
    existing.subject === subject &&
    existing.cue === cue &&
    existing.value === value &&
    existing.source_message === source
  )
    return { id };
  if ((existing?.version ?? 0) !== version || (existing && !existing.kind))
    throw new Problem(
      say("This memory changed. Read its current version and try again."),
      409,
    );
  if (
    kind === "project" &&
    !db.projects().some((w) => w.id === value && w.enabled)
  )
    throw new Problem(say("Choose an authorized project."));
  db.run(
    `INSERT INTO chat_memory(id,version,kind,subject,cue,value,source_message,updated) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET version=excluded.version,kind=excluded.kind,subject=excluded.subject,
      cue=excluded.cue,value=excluded.value,source_message=excluded.source_message,updated=excluded.updated`,
    id,
    version + 1,
    kind,
    subject,
    cue,
    value,
    source,
    now(),
  );
  return { id };
}
export function forgetMemory(db: Store, id: string, version: number) {
  const row = db.must("SELECT kind,version FROM chat_memory WHERE id=?", id);
  if (!row.kind && row.version === version + 1) return { id };
  if (!row.kind || row.version !== version)
    throw new Problem(
      say("This memory changed. Read its current version and try again."),
      409,
    );
  // Retain the ID and revision so an old request cannot recreate forgotten content.
  db.run(
    "UPDATE chat_memory SET version=version+1,kind=NULL,subject=NULL,cue=NULL,value=NULL,source_message=NULL,updated=? WHERE id=?",
    now(),
    id,
  );
  return { id };
}
