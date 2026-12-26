import type { Section } from "./briefing.ts";

// The preview and writer use the same 16:9 page in points.
type Box = { x: number; y: number; w: number; h: number; color: string };
type Label = Box & { value: string; size: number; bold: boolean };
export type Slide = { background: string; parts: (Box | Label)[] };
const ink = "102E3B",
  teal = "006F68",
  mint = "65E4C3",
  ivory = "FAF9F4";
const font = "Arial";
function wrap(
  value: string,
  w: number,
  size: number,
  bold: boolean,
  ctx: CanvasRenderingContext2D,
) {
  ctx.font = (bold ? "bold " : "") + size + "px " + font + ", sans-serif";
  const lines: string[] = [];
  let current = "";
  // Leave space for font substitution when the deck is opened on another OS.
  for (const { segment } of new Intl.Segmenter(undefined, {
    granularity: "word",
  }).segment(value)) {
    if (ctx.measureText(current + segment).width > w * 0.9) {
      lines.push(current.trimEnd());
      current = "";
    }
    current += current ? segment : segment.trimStart();
  }
  if (current) lines.push(current.trimEnd());
  if (
    !lines.length ||
    lines.length > 2 ||
    lines.some((l) => !l || ctx.measureText(l).width > w * 0.9)
  )
    throw Error();
  return lines;
}
export function layout(sections: Section[]): Slide[] {
  const ctx = document.createElement("canvas").getContext("2d")!;
  return sections.map(({ heading, points }, i) => {
    const parts: Slide["parts"] = [];
    const rect = (x: number, y: number, w: number, h: number, color: string) =>
      parts.push({ x, y, w, h, color });
    function label(
      value: string,
      x: number,
      cy: number,
      w: number,
      size: number,
      color: string,
      bold = false,
    ) {
      const lines = wrap(value, w, size, bold, ctx);
      const h = size * 1.36 * lines.length;
      parts.push({
        x,
        y: cy - h / 2,
        w,
        h,
        color,
        bold,
        size,
        value: lines.join("\n"),
      });
    }
    if (i === 0) {
      rect(64, 74, 78, 7, mint);
      // A small geometric motif stays outside the editable title area.
      rect(794, 0, 36, 356, "156061");
      rect(848, 0, 36, 252, mint);
      rect(902, 0, 36, 148, "FFAE72");
      label(heading, 64, points.length ? 227 : 270, 706, 46, "FFFFFF", true);
      if (points.length) label(points[0], 64, 358, 700, 24, "CAE6E5");
    } else {
      rect(60, 46, 52, 6, teal);
      label(
        String(i + 1).padStart(2, "0") +
          " / " +
          String(sections.length).padStart(2, "0"),
        818,
        50,
        118,
        15,
        teal,
        true,
      );
      label(heading, 60, 111, 840, 34, ink, true);
      const gap = 336 / points.length;
      points.forEach((value, j) => {
        const cy = 168 + (j + 0.5) * gap;
        rect(60, 168 + j * gap, 840, 1, "BCD1CF");
        rect(61, cy - 5, 10, 10, teal);
        label(value, 92, cy, 808, points.length < 3 ? 27 : 23, ink);
      });
    }
    return { background: i === 0 ? ink : ivory, parts };
  });
}

export async function presentation(slides: Slide[]) {
  const { default: PowerPoint } = await import("pptxgenjs");
  const deck = new PowerPoint();
  deck.layout = "LAYOUT_WIDE";
  deck.author = "Continuum";
  for (const page of slides) {
    const slide = deck.addSlide();
    slide.background = { color: page.background };
    for (const item of page.parts) {
      const pos = {
        x: item.x / 72,
        y: item.y / 72,
        w: item.w / 72,
        h: item.h / 72,
      };
      if ("value" in item) {
        slide.addText(item.value, {
          ...pos,
          fontFace: font,
          fontSize: item.size,
          bold: item.bold,
          color: item.color,
          align: "left",
          valign: "middle",
          margin: 0,
          paraSpaceAfter: 0,
          paraSpaceBefore: 0,
          fit: "shrink",
        });
      } else
        slide.addShape(deck.ShapeType.rect, {
          ...pos,
          fill: { color: item.color },
          line: { transparency: 100 },
        });
    }
  }
  const file = await deck.write({ outputType: "blob", compression: true });
  if (!(file instanceof Blob)) throw Error();
  return file;
}
