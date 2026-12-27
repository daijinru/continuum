import { TeamCorrection } from "./TeamCorrection.tsx";
import type { TeamSupplements } from "../../../packages/contracts/src/outputs.ts";
import React from "react";
import { ArrowUpRight, Check, ChevronDown, CircleAlert, CircleDot, Clock3, Users } from "lucide-react";
import { useRowState } from "./chat-row-state.ts";
import { locale, msg } from "./i18n.ts";
import { Action, api, statusLabel } from "./lib.tsx";
import "./team-activity.css";

type Usage = { provisional?: boolean; total: number; input: number | null; output: number | null; cachedInput: number | null };
const format = (n: number | null) => n == null ? msg("Not reported") : n.toLocaleString(locale());
type LiveCheck = { environment:string; checkStarted:string };
type Step = { editedFiles?:number; recovered?:boolean; evidence?:"supply"|"verify"; followupTokens?:number; reserve?:number; validation?:number; liveCheck?:LiveCheck; retryReview?:boolean; acceptance?:string; correction?:boolean; budget?: number; progress?: string; compactions?: number; usage?: Usage | null; name: string; stage: number; description: string; status: string; run: string | null };
const active = (s: Step) => s.status === "running" || s.status === "starting";
const pending = (s: Step) => ["waiting", "queued", "dispatching"].includes(s.status);

function EditProgress({ step }: { step: Step }) {
  const count = step.editedFiles;
  const stopped = step.status === "failed" || step.status === "interrupted";
  if (!stopped && step.status !== "running") return null;
  if (count == null || !Number.isInteger(count) || count < 1 || count > 32)
    return null;
  const summary = msg(
    count === 32
      ? "Changes recorded in at least {0} files. Verification pending."
      : count === 1
        ? "Changes recorded in 1 file. Verification pending."
        : "Changes recorded in {0} files. Verification pending.",
    count,
  );
  return (
    <div className="team-note">
      {stopped ? msg("{0} Check the project files before retrying.", summary) : summary}
    </div>
  );
}

