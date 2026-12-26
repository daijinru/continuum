import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSpreadsheet, FileText, Presentation } from "lucide-react";
import type { openPdf } from "./pdf-text.ts";
import type { OfficeLines, openOffice } from "./office-text.ts";
import { maxSourceBytes } from "./AssignmentDocuments.tsx";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { msg, locale } from "./i18n.ts";
import "./office-preview.css";

type Choice = {
  name: string;
  book: Awaited<ReturnType<typeof openOffice | typeof openPdf>>;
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
    const slides = /\.pptx$/i.test(file.name);
    const pdf = /\.pdf$/i.test(file.name);
    if (file.size > maxSourceBytes(file.name))
      throw Error(
        msg(
          pdf
            ? "Choose a PDF up to 10 MB."
            : slides
              ? "Choose a PowerPoint file up to 5 MB."
              : "Choose a Word or Excel file up to 5 MB.",
        ),
      );
    const open = pdf
      ? (await import("./pdf-text.ts")).openPdf
      : (await import("./office-text.ts")).openOffice;
    const book = await open(file).catch(() => {
      throw Error(
        msg(
          pdf
            ? "Cannot read {0}. Choose an unencrypted PDF with selectable text."
            : slides
              ? "Cannot read {0}. Choose an unencrypted PPTX file."
              : "Cannot read {0}. Use an unencrypted XLSX or DOCX file.",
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
      // Persist the selection as soon as the dialog closes. PDF worker
      // shutdown can outlive a quick reload or the next file selection.
      if (pdf) void book.close().catch(() => {});
      else await book.close();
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
  const slides = "slides" in book;
  const paged = "pages" in book ? book : undefined;
  const max = paged?.pages ?? data?.lines.at(-1)?.index ?? 1;
  const valid =
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start > 0 &&
    end <= max &&
    start <= end;
  const pageError = paged && (!valid || end - start >= 16);
  const firstPage = paged ? start : 0,
    lastPage = paged ? end : 0;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    setData(undefined);
    if (pageError) return;
    const load = async () => {
      try {
        const result = paged
          ? await paged.read(firstPage, lastPage, signal)
          : await book.read(sheet);
        if (signal.aborted) return;
        setData(result);
        if (!paged) {
          from(result.lines.at(0)?.index ?? 1);
          to(result.lines.at(-1)?.index ?? 1);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [book, sheet, paged, firstPage, lastPage, pageError]);
  const lines =
    data?.lines.filter(
      (line) => valid && line.index >= start && line.index <= end,
    ) ?? [];
  const text = lines.some((l) => l.text)
    ? [
        paged
          ? msg(
              slides ? "PowerPoint · slides {0}–{1}" : "PDF · pages {0}–{1}",
              start,
              end,
            )
          : excel
            ? msg(
                "Worksheet {0} · rows {1}–{2}",
                JSON.stringify(data?.sheet),
                start,
                end,
              )
            : msg("Word · paragraphs {0}–{1}", start, end),
        ...lines.map((l) =>
          paged
            ? msg("Page {0}", l.index) +
              "\n" +
              (l.hidden
                ? msg("[Hidden slide skipped]")
                : l.text || msg("[No extractable text]"))
            : excel
              ? l.text
              : "¶" + l.index + " " + l.text,
        ),
      ].join("\n")
    : "";
  const bytes = new TextEncoder().encode(text).length;
  const size = (n: number) => n.toLocaleString(locale()) + " B";
  const issue = pageError
    ? msg("Choose a valid range of up to 16 pages.")
    : failed
      ? msg(
          paged
            ? slides
              ? "These slides are too large or could not be read. Try a smaller selection."
              : "These PDF pages are too large or could not be read. Try a smaller selection."
            : "This selection could not be read.",
        )
      : !data
        ? msg("Reading attachments…")
        : !text || !usableText(text)
          ? msg(
              paged
                ? slides
                  ? "No visible text was found. Choose another slide range."
                  : "No text could be extracted. Scanned pages require OCR first."
                : "Choose a range with readable text.",
            )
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
        {slides ? (
          <Presentation size={20} />
        ) : excel ? (
          <FileSpreadsheet size={20} />
        ) : (
          <FileText size={20} />
        )}
        <strong>{name}</strong>
      </header>
      <p>
        {paged
          ? msg(
              slides
                ? "{0} slides. Choose up to 16 consecutive slides. Check text and tables in the preview. Hidden slides, notes, images and charts are omitted."
                : "{0} pages. Choose up to 16 consecutive pages. Check reading order and tables in the preview. Images are omitted.",
              paged.pages,
            )
          : excel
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
          {msg(paged ? "First page" : excel ? "First row" : "First paragraph")}
          <input
            type="number"
            min={1}
            max={max}
            value={start || ""}
            onChange={(e) => {
              if (paged) setData(undefined);
              from(Number(e.target.value));
            }}
          />
        </label>
        <label>
          {msg(paged ? "Last page" : excel ? "Last row" : "Last paragraph")}
          <input
            type="number"
            min={1}
            max={max}
            value={end || ""}
            onChange={(e) => {
              if (paged) setData(undefined);
              to(Number(e.target.value));
            }}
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
