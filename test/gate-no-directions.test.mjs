import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-no-directions-"));
const configPath = path.join(root, "config.json");
await fs.writeFile(
  configPath,
  JSON.stringify({
    profile: {
      salary: { overlapLowK: 7, overlapHighK: 9 },
      region: { allowCities: ["芜湖"], denyCities: [] },
      directions: [],
      hardFilters: { maxYearsMin: 2, gradYears: [2026] },
      stage: { badStages: [], badSizes: [] },
    },
  }),
  "utf8",
);
process.env.CAREER_CONFIG = configPath;
const { screenCard } = await import("../lib/gate.mjs");

test.after(() => fs.rm(root, { recursive: true, force: true }));

test("cards are rejected when the customer has not configured job directions", () => {
  const result = screenCard(
    {
      href: "https://example.com/electrical",
      title: "电气工程师",
      company: "示例制造公司",
      city: "芜湖",
      salary: "7-8K",
      tags: [],
    },
    { source: "BOSS", library: null },
  );
  assert.deepEqual(result, { pass: false, reason: "未配置岗位方向" });
});
