import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.CAREER_CONFIG = path.join(root, "config.example.json");

const { salaryOk, stageBad, screenCard, buildLibrary } = await import("../lib/gate.mjs");

test("salary gate uses the configured overlap", () => {
  assert.equal(salaryOk("12-18K"), true);
  assert.equal(salaryOk("5-10K"), true);
  assert.equal(salaryOk("5-9K"), false);
  assert.equal(salaryOk("25-30K"), false);
  assert.equal(salaryOk("面议"), null);
});

test("company stage gate rejects configured bad stages and sizes", () => {
  assert.equal(stageBad("天使轮", "100-499人"), "天使轮");
  assert.equal(stageBad("已上市", "0-20人"), "0-20人");
  assert.equal(stageBad("已上市", "100-499人"), "");
});

test("deduplication detects a previously applied link", () => {
  const href = "https://www.zhipin.com/job_detail/example.html";
  const library = buildLibrary([{ link: href, co: "示例科技", role: "AI产品经理" }]);
  const result = screenCard(
    {
      href,
      title: "AI产品经理",
      company: "示例科技",
      city: "示例城市",
      salary: "12-18K",
      tags: ["AI"],
    },
    { source: "BOSS", library },
  );
  assert.equal(result.pass, false);
  assert.match(result.reason, /重复/);
});
