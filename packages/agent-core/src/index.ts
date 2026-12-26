export type RunStatus =
  | "queued"
  | "starting"
  | "running"
  | "waiting_approval"
  | "unknown"
  | "succeeded"
  | "failed"
  | "interrupted";
const next: Record<RunStatus, RunStatus[]> = {
  queued: ["starting", "failed", "interrupted"],
  starting: ["running", "unknown", "failed", "interrupted"],
  running: [
    "waiting_approval",
    "succeeded",
    "failed",
    "interrupted",
    "unknown",
  ],
  waiting_approval: [
    "running",
    "succeeded",
    "failed",
    "interrupted",
    "unknown",
  ],
  unknown: ["running", "succeeded", "failed", "interrupted"],
  succeeded: [],
  failed: [],
  interrupted: [],
};
export const canMove = (from: RunStatus, to: RunStatus) =>
  next[from].includes(to);
export type Observation = {
  key: string;
  type: string;
  title: string;
  method?: string;
  unit?: string;
  time?: string;
  data?: Record<string, unknown>;
  path?: string;
  approval?: {
    id: string;
    action: string;
    reason: string;
    scope: string;
    risk: string;
    kind?: "approval" | "input";
    blocking?: boolean;
    allowForRun?: boolean;
    maskedCommand?: boolean;
    singleUse?: boolean;
  };
};
export type Sink = (event: Observation) => void;
// The provider still has a live request that can be declined.
export class ApprovalScopeChanged extends Error {}
export type TokenCounts = { input: number; cachedInput?: number; output: number; total: number };
export type Workload = "light" | "standard" | "deep";
export type ModelSelection = { model?: string; effort?: string; fallback?: boolean };
export type ToolExtension = {
  name: string;
  description: string;
  kind: "read" | "check";
  spec: string[];
  authorized: () => boolean;
};
export type LiveDelivery = "queued" | "received" | "included" | "continued" | "unconfirmed" | "unlinked";
export type Context = {
  verifiedWrite?: (candidate: string) => string | undefined;
  liveDocument?: boolean;
  liveInput?: (key:string,status:LiveDelivery,reply?:string)=>void;
  extensions?: ToolExtension[];
  tools?: {batchRead:boolean;checks:boolean;claudeFiles:boolean;claudeSearch:boolean};
  runSandboxTest?: (phase: "baseline" | "final", signal: AbortSignal) => Promise<void>;
  requiredTest?: {
    id: string;
    command?: string;
    desktop?: boolean;
    captureBaseline?: boolean;
    authorize: (path: string, launch?: boolean) => {argv:string[]; desktop:boolean} | undefined;
  };
  imageUrls?: string[];
  workload?: Workload;
  selection?: (choice: ModelSelection) => void;
  withdrawalRequested?: () => boolean;
  beforeTurnStart?: () => boolean;
  id: string;
  workspace: string;
  model?: string;
  folders?: {path:string; writable:boolean}[];
  managedCommission?: boolean;
  runBudget?: number;
  teamBudget?: number;
  inspection?: "local" | "broad" | "gap";
  teamRecovery?: boolean;
  checkProgress?: () => "current" | "stale" | "failed" | "blocked" | undefined;
  checkComparison?: (checkId: string) => string | undefined;
  threadBaseline?: number;
  validationBudget?: number;
  projectDevelopment?: boolean;
  teamStep?: "work" | "report";
  instruction: string;
  thread?: string;
  turn?: string;
  reference: (thread: string, turn?: string) => void;
  threadUsage?: (thread: string, counts: TokenCounts) => void;
  emit: Sink;
};
export interface AgentAdapter {
  processRoots?(): Map<number, string>;
  start(context: Context): Promise<void>;
  canApproveForSession?(run: string, request: string): boolean;
  reviewCommand?(run: string, request: string, version: number): { command: string; cwd: string; reviewKey: string } | undefined;
  respond(
    id: string,
    request: string,
    decision: "approve" | "approve_session" | "deny",
    allowMaskedCommand?: boolean,
  ): Promise<void>;
  answer?(
    id: string,
    request: string,
    answers: Record<string, string>,
  ): Promise<void>;
  // A transport error is ambiguous. Only a definite refusal permits a queued retry.
  steer?(id:string,thread:string,turn:string,key:string,text:string):Promise<"accepted"|"rejected"|"pending">;
  interrupt(id: string): Promise<void>;
  reconcile(context: Context): Promise<RunStatus>;
  close(): void;
}
export function maskSecrets(value: string) {
  return value
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
      "[已隐藏]",
    )
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;"']+/gi, "[已隐藏]")
    .replace(
      /\b(?:sk-[\w-]{8,}|gh[pousr]_[\w-]{8,}|github_pat_[\w-]+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g,
      "[已隐藏]",
    )
    .replace(
      // A quoted rg presence check ends at the equals sign. Consume only
      // that operand so a later assignment in the same command is still masked.
      /\brg[ \t]+-q[ \t]+(['"\\]{1,12})\^[a-z_]\w*=\1(?=\s)|(["']?[\w.-]*(?:token|secret|password|api[_-]?key|authorization|cookie|credential)[\w.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      (match, quote, assignment) => quote ? match : assignment + "[已隐藏]",
    )
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[已隐藏]@");
}
// Mask before clipping so a split cannot leak a partial credential. Keep
// trailing qualifications and verdicts even for oversized team reports.
export function teamReport(value: string) {
  const text = maskSecrets(value);
  return text.length <= 32000 ? text : text.slice(0,24000) + "\n…[节选]…\n" + text.slice(-7900);
}
export function redact(value: string) {
  return maskSecrets(value).slice(0, 4000);
}
