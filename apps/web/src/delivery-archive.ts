import { BlobReader, BlobWriter, ZipWriter } from "@zip.js/zip.js";
import { msg } from "./i18n.ts";
import { saveCopy } from "./save-copy.ts";

// Flatten the archive so no member supplies a directory or an absolute path.
// Treat case- and normalization-equivalent names as collisions on extraction.
function entryName(path: string, used: Set<string>) {
  const base = path
    .split("/")
    .at(-1)!
    .normalize("NFC")
    .replace(/[<>:"\\|?*\x00-\x1f\x7f]/g, "_")
    .trim();
  const dot = base.lastIndexOf(".");
  const ext = base.slice(dot);
  let stem = base.slice(0, dot).replace(/[. ]+$/, "");
  if (
    !stem ||
    stem.startsWith(".") ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)
  )
    stem = "_" + stem;
  const bytes = new TextEncoder();
  let shortened = "";
  for (const ch of stem) {
    if (bytes.encode(shortened + ch).length > 220) break;
    shortened += ch;
  }
  let name = shortened + ext;
  for (let i = 2; used.has(name.toLowerCase()); i++)
    name = shortened + " (" + i + ")" + ext;
  used.add(name.toLowerCase());
  return name;
}
export type ArchiveItem = { index: number; path: string; bytes: number };
export async function downloadBundle(
  items: ArchiveItem[],
  read: (index: number) => Promise<Blob>,
  verify: (indices: number[]) => Promise<unknown>,
) {
  const writer = new ZipWriter(new BlobWriter("application/zip"), {
    useWebWorkers: false,
    level: 0,
  });
  const used = new Set<string>();
  for (const item of items) {
    const data = await read(item.index);
    if (data.size !== item.bytes)
      throw Error(
        msg("Could not collect all the files. Check the latest delivery."),
      );
    await writer.add(entryName(item.path, used), new BlobReader(data));
  }
  const archive = await writer.close();
  // Recheck earlier members as well. Their grants or versions may have
  // changed while another file was being read or packaged.
  await verify(items.map((i) => i.index));
  saveCopy(archive, "Continuum-" + msg("Deliverables") + ".zip");
}
