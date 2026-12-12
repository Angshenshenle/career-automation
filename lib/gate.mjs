// 门禁：五道（薪资/地域/硬条件/公司质地/岗位性质）+ 查重
// 所有个人数值都来自 config.json#profile。

import { CONFIG } from "./config.mjs";

export const PROFILE = CONFIG.profile || {};

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ① 薪资：与薪资重叠区间有重叠；下限低于 floorRejectK 不投
const SAL = PROFILE.salary || {};
export const SALARY_MIN = SAL.overlapLowK ?? 0;
export const SALARY_MAX = SAL.overlapHighK ?? Number.POSITIVE_INFINITY;
export const SALARY_FLOOR = SAL.floorRejectK ?? 0;
export function salaryRange(s) {
  const m = (s || "").match(/(\d+)\s*[-–~]\s*(\d+)\s*[Kk]/);
  if (!m) return null;
  return [ +m[1], +m[2] ];
}
export function salaryOk(s) {
  const r = salaryRange(s);
  if (!r) return null; // 面无薪资（面议）/ 卡片省略 → 交详情正文判断
  const [lo, hi] = r;
  if (lo > SALARY_MAX) return false;
  if (hi < SALARY_MIN) return false;
  if (lo < SALARY_FLOOR) return false;
  return true;
}

// ② 地域：白名单/黑名单城市由 profile.region 生成
const RG = PROFILE.region || {};
const regexForCities = (cities) => new RegExp(cities.length ? cities.map(esc).join("|") : "(?!)");
export const ALLOW = regexForCities(RG.allowCities || []);
export const DENY = regexForCities(RG.denyCities || []);

// ③ 硬条件：年限下限 / 届别，由 profile.hardFilters 生成
const HF = PROFILE.hardFilters || {};
const MAXY = HF.maxYearsMin;
const from = MAXY + 1;
const above = [];
if (Number.isInteger(MAXY)) {
  for (let y = from; y <= 10; y++) above.push(`${y}年以上`);
}
export const EXP_BAD = Number.isInteger(MAXY)
  ? new RegExp(`(^|[^0-9])([${from}-9]|1[0-9])\\s*[-–~]\\s*\\d+\\s*年|` + above.join("|"))
  : /(?!)/;
const yy = (y) => `${y}届|${String(y).slice(2)}届`;
const regexForYears = (years) => new RegExp(years.length ? years.map(yy).join("|") : "(?!)");
export const GRAD_GOOD = regexForYears(HF.gradYears || []);
export const GRAD_BAD = regexForYears(HF.futureGradYears || []);
export const EDU_BAD = /硕士|博士|研究生|985背景|仅985|QS100|C9/;
export const PARTTIME = /兼职|非全日制|日结|完工结|元\/时|元\/天|小时工/;

// BOSS 薪资用私有字符加密（\uE031-\uE03A 对应 0-9）
export const decodeBossSalary = (s) => (s || "").replace(/[\uE031-\uE03A]/g, (ch) => String(ch.codePointAt(0) - 0xE031));

// ④ 公司质地（需页面/公开信息核查，非文本可判）
const ST = PROFILE.stage || {};
const BAD_STAGES = ST.badStages || [];
const BAD_SIZES = ST.badSizes || [];
export const BAD_STAGE =
  BAD_STAGES.length || BAD_SIZES.length
    ? new RegExp(BAD_STAGES.map(esc).join("|") + "|^" + BAD_SIZES.map(esc).join("|^"))
    : /(?!)/;
export function stageBad(stage, size) {
  const s = stage || "";
  const n = (size || "").trim();
  const hitStage = BAD_STAGES.find((k) => s.includes(k));
  if (hitStage) return hitStage;
  const hitSize = BAD_SIZES.find((p) => n.startsWith(p));
  if (hitSize) return hitSize;
  return "";
}

