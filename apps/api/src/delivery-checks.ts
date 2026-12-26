import { emptyTaskFolder, producedDocuments } from "./produced-documents.ts";
import { deliveryFormat, defective } from "./delivery-format.ts";
import { offerRepair, type Gap } from "./delivery-repair.ts";
import { documentFile } from "../../../packages/contracts/src/message-files.ts";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { isAbsolute } from "node:path";
import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import { productPath, inspectProduct } from "./work-products.ts";
import { goalAccess } from "./bot-capabilities.ts";
import { runFolders } from "./bot-folders.ts";
import type { Row, Store } from "./db.ts";

export function canDownload(path: string, bytes: number) {
  return (
    bytes > 0 &&
    bytes <= 32 * 1024 * 1024 &&
    documentFile.test(path) &&
    Buffer.from(path, "utf8").toString("utf8") === path
  );
}

// Only a user-specified output counts. A file mentioned as source material or
// in the model's final answer must not quietly become a required deliverable.
export function requestedOutputs(text: string) {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const explicit =
      /^\s*(?:交付文件|输出文件|deliverable|output file)\s*[:：]\s*(.+)$/iu.exec(
        line,
      );
    if (
      !explicit &&
      /(?:不要|不用|无需|禁止|不必|能否|是否|不想|请勿|别|do not|don't|never|without|[?？])/iu.test(
        line,
      )
    )
      continue;
    const match =
      explicit ??
      /(?:保存为|另存为|导出为|另存到|导出到|\bsave (?:it )?as\b|\bexport (?:it )?to\b)\s*([^,，。；;\n]+)[。.]?\s*$/iu.exec(
        line,
      );
    if (!match) continue;
    const raw = match[1].trim().replace(/[。.]+$/u, "");
    const quoted = /^(?:["“\x60「])(.+)(?:["”\x60」])$/u.exec(raw);
    const name = (quoted?.[1] ?? raw).trim();
    if (
      !explicit &&
      ((!quoted && /\s/u.test(name)) || !/\.[a-z0-9]{1,10}$/iu.test(name))
    )
      continue;
    names.add(name);
  }
  return [...names];
}

type Target = { path: string; stamp?: string; invalid?: boolean };

export function deliveryWorkspace(db: Store, run: string) {
  const owner = db.must(
    "SELECT goal_id,provider FROM agent_runs WHERE id=?",
    run,
  );
  if (owner.provider === "claude" && !goalAccess(db, owner.goal_id).claudeFiles)
    return;
  try {
    const id = db.runWorkspace(run);
    runFolders(db, owner.goal_id, id);
    return db.allowed(id);
  } catch {
    return;
  }
}

export function captureDelivery(db: Store, run: Row, request: string) {
  const team = db.one(
    `SELECT t.root,m.body FROM team_dispatch t
 JOIN main_refs r ON t.root=r.goal_id JOIN main_messages m ON m.id=r.message_id
 WHERE t.dispatch_key=? AND m.role='user' ORDER BY m.seq LIMIT 1`,
    run.key,
  );
  const repair = db.one(
    "SELECT gaps FROM file_repairs WHERE message=?",
    run.key,
  );
  if (
    !team &&
    !repair &&
    !db.one(
      "SELECT 1 FROM main_tasks WHERE goal_id=? AND mode='work'",
      run.goal_id,
    )
  )
    return;
  const origin = team ? "plan:" + team.root : "run:" + run.id;
  if (team && db.one("SELECT 1 FROM delivery_checks WHERE origin=?", origin))
    return;
  const names: string[] = repair
    ? JSON.parse(repair.gaps).map((gap: Target) => gap.path)
    : requestedOutputs(team?.body ?? request);
  if (!names.length) {
    // A reply to an outstanding worker question continues the original
    // delivery. A separate follow-up or a different project does not.
    if (!team)
      db.run(
        `INSERT INTO delivery_checks(origin,run_id,baseline)
         SELECT ?,?,d.baseline FROM followup_questions f
         JOIN delivery_checks d ON d.origin='run:'||f.run_id
         JOIN agent_runs prior ON prior.id=f.run_id
         JOIN run_workspaces w ON w.run_id=f.run_id
         WHERE f.answer_id=? AND prior.goal_id=? AND w.workspace_id=? AND d.receipt IS NULL
         LIMIT 1`,
        origin,
        run.id,
        run.key,
        run.goal_id,
        db.runWorkspace(run.id),
      );
    if (db.one("SELECT 1 FROM delivery_checks WHERE origin=?", origin)) return;
    const root = deliveryWorkspace(db, run.id);
    const emptyFolder = root && emptyTaskFolder(db, run, !!team, root);
    if (emptyFolder)
      db.run(
        "INSERT INTO delivery_checks(origin,run_id,baseline) VALUES(?,?,?)",
        origin,
        run.id,
        JSON.stringify({ emptyFolder }),
      );
    return;
  }
  const root = deliveryWorkspace(db, run.id);
  const baseline: Target[] = names.slice(0, 8).map((name) => {
    const path =
      root &&
      !isAbsolute(name) &&
      !name.includes(":") &&
      !name.includes("\x60") &&
      productPath(root, name);
    if (!path || !root)
      return { path: maskSecrets(name).slice(0, 240), invalid: true };
    const file = inspectProduct(root, path, true);
    return { path, stamp: "stamp" in file ? file.stamp : undefined };
  });
  if (names.length > 8) baseline.push({ path: "", invalid: true });
  db.run(
    "INSERT INTO delivery_checks(origin,run_id,baseline) VALUES(?,?,?)",
    origin,
    run.id,
    JSON.stringify(baseline),
  );
}

