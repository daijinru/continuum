import { captureInput } from "./protected-inputs.ts";
import { unlinkSync } from "node:fs";
import { desktopReceipt, identity, receiptPath } from "./desktop-test.ts";
import { z } from "zod";
import {
  maskSecrets,
  type Context,
} from "../../../packages/agent-core/src/index.ts";
import { checkKind } from "../../../packages/codex-adapter/src/check.ts";
import { Problem, uid, type Store } from "./db.ts";
import { say } from "./language.ts";

const checkArguments = z
  .array(
    z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  )
  .min(1)
  .max(64)
  .refine(
    (a) =>
      a.length > 0 &&
      JSON.stringify(a).length <= 4096 &&
      checkKind(a) !== "other" &&
      !a.some((arg) =>
        /^--?(?:token|api[-_]?key|authorization|password|secret)$/i.test(arg),
      ) &&
      maskSecrets(a.join(" ")) === a.join(" "),
  );

export function revokeProjectCheck(db: Store, project: string, id?: string) {
  const grant = db.one(
    "SELECT id, desktop FROM project_checks WHERE workspace_id=?",
    project,
  );
  if (!grant || (id && id !== grant.id)) return false;
  db.run(
    "DELETE FROM project_checks WHERE workspace_id=? AND id=?",
    project,
    grant.id,
  );
  if (grant.desktop) {
    // Even if the settings directory has become read-only, a detached receipt
    // cannot authorize a future grant, which will have a new random ID.
    try {
      unlinkSync(receiptPath(db.home, grant.id));
    } catch {
      /* absent or inaccessible */
    }
  }
  return true;
}

export function setProjectCheck(db: Store, project: string, body: unknown) {
  const input = z
    .union([
      z
        .object({
          argv: checkArguments,
          once: z.boolean(),
          desktop: z.boolean().optional(),
        })
        .strict()
        .refine((c) => !c.desktop || (c.once && checkKind(c.argv) === "test")),
      z.object({ revoke: z.string().uuid() }).strict(),
    ])
    .parse(body);
  if ("revoke" in input) {
    if (!revokeProjectCheck(db, project, input.revoke))
      throw new Problem(
        say("The project test changed. Refresh Settings."),
        409,
      );
    return { revoked: true };
  }
  const path = db.allowed(project);
  db.must("SELECT * FROM authorized_projects WHERE workspace_id=?", project);
  if (db.one("SELECT 1 FROM project_checks WHERE workspace_id=?", project))
    throw new Problem(say("Revoke the current project test first."));
  const id = uid();
  db.run(
    "INSERT INTO project_checks(workspace_id,id,directory,argv,once_only,desktop) VALUES(?,?,?,?,?,?)",
    project,
    id,
    identity(path),
    JSON.stringify(input.argv),
    Number(input.once),
    Number(!!input.desktop),
  );
  return { id };
}

export function reserveProjectCheck(db: Store, root: string, project: string) {
  db.run(
    `INSERT INTO team_checks
    SELECT ?,id FROM project_checks c WHERE workspace_id=? AND
      (once_only=0 OR (NOT EXISTS(SELECT 1 FROM team_checks t WHERE t.check_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM check_retries WHERE grant_id=c.id)))`,
    root,
    project,
  );
}

// A durable requirement outlives its grant. Revalidate the live permission at
// dispatch, including the directory identity and the exact original task.
export function requiredTest(
  db: Store,
  key: string,
  project: string,
): Context["requiredTest"] {
  const row = db.one(
    `SELECT t.check_id,v.developer,v.root FROM team_checks t JOIN team_verifications v USING(root)
    LEFT JOIN team_corrections c USING(root) WHERE v.developer=? OR c.repair=?`,
    key,
    key,
  );
  if (!row) return;
  const id = row.check_id as string;
  const grant = projectGrant(db, id, project, row.root);
  return { ...grant, captureBaseline: key === row.developer && !grant.desktop };
}

export function projectGrant(
  db: Store,
  id: string,
  project: string,
  root?: string,
): NonNullable<Context["requiredTest"]> {
  const get = () =>
    db.one(
      "SELECT * FROM project_checks WHERE id=? AND workspace_id=?",
      id,
      project,
    );
  const grant = get();
  return {
    id,
    command: grant?.argv,
    desktop: !!grant?.desktop,
    authorize(path, launch) {
      const current = get();
      if (
        !grant ||
        !current ||
        current.argv !== grant.argv ||
        current.desktop !== grant.desktop ||
        db.allowed(project) !== path ||
        identity(path) !== grant.directory
      )
        return;
      // Bind a managed test and its retries to the file captured for this
      // assignment. An altered script must not inherit the original grant.
      if (root) {
        const pinned = db.one(
          `SELECT json_extract(item.value,'$.path') path,
          json_extract(item.value,'$.digest') digest,json_extract(item.value,'$.version') version
          FROM project_comparisons p,json_each(p.files) item
          WHERE p.root=? AND json_extract(item.value,'$.protectedTest')=1`,
          root,
        );
        if (pinned) {
          if (
            !pinned.digest ||
            !pinned.version ||
            grant.desktop ||
            grant.argv !== JSON.stringify(["node", "--test", pinned.path])
          )
            return;
          const current = captureInput(path, pinned.path);
          if (
            current.version !== pinned.version ||
            current.digest !== pinned.digest
          )
            return;
        }
      }
      if (
        grant.desktop &&
        (checkKind(JSON.parse(current.argv)) !== "test" ||
          !desktopReceipt(db.home, id, path, current.argv, launch))
      )
        return;
      return {
        argv: checkArguments.parse(JSON.parse(grant.argv)),
        desktop: !!grant.desktop,
      };
    },
  };
}
