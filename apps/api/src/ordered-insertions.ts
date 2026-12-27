import { requirementDigest } from "./delivery-requirements.ts";

export type InsertionPair = [string, string];

function lines(text: string) {
  return text
    .split(/\r?\n/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Only derive relationships explicitly requested by the change log. We do
// not build the finished document, assign line numbers or select a verdict.
export function approvedEdits(base: string, edits: string) {
  const clauses = new Map<string, string>();
  const source = lines(base);
  const changes = lines(edits);
  if (source.length > 256 || changes.length > 128) return;
  if (source[0]?.startsWith("# ")) source.shift();
  for (const line of source) {
    const match = /^\[([A-Za-z0-9_-]{1,32})\]\s+(.{1,1024})$/u.exec(line);
    if (!match || clauses.has(match[1])) return;
    clauses.set(match[1], match[2]);
  }
  const batches = new Map<number, string>();
  for (const line of changes) {
    const match =
      /^批次\s*(\d{1,9})\s*(已批准|待批准|已撤回|未批准|已拒绝)[。:：]\s*(.{1,1200})$/u.exec(
        line,
      );
    if (!match || batches.has(Number(match[1]))) return;
    batches.set(Number(match[1]), match[2] === "已批准" ? match[3] : "");
  }
  const seen = new Set(clauses.keys());
  const links: InsertionPair[] = [];
  for (const [, change] of [...batches].sort(([a], [b]) => a - b)) {
    if (!change) continue;
    const replace =
      /^(?:将|把)\s*([A-Za-z0-9_-]{1,32})\s*替换为「([^「」]{1,1024})」。?$/u.exec(
        change,
      );
    if (replace) {
      if (!clauses.has(replace[1])) return;
      clauses.set(replace[1], replace[2]);
      continue;
    }
    const remove =
      /^删除\s*([A-Za-z0-9_-]{1,32}(?:、[A-Za-z0-9_-]{1,32})*)。?$/u.exec(
        change,
      );
    if (remove) {
      for (const key of remove[1].split("、")) if (!clauses.delete(key)) return;
      continue;
    }
    const insert =
      /^在\s*([A-Za-z0-9_-]{1,32})\s*(前|后)插入\s*([A-Za-z0-9_-]{1,32})\s*「([^「」]{1,1024})」。?$/u.exec(
        change,
      );
    if (!insert) return;
    const [, anchor, side, id, value] = insert;
    // Two insertions at the same location can invalidate prior adjacency.
    if (
      !clauses.has(anchor) ||
      seen.has(id) ||
      links.some((pair) => pair.includes(anchor)) ||
      links.length >= 8
    )
      return;
    seen.add(id);
    clauses.set(id, value);
    links.push(side === "前" ? [id, anchor] : [anchor, id]);
  }
  const values = [...clauses.values()];
  if (new Set(values).size !== values.length) return;
  const pairs: InsertionPair[] = [];
  for (const [a, b] of links) {
    const left = clauses.get(a),
      right = clauses.get(b);
    if (left && right)
      pairs.push([requirementDigest(left), requirementDigest(right)]);
  }
  // Ambiguous whitespace in literal changes cannot establish exact wording.
  const clausesDigest =
    values.length && values.every((v) => v === v.trim())
      ? requirementDigest(values.sort())
      : undefined;
  return { pairs, clauses: clausesDigest };
}

export function insertionPairs(base: string, edits: string): InsertionPair[] {
  return approvedEdits(base, edits)?.pairs ?? [];
}

// Compare wording independently of position. Keep duplicate entries in the
// sorted list so repeating a clause cannot compensate for a missing one.
export function clausesMatch(text: string, digest: string) {
  const rows = lines(text);
  if (rows[0]?.startsWith("# ")) rows.shift();
  if (!rows.length || rows.length > 384) return false;
  const clauses: string[] = [];
  for (const row of rows) {
    const item = /^\d{1,4}[.、)]\s*(.{1,1024})$/u.exec(row);
    if (!item) return false;
    clauses.push(item[1]);
  }
  return requirementDigest(clauses.sort()) === digest;
}

// The texts must each have a unique exact match. An omitted or paraphrased
// clause needs a different check and is never proof of a position error.
export function misplaced(text: string, pairs: InsertionPair[]) {
  const rows = lines(text);
  if (rows[0]?.startsWith("# ")) rows.shift();
  if (!rows.length || rows.length > 384) return false;
  const positions = new Map<string, number>();
  for (const [i, row] of rows.entries()) {
    const item = /^\d{1,4}[.、)]\s*(.+)$/u.exec(row);
    if (!item) return false;
    const hash = requirementDigest(item[1]);
    positions.set(hash, positions.has(hash) ? -1 : i);
  }
  return pairs.some(([a, b]) => {
    const left = positions.get(a) ?? -1,
      right = positions.get(b) ?? -1;
    return left >= 0 && right >= 0 && left + 1 !== right;
  });
}
