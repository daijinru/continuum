import {
  instant,
  readTable,
} from "../../../packages/contracts/src/table-data.ts";

type Cell = { row: number; col: number; at: number };
type Pair = { a: Cell; b: Cell; delta: number; nearby: boolean };

// Arithmetic hints only. Cell contents never become instructions or a verdict.
export function tableIntervals(
  text: string,
  separator: "," | "\t",
  seconds: number,
): string {
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || text.length > 65536)
    return "";
  const rows = readTable(text, separator);
  if (!rows || rows.length > 201 || rows[0].length > 32) return "";

  const times: Cell[] = [];
  const labels: string[][] = [];
  for (const [row, fields] of rows.entries()) {
    if (!row) continue; // Header
    labels[row] = [];
    for (const [col, raw] of fields.entries()) {
      const value = raw.trim();
      const at = instant(value);
      if (at !== undefined) {
        if (times.length >= 256) return "";
        times.push({ row, col, at });
      } else {
        // Do not silently drop a local time or an invalid calendar date from a series.
        if (/^\d{4}-\d{2}-\d{2}[Tt ]\d/.test(value)) return "";
        if (value) labels[row][col] = value;
      }
    }
  }

  // A shared field can prioritize a candidate but cannot establish ownership.
  times.sort((a, b) => a.at - b.at);
  const pairs: Pair[] = [];
  for (const [i, a] of times.entries()) {
    for (let j = i + 1; j < times.length; j++) {
      const b = times[j];
      const elapsed = (b.at - a.at) / 1000;
      const delta = elapsed - seconds;
      if (delta > 60) break;
      if (elapsed && delta < -60) continue;
      const nearby =
        a.row === b.row ||
        (a.col === b.col &&
          labels[a.row].some((v, k) => v === labels[b.row][k]));
      pairs.push({ a, b, delta, nearby });
    }
  }
  if (!pairs.length) return "";
  pairs.sort(
    (x, y) =>
      Number(y.nearby) - Number(x.nearby) ||
      Math.abs(x.delta) - Math.abs(y.delta),
  );
  const position = ({ row, col }: Cell) => `R${row + 1}C${col + 1}`;
  return [
    `时间边界参考，阈值为 ${seconds} 秒，以下为部分同刻或距阈值 60 秒内的时间对，非穷举。按非空记录计，行列从 1 开始，表头为第 1 行。请自行核实记录关联和业务规则。`,
    ...pairs
      .slice(0, 12)
      .map(
        ({ a, b, delta }) =>
          `${position(a)} → ${position(b)}：相差 ${delta + seconds} 秒，较阈值 ${delta > 0 ? "+" : ""}${delta} 秒`,
      ),
  ].join("\n");
}
