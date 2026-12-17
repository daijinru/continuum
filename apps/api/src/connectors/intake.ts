import {acceptsSource} from "../bot-connectors.ts";
import { now, uid, type Store, type Row } from "../db.ts";
import { post } from "../main-messages.ts";
import type { Service } from "../service.ts";
import { redact } from "../../../../packages/agent-core/src/index.ts";
import { issueMaterialNotice } from "../../../../packages/contracts/src/issue-material.ts";
import type { SourceEvent } from "./provider.ts";

export function decisionsForGoal(db: Store, goal: string) {
  return (
    db.one(
      `SELECT e.resource,e.link,d.subscription_id,c.source FROM connector_decisions d
    JOIN connector_events e USING(connection_id,event_id) JOIN connector_connections c ON c.id=d.connection_id
    WHERE d.goal_id=?`,
      goal,
    ) ?? null
  );
}

// Called inside the same transaction that advances this source's cursor.
export function acceptEvents(service: Service, connection: string, events: SourceEvent[]) {
  const db = service.db;
  const rules = db.all(
    `SELECT s.*,(SELECT bot_id FROM subscription_bots WHERE subscription_id=s.id) bot_id,w.enabled AS project_enabled FROM connector_subscriptions s
    JOIN workspaces w ON w.id=s.project_id WHERE s.connection_id=?`,
    connection,
  );
  for (const e of events) {
    if (
      !db.run(
        "INSERT OR IGNORE INTO connector_events VALUES(?,?,?,?,?,?,?)",
        connection,
        e.id,
        e.type,
        e.filter,
        e.resource,
        e.url,
        e.occurred,
      ).changes
    )
      continue;
    for (const rule of rules) {
      let outcome = "created",
        goal: string | null = null;
      if (!rule.enabled) outcome = "paused";
      else if (rule.event_type !== e.type || rule.filter.toLowerCase() !== e.filter.toLowerCase())
        outcome = "filtered";
      else if (!acceptsSource(db,rule.bot_id,connection)) outcome = "bot_denied";
      else if (!rule.project_enabled) outcome = "project_disabled";
      else goal = commission(service, rule, e);
      db.run(
        "INSERT INTO connector_decisions VALUES(?,?,?,?,?,?,?)",
        connection,
        e.id,
        rule.id,
        rule.revision,
        rule.filter,
        outcome,
        goal,
      );
    }
  }
}
function commission(service: Service, rule: Row, e: SourceEvent): string {
  const en = rule.language === "en",
    key = uid();
  const source = e.resource + "\n" + e.url;
  const instruction =
    rule.instruction +
    "\n\n" +
    source +
    "\n" +
    issueMaterialNotice[en ? "en" : "zh"] + "\n" +
    redact(e.material).slice(0, 1800);
  const bot = rule.bot_id ? service.db.must("SELECT * FROM bots WHERE id=?",rule.bot_id) : undefined;
  const goal = service.createCommission(
    instruction,
    key,
    rule.project_id,
    true,
    rule.filter ? e.resource + " · " + rule.filter : e.resource,
    undefined,
    bot,
  );
  post(
    service.db,
    "assistant",
    "ack",
    (en ? "Subscription triggered by " : "订阅已触发，来源 ") +
      "[" +
      e.resource +
      "](" +
      e.url +
      ")\n\n" +
      (bot ? "@"+bot.name+" " : "") + rule.instruction,
    [goal.id],
    "connector:" + key,
  );
  return goal.id;
}

export function eventHistory(db: Store, id: string, search: string) {
  const selected = `SELECT * FROM connector_events WHERE connection_id=?
    AND (?='' OR event_id=? OR resource=?) ORDER BY rowid DESC LIMIT 100`;
  const args = [id, search, search, search];
  const history = db.all(selected, ...args);
  const decisions = db.all(
    `SELECT d.* FROM connector_decisions d JOIN (${selected}) e USING(connection_id,event_id)`,
    ...args,
  );
  const grouped = new Map<string, Row[]>();
  for (const d of decisions) {
    const items = grouped.get(d.event_id) ?? [];
    items.push(d);
    grouped.set(d.event_id, items);
  }
  return history.map((e) => ({ ...e, decisions: grouped.get(e.event_id) ?? [] }));
}
export function connectionView(db: Store) {
  return {
    connections: db.all(
      "SELECT id,provider,source,state,last_success,next_check FROM connector_connections ORDER BY source",
    ),
    subscriptions: db.all("SELECT s.*,(SELECT bot_id FROM subscription_bots WHERE subscription_id=s.id) bot_id FROM connector_subscriptions s ORDER BY s.rowid"),
  };
}
export function after(ms: number) {
  return new Date(Date.parse(now()) + ms).toISOString();
}
