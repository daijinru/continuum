import { memoryEdit } from "../../../packages/contracts/src/chat-memory.ts";
import {
  forgetMemory,
  memories,
  mentions,
  postMemoryProposal,
  saveMemory,
} from "./chat-memory.ts";
import { hasProjectMemory } from "./project-choices.ts";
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
  return (
    /^(?:请(?:帮我)?)?(?:记住|记下|忘掉|忘记)|^(?:please\s+)?(?:remember|forget)\b/i.test(
      text,
    ) ||
    /^(?:今后|以后|从今以后).*(?:都用|改用|迁到|一律|优先|先给我结论)/.test(
      text,
    )
  );
}
type ProjectChange = MemoryPlan | { op: "clarify"; question: string };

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
    post(db, "assistant", "question", body, [], "memory-question:" + key, user);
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
        (!mentions(text, subject) && subject !== linked?.subject))) ||
    (cue && !mentions(text, cue) && cue !== linked?.cue)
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
