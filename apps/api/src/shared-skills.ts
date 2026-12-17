import {
  capabilities,
  libraryRef,
  skillContent,
  skills,
} from "../../../packages/contracts/src/bots.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { Problem, uid, type Store } from "./db.ts";
import { say } from "./language.ts";

function links(db: Store) {
  return db.all(`SELECT b.name,c.bot_id,c.settings,json_extract(s.value,'$.shared.id') AS skill
    FROM bot_capabilities c JOIN bots b ON b.id=c.bot_id,
    json_each(c.settings,'$.skills') s WHERE json_extract(s.value,'$.shared.id') IS NOT NULL`);
}
export function sharedSkills(db: Store) {
  const used = links(db);
  return db
    .all("SELECT * FROM shared_skills ORDER BY name COLLATE NOCASE")
    .map((row) => ({
      ...row,
      bots: used.filter((l) => l.skill === row.id).map((l) => l.name),
    }));
}

// Keep each profile's snapshot and the library in one transaction. Dispatch never
// needs to scan the library or send unrelated skills to an executor.
function propagate(
  db: Store,
  id: string,
  revision: number,
  content?: { name: string; instructions: string },
) {
  for (const link of links(db).filter((l) => l.skill === id)) {
    const config = capabilities.parse(JSON.parse(link.settings));
    const next = skills.safeParse(
      config.skills!.flatMap((s) =>
        s.shared?.id !== id
          ? [s]
          : content
            ? [{ ...s, ...content, shared: { id, revision } }]
            : [],
      ),
    );
    if (!next.success)
      throw new Problem(
        say(
          "A linked Bot has a duplicate name or would exceed its skill limit.",
        ),
        409,
      );
    if (next.data.length) config.skills = next.data;
    else delete config.skills;
    db.run(
      "UPDATE bot_capabilities SET settings=?, revision=revision+1 WHERE bot_id=?",
      JSON.stringify(config),
      link.bot_id,
    );
  }
}

function checkRevision(db: Store, id: string, revision: number) {
  if (
    !db.one(
      "SELECT 1 FROM shared_skills WHERE id=? AND revision=?",
      id,
      revision,
    )
  )
    throw new Problem(say("Shared skill changed. Refresh and try again."), 409);
}
export function writeSkill(db: Store, body: unknown, id?: string) {
  const entry = id
    ? skillContent.extend({ revision: libraryRef.shape.revision }).parse(body)
    : { ...skillContent.parse(body), revision: 0 };
  const content = skillContent.parse({
    name: redact(entry.name),
    instructions: redact(entry.instructions),
  });
  return db.tx(() => {
    if (id) checkRevision(db, id, entry.revision);
    const rows = db.all("SELECT id,name FROM shared_skills");
    if (
      rows.some(
        (r) =>
          r.id !== id && r.name.toLowerCase() === content.name.toLowerCase(),
      )
    )
      throw new Problem(say("Choose a different shared skill name."), 409);
    if (!id && rows.length >= 128)
      throw new Problem(say("The library holds up to 128 skills."));
    const key = id ?? uid();
    db.run(
      `INSERT INTO shared_skills VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE
      SET name=excluded.name,instructions=excluded.instructions,revision=excluded.revision`,
      key,
      entry.revision + 1,
      content.name,
      content.instructions,
    );
    if (id) propagate(db, key, entry.revision + 1, content);
    return key;
  });
}
export function deleteSkill(db: Store, id: string, body: unknown) {
  const { revision } = libraryRef.omit({ id: true }).parse(body);
  return db.tx(() => {
    checkRevision(db, id, revision);
    propagate(db, id, revision);
    db.run("DELETE FROM shared_skills WHERE id=?", id);
    return id;
  });
}
