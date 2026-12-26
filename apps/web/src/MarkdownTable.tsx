import React, { useRef } from "react";
import { useCopyFeedback } from "./useCopyFeedback.ts";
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
  const { copy, feedback, status } = useCopyFeedback();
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
            onClick={() => copy("markdown", source)}
            aria-label={msg("Copy table as Markdown")}
            title={msg("Copy table as Markdown")}
          >
            {feedback === "markdown" ? <Check size={14} /> : <Copy size={14} />}
            Markdown
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            table.current && copy("sheet", spreadsheetText(table.current))
          }
          aria-label={msg("Copy table for a spreadsheet")}
          title={msg("Copy table for a spreadsheet")}
        >
          {feedback === "sheet" ? <Check size={14} /> : <Table2 size={14} />}
          {msg("Spreadsheet")}
        </button>
        <span role="status">{status}</span>
      </div>
    </div>
  );
}
