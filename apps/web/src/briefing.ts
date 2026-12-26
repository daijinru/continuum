import {
  parseMarkdown,
  type MarkdownNode,
} from "../../../packages/contracts/src/parse-message-files.ts";

export type Section = { heading: string; points: string[] };

// Accept a narrow outline. Do not silently drop a table, a deleted
// qualification, an image or a nested step from a reviewed document.
function plain(nodes: MarkdownNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
        case "inlineCode":
          return n.value;
        case "strong":
        case "emphasis":
        case "link":
          return plain(n.children);
        case "break":
          return " ";
        default:
          throw Error();
      }
    })
    .join("");
}
function caption(nodes: MarkdownNode[]) {
  const value = plain(nodes)
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  if (
    !value ||
    value.length > 512 ||
    /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/.test(value)
  )
    throw Error();
  return value;
}
export function outline(text: string) {
  const sections: Section[] = [];
  for (const node of parseMarkdown(text).children) {
    if (node.type === "heading" && node.depth === (sections.length ? 2 : 1)) {
      sections.push({ heading: caption(node.children), points: [] });
      continue;
    }
    const section = sections.at(-1);
    if (!section) throw Error();
    if (node.type === "paragraph") section.points.push(caption(node.children));
    else if (node.type === "list" && sections.length > 1) {
      for (const [index, item] of node.children.entries()) {
        const child = item.children[0];
        if (
          item.children.length !== 1 ||
          child.type !== "paragraph" ||
          item.checked != null
        )
          throw Error();
        const prefix = node.ordered
          ? String((node.start ?? 1) + index) + ". "
          : "";
        section.points.push(prefix + caption(child.children));
      }
    } else throw Error();
  }
  if (sections.length < 2 || sections[0].points.length > 1) throw Error();
  const slides = [sections[0]];
  for (const { heading, points } of sections.slice(1)) {
    if (!points.length) throw Error();
    // Balance continuation pages instead of stranding a single last item.
    const step = Math.ceil(points.length / Math.ceil(points.length / 4));
    for (let i = 0; i < points.length; i += step)
      slides.push({ heading, points: points.slice(i, i + step) });
  }
  if (slides.length > 24) throw Error();
  return slides;
}
