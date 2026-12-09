import { genericProjectLabel, mentions } from "./chat-memory.ts";

import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
export { quotedBlocks, quotedPassages } from "./assignment-text.ts";
const sentenceBreak = /[。；;！？!?\n]+|\.(?=\s|$)/u;
const quoteMark = /\u0000(\d+)\u0000/gu;

function maskQuotes(text: string) {
  const quotes: string[] = [];
  const prose = text.replace(quotedPassages, quote => "\u0000" + (quotes.push(quote) - 1) + "\u0000");
  const original = (s: string) => s.replace(quoteMark, (_, n) => quotes[Number(n)]);
  return { prose, original, quotes };
}

// A shortened summary may omit the folder. Recover its own instruction only
// when its wording occurs in exactly one sentence, outside any quoted content.
export function projectSourceForAction(text: string, summary: string, siblings: string[]) {
  if (!siblings.length || text.includes("\u0000")) return "";
  const phrase = (s: string) => s.replace(quotedPassages, " ").replace(/\s+/gu, " ")
    .trim().replace(/[。.!！?？；;]+$/u, "").trim().toLowerCase();
  const needle = phrase(summary);
  const characters = needle.match(/\p{Script=Han}/gu) ?? [];
  if (characters.length < 4 && !/\p{L}+\s+\p{L}+/u.test(needle)) return "";
  const { prose, original } = maskQuotes(text.replace(quotedBlocks, "\n"));
  const visible = (s: string) => s.replace(quoteMark, " ").replace(/\s+/gu, " ").toLowerCase();
  const matches = prose.split(sentenceBreak).filter(s => visible(s).includes(needle));
  if (matches.length !== 1) return "";
  const words = visible(matches[0]);
  if (siblings.map(phrase).some(other => other && words.includes(other))) return "";
  return original(matches[0]).trim().replace(
    /^(?:第[一二三四五六七八九十\d]+项|(?:for the )?(?:first|second|third|fourth|fifth|sixth)\b(?: (?:one|assignment|task))?)[、，,.:：\s]*/iu, "",
  );
}

export const namedHeading =
  /^\s*(?:(?:请)?(?:新建|创建|另开|另起|新开)(?:另)?(?:一[份个项]?)?(?:新的?)?(?:独立)?(?:委托|任务)(?:(?:命名|取名|名)为|叫)?|(?:please\s+)?(?:create|start|open)\s+(?:a|one|another)\s+(?:(?:new|separate|independent)\s+)*(?:assignment|task)(?:\s+(?:called|named))?)\s*[‘“「『"'][^’”」』"']{1,80}[’”」』"']\s*[,，。.;；:：]+\s*(?=\S)/iu;

// These headings introduce a possible second request. The interpreter still
// decides whether the user actually commissioned it or described one report.
export const separateHeading = /(?:(?:我|我们)?(?:另(?:外)?有|还有)(?:另?一[件项个份]|件|个)(?:新的?|独立的?|单独的?)?[\p{Script=Han}]{1,12}|(?:这是|同时另做|另做)一[份项个](?:独立|单独|新的?)[\p{Script=Han}]{1,12}|(?:(?:for (?:this|the|a|an)|a|an) (?:separate|independent|new) (?:[\p{L}-]+ ){0,3}[\p{L}-]+)|separately|independently)(?=\s*[,，:：])/iu;
const leadingSeparateHeading = new RegExp("^(?:" + separateHeading.source + ")\\s*[,，:：]\\s*", "iu");

