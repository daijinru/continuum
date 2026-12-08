import { msg } from "./i18n.ts";
import React from "react";
import { useRowState } from "./chat-row-state.ts";
import { DecisionBadge, PendingDecision, dt, Status, api, useLoad, type Data } from "./lib.tsx";

function ApprovalList({ goal, before, revision }: { goal: string; before?: number; revision?: number }) {
  const [more, setMore] = useRowState("approvals-before-" + before, false);
  const path = "/conversation/approvals/" + goal + (before ? "?before=" + before : "");
  const { data, error } = useLoad<Data[]>(path + ":" + (revision ?? 0), () => api(path));
  if (!data) return <Status error={error} />;
  return (
    <>
      <ul>
        {data.map((item) => (
          <li key={item.id}>
            <a href={"#inbox/" + item.id}>{item.title}</a>
            <time dateTime={item.created}>{dt(item.created)}</time>
            <DecisionBadge value={item.status} />
          </li>
        ))}
      </ul>
      {data.length === 30 &&
        (more ? (
          <ApprovalList goal={goal} revision={revision} before={data[data.length - 1].seq} />
        ) : (
          <button onClick={() => setMore(true)}>{msg("Earlier approvals")}</button>
        ))}
    </>
  );
}

export function ChatApprovals({
  message,
  reply,
}: {
  message: Data;
  reply: () => void;
}) {
  const [open, setOpen] = useRowState("approvals-open", false);
  return (
    <section className="chat-approvals" data-pending={message.approvalPending > 0 || undefined}>
      <details open={open}>
        <summary onClick={e => { e.preventDefault(); setOpen(!open); }}>
          {message.approvalPending > 0
            ? <PendingDecision>{msg("Awaiting approval ({0})", message.approvalPending)}</PendingDecision>
            : <span>{msg("Handled approvals: {0}", message.approvalTotal)}</span>}
          <span className="approval-goal" title={message.refs[0]?.title}>
            {message.refs[0]?.title || msg("this assignment")}
          </span>
        </summary>
        {open && (
          <>
            <ApprovalList goal={message.approvalGoal} revision={message.approvalRevision} />
            <div className="links">
              <a href={"#goal/" + message.approvalGoal}>{msg("View assignment")}</a>
              <button onClick={reply}>{msg("Reply")}</button>
            </div>
          </>
        )}
      </details>
      {message.nextApproval && (
        <a className="approval-next" href={"#inbox/" + message.nextApproval}>{msg("Review")}</a>
      )}
    </section>
  );
}
