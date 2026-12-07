import type { z } from "zod";
import type { providerInfo } from "../../../../packages/contracts/src/connectors.ts";

export const issueLabelAdded = {
  type: "issue.labeled",
  name: { en: "Specified label added to an issue", zh: "Issue 被添加指定标签" },
  field: "label",
  fieldLabel: { en: "Label", zh: "标签" },
  example: "bug",
};

export interface SourceEvent {
  id: string;
  type: string;
  filter: string;
  resource: string;
  url: string;
  occurred: string;
  material: string;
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
