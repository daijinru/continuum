import React, { useRef } from "react";
import type { ExtraProps } from "react-markdown";
import { Check, Copy } from "lucide-react";
import { msg } from "./i18n.ts";
import { useCopyFeedback } from "./useCopyFeedback.ts";

export function MarkdownCode({
  node,
  children,
}: ExtraProps & { children?: React.ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const { copy, feedback, status } = useCopyFeedback();
  const code = node?.children[0];
  if (
    code?.type !== "element" ||
    code.tagName !== "code" ||
    !code.children.length
  )
    return <pre>{children}</pre>;
  const classes = code.properties.className;
  const language = Array.isArray(classes)
    ? classes
        .map(String)
        .find((name) => name.startsWith("language-"))
        ?.slice(9)
    : undefined;

  return (
    <div className="markdown-code">
      <div className="code-actions">
        <small>{language || msg("Code")}</small>
        <span role="status">{status}</span>
        <button
          type="button"
          onClick={() => {
            // Markdown adds one newline at the end of the code element.
            // Removing only that newline preserves real indentation and blanks.
            const value = pre.current?.textContent;
            if (value) void copy("code", value.replace(/\n$/, ""));
          }}
        >
          {feedback === "code" ? <Check size={14} /> : <Copy size={14} />}
          {msg("Copy code")}
        </button>
      </div>
      <pre ref={pre} tabIndex={0}>
        {children}
      </pre>
    </div>
  );
}
