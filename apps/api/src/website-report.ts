import type { Intent } from "./main-model.ts";

// Only recognize a complete instruction. Extra clauses, questions and quoted
// examples need the ordinary planner to decide what the user actually wants.
export function directWebsiteReport(text: string): Intent | undefined {
  const match = /https?:\/\/[a-z0-9._~:/?#@!$&()*+,;=%-]+/iu.exec(text);
  if (!match || !URL.canParse(match[0])) return;
  const url = new URL(match[0]);
  if (url.username || url.password ||
      (url.hostname === "github.com" && /^\/trending(?:\/|$)/iu.test(url.pathname))) return;

  const instruction = (text.slice(0, match.index) + "<url>" + text.slice(match.index + match[0].length)).trim();
  const zh = /^(?:请\s*)?(?:每天|每日)\s*(?:(?:两|2)次\s*(?:汇报|总结)|((?:[01]\d|2[0-3]):[0-5]\d)\s*(?:和|、)\s*((?:[01]\d|2[0-3]):[0-5]\d)\s*各(?:汇报|总结)一次)\s*<url>\s*的最新(?:内容|动态|消息)[。！!]?$/u.exec(instruction);
  const en = /^(?:please\s+)?(?:report|summarize) the latest (?:content|news|updates) (?:from|on) <url> twice (?:a day|daily)[.!]?$/iu;
  if (!zh && !en.test(instruction)) return;
  const dailyTimes = zh?.[1] ? [zh[1], zh[2]] : [];
  if (dailyTimes.length && dailyTimes[0] === dailyTimes[1]) return;
  return { type: "work", text, target: "", at: "", cadence: "twice_daily", dailyTimes, notify: "always", workload: "standard" };
}
