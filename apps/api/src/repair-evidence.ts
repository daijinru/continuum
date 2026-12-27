import type { Store } from "./db.ts";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import {
  documentFile,
  previewImage,
} from "../../../packages/contracts/src/message-files.ts";
import { compareInputs, type Source } from "./protected-inputs.ts";
import { canReadProjectInput } from "./project-request.ts";
import { inspectProduct } from "./work-products.ts";
import type { Requirement } from "./delivery-requirements.ts";

export type RetainedDocument = { path: string; version: string };
type PriorTarget = {
  stamp?: string;
  path: string;
  sources?: Source[];
  retained?: RetainedDocument[];
  requirement?: Requirement;
};

// Reuse the original download/preview versions. Never take a new snapshot of
// an accepted document on a later click. Each repair can only shrink the list
// of outstanding targets, so the total remains bounded by the initial eight.
export function repairEvidence(db: Store, origin: string, workspace: string) {
  const row = db.one(
    "SELECT baseline,receipt FROM delivery_checks WHERE origin=?",
    origin,
  );
  if (!row?.receipt) return;
  const original: PriorTarget[] = JSON.parse(row.baseline);
  const checks: DeliveryCheck[] = JSON.parse(row.receipt);
  if (
    !Array.isArray(original) ||
    !original.length ||
    original.length !== checks.length
  )
    return;
  const retained = original[0].retained?.slice() ?? [];
  for (const [index, check] of checks.entries()) {
    if (
      check.state !== "updated" ||
      (!documentFile.test(check.path) && !previewImage.test(check.path))
    )
      continue;
    const pin = db.one(
      "SELECT version FROM delivery_downloads WHERE origin=? AND position=? AND workspace=?",
      origin,
      index,
      workspace,
    );
    if (!pin?.version || original[index].path !== check.path) return;
    retained.push({ path: check.path, version: pin.version });
  }
  if (retained.length + checks.filter((c) => c.state !== "updated").length > 8)
    return;
  return { original, retained, sources: original[0].sources };
}

export function changedDocuments(
  root: string | undefined,
  retained: RetainedDocument[],
) {
  return retained.filter(({ path, version }) => {
    if (!root) return true;
    const file = inspectProduct(root, path, true);
    return file.state !== "available" || !version || file.version !== version;
  });
}

export function repairEvidenceIntact(
  db: Store,
  origin: string,
  workspace: string,
  owner: string,
  root: string,
  revised?: RetainedDocument,
) {
  const evidence = repairEvidence(db, origin, workspace);
  if (!evidence) return false;
  // Only the recheck after a confirmed revision can replace this one pin.
  // Until the writer starts, the whole original delivery stays protected.
  if (revised) {
    const [draft] = evidence.retained;
    if (
      !evidence.sources?.length ||
      evidence.retained.length !== 1 ||
      draft.path !== revised.path ||
      draft.version !== revised.version
    )
      return false;
  } else if (changedDocuments(root, evidence.retained).length) return false;
  return (
    !evidence.sources ||
    (canReadProjectInput(db, owner) &&
      compareInputs(root, evidence.sources).state === "unchanged")
  );
}
