import { msg } from "./i18n.ts";
import React, { useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { parseMessageFilePaths } from "../../../packages/contracts/src/parse-message-files.ts";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { FileSearchButton } from "./FileSearch.tsx";
import { localMessageLink } from "./message-location.ts";
import { MarkdownCode } from "./MarkdownCode.tsx";
import { MarkdownTable } from "./MarkdownTable.tsx";
import { ImagePreview } from "./ImagePreview.tsx";
import { remarkImageLinks } from "../../../packages/contracts/src/markdown-image-links.ts";
import { remarkMessageFiles } from "../../../packages/contracts/src/message-files.ts";
import type { ReplyFile } from "../../../packages/contracts/src/outputs.ts";
import { api, useLoad } from "./lib.tsx";

export function Markdown({
  text,
  messageId,
  excerpt,
  linkImages,
  baseUrl,
}: {
  text: string;
  messageId?: string;
  excerpt?: string;
  linkImages?: boolean;
  baseUrl?: string;
}) {
  const source = excerpt ?? text;
  // A stable renderer keeps keyboard focus and clipboard feedback when
  // unrelated chat updates render the same Markdown again.
  const table = useMemo<Components["table"]>(() => ({ children, node }) => {
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    const raw = start !== undefined && end !== undefined
      ? source.slice(start, end)
      : undefined;
    return <MarkdownTable source={raw}>{children}</MarkdownTable>;
  }, [source]);
  const [error, setError] = useState("");
  const hasFileRefs = useMemo(() => messageId && parseMessageFilePaths(text).size > 0, [messageId, text]);
  const filesUrl = hasFileRefs ? "/conversation/messages/" + messageId + "/files" : "";
  const { data: files } = useLoad<ReplyFile[]>(filesUrl, () => filesUrl ? api(filesUrl) : Promise.resolve([]));
  const byPath = useMemo(() => new Map(files?.map(file => [file.reference, file])), [files]);
  const extraFiles = useMemo(() => {
    if (!files?.length || excerpt === undefined) return [];
    const visible = parseMessageFilePaths(excerpt);
    return files.filter(file => !visible.has(file.reference));
  }, [files, excerpt]);

  async function openFile(path: string) {
    setError("");
    try {
      await api("/conversation/messages/" + messageId + "/open-file", { path });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function fileButton(path: string, label: React.ReactNode) {
    return (
      <>
        <button
          type="button"
          className="message-file"
          title={msg("Open file ") + path}
          onClick={() => void openFile(path)}
        >
          <FileText size={14} aria-hidden="true" />
          {label}
        </button>
        {messageId && <FileSearchButton path={path} message={messageId} />}
      </>
    );
  }
  function preview(path: string, alt?: string) {
    return (
      <ImagePreview
        src={
          "/api/v1/conversation/messages/" +
          messageId +
          "/image?path=" +
          encodeURIComponent(path)
        }
        alt={alt || path.split("/").pop() || path}
      />
    );
  }
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={
          messageId ? [remarkGfm, remarkMessageFiles]
            : linkImages ? [remarkGfm, [remarkImageLinks, { fallback: msg("Open image") }]] : [remarkGfm]
        }
        skipHtml
        components={{
          a: ({ href, children, node }) => {
            const file = node?.properties["data-message-file"];
            if (messageId && typeof file === "string") {
              const available = byPath.get(file);
              const open = available?.canOpen ? fileButton(file, children) : children;
              return available?.canPreview ? (
                <span className="reply-image">
                  {preview(file)}
                  {open}
                </span>
              ) : (
                open
              );
            }
            const local = href && localMessageLink(href);
            if (local) return <a className="message-source" href={local.hash}>
              {children === href ? msg("Open conversation message") : children}
            </a>;
            if (baseUrl && href && URL.canParse(href, baseUrl)) href = new URL(href, baseUrl).href;
            return href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <>{children}</>
            );
          },
          img: ({ alt, node }) => {
            const path = node?.properties["data-message-file"];
            return messageId && typeof path === "string" ? (
              preview(path, alt)
            ) : (
              <>{alt}</>
            );
          },
          pre: MarkdownCode,
          table,
        }}
      >
        {source}
      </ReactMarkdown>
      {extraFiles.length > 0 && (
        <ul className="report-files" aria-label={msg("Files in this report")}>
          {extraFiles.map(({ reference, canOpen }) => (
            <li key={reference}>{canOpen ? fileButton(reference, reference) : preview(reference)}</li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
