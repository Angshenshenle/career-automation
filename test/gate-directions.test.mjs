import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-directions-"));
const configPath = path.join(root, "config.json");
await fs.writeFile(
  configPath,
  JSON.stringify({
    profile: {
      salary: { overlapLowK: 7, overlapHighK: 9 },
      region: { allowCities: ["芜湖", "合肥"], denyCities: [] },
      directions: [
        "电气工程师",
        "设备维护",
        "自动化技术员",
        "电气自动化",
        "机械设备",
        "工业自动化",
      ],
      hardFilters: {
        maxYearsMin: 2,
        gradYears: [2026],
        futureGradYears: [2027, 2028],
      },
      stage: { badStages: ["天使轮", "种子轮"], badSizes: ["0-20人"] },
    },
  }),
  "utf8",
);
process.env.CAREER_CONFIG = configPath;
const { salaryOk, screenCard } = await import("../lib/gate.mjs");

test.after(() => fs.rm(root, { recursive: true, force: true }));

test("configured directions allow electrical roles to pass the role gate", () => {
  for (const title of ["电气工程师", "设备维护工程师", "自动化技术员"]) {
    const result = screenCard(
      {
        href: `https://example.com/${encodeURIComponent(title)}`,
        title,
        company: "示例制造公司",
        city: "芜湖",
        salary: "7-8K",
        tags: [],
      },
      { source: "BOSS", library: null },
    );
    assert.equal(result.pass, true, `${title}: ${result.reason}`);
  }
});

test("salary ranges are accepted whenever they overlap the target range", () => {
  assert.equal(salaryOk("6-8K"), true);
  assert.equal(salaryOk("5-6K"), false);
  assert.equal(salaryOk("10-12K"), false);
});
