import { ReadFailure } from "../provider.ts";

export async function getGitHub(request: typeof fetch, path: string, token?: string) {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await request("https://api.github.com/" + path, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
  if (
    res.status === 429 ||
    (res.status === 403 &&
      (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")))
  ) {
    const delay = Math.max(
      Number(res.headers.get("retry-after")) * 1000,
      Number(res.headers.get("x-ratelimit-reset")) * 1000 - Date.now(),
    );
    throw new ReadFailure("retry", Number.isFinite(delay) ? Math.max(60000, delay) : 60000);
  }
  if ([301, 401, 403, 404].includes(res.status)) throw new ReadFailure("access");
  if (!res.ok) throw new ReadFailure("retry");
  return { data: await res.json(), more: /rel="next"/.test(res.headers.get("link") ?? "") };
}
