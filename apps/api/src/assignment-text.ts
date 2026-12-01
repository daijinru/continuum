export const quotedPassages = /“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|(?<![\p{L}\d])'[^'\n]+'(?![\p{L}\d])/gu;
export const quotedBlocks = /(`{3,}|~{3,})[\s\S]*?(?:\1|$)|(?:^|(?<=\n))[ \t]*>[^\r\n]*/gu;

// Search strings and examples can name an unrelated product. Keep quoted
// product names in ordinary instructions, but remove material explicitly supplied as text.
export function memoryEvidence(text: string) {
  const prose = text.replace(quotedBlocks, "…");
  const introducesLiteral = /(?:示例(?:字符串|文字|文本|代码|标题)?|例句|原文|字样|样例|测试字符串|(?:查找|搜索|检索|定位|匹配)(?:文本|字符串)|\b(?:(?:the |a )?(?:sample|example|literal|quoted|placeholder)(?: (?:string|text|value|title|code|phrase))?|search (?:term|string)|exact (?:string|text)))\s*(?:是|为|是这样的|reads|says|is)?[：:\s]*$/iu;
  return prose.replace(quotedPassages, (quote, at: number) =>
    introducesLiteral.test(prose.slice(Math.max(0, at - 120), at)) ? "…" : quote);
}
