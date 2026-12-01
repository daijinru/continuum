import type { Intent } from "./main-model.ts";
import type { Row } from "./db.ts";
import { mentions } from "./chat-memory.ts";
import { matchingGoalNames } from "./routing-catalog.ts";

export const lifecycleOperations = ["pause", "stop", "resume", "continue", "rerun"] as const;
type Operation = typeof lifecycleOperations[number];
export const isLifecycleOperation = (kind: string): kind is Operation =>
  lifecycleOperations.some(operation => operation === kind);
const operations = new Map<string, Operation>([
  ["暂停", "pause"], ["pause", "pause"], ["取消", "stop"], ["撤回", "stop"], ["cancel", "stop"],
  ["withdraw", "stop"], ["恢复", "resume"], ["resume", "resume"], ["继续", "continue"],
  ["continue", "continue"], ["重跑", "rerun"], ["rerun", "rerun"], ["re-run", "rerun"],
]);

function nameIn(value: string) {
  const text = value.trim();
  const quoted = /^(?:“([^”]+)”|‘([^’]+)’|「([^」]+)」|『([^』]+)』|"([^"]+)"|'([^']+)')$/u.exec(text);
  if (quoted) return quoted.slice(1).find(Boolean)?.trim();
  if (!text || /[，,；;。!?！？：“”‘’「」『』"\n]|\s(?:and|or|then|but)\s|然后|另外|或者|并且/iu.test(text)) return;
  return text;
}

function plainAssignmentName(raw: string) {
  return nameIn(raw.replace(/(?:这[项份个](?:委托|任务)|\s+(?:assignment|task))$/iu, ""));
}

// Recognize a whole lifecycle command. The extracted name still needs to
// resolve against the database before the command can change an assignment.
export function namedLifecycleRequest(text: string) {
  const body = text.trim().replace(/[。.!！]+$/u, "").trim();
  const chinese = body.replace(/^(?:(?:请|麻烦|帮我|现在|先|暂时)\s*)+/u, "");
  const trailing = /^(?:把|将)\s*(.+?)\s*(?:先|暂时)?(暂停|撤回|取消|恢复|继续|重跑)(?:一下|吧)?$/u.exec(chinese);
  const leading = /^(暂停|撤回|取消|恢复|继续|重跑)(?:一下)?\s*(.+)$/u.exec(chinese);
  const english = /^(?:please\s+)?(pause|cancel|withdraw|resume|continue|rerun|re-run)\s+(?:(?:the|this)\s+)?(?:(?:assignment|task)\s+(?:(?:named|called)\s+)?)?(.+?)(?:,\s*please)?$/iu.exec(body);
  const verb = trailing?.[2] ?? leading?.[1] ?? english?.[1];
  const raw = trailing?.[1] ?? leading?.[2] ?? english?.[2];
  if (!verb || !raw) return;
  const name = plainAssignmentName(raw);
  if (!name || /^(?:(?:这|那|原来?的?|当前的?)(?:一?[项份个])?(?:委托|任务)?|它|委托|任务|我(?:所|正在)?(?:引用|回复|选中)的.*|(?:this|that|the selected|original|interrupted)(?: (?:one|task|assignment))?|it|them|one|task|assignment|the one I .*)$/iu.test(name)) return;
  const type = operations.get(verb.toLowerCase());
  if (type) return { type, name };
}

export function requestedControl(text: string, action: Intent, goals: Row[], bound: string[], focus: string) {
  const literal = namedLifecycleRequest(text);
  if (literal && (action.type === literal.type || action.type === "clarify")) return literal;
  const type = action.type === "clarify" ? action.pendingOperation : action.type;
  if (!type || !isLifecycleOperation(type) || bound.length) return;

  const selected = goals.find(g => g.id === action.target);
  const pointsToFocus = /刚才|刚刚|这[项份个]|那[项份个]|\b(?:it|this one|that one|the previous assignment)\b/iu;
  if (!action.targetMention && selected?.id === focus && pointsToFocus.test(text)) return;
  const supplied = action.targetMention?.trim() || selected?.title || action.target;
  const name = supplied && !matchingGoalNames(goals, supplied).length ? plainAssignmentName(supplied) ?? supplied : supplied;
  const evidence = name && mentions(text, name) ? name : "";
  // A rerun may describe only what to do differently, relying on the ordinary
  // planner's existing context. A stated name must still be checked.
  if (type === "rerun" && !action.targetMention && !evidence) return;
  return { type, name: evidence };
}

// A reply to a target question can supply a name without repeating the verb.
export function selectedAssignmentName(text: string) {
  const answer = text.trim().replace(/[。.！!]+$/u, "")
    .replace(/^(?:(?:我(?:指|说|选)的(?:是)?|我选|目标(?:是|为)|是)\s*|(?:i (?:meant|mean|choose)|the target is|use)\s+)/iu, "")
    .replace(/[那这]一?[份项个]$/u, "");
  const english = /^the (.+?) one(?:,? please)?$/iu.exec(answer);
  return nameIn(english?.[1] ?? answer);
}
