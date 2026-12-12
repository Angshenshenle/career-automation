// career.mjs —— 求职自动化统一入口
// 用法（ego-browser 环境）：
//   按仓库文档，将 cmd.json 写入当前运行参数后调用本文件。
// 或先写 career/cmd.json（{"cmd":"scan","plat":"boss","batch":0}）再直接 import
//
// 子命令：
//   notion pull                     拉全库台账 → runs/<date>/notion-all.json
//   notion index                    只打印台账统计
//   scan   [--plat both|boss|liepin] [--cities "上海,杭州,..."]   默认 both + tier1 11 城     扫岗卡片
//   parse  [--jobs 文件...]                    卡片初筛（五道门禁+查重）
//   verify --plat boss|liepin --range 0-40     详情核验（读 JD 正文）
//   apply  --plat boss|liepin --greet 文件 --range 0-3   投递
//   followup check --plat boss|liepin --range 0-30       核实已发情况（只读）
//   followup send  --plat boss|liepin --round 1|2         发送（读 approved）
//   gates                                           打印当前门禁规则

import path from "node:path";
import fs from "node:fs/promises";
import { WORK, CAREER, NOTION, PLAT, platOf, today, hhmm, addDays, runDir, dayDir, loadConfig, DEFAULT_THROTTLE, careerPath, notionEnabled } from "./lib/config.mjs";
import { wait, rnd, waitR, waitUntil, click, norm, readJson, writeJson, resume, parseRange, argv, salutationSafe } from "./lib/util.mjs";
import { openTask, singlePage, coKeys, hitKeys, bossEnterFromJob, bossOpenByName, bossOpenFast, bossBuildChatIndex, readBoss, readJobMeta, bossSend, lpEnterFromJob, readLp, lpSend, riskOf } from "./lib/ego.mjs";
import { pullAll, pullAllStable, readRows, setProps, followupOps, createRow, isRowId } from "./lib/notion.mjs";
import { screenCard, buildLibrary, salaryOk, salaryRange, decodeBossSalary, ALLOW, DENY, OUTSOURCE, JUNK_TITLE, ROLE_OK, AIISH, EXP_BAD, EDU_BAD, GRAD_BAD, GRAD_GOOD, PARTTIME, stageBad, PROFILE } from "./lib/gate.mjs";
import { createLpGuard, isBlockLanding, LP_LIMITS } from "./lib/lpguard.mjs";
import { setupWorkflow, doctor } from "./lib/onboarding.mjs";
import { localRecordId, markLocalFollowup, readLocalLedger, readLocalRows, upsertApplication } from "./lib/local-ledger.mjs";

const PRIVATE_DIR = path.join(CAREER, "private");
const LOCAL_LEDGER = path.join(PRIVATE_DIR, "ledger.json");

// ---------- 参数：命令行显式给了已知子命令就用它，否则读 career/cmd.json ----------
// （ego-browser 的 -- 传参会被吞，所以浏览器里仍靠 cmd.json；本地 node 直接跑时命令行优先）
const KNOWN_CMD = new Set(["setup", "doctor", "login", "run", "notion", "gates", "scan", "parse", "verify", "apply", "followup", "help"]);
let A = {};
const a0 = argv(process.argv.slice(2));
let J = {};
try {
  J = (await readJson(path.join(CAREER, "cmd.json"), null)) || {};
} catch {}
if (a0._[0] && KNOWN_CMD.has(a0._[0])) {
  // cmd.json 打底、命令行覆盖：避免只取 cmd/sub 把 --in/--cities 这类参数丢掉
  A = { ...J, ...a0, cmd: a0._[0], sub: a0._[1] };
} else if (Object.keys(J).length) {
  A = J;
} else {
  A = { cmd: a0._[0], sub: a0._[1], ...a0 };
}
let cmd = A.cmd || "help";
let sub = A.sub || "";
const log = (...x) => console.log(...x);
const err = (...x) => console.error(...x);

// ---------- 帮助 ----------
function help() {
  log(`career.mjs —— 求职自动化统一入口

  setup  --resume 文件 --cities "城市1,城市2" --directions "方向1,方向2"
         --salary-min 10 --salary-max 20 --max-jobs 10 [--force]
  doctor                          检查初始化、简历、事实和 BOSS 配置
  login  --plat boss [--check 1] 扫码登录 BOSS，或检查是否已登录
  run    --plat boss --cities "城市1,城市2" --range 0-5
                                 单城市完成扫岗、初筛和详情核验，不发送
  notion pull                     拉全库台账 → runs/<date>/notion-all.json
  notion index                    打印台账统计
  gates                           打印当前门禁
  scan   [--plat both|boss|liepin] [--cities "上海,杭州,..."]   默认 both + tier1 11 城
  parse  [--in a.json,b.json]
  verify --plat boss|liepin --range 0-40 [--jobs cand.json]
  apply  --plat boss|liepin --greet x.json --range 0-3 [--co \"公司名\"] [--dry]
         猎聘默认「合并模式」：一次访问把核验（关闭/薪资/质地）+ 投递一起做完，
         1 次配额配 1 个岗位，且不再有 verify 后 20 分钟冷却。
         --legacy 退回老两段式（先 verify 再 apply）；--dry 只核验不发送
  retry-blocked  重试 access-blocked 池（满 3 小时才跑；猎聘访问受限自动存池）
  followup check --plat boss|liepin --range 0-30
  followup run   --ids plan.json [--plat boss] [--gap 12-16] [--dry 1]
                 单遍完成「核查 + 发送 + 定向回读」：会话只定位一次（BOSS 走索引跳转），
                 plan 条目自带 msg：{id,co,role,msg,round,plat}；--dry 1 只核查不发送
  followup send  --plat boss|liepin --round 1 [--ids approved.json] [--gap 12-16]`);
}

async function cmdSetup() {
  const result = await setupWorkflow({
    careerRoot: CAREER,
    resume: A.resume,
    cities: A.cities,
    directions: A.directions,
    keywords: A.keywords,
    industries: A.industries,
    salaryMin: A["salary-min"],
    salaryMax: A["salary-max"],
    floorRejectK: A["floor-reject"],
    gradYears: A["grad-years"],
    maxYearsMin: A["max-years"],
    maxJobs: A["max-jobs"],
    platform: A.plat || "boss",
    force: A.force === true || A.force === "1",
  });
  log("初始化完成：");
  log(JSON.stringify(result, null, 2));
  log("下一步：Agent 读取 private/resume.txt，生成并请用户确认 private/facts.json。");
}

async function cmdDoctor() {
  const result = await doctor({ careerRoot: CAREER });
  for (const check of result.checks) {
    log(`${check.ok ? "PASS" : "FAIL"} ${check.name}${check.detail ? ` - ${check.detail}` : ""}`);
  }
  if (!result.ok) process.exitCode = 1;
}

async function requireOnboardingReady() {
  const setupExists = await fs.access(path.join(PRIVATE_DIR, "setup.json")).then(() => true, () => false);
  if (!setupExists) return;
  const result = await doctor({ careerRoot: CAREER });
  if (!result.ok) {
    throw new Error("doctor 未通过：完成简历事实确认和配置后再执行此命令");
  }
}

async function cmdLogin() {
  const plat = String(A.plat || "boss").toLowerCase();
  if (plat !== "boss") return err("当前客户试用版仅支持 BOSS 登录");
  const task = await openTask("career login");
  const page = await singlePage(task);
  await page.goto("https://www.zhipin.com/web/geek/job", { timeout: 60000 }).catch(() => {});
  await wait(4000);
  const risk = await riskOf(page);
  if (!risk.login) {
    log("BOSS 已登录");
    return;
  }
  if (String(A.check || "") === "1") {
    err("BOSS 尚未登录");
    process.exitCode = 1;
    return;
  }
  log("需要在浏览器中扫码登录 BOSS；完成后回到对话确认。");
  await task.handOff();
}

async function cmdRun() {
  await requireOnboardingReady();
  const plat = String(A.plat || "boss").toLowerCase();
  if (plat !== "boss") return err("当前 run 仅支持 BOSS");
  if (!A.cities) return err("run 需要 --cities");
  cmdGates();
  await cmdScan();
  A.in = `scan-${plat}.json`;
  await cmdParse();
  if (!A.range) A.range = "0-5";
  await cmdVerify();
  log("准备完成：请 Agent 读取 verify-boss.json，生成候选话术并先运行 --dry。");
}

