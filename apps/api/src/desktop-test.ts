import {
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";

// A local HTTP request alone can never authorize execution outside the sandbox.
// Pin a single grant to an owner-created file outside the project.
export function identity(path: string) {
  const stat = statSync(path, { bigint: true });
  return JSON.stringify([path, String(stat.dev), String(stat.ino)]);
}

export function receiptPath(home: string, id: string) {
  return join(home, "desktop-test-" + z.string().uuid().parse(id) + ".json");
}
export function desktopReceipt(
  home: string,
  id: string,
  path: string,
  argv: string,
  launch = false,
) {
  try {
    const file = receiptPath(home, id);
    const stat = lstatSync(file);
    const rel = relative(path, realpathSync(file));
    const valid =
      stat.isFile() &&
      stat.size < 100000 &&
      (rel.startsWith(".." + sep) || isAbsolute(rel)) &&
      stat.uid === process.getuid?.() &&
      (stat.mode & 0o077) === 0;
    if (!valid) return false;
    const receipt = readFileSync(file, "utf8");
    const expected = { id, directory: identity(path), argv };
    if (receipt === JSON.stringify(expected)) return true;
    if (receipt !== JSON.stringify({ ...expected, singleRun: true }))
      return false;
    // Consume before dispatch, never on settings reads or retry preflight.
    // A failed launch cannot restore permission or trigger another launch.
    if (launch) unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}
