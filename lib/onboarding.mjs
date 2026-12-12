import fs from "node:fs/promises";
import path from "node:path";
import { resolveBossCity } from "./cities.mjs";
import { importResume } from "./resume.mjs";

const csv = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

function buildCities(names) {
  return names.map((name) => {
    const code = resolveBossCity(name);
    if (!code) throw new Error(`暂不支持的城市：${name}`);
    return [name, code];
  });
}

async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

export async function setupWorkflow({
  careerRoot,
  configPath = path.join(careerRoot, "config.json"),
  privateDir = path.join(careerRoot, "private"),
  resume,
  cities,
  directions,
  keywords,
  industries,
  salaryMin,
  salaryMax,
  floorRejectK,
  gradYears,
  maxYearsMin,
  maxJobs,
  platform = "boss",
  force = false,
}) {
  if (String(platform).toLowerCase() !== "boss") {
    throw new Error("当前客户试用版仅支持 BOSS；猎聘将在 BOSS 流程稳定后开放");
  }
  if (!resume) throw new Error("缺少简历路径");
  const cityNames = csv(cities);
  const roleKeywords = csv(keywords || directions);
  if (!cityNames.length) throw new Error("至少需要一个意向城市");

  const configExists = await fs.access(configPath).then(() => true, () => false);
  if (configExists && !force) {
    throw new Error("config.json 已存在；如确认覆盖请显式传入 --force");
  }

  const resumePath = path.resolve(careerRoot, resume);
  const imported = await importResume(resumePath, privateDir);
  const selectedCities = buildCities(cityNames);
  const min = number(salaryMin, 0);
  const max = number(salaryMax, 999);
  const floor = number(floorRejectK, min);
  const years = csv(gradYears).map(Number).filter(Number.isFinite);

  const config = {
    storage: { mode: "connector" },
    bossCities: selectedCities,
    bossKws: roleKeywords,
    lpCities: [],
    lpKws: [],
    tier1: cityNames,
    scanCities: [],
    throttle: {},
    profile: {
      salary: { overlapLowK: min, overlapHighK: max, floorRejectK: floor },
      region: { allowCities: cityNames, denyCities: [] },
      industries: { prefer: csv(industries), fallback: "其他" },
      directions: csv(directions),
      hardFilters: {
        maxYearsMin: number(maxYearsMin, 2),
        gradYears: years,
        futureGradYears: [],
      },
      stage: { badStages: ["天使轮", "种子轮"], badSizes: ["0-20人"] },
    },
    notion: {},
  };

  const setupState = {
    version: 1,
    createdAt: new Date().toISOString(),
    platform: "boss",
    cities: cityNames,
    directions: csv(directions),
    keywords: roleKeywords,
    maxJobsPerBatch: number(maxJobs, 10),
    resume: imported,
    factsConfirmed: false,
  };

  await writeJson(configPath, config);
  await writeJson(path.join(privateDir, "setup.json"), setupState);
  await writeJson(path.join(privateDir, "facts.json"), {
    confirmed: false,
    facts: [],
    instruction: "Agent 读取 resume.txt 后提出 3–5 条可验证事实，用户确认后写入 facts 并把 confirmed 设为 true。",
  });
  await writeJson(path.join(privateDir, "ledger.json"), []);
  await writeJson(path.join(careerRoot, "cmd.json"), { cmd: "gates" });
  await writeJson(path.join(careerRoot, "approved.json"), []);

  return {
    cities: cityNames.length,
    directions: csv(directions).length,
    keywords: roleKeywords.length,
    maxJobsPerBatch: setupState.maxJobsPerBatch,
    resumeCharacters: imported.characters,
  };
}

export async function doctor({
  careerRoot,
  configPath = path.join(careerRoot, "config.json"),
  privateDir = path.join(careerRoot, "private"),
}) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });
  const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
  add(
    "Node.js 22.3+",
    nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 3),
    `当前 ${process.versions.node}`,
  );

  let config = null;
  try {
    config = JSON.parse(await fs.readFile(configPath, "utf8"));
    add("config.json", true);
  } catch {
    add("config.json", false, "缺失或无法解析；先运行 career setup");
  }

  const setupPath = path.join(privateDir, "setup.json");
  let setupState = null;
  try {
    setupState = JSON.parse(await fs.readFile(setupPath, "utf8"));
    add("初始化状态", true);
  } catch {
    add("初始化状态", false, "缺失 private/setup.json");
  }

  const textPath = path.join(privateDir, "resume.txt");
  const resumeText = await fs.readFile(textPath, "utf8").catch(() => "");
  add("简历文本", resumeText.trim().length >= 40, resumeText ? `${resumeText.length} 字符` : "缺失");

  const factsPath = path.join(privateDir, "facts.json");
  let facts = null;
  try {
    facts = JSON.parse(await fs.readFile(factsPath, "utf8"));
  } catch {}
  add("履历事实已确认", facts?.confirmed === true && facts.facts?.length > 0, "需 Agent 提取并由用户确认");

  add("BOSS 城市配置", config?.bossCities?.length > 0, `${config?.bossCities?.length || 0} 个城市`);
  add(
    "岗位方向",
    config?.profile?.directions?.length > 0,
    `${config?.profile?.directions?.length || 0} 个方向/行业词`,
  );
  add("BOSS 搜索词", config?.bossKws?.length > 0, `${config?.bossKws?.length || 0} 个关键词`);
  const storageMode = config?.storage?.mode || (config?.notion?.collection ? "notion" : "local");
  add(
    "存储模式",
    true,
    storageMode === "connector" ? "connector（由 Agent 连接 Notion）" : storageMode,
  );

  return { ok: checks.every((check) => check.ok), checks, setupState };
}

export async function readOnboardingState(privateDir) {
  return JSON.parse(await fs.readFile(path.join(privateDir, "setup.json"), "utf8"));
}
