const linkedPreface = /^(?:(?:请)?(?:只看|只问|只查|关于)(?:我(?:引用|回复|选中)的)?这[个项份](?:委托|任务)?|(?:just |only )?(?:checking|asking about) (?:the (?:one|assignment|task) I (?:selected|replied to)|this (?:assignment|task)))\s*[,，;；：:]\s*/iu;

// Keep the common read-only question about an explicitly selected item local.
// All other phrasings use the semantic router, where the requested operation and
// its target are identified separately.
export function directStatus(
  text: string,
): "linked" | "unspecified" | undefined {
  const question = text.replace(linkedPreface, "");
  if (question !== text &&
      /^(?:(?:现在|目前)?(?:还)?(?:有什么在等我|在等(?:我(?:提供|补充)?)?(?:什么|哪些资料)|有什么(?:进展|进度))|what(?:'s|’s| is) (?:still )?waiting (?:on|for) me|what (?:else )?does it (?:still )?need from me)\s*[。！？?!.]*$/iu.test(question))
    return "linked";
  if (
    /^(?:请|麻烦)?(?:查一下|查看|看看|查询|告诉我)?这(?:份|项|个)(?:委托|任务|工作)?(?:现在|目前)?的?(?:进度|进展|状态)(?:如何|怎样|怎么样)?(?:了|呢)?[。！？?\s]*$/u.test(
      text,
    )
  )
    return "linked";
  if (
    /^(?:what(?:'s|’s| is) (?:its|their|(?:this|that) (?:task|assignment)'s) (?:current |latest )?status|how (?:is (?:it|this (?:task|assignment))|are (?:they|those (?:tasks|assignments))) (?:going|coming along)|any updates? on (?:it|this (?:task|assignment)))\s*[?!.]*$/iu.test(
      text,
    )
  )
    return "linked";
  if (
    /^(?:(?:progress|status|any updates?)\s*\?|(?:进度|进展|状态)(?:呢|如何|怎样了|怎么样了)[？?。]?)$/iu.test(
      text,
    )
  )
    return "unspecified";
}

export function couldAskForStatus(text: string) {
  // A qualifier that forbids more work is part of the same read. Any other
  // independent clause still goes through the planner as a whole.
  const qualifier = /^(?:(?:请|先|暂时|现在|今天|本次|这次)*(?:别|不要|不用|不必|不需要)(?:帮我)?(?:重跑|重新(?:执行|运行|开始)|再(?:做|跑|开)(?:一遍|一次|一轮)?|执行其他操作|动)|(?:先|只)?(?:看看|看一下)(?:就好|就行|即可)|只(?:问|看)(?:进度|进展|状态)|(?:please\s+)?(?:don['’]t|do not|no need to)\s+(?:restart|rerun|re-run|run again)(?:\s+(?:it|the (?:assignment|task)))?)$/iu;
  const clauses = text.replace(linkedPreface, "").split(/[，,；;。！？!?\n]+|\.\s+(?=\p{L})/u)
    .map(part => part.trim().replace(/\.$/u, ""))
    .filter(part => part && !qualifier.test(part));
  if (clauses.slice(1).some(part => !/^(?:还是|或者|or\s+)/iu.test(part))) return false;
  const question = clauses.join(" ") || text;
  if (/\b(?:and then|also|then|as well as)\b|另外|同时|顺便/iu.test(question)) return false;
  return /状态|进度|进展|到(?:了)?哪|(?:停|卡)(?:在|到)(?:哪|什么)|在等(?:谁|我|什么)|有没有结果|已(?:经)?中断|做完|办好|还在|有消息|怎么样|\b(?:status|progress|updates?|going|coming along|finished|done yet|still waiting|how far|where .{0,160}(?:stand|stop|stall|leave off))\b/iu.test(question);
}

export type StatusScope = "linked" | "all" | "named" | "unspecified";
export type StatusReading = { scope: StatusScope; mentions: string[] };
type Goal = { id: string; title: string; state: string };

export function statusTargets(
  reading: StatusReading,
  text: string,
  goals: Goal[],
  bound: string[],
  recentFocus: string,
) {
  const available = goals.filter(
    (goal) => !["archived", "completed"].includes(goal.state),
  );
  if (reading.scope === "all") return goals.map((goal) => goal.id);
  if (reading.scope === "linked") {
    if (bound.length) return bound;
    if (recentFocus) return [recentFocus];
  }
  if (reading.scope === "named") {
    const ids = new Set<string>();
    for (const mention of reading.mentions) {
      if (!mention || !text.toLowerCase().includes(mention.toLowerCase()))
        return;
      const exact = goals.filter(
        (goal) => goal.title.toLowerCase() === mention.toLowerCase(),
      );
      const matches = exact.length
        ? exact
        : goals.filter((goal) =>
            goal.title.toLowerCase().includes(mention.toLowerCase()),
          );
      if (matches.length !== 1) return;
      ids.add(matches[0].id);
    }
    return ids.size ? [...ids] : undefined;
  }
  if (reading.scope === "unspecified")
    return bound.length ? bound : available.map((goal) => goal.id);
  if (available.length <= 1) return available.map((goal) => goal.id);
}