// ---------- notion ----------
async function cmdNotion() {
  const task = await openTask("career notion");
  const page = await singlePage(task);
  if (sub === "pull" || sub === "index") {
    const r = await pullAll(page);
    const d = await runDir();
    // 防覆盖：Notion 间歇故障 pull 0 条时保留旧快照（12-08 教训：0 条覆盖毁掉好快照）
    if (!r.rows.length) {
      const old = await readJson(d + "notion-all.json", null);
      if (old && old.length) return err(`pull 0 条疑似 Notion 故障，保留旧快照 ${old.length} 条`);
    }
    await writeJson(d + "notion-all.json", r.rows);
    const by = {};
    for (const x of r.rows) by[x.st || "(空)"] = (by[x.st || "(空)"] || 0) + 1;
    log(`台账 ${r.total} 条（recordMap ${r.recordMapCount}，补齐 ${r.missing}）`);
    log("状态分布:", JSON.stringify(by));
    log("落盘:", d + "notion-all.json");
    return;
  }
  if (sub === "dirfix") {
    // fast 模式：approved plan 按 id 直写，跳过开头 pullAll（SaveTransactions 对同一属性覆盖写=天然幂等）
    // 适用于「已确认全部是遗留旧值」的大批量分块；末尾统一全库校验，不逐批回读，显著提速
    if (A.fast === "1" && A.plan) {
      const planPath = careerPath(A.plan);
      const plan = await readJson(planPath, null);
      if (!plan || !Array.isArray(plan)) return err("缺 plan 文件：" + planPath);
      let picked = plan.filter((p) => p.id && p.newDir);
      const total = picked.length;
      const sk = Number(A.skip || 0), lm = Number(A.limit || total);
      picked = picked.slice(sk, sk + lm);
      log(`fast 直写：skip=${sk} limit=${lm} / 总 ${total}，本批 ${picked.length} 条`);
      let ok = 0;
      for (const p of picked) {
        const st = await setProps(page, p.id, [{ key: NOTION.K.dir, args: [[p.newDir]] }]);
        if (st === 200) ok++;
        log(st === 200 ? "OK" : "FAIL", p.co, "→", p.newDir, st);
        await wait(200);
      }
      log(`fast 写 ${ok}/${picked.length}（末尾统一全库校验）`);
      return;
    }
    const r = await pullAll(page);
    let targets = []; // [{id, co, ind}]
    if (A.plan) {
      // plan 模式：从 dir-reclassify-plan.json 按置信度筛选，按 id 精确写（覆盖历史任意日期）
      const planPath = careerPath(A.plan);
      const plan = await readJson(planPath, null);
      if (!plan || !Array.isArray(plan)) return err("缺 plan 文件：" + planPath);
      const confs = String(A.conf || "high").split(",").map((s) => s.trim());
      const allConf = confs.includes("all"); // approved plan：全选，不按置信度过滤
      let picked = plan.filter((p) => p.id && p.newDir && (allConf || confs.includes(p.conf)));
      const total = picked.length;
      if (A.skip || A.limit) {
        const sk = Number(A.skip || 0), lm = Number(A.limit || total);
        picked = picked.slice(sk, sk + lm);
        log(`分块：skip=${sk} limit=${lm} / 总 ${total}`);
      }
      const wantIds = new Set(picked.map((p) => p.id));
      log(`plan 模式：${allConf ? "approved 全选" : "置信度 [" + confs.join(",") + "]"} 本批 ${picked.length} 条`);
      for (const x of r.rows) {
        if (!wantIds.has(x.id)) continue;
        const p = picked.find((q) => q.id === x.id);
        if (x.dir === p.newDir) continue; // 幂等：已写入的跳过
        targets.push({ id: x.id, co: x.co, ind: p.newDir });
      }
      log(`待写 ${targets.length} 条（本批 ${picked.length} 条中，已正确写入的自动跳过）`);
    } else {
      // 默认模式：只写「今天投递 且 具体方向为空」的行，按 dir-map.json 的公司名匹配
      const mapPath = A.map ? careerPath(A.map) : path.join(await runDir(), "dir-map.json");
      const map = await readJson(mapPath, null);
      if (!map || !Array.isArray(map)) return err("缺行业映射文件：" + mapPath);
      const indByCo = {};
      for (const m of map) indByCo[m.co] = m.industry;
      const t = today();
      targets = r.rows.filter((x) => x.applied === t && !x.dir && indByCo[x.co]).map((x) => ({ id: x.id, co: x.co, ind: indByCo[x.co] }));
      log(`默认模式：今天投递 ${r.rows.filter((x) => x.applied === t).length} 条，方向空且映射命中 ${targets.length} 条`);
    }
    let ok = 0;
    for (const t of targets) {
      const st = await setProps(page, t.id, [{ key: NOTION.K.dir, args: [[t.ind]] }]);
      if (st === 200) ok++;
      log(st === 200 ? "OK" : "FAIL", t.co, "→", t.ind, st);
      await wait(240);
    }
    // 回读校验
    const re = await pullAll(page);
    const reMap = {};
    for (const x of re.rows) reMap[x.id] = x.dir;
    let verified = 0;
    for (const t of targets) if (reMap[t.id] === t.ind) verified++;
    log(`写 ${ok}/${targets.length}，回读校验通过 ${verified}/${targets.length}`);
    return;
  }
  help();
}

// ---------- gates ----------
function cmdGates() {
  const P = PROFILE;
  log(`① 薪资：与 ${P.salary.overlapLowK}-${P.salary.overlapHighK}K 有重叠；下限低于 ${P.salary.floorRejectK}K 不投`);
  log(`② 地域：白名单 ${P.region.allowCities.length} 城 + 黑名单 ${P.region.denyCities.length} 城`);
  log(`   白名单: ${ALLOW.source.slice(0, 80)}...`);
  log(`   黑名单: ${DENY.source}`);
  log(`③ 硬条件：年限下限≤${P.hardFilters.maxYearsMin} / 届别含 ${P.hardFilters.gradYears.join("/")}届 / 无非相关专业硬限 / 无硕士+ / 无CAD等工具门槛`);
  log(`④ 公司质地：不投 ${P.stage.badStages.join("/")}、${P.stage.badSizes.join("/")}`);
  log("⑤ 岗位性质：不投外包（仅指劳务派遣/人事外包/岗位外包）；派驻/外派/驻场/驻点可投");
  log(`   外包判定: ${OUTSOURCE.source}`);
  log(`   行业偏好: 主投 ${P.industries.prefer.length} 类（${P.industries.prefer.join("、")}），少投「${P.industries.fallback}」`);
  log("另：不投兼职/销售/猎头代招/培训讲师/实习校招/匿名公司（数值源 config.json#profile，改数值改配置不改脚本）");
}