// ⑤ 岗位性质：默认不投劳务派遣、人事外包和岗位外包。
export const OUTSOURCE = /劳务派遣|人事外包|岗位外包|人才外包|外包岗位|（外包）|\(外包\)|-外包|驻场外包/;
// 非目标岗（标题层）
export const JUNK_TITLE =
  /标注|训练师|刷题|伴学|短视频|漫剧|推文|抽卡|剪辑|美工|文案|配音|主播|带教|培训师|讲师|教师|助教|兼职|非全日制|实习|客服|销售|电销|商务拓展|渠道|客户代表|招商|合伙人|招聘|人事|财务|翻译|猎头|人力资源/;
const DIRECTION_TERMS = (PROFILE.directions || []).map((item) => String(item).trim()).filter(Boolean);
const DIRECTION_RE = DIRECTION_TERMS.length
  ? new RegExp(DIRECTION_TERMS.map(esc).join("|"), "i")
  : null;
const ROLE_FALLBACK =
  /产品经理|实施|交付|部署|FDE|Forward Deployed|前线|前沿|顾问|解决方案|落地|客户成功|项目经理|应用工程师/i;
const AI_FALLBACK = /AI|人工智能|大模型|智能体|Agent|AIGC|LLM|FDE|数字化|智能化|MES|知识库|RAG|机器人/i;
export const ROLE_OK = DIRECTION_RE || ROLE_FALLBACK;
export const AIISH = DIRECTION_RE || AI_FALLBACK;

// 公司名归一（查重用）
export const coKey = (s) =>
  (s || "")
    .replace(/[\s\-—_（）()·、，,。.|:：;；]/g, "")
    .replace(/有限公司|股份|集团|科技|技术|网络|信息|智能|数字/g, "")
    .slice(0, 8);

// 单条卡片初筛：返回 {pass, reason}
export function screenCard(r, { source, library }) {
  const title = r.title || "";
  const comp = r.company || "";
  const t = `${title} ${(r.tags || []).join(" ")} ${comp} ${r.exp || ""} ${r.edu || ""}`;
  if (PARTTIME.test(r.salaryRaw || r.salary || "")) return { pass: false, reason: "日薪/兼职" };
  if (OUTSOURCE.test(title)) return { pass: false, reason: "外包（劳务派遣/人事/岗位）" };
  if (JUNK_TITLE.test(title + " " + comp)) return { pass: false, reason: "非目标岗（标题/公司名）" };
  if (!ROLE_OK.test(title)) return { pass: false, reason: "非目标岗（角色不符）" };
  if (!AIISH.test(t)) return { pass: false, reason: "非 AI/数字化" };
  if (/^某/.test(comp) || /某[^，。\s]{0,20}(公司|集团|企业)/.test(comp)) return { pass: false, reason: "匿名公司" };
  if (DENY.test(`${r.city || ""} ${r.area || ""}`)) return { pass: false, reason: "地域黑名单" };
  if (!ALLOW.test(`${r.city || ""} ${r.area || ""}`)) return { pass: false, reason: "地域白名单外" };
  if (EXP_BAD.test(t)) return { pass: false, reason: `年限>${MAXY}` };
  if (EDU_BAD.test(t)) return { pass: false, reason: "学历要求硕士+" };
  if (GRAD_BAD.test(t) && !GRAD_GOOD.test(t)) return { pass: false, reason: "届别不符" };
  const sok = salaryOk(r.salary);
  if (sok === false) return { pass: false, reason: "薪资不在配置区间" };
  if (library) {
    if (r.href && library.links.has(r.href.replace(/-/g, ""))) return { pass: false, reason: "重复（链接已投）" };
    const hits = library.byCo[coKey(comp)] || [];
    if (hits.some((h) => (h.role || "").includes(title.slice(0, 6)) || title.includes((h.role || "").slice(0, 6))))
      return { pass: false, reason: "重复（公司+岗位）" };
  }
  return { pass: true, reason: "" };
}

// 从台账行构建查重索引
export function buildLibrary(rows) {
  const links = new Set(rows.map((r) => r.link).filter(Boolean).map((x) => x.replace(/-/g, "")));
  const byCo = {};
  for (const r of rows) {
    const k = coKey(r.co);
    if (k) (byCo[k] = byCo[k] || []).push(r);
  }
  return { links, byCo };
}
