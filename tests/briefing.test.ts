import test from "node:test";
import assert from "node:assert/strict";
import { outline } from "../apps/web/src/briefing.ts";

test("outline keeps heading order, ordered steps and repeated continuation headings", () => {
  const pages = outline(
    "# Review\n\n## Next\n\n" +
      Array.from({ length: 9 }, (_, i) => i + 1 + ". **Task** " + i).join("\n"),
  );
  assert.deepEqual(
    pages.map((p) => [p.heading, p.points.length]),
    [
      ["Review", 0],
      ["Next", 3],
      ["Next", 3],
      ["Next", 3],
    ],
  );
  assert.equal(pages.at(-1)?.points[2], "9. Task 8");
});
test("unsupported or oversized briefings fail rather than silently losing content", () => {
  const start = "# Brief\n## Work\n";
  for (const part of [
    "",
    "~~do not ship~~",
    "![chart](https://example.invalid)",
    "- [ ] task",
    "# second",
    "### nested",
    "a|b\n---|---\n1|2",
    "- a\n  - b",
    "<script>x</script>",
    "x".repeat(513),
    "- note\n".repeat(93),
  ]) {
    assert.throws(
      () => outline(start + part),
      "Unsupported outline " + part.slice(0, 30),
    );
  }
  assert.throws(() => outline("No heading\n## Work\nDone"));
  assert.throws(() => outline("# Title\n\nLead\n\nOther\n## Work\nDone"));
  assert.equal(outline(start + "- task\n".repeat(92)).length, 24);
});
