import { z } from "zod";
import { getGitHub } from "./http.ts";
import { Problem } from "../../db.ts";
import { say } from "../../language.ts";
import { ReadFailure, type Connector, type SourceEvent } from "../provider.ts";

const identifier = z.union([z.number().int().safe(), z.string().min(1)]).transform(String);
const record = z.object({ id: identifier, event: z.string() });
const labeled = z.object({
  created_at: z.string().datetime({ offset: true }),
  label: z.object({ name: z.string() }),
  issue: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullish(),
    pull_request: z.unknown().optional(),
  }),
});

export function github(request: typeof fetch = fetch): Connector {
  return {
    info: {
      id: "github",
      name: "GitHub",
      permission: "Issues: read",
      sourceLabel: { en: "Repository (owner/name)", zh: "仓库（owner/name）" },
      sourceExample: "owner/repository",
      events: [
        {
          type: "issue.labeled",
          name: { en: "Issue receives a label", zh: "Issue 新增标签" },
          field: "label",
          fieldLabel: { en: "Label", zh: "标签" },
          example: "bug",
        },
      ],
    },
    normalize(value) {
      const source = value.trim().toLowerCase();
      if (
        !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/.test(source) ||
        [".", ".."].includes(source.split("/")[1])
      )
        throw new Problem(say("Enter a GitHub repository as owner/name."));
      return source;
    },
    async identify(source, token) {
      return identifier.parse((await getGitHub(request, "repos/" + source, token)).data.id);
    },
    async read(source, token, cursor) {
      const events: SourceEvent[] = [];
      let head = "",
        previousPage = "";
      for (let page = 1; page <= 100; page++) {
        const { data, more } = await getGitHub(
          request,
          "repos/" + source + "/issues/events?per_page=100&page=" + page,
          token,
        );
        const entries = z.array(z.unknown()).parse(data);
        if (page === 1 && entries.length) head = record.parse(entries[0]).id;
        if (cursor === null) return { cursor: head, events: [] };
        for (const entry of entries) {
          const { id, event } = record.parse(entry);
          if (id === cursor) return { cursor: head, events: events.reverse() };
          if (event !== "labeled") continue;
          const { issue, label, created_at } = labeled.parse(entry);
          if (issue.pull_request) continue;
          const resource = source + "#" + issue.number;
          events.push({
            id,
            type: "issue.labeled",
            filter: label.name,
            resource,
            url: "https://github.com/" + source + "/issues/" + issue.number,
            occurred: created_at,
            material: JSON.stringify({
              title: issue.title.slice(0, 200),
              body: (issue.body ?? "").slice(0, 1200),
            }),
          });
        }
        if (!more) {
          if (cursor) throw new ReadFailure("gap");
          return { cursor: head, events: events.reverse() };
        }
        const tail = entries.length ? record.parse(entries.at(-1)).id : "";
        if (!tail || tail === previousPage) throw new ReadFailure("gap");
        previousPage = tail;
      }
      throw new ReadFailure("gap");
    },
  };
}
