// 猎聘详情页访问守卫：熔断 + 配额 + 访问间隔。
//
// 背景：猎聘 /job/xxx.shtml 在滚动窗口内访问超阈值后，会被 302 到 c.liepin.com（求职者中心），
// 此时详情页数据全部不可信；继续硬试只会把封禁期拉长。
//
// 本模块提供三件事：
//   1) 熔断：一旦命中封禁落地页，记录 blockedUntil = now + 3h，期间任何详情访问直接抛错，不触网
//   2) 配额：每小时 8 次、每天 25 次（比观测阈值 12/35 保守），超限不等待直接停
//   3) 间隔：两次详情访问至少间隔 60–90 秒（真人节奏），必要时原地等待
//
// 状态文件都放在当日 run 目录下：
//   lp-visits.json   访问时间戳数组
//   lp-blocked.json  { blockedUntil, at, reason, hits }
import fs from "node:fs";
import { wait, rnd } from "./util.mjs";

export const LP_LIMITS = {
  perHour: 8,
  perDay: 25,
  gapMs: [60000, 90000],
  blockMs: 3 * 3600 * 1000,
};

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const readJsonSafe = (p, dflt) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return dflt;
  }
};

// 落地页判定：host 变成 c.liepin.com（含 m.liepin.com 被重定向的情形）即视为被封
export const isBlockLanding = (url) => {
  try {
    const h = new URL(String(url)).hostname;
    return h === "c.liepin.com" || h.endsWith(".c.liepin.com");
  } catch {
    return false;
  }
};

// opts.soft = true：配额只警告不拦截、间隔缩短到真人下限；
// 熔断（命中 c.liepin.com）始终是硬停——被封后硬试只会把封禁期拉长，这条不能软。
// soft 模式用于逐条查报价等需要连续访问但仍受熔断保护的任务。
export function createLpGuard(dir, opts = {}) {
  const soft = !!opts.soft;
  const limits = soft
    ? { ...LP_LIMITS, perHour: Infinity, perDay: Infinity, gapMs: [2500, 4500] }
    : LP_LIMITS;
  const visitsPath = dir + "lp-visits.json";
  const blockedPath = dir + "lp-blocked.json";

  const loadBlock = () => readJsonSafe(blockedPath, null);
  const saveBlock = (o) => fs.writeFileSync(blockedPath, JSON.stringify(o, null, 1));
  const loadVisits = () => readJsonSafe(visitsPath, []);

  return {
    // 当前是否处于熔断期（不触网可查）
    blocked() {
      const b = loadBlock();
      if (!b || !b.blockedUntil) return null;
      const left = b.blockedUntil - Date.now();
      if (left <= 0) return null;
      return { leftMs: left, leftMin: Math.ceil(left / 60000), ...b };
    },

    // 访问前调用：检查熔断 → 配额 → 间隔。不合规直接抛错（不等待）
    async before(label = "") {
      const b = this.blocked();
      if (b) {
        const e = new Error(`猎聘熔断中（剩 ${b.leftMin} 分钟，触发于 ${b.reason || "详情页被封"}），本批停止，不重试`);
        e.code = "lp-blocked";
        throw e;
      }
      const arr = loadVisits();
      const now = Date.now();
      const hour = arr.filter((t) => now - t < HOUR);
      const day = arr.filter((t) => now - t < DAY);
      if (Number.isFinite(limits.perHour) && hour.length >= limits.perHour) {
        const e = new Error(`猎聘 1 小时详情访问已达 ${hour.length}/${limits.perHour}，约 ${Math.ceil((HOUR - (now - hour[0])) / 60000)} 分钟后恢复`);
        e.code = "lp-quota";
        throw e;
      }
      if (Number.isFinite(limits.perDay) && day.length >= limits.perDay) {
        const e = new Error(`猎聘今日详情访问已达 ${day.length}/${limits.perDay}，明天再试`);
        e.code = "lp-quota";
        throw e;
      }
      if (soft && (hour.length >= 8 || day.length >= 25)) {
        console.warn(`[lp soft] 配额已超参考值：${hour.length}/8 时 · ${day.length}/25 日（用户授权继续）`);
      }
      // 间隔：距上次访问不足则原地等（soft 模式 2.5–4.5 秒，严格模式 60–90 秒）
      const last = arr.length ? Math.max(...arr) : 0;
      const need = rnd(limits.gapMs[0], limits.gapMs[1]);
      const gapLeft = last ? need - (now - last) : 0;
      if (gapLeft > 0) {
        await wait(gapLeft);
      }
      return { hourUsed: hour.length + 1, dayUsed: day.length + 1 };
    },

    // 访问成功后记账
    record() {
      const arr = loadVisits();
      arr.push(Date.now());
      fs.writeFileSync(visitsPath, JSON.stringify(arr.slice(-200), null, 1));
    },

    // 命中封禁：置熔断
    markBlocked(reason = "落地页跳转 c.liepin.com") {
      const prev = loadBlock();
      const hits = (prev && prev.hits ? prev.hits : 0) + 1;
      const o = { blockedUntil: Date.now() + LP_LIMITS.blockMs, at: Date.now(), reason, hits };
      saveBlock(o);
      return o;
    },

    // 当日用量（写日志/回报用）
    usage() {
      const arr = loadVisits();
      const now = Date.now();
      return {
        hour: arr.filter((t) => now - t < HOUR).length,
        day: arr.filter((t) => now - t < DAY).length,
        limits,
        soft,
      };
    },
  };
}
