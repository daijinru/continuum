import type { Root } from "mdast";
import { SKIP, visit } from "unist-util-visit";

// Assignment images may belong to a private issue tracker. Let the reader
// open the original in their browser, including reference-style images.
export function remarkImageLinks(options: { fallback: string }) {
  return (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (node.type === "link" || node.type === "linkReference") return SKIP;
      if (!parent || index === undefined || (node.type !== "image" && node.type !== "imageReference")) return;
      const children = [{ type: "text" as const, value: node.alt || options.fallback }];
      parent.children[index] = node.type === "image"
        ? { type: "link", url: node.url, children }
        : { type: "linkReference", identifier: node.identifier, referenceType: "full", children };
      return SKIP;
    });
  };
}
