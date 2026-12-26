import React from "react";
import { FileText, X } from "lucide-react";
import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import {
  documentBytes,
  maxDocuments,
  supportedDocument,
  validDocuments,
  type AssignmentDocument,
} from "../../../packages/contracts/src/assignment-documents.ts";
import { msg } from "./i18n.ts";

export type DeliveredDocument = { name: string; read: () => Promise<Blob> };
export const AddImagesToDraft = React.createContext<
  ((files: File[]) => Promise<void>) | undefined
>(undefined);
export const AddToDraft = React.createContext<
  ((file: DeliveredDocument) => Promise<void>) | undefined
>(undefined);
export function maxSourceBytes(name: string) {
  return /\.pdf$/i.test(name)
    ? 10 * 1024 * 1024
    : /\.(docx|xlsx|pptx)$/i.test(name)
      ? 5 * 1024 * 1024
      : documentBytes;
}

export async function readDocuments(
  current: AssignmentDocument[],
  files: File[],
  choose: (file: File, remaining: number) => Promise<string | undefined>,
) {
  const limit = msg("Choose up to four different files totaling 48 KB.");
  const preview = /\.(docx|xlsx|pptx|pdf)$/i;
  if (
    current.length + files.length > maxDocuments ||
    files.some((f) => !preview.test(f.name) && f.size > documentBytes)
  )
    throw Error(limit);
  const next = [...current];
  for (const file of files) {
    if (!supportedDocument(file.name))
      throw Error(
        msg("Choose PDF, PPTX, XLSX, DOCX, CSV, TSV, Markdown, JSON, TXT or logs."),
      );
    if (next.some((d) => d.name === maskSecrets(file.name)))
      throw Error(msg("The draft already has a file named {0}.", file.name));
    if (preview.test(file.name)) {
      const used = next.reduce(
        (n, d) => n + new TextEncoder().encode(d.text).length,
        0,
      );
      const selected = await choose(file, documentBytes - used);
      if (!selected) return current;
      next.push({ name: maskSecrets(file.name), text: maskSecrets(selected) });
      continue;
    }
    let text = "";
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
    } catch {
      /* handled below */
    }
    if (!text.trim() || !validDocuments([{ name: file.name, text }]))
      throw Error(
        msg("Cannot read {0}. Choose a nonempty UTF-8 file.", file.name),
      );
    next.push({ name: maskSecrets(file.name), text: maskSecrets(text) });
  }
  if (!validDocuments(next)) throw Error(limit);
  return next;
}
export function DocumentList({
  names,
  remove,
}: {
  names: string[];
  remove?: (index: number) => void;
}) {
  if (!names.length) return null;
  return (
    <div className="assignment-documents">
      {names.map((name, index) => (
        <span key={index} title={name}>
          <FileText size={14} />
          <span>{name}</span>
          {remove && (
            <button
              type="button"
              aria-label={msg("Remove {0} from selection", name)}
              onClick={() => remove(index)}
            >
              <X size={14} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
