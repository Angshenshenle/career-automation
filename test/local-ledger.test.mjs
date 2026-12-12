import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  localRecordId,
  markLocalFollowup,
  readLocalRows,
  upsertApplication,
} from "../lib/local-ledger.mjs";

test("local ledger writes and updates one application", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-ledger-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "ledger.json");
  const base = { href: "https://example.com/job/1", co: "示例公司", role: "FDE" };
  const id = localRecordId(base);

  await upsertApplication(file, {
    id,
    co: base.co,
    role: base.role,
    link: base.href,
    applied: "2026-12-12",
    next: "2026-12-15",
  });
  let rows = await readLocalRows(file, [id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].st, "已投递");

  await markLocalFollowup(file, id, {
    round: 1,
    date: "2026-12-15",
    next: "2026-12-22",
  });
  rows = await readLocalRows(file, [id]);
  assert.equal(rows[0].st, "跟进第一轮");
  assert.equal(rows[0].prog, "跟进中");
  assert.equal(rows[0].r1, "2026-12-15");
});
