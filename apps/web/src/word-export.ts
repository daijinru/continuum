import { msg } from "./i18n.ts";
import { saveCopy } from "./save-copy.ts";
// Keep parsing off the UI thread and stop work on pathological Markdown.
export async function saveWord(name: string, source: Blob) {
  const text = await source.text();
  const worker = new Worker(
    new URL("./word-output.worker.ts", import.meta.url),
    { type: "module" },
  );
  let timer: number | undefined;
  try {
    const result = await new Promise<Blob | null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), 15000);
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => resolve(null);
      worker.postMessage({
        text,
        markdown: !name.toLowerCase().endsWith(".txt"),
      });
    });
    if (!result)
      throw Error(
        msg(
          "Could not create a Word document. Download the original or simplify the report.",
        ),
      );
    saveCopy(result, name.replace(/\.[^.]+$/, ".docx"));
  } finally {
    window.clearTimeout(timer);
    worker.terminate();
  }
}
