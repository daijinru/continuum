import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSpreadsheet } from "lucide-react";
import { Action } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { readTable } from "../../../packages/contracts/src/table-data.ts";
import { saveCopy } from "./save-copy.ts";
import "./office-export.css";
import "./office-preview.css";

type Source = { name: string; read: () => Promise<Blob> };
type Preview = { rows: string[][]; columns: number[] };
export function ExcelExport({ name, read }: Source) {
  const [preview, setPreview] = useState<Preview>();
  async function load() {
    const text = await (await read()).text();
    const { numericCell } = await import("./excel-output.ts");
    const rows = readTable(text, /\.tsv$/i.test(name) ? "\t" : ",");
    if (
      !rows ||
      rows.length * rows[0].length > 32000 ||
      rows[0].length > 16384 ||
      rows.some((row) => row.some((cell) => cell.length > 32767))
    ) {
      throw Error(
        msg(
          "This table exceeds the Excel export limits. Download the original instead.",
        ),
      );
    }
    const values = rows.slice(1);
    const columns = rows[0].flatMap((_, j) =>
      values.some((row) => row[j]) &&
      values.every((row) => !row[j] || numericCell(row[j]))
        ? [j]
        : [],
    );
    setPreview({ rows, columns });
  }
  return (
    <>
      <Action
        className="delivery-download"
        label={msg("Save {0} as Excel", name)}
        run={load}
      >
        <FileSpreadsheet size={14} aria-hidden="true" />
        Excel
      </Action>
      {preview &&
        createPortal(
          <ExportOptions
            name={name}
            read={read}
            {...preview}
            close={() => setPreview(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function ExportOptions({
  name,
  read,
  rows,
  columns,
  close,
}: Source & Preview & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(new Set<number>());
  const [saving, busy] = useState(false);
  const [error, fail] = useState("");
  const target = name.replace(/\.(csv|tsv)$/i, ".xlsx");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const save = async () => {
    busy(true);
    fail("");
    try {
      const { workbook } = await import("./excel-output.ts");
      const data = await workbook(rows, selected);
      // A preview may remain open for a long time. Check the source and grant
      // again before releasing the converted copy.
      await read();
      if (!dialog.current?.open) return;
      saveCopy(data, target);
      close();
    } catch (err) {
      busy(false);
      fail((err as Error).message || msg("Could not create the Excel file."));
    }
  };
  return (
    <dialog
      className="office-preview excel-export"
      aria-label={msg("Save as Excel")}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <header>
        <FileSpreadsheet size={20} />
        <strong>{target}</strong>
      </header>
      <p>
        {msg(
          "{0} rows, {1} columns. The first row is pinned for filtering. Previewing the first rows.",
          rows.length,
          rows[0].length,
        )}
      </p>
      <div className="sample-grid" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {rows[0].map((v, i) => (
                <th key={i}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1, 5).map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {msg(
          "Values stay as text unless you select a numeric column. Formula-like text stays literal.",
        )}
      </p>
      {!!columns.length && (
        <fieldset disabled={saving}>
          <legend>{msg("Save as numbers")}</legend>
          {columns.map((j) => (
            <label key={j}>
              <input
                type="checkbox"
                checked={selected.has(j)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(j);
                  else next.delete(j);
                  select(next);
                }}
              />
              {j + 1} · {rows[0][j]}
            </label>
          ))}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={saving} type="button" onClick={close}>
          {msg("Cancel")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={saving}
          onClick={save}
        >
          {msg("Download Excel")}
        </button>
      </footer>
    </dialog>
  );
}
