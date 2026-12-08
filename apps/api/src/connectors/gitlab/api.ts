import { z } from "zod";
import { Problem } from "../../db.ts";
import { say } from "../../language.ts";
import {
  creationEvent,
  issueCreated,
  issueLabelAdded,
  ReadFailure,
  type Connector,
  type SourceEvent,
} from "../provider.ts";

const labelAdded = issueLabelAdded("标记");

export function instanceBase(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Problem(say("Enter the HTTPS base URL of your GitLab service."));
  }
  if (
    !/^https:\/\//i.test(input.trim()) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    /[?#]/.test(input) ||
    /[\\\s]/u.test(input.trim()) ||
    /%(?:2f|5c)/i.test(url.pathname)
  )
    throw new Problem(say("Enter the HTTPS base URL of your GitLab service."));
  return url.href.replace(/\/+$/, "");
}

export const project = z.object({
  id: z.number().int().positive(),
  path_with_namespace: z.string().min(1),
});
const time = z.string().datetime({ offset: true });
const issue = z.object({
  iid: z.number().int().positive(),
  updated_at: time,
  created_at: time,
  issue_type: z.string().optional(),
  title: z.string(),
  description: z.string().nullish(),
});
const labelEvent = z.object({
  id: z.number().int().positive(),
  created_at: time,
  action: z.string(),
  label: z.object({ name: z.string() }).nullish(),
});
const position = z.object({
  since: time,
  floor: time,
  existing: z.array(z.number()),
  baselineIssues: z.array(z.number()).optional(),
});

export async function gitlabGet(request: typeof fetch, base: string, path: string, token?: string) {
  if (!token) throw new ReadFailure("access");
  const res = await request(base + "/api/v4/" + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if ([401, 403, 404].includes(res.status)) throw new ReadFailure("access");
  if (!res.ok)
    throw new ReadFailure("retry", Math.max(0, Number(res.headers.get("retry-after")) || 0) * 1000);
  return { data: await res.json(), headers: res.headers };
}

export async function* pages<T>(
  request: typeof fetch,
  base: string,
  path: string,
  token: string | undefined,
  schema: z.ZodType<T>,
) {
  for (let page = 1; page <= 100; page++) {
    const query = path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page;
    const { data, headers } = await gitlabGet(request, base, query, token);
    const rows = z.array(schema).parse(data);
    yield* rows;
    const next = headers.get("x-next-page");
    if (next === "" || (next === null && rows.length < 100 && !/rel="next"/.test(headers.get("link") ?? "")))
      return;
  }
  throw new ReadFailure("gap");
}

export function gitlabProvider(account: string, base: string, request: typeof fetch): Connector {
  return {
    info: {
      id: "gitlab:" + account,
      name: "GitLab",
      permission: "read_api",
      sourceLabel: { en: "GitLab project", zh: "GitLab 项目" },
      sourceExample: "group/subgroup/project",
      events: [labelAdded, issueCreated],
    },
    normalize(value) {
      const parts = value.trim().split("/");
      if (
        parts.length < 2 ||
        parts.some((part) => !part || part === "." || part === ".." || /[?#%\\\s]/u.test(part))
      )
        throw new Problem(say("Choose a project from this GitLab account."));
      return parts.join("/");
    },
    async identify(source, token) {
      const { data } = await gitlabGet(request, base, "projects/" + encodeURIComponent(source), token);
      return String(project.parse(data).id);
    },
    async read(source, token, cursor) {
      const path = "projects/" + encodeURIComponent(source) + "/issues";
      // Freeze the next cursor before paging. An issue edited during a slow scan must
      // still be eligible on the next poll, even when it fell behind the current page.
      const { data, headers } = await gitlabGet(
        request,
        base,
        path + "?scope=all&order_by=updated_at&sort=desc&per_page=1",
        token,
      );
      const newest = z.array(z.object({ updated_at: time })).parse(data)[0];
      const serverTime = Date.parse(headers.get("date") ?? "");
      const boundary = Number.isFinite(serverTime)
        ? serverTime
        : Date.parse(newest?.updated_at ?? "1970-01-01T00:00:00Z");
      const start = new Date(boundary).toISOString();
      const checkpoint: z.infer<typeof position> =
        cursor === null ? { since: start, floor: start, existing: [] } : position.parse(JSON.parse(cursor));
      if (!newest)
        return {
          cursor: JSON.stringify({
            ...checkpoint,
            since: start,
            baselineIssues: checkpoint.baselineIssues ?? [],
          }),
          events: [],
        };
      // Include ties and the server Date header's one-second precision.
      const lower = Math.max(0, Date.parse(checkpoint.since) - 1000);
      const after = encodeURIComponent(new Date(lower).toISOString());
      const candidates = pages(
        request,
        base,
        path + "?scope=all&order_by=created_at&sort=asc&updated_after=" + after,
        token,
        issue,
      );
      const existing = new Set(checkpoint.existing),
        events: SourceEvent[] = [];
      const floor = Math.max(Date.parse(checkpoint.floor), lower);
      const baselineIssues = new Set(checkpoint.baselineIssues);
      for await (const item of candidates) {
        const url = base + "/" + source.split("/").map(encodeURIComponent).join("/") + "/-/issues/" + item.iid;
        const created = Date.parse(item.created_at);
        if ((!item.issue_type || item.issue_type === "issue") && created >= floor) {
          if (!checkpoint.baselineIssues) {
            // First read (including legacy cursors): remember only issues in the next overlapping window.
            if (created >= boundary - 1000) baselineIssues.add(item.iid);
          } else if (!baselineIssues.has(item.iid)) {
            events.push(
              creationEvent(
                source,
                item.iid,
                url,
                item.created_at,
                item.title,
                item.description,
              ),
            );
          }
        }
        for await (const change of pages(
          request,
          base,
          path + "/" + item.iid + "/resource_label_events",
          token,
          labelEvent,
        )) {
          if (change.action !== "add" || !change.label || Date.parse(change.created_at) < floor) continue;
          if (cursor === null) {
            existing.add(change.id);
            continue;
          }
          if (existing.has(change.id)) continue;
          events.push({
            id: String(change.id),
            type: labelAdded.type,
            filter: change.label.name,
            resource: source + "#" + item.iid,
            occurred: change.created_at,
            url,
            material: JSON.stringify({
              title: item.title.slice(0, 200),
              body: (item.description ?? "").slice(0, 1200),
            }),
          });
        }
      }
      checkpoint.since = new Date(Math.max(Date.parse(checkpoint.since), boundary)).toISOString();
      checkpoint.existing = [...existing];
      checkpoint.baselineIssues = [...baselineIssues];
      events.sort(
        (a, b) =>
          Date.parse(a.occurred) - Date.parse(b.occurred) ||
          a.type.localeCompare(b.type) ||
          a.id.localeCompare(b.id, "en", { numeric: true }),
      );
      return { cursor: JSON.stringify(checkpoint), events };
    },
  };
}
