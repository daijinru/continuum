// CSV and TSV exports share the same quoted-field rules. Keep empty fields
// and embedded line breaks. Never guess numbers, formulas or column types.
export function readTable(
  text: string,
  separator: "," | "\t",
): string[][] | undefined {
  const rows: string[][] = [];
  let columns: string[] = [];
  let value = "",
    quoted = false,
    closed = false;
  const field = () => {
    columns.push(value);
    value = "";
    closed = false;
  };
  function record() {
    if (!columns.length && !value && !closed) return true;
    field();
    if (rows.length && rows[0].length !== columns.length) return false;
    rows.push(columns);
    columns = [];
    return true;
  }
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === separator) field();
    else if (c === "\n" || c === "\r") {
      if (!record()) return;
      if (c === "\r" && text[i + 1] === "\n") i++;
    } else if (closed) return;
    else if (c === '"') {
      if (value) return;
      quoted = true;
    } else value += c;
  }
  if (quoted || !record() || !rows.some((row) => row.some((v) => v.trim())))
    return;
  return rows;
}

export function numericCell(value: string) {
  // Never convert a zero-padded identifier or a value Excel will round.
  return (
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) &&
    value.replace(/\D/g, "").length <= 15
  );
}
// Preserve each parsed cell. An empty single-column record needs quotes
// so a reader can distinguish it from a blank physical line.
export function writeTable(rows: string[][], separator: "," | "\t") {
  return rows
    .map((row) =>
      row
        .map((cell) =>
          cell.includes(separator) ||
          /["\r\n]/.test(cell) ||
          (!cell && row.length === 1)
            ? '"' + cell.replaceAll('"', '""') + '"'
            : cell,
        )
        .join(separator),
    )
    .join("\r\n");
}

// Only an explicit UTC offset can establish elapsed time across time zones.
export function instant(value: string) {
  const match =
    /^([1-9]\d{3})-(\d\d)-(\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.exec(
      value,
    );
  if (!match || match[7] === "-00:00") return;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  if (date.toISOString().slice(0, 10) !== value.slice(0, 10)) return;
  const millis = Date.parse(value.replace(" ", "T"));
  if (Number.isFinite(millis) && new Date(millis).getUTCFullYear() <= 9999)
    return millis;
}
