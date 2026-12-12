import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.CAREER_CONFIG = path.join(root, "config.example.json");

const { CAREER, careerPath } = await import("../lib/config.mjs");

test("relative user paths resolve from the repository, not the browser cwd", () => {
  assert.equal(careerPath("runs/example.json"), path.join(CAREER, "runs", "example.json"));
});

test("absolute user paths remain absolute", () => {
  const absolute = path.join(root, "tmp", "example.json");
  assert.equal(careerPath(absolute), absolute);
});
