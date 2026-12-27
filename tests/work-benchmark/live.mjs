// Explicit opt-in. Never read production assignments or run generated code on the host.
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { operations } from "./operations.mjs";
import { office } from "./office.mjs";
import { development } from "./development.mjs";
import { grade, score } from "./grade.mjs";
import { team } from "./team.mjs";

const { values: options } = parseArgs({
  options: {
    live: { type: "boolean" },
    "user-settings": { type: "boolean" },
    keep: { type: "boolean" },
    lane: { type: "string" },
    tasks: { type: "string" },
    trial: { type: "string", default: "1" },
  },
});
const lanes = ["codex", "claude", "bot", "team", "auto"];
const trial = Number(options.trial);
const cases = [...operations, ...office, ...development];
const ids = options.tasks?.split(",") ?? cases.map((c) => c.id.slice(0, 2));
const selected = cases.filter((c) => ids.includes(c.id.slice(0, 2)));
if (
  !options.live ||
  !Number.isSafeInteger(trial) ||
  trial < 1 ||
  !lanes.includes(options.lane) ||
  !selected.length ||
  selected.length !== ids.length
)
  throw new Error(
    "Use --live --lane codex|claude|bot|team|auto [--trial 1] [--tasks 01,02] [--user-settings] [--keep]",
  );
if (options["user-settings"]) {
  for (const key of Object.keys(process.env))
    if (key.startsWith("ANTHROPIC_") || key === "CLAUDE_CODE_OAUTH_TOKEN")
      delete process.env[key];
}
const lane = options.lane;
const direct = ["codex", "claude"].includes(lane);
const execute = direct ? (await import("./solo.mjs")).solo : team;
const git = (...args) =>
  execFileSync("git", args, {
    cwd: import.meta.dirname,
    encoding: "utf8",
  }).trim();
const revision =
  git("rev-parse", "HEAD") +
  (git(
    "status",
    "--porcelain",
    "--",
    "../../apps/api/src",
    "../../packages/*/src",
    "../../migrations",
    ".",
  )
    ? "-dirty"
    : "");
const grader = readFileSync(new URL("./grade.mjs", import.meta.url), "utf8");
for (const task of selected) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-work-")));
  const path = join(root, "project");
  const start = Date.now();
  const id = task.id;
  const prompt =
    task.request +
    "\n请在当前工作目录实际交付文件，仅写入指定成果文件，保留其他文件原样。不要联网、提交、发布。用中文简短回复。";
  const writer = Number(id.slice(0, 2)) % 2 ? "codex" : "claude";
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        prompt,
        task.inputs,
        task.expected,
        task.check,
        writer,
        grader,
        !!options["user-settings"],
      ]),
    )
    .digest("hex");
  const meta = {
    id,
    lane,
    trial,
    revision,
    fingerprint,
    route: direct ? "direct" : "none",
  };
  try {
    mkdirSync(path);
    for (const [name, text] of Object.entries(task.inputs))
      writeFileSync(join(path, name), text);
    const result = await execute({
      home: join(root, "data"),
      provider: lane,
      writer,
      path,
      prompt,
      timeout: 240000,
      check: task.check,
    });
    const issues = grade(task, path);
    const { pass, artifactPass } = score(lane, result, issues, !!task.check);
    console.log(
      JSON.stringify({
        ...meta,
        pass,
        artifactPass,
        ...result,
        issues,
        ms: Date.now() - start,
        ...(options.keep && { root }),
      }),
    );
    if (!pass) process.exitCode = 1;
  } catch {
    console.log(
      JSON.stringify({
        ...meta,
        artifactPass: false,
        pass: false,
        status: "error",
        reason: "Runner failure",
        ms: Date.now() - start,
        ...(options.keep && { root }),
      }),
    );
    process.exitCode = 1;
  } finally {
    if (!options.keep) rmSync(root, { recursive: true, force: true });
  }
}
