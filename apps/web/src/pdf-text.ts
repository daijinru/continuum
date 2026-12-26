import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import { documentBytes } from "../../../packages/contracts/src/assignment-documents.ts";
import type { OfficeLines } from "./office-text.ts";

GlobalWorkerOptions.workerSrc = worker;

// Only extract text from the requested pages. Do not render pages, execute
// document actions, or load fonts from a network service.
export async function openPdf(file: File) {
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    useWasm: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: true,
  });
  const close = () => task.destroy();
  try {
    const doc = await task.promise;
    if (!doc.numPages || doc.isPureXfa) throw Error();
    return {
      sheets: [] as string[],
      pages: doc.numPages,
      close,
      async read(
        first: number,
        last = first,
        signal?: AbortSignal,
      ): Promise<OfficeLines> {
        const lines: OfficeLines["lines"] = [];
        let length = 0;
        for (let index = first; index <= last; index++) {
          signal?.throwIfAborted();
          const page = await doc.getPage(index);
          const stream: ReadableStream<TextContent> = page.streamTextContent();
          const reader = stream.getReader();
          const cancel = () => {
            void reader.cancel().catch(() => {});
          };
          signal?.addEventListener("abort", cancel, { once: true });
          try {
            const parts: string[] = [];
            while (true) {
              signal?.throwIfAborted();
              const { done, value } = await reader.read();
              if (done) break;
              for (const item of value.items) {
                if (!("str" in item)) continue;
                length += item.str.length + 1;
                if (length > documentBytes * 2) {
                  cancel();
                  throw Error();
                }
                parts.push(item.str);
                if (item.hasEOL) parts.push("\n");
              }
            }
            lines.push({ index, text: maskSecrets(parts.join("").trim()) });
          } finally {
            signal?.removeEventListener("abort", cancel);
            reader.releaseLock();
            page.cleanup();
          }
        }
        return { lines };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
