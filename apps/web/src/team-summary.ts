// A saved team report contains per-member sections in execution order.
// Only the pinned final member can supply a summary. Never hide a failed step.
export function summaryOffset(text: string, reporter?: string) {
  return reporter ? text.lastIndexOf("\n\n**@" + reporter + "**\n\n") : -1;
}

export function messagePreview(text: string, reporter?: string) {
  const offset = summaryOffset(text, reporter);
  return text
    .slice(offset > 0 ? offset + 2 : 0)
    .slice(0, 240)
    .replace(/\*\*|\x60/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
