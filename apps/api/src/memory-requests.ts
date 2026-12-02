import { memoryEdit } from "../../../packages/contracts/src/chat-memory.ts";
import {
  forgetMemory,
  labelPattern,
  memories,
  mentions,
  postMemoryProposal,
  saveMemory,
} from "./chat-memory.ts";
import { hasProjectMemory, projectReplyChoice } from "./project-choices.ts";
import {
  memoryEvidence,
  quotedBlocks,
  quotedPassages,
} from "./assignment-text.ts";
import { post } from "./main-messages.ts";
import { say } from "./language.ts";
import { Problem, type Store, type Row } from "./db.ts";
import type { MemoryPlan } from "./main-model.ts";

export function linkedMemoryRequest(db: Store, id: string) {
  return db.one(
    "SELECT * FROM chat_memory_requests WHERE message_id=? OR receipt=?",
    id,
    id,
  );
}
export function memoryCommand(text: string) {
  const authored = text
    .replace(quotedBlocks, "…")
    .replace(quotedPassages, "…")
    .trim();
  return (
    /^(?:请(?:帮我)?)?(?:记住|记得|记下|忘掉|忘记)|^(?:please\s+)?(?:remember|forget)\b/i.test(
      authored,
    ) ||
    /^(?:今后|以后|从今以后).*(?:都用|改用|迁到|一律|优先|先给我结论|请记得|请记住)/.test(
      authored,
    )
  );
}
type ProjectChange = MemoryPlan | { op: "clarify"; question: string };

type RememberedScope = { subject: string; cue: string };
function missingProject(
  source: string,
  plan: ProjectChange,
): RememberedScope | undefined {
  if (plan.op !== "save" || plan.kind !== "project" || plan.value.trim())
    return;
  const subject = plan.subject.trim();
  const evidence = memoryEvidence(source);
  if (!subject || !mentions(evidence, subject)) return;
  // The activity in “查看 X 的 Y 时” is Y. Saving the bare verb would apply
  // the preference to other work and miss the next request that names Y.
  const named = labelPattern(subject).exec(evidence);
  const after = named ? evidence.slice(named.index + named[0].length) : "";
  const possessive =
    /^的\s*([\p{L}\p{N} _-]{1,80}?)(?=(?:(?:以后|今后|通常|一般|应该|默认)(?:应?该)?(?:在|去|用|选)|在(?:哪|什么)|(?:时|的时候)\s*[,，。.!?！？]))/u.exec(
      after,
    );
  const cue = (possessive?.[1] ?? plan.cue).trim();
  if (!cue || mentions(evidence, cue)) return { subject, cue };
}

function projectRule(db: Store, scope: RememberedScope) {
  return db.one(
    "SELECT id,version,updated FROM chat_memory WHERE kind='project' AND scope='subject' AND subject=? COLLATE NOCASE AND cue=? COLLATE NOCASE",
    scope.subject,
    scope.cue,
  );
}

function keepProjectQuestion(
  db: Store,
  id: string,
  scope: RememberedScope,
  issued?: string,
) {
  const prior = projectRule(db, scope);
  const version =
    issued && prior && prior.updated > issued ? -1 : (prior?.version ?? 0);
  db.run(
    `INSERT INTO memory_project_questions(message_id,subject,cue,previous_memory,previous_version)
    VALUES(?,?,?,?,?) ON CONFLICT(message_id) DO NOTHING`,
    id,
    scope.subject,
    scope.cue,
    prior?.id ?? null,
    version,
  );
}

