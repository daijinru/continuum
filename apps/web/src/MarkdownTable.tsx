import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Table2 } from "lucide-react";
import { msg } from "./i18n.ts";

function spreadsheetText(table: HTMLTableElement) {
  // Work from parsed cells so escaped pipes, links and empty cells retain
  // their columns. A spreadsheet should treat formula-like labels as text.
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => {
      const text = (cell.textContent ?? "").replace(/[\t\r\n]+/g, " ").trim();
      if (/^[=+@-]/.test(text) && !/^[+-]?\d+(?:\.\d+)?%?$/.test(text))
        return "'" + text;
      return text;
    }).join("\t"),
  ).join("\n");
}

export function MarkdownTable({
  source,
  children,
}: {
  source?: string;
  children: React.ReactNode;
}) {
  const table = useRef<HTMLTableElement>(null);
  const [feedback, set] = useState<"markdown" | "sheet" | "error">();
  useEffect(() => {
    if (!feedback || feedback === "error") return;
    const id = setTimeout(() => set(undefined), 3000);
    return () => clearTimeout(id);
  }, [feedback]);

  async function copy(format: "markdown" | "sheet") {
    if (!table.current) return;
    const value =
      format === "markdown" ? source : spreadsheetText(table.current);
    if (value === undefined) return;
    try {
      await navigator.clipboard.writeText(value);
      set(format);
    } catch {
      set("error");
    }
  }

  return (
    <div className="markdown-table">
      <div className="table-scroll">
        <table ref={table}>{children}</table>
      </div>
      <div className="table-copy" role="group" aria-label={msg("Copy table")}>
        <small aria-hidden="true">{msg("Copy")}</small>
        {source && (
          <button
            type="button"
            onClick={() => copy("markdown")}
            aria-label={msg("Copy table as Markdown")}
            title={msg("Copy table as Markdown")}
          >
            {feedback === "markdown" ? <Check size={14} /> : <Copy size={14} />}
            Markdown
          </button>
        )}
        <button
          type="button"
          onClick={() => copy("sheet")}
          aria-label={msg("Copy table for a spreadsheet")}
          title={msg("Copy table for a spreadsheet")}
        >
          {feedback === "sheet" ? <Check size={14} /> : <Table2 size={14} />}
          {msg("Spreadsheet")}
        </button>
        <span role="status">
          {feedback === "error"
            ? msg("Copy failed. Check clipboard access and try again.")
            : feedback
              ? msg("Copied")
              : ""}
        </span>
      </div>
    </div>
  );
}
