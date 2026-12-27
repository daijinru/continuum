// Only infer file instructions from ordinary imperative prose. Callers still
// parse their explicit labels and enforce the relevant workspace permissions.
export const uncertainRequest =
  /(?:不要|不用|无需|禁止|不必|能否|是否|不想|请勿|(?<!分)别|do not|don't|never|without|[?？])/iu;

export function* requestLines(text: string) {
  let fence = "";
  let example = false;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(```+|~~~+)(.*)$/u.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
    }
    const commands: string[] = [];
    if (!fence && !marker) {
      if (!line.trim()) example = false;
      if (/[：:]\s*$/u.test(line))
        example =
          uncertainRequest.test(line) ||
          /示例|举例|例如|假设|原文|引用/u.test(line);
      if (!example && !/^\s*>|^(?: {4}|\t)/u.test(line)) {
        for (const sentence of line.split(/[。；;]/u))
          if (!/可以吗|示例|举例|例如|假设/u.test(sentence))
            commands.push(sentence);
      }
    }
    yield { line, commands };
  }
}