// ---------- scan ----------
async function scanOne(plat) {
  const cfg = await loadConfig();
  const batch = Number(A.batch || 0);
  const d = await runDir("scan");
  const outFile = d + `scan-${plat}.json`;
  const all = (await readJson(outFile, [])) || [];
  const done = new Set(all.map((g) => g.city + "|" + g.kw));
  const CITIES = plat === "boss" ? cfg.bossCities : cfg.lpCities;
  const KWS = plat === "boss" ? cfg.bossKws : cfg.lpKws || cfg.lpkws;
  if (!CITIES.length) return err("config.json 缺城市列表");
  // 城市分层：tier1（明确意向）永远排前面；scan 传 cities 时直接指定名单，不走 batch
  const TIER1 = cfg.tier1 || [];
  let only = String(A.cities || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // 未指定城市时优先扫描 tier1。
  if (!only.length && (cfg.scanCities || []).length) only = cfg.scanCities.slice();
  let pool = only.length ? CITIES.filter(([n]) => only.includes(n)) : CITIES.slice();
  if (only.length && pool.length < only.length) {
    log("⚠ 未在配置里的城市:", only.filter((n) => !CITIES.some(([x]) => x === n)).join("、"));
  }
  pool.sort((a, b) => (TIER1.includes(a[0]) ? 0 : 1) - (TIER1.includes(b[0]) ? 0 : 1));
  const slice = only.length ? pool : pool.filter((_, i) => i % 2 === batch);
  const th = plat === "boss" ? cfg.throttle.bossScan : cfg.throttle.lpScan;
  const task = await openTask("career scan");
  const page = await singlePage(task);
  const t1n = slice.filter(([n]) => TIER1.includes(n)).length;
  log(
    `scan ${plat} 城市${slice.length}（意向 ${t1n} / 次级 ${slice.length - t1n}）×词${KWS.length}` +
      (only.length ? " 名单模式" : ` batch=${batch}`),
  );
  let zero = 0;
  // 猎聘扫岗需要使用更长的组间、城间和批次间隔。
  const cityGap = plat === "liepin" ? cfg.throttle.lpCityGap || [25000, 45000] : cfg.throttle.bossCityGap || [3000, 6000];
  const cityRest = plat === "liepin" ? cfg.throttle.lpCityRest || [120000, 180000] : [0, 0];
  let cityIdx = -1;
  for (const [cityName, code] of slice) {
    cityIdx++;
    if (cityIdx > 0) {
      if (cityRest[0] > 0 && cityIdx % 3 === 0) {
        log(`☕ ${plat} 已扫 ${cityIdx} 城，按防风控休息 ${Math.round(cityRest[0] / 1000)}-${Math.round(cityRest[1] / 1000)}s`);
        await waitR(cityRest);
      } else {
        await waitR(cityGap);
      }
    }
    let total = 0;
    for (const kw of KWS) {
      if (done.has(cityName + "|" + kw)) continue;
      const url =
        plat === "boss"
          ? `https://www.zhipin.com/web/geek/job?query=${encodeURIComponent(kw)}&city=${code}`
          : `https://www.liepin.com/zhaopin/?key=${encodeURIComponent(kw)}&dq=${code}&currentPage=0`;
      await page.goto(url, { timeout: 45000 }).catch(() => {});
      await waitR(th);
      await page.evaluate(() => window.scrollTo(0, 600)).catch(() => {});
      await wait(rnd(500, 900));
      const st = await page.evaluate((isBoss) => {
        const g = (s) => (s || "").replace(/\s+/g, " ").trim();
        if (isBoss) {
          return {
            login: /验证码登录\/注册|扫码登录|立即登录/.test(document.body.innerText.slice(0, 3000)),
            safe: /safe\./.test(location.hostname),
            cards: [...document.querySelectorAll("li.job-card-box")]
              .map((li) => {
                const a = li.querySelector("a.job-name");
                return {
                  href: a ? new URL(a.getAttribute("href"), location.origin).href.split("?")[0] : "",
                  title: g(a?.innerText),
                  salary: g(li.querySelector(".job-salary")?.innerText),
                  tags: [...li.querySelectorAll(".tag-list li")].map((x) => g(x.innerText)),
                  company: g(li.querySelector(".boss-name")?.innerText),
                  area: g(li.querySelector(".company-location")?.innerText),
                };
              })
              .filter((x) => x.href && x.title),
          };
        }
        return {
          login: /登录|注册/.test(document.body.innerText.slice(0, 200)),
          safe: /safe\.|captcha/i.test(location.href),
          cards: [
            // 新版结构（2026-12 改版）：卡片 div.job-card-pc-container 无 <a>，职位 ID 在 data-tlg-scm 的 cid=1_xxx
            ...[...document.querySelectorAll("div.job-card-pc-container")].map((li) => {
              const m = (li.getAttribute("data-tlg-scm") || "").match(/cid=\d+_(\d+)/);
              const jobId = m ? m[1] : "";
              return {
                href: jobId ? `https://www.liepin.com/job/${jobId}.shtml` : "",
                text: g(li.innerText).slice(0, 300),
              };
            }),
            // 旧版结构兜底
            ...[...document.querySelectorAll(
                '[class*="jobCardPcContainer"], div.job-card-wrapper, li.job-card-wrapper',
              )]
              .map((li) => {
                const a = li.querySelector("a[href*='/job/'], a[href*='/a/']");
                return {
                  href: a ? new URL(a.getAttribute("href"), location.origin).href.split("?")[0] : "",
                  text: g(li.innerText).slice(0, 300),
                };
              }),
          ]
            .filter((x) => x.href && x.text)
            // 双选择器可能重叠，按 href 去重
            .filter((x, i, arr) => arr.findIndex((y) => y.href === x.href) === i),
        };
      }, plat === "boss");
      if (st.login || st.safe) {
        await writeJson(outFile, all);
        throw new Error(`风控/登录失效 @${cityName} ${kw} —— 已落盘，按红线停止`);
      }
      all.push({ city: cityName, kw, cards: st.cards });
      total += st.cards.length;
      await writeJson(outFile, all);
      log(cityName, kw, st.cards.length);
    }
    zero = total === 0 ? zero + 1 : 0;
    if (zero >= 5) {
      log("连续 5 城 0 结果，疑似限流，停止");
      break;
    }
  }
  log("TOTAL", all.reduce((n, g) => n + g.cards.length, 0), "GROUPS", all.length);
}

// 一次调用同时扫 BOSS + 猎聘（默认 tier1 11 城）。任一平台被风控只停该平台，另一个继续。
async function cmdScan() {
  const p = String(A.plat || "both").toLowerCase();
  const plats = p === "both" || p === "all" ? ["boss", "liepin"] : [p];
  const errs = [];
  for (const plat of plats) {
    try {
      await scanOne(plat);
    } catch (e) {
      errs.push(`${plat}: ${e.message}`);
      log(`⚠ ${plat} 扫描中止（已落盘）—— ${e.message}`);
      if (/风控|登录失效/.test(e.message)) {
        if (plat === "boss" && plats.length > 1) continue;
        break;
      }
    }
  }
  if (errs.length) log("SCAN_ERRORS", JSON.stringify(errs));
}

// ---------- parse ----------
async function cmdParse() {
  const d = await runDir("scan");
  const day = await dayDir();
  const files = (A.in || "").split(",").filter(Boolean);
  const scanFiles = files.length ? files : ["scan-boss.json", "scan-liepin.json"];
  const snapshot = await readJson(day + "notion-all.json", null);
  const lib = snapshot ?? (notionEnabled() ? null : await readLocalLedger(LOCAL_LEDGER));
  if (lib === null) return err("缺台账快照：先跑 notion pull");
  const library = buildLibrary(lib);
  const seen = new Set();
  const keep = [], drop = {};
  const why = (s) => ((drop[s] = (drop[s] || 0) + 1), s);
  let totalCards = 0;
  for (const f of scanFiles) {
    const groups = (await readJson(d + f, [])) || [];
    const isBoss = /boss/i.test(f);
    for (const g of groups) {
      for (const c of g.cards) {
        if (seen.has(c.href)) continue;
        seen.add(c.href);
        totalCards++;
        let row;
        if (isBoss) {
          row = { ...c, salaryRaw: c.salary, salary: decodeBossSalary(c.salary), city: g.city, kw: g.kw, source: "BOSS" };
        } else {
          // 2026-12 猎聘改版：新卡片 text = "title salary exp edu company city"（无【】包裹）
          const bits = (c.text || "").trim().split(/\s+/);
          const salary = bits.find((x) => /\d+-\d+[Kk]/.test(x)) || "";
          const exp = bits.find((x) => /年/.test(x) && /[\d-]/.test(x)) || "";
          const edu = bits.find((x) => /本科|大专|硕士|博士|学历/.test(x)) || "";
          let title = "", company = "", cityOverride = "";
          if ((c.text || "").includes("】")) {
            const parts = (c.text || "").split("】");
            title = (parts[0] || "").trim();
            const obits = (parts[1] || "").trim().split(/\s+/);
            company = obits[3] || "";
          } else {
            title = bits[0] || "";
            const eduIdx = bits.findIndex((x) => x === edu);
            // 猎聘 text 末段是 "城市-区域"（如 杭州-余杭区），倒数第二段起是公司名
            const tail = bits[bits.length - 1] || "";
            const realCity = /[-—]/.test(tail) || bits.length > 2 ? tail.split(/[-—]/)[0] : "";
            if (eduIdx >= 0 && eduIdx + 1 < bits.length) {
              company = bits.slice(eduIdx + 1, bits.length - 1).join(" ") || bits.slice(eduIdx + 1).join(" ");
            }
            if (realCity && realCity.length <= 6) cityOverride = realCity;
          }
          row = {
            href: c.href,
            title,
            text: c.text,
            city: cityOverride || g.city,
            kw: g.kw,
            salary,
            exp,
            edu,
            company,
            source: "猎聘",
          };
        }
        const r = screenCard(row, { source: row.source, library });
        if (r.pass) keep.push(row);
        else why(r.reason);
      }
    }
  }
  const outFile = d + "cand.json";
  await writeJson(outFile, keep);
  log(`卡片 ${totalCards} → keep ${keep.length}`);
  log("剔除原因:", JSON.stringify(drop, null, 1));
  log("落盘:", outFile);
  keep.slice(0, 40).forEach((r, i) => log(`${i + 1}. ${r.city || ""} ${r.company} | ${(r.title || "").slice(0, 40)} | ${r.salary}`));
}

// 详情页一次抓全：核验（verify）与投递（apply --merged）共用
// 猎聘每岗只访问一次，同一次访问中完成核验与投递。
async function readDetailLite(page) {
  return page.evaluate(() => {
    const t = (e) => (e && (e.innerText || "")).replace(/\s+/g, " ").trim();
    const body = (document.body.innerText || "").replace(/\s+/g, " ");
    const closed = /职位已关闭|该职位已下线|停止招聘|已结束/.test(body);
    // 招聘人：BOSS「姓名 活跃状态」；猎聘「姓+先生/女士·职务」
    const boss = body.match(/([\u4e00-\u9fa5]{2,4})\s+(?:刚刚活跃|在线|本周活跃|今日活跃|3日内活跃|本月活跃)/);
    const lp = body.match(/([\u4e00-\u9fa5]{1,2}(?:先生|女士))·/);
    // 公司质地：BOSS「公司基本信息 <简称> <融资阶段> <规模>」
    const cm = body.match(
      /公司基本信息\s*([^\s]{2,24})\s*(未融资|不需要融资|天使轮|种子轮|A轮|B轮|C轮|D轮|E轮|F轮|已上市|融资未公开|战略投资|已退市)/
    );
    const size = (body.match(/(0-20人|20-99人|100-499人|500-999人|1000-9999人|10000人以上)/) || [])[1] || "";
    return {
      full: body.slice(0, 6000),
      closed,
      recruiter: boss ? boss[1] : lp ? lp[1] : "",
      salary: (body.match(/\d+\s*-\s*\d+\s*[Kk]/) || [""])[0],
      shortName: cm ? cm[1] : "",
      // 猎聘详情页没有「公司基本信息」这一行，stage 留空不瞎猜（误判天使轮会错杀好岗）；
      // 猎聘的质地门禁靠 size（0-20人）+ 人工看公司名兜底
      stage: cm ? cm[2] : "",
      size,
    };
  });
}

// 落地页是否真在详情页（猎聘 302 到 c.liepin.com 时抓到的是别人的岗位）
async function landingOk(page, plat) {
  const landed = String((await page.url().catch(() => "")) || "");
  const ok = plat === "LIEPIN" ? /liepin\.com\/job\//.test(landed) : /zhipin\.com\/job_detail\//.test(landed);
  return { landed, ok };
}

// ---------- verify ----------
async function cmdVerify() {
  const plat = (A.plat || "boss").toLowerCase();
  const d = await runDir("scan");
  const jobs = (await readJson(A.jobs ? careerPath(A.jobs) : d + "cand.json", [])) || [];
  const list = jobs.filter((j) => platOf(j.href) === (plat === "boss" ? PLAT.BOSS : PLAT.LP));
  const { start, end } = parseRange(A.range, list.length);
  const outFile = d + `verify-${plat}.json`;
  const rs = await resume(outFile, (r) => r.href);
  const task = await openTask("career verify");
  const page = await singlePage(task);
  const th = plat === "boss" ? DEFAULT_THROTTLE.bossDetail : DEFAULT_THROTTLE.lpDetail;
  log(`verify ${plat} 候选${list.length} 本批 ${start}-${end}`);
  const lpGuard = createLpGuard(d);
  let lpStopped = "";
  for (const j of list.slice(start, end)) {
    if (rs.has(j.href)) continue;
    const rec = { href: j.href, company: j.company, title: j.title, salary: j.salary, city: j.city, source: j.source, detail: {}, status: "" };
    try {
      // 猎聘：熔断 + 配额 + 60–90s 间隔，任一不满足直接停止本批（不触网）
      if (plat === "liepin") {
        try {
          const u = await lpGuard.before(j.company);
          log(`lp 配额 ${u.hourUsed}/${LP_LIMITS.perHour} 时 · ${u.dayUsed}/${LP_LIMITS.perDay} 日`);
        } catch (e) {
          lpStopped = String(e.message || e);
          log("STOP", lpStopped);
          break;
        }
      }
      await page.goto(j.href, { timeout: 60000 }).catch(() => {});
      if (plat === "liepin") lpGuard.record();
      await waitR(th);
      const risk = await riskOf(page);
      if (risk.ban || risk.login) {
        await rs.add({ ...rec, status: "risk-stop" });
        throw new Error("风控/登录失效，按红线停止");
      }
      const dd = await readDetailLite(page);
      rec.detail = dd;
      // 猎聘 /job/xxx.shtml 直开可能 302 到 c.liepin.com 推荐列表，
      // 抓到的薪资/招聘人/公司质地全是别人的岗位。落地页不是详情页就一律作废。
      const { landed, ok: landOk } = await landingOk(page, plat.toUpperCase());
      if (!landOk) {
        // 猎聘被封是全局性的：熔断当日剩余批次，不继续硬试（越试封得越久）
        if (plat.toUpperCase() === "LIEPIN" && isBlockLanding(landed)) {
          const b = lpGuard.markBlocked(`落地页跳转 ${String(landed).slice(0, 40)}`);
          rec.status = "lp-blocked";
          rec.note = `详情页被 302 到 c.liepin.com，已熔断 ${Math.round((b.blockedUntil - Date.now()) / 60000)} 分钟`;
          await rs.add(rec);
          log(JSON.stringify({ co: rec.company, s: rec.status, until: new Date(b.blockedUntil).toISOString() }));
          lpStopped = rec.note;
          break;
        }
        rec.status = "redirected";
        rec.note = `落地页非详情页（${String(landed).slice(0, 60)}），数据不可信`;
        await rs.add(rec);
        log(JSON.stringify({ co: rec.company, s: rec.status, landed: String(landed).slice(0, 50) }));
        continue;
      }
      rec.quality = { stage: dd.stage, size: dd.size, alias: dd.shortName };
      const bad = stageBad(dd.stage, dd.size);
      // 卡片薪资常被省略或写「面议」，需要以详情正文再判一次。
      const salText = /\d/.test(String(rec.salary || "")) ? rec.salary : (dd.salary || "");
      const sok = salaryOk(salText);
      rec.status = dd.closed
        ? "closed"
        : bad
          ? "bad-stage"
          : sok === false
            ? "salary-fail"
            : sok === null
              ? "salary-unknown"
              : "ok";
      if (bad) rec.note = "④ 公司质地：" + bad;
      if (sok === false) rec.note = `① 薪资不符（卡片 ${rec.salary || "空"} / 详情 ${dd.salary || "未标注"}）`;
      if (sok === null) rec.note = "① 薪资面议或未标注，需人工确认";
      rec.salaryFinal = salText;
    } catch (e) {
      if (/风控\/登录失效/.test(String(e))) throw e;
      rec.status = "err";
      rec.note = String(e).slice(0, 80);
    }
    await rs.add(rec);
    log(JSON.stringify({ co: rec.company, s: rec.status, recruiter: rec.detail?.recruiter || "", jd: (rec.detail?.full || "").length }));
  }
  const c = {};
  rs.out.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
  log("DONE", JSON.stringify(c), "落盘", outFile);
  // 猎聘 verify 记录完成时间，apply 前强制 20 分钟冷却（12-09 ban 教训）
  if (plat === "liepin") await writeJson(d + ".lp-last-verify.json", Date.now());
}

// ---------- apply ----------
// 猎聘访问节流：模拟真人，禁止短期多频点击。
// 每小时详情页 ≤12 次、每天 ≤35 次；超限直接停止，不等待、不重试
// 旧守卫由 lib/lpguard.mjs 取代（8 次/时、25 次/日 + 60–90s 间隔 + 3 小时熔断）。
async function lpVisitGuardLegacy(d) {
  const p = d + ".lp-visits.json";
  let arr = (await readJson(p, [])) || [];
  const now = Date.now();
  const hour = arr.filter((t) => now - t < 3600000);
  const day = arr.filter((t) => now - t < 86400000);
  if (hour.length >= 12) throw new Error(`猎聘 1 小时内已访问 ${hour.length} 次详情页，达上限 12，暂停（约 ${Math.ceil((3600000 - (now - hour[0])) / 60000)} 分钟后恢复）`);
  if (day.length >= 35) throw new Error("猎聘今日详情页访问已达 35 次上限，明天再试");
  day.push(now);
  await writeJson(p, day);
}

// 模拟真人浏览：进详情页后停留、滚动、鼠标移动；不机械直冲
async function lpHumanVisit(page, url) {
  await page.goto(url, { timeout: 45000 }).catch(() => {});
  await wait(rnd(5200, 9200));
  await page.evaluate(() => window.scrollTo(0, 220 + Math.floor(Math.random() * 420))).catch(() => {});
  await wait(rnd(900, 1900));
  await page.mouse.move(rnd(120, 900), rnd(180, 700)).catch(() => {});
  await wait(rnd(600, 1400));
}

// access-blocked 存池：identity-mismatch（详情页重定向/访问受限）存池，隔≥3小时可重试
async function saveBlocked(d, rec, j, url) {
  const p = d + "access-blocked-liepin.json";
  const pool = (await readJson(p, [])) || [];
  if (pool.some((x) => x.href === j.href)) return;
  pool.push({ ...j, blockedAt: Date.now(), failUrl: url.slice(0, 120) });
  await writeJson(p, pool);
  log(`存池 access-blocked: ${rec.co}（池 ${pool.length} 条，≥3 小时后可用 --retry-blocked 重试）`);
}

// 称呼占位替换：msg 里写「{称呼}您好。」，进会话后按页面真实姓氏+性别填；
// 读不到就使用「您好。」开头，不编造姓氏。
async function fillSalutation(page, plat, j) {
  const raw = String(j.msg || "");
  if (!raw.includes("{称呼}")) return raw;
  let sal = String(j.recruiter || "").trim();
  // recruiter 字段可能是裸名，禁止直接用作称呼。
  // 裸名不能直接作为称呼，应改从页面抓「姓+先生/女士」，抓不到用「您好」。
  if (sal && !/(先生|女士|经理|总监|主任|主管|组长|老师|总)$/.test(sal)) sal = "";
  if (!sal) {
    sal = await page
      .evaluate(() => {
        const grab = (txt) => {
          const m = String(txt || "").match(/([\u4e00-\u9fa5]{1,2})(先生|女士)/);
          return m ? m[0] : "";
        };
        const sels = [".name-text", ".im-ui-contact-list-item.active", "[class*=conversation-title]", "[class*=chat-title]"];
        for (const s of sels) {
          const e = document.querySelector(s);
          if (e) {
            const v = grab(e.innerText);
            if (v) return v;
          }
        }
        return grab((document.body.innerText || "").slice(0, 800));
      })
      .catch(() => "");
  }
  if (!sal) {
    log(JSON.stringify({ co: j.co, warn: "称呼未读到，改用「您好」开头" }));
    return raw.replace("{称呼}您好。", "您好。").replace("{称呼}", "");
  }
  return raw.replace("{称呼}", sal);
}

async function cmdApply() {
  await requireOnboardingReady();
  const cfg = await loadConfig();
  const plat = (A.plat || "boss").toUpperCase();
  // 猎聘合并模式：一次访问同时完成「核验 + 投递」。
  // 旧两段式 verify 一次 + apply 一次，每岗耗 2 次配额（8 次/时只能投 4 个）；合并后 1 次配 1 个。
  // 要从头走老流程（先 verify 再看结果）加 --legacy。
  const merged = plat === "LIEPIN" && !A.legacy && A.merged !== "0" && A.merged !== 0;
  const greetFile = A.greet ? careerPath(A.greet) : null;
  if (!greetFile) return err("缺 --greet 招呼语文件");
  let jobs = (await readJson(greetFile, [])) || [];
  const rawN = jobs.length;
  jobs = jobs.filter((j) => (j.plat === "BOSS" ? "BOSS" : "LIEPIN") === (plat === "BOSS" ? "BOSS" : "LIEPIN"));
  // 12-10 踩过：greet 文件缺 plat 字段 → 全部默认 LIEPIN → 跑 BOSS 时静默「本批 0 条」
  if (rawN && !jobs.length) {
    return err(`招呼语 ${rawN} 条全部被平台过滤掉（目标 ${plat}）：每条必须带 plat 字段 "BOSS" 或 "LIEPIN"`);
  }
  if (A.co) jobs = jobs.filter((j) => (j.co || "").includes(A.co));
  const { start, end } = parseRange(A.range, jobs.length);
  jobs = jobs.slice(start, end);
  const d = await runDir("apply");
  const outFile = d + `apply-${plat.toLowerCase()}.json`;
  // 猎聘 verify→apply 冷却 20 分钟（仅老两段式需要；合并模式不再有 verify 这一段）
  if (plat === "LIEPIN" && !merged && !A.skipCooldown) {
    const day = await runDir();
    const t = (await readJson(day + ".lp-last-verify.json", 0)) || 0;
    const left = 20 * 60000 - (Date.now() - t);
    if (t && left > 0) throw new Error(`猎聘 verify 后冷却 20 分钟（剩 ${Math.ceil(left / 60000)} 分钟），可用 --skip-cooldown 显式跳过`);
  }
  const rs = await resume(outFile, (r) => r.href);
  const task = await openTask("career apply");
  const page = await singlePage(task);
  const gap = (cfg.throttle.betweenSends || DEFAULT_THROTTLE.betweenSends).slice();
  if (A.gap) {
    const [a, b] = String(A.gap).split("-").map(Number);
    if (a) gap[0] = a * 1000, gap[1] = (b || a) * 1000;
  }
  log(`apply ${plat} 本批 ${jobs.length} 条${merged ? "（合并模式：核验+投递同次访问）" : ""}`);
  const lpGuardApply = createLpGuard(d);
  let first = true;
  for (const j of jobs) {
    if (rs.has(j.href)) {
      log("skip done", j.co);
      continue;
    }
    if (!first) await wait(rnd(gap[0], gap[1]));
    first = false;
    const rec = { href: j.href, co: j.co, title: j.title, city: j.city, plat, msg: j.msg, industry: j.industry || "", salary: j.salary || "", status: "", note: "" };
    try {
      // 猎聘：熔断 + 配额 + 60–90s 间隔 + 模拟真人浏览（BOSS 保持原节奏）
      if (plat === "LIEPIN") {
        const u = await lpGuardApply.before(j.co);
        log(`lp 配额 ${u.hourUsed}/${LP_LIMITS.perHour} 时 · ${u.dayUsed}/${LP_LIMITS.perDay} 日`);
        await lpHumanVisit(page, j.href);
        lpGuardApply.record();
      } else {
        await page.goto(j.href, { timeout: 45000 }).catch(() => {});
        await wait(rnd(2600, 3600));
      }
      const atUrl = await page.url().catch(() => "");
      const risk = await riskOf(page);
      if (risk.ban || risk.login) {
        await rs.add({ ...rec, status: "risk-stop" });
        await rs.save();
        throw new Error("风控/登录失效，停止");
      }
      // 身份校验：页面文本含公司名核心键，或含平台公司简称（两者常不一致）
      let ident = await page.evaluate(() => document.body.innerText.slice(0, 900));
      let meta = { shortName: "", stage: "", size: "" };
      if (plat === "LIEPIN" && merged) {
        // ① 落地页必须真在详情页（302 到 c.liepin.com 时整页都是别人的岗位）
        const { landed, ok: landOk } = await landingOk(page, "LIEPIN");
        if (!landOk) {
          if (isBlockLanding(landed)) {
            const b = lpGuardApply.markBlocked(`apply 落地页跳转 ${String(landed).slice(0, 40)}`);
            await rs.add({ ...rec, status: "lp-blocked", note: `详情页被封，熔断 ${Math.round((b.blockedUntil - Date.now()) / 60000)} 分钟` });
            await rs.save();
            log(JSON.stringify({ co: rec.co, s: "lp-blocked", until: new Date(b.blockedUntil).toISOString() }));
            break;
          }
          await saveBlocked(d, rec, j, landed);
          await rs.add({ ...rec, status: "access-blocked", note: `落地页非详情页（${String(landed).slice(0, 50)}），存池待重试` });
          await rs.save();
          log(JSON.stringify({ co: rec.co, s: "access-blocked" }));
          continue;
        }
        // ② 同一次访问里把详情字段全抓下来，就地做 ①薪资 ④质地 与关闭判定
        const dd = await readDetailLite(page);
        ident = dd.full || ident; // 详情页前 900 字可能还没到公司名，用全文比
        meta = { shortName: dd.shortName, stage: dd.stage, size: dd.size };
        rec.detail = { recruiter: dd.recruiter, stage: dd.stage, size: dd.size, jd: (dd.full || "").length };
        rec.merged = true;
        rec.quality = { stage: meta.stage, size: meta.size, alias: meta.shortName };
        // 卡片薪资常被省略或写「面议」，以详情正文为准再判一次
        const salText = /\d/.test(String(j.salary || "")) ? j.salary : (dd.salary || "");
        rec.salaryFinal = salText;
        const badS = stageBad(dd.stage, dd.size);
        const sok = salaryOk(salText);
        const fail = dd.closed
          ? ["closed", "岗位已关闭/下线"]
          : badS
            ? ["bad-stage", "④ 公司质地：" + badS]
            : sok === false
              ? ["salary-fail", `① 薪资不符（卡片 ${j.salary || "空"} / 详情 ${dd.salary || "未标注"}）`]
              : sok === null
                ? ["salary-unknown", "① 薪资面议且详情未标注，需人工确认"]
                : null;
        if (fail) {
          await rs.add({ ...rec, status: fail[0], note: fail[1] });
          await rs.save();
          log(JSON.stringify({ co: rec.co, s: fail[0], why: fail[1] }));
          continue;
        }
        if (A.dry) {
          await rs.add({ ...rec, status: "dry-ok", note: `核验通过未发送（--dry）· JD ${rec.detail.jd} 字 · 薪 ${salText || "?"}` });
          log(JSON.stringify({ co: rec.co, s: "dry-ok", sal: salText, stage: dd.stage || "-", size: dd.size || "-", recruiter: dd.recruiter || "-" }));
          continue;
        }
        log(JSON.stringify({ co: rec.co, gate: "pass", sal: salText, jd: rec.detail.jd, recruiter: dd.recruiter || "-" }));
      } else if (plat === "BOSS") {
        meta = await readJobMeta(page);
      }
      if (!rec.quality) rec.quality = { stage: meta.stage, size: meta.size, alias: meta.shortName };
      const identOk = hitKeys(ident, coKeys(j.co)) || (meta.shortName && hitKeys(ident, coKeys(meta.shortName)));
      if (!identOk) {
        // 猎聘详情页被 302 到 c.liepin.com = 全局封禁 → 熔断当日剩余批次，不逐条硬试
        if (plat === "LIEPIN" && isBlockLanding(atUrl)) {
          const b = lpGuardApply.markBlocked(`apply 落地页跳转 ${String(atUrl).slice(0, 40)}`);
          await rs.add({ ...rec, status: "lp-blocked", note: `详情页被封，熔断 ${Math.round((b.blockedUntil - Date.now()) / 60000)} 分钟` });
          await rs.save();
          log(JSON.stringify({ co: rec.co, s: "lp-blocked", until: new Date(b.blockedUntil).toISOString() }));
          break;
        }
        // 猎聘详情页重定向（c.liepin.com）→ access-blocked 存池，≥3 小时后重试；其他仍判 identity-mismatch
        if (plat === "LIEPIN" && /c\.liepin|liepin\.com\/\?time=/.test(atUrl)) {
          await saveBlocked(d, rec, j, atUrl);
          await rs.add({ ...rec, status: "access-blocked", note: "详情页重定向到个人首页，存池待重试" });
          log(JSON.stringify({ co: rec.co, s: "access-blocked" }));
        } else {
          await rs.add({ ...rec, status: "identity-mismatch", note: "页面无公司名/简称" });
          log(JSON.stringify({ co: rec.co, s: "identity-mismatch" }));
        }
        await rs.save();
        continue;
      }
      // ④ 公司质地门禁：天使轮/种子轮/0-20人 直接不投
      const badStage = stageBad(meta.stage, meta.size);
      if (badStage) {
        await rs.add({ ...rec, status: "bad-stage", note: badStage });
        log(JSON.stringify({ co: rec.co, s: "bad-stage", why: badStage }));
        continue;
      }
      if (A.dry) {
        await rs.add({ ...rec, status: "dry-ok", note: "核验通过未发送（--dry）" });
        log(JSON.stringify({ co: rec.co, s: "dry-ok" }));
        continue;
      }
      if (plat === "BOSS") {
        const ok = await bossEnterFromJob(page);
        if (!ok) {
          await rs.add({ ...rec, status: "no-btn" });
          log(JSON.stringify({ co: rec.co, s: "no-btn" }));
          continue;
        }
        await wait(rnd(1600, 2400));
        // 关键：不依赖跳转结果，进聊天页按公司名/平台简称定位会话（防串台）
        const conv = await bossOpenByName(page, j.co, { aliases: meta.shortName ? [meta.shortName] : [] });
        if (!conv) {
          await rs.add({ ...rec, status: "no-session" });
          log(JSON.stringify({ co: rec.co, s: "no-session" }));
          continue;
        }
        if (!conv.inp) {
          await rs.add({ ...rec, status: "no-input" });
          log(JSON.stringify({ co: rec.co, s: "no-input" }));
          continue;
        }
        // 称呼铁律兜底：裸名开头一律改写为「您好」，宁可没名字也不能直呼全名。
        const sB = salutationSafe(await fillSalutation(page, "BOSS", j));
        if (sB.changed) log(JSON.stringify({ co: rec.co, warn: `招呼语直呼其名「${sB.dropped}」，已改写为「您好」开头` }));
        const msgB = sB.msg;
        if (conv.mine.some((m) => norm(m).includes(norm(msgB).slice(0, 18)))) {
          await rs.add({ ...rec, status: "dup-skip", note: "已有同文案" });
          log(JSON.stringify({ co: rec.co, s: "dup-skip" }));
          continue;
        }
        const r = await bossSend(page, conv.inp, msgB);
        rec.status = r.ok ? "sent" : "unverified";
        rec.note = `self ${r.before}->${r.after}|hit=${r.hit}|val=${r.val}`;
      } else {
        const ok = await lpEnterFromJob(page);
        if (!ok) {
          await rs.add({ ...rec, status: "no-chat-btn" });
          log(JSON.stringify({ co: rec.co, s: "no-chat-btn" }));
          continue;
        }
        await wait(rnd(5000, 6400));
        let st = await readLp(page);
        // 身份校验：会话项/页面头部含公司名
        if (!hitKeys(`${st.conv} ${st.bodyHead}`, coKeys(j.co))) {
          // 单标签重试：回职位页重新点「继续聊」，绝不开第二个标签
          await page.goto(j.href, { timeout: 45000 }).catch(() => {});
          await wait(rnd(2600, 3600));
          const again = await lpEnterFromJob(page);
          if (again) {
            await wait(rnd(5000, 6400));
            st = await readLp(page);
          }
          if (!hitKeys(`${st.conv} ${st.bodyHead}`, coKeys(j.co))) {
            await rs.add({ ...rec, status: "wrong-conv", note: (st.conv || "").slice(0, 30) });
            log(JSON.stringify({ co: rec.co, s: "wrong-conv" }));
            continue;
          }
        }
        if (!st.inp) {
          await rs.add({ ...rec, status: "no-input" });
          log(JSON.stringify({ co: rec.co, s: "no-input" }));
          continue;
        }
        const sL = salutationSafe(await fillSalutation(page, "LIEPIN", j));
        if (sL.changed) log(JSON.stringify({ co: rec.co, warn: `招呼语直呼其名「${sL.dropped}」，已改写为「您好」开头` }));
        const msgL = sL.msg;
        if (st.mine.some((m) => norm(m).includes(norm(msgL).slice(0, 18)))) {
          await rs.add({ ...rec, status: "dup-skip", note: "已有同文案" });
          log(JSON.stringify({ co: rec.co, s: "dup-skip" }));
          continue;
        }
        const r = await lpSend(page, st.inp, st.send, msgL);
        rec.status = r.ok ? "sent" : "unverified";
        rec.note = `typed=${r.typed}|self ${r.before}->${r.after}|hit=${r.hit}|val=${r.val}`;
      }
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      if (/猎聘熔断中|猎聘 1 小时详情访问|猎聘今日详情访问/.test(msg)) {
        // 猎聘配额/熔断：本条记为 lp-blocked，整批停止（不逐条重试，越试封越久）
        rec.status = "lp-blocked";
        rec.note = msg.slice(0, 90);
        await rs.add(rec);
        await rs.save();
        log(JSON.stringify({ co: rec.co, s: rec.status, note: rec.note.slice(0, 70) }));
        break;
      }
      rec.status = "error";
      rec.note = msg.slice(0, 90);
    }
    await rs.add(rec);
    log(JSON.stringify({ co: rec.co, s: rec.status, note: rec.note.slice(0, 60) }));
  }
  const c = {};
  rs.out.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
  log("DONE", JSON.stringify(c), "落盘", outFile);

  // 回写台账：sent 的建新行（状态/真实进展=已投递，投递=今天，下次跟进=+3）
  const toWrite = rs.out.filter((r) => r.status === "sent" && !r.written);
  if (toWrite.length) {
    log("回写台账:", toWrite.length);
    let ok = 0;
    if (notionEnabled()) {
      await page.goto(NOTION.ledgerPage, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
      await wait(6000);
      for (const r of toWrite) {
        const who = r.quality?.alias || "";
        const note = [
          `${today()} ${plat === "BOSS" ? "BOSS" : "猎聘"}投递（career.mjs apply${r.merged ? "，合并模式：核验+投递同次访问" : ""}）。`,
          who ? `平台简称：${who}。` : "",
          `三重校验：${r.note}。`,
          r.quality?.stage ? `公司质地：${r.quality.stage}/${r.quality.size || "?"}。` : "",
          r.merged && r.salaryFinal && r.salaryFinal !== r.salary ? `详情薪资：${r.salaryFinal}。` : "",
        ].join("");
        const st = await createRow(page, {
          岗位: r.title,
          公司: r.co,
          报价: r.salary || "",
          投递途径: plat === "BOSS" ? "BOSS直聘" : "猎聘",
          状态: "已投递",
          真实进展: "已投递",
          链接: r.href,
          备注: note,
          投递日期: today(),
          下次跟进: addDays(3),
          ...(r.industry ? { 具体方向: r.industry } : {}),
        }).catch(() => 0);
        if (st === 200) {
          r.written = true;
          ok++;
        }
        await wait(260);
      }
    } else {
      for (const r of toWrite) {
        const row = await upsertApplication(LOCAL_LEDGER, {
          id: localRecordId(r),
          co: r.co,
          role: r.title,
          st: "已投递",
          prog: "已投递",
          link: r.href,
          applied: today(),
          next: addDays(3),
          note: r.note,
          price: r.salary || "",
          dir: r.industry || "",
          way: plat === "BOSS" ? "BOSS直聘" : "猎聘",
        });
        r.localId = row.id;
        r.id = row.id;
        r.written = true;
        ok++;
      }
    }
    await rs.save();
    log(`回写完成 ${ok}/${toWrite.length}（已成功的不重复写）`);
  }
}

// ---------- followup ----------
// Notion 日期字段有两种形态：字符串 "2026-12-04" 与对象 {type:"date",start:"2026-12-04"}。
// 12-10 漏统计 20 条逾期跟进，就是对象形态被字符串比较跳过了。所有日期比较必须先归一。
const dateStr = (x) => (x && typeof x === "object" ? x.start || "" : String(x || ""));

async function cmdFollowup() {
  await requireOnboardingReady();
  const cfg = await loadConfig();
  const d = await dayDir();
  const snapshotRows = await readJson(d + "notion-all.json", null);
  const rows = snapshotRows ?? (notionEnabled() ? null : await readLocalLedger(LOCAL_LEDGER));
  if (rows === null) return err("缺台账快照：先跑 notion pull");

  if (sub === "prep") {
    // 逾期候选：状态=已投递/跟进第一轮 且 下次跟进 ≤ 今天
    const t = today();
    const due = rows.filter(
      (r) => ["已投递", "跟进第一轮"].includes(r.st) && dateStr(r.next) && dateStr(r.next) <= t
    );
    const out = due.map((r) => ({
      id: r.id,
      co: r.co,
      role: r.role,
      link: r.link,
      round: r.st === "已投递" ? 1 : 2,
      next: r.next,
      applied: r.applied,
      r1: r.r1,
    }));
    await writeJson(d + "followup-queue.json", out);
    const b = out.filter((x) => /zhipin/.test(x.link)).length;
    log(`逾期候选 ${out.length}（BOSS ${b} / 猎聘 ${out.length - b}）→ ${d}followup-queue.json`);
    out.slice(0, 30).forEach((x) => log(`  ${x.round}轮 ${x.co} | ${(x.role || "").slice(0, 30)} | ${x.next}`));
    return;
  }

  // ---------- followup run：核查 + 发送 + 定向回读，单遍完成（12-09 提速） ----------
  // 与 check→send 两段式的区别：
  //  ① 只定位会话一次（索引跳转），结论与发送共用同一次打开；
  //  ② 台账回读走 readRows（按 id 取），不拉全库，也不受 pullAll 返回 0 条的空转影响；
  //  ③ plan 文件自带 msg，不再依赖 followup-queue.json 的链接。
  // plan 条目：{ id, co, role, msg, round?, plat? }
  if (sub === "run") {
    const planFile = A.ids ? careerPath(A.ids) : path.join(CAREER, "approved.json");
    const raw = (await readJson(planFile, null)) || [];
    const plan = Array.isArray(raw) ? raw : [];
    if (!plan.length) return err(`缺 plan 文件（[{id,co,role,msg,round}]）：${planFile}`);
    const badIds = plan.filter((p) => !isRowId(p.id));
    if (badIds.length) {
      badIds.forEach((p) => err(`  - ${p.co} | ${p.role || ""} | id=${p.id}`));
      return err("拒绝发送：存在无真实行 id 的条目，先 createRow 建行再跟进");
    }
    const dry = String(A.dry ?? "") === "1";
    const onlyPlat = String(A.plat || "").toLowerCase();
    const rank = (p) => (/boss/i.test(p.plat || "") || /zhipin/.test(p.link || "") ? 0 : 1);
    const ordered = plan.filter((p) => !onlyPlat || (onlyPlat === "boss" ? rank(p) === 0 : rank(p) === 1)).sort((a, b) => rank(a) - rank(b));
    // dry 结果必须单独落盘：否则「would-send」混进正式 resume 文件，统计口径被污染
    const outFile = d + (dry ? "followup-run-dry.json" : "followup-run.json");
    const rs = await resume(outFile, (r) => r.id);
    const task = await openTask("career followup");
    const page = await singlePage(task);
    let chatIndex = null;
    const gapRange = A.gap
      ? String(A.gap).split("-").map((x) => Number(x) * 1000)
      : cfg.throttle.betweenOwn || DEFAULT_THROTTLE.betweenOwn;
    log(`followup run：${ordered.length} 条${dry ? "（dry 只核查不发送）" : ""}`);

    let first = true;
    for (const it of ordered) {
      if (rs.has(it.id)) {
        log("skip done", it.co);
        continue;
      }
      const round = Number(it.round || 1);
      // 称呼铁律同样适用于跟进：plan 里写死裸名时这里强制改写为「您好」。
      if (!it.msg) {
        await rs.add({ id: it.id, co: it.co, role: it.role, round, status: "missing-msg", note: "未提供已批准跟进话术" });
        log(JSON.stringify({ co: it.co, s: "missing-msg" }));
        continue;
      }
      const safeMsg = salutationSafe(it.msg);
      if (safeMsg.changed) log(JSON.stringify({ co: it.co, warn: `跟进文案直呼其名「${safeMsg.dropped}」，已改写为「您好」开头` }));
      const msg = safeMsg.msg;
      const rec = { id: it.id, co: it.co, role: it.role, round, msg, status: "", note: "", plat: it.plat || "" };
      try {
        if (!first && !dry) await wait(rnd(gapRange[0], gapRange[1]));
        first = false;
        const isBoss = rank(it) === 0;
        let conv = null;
        if (isBoss) {
          if (it.link) {
            await page.goto(it.link, { timeout: 60000 }).catch(() => {});
            await waitUntil(() => page.evaluate(() => !!document.querySelector(".chat-conversation")), { timeout: 8000, interval: 300 });
            const meta = await readJobMeta(page);
            const ok = await bossEnterFromJob(page);
            if (ok) await wait(rnd(1000, 1400));
            conv = await waitUntil(
              async () => {
                const c = await readBoss(page);
                return c.hasConv && hitKeys(c.selected || "", coKeys(it.co)) ? c : null;
              },
              { timeout: 5000, interval: 350 }
            );
            if (!conv) {
              if (!chatIndex) chatIndex = await bossBuildChatIndex(page);
              conv = await bossOpenFast(page, it.co, chatIndex, { aliases: meta.shortName ? [meta.shortName] : [] });
            }
          } else {
            if (!chatIndex) chatIndex = await bossBuildChatIndex(page);
            conv = await bossOpenFast(page, it.co, chatIndex);
          }
          if (!conv && !rec.status) rec.status = "no-session";
        } else if (!it.link) {
          rec.status = "no-link";
        } else {
          await page.goto(it.link, { timeout: 60000 }).catch(() => {});
          await waitUntil(() => page.evaluate(() => (document.body?.innerText || "").length > 200), { timeout: 8000, interval: 300 });
          const ok = await lpEnterFromJob(page);
          if (!ok) rec.status = "no-chat-btn";
          else {
            conv = await waitUntil(
              async () => {
                const st = await readLp(page);
                return hitKeys(`${st.conv} ${st.bodyHead}`, coKeys(it.co)) && st.inp ? st : null;
              },
              { timeout: 9000, interval: 500 }
            );
            if (!conv) rec.status = "wrong-conv";
          }
        }
        if (conv && !rec.status) {
          const mine = conv.mine || [];
          const theirs = conv.theirs || [];
          const realReply = theirs.filter((x) => x.length > 3 && !/系统|已读|已送达|查看|投递|PK|共\d+人|该职位|建议你|竞争者|您的附件|简历|交换微信/.test(x));
          if (realReply.length) rec.status = "has-reply";
          else if (mine.some((m) => norm(m).includes(norm(msg).slice(0, 18)))) rec.status = "dup";
          else if (!conv.inp) rec.status = "no-input";
          else if (dry) rec.status = "would-send";
          else {
            const r = isBoss ? await bossSend(page, conv.inp, msg) : await lpSend(page, conv.inp, conv.send, msg);
            rec.status = r.ok ? "sent" : "unverified";
            rec.note = `self ${r.before ?? 0}->${r.after ?? 0}|hit=${r.hit}|val=${r.val}`;
          }
        }
      } catch (e) {
        rec.status = "error";
        rec.note = String(e).slice(0, 90);
      }
      await rs.add(rec);
      log(JSON.stringify({ co: rec.co, s: rec.status, note: rec.note.slice(0, 46) }));
    }

    // 回写 + 定向回读（同一遍内完成，不拉全库）
    if (!dry) {
      const toWrite = rs.out.filter((r) => r.status === "sent" && !r.written);
      if (toWrite.length) {
        if (notionEnabled()) {
          await page.goto(NOTION.ledgerPage, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
          await wait(4000);
          for (const r of toWrite) {
            r.http = await setProps(page, r.id, followupOps(r.round || 1, today(), addDays(7))).catch(() => 0);
            await wait(220);
          }
        } else {
          for (const r of toWrite) {
            await markLocalFollowup(LOCAL_LEDGER, r.id, {
              round: r.round || 1,
              date: today(),
              next: (r.round || 1) === 1 ? addDays(7) : "",
            });
            r.written = true;
          }
        }
      }
      const sent = rs.out.filter((r) => r.status === "sent");
      if (sent.length) {
        const back = notionEnabled()
          ? await readRows(page, sent.map((r) => r.id)).catch(() => [])
          : await readLocalRows(LOCAL_LEDGER, sent.map((r) => r.id));
        const byId = new Map(back.map((x) => [x.id, x]));
        let pass = 0;
        for (const r of sent) {
          const b = byId.get(r.id);
          const want = (r.round || 1) === 1 ? "跟进第一轮" : "跟进第二轮";
          const r1ok = (r.round || 1) === 1 ? b?.r1 === today() : true;
          const r2ok = (r.round || 1) === 2 ? b?.r2 === today() : true;
          r.readback = b ? { st: b.st, prog: b.prog, r1: b.r1, r2: b.r2, next: b.next } : null;
          r.verified = !!b && b.st === want && b.prog === "跟进中" && r1ok && r2ok;
          if (r.verified) pass++;
        }
        await rs.save();
        log(`回读校验 ${pass}/${sent.length} 通过`);
        sent.filter((r) => !r.verified).forEach((r) => err(`  FAIL ${r.co} http=${r.http ?? "-"} readback=${JSON.stringify(r.readback)}`));
      }
    }
    const c = {};
    rs.out.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
    log("DONE", JSON.stringify(c));
    return;
  }

  const plat = (A.plat || "boss").toLowerCase();
  const round = Number(A.round || 1);
  const q = (await readJson(d + "followup-queue.json", null)) || (await readJson((await runDir()) + "followup-queue.json", null));
  if (!q) return err("缺 followup-queue.json：先跑 followup prep");
  let items = q.filter((x) => (plat === "boss" ? /zhipin/.test(x.link) : /liepin/.test(x.link)) && x.round === round);

  if (sub === "check") {
    const { start, end } = parseRange(A.range, items.length);
    items = items.slice(start, end);
    const outFile = d + `followup-check-${plat}.json`;
    const rs = await resume(outFile, (r) => r.id);
    const task = await openTask("career check");
    const page = await singlePage(task);
    log(`check ${plat} ${start}-${end}（${items.length} 条）`);
    for (const it of items) {
      if (rs.has(it.id)) continue;
      const rec = { id: it.id, co: it.co, role: it.role, plat, mineN: 0, status: "" };
      try {
        await page.goto(it.link, { timeout: 60000 }).catch(() => {});
        await wait(rnd(3000, 4000));
        let mine = [], theirs = [], conv = "";
        if (plat === "boss") {
          // 先点「继续沟通」建立/激活会话，再按公司名定位（不依赖跳转结果）
          const meta = await readJobMeta(page);
          const clicked = await bossEnterFromJob(page);
          if (clicked) await wait(rnd(1800, 2600));
          const c = await bossOpenByName(page, it.co, { aliases: meta.shortName ? [meta.shortName] : [], curFirst: clicked });
          if (!c) {
            rec.status = clicked ? "no-session" : "no-btn";
            await rs.add(rec);
            log(JSON.stringify({ co: rec.co, s: rec.status }));
            continue;
          }
          mine = c.mine;
          theirs = c.theirs;
          conv = c.selected;
        } else {
          const ok = await lpEnterFromJob(page);
          if (!ok) {
            rec.status = "no-chat-btn";
            await rs.add(rec);
            continue;
          }
          await wait(rnd(5000, 6400));
          const st = await readLp(page);
          mine = st.mine;
          theirs = st.theirs;
          conv = st.conv;
        }
        rec.mineN = mine.length;
        rec.conv = (conv || "").slice(0, 40);
        const real = theirs.filter((x) => x.length > 3 && !/系统|已读|已送达|查看|投递|PK|共\d+人|该职位|建议你|竞争者/.test(x));
        const f = mine.filter((t) => /仍很感兴趣|还想跟进|一直在关注/.test(t));
        rec.status = real.length ? "has-reply" : f.length ? "has-followup" : "no-followup";
      } catch (e) {
        rec.status = "err";
        rec.note = String(e).slice(0, 60);
      }
      await rs.add(rec);
      log(JSON.stringify({ co: rec.co, s: rec.status, n: rec.mineN, conv: rec.conv }));
    }
    const c = {};
    rs.out.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
    log("DONE", JSON.stringify(c));
    return;
  }

  if (sub === "send") {
    const approved = A.ids ? (await readJson(careerPath(A.ids), [])) : (await readJson(path.join(CAREER, "approved.json"), [])) || [];
    const set = new Set(approved.map(String));
    if (!set.size) return err("缺 approved.json（要发的 id 列表），退出");
    items = items.filter((x) => set.has(x.id) || set.has(x.co));
    const { start, end } = parseRange(A.range, items.length);
    items = items.slice(start, end);
    // 12-09 硬防护：跟进只能对台账里「已存在的行」发，占位/虚构 id 一律拒绝。
    // 事故：飞智 BOSS 用占位 id「NEW-FEIZHI-BOSS」发了消息，回写 setProps 返回 200 是假象
    //（Notion 对不存在的行 update 仍回 200），台账因此漏行。想跟进新公司必须先 createRow 建行。
    const badIds = items.filter((x) => !isRowId(x.id));
    if (badIds.length) {
      err("拒绝发送：以下条目无真实台账行 id（占位 id），先 createRow 建行再跟进：");
      badIds.forEach((x) => err(`  - ${x.co} | ${x.role} | id=${x.id}`));
      err("禁止用占位 id 走 followup send；也禁止把 setProps 的 200 当作建行成功。");
      return;
    }
    const outFile = d + `followup-result-${plat}.json`;
    const rs = await resume(outFile, (r) => r.id);
    const task = await openTask("career followup");
    const page = await singlePage(task);
    const gapRange = A.gap
      ? String(A.gap).split("-").map((x) => Number(x) * 1000)
      : cfg.throttle.betweenOwn || DEFAULT_THROTTLE.betweenOwn;
    log(`followup send ${plat} round=${round} 共 ${items.length} 条`);
    let chatIndex = null; // BOSS 会话索引：本批只建一次（12-09 提速）
    let first = true;
    for (const it of items) {
      if (rs.has(it.id)) {
        log("skip done", it.co);
        continue;
      }
      if (!first) await wait(rnd(gapRange[0], gapRange[1]));
      first = false;
      if (!it.msg) {
        await rs.add({ id: it.id, co: it.co, role: it.role, round, status: "missing-msg", note: "未提供已批准跟进话术" });
        log(JSON.stringify({ co: it.co, s: "missing-msg" }));
        continue;
      }
      const msg = it.msg;
      const rec = { id: it.id, co: it.co, role: it.role, round, msg, status: "", note: "" };
      try {
        await page.goto(it.link, { timeout: 60000 }).catch(() => {});
        await wait(rnd(3000, 4000));
        const risk = await riskOf(page);
        if (risk.ban || risk.login) {
          await rs.add({ ...rec, status: "risk-stop" });
          await rs.save();
          throw new Error("风控/登录失效，停止");
        }
        let mine = [], theirs = [], inp = null, sendBtn = null;
        if (plat === "boss") {
          const meta = await readJobMeta(page);
          const ok = await bossEnterFromJob(page);
          if (!ok) {
            await rs.add({ ...rec, status: "no-btn" });
            log(JSON.stringify({ co: rec.co, s: "no-btn" }));
            continue;
          }
          await wait(rnd(1600, 2400));
          let conv = await bossOpenByName(page, it.co, { aliases: meta.shortName ? [meta.shortName] : [], curFirst: ok });
          if (!conv) {
            // 老会话用搜索框搜不到，退回索引跳转（一次建索引，本批复用）
            if (!chatIndex) chatIndex = await bossBuildChatIndex(page);
            conv = await bossOpenFast(page, it.co, chatIndex, { aliases: meta.shortName ? [meta.shortName] : [] });
          }
          if (!conv) {
            await rs.add({ ...rec, status: "no-session" });
            log(JSON.stringify({ co: rec.co, s: "no-session" }));
            continue;
          }
          mine = conv.mine;
          theirs = conv.theirs;
          inp = conv.inp;
        } else {
          const ok = await lpEnterFromJob(page);
          if (!ok) {
            await rs.add({ ...rec, status: "no-chat-btn" });
            log(JSON.stringify({ co: rec.co, s: "no-chat-btn" }));
            continue;
          }
          await wait(rnd(5000, 6400));
          const st = await readLp(page);
          if (!hitKeys(`${st.conv} ${st.bodyHead}`, coKeys(it.co))) {
            await rs.add({ ...rec, status: "wrong-conv", note: (st.conv || "").slice(0, 30) });
            log(JSON.stringify({ co: rec.co, s: "wrong-conv" }));
            continue;
          }
          mine = st.mine;
          theirs = st.theirs;
          inp = st.inp;
          sendBtn = st.send;
        }
        const real = theirs.filter((x) => x.length > 3 && !/系统|已读|已送达|查看|投递|PK|共\d+人|该职位|建议你|竞争者/.test(x));
        if (real.length) {
          await rs.add({ ...rec, status: "has-reply", note: real.slice(-1)[0].slice(0, 40) });
          log(JSON.stringify({ co: rec.co, s: "has-reply" }));
          continue;
        }
        if (mine.some((m) => norm(m).includes(norm(msg).slice(0, 18)))) {
          await rs.add({ ...rec, status: "sent", note: "dup-confirmed(先前已发出)" });
          log(JSON.stringify({ co: rec.co, s: "sent", note: "dup-confirmed" }));
          continue;
        }
        if (!inp) {
          await rs.add({ ...rec, status: "no-input" });
          log(JSON.stringify({ co: rec.co, s: "no-input" }));
          continue;
        }
        const r = plat === "boss" ? await bossSend(page, inp, msg) : await lpSend(page, inp, sendBtn, msg);
        rec.status = r.ok ? "sent" : "unverified";
        rec.note = `self ${r.before ?? 0}->${r.after ?? 0}|hit=${r.hit}|val=${r.val}`;
      } catch (e) {
        rec.status = "error";
        rec.note = String(e).slice(0, 90);
      }
      await rs.add(rec);
      log(JSON.stringify({ co: rec.co, s: rec.status, note: rec.note.slice(0, 50) }));
    }
    const c = {};
    rs.out.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
    log("DONE", JSON.stringify(c));
    // 回写 Notion
    const toWrite = rs.out.filter((r) => r.status === "sent" && !r.written);
    if (toWrite.length) {
      log("回写 Notion:", toWrite.length);
      let ok = 0;
      if (notionEnabled()) {
        page.goto(NOTION.ledgerPage, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
        await wait(6000);
        for (const r of toWrite) {
          const ops = followupOps(r.round || round, today(), addDays(7));
          const st = await setProps(page, r.id, ops).catch(() => 0);
          if (st === 200) {
            r.written = true;
            ok++;
          }
          await wait(220);
        }
      } else {
        for (const r of toWrite) {
          await markLocalFollowup(LOCAL_LEDGER, r.id, {
            round: r.round || round,
            date: today(),
            next: (r.round || round) === 1 ? addDays(7) : "",
          });
          r.written = true;
          ok++;
        }
      }
      await rs.save();
      log(`回写完成 ${ok}/${toWrite.length}`);
    }
    // 定向回读：只取本批 sent 的 id，不拉全库（12-09 提速；pullAll 会间歇返回 0 条空转）
    const sentRows = rs.out.filter((r) => r.status === "sent");
    if (sentRows.length) {
      const back = notionEnabled()
        ? await readRows(page, sentRows.map((r) => r.id)).catch(() => [])
        : await readLocalRows(LOCAL_LEDGER, sentRows.map((r) => r.id));
      const byId = new Map(back.map((x) => [x.id, x]));
      let pass = 0;
      for (const r of sentRows) {
        const b = byId.get(r.id);
        const want = (r.round || round) === 1 ? "跟进第一轮" : "跟进第二轮";
        r.readback = b ? { st: b.st, prog: b.prog, r1: b.r1, r2: b.r2, next: b.next } : null;
        r.verified = !!b && b.st === want && b.prog === "跟进中";
        if (r.verified) pass++;
      }
      await rs.save();
      log(`回读校验 ${pass}/${sentRows.length} 通过`);
      sentRows.filter((r) => !r.verified).forEach((r) => err(`  FAIL ${r.co} readback=${JSON.stringify(r.readback)}`));
    }
    return;
  }

  help();
}

// 重试 access-blocked 存池：只取 blockedAt ≥3 小时的条目，写临时 greet 后走 apply 主流程
async function cmdRetryBlocked() {
  const d = await runDir("apply");
  const pool = (await readJson(d + "access-blocked-liepin.json", [])) || [];
  const ready = pool.filter((x) => Date.now() - (x.blockedAt || 0) >= 3 * 3600000);
  if (!ready.length) {
    log(`access-blocked 池 ${pool.length} 条，无满 3 小时可重试的`);
    return;
  }
  const greetFile = d + "retry-blocked-greet.json";
  await writeJson(greetFile, ready.map((x) => ({
    plat: "LIEPIN", co: x.co, title: x.title, city: x.city, href: x.href,
    msg: x.msg, recruiter: x.recruiter || "", industry: x.industry || "",
  })));
  // 从 apply-liepin.json 移除这些 href，让 resume 不跳过
  const outFile = d + "apply-liepin.json";
  const prev = (await readJson(outFile, [])) || [];
  const hrefs = new Set(ready.map((x) => x.href));
  await writeJson(outFile, prev.filter((x) => !hrefs.has(x.href)));
  // 从池中移除待重试条目（失败会重新入池）
  await writeJson(d + "access-blocked-liepin.json", pool.filter((x) => !hrefs.has(x.href)));
  log(`重试 access-blocked ${ready.length} 条（已满 3 小时）`);
  A.greet = greetFile;
  A.plat = "liepin";
  await cmdApply();
}

// ---------- 路由 ----------
// queue 模式：cmd.json 写 {"queue":[{cmd:...},{cmd:...}]} 时单进程串行执行，
// 全程复用同一标签页（不关不开），避免每批一进程导致的标签反复开关。
async function runOne(item) {
  cmd = item.cmd || "help";
  sub = item.sub || "";
  switch (cmd) {
    case "setup":
      await cmdSetup();
      break;
    case "doctor":
      await cmdDoctor();
      break;
    case "login":
      await cmdLogin();
      break;
    case "run":
      await cmdRun();
      break;
    case "notion":
      await cmdNotion();
      break;
    case "gates":
      cmdGates();
      break;
    case "scan":
      await cmdScan();
      break;
    case "parse":
      await cmdParse();
      break;
    case "verify":
      await cmdVerify();
      break;
    case "apply":
      await cmdApply();
      break;
    case "retry-blocked":
      await cmdRetryBlocked();
      break;
    case "followup":
      await cmdFollowup();
      break;
    default:
      help();
  }
}
try {
  const queue = Array.isArray(J.queue) && J.queue.length ? J.queue : [A];
  for (let i = 0; i < queue.length; i++) {
    if (queue.length > 1) log(`=== queue ${i + 1}/${queue.length}: ${queue[i].cmd} ${queue[i].sub || ""} ===`);
    await runOne(queue[i]);
  }
} catch (e) {
  err("ERROR:", String(e.message || e).slice(0, 300));
  process.exitCode = 1;
}
