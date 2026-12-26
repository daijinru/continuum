import React, { useLayoutEffect, useRef, useState } from "react";
import {
  AddImagesToDraft,
  type DeliveredDocument,
} from "./AssignmentDocuments.tsx";
import { numericCell } from "../../../packages/contracts/src/table-data.ts";
import { msg } from "./i18n.ts";
import { saveCopy } from "./save-copy.ts";
import { Download, Paperclip } from "lucide-react";

type Point = { label: string; value: string };
type Props = DeliveredDocument & {
  header: string[];
  rows: string[][];
  total: number;
  saving: boolean;
  close: () => void;
  busy: (value: boolean) => void;
};

export function TableChart({
  header,
  rows,
  total,
  name,
  read,
  saving,
  close,
  busy,
}: Props) {
  const [label, labels] = useState(0);
  const [measure, values] = useState(() =>
    header.findIndex(
      (_, i) => i > 0 && rows.length && rows.every((r) => numericCell(r[i])),
    ),
  );
  const [unit, units] = useState("");
  const [error, fail] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const data =
    rows.length <= 32
      ? rows.map((row) => ({ label: row[label], value: row[measure] }))
      : [];
  const invalid = data.findIndex(
    (d) =>
      !d.label.trim() ||
      d.label.length > 32 ||
      /[\r\n\t]/.test(d.label) ||
      !numericCell(d.value),
  );
  const warning = !data.length
    ? msg("Filter to 1–32 rows to chart every match.")
    : measure < 0 ||
        label === measure ||
        !header[label].trim() ||
        !header[measure]?.trim()
      ? msg("Choose two different named columns.")
      : invalid >= 0
        ? msg(
            "Check match {0}. Use a label up to 32 characters and a plain decimal value.",
            invalid + 1,
          )
        : "";
  const title = header[measure] + (unit.trim() ? " (" + unit.trim() + ")" : "");
  const subtitle = msg(
    "{0} · {1} of {2} rows",
    header[label],
    rows.length,
    total,
  );
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || warning) return;
    const render = () => draw(el, title, subtitle, data, el.clientWidth < 660);
    render();
    const observer = new ResizeObserver(render);
    observer.observe(el);
    return () => observer.disconnect();
  }, [title, subtitle, data, warning]);
  const attach = React.useContext(AddImagesToDraft);
  async function save(draft: boolean) {
    const el = canvas.current;
    if (!el || saving || warning) return;
    busy(true);
    fail("");
    try {
      const copy = document.createElement("canvas");
      draw(copy, title, subtitle, data);
      const png = await new Promise<Blob | null>((resolve) =>
        copy.toBlob(resolve, "image/png"),
      );
      if (!png) throw Error(msg("Could not save the chart."));
      await read();
      if (el !== canvas.current || !el.isConnected) return;
      const file = name.replace(/\.(csv|tsv)$/i, "-chart.png");
      if (!draft) saveCopy(png, file);
      else if (attach) {
        await attach([new File([png], file, { type: "image/png" })]);
        close();
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      busy(false);
    }
  }
  const fields = header.map((v, i) => (
    <option key={i} value={i}>
      {i + 1} · {v}
    </option>
  ));
  return (
    <section className="table-chart" aria-label={msg("Bar chart")}>
      <div className="office-selection">
        <label>
          {msg("Label column")}
          <select
            disabled={saving}
            value={label}
            onChange={(e) => labels(+e.target.value)}
          >
            {fields}
          </select>
        </label>
        <label>
          {msg("Value column")}
          <select
            disabled={saving}
            value={measure}
            onChange={(e) => values(+e.target.value)}
          >
            <option value="-1" disabled>
              {msg("Select a column")}
            </option>
            {fields}
          </select>
        </label>
        <label>
          {msg("Unit (optional)")}
          <input
            disabled={saving}
            value={unit}
            maxLength={16}
            onChange={(e) => units(e.target.value)}
          />
        </label>
      </div>
      {warning ? (
        <p role="alert">{warning}</p>
      ) : (
        <div tabIndex={0} className="chart-frame">
          <canvas
            ref={canvas}
            role="img"
            aria-label={[
              title,
              subtitle,
              ...data.map((d) => d.label + " " + d.value),
            ].join(" · ")}
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="chart-save">
        <button type="button" disabled={saving} onClick={close}>
          {msg("Close")}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => save(false)}
          disabled={!!warning || saving}
        >
          <Download size={15} aria-hidden="true" />
          {msg("Save chart as PNG")}
        </button>
        {attach && (
          <button
            type="button"
            disabled={!!warning || saving}
            onClick={() => save(true)}
          >
            <Paperclip size={15} aria-hidden="true" />
            {msg("Add chart to draft")}
          </button>
        )}
      </div>
    </section>
  );
}

// Share the scale and labels for preview and PNG. A shared numeric scale always includes
// zero. Retain the submitted value strings including trailing decimal places.
function draw(
  canvas: HTMLCanvasElement,
  title: string,
  subtitle: string,
  data: Point[],
  compact = false,
) {
  const w = compact ? 330 : 920,
    h = compact ? 92 + data.length * 50 : 142 + data.length * 48;
  canvas.width = w * 2;
  canvas.height = h * 2;
  const c = canvas.getContext("2d")!;
  c.scale(2, 2);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, w, h);
  const label = (
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    maxWidth: number,
    weight = 500,
    align: CanvasTextAlign = "left",
  ) => {
    c.font = weight + " " + size + "px system-ui, sans-serif";
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillText(value, x, y, maxWidth);
  };
  label(
    title,
    compact ? 12 : 30,
    compact ? 22 : 36,
    compact ? 19 : 26,
    "#122e3d",
    w - 28,
    700,
  );
  label(
    subtitle,
    compact ? 12 : 30,
    compact ? 46 : 70,
    compact ? 13 : 15,
    "#516877",
    w - 28,
  );
  const numbers = data.map((d) => Number(d.value)),
    low = Math.min(0, ...numbers),
    high = Math.max(0, ...numbers);
  const scale = (compact ? w - 32 : 500) / (high - low || 1),
    zero = (compact ? 16 : 222) - low * scale;
  if (compact) {
    label("0", zero, 67, 12, "#415664", 28, 600, "center");
    for (const [i, d] of data.entries()) {
      const top = 78 + i * 50,
        n = numbers[i];
      c.fillStyle = i % 2 ? "#fff" : "#f3f7fa";
      c.fillRect(0, top, w, 50);
      label(d.label, 14, top + 13, 15, "#17384a", 166, 550);
      label(
        d.value,
        w - 14,
        top + 13,
        15,
        n < 0 ? "#a53823" : "#16374a",
        125,
        650,
        "right",
      );
      c.fillStyle = "#dae6ea";
      c.fillRect(16, top + 34, w - 32, 1);
      c.fillStyle = n < 0 ? "#b64731" : "#107b78";
      c.fillRect(zero, top + 28, n * scale, 12);
      c.fillStyle = "#496575";
      c.fillRect(zero - 1, top + 25, 2, 18);
    }
    return;
  }
  label("0", zero, 98, 14, "#415664", 36, 600, "center");
  for (const [i, d] of data.entries()) {
    const y = 128 + i * 48,
      n = numbers[i];
    c.fillStyle = i % 2 ? "#ffffff" : "#f3f7fa";
    c.fillRect(22, y - 24, w - 44, 48);
    label(d.label, 34, y, 17, "#17384a", 170, 550);
    c.fillStyle = n < 0 ? "#b64731" : "#107b78";
    if (n !== 0) c.fillRect(zero, y - 11, n * scale, 22);
    else {
      c.fillStyle = "#52697a";
      c.beginPath();
      c.arc(zero, y, 4, 0, Math.PI * 2);
      c.fill();
    }
    label(
      d.value,
      w - 32,
      y,
      17,
      n < 0 ? "#a53823" : "#16374a",
      140,
      650,
      "right",
    );
  }
  c.fillStyle = "#66818d";
  c.fillRect(zero - 0.5, 106, 1, data.length * 48 - 1);
}
