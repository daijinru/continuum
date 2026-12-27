import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { deliveryFormat } from "../apps/api/src/delivery-format.ts";
import { outputRequirement } from "../apps/api/src/delivery-requirements.ts";
import { addAdjustmentCheck } from "../apps/api/src/project-adjustments.ts";
import { captureInput } from "../apps/api/src/protected-inputs.ts";
import { inspectProduct } from "../apps/api/src/work-products.ts";

const request =
  "读取 sales.csv 和 returns.tsv，核对截至 2028-02-29 当天结束的款项。净额 = 总价 gross - 手续费 fee - 退款额。退款只计 cleared 且 posted 不晚于截止日的记录，同 REF 多条累加。交付 net.json，包含 orders（只列退款订单，按 ref 字典序升序，每项只有 ref、net 即净额、count 即件数）。金额均为整数。保留原件原样。";

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "ct-adjustment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, "sales.csv"),
    "ref,gross,fee\nHIDDEN,1198,15\nB2,3,8\nC3,144,4",
  );
  writeFileSync(
    join(root, "returns.tsv"),
    "posted\tquantity\tstatus\tref\n2028-02-29\t11\tcleared\tHIDDEN\n2028-03-01\t39\tcleared\tB2\n2028-02-29\t6\tpending\tHIDDEN\n2028-02-28\t19\tcleared\tHIDDEN",
  );
  const sources = ["sales.csv", "returns.tsv"].map((name) =>
    captureInput(root, name),
  );
  function ruleFor(text = request) {
    const target = {
      path: "net.json",
      requirement: outputRequirement(text, "net.json"),
    };
    addAdjustmentCheck(root, text, sources, [target]);
    return target.requirement;
  }
  return { root, sources, ruleFor };
}

test("adjusted JSON checks match included rows by ID and never save source contents", (t) => {
  const { root, ruleFor } = setup(t);
  const rule = ruleFor();
  assert.ok(rule?.kind === "array" && rule.adjustment);
  assert.doesNotMatch(JSON.stringify(rule), /HIDDEN|\b1153\b|1198\b/);
  const check = (orders: unknown[], expected: string) => {
    writeFileSync(join(root, "net.json"), JSON.stringify({ orders }));
    const f = inspectProduct(root, "net.json", true);
    assert.ok(f.state === "available" && f.version);
    assert.equal(
      deliveryFormat(root, "net.json", f.bytes, f.version, rule),
      expected,
    );
  };
  const a = { net: 1153, ref: "HIDDEN", count: 3 };
  const b = { count: 5, ref: "B2", net: -5 };
  check([b, a], "json");
  check([a], "json");
  check([], "json");
  for (const net of [1152, 1154, 1183, -5, 1153.4, null, "1153"])
    check([b, { ...a, net }], "wrong-adjustment");
  check([{ ...b, net: 1153 }, a], "wrong-adjustment");
  check([{ ...a, unexpected: 1 }], "wrong-fields");
});

test("ambiguous, unpinned or unrelated requests do not turn subtotals into hard checks", (t) => {
  const { root, sources, ruleFor } = setup(t);
  for (const text of [
    request.replace("即净额", "即月均净额"),
    request.replace("即净额", "即退款前净额"),
    request.replace("即件数", "即净额"),
    request.replace("ref、", "reference、"),
    request.replace("整数", "小数"),
    request.replace("多条累加", "多条去重"),
    request.replace("保留原件原样", ""),
    request + "可选字段另加折扣。",
    request + "另交付 detail.txt。",
    request.replace("金额均为整数", "金额均为整数，四舍五入"),
  ]) {
    const rule = ruleFor(text);
    assert.ok(rule?.kind !== "array" || !rule.adjustment, text);
  }
  writeFileSync(join(root, sources[1].path), "replaced");
  const rule = ruleFor();
  assert.ok(rule?.kind === "array" && !rule.adjustment);
});

test("source comparison includes rows beyond the preview and stops on unsafe amounts", (t) => {
  const { root, sources, ruleFor } = setup(t);
  const ids = Array.from({ length: 17 }, (_, i) => "Z" + i);
  function inspect(gross: string, fee: number) {
    writeFileSync(
      join(root, sources[0].path),
      "ref,gross,fee\nHIDDEN,1,0\nB2,1,0\n" +
        ids.map((id) => [id, gross, fee].join(",")).join("\n"),
    );
    sources[0] = captureInput(root, sources[0].path);
    const rule = ruleFor();
    assert.ok(rule?.kind === "array");
    return rule;
  }
  const rule = inspect("405", 25);
  assert.equal(rule.adjustment?.pairs.length, 19);
  writeFileSync(
    join(root, "net.json"),
    JSON.stringify({ orders: [{ ref: "Z16", count: 1, net: 381 }] }),
  );
  const f = inspectProduct(root, "net.json", true);
  assert.ok(f.state === "available" && f.version);
  assert.equal(
    deliveryFormat(root, "net.json", f.bytes, f.version, rule),
    "wrong-adjustment",
  );
  assert.equal(
    inspect(String(Number.MAX_SAFE_INTEGER), -1).adjustment,
    undefined,
  );
});
