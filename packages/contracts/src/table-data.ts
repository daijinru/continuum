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
