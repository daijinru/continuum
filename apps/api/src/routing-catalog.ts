import type { Row, Store } from "./db.ts";

// Fit the common case in one routing call; explicit names are resolved against
// all assignments even if the matching row fell outside the model's directory.
const limit = 12;
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const normalize = (value: string) =>
  value.normalize("NFKC").toLowerCase().trim();
const projected = (g: Row) => ({
  id: String(g.id),
  title: String(g.title),
  state: String(g.state),
});
const tokenChar = /[\p{Script=Latin}\p{Number}_]/u;

function mentionAt(haystack: string, needle: string) {
  if (!needle) return -1;
  for (
    let i = haystack.indexOf(needle);
    i >= 0;
    i = haystack.indexOf(needle, i + 1)
  ) {
    if (
      (!tokenChar.test(needle[0]) || !tokenChar.test(haystack[i - 1] ?? "")) &&
      (!tokenChar.test(needle.at(-1)!) ||
        !tokenChar.test(haystack[i + needle.length] ?? ""))
    )
      return i;
  }
  return -1;
}

const contains = (source: string, token: string) => mentionAt(source, token) >= 0;

export function routingProjects(db: Store, text: string) {
  const directory = db.all(`SELECT DISTINCT w.name, w.enabled FROM authorized_projects p
    JOIN workspaces w ON w.id=p.workspace_id ORDER BY w.name,w.enabled`);
  const shortened = directory.length > limit;
  const source = normalize(text);
  // Prefer the user's order of mention. Where two names start at the same
  // place, the longer name identifies the more specific project.
  const relevant = shortened
    ? directory
        .map(project => ({project, at: mentionAt(source, normalize(project.name))}))
        .filter(match => match.at >= 0)
        .sort((a, b) => a.at - b.at || b.project.name.length - a.project.name.length)
        .slice(0, limit)
        .map(match => match.project)
    : directory;
  return {
    shortened,
    projects: relevant.map(p => ({name: String(p.name), enabled: !!p.enabled})),
  };
}

export function routingCatalog(
  goals: Row[],
  text: string,
  bound: string[],
  focus: string,
) {
  if (goals.length <= limit)
    return { goals: goals.map(projected), shortened: false };
  const source = normalize(text);
  const words = [
    ...new Set(
      [...segmenter.segment(source)]
        .filter((w) => w.isWordLike && w.segment.length >= 2)
        .map((w) => w.segment),
    ),
  ];
  const directed = new Set(bound);
  const candidates = goals
    .map((goal) => {
      const title = normalize(goal.title);
      let priority = directed.has(goal.id)
        ? 4
        : contains(source, title) || source.includes(goal.id)
          ? 3
          : goal.id === focus
            ? 2
            : 0;
      const overlap = words.reduce(
        (total, w) => total + (contains(title, w) ? w.length : 0),
        0,
      );
      if (!priority && overlap) priority = 1;
      return { goal, priority, overlap };
    })
    .filter(
      ({ goal, priority }) =>
        priority || !["completed", "archived"].includes(goal.state),
    );
  // The input is already ordered by most recent update. Stable sorting keeps
  // that order for ties, but never treats recency as permission to mutate.
  candidates.sort((a, b) => b.priority - a.priority || b.overlap - a.overlap);
  return {
    goals: candidates.slice(0, limit).map((c) => projected(c.goal)),
    shortened: true,
  };
}

export const directedActions = new Set([
  "pause",
  "stop",
  "resume",
  "continue",
  "preference",
  "rerun",
  "reschedule",
  "status",
]);

export function matchingGoalNames(goals: Row[], name: string, minFragmentLength = 2) {
  const token = normalize(name);
  if (!token || !/[\p{L}\p{N}]/u.test(token)) return [];
  const exact = goals.filter(g => normalize(g.title) === token);
  if (exact.length || token.length < minFragmentLength) return exact;
  return goals.filter(g => contains(normalize(g.title), token));
}

// A directory entry is a hint. A literal mention must resolve to the same
// unique goal across the whole catalog; an explicit reply narrows that scope.
export function resolveCatalogTarget(
  goals: Row[],
  visible: ReadonlySet<string>,
  shortened: boolean,
  target: string,
  text: string,
  bound: string[],
  focus: string,
): string {
  const source = normalize(text),
    token = normalize(target);
  if (!token) return "";
  const selected = goals.find((g) => g.id === target);
  if (selected) {
    if (!visible.has(target) && !source.includes(target)) return "";
    if ((bound.length === 1 && bound[0] === target) || source.includes(target))
      return target;
    const name = normalize(selected.title);
    if (goals.filter((g) => normalize(g.title) === name).length !== 1)
      return "";
    // Free text from a truncated directory must independently identify its
    // destination. A model-selected UUID alone cannot bind an unrelated job.
    return !shortened || contains(source, name) || target === focus
      ? target
      : "";
  }
  if (!shortened || !contains(source, token) || !/[\p{L}\p{N}]/u.test(token))
    return "";
  const matches = matchingGoalNames(goals, token);
  if (bound.length === 1 && matches.some((g) => g.id === bound[0]))
    return bound[0];
  return matches.length === 1 ? matches[0].id : "";
}
