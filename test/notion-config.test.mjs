import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.CAREER_CONFIG = path.join(root, "config.example.json");

const { pullAll } = await import("../lib/notion.mjs");

test("Notion operations reject the example placeholder configuration", async () => {
  await assert.rejects(
    () => pullAll({}),
    /Notion 配置不可用.*占位值/,
  );
});
