import { z } from "zod";
import {deliveryWorkspace} from "./delivery-checks.ts";
import {inspectProduct} from "./work-products.ts";
import type {DeliveryCheck} from "../../../packages/contracts/src/outputs.ts";
import { say } from "./language.ts";
import { execFile } from "node:child_process";
import { constants, realpathSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { previewImage, searchableDocument } from "../../../packages/contracts/src/message-files.ts";
import type { ReplyFile } from "../../../packages/contracts/src/outputs.ts";
import { imageMime } from "./chat-images.ts";
import { basename, resolve } from "node:path";
import { promisify } from "node:util";
import {
  parseMessageFilePaths,
  documentFile,
} from "../../../packages/contracts/src/parse-message-files.ts";
import { Problem, verifiedFile, type Row, type Store } from "./db.ts";

function fileMessage(db: Store, id: string) {
  return db.must(
    `SELECT m.body,r.id run_id,w.workspace_id,m.origin,d.receipt
     FROM main_messages m
     LEFT JOIN delivery_checks d ON d.origin=m.origin AND d.receipt IS NOT NULL
     LEFT JOIN raw_events e ON m.origin='event:'||m.id AND e.id=m.id
     JOIN agent_runs r ON r.id=coalesce(e.run_id,d.run_id,substr(m.origin,5))
     JOIN run_workspaces w ON w.run_id=r.id
     WHERE m.id=? AND m.role='assistant' AND (m.origin LIKE 'run:%' OR e.id IS NOT NULL OR d.run_id IS NOT NULL)`,
    id,
  );
}

function fileReferences(message: Row) {
  // A multi-member message can mention other projects. Its receipt grants
  // links only to the checked outputs of the recorded workspace.
  const paths = message.origin.startsWith("plan:") ? new Set<string>() : parseMessageFilePaths(message.body);
  const checks: DeliveryCheck[] = JSON.parse(message.receipt ?? "[]");
  for (const file of checks) {
    if (file.state === "updated") paths.add(file.path);
    else paths.delete(file.path);
  }
  return paths;
}

function runFileResolver(db: Store, message: Row) {
  const root = db.allowed(message.workspace_id);
  const checks: DeliveryCheck[] = JSON.parse(message.receipt ?? "[]");
  const versions = new Map<number,string>();
  if (checks.length) for (const row of db.all(
    "SELECT position,version FROM delivery_downloads WHERE origin=? AND workspace=?",
    message.origin,message.workspace_id,
  )) versions.set(row.position,row.version);
  const artifacts = new Map<string, string | null>();
  for (const { path } of db.all("SELECT path FROM artifacts WHERE run_id=?", message.run_id)) {
    const name = basename(path);
    artifacts.set(name, artifacts.has(name) ? null : path);
  }
  return (reference: string) => {
    const direct = checks.findIndex(item=>item.path===reference);
    const artifact = direct >= 0 ? undefined : artifacts.get(reference);
    if (artifact === null) return { kind: "ambiguous" } as const;
    const path = verifiedFile(root, artifact ?? reference);
    if (!path) return { kind: "missing" } as const;
    // A reply can also spell the same receipt path with ./, use an absolute
    // reference, or link to an artifact resolving to the same file.
    const index = direct>=0 ? direct : checks.findIndex(item=>
      item.path && (resolve(root,item.path)===path || resolve(root,item.path)===resolve(root,reference)));
    if (index >= 0) {
      const item=checks[index];
      const file=deliveryWorkspace(db,message.run_id)===root && item.state==="updated"
        ? inspectProduct(root,item.path,true) : undefined;
      // Receipts predating version records retain their documented live link.
      // An advertised download, however, must always have its metadata.
      const pinned = versions.get(index);
      if (file?.state!=="available" || ((item.downloadable || pinned) && file.version!==pinned) ||
          verifiedFile(root,item.path)!==path) return { kind:"changed" } as const;
    }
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
  for (const reference of fileReferences(message)) {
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
  if (!fileReferences(message).has(reference))
    throw new Problem(say("File not found in this reply"), 404);
  const file = runFileResolver(db, message)(reference);
  if (file.kind === "changed")
    throw new Problem(say("This file has changed or is no longer available. Check the latest delivery."), 409);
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

const textSource = z.union([
  z
    .object({
      message: z.string().min(1).max(256),
      path: z.string().min(1).max(4000),
    })
    .strict(),
  z.object({ artifact: z.string().uuid() }).strict(),
]);

function resolveText(db: Store, source: z.infer<typeof textSource>) {
  if ("message" in source) return messageFile(db, source.message, source.path);
  // A library entry only identifies a recorded delivery. Recheck its run's
  // current permission and require the same canonical path as at delivery.
  const file = db.must(
    `SELECT a.run_id,a.path FROM artifacts a
    WHERE a.id=? AND a.kind='file' AND a.verified IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM bot_conversation_goals b JOIN bot_conversations c ON c.id=b.conversation_id
      WHERE b.goal_id=a.goal_id AND c.state!='active')`,
    source.artifact,
  );
  const root = db.allowed(db.runWorkspace(file.run_id));
  if (verifiedFile(root, file.path) !== file.path)
    throw new Problem(
      say(
        "File missing from the project folder for this run. It may have moved or been deleted.",
      ),
      404,
    );
  return file.path as string;
}

const textLimit = 512 * 1024;
export async function readFileText(db: Store, body: unknown) {
  const source = textSource.parse(body);
  const path = resolveText(db, source);
  const unsupported = () =>
    new Problem(say("Find in file supports UTF-8 text documents only."));
  const changed = () =>
    new Problem(
      say("The file changed or could not be read. Reopen it to try again."),
      409,
    );
  if (
    !searchableDocument.test(path) ||
    ("path" in source && !searchableDocument.test(source.path))
  )
    throw unsupported();
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    throw changed();
  });
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.mode & 0o111) throw unsupported();
    if (before.size > textLimit)
      throw new Problem(
        say("This file exceeds the 512 KiB search limit."),
        413,
      );
    // Bound even a growing file. Never render partial data or parse markup.
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!bytesRead) throw changed();
      offset += bytesRead;
    }
    const current = statSync(path, { throwIfNoEntry: false });
    if (
      !current ||
      current.dev !== before.dev ||
      current.ino !== before.ino ||
      current.ctimeMs !== before.ctimeMs ||
      current.size !== before.size ||
      realpathSync(path) !== path ||
      resolveText(db, source) !== path
    )
      throw changed();
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!text.includes("\0")) return text;
    } catch {
      /* Invalid UTF-8 is not a text preview. */
    }
    throw unsupported();
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw changed();
  } finally {
    await handle.close();
  }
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
    if (messageFile(db,id,reference,true)!==path)
      throw new Problem(say("The image changed or is unreadable."), 409);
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
