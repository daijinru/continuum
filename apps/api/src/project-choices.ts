import { quotedPassages } from "./assignment-source.ts";
import { investigationScope } from "./investigation-scope.ts";
import { labelPattern, mentions, postMemoryProposal } from "./chat-memory.ts";
import type { Row, Store } from "./db.ts";
import { say } from "./language.ts";
import type { Intent } from "./main-model.ts";

// Quoted examples may themselves contain an instruction about memory.
const outsideQuotes = (text: string) => text.replace(quotedPassages, "…");
const clauses = (text: string) => text.split(/[。，,；;！？!?\n]+|\.(?=\s|$|(?:do not|don['’]t|please|never|just|only|use|choose|select)\b)/iu)
  .map(s => s.trim()).filter(Boolean);

function oneTimeClause(text: string) {
  const value = text.trim().replace(/^(?:但是?|不过|but\s+)\s*/iu, "");
  if (/^(?:(?:这个|该)?(?:选择|目录|项目|文件夹))?(?:就|只|仅|只限|仅限|仅用于|只用于)?(?:这(?:一?次|回)|本次|本轮)(?:就好|即可|而已)?$/u.test(value) ||
      /^(?:just this (?:once|time)|(?:for )?this (?:time|run|assignment|task) only|only (?:for )?this (?:time|run|assignment|task)|one[- ]off)$/iu.test(value))
    return true;
  // Strip only the addressee and the subject of the user's selection.
  const instruction = value.replace(/^(?:(?:请|也|就|这一次|这次|这回|本次|我的|(?:我|所)?(?:选|选择|指定|用)的|所选|这个|该|的|项目|目录|文件夹|选择)\s*)+/u, "");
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

// A folder choice supplies a location. Some users explicitly reserve a
// separate decision about starting all work, even after naming the folder.
export function requiresApprovalToStart(source: string) {
  return clauses(outsideQuotes(source)).some(clause =>
    /^(?:(?:这项|整个)(?:委托|任务))?(?:正式)?(?:开工|开始(?:工作|执行)?|动手|执行)(?:前|之前).{0,15}我.{0,5}(?:同意|批准|授权|点头)|(?:要|须|请)?(?:等|待)我.{0,5}(?:同意|批准|授权|点头)(?:之后|后)?再(?:正式)?(?:开工|开始|动手|执行)(?:这项委托|这项任务)?$|选(?:好|完)项目后.{0,10}我(?:再|另行|单独)(?:同意|批准|授权)/u.test(clause) ||
    /\b(?:wait for|require|need) (?:my|our) (?:separate |explicit |fresh )?(?:approval|authorization|permission|go-ahead) (?:to (?:start|begin|proceed)|before (?:starting|beginning|doing|(?:you|we) (?:start|begin)))(?: any work| work| the (?:task|assignment))?$|\b(?:do not|don['’]t) (?:start|begin|proceed) (?:until|without) (?:I|we|my|our)\b/iu.test(clause));
}

export function couldAskForWorkingProject(source: string, question: string) {
  const ask = outsideQuotes(question).split(/(?<=[.!?。！？；;\n])/u)
    .filter(s => !/(?:记住|记下|保存为默认|设为默认)|\b(?:remember|memorize|save as (?:a |the )?default)\b/iu.test(s)).join(" ");
  if (!/项目|目录|工作区|文件夹|\b(?:projects?|workspaces?|folders?|director(?:y|ies)|repositor(?:y|ies))\b/iu.test(ask) ||
    !/哪|选|指定|确认|[?？]|\b(?:which|choose|select|specify|confirm)\b/iu.test(ask)) return false;
  const authored = outsideQuotes(source);
  return !requiresApprovalToStart(source) && !/(?:先|暂时)?(?:别|不要|不用|不必)(?:实际)?(?:开工|执行|动手|行动|开始)|(?:先|只)(?:讨论|聊聊|谈谈)|先问我.{0,12}(?:同意|批准)|\b(?:do not|don['’]t) (?:start|execute|proceed|take action)|\b(?:only|just) (?:discuss|explain)\b/iu.test(authored);
}

export function startsSeparateAssignment(text: string) {
  return /^(?:请)?(?:另[开起建]|新建|创建)(?:另)?(?:一[份个项]?)?(?:新的?)?(?:独立|单独|另外)?(?:委托|任务)|^(?:please\s+)?(?:start|create|open)\s+(?:a|one|another)\s+(?:new\s+|independent\s+|separate\s+)+(?:assignment|task)\b/iu.test(text.trim());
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
    const [prefix, afterName] = selection.split("\u0000").map(s => s.trim());
    const suffix = afterName.replace(/^(?:这个)?(?:项目|工作区|文件夹|目录)|^(?:project|workspace|folder|directory)\b/iu, "").trim();
    if (!/^(?:(?:请|只|就|这次|本次|这回|这一次)*(?:使用|选择|选|用)(?:项目|目录|工作区)?|(?:please\s+)?(?:use|choose|select)(?: the)?(?: (?:project|folder|workspace))?)?$/iu.test(prefix) ||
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

// General storage words describe where the work happens. They do not
// distinguish two kinds of work on the same product.
const storageLabel = /^(?:(?:(?:本地|项目|工作区|原始|现有)的?)?(?:文件|资料|材料|数据|目录|项目|工作区|文件夹)|(?:(?:local|project|workspace|existing|source|input|original) )*(?:files?|data|materials?|folders?|projects?|workspaces?|director(?:y|ies)))$/iu;
const plainLabel = (value: string) =>
  value.length <= 80 && /^[\p{L}][\p{L}\p{M}\p{N} _-]*$/u.test(value);

function observedScope(intent: Intent, source: string) {
  if (source.includes("\u0000")) return;
  const supplied = intent.subject?.trim();
  const normalized = (s: string) => s.normalize("NFKC").toLowerCase();
  const names = new Map<string, string>();
  // A quoted product label can be the target. A whole quoted sentence and a
  // fenced sample are evidence only, even if they contain the same labels.
  const unfenced = source.replace(/```[\s\S]*?(?:```|$)/gu, "…");
  const prose = unfenced.replace(quotedPassages, (q, offset: number) => {
    const name = q.slice(1,-1).trim();
    if (plainLabel(name) && /(?:产品|应用|服务|\b(?:product|application|service))\s*$/iu.test(unfenced.slice(0,offset))) {
      names.set(normalized(name), name);
      return name;
    }
    return supplied && normalized(name) === normalized(supplied) ? name : "…";
  })
    .replace(/[\w.+-]+@[\w.-]+\.[\w-]+|(?:^|\s)(?:~?\/|[A-Za-z]:\\)[^\s，。；;]+/gu, "…")
    .normalize("NFKC");
  for (const [,name] of prose.matchAll(/\b(?:[Pp]roduct|[Aa]pplication|[Ss]ervice) (\p{Lu}[\p{L}\p{N}_-]*(?: \p{Lu}[\p{L}\p{N}_-]*){0,3})/gu))
    names.set(normalized(name), name);
  const subject = supplied || names.values().next().value;
  if (!subject || names.size > 1 || (names.size && !names.has(normalized(subject))) ||
    !plainLabel(subject) || storageLabel.test(subject) || !mentions(intent.text,subject)) return;
  if (!mentions(prose, subject)) return;
  const activity = intent.activity?.trim() ?? "";
  if (activity && (!plainLabel(activity) || !mentions(prose, activity))) return;

  const marked = prose.replace(labelPattern(subject, true), "\u0000");
  if (/对照|对比|比较|分别|\b(?:compare|comparison|both|versus)\b/iu.test(marked) &&
    /\u0000\s*(?:和|与|及|、|and\b|or\b|vs\b)|(?:和|与|及|、|and\b|or\b|vs\b)\s*\u0000/iu.test(marked)) return;
  const person = /(?:账号|用户|员工|客户|患者|联系人|\b(?:user|account|patient|employee|customer))\s*\u0000/iu;
  const joinedNames = /\u0000\s*(?:和|与|及|以及|跟|、)\s*(?:…|产品|项目|[\p{Script=Han}]{1,12}的)|\u0000\s+(?:and|or|versus|vs\.?)\s+(?:product|project|service|…)|(?:…|\b(?:product|project|service) [\w-]+)\s*(?:和|与|及|、|and|versus|vs\.?)\s*(?:产品|项目|product |project )?\u0000/iu;
  if (person.test(marked) || joinedNames.test(marked)) return;

  // Use an object explicitly tied to this subject, such as a possessive or
  // “the <object> for product <name>”. Never invent a synonym for the label.
  const instructions = clauses(marked);
  const objects = new Map<string, string>();
  for (const clause of instructions) {
    const chinese = /\u0000\s*的\s*([\p{Script=Han}]{2,16})$/u.exec(clause)?.[1];
    const english = /\b(?:the|an?) ([a-z][a-z-]*(?: [a-z][a-z-]*){0,3}) (?:for|of) (?:(?:the )?(?:product|project|service|package|application) )?\u0000/iu.exec(clause)?.[1];
    const possessive = /\u0000['’]s\s+(.+)$/iu.exec(clause)?.[1]?.split(/\s+(?:in|within|from|for|with|using|against|via|before|after|and)\b/iu)[0];
    const object = chinese ?? english ?? possessive;
    if (object && plainLabel(object) && !storageLabel.test(object) && object.split(/\s+/u).length <= 4 &&
      !/(?:今天|昨天|本次|这次|编号|密码|令牌|账号|是否|怎么|需要|必须|来自|存放在|里面的|作为|\b(?:today|yesterday|password|token|identifier)\b)/iu.test(object))
      objects.set(normalized(object), object);
  }
  if (objects.size > 1) return;
  const [object] = objects.values();
  if (object) {
    if (!activity || storageLabel.test(activity) || mentions(object, activity)) return {subject, cue: object};
    // A separately stated source used to verify this object is not another
    // name for the work. A second independent object leaves the scope unclear.
    const references = instructions.filter(clause => mentions(clause, activity));
    if (references.length && references.every(clause => /^(?:拿|依据|根据|通过|以.+为依据|(?:从|在)(?:本地|项目|工作区)|using\b|from\b|against\b)/iu.test(clause))) return {subject, cue: object};
    return;
  }
  if (!activity || storageLabel.test(activity) || !mentions(intent.text, activity)) return;
  return {subject, cue: normalized(activity) === normalized(subject) ? "" : activity};
}

export function observeProjectChoice(
  db: Store,
  intent: Intent,
  source: string,
  answer: string,
  project?: Row,
) {
  if (skipProjectObservation(source)) return;
  const investigation = investigationScope(intent.investigation, source);
  const scope = intent.investigation ? investigation : observedScope(intent, source);
  if (!scope) return;
  const {subject, cue} = scope;
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  db.run(
    "DELETE FROM project_choice_patterns WHERE proposal IS NULL AND last_choice < ?",
    cutoff,
  );
  db.run(
    `UPDATE project_choice_patterns SET selections=0,choices=CASE WHEN proposal IS NULL THEN '[]' ELSE choices END
     WHERE subject=? AND cue=? AND workspace_id IS NOT ? AND selections>0`,
    subject,
    cue,
    project?.id ?? null,
  );
  if (!project || hasProjectMemory(db, subject, cue)) return;
  const pattern = db.one(
    `INSERT INTO project_choice_patterns(subject,cue,workspace_id,selections,last_choice,incident,choices) VALUES(?,?,?,1,?,?,json_array(?))
     ON CONFLICT(subject,cue,workspace_id) DO UPDATE SET
       choices=CASE WHEN proposal IS NOT NULL THEN choices
                    WHEN selections=0 OR incident<>excluded.incident THEN excluded.choices
                    ELSE json_insert(choices,'$[#]',json_extract(excluded.choices,'$[0]')) END,
       selections=CASE WHEN incident=excluded.incident THEN min(3,selections+1) ELSE 1 END,
       last_choice=excluded.last_choice,incident=excluded.incident
     WHERE incident=excluded.incident OR proposal IS NULL
     RETURNING selections, proposal`,
    subject,
    cue,
    project.id,
    new Date().toISOString(),
    Number(investigation?.incident === true),
    answer,
  );
  if (!pattern || pattern.proposal || pattern.selections < 3) return;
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

// Resolve an instruction about the current investigation. Only the registered
// name may vary in spacing or punctuation, never the surrounding instruction.
export function correctionProjectName(text: string) {
  const source = text.trim().replace(/[。.!！]$/u, "").trim();
  const directive = source.replace(/^(?:(?:提到|关于)[^，,。！？\n]{1,60}(?:这[一块部分]+)?[，,]\s*)/u, "");
  const match = /^(?:(?:你|这次|本次|现在|请|应该|应当|需要)\s*)*(?:改用|换用|切换到|使用|用|去|到|在)\s*(.+?)\s*(?:这个)?(?:项目|工作区|目录|文件夹)(?:[里中下内])?(?:[，,]?\s*(?:再|继续|重新|接着)?(?:调查|排查|查找|查|找|查看|核对)(?:一下|日志|记录|原问题)?)?$/u.exec(directive)
    ?? /^(?:please\s+)?(?:use|switch to|continue in|look in|check in)\s+(?:the\s+)?(.+?)\s+(?:folder|project|workspace|directory)(?:\s+(?:to|and)\s+(?:continue|investigate|check again))?$/iu.exec(directive);
  if (!match || /[，,。；;！？?!\n]/u.test(match[1])) return;
  return match[1].trim().replace(/^[“「『"](.+)[”」』"]$/u, "$1");
}

export function correctedProject(projects: Row[], name: string) {
  const normalized = (value: string) => value.normalize("NFKC").trim().toLowerCase();
  const exact = projects.filter(p => normalized(p.name) === normalized(name));
  const compact = (value: string) => normalized(value).replace(/[\s_-]+/gu, "");
  const matches = exact.length ? exact : projects.filter(p => compact(p.name) === compact(name));
  return matches.length === 1 && matches[0].enabled ? matches[0] : undefined;
}
