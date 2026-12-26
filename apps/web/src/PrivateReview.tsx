import React, { useState } from "react";
import type { Bot, BotDetail } from "../../../packages/contracts/src/bots.ts";
import {
  Action,
  api,
  field,
  Form,
  Modal,
  Status,
  statusLabel,
  useData,
} from "./lib.tsx";
import { msg } from "./i18n.ts";

export function ReviewDialog({
  bot,
  close,
}: {
  bot: BotDetail;
  close: () => void;
}) {
  const { data, error } = useData<Bot[]>("/bots");
  const choices = data?.filter((b) => b.id !== bot.id);
  const [key] = useState(() => crypto.randomUUID());
  const [reviewers, set] = useState<string[]>([]);
  return (
    <Modal title={msg("Request a review")} close={close}>
      <p>{msg("{0} owns the final reply in this topic.", bot.name)}</p>
      {!choices ? (
        <Status error={error} />
      ) : !choices.length ? (
        <p>{msg("Create another Bot to review the material.")}</p>
      ) : (
        <Form
          onSubmit={async (f) => {
            await api("/bots/" + bot.id + "/reviews", {
              key,
              reviewers,
              text: field(f, "text"),
              conversationId: bot.conversation.id,
            });
            close();
          }}
        >
          <p>{msg("Choose up to three independent reviewers.")}</p>
          {choices.map((b) => (
            <label className="check" key={b.id}>
              <input
                type="checkbox"
                checked={reviewers.includes(b.id)}
                disabled={reviewers.length >= 3 && !reviewers.includes(b.id)}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? [...reviewers, b.id]
                      : reviewers.filter((id) => id !== b.id),
                  )
                }
              />
              {b.avatar} {b.name}
            </label>
          ))}
          <label>
            {msg("Material and instructions to share")}
            <textarea rows={6} maxLength={3000} required name="text" />
          </label>
          <p>
            {msg(
              "Only share the text above. Private notes, chat history, task records and project folders stay out of this review. Each Bot uses its own quota.",
            )}
          </p>
          <button
            className="primary"
            disabled={!reviewers.length}
            type="submit"
          >
            {msg("Share and start review")}
          </button>
        </Form>
      )}
    </Modal>
  );
}

type Turn = BotDetail["messages"][number];
export function ReviewProgress({ bot, turn }: { bot: BotDetail; turn: Turn }) {
  return (
    <section className="review-progress" aria-label={msg("Review progress")}>
      {turn.review?.map((step, i) => (
        <div key={i}>
          <strong>
            {step.name}
            {step.owner && " · " + msg("Review owner")}
          </strong>{" "}
          <small>
            {step.status === "waiting"
              ? msg("Waiting for earlier steps")
              : step.question
                ? msg("Waiting for your answer")
                : statusLabel(step.status)}
          </small>
          {step.question && step.run && (
            <ReviewAnswer
              key={step.run}
              bot={bot}
              turn={turn}
              run={step.run}
              question={step.question}
            />
          )}
        </div>
      ))}
    </section>
  );
}

function ReviewAnswer({
  bot,
  turn,
  run,
  question,
}: {
  bot: BotDetail;
  turn: Turn;
  run: string;
  question: string;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [stop, confirm] = useState(false);
  const path = "/bots/" + bot.id + "/reviews/";
  const context = {
    conversationId: bot.conversation.id,
    message: turn.id,
    run,
  };
  return (
    <div className="review-answer">
      <Form
        onSubmit={async (f) => {
          await api(path + "answer", {
            ...context,
            key,
            text: field(f, "text"),
          });
        }}
      >
        <label>
          {question}
          <textarea name="text" rows={2} maxLength={2000} required />
        </label>
        <small>
          {msg(
            "This answer goes to the asking Bot and may appear in its report to the owner.",
          )}
        </small>
        <button type="submit">{msg("Answer and resume")}</button>
      </Form>
      {turn.status === "needs_input" &&
        (stop ? (
          <Action run={() => api(path + "stop", context)}>
            {msg("Confirm ending review")}
          </Action>
        ) : (
          <button type="button" onClick={() => confirm(true)}>
            {msg("End review")}
          </button>
        ))}
    </div>
  );
}
