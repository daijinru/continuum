import { outline } from "./briefing.ts";
self.onmessage = ({ data }: { data: string }) => {
  try {
    self.postMessage(outline(data));
  } catch {
    self.postMessage(null);
  }
};