export async function pendingMemoryProject(
  db: Store,
  card: Row | undefined,
  parse: (text: string) => Promise<MemoryPlan>,
) {
  if (!card || card.role !== "assistant") return;
  const id = card.origin?.startsWith("memory-project-wait:")
    ? card.origin.split(":")[1]
    : card.id;
  const load = () =>
    db.one("SELECT * FROM memory_project_questions WHERE message_id=?", id);
  const saved = load();
  if (saved) return saved;
  // Older versions sometimes used an ordinary acknowledgement or a working-project picker.
  if (!["ack", "question", "project"].includes(card.kind) || !card.reply_to)
    return;
  const source = db.one(
    `SELECT * FROM main_messages u WHERE id=? AND role='user' AND reply_goal IS NULL
    AND NOT EXISTS(SELECT 1 FROM main_refs WHERE message_id IN (u.id,?,u.reply_to))`,
    card.reply_to,
    id,
  );
  const authored =
    source?.body.replace(quotedBlocks, "…").replace(quotedPassages, "…") ?? "";
  if (
    !source ||
    !memoryCommand(authored) ||
    !/记住|记下|记得|\bremember\b/iu.test(authored) ||
    !/项目|工作区|目录|文件夹|\b(?:projects?|workspaces?|folders?|director(?:y|ies))\b/iu.test(
      authored,
    ) ||
    db.one(
      "SELECT 1 FROM main_project_questions WHERE message_id=? AND resolved_by IS NOT NULL",
      id,
    )
  )
    return;
  const scope = missingProject(source.body, await parse(source.body));
  if (!scope) return;
  keepProjectQuestion(db, id, scope, card.created);
  return load();
}

type MemoryProjectAnswer =
  | { kind: "select"; project: Row }
  | { kind: "cancel" | "wait" };
