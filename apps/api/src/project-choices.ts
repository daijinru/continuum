import { mentions, postMemoryProposal } from "./chat-memory.ts";
import type { Row, Store } from "./db.ts";
import { say } from "./language.ts";
import type { Intent } from "./main-model.ts";

// Quoted examples may themselves contain an instruction about memory.
const outsideQuotes = (text: string) =>
  text.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|(?<![\p{L}\d])'[^'\n]+'(?![\p{L}\d])/gu, "…");
const clauses = (text: string) => text.split(/[。，,；;！？!?\n]+|\.(?=\s|$|(?:do not|don['’]t|please|never|just|only|use|choose|select)\b)/iu)
  .map(s => s.trim()).filter(Boolean);

function oneTimeClause(text: string) {
  const value = text.trim().replace(/^(?:但是?|不过|but\s+)\s*/iu, "");
  if (/^(?:(?:这个|该)?(?:选择|目录|项目|文件夹))?(?:就|只|仅|只限|仅限|仅用于|只用于)?(?:这(?:一?次|回)|本次|本轮)(?:就好|即可|而已)?$/u.test(value) ||
      /^(?:just this (?:once|time)|(?:for )?this (?:time|run|assignment|task) only|only (?:for )?this (?:time|run|assignment|task)|one[- ]off)$/iu.test(value))
    return true;
  // Strip only the addressee and the subject of the user's selection.
  const instruction = value.replace(/^(?:(?:请|也|就|这一次|这次|这回|本次|我的|我选的|我选择的|所选的?|这个|该|的|项目|目录|文件夹|选择)\s*)+/u, "");
  const negative = /^(?:别|不要|不用|不必|无需)(?:再)?(.+)$/u.exec(instruction)?.[1];
  if (negative) {
    const memory = /^(?:记住|记下|记录|保存|学习|记)(.*)$/u.exec(negative);
    if (memory && /^(?:我选的|这个|这次|本次|它|的|项目|目录|文件夹|选择|偏好|到长期记忆里|下来|了|吧)*$/u.test(memory[1]))
      return true;
    const preference = /^(?:把|将)?(.*?)(?:当作|当成|算作?|算成|记为|视为|留作)((?:以后|我的?|长期|固定|的)*(?:习惯|偏好|默认(?:设置|项目|目录|选择)?))$/u.exec(negative);
    return !!preference && /^(?:这(?:一?次|回)|本次|我选的|我选择的|这个|该|的|项目|文件夹|目录|选择)*$/u.test(preference[1]);
  }
  const english = /^(?:(?:please|also|and)\s+)*(?:do not|don['’]t|never)\s+(.+)$/iu.exec(value)?.[1];
  if (!english) return false;
  const retention = /^(?:remember|save|record|retain|learn from)(?:\s+(.+))?$/iu.exec(english);
  if (retention) {
    const object = (retention[1] ?? "").replace(/\s+for this (?:task|assignment)$/iu, "");
    if (!object || /^(?:it|this|that|(?:this|that|my|the) (?:project |folder |directory )?(?:project|folder|directory|choice|selection)|(?:which|the) (?:project|folder|directory) I (?:choose|select|use|chose|selected))$/iu.test(object))
      return true;
  }
  return /^(?:treat|use|count|save|keep) (?:this|that|it|(?:this|my) (?:choice|selection)) as (?:a |my |the )?(?:default|preference|habit)$/iu.test(english);
}

export function declinesProjectLearning(source: string) {
  return clauses(outsideQuotes(source)).some(oneTimeClause);
}

function skipProjectObservation(source: string) {
  const text = outsideQuotes(source);
  return clauses(text).some(oneTimeClause) ||
    /仅(?:限)?本次|只(?:限)?这次|这次(?:改|先)用|临时|\b(?:just this time|this time only|only this time|one[- ]off|temporar\w*)\b/i.test(text);
}

export function projectReplyChoice(text: string, projects: Row[]) {
  const input = text.trim().normalize("NFKC").toLowerCase();
  const nameOf = (p: Row) => String(p.name).trim().normalize("NFKC").toLowerCase();
  const direct = projects.filter(p => nameOf(p) === input);
  if (direct.length) return direct.length === 1 && direct[0].enabled ? {project: direct[0], once: false} : undefined;
  let result: {project: Row; once: boolean} | undefined;
  // Replace the complete registered name before splitting. A comma, period or
  // quotation mark in the actual folder name is part of the name.
  if (input.includes("\u0000")) return;
  for (const project of projects) {
    const name = nameOf(project), at = input.indexOf(name);
    if (!name || at < 0) continue;
    const form = (input.slice(0, at) + "\u0000" + input.slice(at + name.length))
      .replace(/“\u0000”|‘\u0000’|「\u0000」|『\u0000』|"\u0000"|'\u0000'/u, "\u0000");
    const parts = clauses(outsideQuotes(form));
    const selection = parts.find(s => s.includes("\u0000"));
    if (!selection || parts.some(s => s !== selection && !oneTimeClause(s))) continue;
    const [prefix, suffix] = selection.split("\u0000").map(s => s.trim());
    if (!/^(?:(?:请|只|就|这次|本次|这回|这一次)*(?:使用|选择|选|用)|(?:please\s+)?(?:use|choose|select))?$/iu.test(prefix) ||
        (suffix && !oneTimeClause(suffix))) continue;
    if (result || !project.enabled) return;
    result = {project, once: !!suffix || parts.length > 1 || /这次|本次|这回|这一次/u.test(prefix)};
  }
  return result;
}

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
    skipProjectObservation(source)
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
