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

export function couldAskForStatus(text: string, waitingForInformation = false) {
  // This is a candidate filter. The semantic reader decides whether the
  // entire message is actually a workspace inquiry. A preamble or a hold
  // can accompany it without supplying an answer to a waiting worker.
  const progress = /状态|进度|进展|到(?:了)?哪|(?:停|卡|中断)(?:在|到)(?:哪|什么)|在等(?:谁|我|什么)|(?:有没(?:有)?|是否)(?:已经)?(?:结束|完成|交付|结果)|已(?:经)?中断|(?:还|仍)(?:欠|差|缺)|缺(?:少)?哪|需要我(?:再)?补|做完|办好|还在|有消息|怎么样|\b(?:status|progress|updates?|going|coming along|finished|done yet|still waiting|still missing|what.s missing|what .{0,40}(?:need from me|missing)|how far|where .{0,160}(?:stands?|stops?|stalls?|leave off))\b/iu;
  // A reply can ask the worker to repeat its outstanding question in the
  // user's own words, without using either "status" or "missing".
  const inquiry = /[?？]|什么|哪[些一项份样个里儿]|还要|怎么|没给|再说一遍|重[申述]|再提醒|\b(?:what|which|where|whether|remind|repeat)\b/iu;
  if (!progress.test(text) && !(waitingForInformation && inquiry.test(text))) return false;
  const clauses = text.replace(linkedPreface, "").split(/[，,；;。！？!?\n]+|\.\s+(?=\p{L})|另外|然后|同时|顺便|[并但](?=把|将|请)|\b(?:and|also|then|but)\b/iu);
  const operate = /^(?:(?:请|先|再|也|去|并|现在|立即|帮我)\s*)*(?:(?:把|将)[^。!?！？]{1,120})?(?:暂停|撤回|重跑|重新(?:执行|运行|开始)|恢复|继续|取消|停止|新建|创建|另开)|^(?:(?:and|please|now)\s+)*(?:pause|withdraw|rerun|re-run|restart|resume|continue|cancel|stop|create|schedule)\b/iu;
  return !clauses.some(raw => {
    const part = raw.trim();
    if (/^(?:before|after|if|unless)\b|(?:之?前|之?后|的话)(?:我想知道)?$/iu.test(part)) return false;
    return operate.test(part);
  });
}

export type StatusScope = "linked" | "all" | "group" | "named" | "unspecified";
export type StatusReading = { scope: StatusScope; mentions: string[]; count?: number };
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
  if (reading.scope === "group") {
    if (!reading.count || reading.count < 2) return;
    if (bound.length === reading.count && bound.every(id => goals.some(goal => goal.id === id))) return bound;
    const ids = available.map(g => g.id);
    if (ids.length === reading.count && bound.every(id => ids.includes(id))) return ids;
    return;
  }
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