function CheckProgress({check}:{check:LiveCheck}) {
  const [time,setTime] = React.useState(Date.now);
  React.useEffect(()=>{
    const timer = window.setInterval(()=>setTime(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  const seconds = Math.max(0,Math.floor((time-Date.parse(check.checkStarted))/1000));
  return <div className="team-note" role="timer">
    {msg(check.environment==="desktop" ? "Desktop verification" : "Sandbox check")}
    {" · "}{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}
  </div>;
}

type Recovery = {
  originalSandboxOnly?: boolean;
  project:string;
  last?: {id:string;state:string;title:string;review?:string};
  checks: {source:number;run:string;test:boolean;validation?:boolean;command?:string;grant?:string;desktop?:boolean}[];
};

export function RecoveryActions({root,recovery,configure}:{root:string;recovery:Recovery;configure?:()=>void}) {
  const {checks,last,project}=recovery;
  if(!checks.length || last?.review)return null;
  return <div className="team-retry">
    {last && <small role="status">{last.title}</small>}
    {last?.state==="running"
      ? <Action run={()=>api("/check-retries/"+last.id+"/cancel",{})}>{msg("Cancel check")}</Action>
      : <details>
          <summary>{msg("Resume checks in {0} ({1})",project,checks.length)}</summary>
          <p>{msg(recovery.originalSandboxOnly
            ? "Claude Code retries need the original reusable sandbox test grant. Passing the test resumes independent review."
            : "Only the saved check can run. After all checks pass, the reviewer uses its remaining budget.")}</p>
          {checks.map(item=><div key={item.source}>
            {item.command && <code>{item.command}</code>}
            {item.grant ? <Action run={()=>api("/goals/"+root+"/retry-check",
              {source:item.source,grant:item.grant,last:last?.id??null})}>
              {msg(item.desktop?"Retry authorized desktop test":"Retry in sandbox")}
            </Action> : (item.test || item.validation) && item.command ? configure ? <button type="button" onClick={configure}>{msg("Check project permissions")}</button> : <a href="#permissions">{msg("Check project permissions")}</a>
              : <a href={"#run/"+item.run}>{msg("Run details")}</a>}
          </div>)}
        </details>}
  </div>;
}

export function TeamActivity({ steps, root, verification, supplements }: { supplements?:TeamSupplements; steps: Step[]; root: string; verification?: {state:string;reason:string;retried?:string;recovery?:Recovery} }) {
  const [open, setOpen] = useRowState("team-activity", true);
  const [expanded, expand] = useRowState("team-step", -1);
  const [details, showDetails] = useRowState("team-usage", false);
  const measured = steps.filter(s => s.usage != null);
  const total = measured.reduce((sum, s) => sum + s.usage!.total + (s.followupTokens ?? 0), 0);
  const budget = steps.reduce((sum, s) => sum + (s.evidence || s.correction || s.retryReview ? 0 : s.budget ?? 0), 0);
  const done = steps.filter(s => s.status === "succeeded").length;
  const trouble = steps.some(s => !pending(s) && !active(s) && s.status !== "succeeded");
  return <section className="team-activity" aria-label={msg("Team progress")}>
    <header>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Users size={16} aria-hidden="true" /> {msg("Team progress")}
        <span aria-live="polite">{msg("{0} of {1} complete", done, steps.length)}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <a href={"#goal/" + root}>{msg("Team details")} <ArrowUpRight size={14}/></a>
    </header>
    <TeamCorrection root={root} writer={steps[0]?.name} reviewer={steps[1]?.name} data={supplements} />
    {steps.map((step,i)=>active(step) && step.liveCheck && <CheckProgress key={i} check={step.liveCheck}/>)}
    {verification && <div role="status" className="team-verification" data-state={verification.state}>
      {verification.state === "passed" ? <Check size={15} aria-hidden="true"/> : <CircleAlert size={15} aria-hidden="true"/>}
      <span>{verification.reason}{verification.retried && <small className="retry-note">{msg("Latest retry · {0}",verification.retried)}</small>}</span>
    </div>}
    {verification?.recovery && <RecoveryActions root={root} recovery={verification.recovery} />}
    {open && <ol>{steps.map((step, i) => {
      const finished = step.status === "succeeded";
      const parallel = steps.some(other => other !== step && other.stage === step.stage);
      const Icon = finished ? Check : active(step) ? CircleDot : pending(step) ? Clock3 : CircleAlert;
      const label = step.status === "question" ? msg("Awaiting reply")
        : step.status === "waiting" ? msg(trouble ? "Not started" : "Waiting for earlier steps")
        : step.status === "dispatching" ? msg("Starting") : statusLabel(step.status);
      return <li key={i} data-state={finished ? "done" : active(step) ? "live" : pending(step) ? "pending" : "attention"}>
        <i><Icon size={14} aria-hidden="true" /></i>
        <div>
          <div className="team-member">
            <b>{step.name}</b>
            {step.evidence && <small>{msg(step.evidence==="supply" ? "Additional evidence" : "Independent recheck")}</small>}
            {step.recovered && <small>{msg("Automatic hand-in")}</small>}
            {step.retryReview && <small>{msg("Independent recheck")}</small>}
            {step.correction && <small>{msg(steps[i-1]?.correction ? "Independent recheck" : "Automatic repair")}</small>}
            <small>{msg("Stage {0}", step.stage + 1)}{parallel && " · " + msg("Parallel task")}</small>
            {step.usage && <small>{msg(step.usage.provisional ? "Interim {0} tokens" : "{0} tokens", format(step.usage.total + (step.followupTokens ?? 0)))}</small>}
            {!!step.compactions && <small>{msg("Context compacted ×{0}", step.compactions)}</small>}
          </div>
          <button type="button" className="team-task" aria-expanded={expanded === i}
            onClick={() => expand(expanded === i ? -1 : i)}>{step.description}</button>
          {step.acceptance && <div className="team-note">{step.acceptance}</div>}
          {!step.acceptance && !step.liveCheck && active(step) && step.progress && <div className="team-note">
            {step.progress}
          </div>}
          <EditProgress step={step} />
          {details && <div className="team-usage">
            {step.budget && <span>{msg(step.evidence || step.correction || step.retryReview ? "Remaining allocation {0}" : "Step budget {0}", format(step.budget))}</span>}
            {!!step.followupTokens && <span>{msg("Including follow-ups {0}",format(step.followupTokens))}</span>}
            {!!step.reserve && <span>{msg("First run {0}",format(step.budget!-step.reserve))}</span>}
            {!!step.reserve && <span>{msg(step.validation ? "Repair reserve {0}" : "Recheck reserve {0}",format(step.reserve))}</span>}
            {!!step.validation && <span>{msg("Of this run, {0} for checks",format(step.validation))}</span>}
            {step.usage ? <>
              {!!step.followupTokens && <span>{msg("Original run {0}",format(step.usage.total))}</span>}
              <span>{msg("Input {0}", format(step.usage.input))}</span>
              <span>{msg("Of which cached {0}", format(step.usage.cachedInput))}</span>
              <span>{msg("Output {0}", format(step.usage.output))}</span>
            </> : pending(step) || active(step) ? msg("Pending usage") : msg("Not reported")}
          </div>}
        </div>
        {step.run
          ? <a href={"#run/" + step.run} aria-label={step.name + " · " + label + " · " + msg("Run details")}>
            {label} <ArrowUpRight size={13}/></a>
          : <span>{label}</span>}
      </li>;
    })}</ol>}
    {open && (budget > 0 || measured.length > 0 || steps.some(s => !pending(s) && !active(s))) &&
      <button className="team-meter" type="button" aria-expanded={details} onClick={() => showDetails(!details)}>
        {msg("Token breakdown")} <ChevronDown size={13} aria-hidden="true" />
        {budget > 0 && <span>{msg("Team budget {0}", format(budget))}</span>}
        <span>{measured.length === 0 ? msg("Not reported")
          : steps.some(active) ? msg("{0} tokens so far", format(total))
          : measured.length === steps.length ? msg("{0} tokens", format(total))
          : msg("{0} tokens reported ({1}/{2})", format(total), measured.length, steps.length)}</span>
      </button>}
  </section>;
}
