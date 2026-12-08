import type { z } from "zod";
import type { providerInfo } from "../../../../packages/contracts/src/connectors.ts";

export function issueLabelAdded(chineseTerm: "标签" | "标记") {
  return {
    type: "issue.labeled",
    name: { en: "Specified label added to an issue", zh: "Issue 被添加指定" + chineseTerm },
    field: "label",
    fieldLabel: { en: "Label", zh: chineseTerm },
    example: "bug",
  };
}

export interface SourceEvent {
  id: string;
  type: string;
  filter: string;
  resource: string;
  url: string;
  occurred: string;
  material: string;
}
export const issueCreated = {
  type: "issue.created",
  name: { en: "Issue created", zh: "Issue 被创建" },
  field: null,
  fieldLabel: null,
  example: "",
};

export function creationEvent(
  source: string,
  number: number,
  url: string,
  occurred: string,
  title: string,
  body?: string | null,
): SourceEvent {
  return {
    id: "created:" + number,
    type: issueCreated.type,
    filter: "",
    resource: source + "#" + number,
    url,
    occurred,
    material: JSON.stringify({ title: title.slice(0, 200), body: (body ?? "").slice(0, 1200) }),
  };
}

export interface Connector {
  info: z.infer<typeof providerInfo>;
  normalize(source: string): string;
  identify(source: string, token?: string): Promise<string>;
  read(
    source: string,
    token: string | undefined,
    cursor: string | null,
  ): Promise<{ cursor: string; events: SourceEvent[] }>;
}
export class ReadFailure extends Error {
  state: "access" | "retry" | "gap";
  retryAfter: number;
  constructor(state: ReadFailure["state"], retryAfter = 0) {
    super(state);
    this.state = state;
    this.retryAfter = retryAfter;
  }
}