// Report filesystem evidence separately from exit status, review, and file
// content. A terminal event replay must not turn a later edit into a pass.
export function checkDelivery(db: Store, origin: string) {
  const input = db.one("SELECT * FROM delivery_checks WHERE origin=?", origin);
  if (!input) return;
  let checks: DeliveryCheck[];
  if (input.receipt) checks = JSON.parse(input.receipt);
  else {
    const root = deliveryWorkspace(db, input.run_id);
    const baseline: Target[] | { emptyFolder: string } = JSON.parse(
      input.baseline,
    );
    const targets: Target[] = Array.isArray(baseline)
      ? baseline
      : root
        ? producedDocuments(
            db,
            origin,
            input.run_id,
            root,
            baseline.emptyFolder,
            deliveryWorkspace,
          )
        : [];
    const gaps: Gap[] = [];
    checks = targets.map(({ path, stamp, invalid }, i): DeliveryCheck => {
      if (i === 8) return { path: "", state: "limit" };
      if (invalid) return { path, state: "invalid" };
      if (!root || !stamp) return { path, state: "unavailable" };
      const file = inspectProduct(root, path, true);
      if (!("stamp" in file) || !file.stamp)
        return { path, state: "unavailable" };
      if (file.state === "unavailable") {
        gaps.push({ path, stamp: file.stamp });
        return { path, state: "unavailable" };
      }
      const { bytes, version } = file;
      if (file.state === "empty" || file.stamp === stamp) {
        gaps.push({ path, stamp: file.stamp, version });
        return {
          path,
          bytes,
          state: file.state === "empty" ? "empty" : "unchanged",
        };
      }
      if (!version) return { path, state: "unavailable" };
      const checked = deliveryFormat(root, path, bytes, version);
      if (!checked) return { path, state: "unavailable" };
      const format = checked === "schedule" ? "table" : checked;
      if (defective(format)) {
        gaps.push({ path, stamp: file.stamp, version, defect: format });
        return { path, bytes, format, state: "broken" };
      }
      const downloadable = canDownload(path, bytes);
      if (downloadable)
        db.run(
          "INSERT INTO delivery_downloads VALUES(?,?,?,?)",
          origin,
          i,
          db.runWorkspace(input.run_id),
          version,
        );
      return {
        path,
        bytes,
        format,
        state: "updated",
        ...(downloadable && { downloadable: true }),
        ...(checked === "schedule" && { calendar: true }),
      };
    });
    if (!Array.isArray(baseline)) {
      for (const check of checks) check.discovered = true;
    }
    db.run(
      "UPDATE delivery_checks SET receipt=? WHERE origin=?",
      JSON.stringify(checks),
      origin,
    );
    if (
      root &&
      Array.isArray(baseline) &&
      gaps.length &&
      gaps.length === checks.filter((c) => c.state !== "updated").length
    )
      offerRepair(db, origin, input.run_id, root, gaps);
  }
  if (!checks.length) return;
  return {
    checks,
    discovered: !!checks[0].discovered,
    missing: checks.some((c) => !c.discovered && c.state !== "updated"),
  };
}
