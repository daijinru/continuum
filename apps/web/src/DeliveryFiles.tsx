import React from "react";
import { CircleCheck, CircleAlert } from "lucide-react";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { msg, locale } from "./i18n.ts";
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
export function DeliveryFiles({
  files,
  id,
}: {
  files: DeliveryCheck[];
  id: string;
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
          <small>
            {msg(labels[f.state])}
            {f.bytes !== undefined &&
              " · " + f.bytes.toLocaleString(locale()) + " B"}
          </small>
        </div>
      ))}
      <small>
        {msg(
          "Checked paths and file metadata at delivery. Review the content separately.",
        )}
      </small>
    </section>
  );
}
