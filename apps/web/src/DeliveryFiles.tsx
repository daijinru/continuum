import React from "react";
import { AddToDraft, maxSourceBytes } from "./AssignmentDocuments.tsx";
import { supportedDocument } from "../../../packages/contracts/src/assignment-documents.ts";
import {
  CircleCheck,
  CircleAlert,
  Download,
  FileArchive,
  FileText,
  Paperclip,
} from "lucide-react";
import { DocumentRevision } from "./DocumentRevision.tsx";
import type { DeliveryCheck, FileRevision } from "../../../packages/contracts/src/outputs.ts";
import { msg, locale } from "./i18n.ts";
import { Action, api, Modal, useApp } from "./lib.tsx";
import { useRowState } from "./chat-row-state.ts";
import { PowerPointExport } from "./PowerPointExport.tsx";
import { CalendarExport } from "./CalendarExport.tsx";
import { TableReview } from "./TableReview.tsx";
import { ExcelExport } from "./ExcelExport.tsx";
import { saveWord } from "./word-export.ts";
import { saveCopy } from "./save-copy.ts";
import { Markdown } from "./Markdown.tsx";
import "./delivery-files.css";
const labels = {
  replaced: "Changed during review or repair. Check the current file.",
  broken: "Check the file content",
  updated: "New or modified",
  unchanged: "Unchanged since start",
  empty: "Empty file",
  unavailable: "Missing or inaccessible",
  invalid: "Check the project-relative path and access",
  limit: "Only the first eight requested files were checked",
} as const;
const formats = {
  metadata: "Metadata only",
  text: "Readable text",
  json: "Valid JSON syntax",
  table: "Consistent columns",
  blank: "Blank text",
  "bad-text": "Unreadable UTF-8 text",
  "bad-json": "Invalid JSON syntax",
  "extra-blank": "Remove blank lines between entries.",
  "wrong-heading": "Use the exact first line requested for this file.",
  "wrong-header": "Use the requested header names in the specified order.",
  "wrong-array": "Check the requested JSON array name, type and allowed fields.",
  "wrong-selection": "Include each item below its safety stock exactly once. Remove duplicates and items that need no purchase.",
  "wrong-pack": "Recalculate the fewest whole boxes needed to reach safety stock and check each item’s unit count.",
  "wrong-coverage": "Include each identifier from the original table exactly once. Remove duplicates and unknown identifiers.",
  "wrong-adjustment": "Check the matching rows in both source tables and recalculate the adjusted amounts using the requested status and cutoff.",
  "wrong-total": "Recalculate the requested integer totals from the JSON rows. Check the amounts and their signs.",
  "wrong-fields": "Include all and only the requested fields in every JSON item.",
  "wrong-order": "Sort the JSON rows by the requested field in ascending dictionary order.",
  "wrong-mask": "Check the masked column, asterisk count and visible suffix on each line.",
  "wrong-clauses": "Check for missing or repeated clauses and match the wording and punctuation after approved edits.",
  "wrong-position": "Check the inserted clause against the requested neighboring clause before renumbering.",
  "bad-table": "Check the quotes and column counts",
} as const;
const checkedCopy = (id: string, index: number): Promise<Blob> =>
  api("/conversation/messages/" + id + "/download-file", { index });
