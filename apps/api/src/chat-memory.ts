import { memoryEvidence, quotedPassages } from "./assignment-text.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import type { MemoryEdit } from "../../../packages/contracts/src/chat-memory.ts";
import { now, Problem, type Store, uid } from "./db.ts";
import { post } from "./main-messages.ts";
import { say } from "./language.ts";

export const memories = (db: Store) =>
  db.all(
    "SELECT * FROM chat_memory WHERE kind IS NOT NULL ORDER BY updated DESC,id",
  );

export function postMemoryProposal(
  db: Store,
  source: string,
  body: string,
  edit: MemoryEdit,
  operation: "save" | "forget",
  memoryId: string = uid(),
  origin = "memory-proposal:",
) {
  const id = post(db, "assistant", "memory", body, [], origin + source, source);
  db.run(
    "INSERT INTO chat_memory_requests(message_id,source_message,memory_id,version,operation,edit) VALUES(?,?,?,?,?,?)",
    id,
    source,
    memoryId,
    edit.version,
    operation,
    JSON.stringify(edit),
  );
  return id;
}

export function saveMemory(
  db: Store,
  id: string,
  edit: MemoryEdit,
  source: string | null = null,
) {
  const { kind, version, scope } = edit;
  const [subject, cue, value] = [edit.subject, edit.cue, edit.value].map((s) =>
    redact(s),
  );
  const existing = db.one("SELECT * FROM chat_memory WHERE id=?", id);
  if (
    existing?.version === version + 1 &&
    existing.kind === kind &&
    existing.scope === scope &&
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
  if (
    scope === "profile" &&
    db.one(
      "SELECT 1 FROM chat_memory WHERE scope='profile' AND kind IS NOT NULL AND id<>?",
      id,
    )
  )
    throw new Problem(
      say("Edit the existing personal reporting default."),
      409,
    );
  db.run(
    `INSERT INTO chat_memory(id,version,kind,subject,cue,value,source_message,updated,scope) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET version=excluded.version,kind=excluded.kind,subject=excluded.subject,
      cue=excluded.cue,value=excluded.value,source_message=excluded.source_message,updated=excluded.updated,scope=excluded.scope`,
    id,
    version + 1,
    kind,
    subject,
    cue,
    value,
    source,
    now(),
    scope,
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
    "UPDATE chat_memory SET version=version+1,scope='subject',kind=NULL,subject=NULL,cue=NULL,value=NULL,source_message=NULL,updated=? WHERE id=?",
    now(),
    id,
  );
  return { id };
}

// Labels are literal user input. Keep Latin identifiers distinct from longer names,
// while allowing a Chinese product name to touch ordinary Chinese prose.
export function labelPattern(label: string, global = false) {
  const escaped = label
    .normalize("NFKC")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const left = /^[\p{Script=Latin}\d_]/u.test(label)
    ? "(?<![\\p{Script=Latin}\\d_])"
    : "";
  const right = /[\p{Script=Latin}\d_]$/u.test(label)
    ? "(?![\\p{Script=Latin}\\d_])"
    : "";
  return new RegExp(left + escaped + right, global ? "giu" : "iu");
}
export function mentions(text: string, label: string) {
  return !!label && labelPattern(label).test(text.normalize("NFKC"));
}
export function memorySubject(
  db: Store,
  source: string,
  mode: string,
): string | undefined {
  if (mode === "off") return;
  const relevant = memoryEvidence(source);
  const subjects = db
    .all(
      `SELECT DISTINCT subject FROM chat_memory WHERE kind IS NOT NULL AND scope='subject'
       AND id NOT IN (SELECT memory_id FROM incident_project_memories)`,
    )
    .filter((row) => mentions(relevant, row.subject));
  if (subjects.length !== 1) return;
  const subject = String(subjects[0].subject);
  // Only one product in a comparison may have a saved entry. The local
  // catalog alone cannot establish that it owns the whole investigation.
  const sourceText = relevant.normalize("NFKC");
  if (/分别|各自|两(?:个|款|套|家|者)|二者|两边|双方|互相|对比|比对|\b(?:both|compare|versus|side by side)\b/iu.test(sourceText)) {
    const name = subject.normalize("NFKC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const connector = "(?:[和与跟及、&]|以及|\\b(?:and|versus|vs\\.?)\\b)";
    if (new RegExp(name + "\\s*" + connector + "|" + connector + "\\s*" + name, "iu").test(sourceText)) return;
  }
  return subject;
}
export function matchingMemories(
  db: Store,
  source: string,
  action: string,
  mode: string,
  primary?: string,
  ownsRequest = false,
) {
  if (!primary) return [];
  const subject = memorySubject(db, source, mode);
  if (
    !subject ||
    subject.normalize("NFKC").toLowerCase() !== primary.normalize("NFKC").toLowerCase()
  )
    return [];
  const relevant = memoryEvidence(source);
  const scopes = [action];
  let batchIntroduction = "";
  // A short planner summary may describe only the file-reading step. An
  // explicitly addressed subject in this worker's own brief also establishes scope.
  if (ownsRequest) {
    const [first, next = ""] = relevant.trim().split(/[。.!?！？,，;；\n]+\s*/u, 2);
    const markSubject = (line: string) => line.replace(labelPattern(subject, true), "@").replace(/[“”‘’「」『』"']/gu, "");
    const subjectRequest = /^(?:请|麻烦)?(?:帮我)?(?:调查|核对|核查|检查|审阅|查看|统计)\s*(?:产品|服务|应用)?\s*@(?=的|第|\s|$)|^(?:please )?(?:investigate|audit|review|inspect|check) (?:the |our )?(?:(?:product|service|application) )?@(?=s\b|\s|$)/iu;
    if (subjectRequest.test(markSubject(first)))
      scopes.push(first);
    // In “A new manifest arrived. Inspect Orchid batch 9”, the first
    // sentence supplies the activity omitted from the second. A different
    // named activity after the batch number must still get its own scope.
    const request = markSubject(next);
    const batchOnly = /^(?:的?第[零〇一二两三四五六七八九十百千万\d]+批(?:次)?|\s+(?:for )?(?:batch|lot)[\s#-]+\d+(?: (?:using|from|against) (?:the |our )?(?:existing |local )?(?:project|workspace|repository) (?:files|records|logs))?)$/iu;
    if (subjectRequest.test(request) && batchOnly.test(request.replace(subjectRequest, ""))) {
      scopes.push(next);
      batchIntroduction = first;
    }
  }
  const own = scopes.filter(scope => mentions(scope, subject));
  if (!own.length) return [];
  const records = db.all(
    `SELECT * FROM chat_memory WHERE subject=? AND kind IS NOT NULL
     AND id NOT IN (SELECT memory_id FROM incident_project_memories) ORDER BY updated DESC,id`,
    subject,
  );
  return records.filter(r => {
    if (!r.cue) return true;
    if (!mentions(relevant, r.cue)) return false;
    if (own.some(scope => mentions(scope, r.cue))) return true;
    const introduction = batchIntroduction.replace(labelPattern(r.cue, true), "@");
    return /^(?:(?:新(?:的?一[份个批])?|(?:刚|刚刚)(?:收到|拿到)(?:一[份个批])?)@(?:刚刚?|已经)?(?:到了|到齐了|来了)?|(?:a|the) (?:new|fresh|next) @ (?:has arrived|just arrived|is here)|we (?:just |have just )?received (?:the |a |a new |a fresh )?@)$/iu.test(introduction);
  });
}
// A common location label only names a workspace when the user uses it as a proper name.
export function genericProjectLabel(label: string) {
  const text = label.normalize("NFKC").trim();
  return /^(?:(?:这个|那个|其|该|这|本|当前|本地|对应|现有|已有|选定|已选|默认|常用)(?:的)?)*(?:(?:项目|工程|工作区|目录|文件夹)(?:的)?)+(?:里|内|中)?$/u.test(text) ||
    /^(?:这个|那个|当前|本地|对应|现有|已有|选定|已选|默认|常用|该|本)(?:的)?$/u.test(text) ||
    /^(?:the|a|an|this|that|its|my|our|current|local|working|existing|selected|default|usual|corresponding|project|workspace|directory|folder)(?:\s+(?:current|local|working|existing|selected|default|usual|corresponding|project|workspace|directory|folder))*$/iu.test(text);
}

export function rememberedFolder(
  records: ReturnType<typeof memories>,
  projects: ReturnType<Store["projects"]>,
  source: string,
  hint: string,
) {
  const rules = records.filter((r) => r.kind === "project");
  if (
    !rules.length ||
    !hint ||
    (hint !== "?" && hint.toLowerCase() !== rules[0].subject.toLowerCase())
  )
    return;
  const quoted = new Set(Array.from(source.normalize("NFKC").toLowerCase().matchAll(quotedPassages),
    match => match[0].slice(1, -1).trim()));
  const namesProject = (name: string) => genericProjectLabel(name)
    ? quoted.has(name.normalize("NFKC").toLowerCase()) : mentions(source, name);
  if (
    new Set(rules.map((r) => r.value)).size !== 1 ||
    projects.some((p) => namesProject(p.name))
  )
    return;
  if (
    /别用|不用|不要|除外|忽略|临时|这次改|\b(?:except|instead|ignore|avoid|not|temporary)\b/i.test(
      source,
    )
  )
    return;
  const folder = projects.find((p) => p.id === rules[0].value && p.enabled);
  if (
    folder &&
    projects.filter((p) => p.name.toLowerCase() === folder.name.toLowerCase())
      .length === 1
  )
    return { folder, subject: rules[0].subject, rules: [...new Map(rules.map(r => [r.id, r])).values()] };
}
export function rememberAssignmentNotes(
  db: Store,
  goal: string,
  records: ReturnType<typeof memories>,
) {
  const notes = records.filter((r) => r.kind !== "project");
  if (!notes.some((r) => r.kind === "preference")) {
    const fallback = db.one(
      "SELECT id,version FROM chat_memory WHERE scope='profile' AND kind='preference'",
    );
    if (fallback) notes.push(fallback);
  }
  for (const note of notes.slice(0, 3))
    db.run(
      "INSERT INTO assignment_memory VALUES(?,?,?)",
      goal,
      note.id,
      note.version,
    );
}
export function memoryInstruction(db: Store, goal: string) {
  const notes = db.all(
    `SELECT m.kind,m.value FROM assignment_memory a JOIN chat_memory m
    ON m.id=a.memory_id AND m.version=a.version WHERE a.goal_id=? AND m.kind IN ('fact','preference')
    ORDER BY m.updated DESC,m.id`,
    goal,
  );
  let result = "";
  for (const note of notes) {
    const next =
      (result ||
        "\nSaved context for this assignment. Follow the current request and permissions first.") +
      "\n" +
      JSON.stringify(note);
    if (Buffer.byteLength(next) <= 1200) result = next;
  }
  return result;
}
