// 配置、路径和平台常量。个人值来自 config.json，不写进源码。
const fs = await import("node:fs/promises");
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CAREER = path.resolve(HERE, "..");
export const WORK = process.env.CAREER_WORK_DIR
  ? path.resolve(process.env.CAREER_WORK_DIR)
  : CAREER;
export const CONFIG_PATH = process.env.CAREER_CONFIG
  ? path.resolve(process.env.CAREER_CONFIG)
  : path.join(CAREER, "config.json");
export const careerPath = (input) => (input ? path.resolve(CAREER, input) : "");

async function readJson(p, dflt = null) {
  try {
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch {
    return dflt;
  }
}

export const CONFIG = (await readJson(CONFIG_PATH, {})) || {};

export function today() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

export function hhmm() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
}

export function addDays(n) {
  return new Date(Date.now() + 8 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
}

export async function dayDir() {
  const d = path.join(WORK, "runs", today());
  await fs.mkdir(d, { recursive: true });
  return d + path.sep;
}

export async function runDir(sub = "") {
  const d = path.join(WORK, "runs", today(), sub);
  await fs.mkdir(d, { recursive: true });
  return d + path.sep;
}

const notionConfig = CONFIG.notion || {};
export const NOTION = {
  space: notionConfig.space || "",
  uid: notionConfig.uid || "",
  collection: notionConfig.collection || "",
  view: notionConfig.view || "",
  sourceUrl:
    notionConfig.sourceUrl ||
    (notionConfig.collection ? `collection://${notionConfig.collection}` : ""),
  indexPage: notionConfig.indexPage || "",
  ledgerPage: notionConfig.ledgerPage || "",
  headers: {
    "Content-Type": "application/json",
    ...(notionConfig.headers || {}),
    ...(notionConfig.uid ? { "x-notion-active-user-header": notionConfig.uid } : {}),
    ...(notionConfig.space ? { "x-notion-space-id": notionConfig.space } : {}),
  },
  K: notionConfig.K || {},
};
export const notionEnabled = () =>
  CONFIG.storage?.mode === "notion" ||
  Boolean(CONFIG.notion?.collection && CONFIG.notion?.K?.st);

export const PLAT = { BOSS: "BOSS", LP: "LIEPIN" };
export function platOf(link) {
  if (/zhipin\.com/.test(link || "")) return PLAT.BOSS;
  if (/liepin\.com/.test(link || "")) return PLAT.LP;
  return "UNKNOWN";
}

export const DEFAULT_THROTTLE = {
  bossScan: [1600, 2600],
  lpScan: [13000, 19000],
  bossDetail: [2400, 3400],
  lpDetail: [6000, 8000],
  lpCityGap: [25000, 45000],
  lpCityRest: [120000, 180000],
  bossCityGap: [3000, 6000],
  betweenSends: [62000, 92000],
  betweenOwn: [12000, 16000],
};

export async function loadConfig() {
  return {
    ...CONFIG,
    bossCities: CONFIG.bossCities || [],
    bossKws: CONFIG.bossKws || [],
    lpCities: CONFIG.lpCities || [],
    lpkws: CONFIG.lpKws || [],
    tier1: CONFIG.tier1 || [],
    scanCities: CONFIG.scanCities || [],
    throttle: { ...DEFAULT_THROTTLE, ...(CONFIG.throttle || {}) },
    profile: CONFIG.profile || {},
  };
}