export function DeliveryFiles({
  files,
  id,
  repair,
  needsReview,
  repairTeam,
  revision,
}: {
  files: DeliveryCheck[];
  id: string;
  repair?: "available" | "requested";
  needsReview?: boolean;
  revision?: FileRevision;
  repairTeam?: { writer: string; reviewer: string; revise?: string };
}) {
  const add = React.useContext(AddToDraft);
  const discovered = !!files[0]?.discovered;
  const sources = files[0]?.protectedInputs;
  const checkSources = !!sources && sources.state !== "unchanged";
  const items = files.flatMap((f, index) =>
    f.downloadable && f.bytes ? [{ index, path: f.path, bytes: f.bytes }] : [],
  );
  const size = items.reduce((sum, file) => sum + file.bytes, 0);
  const ok = files.every((file) => file.state === "updated");
  const ready = ok && !needsReview && !checkSources;
  return (
    <section className="delivery-files" aria-label={msg("File delivery check")}>
      <div className="delivery-heading">
        <strong>
          {ready ? (
            <CircleCheck size={16} />
          ) : (
            <CircleAlert size={16} />
          )}
          {msg(
            checkSources || (ok && needsReview)
              ? "Review needed before using these files"
              : discovered
                ? "New documents in this task"
                : ok
                  ? "Output files found"
                  : "Check the output files",
          )}
        </strong>
        {items.length > 1 &&
          (size <= 32 * 1024 * 1024 ? (
            <Action
              className="delivery-download"
              run={async () => {
                const { downloadBundle } = await import(
                  "./delivery-archive.ts"
                );
                await downloadBundle(
                  items,
                  (index) => checkedCopy(id, index),
                  (indices) =>
                    api("/conversation/messages/" + id + "/verify-downloads", {
                      indices,
                    }),
                );
              }}
            >
              <FileArchive size={14} aria-hidden="true" />
              {msg("Download {0} files as ZIP", items.length)}
            </Action>
          ) : (
            <small>
              {msg("Over 32 MiB in total. Download files separately.")}
            </small>
          ))}
      </div>
      {sources && (
        <small>
          {sources.state === "unchanged"
            ? msg("Protected source files unchanged ({0})", sources.count)
            : msg(
                sources.state === "changed"
                  ? "A protected source file changed. Check the originals before using these files."
                  : "Could not verify the protected source files. Check the originals before using these files.",
              )}
        </small>
      )}
      {files.map((f, index) => {
        const name = f.path.split("/").at(-1)!;
        return (
          <div className="delivery-file" key={index}>
            {f.state === "updated" ? (
              <Markdown messageId={id} text={"`" + f.path + "`"} />
            ) : (
              <span>{f.path}</span>
            )}
            <div className="file-result">
              <small>
                {f.state !== "broken" && msg(labels[f.state])}
                {f.format &&
                  (f.state === "broken" ? "" : " · ") + msg(formats[f.format])}
                {f.bytes !== undefined &&
                  " · " + f.bytes.toLocaleString(locale()) + " B"}
              </small>
              {f.downloadable && (
                <Action
                  className="delivery-download"
                  label={msg("Download a copy of {0}", f.path)}
                  run={async () =>
                    saveCopy(await checkedCopy(id, index), f.path)
                  }
                >
                  <Download size={14} aria-hidden="true" />
                  {msg("Download")}
                </Action>
              )}
              {f.downloadable && f.calendar && ready && (
                <CalendarExport name={name} read={() => checkedCopy(id, index)} />
              )}
              {ready && f.downloadable && f.format === "table" && (
                <TableReview name={name} read={() => checkedCopy(id, index)} />
              )}
              {f.downloadable && f.format === "table" && (
                <ExcelExport name={name} read={() => checkedCopy(id, index)} />
              )}
              {f.downloadable &&
                f.format === "text" &&
                /\.(?:md|markdown|txt)$/i.test(name) && (
                  <Action
                    className="delivery-download"
                    label={msg("Save {0} as Word", name)}
                    run={async () =>
                      saveWord(name, await checkedCopy(id, index))
                    }
                  >
                    <FileText size={14} aria-hidden="true" />
                    Word
                  </Action>
                )}
              {f.downloadable &&
                f.format === "text" &&
                /\.(?:md|markdown)$/i.test(name) && (
                  <PowerPointExport
                    name={name}
                    read={() => checkedCopy(id, index)}
                  />
                )}
              {add &&
              f.downloadable &&
              f.bytes &&
              supportedDocument(name) &&
              f.bytes <= maxSourceBytes(name) ? (
                <Action
                  className="delivery-download"
                  label={msg("Add {0} to draft", f.path)}
                  run={() => add({ name, read: () => checkedCopy(id, index) })}
                >
                  <Paperclip size={14} aria-hidden="true" />
                  {msg("Add to draft")}
                </Action>
              ) : null}
            </div>
          </div>
        );
      })}
      <small>
        {msg(
          discovered
            ? "Up to eight new documents from the task folder. Review before use."
            : "Checks reflect the files at delivery. Review the results for accuracy.",
        )}
      </small>
      {!checkSources && revision && (
        <DocumentRevision id={id} file={files[0].path} revision={revision} />
      )}
      {!checkSources && !discovered && repair && repairTeam?.revise &&
        files.some((f) => f.path === repairTeam.revise && f.state === "updated") && (
          <ProjectRevision
            key={id + ":" + repairTeam.revise}
            id={id}
            revise={repairTeam.revise}
            writer={repairTeam.writer}
            reviewer={repairTeam.reviewer}
            requested={repair === "requested"}
          />
        )}
      {!checkSources && !ok && !discovered && repairTeam?.revise === undefined && (
        <div className="delivery-repair">
          {repair === "available" ? (
            <Action
              run={() =>
                api("/conversation/messages/" + id + "/repair-files", {})
              }
            >
              {repairTeam
                ? msg(
                    "Ask @{0} to complete the files and @{1} to recheck them",
                    repairTeam.writer,
                    repairTeam.reviewer,
                  )
                : msg("Request missing or incomplete files")}
            </Action>
          ) : (
            <small>
              {msg(
                repair === "requested"
                  ? "Repair requested. See the follow-up for the latest result."
                  : "Check the paths and access, then tell the responsible Bot what is missing.",
              )}
            </small>
          )}
        </div>
      )}
    </section>
  );
}

function ProjectRevision({
  id,
  revise,
  writer,
  reviewer,
  requested,
}: {
  id: string;
  revise: string;
  writer: string;
  reviewer: string;
  requested: boolean;
}) {
  const { update, notice } = useApp();
  const [sent, setSent] = useRowState("revision:" + revise, false);
  const [state, setState] = React.useState<"idle" | "confirm" | "sending">("idle");
  const cancel = () => setState("idle");
  async function send() {
    if (state !== "confirm") return;
    setState("sending");
    try {
      await api("/conversation/messages/" + id + "/repair-files", { revise });
      setSent(true);
      update();
    } catch (error) {
      cancel();
      notice((error as Error).message);
    }
  }
  return (
    <div className="delivery-repair">
      {requested || sent ? (
        <small role="status">
          {msg("Revision requested. See the follow-up for the latest result.")}
        </small>
      ) : (
        <>
          <button
            type="button"
            disabled={state === "sending"}
            onClick={() => setState("confirm")}
          >
            {msg(state === "sending" ? "Sending…" : "Return for revision")}
          </button>
          {state === "confirm" && (
            <Modal
              className="file-revision"
              title={msg("Revise the project file in place?")}
              close={cancel}
            >
              <p>
                {msg(
                  "This will update {0} in place. Download a copy first to keep the current version.",
                  revise,
                )}
              </p>
              <p>
                {msg(
                  "The original author @{0} will revise it once. @{1} will review it once with read-only access. Both runs use model quota.",
                  writer,
                  reviewer,
                )}
              </p>
              <div className="actions">
                <button type="button" onClick={cancel}>
                  {msg("Cancel")}
                </button>
                <button type="button" className="primary" onClick={send}>
                  {msg("Send for revision and review")}
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}
