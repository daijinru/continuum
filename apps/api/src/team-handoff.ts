// Only a complete handoff is structured. Never infer permissions, status or
// instructions from a member's references or from partial headings.
export const handoffGuide =
  "交付时用四个行首标签，依次写「成果：」「位置：」「验证：」「待核实：」。" +
  "成果写结论或作品，位置写可复用的来源或产物位置，验证写实测依据与范围，待核实写缺口。没有则写无，不编造。";

export function memberResult(reply: string) {
  const headings = [...reply.matchAll(/^(成果|位置|验证|待核实|Outcome|References|Verification|Gaps)[：:]/gm)];
  const labels = headings.map(h => h[1]).join("/");
  if (headings[0]?.index !== 0 ||
      (labels !== "成果/位置/验证/待核实" && labels !== "Outcome/References/Verification/Gaps"))
    return { result: reply };
  const values = headings.map((h,i) =>
    reply.slice(h.index + h[0].length, headings[i+1]?.index).trim());
  if (values.some(s => !s)) return { result: reply };
  const [result,reference,verification,gaps] = values;
  return { result, reference, verification, gaps };
}
