import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setupWorkflow, doctor } from "../lib/onboarding.mjs";

test("setup creates local config and doctor waits for confirmed facts", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-onboarding-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const resume = path.join(root, "resume.txt");
  await fs.writeFile(
    resume,
    "示例候选人\n负责制造业数字化项目，完成现场需求梳理、流程设计和系统上线。\n负责 AI 应用落地与用户培训。",
    "utf8",
  );

  const created = await setupWorkflow({
    careerRoot: root,
    resume,
    cities: "上海,杭州",
    directions: "AI产品经理,FDE",
    salaryMin: 10,
    salaryMax: 20,
    gradYears: "2025",
    maxJobs: 5,
  });
  assert.equal(created.cities, 2);
  assert.equal(created.maxJobsPerBatch, 5);

  const config = JSON.parse(await fs.readFile(path.join(root, "config.json"), "utf8"));
  assert.equal(config.storage.mode, "connector");
  assert.equal(config.bossCities.length, 2);

  const first = await doctor({ careerRoot: root });
  assert.equal(first.ok, false);
  assert.equal(first.checks.find((check) => check.name === "履历事实已确认").ok, false);

  await fs.writeFile(
    path.join(root, "private", "facts.json"),
    JSON.stringify({
      confirmed: true,
      facts: [{ text: "负责制造业数字化项目，完成现场需求梳理、流程设计和系统上线。" }],
    }),
    "utf8",
  );
  const second = await doctor({ careerRoot: root });
  assert.equal(second.ok, true);
});

test("setup refuses to overwrite an existing config without force", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-overwrite-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "config.json"), "{}", "utf8");
  const resume = path.join(root, "resume.txt");
  await fs.writeFile(resume, "x".repeat(60), "utf8");

  await assert.rejects(
    () =>
      setupWorkflow({
        careerRoot: root,
        resume,
        cities: "上海",
        directions: "FDE",
        salaryMin: 10,
        salaryMax: 20,
      }),
    /--force/,
  );
});

test("setup allows Agent to infer job directions after resume import", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-infer-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const resume = path.join(root, "resume.md");
  await fs.writeFile(
    resume,
    "候选人有制造业数字化、企业知识库和 AI 产品交付经验，能够完成需求分析、方案设计和用户培训。",
    "utf8",
  );

  await setupWorkflow({
    careerRoot: root,
    resume,
    cities: "上海",
  });
  const config = JSON.parse(await fs.readFile(path.join(root, "config.json"), "utf8"));
  assert.deepEqual(config.bossKws, []);
  assert.equal(config.profile.salary.overlapHighK, 999);
  const health = await doctor({ careerRoot: root });
  assert.equal(health.checks.find((check) => check.name === "岗位方向").ok, false);
});
