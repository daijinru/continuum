import { say } from "./language.ts";
import { execFile } from "node:child_process";
import { constants, realpathSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { previewImage } from "../../../packages/contracts/src/message-files.ts";
import type { ReplyFile } from "../../../packages/contracts/src/outputs.ts";
import { imageMime } from "./chat-images.ts";
import { basename } from "node:path";
import { promisify } from "node:util";
import {
  parseMessageFilePaths,
  documentFile,
} from "../../../packages/contracts/src/parse-message-files.ts";
import { Problem, verifiedFile, type Row, type Store } from "./db.ts";

function fileMessage(db: Store, id: string) {
  return db.must(
    `SELECT m.body,r.id run_id,w.workspace_id
     FROM main_messages m
     LEFT JOIN raw_events e ON m.origin='event:'||m.id AND e.id=m.id
     JOIN agent_runs r ON r.id=coalesce(e.run_id,substr(m.origin,5))
     JOIN run_workspaces w ON w.run_id=r.id
     WHERE m.id=? AND m.role='assistant' AND (m.origin LIKE 'run:%' OR e.id IS NOT NULL)`,
    id,
  );
}

function runFileResolver(db: Store, message: Row) {
  const root = db.allowed(message.workspace_id);
  const artifacts = new Map<string, string | null>();
  for (const { path } of db.all("SELECT path FROM artifacts WHERE run_id=?", message.run_id)) {
    const name = basename(path);
    artifacts.set(name, artifacts.has(name) ? null : path);
  }
  return (reference: string) => {
    const artifact = artifacts.get(reference);
    if (artifact === null) return { kind: "ambiguous" } as const;
    const path = verifiedFile(root, artifact ?? reference);
    if (!path) return { kind: "missing" } as const;
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) return { kind: "missing" } as const;
    return {
      kind: "found", path,
      canOpen: documentFile.test(path) && !(stat.mode & 0o111),
      canPreview: previewImage.test(path),
    } as const;
  };
}

export function availableMessageFiles(db: Store, id: string): ReplyFile[] {
  const message = fileMessage(db, id);
  const resolveFile = runFileResolver(db, message);
  const available: ReplyFile[] = [];
  for (const reference of parseMessageFilePaths(message.body)) {
    const file = resolveFile(reference);
    if (file.kind !== "found") continue;
    const canOpen = documentFile.test(reference) && file.canOpen;
    const canPreview = previewImage.test(reference) && file.canPreview;
    if (canOpen || canPreview) available.push({ reference, canOpen, canPreview });
  }
  return available;
}

export function messageFile(db: Store, id: string, reference: string, preview = false) {
  const message = fileMessage(db, id);
  if (!parseMessageFilePaths(message.body).has(reference))
    throw new Problem(say("File not found in this reply"), 404);
  const file = runFileResolver(db, message)(reference);
  if (file.kind === "ambiguous")
    throw new Problem(say("Multiple files share that name. Use the full path."), 409);
  if (file.kind === "missing")
    throw new Problem(say("File missing from the project folder for this run. It may have moved or been deleted."), 404);
  if (preview) {
    if (!file.canPreview) throw new Problem(say("Image preview is unavailable for this file."));
  } else if (!file.canOpen) {
    throw new Problem(say("This file type cannot be opened directly."));
  }
  return file.path;
}

export async function readPreview(db: Store, id: string, reference: string) {
  const path = messageFile(db, id, reference, true);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    // Check the opened file as well: a project folder may move during the
    // asynchronous open, including being replaced with a symlink.
    const current = statSync(path);
    if (realpathSync(path) !== path || stat.dev !== current.dev || stat.ino !== current.ino ||
        !stat.isFile() || !stat.size) throw new Problem(say("The image changed or is unreadable."));
    const head = Buffer.alloc(Math.min(4096, stat.size));
    await handle.read(head, 0, head.length, 0);
    let mime: string | undefined = imageMime(head);
    if (/^GIF8[79]a/.test(head.toString("ascii", 0, 6))) mime = "image/gif";
    else if (head.toString("ascii", 0, 2) === "BM") mime = "image/bmp";
    else if (/\.svg$/i.test(path) && /<svg[\s>]/.test(head.toString("utf8")))
      mime = "image/svg+xml";
    if (!mime) throw new Problem(say("Unknown image format"));
    return {
      mime,
      stream: handle.createReadStream({ start: 0, end: stat.size - 1 }),
    };
  } catch (e) {
    await handle.close();
    throw e;
  }
}

export async function openDocument(path: string) {
  if (process.platform !== "darwin" && process.platform !== "linux")
    throw new Problem(say("This system cannot open files automatically."), 501);
  try {
    await promisify(execFile)(
      process.platform === "darwin" ? "/usr/bin/open" : "xdg-open",
      [path],
      { timeout: 10000 },
    );
  } catch {
    throw new Problem(say("Could not open the file. Check that a compatible app is installed."), 503);
  }
}
