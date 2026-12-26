import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSpreadsheet, FileText } from "lucide-react";
import type { OfficeLines, openOffice } from "./office-text.ts";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { msg, locale } from "./i18n.ts";
import "./office-preview.css";

type Choice = {
  name: string;
  book: Awaited<ReturnType<typeof openOffice>>;
  remaining: number;
  resolve: (result?: string) => void;
};
export function useOfficePreview() {
  const [choice, setChoice] = useState<Choice>();
  const cancel = useRef<Choice["resolve"] | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancel.current?.();
    };
  }, []);
  async function choose(file: File, remaining: number) {
    if (file.size > 5 * 1024 * 1024)
      throw Error(msg("Choose a Word or Excel file up to 5 MB."));
    const office = await import("./office-text.ts");
    const book = await office.openOffice(file).catch(() => {
      throw Error(
        msg(
          "Cannot read {0}. Use an unencrypted XLSX or DOCX file.",
          file.name,
        ),
      );
    });
    try {
      if (!alive.current) return;
      return await new Promise<string | undefined>((resolve) => {
        cancel.current = resolve;
        setChoice({ name: file.name, book, remaining, resolve });
      });
    } finally {
      cancel.current = undefined;
      await book.close();
    }
  }
  return {
    choose,
    dialog:
      choice &&
      createPortal(
        <OfficePreview
          choice={choice}
          close={(result) => {
            setChoice(undefined);
            choice.resolve(result);
          }}
        />,
        document.body,
      ),
  };
}

function OfficePreview({
  choice,
  close,
}: {
  choice: Choice;
  close: (result?: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { book, name, remaining } = choice;
  const sheets = book.sheets;
  const excel = sheets.length > 0;
  const [sheet, select] = useState(0);
  const [data, setData] = useState<OfficeLines>();
  const [failed, setFailed] = useState(false);
  const [start, from] = useState(1),
    [end, to] = useState(1);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => {
      node.close();
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    setFailed(false);
    setData(undefined);
    void book.read(sheet).then(
      (lines) => {
        if (disposed) return;
        setData(lines);
        from(lines.lines.at(0)?.index ?? 1);
        to(lines.lines.at(-1)?.index ?? 1);
      },
      () => {
        if (!disposed) setFailed(true);
      },
    );
    return () => {
      disposed = true;
    };
  }, [book, sheet]);
  const max = data?.lines.at(-1)?.index ?? 1;
  const valid =
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start > 0 &&
    end <= max &&
    start <= end;
  const lines =
    data?.lines.filter(
      (line) => valid && line.index >= start && line.index <= end,
    ) ?? [];
  const text = lines.length
    ? [
        excel
          ? msg(
              "Worksheet {0} · rows {1}–{2}",
              JSON.stringify(data?.sheet),
              start,
              end,
            )
          : msg("Word · paragraphs {0}–{1}", start, end),
        ...lines.map((l) => (excel ? l.text : "¶" + l.index + " " + l.text)),
      ].join("\n")
    : "";
  const bytes = new TextEncoder().encode(text).length;
  const size = (n: number) => n.toLocaleString(locale()) + " B";
  const issue = failed
    ? msg("This selection could not be read.")
    : !data
      ? msg("Reading attachments…")
      : !text || !usableText(text)
        ? msg("Choose a range with readable text.")
        : bytes > remaining
          ? msg("The selection is too large. Choose a smaller range.")
          : undefined;
  return (
    <dialog
      className="office-preview"
      aria-label={msg("Preview task material")}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        {excel ? <FileSpreadsheet size={20} /> : <FileText size={20} />}
        <strong>{name}</strong>
      </header>
      <p>
        {excel
          ? msg(
              "Select a visible sheet. Values use the saved data, without formatting or recalculation.",
            )
          : msg(
              "Select paragraphs from the document body. Images, headers and footers are omitted.",
            )}
      </p>
      <div className="office-selection">
        {excel && (
          <label>
            {msg("Worksheet")}
            <select
              value={sheet}
              onChange={(e) => {
                select(Number(e.target.value));
                setData(undefined);
              }}
            >
              {sheets.map((name, i) => (
                <option key={i} value={i}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {msg(excel ? "First row" : "First paragraph")}
          <input
            type="number"
            min={1}
            max={max}
            value={start || ""}
            onChange={(e) => from(Number(e.target.value))}
          />
        </label>
        <label>
          {msg(excel ? "Last row" : "Last paragraph")}
          <input
            type="number"
            min={1}
            max={max}
            value={end || ""}
            onChange={(e) => to(Number(e.target.value))}
          />
        </label>
      </div>
      <pre dir="auto">{bytes <= remaining ? text : ""}</pre>
      <div className="office-size" role="status">
        {issue ?? msg("Only the text above will be attached.")}{" "}
        <span>
          {size(bytes)} / {size(remaining)}
        </span>
      </div>
      <footer>
        <button type="button" onClick={() => close()}>
          {msg("Cancel")}
        </button>
        <button
          className="primary"
          type="button"
          disabled={!!issue}
          onClick={() => close(text)}
        >
          {msg("Attach selection")}
        </button>
      </footer>
    </dialog>
  );
}
