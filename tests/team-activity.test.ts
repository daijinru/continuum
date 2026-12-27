import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

async function teamComponents() {
  // Node reads TypeScript directly. Only JSX and style imports need a loader.
  const hooks = registerHooks({
    load(url, context, next) {
      if (url.endsWith(".css"))
        return { format: "module", source: "", shortCircuit: true };
      if (!url.endsWith(".tsx")) return next(url, context);
      const { code } = transformSync(readFileSync(new URL(url)), {
        loader: "tsx",
      });
      return { format: "module", source: code, shortCircuit: true };
    },
  });
  return import("../apps/web/src/TeamActivity.tsx").finally(() =>
    hooks.deregister(),
  );
}

test("team edit counts stay separate from progress, checks and verdicts", async () => {
  const { TeamActivity } = await teamComponents();
  const render = (status: string, editedFiles?: number, acceptance?: string) =>
    renderToStaticMarkup(
      createElement(TeamActivity, {
        root: "project",
        verification: { state: "missing", reason: "Waiting for review" },
        steps: [
          {
            name: "Writer",
            stage: 0,
            run: "run",
            description: "Update report",
            status,
            editedFiles,
            progress: "Checking totals",
            acceptance,
          },
        ],
      }),
    );
  const live = render("running", 1);
  assert.match(live, /Checking totals/);
  assert.match(live, /Changes recorded in 1 file\. Verification pending\./);
  assert.doesNotMatch(live, /before retrying/);
  assert.match(render("running", 31), /Changes recorded in 31 files/);
  const capped = render("running", 32, "Sandbox test failed");
  assert.match(capped, /at least 32 files/);
  assert.match(capped, /Sandbox test failed/);
  assert.match(capped, /Waiting for review/);
  for (const status of ["failed", "interrupted"]) {
    assert.match(
      render(status, 2),
      /Changes recorded in 2 files\. Verification pending\. Check the project files before retrying\./,
    );
    assert.doesNotMatch(render(status), /Changes recorded|before retrying/);
  }
  for (const count of [0, -1, 1.5, 33, undefined])
    assert.doesNotMatch(render("running", count), /Changes recorded/);
  assert.doesNotMatch(render("succeeded", 2), /Changes recorded/);
});

test("Claude check recovery explains the original grant and only offers authorized retries", async () => {
  const { RecoveryActions } = await teamComponents();
  const render = (originalSandboxOnly: boolean, grant?: string) =>
    renderToStaticMarkup(
      createElement(RecoveryActions, {
        root: "task",
        recovery: {
          project: "demo",
          originalSandboxOnly,
          checks: [
            { source: 42, run: "dev", test: true, command: "test", grant },
          ],
        },
      }),
    );
  const unavailable = render(true);
  assert.match(unavailable, /original reusable sandbox/);
  assert.doesNotMatch(
    unavailable,
    /Retry in sandbox|Retry authorized desktop test/,
  );
  const retry = render(true, "grant");
  assert.match(retry, /Retry in sandbox/);
  assert.doesNotMatch(retry, /Retry authorized desktop test/);
  assert.match(render(false), /Only the saved check/);
});