// Quoted prose is already masked. Only a location in an instruction can
// select a folder. A project being audited or mentioned in a sample cannot.
const conditionOrExample = /如果|假如|假设|例句|示例|转述|写着|原话|样本文案|样本(?:中|说)|\b(?:if|unless|suppose|for example|the sample|the example)\b/iu;
const previousProject = /上一单|上一个(?:任务|项目)|以前在|\b(?:the (?:previous|earlier) assignment|(?:in|during) a prior)\b/iu;
function inlineWorkingLocations(sentence: string, hint: string) {
  const locations: string[] = [];
  let previous = false;
  for (const part of sentence.split(/[，,]|\band\s+(?=(?:in|within|use)\b)|并且?(?=在项目)/iu)) {
    let clause = part.trim();
    const marker = clause.search(conditionOrExample);
    if (marker >= 0) {
      // A literal to find can follow the actual instruction and its workspace.
      const prefix = clause.slice(0, marker);
      if (!/(?:定位|查找|搜索|检索|匹配)\s*$|\b(?:search|find|locate)\b[^.;!?]*\bfor\s*$/iu.test(prefix)) break;
      clause = prefix;
    }
    if (/^(?:本次|本单|这次)(?:实际|明确)|^实际(?:请|在)|^for (?:this|the) (?:new|separate|current)\b/iu.test(clause)) previous = false;
    if (previousProject.test(clause)) previous = true;
    if (previous) continue;
    clause = clause
      .replace(/^(?:这[份项个]|本[单项次])[\p{Script=Han}]{0,16}?(?=请(?:在|到|去|使用))/u, "")
      .replace(/^(?:(?:另外|请|先)\s*)*(?:另[建开起]|新建|创建)(?:一[份个项]?)?(?:独立|单独|新的?)?(?:任务|委托)(?=在|到|去|使用)/u, "")
      .replace(/^(?:(?:这次|本次|本单|实际|明确|另外|同时|另|请|先(?=在|到|去|从|使用))\s*)+/u, "")
      .replace(/^(?:also|separately)\s+/iu, "")
      .replace(/^(?:please\s+)?(?:create|start|open|I (?:also )?(?:need|want))\s+(?:(?:a|an|one|another|new|separate|independent)\s+)*(?:task|assignment|job|(?:[\p{L}-]+\s+){0,2}(?:audit|review|report|inventory|reconciliation|count|delivery))(?:\s+(?:called|named)\s+\u0000\d+\u0000)?\s+(?=(?:in|within|from)\b)/iu, "")
      .replace(/^(?:(?:first|second|separately|independently|please)\s+)*(?:check|inspect|examine|verify|read|review|count|tally|audit|search|find|reconcile|summari[sz]e)\s+(?:(?!(?:if|unless|not|without|instead|except|outside|in|within|from)\b)[\p{L}\p{N}'’-]+\s+){1,8}(?=(?:in|within|from)\b)/iu, "");
    const fileSource = /^从\s*(?:(?:项目|目录|工作区|文件夹)\s*(\u0000\d+\u0000)|(\u0000\d+\u0000)\s*(?:项目|目录|工作区|文件夹))(?=(?:[里中内]的?|的)?(?:现存|现有|已有|原始|本地)?的?(?:文件|记录|清单|日志|台账|账本)[里中内]?(?:提取|读取|查找|搜索|核对|统计|汇总))/u.exec(clause);
    // A source folder and a separate destination do not identify one workspace.
    if (fileSource && /(?:项目|目录|工作区|文件夹)\s*\u0000\d+\u0000|\u0000\d+\u0000\s*(?:项目|目录|工作区|文件夹)/u.test(sentence.slice(sentence.indexOf(fileSource[0]) + fileSource[0].length))) {
      locations.push("?");
    }
    const location = fileSource ?? /^(?:在|到|去|放到|使用|用|选择|(?:执行|工作)地点(?:选在|是|为))\s*(?:(?:项目|目录|工作区|文件夹)\s*(\u0000\d+\u0000)|(\u0000\d+\u0000)\s*(?:这[个项])?(?:项目|目录|工作区|文件夹))/u.exec(clause)
      ?? /^(?:把|将)\s*(\u0000\d+\u0000)\s*(?:项目|目录|工作区)(?=(?:里|中|内)?的[^。；，,]{1,32}(?:合计|清点|核对|汇总|统计)\s*(?:$|[一出为成到]))/u.exec(clause)
      ?? /^(?:please\s+)?(?:in|within|from|(?:work|run) in|use|choose|select)\s+(?:the\s+)?(?:(?:project|workspace|folder)\s+(\u0000\d+\u0000)|(\u0000\d+\u0000)\s+(?:project|workspace|folder)\b)/iu.exec(clause);
    if (location) {
      locations.push(location[1] ?? location[2]);
      const tail = clause.slice(location[0].length);
      const alternative = /^\s*(?:或(?:者)?|还是|or\b)\s*(?:(?:在|in|the)\s*)?(?:(?:项目|目录|工作区|project|workspace|folder)\s*)?(\u0000\d+\u0000)/iu.exec(tail);
      if (alternative) locations.push(alternative[1]);
      else if (/^\s*(?:或(?:者)?|还是|or\b).{0,80}(?:项目|目录|工作区|\b(?:project|workspace|folder)\b)/iu.test(tail)) locations.push("?");
    } else if (hint && hint !== "?") {
      const named = /^在\s*([^，,。；;\n]{1,160}?)\s*[里内中](?=\s*(?:分析|排查|核查|核对|检查|统计|读取|查看))/u.exec(clause)
        ?? /^(?:in|within|from)\s+(?:the\s+)?([^，,。.!?]{1,160}?)\s+(?:project|workspace|folder)\b/iu.exec(clause);
      if (named && named[1].trim().toLowerCase() === hint.toLowerCase()) {
        locations.push(hint);
        if (/^\s*(?:or\b|或|还是)/iu.test(clause.slice(named[0].length))) locations.push("?");
      }
    }
  }
  return locations;
}

// "Inspect that project" can point back to the single location in the
// preceding missing-file condition. The condition alone selects nothing.
function referencedInspectionFolder(previous: string, sentence: string, hint: string) {
  if (!/^(?:please\s+)?(?:inspect|check|search|review|examine|audit)\s+(?:that|the same)\s+(?:project|folder|workspace)\b/iu.test(sentence) ||
      /\b(?:if|unless|once|when|after|instead|or|except|hypothetically)\b/iu.test(sentence)) return [];
  const condition = /^if\s+([^,，]+),\s*(?:(?:then|please|first)\s+)*(?:ask|tell) (?:me|us)\b/iu.exec(previous);
  if (!condition || previous.match(/\b(?:project|workspace|folder)\b/giu)?.length !== 1 ||
      previous.slice(condition[0].length).includes("\u0000") || !/\b(?:missing|absent|unavailable|cannot find|no)\b/iu.test(condition[1]) ||
      /\b(?:or|and|previous|earlier|example|instead)\b/iu.test(condition[1])) return [];
  const place = /\b((?:in|from|within)\s+(?:the\s+)?(?:project|folder|workspace)\s+\u0000\d+\u0000|(?:in|from|within)\s+[^,，]+?\s+(?:project|folder|workspace))$/iu.exec(condition[1]);
  return place ? inlineWorkingLocations(place[1],hint) : [];
}

// Read only the source of this assignment. A quoted project name can contain
// punctuation, and a quote containing a whole example cannot choose a folder.
type ProjectDeclaration = {kind:"named"; name:string} | {kind:"current" | "choose"};

export function declaredAssignmentProject(text: string, hint = "", evidence = ""): ProjectDeclaration | undefined {
  if (!text || text.includes("\u0000")) return;
  const opening = text.trim().replace(
    /^(?:(?:(?:原来(?:的)?|原先(?:的)?|旧的?)(?:事|问题|委托|任务)(?:先)?(?:放着|留着|搁置|保持原样)|我另有件事|另外|separately)[。.!；;，,]\s*)+/iu, "",
  );
  const heading = namedHeading.exec(opening);
  const source = opening.slice(heading?.[0].length ?? 0).trim().replace(leadingSeparateHeading, "");
  const body = source.replace(quotedBlocks, "\n");
  const { quotes, prose, original } = maskQuotes(body);
  const nameOf = (s: string) => {
    const mark = /^\u0000(\d+)\u0000$/u.exec(s.trim());
    return mark ? quotes[Number(mark[1])].slice(1, -1).trim() : original(s.trim());
  };
  const names = new Map<string, string>();
  let current = false;
  // An inferred label such as "project" is not evidence that the user named it.
  // Explicitly quoted names below are still recognized, including "Project".
  if (genericProjectLabel(hint)) hint = "";
  const excerpt = evidence.trim().replace(/[。.!！?？；;，,]+$/u, "").trim();
  const authored = (s: string) => s.replace(/\u0000(\d+)\u0000/gu, (_, n) =>
    quotes[Number(n)].slice(1, -1).trim().toLowerCase() === hint.toLowerCase() ? hint : "…");
  let excluded = !!hint && mentions(source, hint) && !mentions(body, hint);
  const sentences = prose.split(sentenceBreak).map(s => s.trim()).filter(Boolean);
  for (const [index,sentence] of sentences.entries()) {
    const locations = inlineWorkingLocations(sentence, hint);
    if (index && !locations.length) locations.push(...referencedInspectionFolder(sentences[index-1],sentence,hint));
    const words = authored(sentence);
    const at = hint ? words.toLowerCase().indexOf(hint.toLowerCase()) : -1;
    // A condition or a sample introducing the name governs it. “In this
    // project, inspect the examples” still chooses a real execution folder.
    const preceding = at < 0 ? words : words.slice(0, at);
    if (!locations.length && (conditionOrExample.test(preceding) || previousProject.test(preceding))) {
      if (hint && mentions(original(sentence), hint)) excluded = true;
      continue;
    }
    if (hint && hint !== "?" && at < 0 && mentions(original(sentence), hint)) excluded = true;
    const folder = /项目|目录|工作区|文件夹|\b(?:folder|workspace|project)\b/iu;
    const undecided = /(?:没(?:有)?|尚未|还未|并未)(?:决定|选|定下|指定)|待定|(?:稍后|待会儿?|之后)我?(?:再?选|告诉你)|(?:我要|我会|由我)自己选|\b(?:have not|haven't|haven’t|have yet to) (?:yet )?(?:choose|chosen|select(?:ed)?|decide(?:d)?|pick(?:ed)?)\b/iu;
    if (folder.test(sentence) && undecided.test(sentence)) return {kind:"choose"};
    const clause = sentence.replace(/^(?:(?:这个新任务|这[项份](?:新)?(?:委托|工作|任务)|这一次|本单|这单|这次|本次|本轮|当前的?|今天这份)(?:实际|明确)?|for (?:this|the current) (?:run|assignment|task|job|batch)(?: only)?[，,]?\s*)/iu, "").trim()
      .replace(/^(?:也|同样(?:也|地)?|also\b|likewise\b)[，,\s]*/iu, "");
    const change = /(?:^|[，,]\s*)(?:请|现在|本次|这次|暂时|临时)?(?:的?(?:工作|执行)?(?:项目|目录|工作区))?(?:改用|切换到|换用|instead use|switch to)\s*(?:the\s+)?(?:(?:项目|目录|工作区)\s*)?(.+)$/iu.exec(clause);
    if (change) {
      const destination = change[1].trim();
      const quoted = /^(\u0000\d+\u0000)(?=\s|[,，]|项目|目录|工作区|$)/u.exec(destination);
      const described = /^([^，,\u0000]+?)\s*(?:项目|目录|工作区|\s+(?:project|workspace|folder))(?=\s|[,，]|$)/iu.exec(destination);
      const name = quoted ? nameOf(quoted[1]) : described?.[1]?.trim() ??
        (destination.toLowerCase() === hint.toLowerCase() ? hint : "");
      if (/还没|尚未|\b(?:unnamed|unselected)\b/iu.test(name)) return {kind:"choose"};
      if (!name || name === "?" || name.length > 160 || (!quoted && genericProjectLabel(name))) return {kind:"choose"};
      names.clear();
      names.set(name.toLowerCase(), name);
      continue;
    }
    if (/(?:先别|不要|不在|不使用|别用).{0,30}(?:用|项目|目录)|\b(?:do not use|don't use)\b/iu.test(sentence)) {
      if (hint && mentions(original(sentence), hint)) excluded = true;
      continue;
    }
    if (locations.length) {
      for (const location of locations) {
        const name = nameOf(location);
        if (name && name.length <= 160) names.set(name.toLowerCase(), name);
      }
      continue;
    }
    const named = /^(?:please\s+)?(?:use|choose|select|work in)\s+(?:the\s+)?(?:project|workspace|folder)\s+(\u0000\d+\u0000)(?=\s|[,.:]|$)/iu.exec(clause)
      ?? /^(?:请|就)?(?:在|去|到|使用|用|指定使用|放到)\s*(\u0000\d+\u0000)\s*(?:这[个项]|那[个项])?(?:项目|工作区|目录)/u.exec(clause)
      ?? /^(?:请)?(?:在|使用|用|指定使用|放到)\s*(.+?)\s*(?:项目|工作区|目录)(?=[里内中，,]|核对|执行|整理|做|另建|新建|创建|另开|另起|$)/u.exec(clause)
      ?? /^(?:我(?:选择?|指定)的(?:执行|工作)?(?:项目|目录|工作区)(?:是|为)|(?:执行|工作|实际)?(?:项目|目录|工作区)(?:我(?:选择?|指定)|(?:选定|指定|定)(?:为|是)|是|为)|(?:请)?(?:用|使用|选择|指定使用|放到)(?:项目|目录|工作区))\s*(.+?)(?:[，,]|$)/u.exec(clause)
      ?? /^(?:the|my)\s+(?:(?:chosen|selected|working|execution)\s+)?(?:project|workspace|folder)(?:\s+for this (?:assignment|task|run))?\s+is\s+(\u0000\d+\u0000)(?=\s|[,.:]|$)/iu.exec(clause)
      ?? /^(?:please\s+)?(?:in|within|(?:work|run) in|use|using|select)\s+(?:the\s+)?(.+?)\s+(?:project|workspace|folder)(?=\s|[,.:]|$)/iu.exec(clause);
    const bare = named ? null : /^(?:请)?(?:使用|用)\s*(.+?)(?:[，,]|$)/u.exec(clause);
    const token = named?.[1] ?? bare?.[1] ?? "";
    const name = nameOf(token);
    if (genericProjectLabel(name) && !/^\u0000\d+\u0000$/u.test(token.trim())) {
      current = true;
      continue;
    }
    // An unqualified “use X” can refer to a tool or to input material.
    if (name && name.length <= 160 &&
      (named || (hint && name.toLowerCase() === hint.toLowerCase()))) {
      names.set(name.toLowerCase(), name);
      continue;
    }
    // The planner may identify a less familiar declaration. Accept its exact
    // sentence or clause only when the name belongs to the author's words.
    if (hint && hint !== "?" && excerpt) {
      const parts = [sentence, ...sentence.split(/[，,]/u)];
      const stated = parts.find(part => original(part).trim() === excerpt);
      if (!stated) continue;
      const selection = authored(stated);
      if (mentions(selection, hint) && (folder.test(selection) || /选择|本(?:单|次)用|\b(?:use|work in|choose|select)\b/iu.test(selection)))
        names.set(hint.toLowerCase(), hint);
    }
  }
  if (names.size === 1) return {kind:"named", name:[...names.values()][0]};
  if (names.size > 1 || excluded || (excerpt && hint && hint !== "?")) return {kind:"choose"};
  if (current) return {kind:"current"};
}

// Determine whether the user is asking us to retrieve actual logs. A pasted
// excerpt or a request to write a logging guide already has a different source.
const accountRecords = /(?:用户|账号|账户|客户|\b(?:user|account|customer)s?\b)\s*(?:account\s*)?(?:(?:的|昨天|今天|昨日|当天|最近|最新|本次)\s*)*(?:运行日志|执行日志|日志|运行记录|执行记录|(?:['’]s\s+)?(?:runtime records?|(?:runtime |execution )?logs?)\b)|\b(?:runtime records?|(?:runtime |execution )?logs?) (?:for|from|of) (?:the |this |that )?(?:user|account|customer)\b/iu;

function requestsProjectLogs(prose: string, accountOnly = false) {
  const request = prose.replace(/[\w.+-]+@[\w.-]+\.[\w-]+/gu," account ");
  return request.split(/[，,。；;！？!?\n]|\.(?=\s|$)/u).some(part => {
    const clause = part.trim();
    const log = /日志|(?:运行|执行)记录|\b(?:runtime records?|execution records?|logs?)\b/iu.exec(clause);
    if (!log) return false;
    const before = clause.slice(0,log.index), after = clause.slice(log.index + log[0].length);
    if (/附件|粘贴|贴出|贴的|下[列面]|以下|这[些段]|给[出的]|提供的|示例|样例|举例|教程|指南|模板|\b(?:tutorial|guide|template|attached|pasted|supplied|provided|following|these|sample|example)\b/iu.test(clause)) return false;
    if (/如何|怎么|是否|\b(?:how to|whether)\b/iu.test(accountOnly ? before : clause)) return false;
    if (/^\s*(?:的\s*)?(?:格式|模板|示例|规则|面板|页面|设计|文案|方案|指南|系统|模块|功能|配置|权限|开关|\b(?:format|template|dashboard|design|guide|settings|configuration|policy|viewer)\b)/iu.test(after)) return false;
    if (!/^(?:(?:请|麻烦|帮我|请你)\s*)*(?:调查|排查|核查|核对|分析|检查|查看|查阅|查询|查找|拉取|下载|检索|看看|看下|翻看|翻|查)|^(?:please\s+)?(?:investigate|inspect|review|check|search|retrieve|fetch|download|examine|look (?:at|up|through)|analy[sz]e)\b/iu.test(before)) return false;
    if (accountOnly) return accountRecords.test(clause) && !/分别|对比|\bcompare\b/iu.test(clause);
    return /用户|账号|账户|客户端|应用|服务端|服务器|系统|项目|线上|运行|当天|今天|昨日|昨天|\b(?:user|account|client|application|app|server|service|system|production|project|runtime|today|yesterday)\b/iu.test(clause) ||
      /\b[A-Z][\w-]*(?:'s|’s|\s*的)?\s*$/u.test(before.replace(/^(?:please\s+)?[A-Za-z]+\s+/iu,""));
  });
}

export function requestsAccountLogs(text: string) {
  // Quoted examples and email address fragments cannot establish the activity.
  return requestsProjectLogs(text.replace(quotedBlocks, " ").replace(quotedPassages, " "), true);
}

// A fresh commission that explicitly reads existing local records needs an
// owner even if the model leaves the project field blank.
export function readsLocalRecords(text: string) {
  const prose = text.replace(quotedBlocks, " ").replace(quotedPassages, " ")
    .replace(/(?:^|(?<=[。.!?！？；;\n]))\s*(?:(?:例句|示例)(?:是|为)?|(?:the )?(?:sample|example)(?: reads| says| is)?)\s*[:：]?\s*(?=[。.!?！？；;\n])/giu, "");
  if (/如果|假如|(?:不必|不需(?:要)?|不用|不要|别).{0,16}(?:读|查看|检查|查阅|本地)|\b(?:unless|if|don't|do not|no need to)\b/iu.test(prose)) return false;
  if (requestsProjectLogs(prose)) return true;
  const searchFiles = /(?:^|[。；;.!?])\s*(?:请)?(?:在|从)(?:现有|已有|本地|这个|当前)?(?:代码|软件)?(?:项目|工作区|工程|仓库)(?:目录)?(?:[中里内]的?|的)?(?:测试|源码|源代码)?文件(?:[里中内])?(?:定位|查找|搜索|检索|匹配)|^\s*(?:please )?(?:search|inspect|read) (?:the |our )?(?:existing |local )?(?:project|workspace|repository) (?:test )?(?:files|fixtures)\b/iu;
  if (searchFiles.test(prose)) return true;
  if (/(?:从|在)(?:本地|当前|已有|现有)?(?:项目|工程|工作区|仓库)(?:目录)?[内中里](?:实际)?(?:读取|查阅|核对|检查)(?:上|下|新|这)(?:一?[个份])?批(?:次)?(?:的)?(?:记录|清单|文件|日志)/u.test(prose)) return true;
  if (/示例|例句|\bfor example\b/iu.test(prose)) return false;
  if (/(?:从|读取|核查|查阅|查看|打开|检查)(?:原有的?|已有的?|现有的?)?本地(?:的)?(?:清单|日志|记录|文件|台账|账本|表格)|\b(?:check|inspect|read|open|consult|verify)\s+(?:the |an? )?(?:original |existing |actual )?local\s+(?:[\p{L}-]+\s+){0,3}(?:files?|logs?|ledger|records?|manifest|inventory)\b/iu.test(prose)) return true;
  // A remaining folder selection matters when existing project files are
  // the source, including when their name was omitted from the model summary.
  const pieces = prose.split(/[。；;！？!?，,\n]|\.(?=\s|$)|\band\s+(?=(?:save|write|export|store|place|put)\b)/iu);
  return pieces.some(clause =>
    /(?:从|拿|根据|依据|读取?|查看|检查|查阅)(?:本地|现有|已有|这个|该)?(?:项目|工作区|工程|仓库)(?:目录)?(?:[里内中]的?|的)?(?:原始|原有)?(?:文件|资料|日志|记录|清单)|(?:去|到|在)(?:本地|现有|已有)?(?:项目|工作区|工程|仓库)(?:[里内中])?(?:读取?|查看?|检查|查阅|找)(?:原始|原有)?(?:文件|资料|日志|记录|清单)|在(?:本地|现有|已有)?(?:项目|工作区|工程|仓库)(?:[里内中]的?|的)?(?:文件|资料|日志|记录|清单)[里内中].{0,12}(?:核实|核对|查验|找|查看|检索|统计|检查|核查)/u.test(clause) ||
    /\b(?:inspect|check|read|review|consult|search|verify|reconcile|audit)\b(?:(?!\b(?:save|write|export|store|output)\b).){0,160}\b(?:in|from|against|using|within) (?:the |its |our )?(?:local |existing )?(?:project|workspace|repository) (?:files|records|logs)\b/iu.test(clause));
}


export function requestsNextRecordBatch(text: string) {
  const prose = text.replace(quotedBlocks," ").replace(quotedPassages," ");
  if (/[?？]|如果|假如|先别|不要|仅讨论|只讨论|怎么|如何|进度|举例|示例|复述|\b(?:if|unless|whether|would|could|might|example|discuss|explain|status|do not|don't|hold|wait)\b/iu.test(prose)) return false;
  const batch = /(?:下(?:一[个份]?)?|新一?)批(?:次)?|\b(?:next|new|following) (?:batch|lot)\b/iu;
  const directive = /(?:^|[。；;.!！]\s*)(?:(?:请|麻烦)(?:帮我)?)?(?:从[^。；;!?！？]{0,35})?(?:核对|核查|查验|检查|清点|统计|读取)|^\s*(?:please\s+)?(?:inspect|verify|audit|check|read|reconcile|review)\b/iu;
  return batch.test(prose) && directive.test(prose) && (readsLocalRecords(text) || /\blocal (?:project|workspace|repository) (?:files|records|logs)\b/iu.test(prose));
}
