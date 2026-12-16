import React from "react";
import { ArrowUpRight, Check, ChevronDown, CircleAlert, CircleDot, Clock3, Users } from "lucide-react";
import { useRowState } from "./chat-row-state.ts";
import { msg } from "./i18n.ts";
import { statusLabel } from "./lib.tsx";
import "./team-activity.css";

type Step = { name: string; stage: number; description: string; status: string; run: string | null };
const active = (s: Step) => s.status === "running" || s.status === "starting";
const pending = (s: Step) => ["waiting", "queued", "dispatching"].includes(s.status);

export function TeamActivity({ steps, root }: { steps: Step[]; root: string }) {
  const [open, setOpen] = useRowState("team-activity", true);
  const [expanded, expand] = useRowState("team-step", -1);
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
            <small>{msg("Stage {0}", step.stage + 1)}{parallel && " · " + msg("Parallel task")}</small>
          </div>
          <button type="button" className="team-task" aria-expanded={expanded === i}
            onClick={() => expand(expanded === i ? -1 : i)}>{step.description}</button>
        </div>
        {step.run
          ? <a href={"#run/" + step.run} aria-label={step.name + " · " + label + " · " + msg("Run details")}>
            {label} <ArrowUpRight size={13}/></a>
          : <span>{label}</span>}
      </li>;
    })}</ol>}
  </section>;
}
