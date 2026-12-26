import { locale, msg, useLanguage, type Message } from "./i18n.ts";
import { CircleAlert, X } from "lucide-react";
import React, {
  useEffect,
  useState,
  createContext,
  useContext,
  useRef,
} from "react";
export type Data = Record<string, any>;
let token = "";
export async function api(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  readHeaders?: (headers: Headers) => void,
) {
  if (method !== "GET" && !token) token = (await api("/session")).token;
  const res = await fetch("/api/v1" + path, {
    method,
    headers: {
      "Accept-Language": locale(),
      ...(body === undefined ? {} : {
        "Content-Type": body instanceof Blob ? body.type : "application/json",
        "X-Continuum-Token": token,
      }),
    },
    body: body instanceof Blob ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok && res.headers.get("content-type") === "application/octet-stream") return res.blob();
  const value = await res.json();
  if (res.status === 403 && method !== "GET") token = "";
  if (!res.ok) throw Object.assign(Error(value.error || msg("Request failed")), { status: res.status });
  readHeaders?.(res.headers);
  return value.data;
}
export type Scope = {
  kind: "all" | "goal" | "story" | "approval";
  ref: string;
  goalId?: string;
  title: string;
};
export const globalScope: Scope = {
  kind: "all",
  ref: "all",
  get title() { return msg("All work"); },
};
export const AppCtx = createContext({
  revision: 0,
  update: () => {},
  notice: (_s: string) => {},
  chat: (_s: Scope) => {},
});
export const useApp = () => useContext(AppCtx);
export function useLoad<T>(key: string, load: () => Promise<T>, refresh = 0) {
  const language = useLanguage();
  const { revision } = useApp(),
    [state, set] = useState<{ key: string; data?: T; error?: string }>({ key });
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    let active = true;
    ref
      .current()
      .then((data) => {
        if (active) set({ key, data });
      })
      .catch((e) => {
        if (active) set({ key, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [key, revision, language, refresh]);
  return state.key === key ? state : { key };
}
export function useData<T = Data[]>(path: string) {
  return useLoad<T>(path, () => api(path));
}
export function Status({ error }: { error?: string }) {
  return (
    <div className="empty" role="status" data-error={error ? true : undefined}>
      {error || msg("Loading local records…")}
    </div>
  );
}
export const dt = (s: string) =>
  new Date(s).toLocaleString(locale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
export const clock = (s: string) =>
  new Date(s).toLocaleTimeString(locale(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
export const names: Record<string, Message> = {
  active: "Active",
  draft: "Draft",
  paused: "Paused",
  blocked: "Blocked",
  completed: "Completed",
  archived: "Archived",
  running: "Running",
  starting: "Starting",
  queued: "Queued",
  waiting_approval: "Awaiting approval",
  succeeded: "Succeeded",
  interrupted: "Interrupted",
  unknown: "Needs verification",
  failed: "Failed",
  pending: "Pending",
  deferred: "Defer",
  approved: "Approved",
  denied: "Denied",
  expired: "Expired",
  cancelled: "Cancelled",
  resolved: "Resolved",
  verified: "Verified",
  disputed: "Verification failed",
  reported: "Agent-reported",
  unverified: "Unverified",
  outcome: "Outcome",
  risk: "Risk",
  change: "Change",
  insight: "Finding",
  decision: "Decision",
  enabled: "Enabled",
  disabled: "Stopped",
  sent: "Sent",
  dispatching: "Dispatching",
  ready: "Ready",
  unchecked: "Unchecked",
  unavailable: "Unavailable",
  info: "Info",
  warning: "Warning",
  error: "Error",
};
export const statusLabel = (value: string) => names[value] ? msg(names[value]) : value;
export function Badge({ value }: { value: string }) {
  return <span className={"badge b-" + value}>{statusLabel(value)}</span>;
}
export function PendingDecision({ children }: { children: React.ReactNode }) {
  return <span className="pending-decision"><CircleAlert size={15} aria-hidden="true" />{children}</span>;
}
export function DecisionBadge({ value }: { value: string }) {
  return value === "pending" || value === "deferred"
    ? <PendingDecision>{msg(names[value])}</PendingDecision>
    : <Badge value={value} />;
}
export function Provider({ value }: { value: string }) {
  return (
    <span className="provider">{value.toUpperCase()}</span>
  );
}
export function Action({
  children,
  label,
  run,
  className = "",
  disabled = false,
}: {
  children: React.ReactNode;
  label?: string;
  run: () => Promise<unknown>;
  className?: string;
  disabled?: boolean;
}) {
  const [busy, set] = useState(false),
    { update, notice } = useApp();
  return (
    <button
      className={className}
      aria-label={label}
      disabled={disabled || busy}
      onClick={async () => {
        set(true);
        try {
          await run();
          update();
        } catch (e) {
          notice((e as Error).message);
        } finally {
          set(false);
        }
      }}
    >
      {children}
    </button>
  );
}
export function Head({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}
export function Form({
  onSubmit,
  children,
}: {
  onSubmit: (f: FormData) => Promise<void>;
  children: React.ReactNode;
}) {
  const [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    { update } = useApp();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        setBusy(true);
        setErr("");
        try {
          await onSubmit(f);
          update();
        } catch (e) {
          setErr((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>{children}</fieldset>
      {err && (
        <p role="alert" className="error">
          {err}
        </p>
      )}
    </form>
  );
}
export const field = (f: FormData, key: string) =>
  String(f.get(key) || "").trim();
export function Modal({
  className,
  title,
  headerAction,
  close,
  children,
}: {
  className?: string;
  title: string;
  headerAction?: React.ReactNode;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      className={className}
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="dialog">
        <div className="section-head">
          <h2>{title}</h2>
          {headerAction}
          <button type="button" aria-label={msg("Close")} title={msg("Close")} onClick={close}><X size={17} /></button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
