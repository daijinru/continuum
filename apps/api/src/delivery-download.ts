import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { type DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { Problem, type Store } from "./db.ts";
import { deliveryWorkspace, canDownload } from "./delivery-checks.ts";
import { inspectProduct, fileVersion } from "./work-products.ts";
import { say } from "./language.ts";

const changed = () =>
  new Problem(
    say(
      "This file has changed or is no longer available. Check the latest delivery.",
    ),
    409,
  );

// The client can only choose a position on this receipt. Validate the path
// and the open descriptor against the recorded file before releasing bytes.
function pinnedDownload(db: Store, id: string, index: number) {
  const row = db.one(
    `SELECT v.workspace,v.version,d.receipt,d.run_id FROM main_messages m
 JOIN delivery_checks d USING(origin) JOIN delivery_downloads v USING(origin)
 WHERE m.id=? AND m.role='assistant' AND v.position=?`,
    id,
    index,
  );
  if (!row) throw changed();
  const item: DeliveryCheck | undefined = JSON.parse(row.receipt)[index];
  if (
    !item?.downloadable ||
    item.state !== "updated" ||
    !item.bytes ||
    !canDownload(item.path, item.bytes)
  )
    throw changed();
  const { path, bytes } = item;
  const locate = () => {
    const root = deliveryWorkspace(db, row.run_id);
    if (!root || db.runWorkspace(row.run_id) !== row.workspace) throw changed();
    const file = inspectProduct(root, path, true);
    if (
      file.state !== "available" ||
      file.version !== row.version ||
      file.bytes !== bytes
    )
      throw changed();
    return join(root, path);
  };
  return { locate, path, bytes, version: row.version };
}

export function verifyDownloads(db: Store, id: string, indices: number[]) {
  for (const index of indices) pinnedDownload(db, id, index).locate();
  return true;
}

export async function downloadDelivery(db: Store, id: string, index: number) {
  const { locate, path, bytes, version } = pinnedDownload(db, id, index);
  const location = locate();
  const handle = await open(
    location,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    throw changed();
  });
  try {
    const check = async () => {
      const stat = await handle.stat({ bigint: true });
      if (
        !stat.isFile() ||
        stat.nlink !== 1n ||
        stat.mode & 0o111n ||
        fileVersion(stat) !== version
      )
        throw changed();
    };
    await check();
    const data = Buffer.alloc(bytes);
    let offset = 0;
    while (offset < bytes) {
      const { bytesRead } = await handle.read(
        data,
        offset,
        bytes - offset,
        offset,
      );
      if (!bytesRead) throw changed();
      offset += bytesRead;
    }
    await check();
    if (locate() !== location) throw changed();
    return { data, name: basename(path) };
  } catch {
    throw changed();
  } finally {
    await handle.close();
  }
}
