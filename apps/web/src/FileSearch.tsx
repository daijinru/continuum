import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, FileSearch, Search } from "lucide-react";
import { searchableDocument } from "../../../packages/contracts/src/message-files.ts";
import { msg } from "./i18n.ts";
import { api, Modal } from "./lib.tsx";
import "./file-search.css";

type Source = { path: string } & ({ message: string } | { artifact: string });

export function FileSearchButton(source: Source) {
  const [open, set] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    set(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  if (!searchableDocument.test(source.path)) return null;
  const label = msg("Find in {0}", source.path);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="find-file"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => set(true)}
      >
        <FileSearch size={16} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <FileSearchDialog key={source.path} source={source} close={close} />,
          document.body,
        )}
    </>
  );
}

function FileSearchDialog({
  source,
  close,
}: {
  source: Source;
  close: () => void;
}) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const [query, change] = useState("");
  const [index, select] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const match = useRef<HTMLElement>(null);
  const file = useRef<HTMLPreElement>(null);
  const artifact = "artifact" in source ? source.artifact : undefined;
  const message = "message" in source ? source.message : undefined;
  const { path } = source;
  useEffect(() => {
    let live = true;
    field.current?.focus();
    api("/conversation/file-text", artifact ? { artifact } : { message, path })
      .then((value) => {
        if (live) setText(value);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [artifact, message, path]);

  const hits = useMemo(() => {
    if (!query || !text) return [];
    const literal = new RegExp(
      query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "giu",
    );
    const offsets: number[] = [];
    for (const hit of text.matchAll(literal)) offsets.push(hit.index);
    return offsets;
  }, [query, text]);
  const start = hits[index];
  const move = (delta: number) => {
    if (hits.length) select((i) => (i + hits.length + delta) % hits.length);
  };
  useEffect(() => {
    if (match.current) match.current.scrollIntoView({ block: "center" });
    else file.current?.scrollTo(0, 0);
  }, [start, query]);

  return (
    <Modal className="file-search" title={path.split("/").pop()!} close={close}>
      <div
        className="file-reader"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
            e.preventDefault();
            field.current?.focus();
            field.current?.select();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      >
        {path.includes("/") && (
          <small className="file-location" title={path}>
            {path.split("/").length > 3
              ? "…/" + path.split("/").slice(-3).join("/")
              : path}
          </small>
        )}
        <div className="file-lookup">
          <Search size={16} aria-hidden="true" />
          <input
            ref={field}
            type="search"
            aria-label={msg("Find in file")}
            placeholder={msg("Find in file")}
            value={query}
            maxLength={160}
            onChange={(e) => {
              change(e.target.value);
              select(0);
            }}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === "Enter") {
                e.preventDefault();
                move(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span role="status">
            {query &&
              text !== undefined &&
              (hits.length
                ? index + 1 + " / " + hits.length
                : msg("No matches"))}
          </span>
          <button
            type="button"
            title={msg("Previous match")}
            aria-label={msg("Previous match")}
            disabled={!hits.length}
            onClick={() => move(-1)}
          >
            <ChevronUp size={17} />
          </button>
          <button
            type="button"
            title={msg("Next match")}
            aria-label={msg("Next match")}
            disabled={!hits.length}
            onClick={() => move(1)}
          >
            <ChevronDown size={17} />
          </button>
        </div>
        {error ? (
          <p role="alert">{error}</p>
        ) : text === undefined ? (
          <p>{msg("Loading…")}</p>
        ) : !text ? (
          <p>{msg("This file is empty.")}</p>
        ) : (
          <pre ref={file} tabIndex={0}>
            {start === undefined ? (
              text
            ) : (
              <>
                {text.slice(0, start)}
                <mark ref={match}>
                  {text.slice(start, start + query.length)}
                </mark>
                {text.slice(start + query.length)}
              </>
            )}
          </pre>
        )}
      </div>
    </Modal>
  );
}
