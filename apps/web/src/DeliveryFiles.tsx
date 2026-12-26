import React from "react";
import { AddToDraft, maxSourceBytes } from "./AssignmentDocuments.tsx";
import { supportedDocument } from "../../../packages/contracts/src/assignment-documents.ts";
import { CircleCheck, CircleAlert, Download, Paperclip } from "lucide-react";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { msg, locale } from "./i18n.ts";
import { Action, api } from "./lib.tsx";
import { Markdown } from "./Markdown.tsx";
import "./delivery-files.css";
const labels = {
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
  "bad-table": "Check the quotes and column counts",
} as const;
const checkedCopy = (id: string, index: number): Promise<Blob> =>
  api("/conversation/messages/" + id + "/download-file", { index });
async function saveCopy(id: string, index: number, path: string) {
  const data = await checkedCopy(id, index);
  const link = document.createElement("a");
  const url = URL.createObjectURL(data);
  link.download = path.split("/").at(-1)!;
  link.href = url;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
export function DeliveryFiles({
  files,
  id,
  repair,
}: {
  files: DeliveryCheck[];
  id: string;
  repair?: "available" | "requested";
}) {
  const add = React.useContext(AddToDraft);
  const ok = files.every((file) => file.state === "updated");
  return (
    <section className="delivery-files" aria-label={msg("File delivery check")}>
      <strong>
        {ok ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
        {msg(ok ? "Output files found" : "Check the output files")}
      </strong>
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
                  run={() => saveCopy(id, index, f.path)}
                >
                  <Download size={14} aria-hidden="true" />
                  {msg("Download")}
                </Action>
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
          "Checks reflect the files at delivery. Review the results for accuracy.",
        )}
      </small>
      {!ok && (
        <div className="delivery-repair">
          {repair === "available" ? (
            <Action
              run={() =>
                api("/conversation/messages/" + id + "/repair-files", {})
              }
            >
              {msg("Request missing or incomplete files")}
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
