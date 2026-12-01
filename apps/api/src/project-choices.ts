import { mentions, postMemoryProposal } from "./chat-memory.ts";
import type { Row, Store } from "./db.ts";
import { say } from "./language.ts";
import type { Intent } from "./main-model.ts";

export function hasProjectMemory(db: Store, subject: string, cue: string) {
  return db.one(
    "SELECT 1 FROM chat_memory WHERE kind='project' AND subject=? COLLATE NOCASE AND (cue='' OR cue=? COLLATE NOCASE)",
    subject,
    cue,
  );
}

export function observeProjectChoice(
  db: Store,
  intent: Intent,
  source: string,
  answer: string,
  project?: Row,
) {
  const { subject, activity } = intent;
  // A literal short label from the assignment is enough to group choices.
  // The observations store no transcript or attachment content.
  const grounded = (s?: string): s is string =>
    !!s &&
    s.length <= 80 &&
    /^[\p{L}][\p{L}\p{M}\p{N} _-]*$/u.test(s) &&
    mentions(source, s) &&
    mentions(intent.text, s);
  if (
    !grounded(subject) ||
    !grounded(activity) ||
    /仅(?:限)?本次|只(?:限)?这次|这次(?:改|先)用|临时|\b(?:just this time|this time only|only this time|one[- ]off|temporar\w*)\b/i.test(
      source,
    )
  )
    return;
  const cue = subject.toLowerCase() === activity.toLowerCase() ? "" : activity;
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  db.run(
    "DELETE FROM project_choice_patterns WHERE proposal IS NULL AND last_choice < ?",
    cutoff,
  );
  db.run(
    "UPDATE project_choice_patterns SET selections=0 WHERE subject=? AND cue=? AND workspace_id IS NOT ? AND selections>0",
    subject,
    cue,
    project?.id ?? null,
  );
  if (!project || hasProjectMemory(db, subject, cue)) return;
  const pattern = db.must(
    `INSERT INTO project_choice_patterns(subject,cue,workspace_id,selections,last_choice) VALUES(?,?,?,1,?)
     ON CONFLICT(subject,cue,workspace_id) DO UPDATE SET selections=min(3,selections+1),last_choice=excluded.last_choice
     RETURNING selections, proposal`,
    subject,
    cue,
    project.id,
    new Date().toISOString(),
  );
  if (pattern.proposal || pattern.selections < 3) return;
  const body =
    say(
      "You chose “{0}” for three assignments about “{1}”. Remember this project for similar work?",
      project.name,
      [subject, cue].filter(Boolean).join(" · "),
    ) +
    "\n\n" +
    project.path;
  const proposal = postMemoryProposal(
    db,
    answer,
    body,
    {
      kind: "project",
      scope: "subject",
      subject,
      cue,
      value: project.id,
      version: 0,
    },
    "save",
    undefined,
    "project-memory-suggestion:",
  );
  db.run(
    "UPDATE project_choice_patterns SET proposal=? WHERE subject=? AND cue=? AND workspace_id=?",
    proposal,
    subject,
    cue,
    project.id,
  );
}
