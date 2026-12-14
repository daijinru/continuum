import { z } from "zod";

const id = z.string().uuid();
const label = z.object({ en: z.string(), zh: z.string() });
export const providerInfo = z.object({
  id: z.string(),
  name: z.string(),
  permission: z.string(),
  sourceLabel: label,
  sourceExample: z.string(),
  events: z.array(
    z.object({ type: z.string(), name: label, field: z.string().nullable(), fieldLabel: label.nullable(), example: z.string() }),
  ),
});
export const connectInput = z
  .object({
    provider: z.string(),
    source: z.string().trim().min(1).max(200),
  })
  .strict();
export const ruleInput = z
  .object({
    connection: id,
    event: z.string().min(1).max(80),
    filter: z.string().trim().max(100).default(""),
    project: id,
    botId: id.optional(),
    instruction: z.string().trim().min(1).max(1200),
    key: id,
    id: id.optional(),
    revision: z.number().int().positive().optional(),
  })
  .strict();
export const ruleToggle = z.object({ revision: z.number().int().positive(), enabled: z.boolean() }).strict();
export type RuleInput = z.infer<typeof ruleInput>;
const str = z.string();
export const connectorDraft = z.object({
  text: str,
  connection: str,
  project: str,
  event: str,
  filter: str,
  instruction: str,
  source: str,
});
export type ConnectorDraft = z.infer<typeof connectorDraft>;
export const connectorHistory = z.array(
  z.object({
    connection_id: id,
    event_id: str,
    kind: str,
    filter: str,
    resource: str,
    link: str,
    occurred: str,
    decisions: z.array(
      z.object({
        subscription_id: id,
        revision: z.number(),
        expected_filter: str,
        outcome: str,
        goal_id: id.nullable(),
      }),
    ),
  }),
);
export type ConnectorHistory = z.infer<typeof connectorHistory>;
export const gitlabSetup = z.object({ base: z.string().trim().min(1).max(2048) }).strict();
export const gitlabInstanceInput = gitlabSetup.extend({
  client_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/),
  redirect_uri: z.string().trim().min(1).max(2048).optional(),
});
export const gitlabInstanceEdit = gitlabInstanceInput.extend({ revision: z.number().int().positive() });
export type GitLabConfiguration = z.infer<typeof gitlabInstanceInput>;
export const watchSelection = z.object({ sources: z.array(z.string().trim().min(1).max(500)).min(1) }).strict();
export const connectorView = z.object({
  gitlab: z.object({
    instances: z.array(z.object({ id, base: str, client_id: str, redirect_uri: str, revision: z.number().int() })),
    accounts: z.array(z.object({ id, instance: id, base: str, username: str, state: z.enum(["connected","disconnected","removing","unauthorized"]) })),
  }),
  githubCanManage: z.boolean(),
  githubInstallUrl: z.string().url().nullable(),
  providers: providerInfo.array(),
  connections: z.array(
    z.object({
      id,
      provider: str,
      source: str,
      state: str,
      last_success: str.nullable(),
      next_check: str,
    }),
  ),
  subscriptions: z.array(
    z.object({
      id,
      connection_id: id,
      event_type: str,
      filter: str,
      project_id: id,
      bot_id: id.nullable().optional(),
      instruction: str,
      enabled: z.number(),
      revision: z.number(),
    }),
  ),
});
export type ConnectorView = z.infer<typeof connectorView>;
