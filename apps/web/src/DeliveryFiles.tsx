import React from "react";
import { CircleCheck, CircleAlert, Download } from "lucide-react";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { msg, locale } from "./i18n.ts";
import { Action, api } from "./lib.tsx";
import { Markdown } from "./Markdown.tsx";
import "./delivery-files.css";
const labels = {
  updated: "New or modified",
  unchanged: "Unchanged since start",
  empty: "Empty file",
  unavailable: "Missing or inaccessible",
  invalid: "Check the project-relative path and access",
  limit: "Only the first eight requested files were checked",
} as const;
async function saveCopy(id: string, index: number, path: string) {
  const data: Blob = await api(
    "/conversation/messages/" + id + "/download-file",
    { index },
  );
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
  const ok = files.every((file) => file.state === "updated");
  return (
    <section className="delivery-files" aria-label={msg("File delivery check")}>
      <strong>
        {ok ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
        {msg(ok ? "Output files found" : "Check the output files")}
      </strong>
      {files.map((f, index) => (
        <div className="delivery-file" key={index}>
          {f.state === "updated" ? (
            <Markdown messageId={id} text={"`" + f.path + "`"} />
          ) : (
            <span>{f.path}</span>
          )}
          <div className="file-result">
            <small>
              {msg(labels[f.state])}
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
          </div>
        </div>
      ))}
      <small>
        {msg(
          "Checked paths and file metadata at delivery. Review the content separately.",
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
