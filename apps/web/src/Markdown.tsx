import { msg } from "./i18n.ts";
import React, { useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { parseMessageFilePaths } from "../../../packages/contracts/src/parse-message-files.ts";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { ImagePreview } from "./ImagePreview.tsx";
import {
  documentFile,
  previewImage,
  remarkMessageFiles,
} from "../../../packages/contracts/src/message-files.ts";
import { api } from "./lib.tsx";

export function Markdown({
  text,
  messageId,
  excerpt,
}: {
  text: string;
  messageId?: string;
  excerpt?: string;
}) {
  const [error, setError] = useState("");
  const extraFiles = useMemo(() => {
    if (!messageId || excerpt === undefined) return [];
    const visible = parseMessageFilePaths(excerpt);
    return [...parseMessageFilePaths(text)].filter(path => !visible.has(path));
  }, [text, excerpt, messageId]);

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
      <button type="button" className="message-file" title={msg("Open file ") + path}
        onClick={() => void openFile(path)}>
        <FileText size={14} aria-hidden="true" />{label}
      </button>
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
          messageId ? [remarkGfm, remarkMessageFiles] : [remarkGfm]
        }
        skipHtml
        components={{
          a: ({ href, children, node }) => {
            const file = node?.properties["data-message-file"];
            if (messageId && typeof file === "string") {
              const open = documentFile.test(file) ? fileButton(file, children) : children;
              return previewImage.test(file) ? (
                <span className="reply-image">
                  {preview(file)}
                  {open}
                </span>
              ) : (
                open
              );
            }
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
          table: ({ children }) => (
            <div className="markdown-table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {excerpt ?? text}
      </ReactMarkdown>
      {extraFiles.length > 0 && (
        <ul className="report-files" aria-label={msg("Files in this report")}>
          {extraFiles.map(path => (
            <li key={path}>{documentFile.test(path) ? fileButton(path, path) : preview(path)}</li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