export async function memoryProjectAnswer(
  text: string,
  projects: Row[],
  interpret: (
    text: string,
  ) => Promise<
    | { decision: "choose" | "wait" | "cancel" | "other"; name: string }
    | undefined
  >,
): Promise<MemoryProjectAnswer | undefined> {
  const value = text.trim().replace(/[。.!！]$/u, "");
  const name = value.replace(
    /^(?:(?:项目|工作区|文件夹)(?:名(?:称)?)?(?:叫作?|是|为)|我(?:选择|选)(?:的是)?|(?:the (?:project|workspace)(?: name)? is|I (?:choose|select))\s+)\s*/iu,
    "",
  );
  const choice = projectReplyChoice(name, projects);
  if (choice)
    return choice.once
      ? { kind: "cancel" }
      : { kind: "select", project: choice.project };
  const prose = value.replace(quotedPassages, "…");
  if (
    /^(?:(?:算了|这次|暂时|先|还是|好的?)[，,\s]*)*(?:不要|不用|不必|别)(?:再)?(?:记住?|保存|记录)(?:这(?:个|项|条)(?:记忆|项目|选择)?)?[了吧]?$/u.test(
      prose,
    ) ||
    /^(?:cancel(?: this (?:memory|request))?|never mind|no thanks|(?:please )?(?:do not|don['’]t) (?:remember|save)(?: (?:it|that|this(?: preference)?))?)$/iu.test(
      prose,
    )
  )
    return { kind: "cancel" };
  const result = await interpret(text);
  if (!result || result.decision === "other") return;
  if (result.decision !== "choose") return { kind: result.decision };
  const exact = result.name.trim().toLowerCase();
  const matches = projects.filter((p) => p.name.toLowerCase() === exact);
  return matches.length === 1 &&
    matches[0].enabled &&
    mentions(text, result.name)
    ? { kind: "select", project: matches[0] }
    : { kind: "wait" };
}

export function finishMemoryProject(
  db: Store,
  q: Row,
  key: string,
  text: string,
  answer: MemoryProjectAnswer,
  reply?: Row,
) {
  const id = q.message_id;
  if (
    db.must(
      "SELECT resolved_by FROM memory_project_questions WHERE message_id=?",
      id,
    ).resolved_by
  )
    throw new Problem(
      say(
        "This memory question was already answered. Check the latest memory message.",
      ),
      409,
    );
  const scope = { subject: String(q.subject), cue: String(q.cue) };
  if (answer.kind === "wait") {
    const user = post(
      db,
      "user",
      "message",
      text,
      [],
      "in:" + key,
      reply?.id ?? null,
      key,
    );
    post(
      db,
      "assistant",
      "question",
      projectQuestionText(scope),
      [],
      "memory-project-wait:" + id + ":" + key,
      user,
    );
    return { id: user };
  }
  if (answer.kind === "select") {
    const current = projectRule(db, scope);
    if (
      q.previous_memory !== (current?.id ?? null) ||
      q.previous_version !== (current?.version ?? 0)
    )
      throw new Problem(
        say("This memory changed. Read its current version and try again."),
        409,
      );
    proposeMemory(
      db,
      key,
      text,
      { op: "save", kind: "project", ...scope, value: answer.project.name },
      reply,
      scope,
    );
  } else {
    post(db, "user", "message", text, [], "in:" + key, reply?.id ?? null, key);
    post(
      db,
      "assistant",
      "ack",
      say("Memory change cancelled."),
      [],
      "memory-project-cancel:" + key,
      key,
    );
  }
  db.run(
    "UPDATE memory_project_questions SET resolved_by=? WHERE message_id=?",
    key,
    id,
  );
  // Retire a working-project card issued for a memory request by an older release.
  const decision =
    answer.kind === "select"
      ? { kind: "select", workspaceId: answer.project.id }
      : { kind: "cancel" };
  db.run(
    "UPDATE main_project_questions SET resolved_by=?,decision=? WHERE message_id=? AND resolved_by IS NULL",
    key,
    JSON.stringify(decision),
    id,
  );
  return { id: key };
}

function projectQuestionText(scope: RememberedScope) {
  return say(
    "Which enabled project should I remember for “{0}”? Reply with its name.",
    [scope.subject, scope.cue].filter(Boolean).join(" · "),
  );
}

export function scopedProjectChange(
  db: Store,
  text: string,
): ProjectChange | undefined {
  const command = text.trim().replace(/[。.!！]$/, "");
  const parts =
    /^(?:从今以后|今后|以后)[，,]?\s*(.+?)\s*(?:改用|改到|迁到|换用|切换到)\s*(.+)$/u.exec(
      command,
    ) ??
    /^from now on[,]?\s+(?:switch|move)\s+(.+?)\s+to\s+(.+)$/i.exec(command);
  if (!parts) return;

  const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const scope = normalize(parts[1]);
  const destination = normalize(parts[2]);
  // A second sentence or clause may request work as well. Preserve its usual routing.
  if (/[，,；;。！？!?]/u.test(scope + destination)) return;
  const quoted =
    /^(?:项目\s*|project\s+)?(?:「([^」]+)」|“([^”]+)”|"([^"]+)")(?:\s*项目|\s+project)?$/iu.exec(
      destination,
    );
  const label = /^(.*?)\s*项目$|^(.+?)\s+project$|^project\s+(.+)$/iu.exec(
    destination,
  );
  const names = quoted
    ? [(quoted[1] ?? quoted[2] ?? quoted[3]).trim()]
    : [
        destination,
        ...(label ? [(label[1] ?? label[2] ?? label[3]).trim()] : []),
      ];
  const projects = db
    .projects()
    .filter((p) => names.includes(normalize(p.name)));
  // Other durable changes (for example, a reporting format) keep their usual interpretation.
  if (!label && !projects.length) return;

  const rules = db
    .all(
      "SELECT subject,cue FROM chat_memory WHERE kind='project' AND scope='subject'",
    )
    .filter((rule) => {
      const { subject, cue } = rule;
      const labels = cue
        ? [
            subject + "的" + cue,
            subject + cue,
            subject + " " + cue,
            cue + " for " + subject,
          ]
        : [subject];
      return labels.some((label) => normalize(label) === scope);
    });
  if (rules.length !== 1)
    return {
      op: "clarify",
      question: say(
        "Which saved project association should change? Specify its subject and activity.",
      ),
    };
  const enabled = projects.filter((p) => p.enabled);
  if (enabled.length !== 1)
    return {
      op: "clarify",
      question: say(
        "Which enabled project should this memory use? Give its exact name.",
      ),
    };
  return {
    op: "save",
    kind: "project",
    subject: rules[0].subject,
    cue: rules[0].cue,
    value: enabled[0].name,
  };
}

