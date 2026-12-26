import type { Writable } from "node:stream";
import { randomUUID } from "node:crypto";
import type { Context } from "../../agent-core/src/index.ts";

type Frame = {
  type?: string;
  session_id?: string;
  subtype?: string;
  state?: string;
  agent_id?: string;
  parent_tool_use_id?: string;
  origin?: { kind?: string };
  command_uuid?: string;
  uuid?: string;
  isReplay?: boolean;
  user_message_uuid?: string;
  user_message_uuids?: string[];
  num_turns?: number;
  is_error?: boolean;
  result?: string;
};
type Delivery = NonNullable<Context["liveInput"]>;
type Pending = { key: string; received: boolean; queued: boolean };

// A write to stdin is never an acknowledgement. Claude may pick up a message
// between tool calls or start another turn before the same process exits.
export class LiveInput {
  private pending = new Map<string, Pending>();
  private accepting = false;
  private results = 0;
  private seen = new Set<string>();
  private initial = randomUUID();
  private thread: string;
  private input: Writable;
  private report: Delivery;
  constructor(thread: string, input: Writable, report: Delivery) {
    this.thread = thread;
    this.input = input;
    this.report = report;
  }
  private frame(uuid: string, message: unknown) {
    return (
      JSON.stringify({
        type: "user",
        session_id: this.thread,
        parent_tool_use_id: null,
        uuid,
        origin: { kind: "human" },
        client_composed: true,
        priority: "next",
        message,
      }) + "\n"
    );
  }
  start(line: string) {
    this.input.write(this.frame(this.initial, JSON.parse(line).message));
  }
  send(thread: string, key: string, text: string) {
    if (
      !this.accepting ||
      thread !== this.thread ||
      !this.input.writable ||
      this.input.destroyed
    )
      return "rejected" as const;
    const uuid = randomUUID();
    this.pending.set(uuid, { key, received: false, queued: false });
    try {
      this.input.write(
        this.frame(uuid, { role: "user", content: [{ type: "text", text }] }),
        (error) => {
          if (error) this.unknown(uuid);
        },
      );
    } catch {
      this.unknown(uuid);
    }
    return "pending" as const;
  }
  private unknown(uuid: string) {
    const message = this.pending.get(uuid);
    if (!message) return;
    this.pending.delete(uuid);
    this.report(message.key, message.received ? "unlinked" : "unconfirmed");
  }
  get waiting() {
    return this.pending.size > 0;
  }
  close() {
    this.accepting = false;
    for (const id of this.pending.keys()) this.unknown(id);
  }
  // Match top-level results only. A replay alone cannot confirm an answer.
  accept(event: Frame) {
    if (
      event.session_id !== this.thread ||
      event.agent_id ||
      event.parent_tool_use_id ||
      event.origin?.kind === "task-notification"
    )
      return false;
    if (event.type === "system" && event.subtype === "init" && !this.results)
      this.accepting = true;
    const replay = event.type === "user" && event.isReplay === true;
    const lifecycle = event.type === "command_lifecycle";
    const uuid = lifecycle
      ? event.command_uuid
      : replay
        ? event.uuid
        : undefined;
    const entry = uuid && this.pending.get(uuid);
    if (entry && !entry.received) {
      if (replay || event.state === "started") {
        entry.received = true;
        this.report(entry.key, "received");
      } else if (event.state === "queued" && !entry.queued) {
        entry.queued = true;
        this.report(entry.key, "queued");
      }
    }
    if (event.type !== "result") return false;
    if (event.uuid && this.seen.has(event.uuid)) return false;
    const ids = new Set([
      event.user_message_uuid,
      ...(Array.isArray(event.user_message_uuids)
        ? event.user_message_uuids
        : []),
    ]);
    const answered = [...this.pending].filter(([id]) => ids.has(id));
    if (
      !answered.length &&
      (this.results || ([...ids].some(Boolean) && !ids.has(this.initial)))
    ) {
      this.accepting = false;
      if (!this.input.writableEnded) this.input.end();
      return false;
    }
    if (event.uuid) this.seen.add(event.uuid);
    const continued = this.results++ > 0;
    if (!continued) {
      // EOF closes admission but still drains anything Claude already accepted.
      this.accepting = false;
      this.input.end();
    }
    if (
      event.subtype === "success" &&
      event.is_error === false &&
      event.num_turns !== 0 &&
      typeof event.result === "string" &&
      event.result.trim()
    ) {
      for (const [id, item] of answered) {
        this.pending.delete(id);
        this.report(
          item.key,
          continued ? "continued" : "included",
          continued && id === answered.at(-1)?.[0] ? event.result : undefined,
        );
      }
    }
    return true;
  }
}
