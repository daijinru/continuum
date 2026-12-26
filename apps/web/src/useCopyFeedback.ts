import { useEffect, useRef, useState } from "react";
import { msg } from "./i18n.ts";

type Format = "link" | "code" | "markdown" | "sheet";

// Keep feedback with the selected block. An earlier clipboard request can
// finish after a newer click on the same block.
export function useCopyFeedback() {
  const [feedback, set] = useState<Format | "error">();
  const request = useRef(0);
  useEffect(() => {
    if (!feedback || feedback === "error") return;
    const timer = setTimeout(() => set(undefined), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy(format: Format, value: string) {
    const id = ++request.current;
    set(undefined);
    try {
      await navigator.clipboard.writeText(value);
      if (id === request.current) set(format);
    } catch {
      if (id === request.current) set("error");
    }
  }

  const status =
    feedback === "error"
      ? msg("Copy failed. Check clipboard access and try again.")
      : feedback
        ? msg("Copied")
        : "";
  return { copy, feedback, status };
}
