import { grade, score } from "./grade.mjs";

export function gradeAttempt(lane, task, path, result) {
  try {
    const issues = grade(task, path);
    const { pass, artifactPass } = score(lane, result, issues, !!task.check);
    return { pass, artifactPass, ...result, issues };
  } catch {
    // The run already consumed resources. Preserve only its accounting data.
    const { route, models, calls, tokens, usage } = result;
    return {
      ...(route && { route }),
      models,
      calls,
      tokens,
      usage,
      artifactPass: false,
      pass: false,
      status: "error",
      reason: "Runner failure",
    };
  }
}
