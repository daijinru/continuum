import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Presentation } from "lucide-react";
import { Action } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { saveCopy } from "./save-copy.ts";
import type { Section } from "./briefing.ts";
import { layout, presentation, type Slide } from "./powerpoint-output.ts";
import "./office-export.css";
import "./office-preview.css";

type Source = { name: string; read: () => Promise<Blob> };

async function parse(source: Blob) {
  const failure = msg(
    "Use a short Markdown outline with one # title, ## sections and brief points. Omit tables, images and nested lists. Maximum 24 slides.",
  );
  if (source.size > 48 * 1024)
    throw Error(msg("Use a Markdown briefing up to 48 KiB."));
  const worker = new Worker(new URL("./briefing.worker.ts", import.meta.url), {
    type: "module",
  });
  let timer: number | undefined;
  try {
    const text = await source.text();
    const outline = await new Promise<Section[]>((resolve, reject) => {
      timer = window.setTimeout(reject, 8000);
      worker.onmessage = ({ data }) => (data ? resolve(data) : reject());
      worker.onerror = () => reject();
      worker.postMessage(text);
    });
    return outline;
  } catch {
    throw Error(failure);
  } finally {
    window.clearTimeout(timer);
    worker.terminate();
  }
}
async function preview(source: Blob) {
  const sections = await parse(source);
  try {
    return layout(sections);
  } catch {
    throw Error(msg("Shorten each slide title and point to two lines or fewer."));
  }
}

export function PowerPointExport({ name, read }: Source) {
  const [slides, set] = useState<Slide[]>();
  return (
    <>
      <Action
        className="delivery-download"
        label={msg("Save {0} as PowerPoint", name)}
        run={async () => set(await preview(await read()))}
      >
        <Presentation size={14} aria-hidden="true" />
        PowerPoint
      </Action>
      {slides &&
        createPortal(
          <Options {...{ name, read, slides }} close={() => set(undefined)} />,
          document.body,
        )}
    </>
  );
}

function Options({
  name,
  read,
  slides,
  close,
}: Source & { slides: Slide[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, go] = useState(0);
  const [saving, busy] = useState(false);
  const [error, fail] = useState("");
  const slide = slides[page];
  const target = name.replace(/\.[^.]+$/, ".pptx");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function save() {
    busy(true);
    fail("");
    try {
      const file = await presentation(slides);
      await read();
      if (!dialog.current?.open) return;
      saveCopy(file, target);
      close();
    } catch (err) {
      busy(false);
      fail(
        (err as Error).message || msg("Could not create the PowerPoint file."),
      );
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label={msg("Save as PowerPoint")}
      className="office-preview slide-export"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <header>
        <Presentation size={20} aria-hidden="true" />
        <strong>{target}</strong>
      </header>
      <p>
        {msg(
          "Check the editable text before saving. Links use their labels. Fonts and line breaks may vary.",
        )}
      </p>
      <svg
        viewBox="0 0 960 540"
        role="img"
        aria-label={slide.parts
          .flatMap((item) => ("value" in item ? [item.value] : []))
          .join(" ")}
      >
        <rect width="960" height="540" fill={"#" + slide.background} />
        {slide.parts.map((item, i) =>
          "value" in item ? (
            <text
              key={i}
              fill={"#" + item.color}
              fontSize={item.size}
              fontFamily="Arial, sans-serif"
              fontWeight={item.bold ? "bold" : "normal"}
            >
              {item.value.split("\n").map((line, j) => (
                <tspan
                  key={j}
                  x={item.x}
                  y={item.y + item.size * (1 + j * 1.36)}
                >
                  {line}
                </tspan>
              ))}
            </text>
          ) : (
            <rect
              key={i}
              x={item.x}
              y={item.y}
              width={item.w}
              height={item.h}
              fill={"#" + item.color}
            />
          ),
        )}
      </svg>
      <div className="office-size">
        <button
          type="button"
          disabled={page === 0}
          onClick={() => go(page - 1)}
        >
          {msg("Previous slide")}
        </button>
        <span aria-live="polite">
          {msg("Slide {0} of {1}", page + 1, slides.length)}
        </span>
        <button
          type="button"
          disabled={page === slides.length - 1}
          onClick={() => go(page + 1)}
        >
          {msg("Next slide")}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={saving} onClick={close}>
          {msg("Cancel")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={saving}
          onClick={save}
        >
          {msg("Download PowerPoint")}
        </button>
      </footer>
    </dialog>
  );
}
