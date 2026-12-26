// Only a complete handoff is structured. Never infer permissions, status or
// instructions from a member's references or from partial headings.
export const handoffGuide =
  "交付时用四个行首标签，依次写「成果：」「位置：」「验证：」「待核实：」。" +
  "成果写结论或作品，位置按需求列出可直接查阅的章节、符号、用例名或行号，大文件勿只列文件名。如产出文件，位置写项目相对路径。验证对应列出实测依据与范围，待核实写缺口。没有则写无，不编造。";

export function memberResult(reply: string) {
  const headings = [
    ...reply.matchAll(
      /^(成果|位置|验证|待核实|Outcome|References|Verification|Gaps)[：:]/gm,
    ),
  ];
  const labels = headings.map((h) => h[1]).join("/");
  if (
    headings[0]?.index !== 0 ||
    (labels !== "成果/位置/验证/待核实" &&
      labels !== "Outcome/References/Verification/Gaps")
  )
    return { result: reply };
  const values = headings.map((h, i) =>
    reply.slice(h.index + h[0].length, headings[i + 1]?.index).trim(),
  );
  if (values.some((s) => !s)) return { result: reply };
  const [result, reference, verification, gaps] = values;
  return { result, reference, verification, gaps };
}

// This is a presentation bound in characters, not a token estimate. Short
// fields take only their actual space before long reports share the balance.
export function fitReports(
  reports: ReturnType<typeof memberResult>[],
  budget: number,
  role: "supply" | "verify" | "summary" | "work",
) {
  const limit = { supply: 4000, verify: 8000, summary: 16000, work: 12000 }[
    role
  ];
  let room = Math.min(limit, Math.max(4000, Math.floor(budget / 12)));
  const fields = reports
    .flatMap((report) =>
      (["gaps", "reference", "verification", "result"] as const).flatMap(
        (key) => {
          const value = report[key];
          return value ? [{ report, key, value }] : [];
        },
      ),
    )
    .sort((a, b) => a.value.length - b.value.length);
  const marker = "…[节选]…";
  for (const [index, { report, key, value }] of fields.entries()) {
    const share = Math.floor(room / (fields.length - index));
    if (value.length <= share) {
      room -= value.length;
      continue;
    }
    const size = Math.floor((share - marker.length) / 2);
    const head = value.slice(0, size).replace(/[\uD800-\uDBFF]$/, "");
    const tail = value.slice(-size).replace(/^[\uDC00-\uDFFF]/, "");
    const omitted = value.length - head.length - tail.length;
    const item = report as typeof report & { omitted?: number };
    item[key] = head + marker + tail;
    item.omitted = (item.omitted ?? 0) + omitted;
    room -= item[key].length;
  }
  return reports;
}
