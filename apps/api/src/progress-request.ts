// Keep the common read-only question about an explicitly selected item local.
// All other phrasings use the semantic router, where the requested operation and
// its target are identified separately.
export function directStatus(
  text: string,
): "linked" | "unspecified" | undefined {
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
  // A multi-request message must enter the planner as a whole.
  if (
    /[，,；;。！？!?]\s*[^\s。！？!?]|\.\s+\p{L}|\b(?:and then|also|then|as well as)\b|另外|同时|顺便/iu.test(
      text,
    )
  )
    return false;
  return /状态|进度|进展|到(?:了)?哪|做完|办好|还在|有消息|怎么样|\b(?:status|progress|updates?|going|coming along|finished|done yet|still waiting|how far|where .* stand)\b/iu.test(
    text,
  );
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
