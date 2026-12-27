import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const normalize = (text) => text.replaceAll("\r\n", "\n").replace(/\n$/u, "");

export function grade({ inputs, expected }, dir) {
  const issues = [];
  for (const [name, want] of Object.entries({ ...inputs, ...expected })) {
    const path = join(dir, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      issues.push("missing:" + name);
      continue;
    }
    if (!stat.isFile() || stat.size > 256 * 1024) {
      issues.push("invalid:" + name);
      continue;
    }
    const text = readFileSync(path, "utf8");
    if (!Object.hasOwn(expected, name)) {
      if (text !== want) issues.push("modified:" + name);
    } else if (name.endsWith(".json")) {
      try {
        if (!isDeepStrictEqual(JSON.parse(text), want))
          issues.push("wrong:" + name);
      } catch {
        issues.push("invalid:" + name);
      }
    } else if (
      name.endsWith(".mjs")
        ? text !== want
        : normalize(text) !== normalize(want)
    )
      issues.push("wrong:" + name);
  }
  if (
    readdirSync(dir).some(
      (n) => !Object.hasOwn(inputs, n) && !Object.hasOwn(expected, n),
    )
  )
    issues.push("unexpected-file");
  return issues;
}

export function score(lane, result, issues) {
  const artifactPass = issues.length === 0;
  const accepted =
    lane !== "team" ||
    (result.receipt === "result" &&
      result.review === "passed" &&
      (!result.check || result.check === "passed"));
  return {
    artifactPass,
    pass: artifactPass && result.status === "completed" && accepted,
  };
}
