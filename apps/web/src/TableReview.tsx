import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TableChart } from "./TableChart.tsx";
import { ChartBar, Table2 } from "lucide-react";
import {
  readTable,
  writeTable,
} from "../../../packages/contracts/src/table-data.ts";
import {
  documentBytes,
  supportedDocument,
} from "../../../packages/contracts/src/assignment-documents.ts";
import { AddToDraft, type DeliveredDocument } from "./AssignmentDocuments.tsx";
import { Action } from "./lib.tsx";
import { msg } from "./i18n.ts";
import "./office-export.css";
import "./office-preview.css";

const pageSize = 12;
export function TableReview({ name, read }: DeliveredDocument) {
  const [rows, show] = useState<string[][]>();
  const separator = /\.tsv$/i.test(name) ? "\t" : ",";
  const open = async () => {
    const data = readTable(await (await read()).text(), separator);
    if (!data || data[0].length > 128 || data[0].length * data.length > 32000)
      throw Error(
        msg(
          "Preview supports up to 128 columns and 32,000 cells. Download the original to inspect it.",
        ),
      );
    show(data);
  };
  return (
    <>
      <Action
        className="delivery-download"
        label={msg("View and filter {0}", name)}
        run={open}
      >
        <Table2 size={14} aria-hidden="true" />
        {msg("View table")}
      </Action>
      {rows &&
        createPortal(
          <Rows
            name={name}
            read={read}
            separator={separator}
            rows={rows}
            close={() => show(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function Rows({
  name,
  read,
  rows,
  separator,
  close,
}: DeliveredDocument & {
  rows: string[][];
  separator: "\t" | ",";
  close: () => void;
}) {
  const add = React.useContext(AddToDraft);
  const dialog = useRef<HTMLDialogElement>(null);
  const [chart, showChart] = useState(false);
  const [column, select] = useState(-1);
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [exact, match] = useState(false);
  const [saving, busy] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [header, ...body] = rows;
  const [included, choose] = useState(() => header.map(() => true));
  const columns = header.map((_, i) => i).filter((i) => included[i]);
  // Filters may depend on fields the next team should never receive.
  // Project only after matching, and use this same view for export.
  const needle = query.toLowerCase();
  const matches = body.filter(
    (row) =>
      !needle ||
      row.some(
        (value, i) =>
          (column < 0 || i === column) &&
          (exact
            ? value.toLowerCase() === needle
            : value.toLowerCase().includes(needle)),
      ),
  );
  const selectCells = (row: string[]) => columns.map((i) => row[i]);
  const selectedHeader = selectCells(header);
  const visible = matches.map(selectCells);
  const start = page * pageSize;
  const pageRows = visible.slice(start, start + pageSize);
  const target = name.replace(/\.(csv|tsv)$/i, "-filtered.$1");
  const selection = new Blob([
    writeTable([selectedHeader, ...visible], separator),
  ]);
  const tooBig = selection.size > documentBytes;
  const save = async () => {
    if (!add || !columns.length || !matches.length || tooBig) return;
    busy(true);
    fail("");
    try {
      // This second read verifies the original receipt and access after filtering.
      await read();
      if (!dialog.current?.open) return;
      await add({ name: target, read: async () => selection });
      close();
    } catch (e) {
      fail((e as Error).message);
      busy(false);
    }
  };
  return (
    <dialog
      className="office-preview excel-export table-review"
      aria-label={msg("View table")}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <header>
        <Table2 size={18} aria-hidden="true" />
        <strong>{name}</strong>
        {columns.length >= 2 && (
          <button
            type="button"
            disabled={saving}
            aria-pressed={chart}
            onClick={() => showChart(!chart)}
          >
            {chart ? (
              <Table2 size={16} aria-hidden="true" />
            ) : (
              <ChartBar size={16} aria-hidden="true" />
            )}{" "}
            {chart ? msg("Back to table") : msg("Show chart")}
          </button>
        )}
      </header>
      <div className="office-selection">
        <label>
          {msg("Filter column")}
          <select
            value={column}
            disabled={saving}
            onChange={(e) => {
              select(+e.target.value);
              go(0);
            }}
          >
            <option value="-1">{msg("All columns")}</option>
            {header.map((h, i) => (
              <option key={i} value={i}>
                {i + 1} · {h}
              </option>
            ))}
          </select>
        </label>
        <label>
          {msg("Search table")}
          <input
            type="search"
            value={query}
            disabled={saving}
            onChange={(e) => {
              search(e.target.value);
              go(0);
            }}
          />
        </label>
      </div>
      <div className="office-size">
        <label>
          <input
            type="checkbox"
            checked={exact}
            disabled={saving}
            onChange={(e) => {
              match(e.target.checked);
              go(0);
            }}
          />
          {msg("Match entire cell")}
        </label>
        <span role="status">
          {msg("{0} of {1} rows match", matches.length, body.length)}
        </span>
      </div>
      {chart ? (
        <TableChart
          close={close}
          name={name}
          read={read}
          saving={saving}
          busy={busy}
          header={selectedHeader}
          rows={visible}
          total={body.length}
        />
      ) : (
        <>
          {add && header.length > 1 && (
            <details className="handoff-columns">
              <summary>
                {msg(
                  "Choose columns · {0} of {1} selected",
                  columns.length,
                  header.length,
                )}
              </summary>
              <fieldset disabled={saving}>
                <legend>{msg("Columns for the draft and chart")}</legend>
                <div>
                  <button
                    type="button"
                    onClick={() => choose(header.map(() => true))}
                  >
                    {msg("Select all")}
                  </button>
                  <button
                    type="button"
                    onClick={() => choose(header.map(() => false))}
                  >
                    {msg("Clear selection")}
                  </button>
                </div>
                {header.map((h, i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      checked={included[i]}
                      onChange={() =>
                        choose((prev) =>
                          prev.map((checked, j) =>
                            j === i ? !checked : checked,
                          ),
                        )
                      }
                    />
                    <span>
                      {i + 1} · {h}
                    </span>
                  </label>
                ))}
              </fieldset>
            </details>
          )}
          {!columns.length ? (
            <p>{msg("Select at least one column to continue.")}</p>
          ) : (
            <div
              key={page + "-" + columns.join("-")}
              className="sample-grid"
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    {selectedHeader.map((h, i) => (
                      <th key={i} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <td key={j}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!!columns.length && matches.length > pageSize && (
            <div className="office-size">
              <button
                type="button"
                onClick={() => go(page - 1)}
                disabled={saving || !page}
              >
                {msg("Previous page")}
              </button>
              <span>
                {start + 1}–{start + pageRows.length} / {matches.length}
              </span>
              <button
                type="button"
                onClick={() => go(page + 1)}
                disabled={saving || start + pageSize >= matches.length}
              >
                {msg("Next page")}
              </button>
            </div>
          )}
        </>
      )}
      {add && !chart && !!columns.length && !!matches.length && (
        <p>
          {tooBig
            ? msg("Filter to 48 KB or less to add rows.")
            : msg(
                "{0} will include the header and matching rows across all pages.",
                target,
              )}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!chart && (
        <footer>
          <button type="button" disabled={saving} onClick={close}>
            {msg("Close")}
          </button>
          {add && supportedDocument(target) && (
            <button
              type="button"
              className="primary"
              disabled={saving || !columns.length || !matches.length || tooBig}
              onClick={save}
            >
              {msg("Add {0} rows to draft", matches.length)}
            </button>
          )}
        </footer>
      )}
    </dialog>
  );
}