export function directMemoryChange(
  db: Store,
  text: string,
  entry: Row | undefined,
): MemoryPlan | undefined {
  if (!entry) return;
  const command = text.trim().replace(/[。.!！]$/, "");
  if (
    /^(?:忘掉|忘记|删除)(?:这条|这个)(?:记忆)?$|^forget this(?: memory)?$/i.test(
      command,
    )
  )
    return { op: "forget", kind: entry.kind, subject: "", cue: "", value: "" };
  if (entry.kind !== "project") return;
  const name =
    /^(?:(?:以后|今后)?(?:迁到|改用|改到)|(?:move to|switch to)\s+)\s*(.+)$/i
      .exec(command)?.[1]
      ?.trim();
  if (!name) return;
  const matched = db
    .projects()
    .filter((p) => p.enabled && p.name.toLowerCase() === name.toLowerCase());
  if (matched.length === 1)
    return {
      op: "save",
      kind: "project",
      subject: "",
      cue: "",
      value: matched[0].name,
    };
}
export function proposeMemory(
  db: Store,
  key: string,
  text: string,
  plan: ProjectChange,
  reply?: Row,
  confirmedScope?: RememberedScope,
  selectedProject?: Row,
) {
  const previous = reply && linkedMemoryRequest(db, reply.id);
  const user = post(
    db,
    "user",
    "message",
    text,
    [],
    "in:" + key,
    reply?.id ?? null,
    key,
  );
  const question = (
    body = say(
      "Specify the subject, activity and memory to change, or edit it in Settings.",
    ),
  ) => {
    const scope = missingProject(text, plan);
    const id = post(
      db,
      "assistant",
      "question",
      scope ? projectQuestionText(scope) : body,
      [],
      "memory-question:" + key,
      user,
    );
    if (scope) keepProjectQuestion(db, id, scope);
    return { id: user };
  };
  if (plan.op === "clarify") return question(plan.question);
  if (plan.op === "ordinary") return question();
  const linked =
    previous?.applied === 1
      ? db.one(
          "SELECT * FROM chat_memory WHERE id=? AND kind IS NOT NULL",
          previous.memory_id,
        )
      : undefined;
  if (previous && (!linked || linked.version !== previous.version + 1))
    return question();
  const kind = linked?.kind ?? plan.kind;
  const profile = linked
    ? linked.scope === "profile"
    : kind === "preference" &&
      !plan.subject.trim() &&
      !plan.cue.trim() &&
      /所有(?:的)?(?:委托|任务|报告|汇报)|每(?:项委托|份报告|次汇报)|\b(?:all|every) (?:my )?(?:assignments?|reports?)\b|^(?:以后|今后)(?:请)?先给我结论[。！!]?$/i.test(
        text,
      );
  const subject = profile ? "" : plan.subject.trim() || linked?.subject;
  const cue = profile ? "" : plan.cue.trim() || linked?.cue || "";
  if (
    (!profile &&
      (!subject ||
        (!mentions(text, subject) &&
          subject !== linked?.subject &&
          subject !== confirmedScope?.subject))) ||
    (cue &&
      !mentions(text, cue) &&
      cue !== linked?.cue &&
      cue !== confirmedScope?.cue)
  )
    return question();
  const matches = linked
    ? [linked]
    : memories(db).filter(
        (r) =>
          r.kind === kind &&
          r.scope === (profile ? "profile" : "subject") &&
          r.subject.toLowerCase() === subject.toLowerCase() &&
          (r.cue.toLowerCase() === cue.toLowerCase() ||
            (plan.op === "forget" && !cue)),
      );
  if (matches.length > 1 || (plan.op === "forget" && !matches.length))
    return question();
  const existing = matches[0];
  let value = plan.value.trim();
  let display = value;
  if (plan.op === "forget") {
    value = existing.value;
    display =
      kind === "project"
        ? (db.projects().find((w) => w.id === value)?.name ?? "")
        : value;
  } else if (kind === "project" && selectedProject) {
    if (value && value.toLowerCase() !== selectedProject.name.toLowerCase()) return question();
    if (!db.projects().some(p => p.id === selectedProject.id && p.enabled))
      throw new Problem(say("Choose an authorized project."));
    value = selectedProject.id;
    display = selectedProject.name + " · " + selectedProject.path;
  } else {
    if (!value || !text.toLowerCase().includes(value.toLowerCase()))
      return question();
    if (kind === "project") {
      const projects = db
        .projects()
        .filter(
          (w) => w.enabled && w.name.toLowerCase() === value.toLowerCase(),
        );
      if (projects.length !== 1) return question();
      value = projects[0].id;
      display = projects[0].name + " · " + projects[0].path;
    }
  }
  const edit = memoryEdit.parse({
    kind,
    subject,
    scope: profile ? "profile" : "subject",
    cue: plan.op === "forget" ? existing.cue : cue,
    value,
    version: existing?.version ?? 0,
  });
  const scope = profile
    ? say("All assignments in this profile")
    : [subject, edit.cue].filter(Boolean).join(" · ");
  const label =
    kind === "project"
      ? say("Project association")
      : kind === "fact"
        ? say("Project knowledge")
        : say("Reporting preference");
  const body =
    say(
      plan.op === "forget"
        ? "Forget the following memory?"
        : "Save the following memory?",
    ) +
    "\n\n" +
    scope +
    "\n" +
    label +
    " · " +
    display;
  postMemoryProposal(db, user, body, edit, plan.op, existing?.id);
  return { id: user };
}
export function decideMemory(
  db: Store,
  id: string,
  apply: boolean,
  mode: string,
) {
  const q = db.must(
    "SELECT * FROM chat_memory_requests WHERE message_id=?",
    id,
  );
  const pattern = db.one(
    "SELECT * FROM project_choice_patterns WHERE proposal=?",
    id,
  );
  if (q.receipt) {
    if (!pattern && !!q.applied !== apply)
      throw new Problem(
        say("This memory changed. Read its current version and try again."),
        409,
      );
    return { id: q.receipt };
  }
  const edit = memoryEdit.parse(JSON.parse(q.edit));
  let body = say("Memory change cancelled.");
  if (
    apply &&
    pattern &&
    (mode === "off" ||
      pattern.selections < 3 ||
      !db.projects().some((p) => p.id === edit.value && p.enabled) ||
      hasProjectMemory(db, edit.subject, edit.cue))
  ) {
    apply = false;
    body = say("This project suggestion no longer applies.");
  }
  if (apply) {
    if (q.operation === "forget") {
      forgetMemory(db, q.memory_id, q.version);
      body = say("Memory forgotten.");
    } else {
      saveMemory(db, q.memory_id, edit, q.source_message);
      const value =
        edit.kind === "project"
          ? db.must("SELECT name FROM workspaces WHERE id=?", edit.value).name
          : edit.value;
      body = say(
        "Saved memory for “{0}” · {1}",
        edit.scope === "profile"
          ? say("All assignments in this profile")
          : [edit.subject, edit.cue].filter(Boolean).join(" · "),
        value,
      );
    }
  }
  const receipt = post(
    db,
    "assistant",
    "memory-receipt",
    body,
    [],
    "memory-decision:" + id,
    id,
  );
  db.run(
    "UPDATE chat_memory_requests SET applied=?,receipt=?,edit='{}' WHERE message_id=?",
    Number(apply),
    receipt,
    id,
  );
  return { id: receipt };
}
