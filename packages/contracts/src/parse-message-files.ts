import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { markMessageFiles } from "./message-files.ts";

export type { RootContent as MarkdownNode } from "mdast";
export { documentFile } from "./message-files.ts";
const markdown = unified().use(remarkParse).use(remarkGfm);
export function parseMarkdown(text: string) {
  return markdown.parse(text);
}
export function parseMessageFilePaths(text: string) {
  const files = new Set<string>();
  markMessageFiles(parseMarkdown(text), files);
  return files;
}
