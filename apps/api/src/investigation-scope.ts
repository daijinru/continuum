import { z } from "zod";
import { memoryEvidence, quotedPassages } from "./assignment-text.ts";
import { labelPattern, memorySubject, mentions } from "./chat-memory.ts";
import type { Store } from "./db.ts";

// The interpreter describes the investigation, never its destination. Evidence
// is verbatim. The two labels describe the same concepts across paraphrases.
export const investigationReading = z.object({
  product: z.string(),
  material: z.string(),
  materialEvidence: z.string(),
  component: z.string(),
  componentEvidence: z.string(),
  symptom: z.string(),
  symptomEvidence: z.string(),
}).strict();

type Reading = z.infer<typeof investigationReading>;
const label = /^[\p{L}][\p{L}\p{M}\p{N} _-]{0,79}$/u;
const generic = /^(?:用户|账号|账户|客户|昨天|今天|问题|故障|异常|项目|文件|目录|user|account|customer|problem|issue|project|files?)$/iu;
const identifiers = /[\w.+-]+@[\w.-]+\.[\w-]+|(?:^|\s)(?:~?\/|[A-Za-z]:\\)[^\s，。；;]+/gu;

export function investigationScope(reading: Reading | null | undefined, source: string) {
  if (!reading) return;
  const incident = !reading.product;
  const subject = reading.product || reading.component;
  const subjectEvidence = reading.product || reading.componentEvidence;
  const cue = incident ? reading.symptom : reading.material;
  const activityEvidence = incident ? reading.symptomEvidence : reading.materialEvidence;
  if (![subject, cue, subjectEvidence, activityEvidence].every(v => label.test(v) && !generic.test(v))) return;
  const prose = memoryEvidence(source).replace(quotedPassages, quote =>
    quote.slice(1, -1) === subjectEvidence ? subjectEvidence : "…")
    .replace(identifiers, "…");
  if (!mentions(prose, subjectEvidence) || !mentions(prose, activityEvidence)) return;
  const marked = prose.replace(labelPattern(subjectEvidence, true), "\u0000");
  if (/(?:账号|用户|员工|客户|联系人|\b(?:user|account|employee|customer))\s*\u0000/iu.test(marked)) return;
  if (incident && (subject === cue || subjectEvidence === activityEvidence)) return;
  // Independent labels keep old literal entries usable when the current
  // spelling differs from the normalized spelling.
  return {incident, subject, cue, subjectEvidence, activityEvidence};
}

export type InvestigationScope = NonNullable<ReturnType<typeof investigationScope>>;

// Compare only labels for the same subject. Do not send project names, paths,
// account details, preferences or facts to the comparison model.
export function investigationCues(db: Store, scope: InvestigationScope) {
  const subjects = [scope.subject, scope.subjectEvidence];
  const rows = db.all(`SELECT cue FROM project_choice_patterns
    WHERE subject COLLATE NOCASE IN (?,?) AND selections>0 AND last_choice>=? AND cue<>''
    UNION SELECT cue FROM chat_memory WHERE subject COLLATE NOCASE IN (?,?) AND kind='project' AND cue<>''
    LIMIT 17`, ...subjects, new Date(Date.now() - 30 * 86400000).toISOString(), ...subjects);
  return rows.length <= 16 ? rows.map(r => String(r.cue)) : [];
}

export function investigationProjects(db: Store, scope: ReturnType<typeof investigationScope>, source: string) {
  if (!scope) return [];
  // Respect the literal lookup's multiple-product and comparison checks.
  const literal = memorySubject(db, source, "automatic");
  if ((!scope.incident || literal) && literal?.toLowerCase() !== scope.subject.toLowerCase()) return [];
  return db.all(
    `SELECT * FROM chat_memory WHERE kind='project' AND subject COLLATE NOCASE IN (?,?) AND cue COLLATE NOCASE IN (?,?)
     AND (? OR id NOT IN (SELECT memory_id FROM incident_project_memories))`,
    scope.subject, scope.subjectEvidence, scope.cue, scope.activityEvidence, Number(scope.incident),
  );
}
