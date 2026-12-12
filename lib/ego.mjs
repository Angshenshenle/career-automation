// 浏览器封装：会话获取 + BOSS/猎聘 会话读取与身份校验
// ego-browser 注入的全局函数通过 globalThis 取，模块里不直接引用
import { wait, rnd, click, norm, waitUntil } from "./util.mjs";

// 单窗口原则：永远复用已有 task space，绝不为一次任务新开一个浏览器窗口
export async function openTask(name = "career") {
  const g = globalThis;
  const spaces = await g.listTaskSpaces().catch(() => []);
  // 选择顺序：id 0 → 用户自己开的窗口 → id 最小的旧空间 → 都没有才新建
  // 注意不能用 spaces[0]：数组顺序会变，曾是 agent 新建空间，导致每次又开一个新窗口
  const byId = [...spaces].sort((a, b) => a.id - b.id);
  const entry =
    spaces.find((s) => s.id === 0) ||
    byId.find((s) => s.createdBy === "user") ||
    byId.find((s) => s.ownership === "user") ||
    byId[0];
  if (entry) {
    return entry.ownership === "user" ? await g.claimTaskSpace(entry.id) : await g.taskSpace(entry.id);
  }
  return await g.taskSpace(name);
}

// 单标签原则：全程只用同一个标签页，串行操作。
// 发现多余标签先尝试关闭（API 缺失就只警告），再返回唯一工作页。
export async function singlePage(task, label = "p1") {
  let tabs = [];
  try {
    tabs = (await task.tabs?.()) || [];
  } catch {}
  if (tabs.length > 1) {
    for (const t of tabs) {
      const isKeep =
        (typeof t.label === "string" && t.label === label) || (t.id !== undefined && String(t.id) === label);
      if (isKeep) continue;
      try {
        if (typeof t.close === "function") await t.close();
        else if (typeof task.closeTab === "function") await task.closeTab(t.id);
      } catch {}
    }
    try {
      const left = (await task.tabs?.()) || [];
      if (left.length > 1) console.warn(`[warn] 仍有 ${left.length} 个标签，只操作 ${label}，请勿手动多开`);
    } catch {}
  }
  return (await ensurePage(task, label));
}

// 取托管页；空间里还没有（pages 为空）时建一个，label 自动为 p1
async function ensurePage(task, label) {
  let p = null;
  try {
    p = await task.page(label);
    // 存活探针：跨进程后 label 可能指向已死页（返回对象但底层已关，goto 才炸）
    await p.evaluate(() => 1);
    return p;
  } catch (e) {}
  // 死页兜底：label 注册表可能仍指向死页，直接持有 newPage() 返回的新句柄，
  // 不再按 label 找（今晨验证过的可靠模式）。
  try {
    p = await task.newPage();
    if (p && typeof p.evaluate === "function") {
      await p.evaluate(() => 1);
      return p;
    }
  } catch (e) {
    if (!/budget/i.test(String(e))) { /* 落到标签扫描兜底 */ }
  }
  // newPage 无返回值时的兜底：任取一个活标签句柄
  const tabs = (await task.tabs?.()) || [];
  for (const t of tabs) {
    try {
      const pg = await task.page(t.label);
      if (!pg) continue;
      await pg.evaluate(() => 1);
      return pg;
    } catch {}
  }
  throw new Error("no live page available");
}

// ---------- 会话身份键 ----------
const AREA =
  /^(上海|北京|深圳|广州|杭州|宁波|南京|苏州|无锡|常州|镇江|扬州|泰州|南通|徐州|连云港|淮安|宿迁|盐城|嘉兴|绍兴|台州|金华|温州|湖州|合肥|安庆|芜湖|长沙|株洲|湘潭|慈溪|余姚|温岭|瑞安|乐清|丹阳|宜兴|江阴|溧阳|海宁|桐乡|诸暨|上虞|嵊州|临海|高新区|经开区|经济技术开发区|高新)/;
const SUFFIX =
  /(有限公司|股份有限公司|集团|科技|技术|网络|信息|智能|数字|服务|发展|管理|咨询|文化|传播|电子|实业|控股|股份|人力资源)/g;
const clean = (s) =>
  (s || "").replace(/[…·]/g, "").replace(/\.{2,}/g, "").replace(/[\s（）()、，,。\-—_]/g, "");

// 纯城市/通用词不能当 key：否则「广州涛肯盖特」会生成「广州」，误匹配任何广州公司会话
const CITY_ONLY =
  /^(上海|北京|深圳|广州|杭州|宁波|南京|苏州|无锡|常州|镇江|扬州|泰州|南通|徐州|连云港|淮安|宿迁|盐城|嘉兴|绍兴|台州|金华|温州|湖州|合肥|安庆|芜湖|马鞍山|铜陵|滁州|长沙|株洲|湘潭|慈溪|余姚|温岭|瑞安|乐清|丹阳|宜兴|江阴|溧阳|海宁|桐乡|诸暨|上虞|嵊州|临海|中国|国际|华夏|东方|中兴|联合|环球|亚太|华南|华东|华北|西南|西北)$/;

// 从公司名生成 2-4 字核心键，用于匹配会话列表/选中项文本
export function coKeys(name) {
  const raw = clean(name);
  let s = raw;
  for (let i = 0; i < 3 && AREA.test(s); i++) s = s.replace(AREA, "");
  const keys = new Set();
  // 优先用去地区后的名字；只有它太短时才回退到原名
  const bases = s.length >= 2 ? [s] : [s, raw];
  for (const base of bases) {
    const b = base.replace(SUFFIX, "");
    if (b.length >= 2) keys.add(b.slice(0, 2));
    if (b.length >= 3) keys.add(b.slice(0, 3));
    if (b.length >= 4) keys.add(b.slice(0, 4));
  }
  // 过滤城市名/通用词 key
  return [...keys].filter((k) => k.length >= 2 && !CITY_ONLY.test(k));
}
export const hitKeys = (text, keys) => keys.length === 0 || keys.some((k) => (text || "").includes(k));

// ---------- BOSS ----------
const BOSS_CHAT = "https://www.zhipin.com/web/geek/chat";

// 从职位页点「继续沟通/立即沟通」
export async function bossEnterFromJob(page) {
  const btn = await page.evaluate(() => {
    let els = [...document.querySelectorAll("a,button")].filter(
      (e) => e.offsetParent && /^(继续沟通|立即沟通)$/.test((e.innerText || "").trim())
    );
    if (!els.length)
      els = [...document.querySelectorAll("div")].filter((e) => e.offsetParent && /^(继续沟通|立即沟通)$/.test((e.innerText || "").trim()));
    if (!els.length) return null;
    const el = els[0];
    // 去掉 target=_blank：点按钮后在本标签内跳转，避免再开一个窗口/标签
    try { el.removeAttribute("target"); } catch {}
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  });
  if (!btn) return false;
  await click(page, btn.x, btn.y);
  return true;
}

// 从 BOSS 职位页读公司元信息：简称 / 融资阶段 / 规模
// 简称用于会话定位（台账全名常与平台简称不一致，如「达博威科技」在 BOSS 显示「龙品」）
// 融资阶段 + 规模正好补 ④ 公司质地门禁
export async function readJobMeta(page) {
  return page.evaluate(() => {
    const body = (document.body.innerText || "").replace(/\s+/g, " ");
    const m = body.match(
      /公司基本信息\s*([^\s]{2,24})\s*(未融资|不需要融资|天使轮|种子轮|A轮|B轮|C轮|D轮|E轮|F轮|已上市|融资未公开|战略投资|已退市)/
    );
    const size = (body.match(/(0-20人|20-99人|100-499人|500-999人|1000-9999人|10000人以上)/) || [])[1] || "";
    return { shortName: m ? m[1] : "", stage: m ? m[2] : "", size };
  });
}

// 在 BOSS 聊天页按公司名进入目标会话（比「点继续沟通」可靠，不会串台）
// 三级兜底：当前选中 → 列表滚动 → 搜索框
export async function bossOpenByName(page, co, { tries = 5, aliases = [], curFirst = false } = {}) {
  const keys = [...new Set([...coKeys(co), ...aliases.flatMap((a) => coKeys(a)).filter((k) => k.length >= 2)])];
  const searchTerm = (aliases.find((a) => a && a.length >= 2) || co || "").slice(0, 12);

  // -1) curFirst：从职位页点「继续沟通」后已在目标会话，直接用当前页，绝不 goto 消息列表（老会话列表未必加载）
  if (curFirst) {
    const now = await readBoss(page);
    if (now.hasConv && now.selected && hitKeys(now.selected, keys)) return now;
  }

  await page.goto(BOSS_CHAT, { timeout: 60000 }).catch(() => {});
  await wait(rnd(3200, 4400));

  // 0) 当前已是目标会话
  let cur = await readBoss(page);
  if (cur.hasConv && cur.selected && hitKeys(cur.selected, keys)) return cur;

  const findRow = () =>
    page.evaluate((ks) => {
      const items = [...document.querySelectorAll(".friend-content")].filter((e) => e.offsetParent);
      const hit = items.find((e) => ks.some((k) => (e.innerText || "").includes(k)));
      if (!hit) return null;
      const b = hit.getBoundingClientRect();
      return { x: Math.round(b.x + 100), y: Math.round(b.y + b.height / 2) };
    }, keys);

  // 1) 首屏 + 滚动查找
  for (let t = 0; t < tries; t++) {
    const row = await findRow();
    if (row) {
      await click(page, row.x, row.y);
      await wait(rnd(2200, 3000));
      const got = await readBoss(page);
      if (got.hasConv && got.selected && hitKeys(got.selected, keys)) return got;
    }
    await page.evaluate(() => {
      const sc = document.querySelector(".user-list-content");
      if (sc) sc.scrollTop += 620;
    });
    await wait(rnd(500, 800));
  }

  // 2) 搜索框兜底
  const box = await page.evaluate(() => {
    const el =
      document.querySelector(".boss-search-input") ||
      [...document.querySelectorAll("input")].filter((i) => i.offsetParent).find((i) => /搜索/.test(i.placeholder || ""));
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  });
  if (box) {
    await click(page, box.x, box.y);
    await wait(rnd(300, 500));
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText(searchTerm);
    await wait(rnd(2000, 2800));
    const row = await findRow();
    if (row) {
      await click(page, row.x, row.y);
      await wait(rnd(2200, 3000));
      const got = await readBoss(page);
      if (got.hasConv && got.selected && hitKeys(got.selected, keys)) return got;
    }
  }
  return null;
}

// ---------- BOSS 会话索引（12-09 提速改造） ----------
// 背景：老会话在 .boss-search-input 里搜不到（输入不触发筛选），只能滚动列表逐屏找。
// 原做法每条都从顶部扫一遍，6 条要滚上百屏。改为「一次滚到底建索引 → 记 scrollTop 偏移 →
// 之后按偏移直接跳过去再校验文本」，定位成本从 ~10s/条降到 ~1s/条。
const BOSS_LIST_SEL = ".user-list-content";

export async function bossBuildChatIndex(page, { maxSteps = 45, jump = 1600 } = {}) {
  await page.goto(BOSS_CHAT, { timeout: 60000 }).catch(() => {});
  await waitUntil(() => page.evaluate(() => document.querySelectorAll(".friend-content").length > 0), {
    timeout: 15000,
    label: "BOSS 会话列表",
  });
  const box = await page.evaluate((sel) => {
    const sc = document.querySelector(sel);
    if (!sc) return null;
    const b = sc.getBoundingClientRect();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  }, BOSS_LIST_SEL);
  await page.evaluate((sel) => {
    const sc = document.querySelector(sel);
    if (sc) sc.scrollTop = 0;
  }, BOSS_LIST_SEL);
  await wait(500);
  if (box) await page.mouse.move(box.x, box.y);

  const all = new Map(); // key = 行文本前 40 字 → 首屏偏移
  for (let i = 0; i < maxSteps; i++) {
    const snap = await page.evaluate((sel) => {
      const sc = document.querySelector(sel);
      const rows = [...document.querySelectorAll(".friend-content")]
        .filter((e) => e.offsetParent)
        .map((e) => (e.innerText || "").replace(/\s+/g, " "));
      return { st: sc ? sc.scrollTop : 0, sh: sc ? sc.scrollHeight : 0, ch: sc ? sc.clientHeight : 0, rows };
    }, BOSS_LIST_SEL);
    for (const t of snap.rows) {
      const k = t.slice(0, 40);
      if (!all.has(k)) all.set(k, { text: t, offset: Math.max(0, snap.st) });
    }
    if (snap.st + snap.ch >= snap.sh - 6) break;
    await page.mouse.wheel(0, jump);
    await wait(620);
  }
  const list = [...all.values()];
  return { list, scanned: list.length, at: Date.now() };
}

// 按索引快速进入某个公司的会话；同一公司多个会话时取最新（偏移最大）
export async function bossOpenFast(page, co, index, { aliases = [] } = {}) {
  const keys = [...new Set([...coKeys(co), ...aliases.flatMap((a) => coKeys(a))])];
  if (!keys.length) return null;
  const cands = (index?.list || []).filter((it) => hitKeys(it.text, keys)).sort((a, b) => b.offset - a.offset);
  for (const it of cands) {
    await page.evaluate(
      ({ sel, off }) => {
        const sc = document.querySelector(sel);
        if (sc) sc.scrollTop = Math.max(0, off - 30);
      },
      { sel: BOSS_LIST_SEL, off: it.offset }
    );
    await wait(420);
    const clicked = await page.evaluate((ks) => {
      const el = [...document.querySelectorAll(".friend-content")].find((e) => e.offsetParent && ks.some((k) => (e.innerText || "").includes(k)));
      if (!el) return false;
      el.click();
      return true;
    }, keys);
    if (!clicked) continue;
    const got = await waitUntil(
      async () => {
        const c = await readBoss(page);
        return c.hasConv && c.selected && hitKeys(c.selected, keys) ? c : null;
      },
      { timeout: 6000, interval: 350 }
    );
    if (got) return got;
  }
  return null;
}

// 读 BOSS 当前会话
export async function readBoss(page) {
  return page.evaluate(() => {
    const t = (e) => ((e && e.innerText) || "").replace(/\s+/g, " ").trim();
    const sel = document.querySelector(".friend-content.selected");
    const inp = document.querySelector(".chat-input") || document.querySelector("[contenteditable='true']");
    const b = inp ? inp.getBoundingClientRect() : null;
    return {
      url: location.href,
      hasConv: !!document.querySelector(".chat-conversation"),
      selected: t(sel),
      mine: [...document.querySelectorAll(".message-item.item-myself, .chat-conversation .message-item.item-myself")].map(t).filter(Boolean),
      theirs: [...document.querySelectorAll(".message-item.item-friend, .chat-conversation .message-item.item-friend")].map(t).filter(Boolean),
      inp: b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null,
      title: t(document.querySelector(".chat-title, .chat-header")),
    };
  });
}

// BOSS 发送（输入 → Enter → 三重校验）
export async function bossSend(page, box, msg) {
  const before = await readBoss(page);
  await click(page, box.x, box.y);
  await wait(rnd(320, 600));
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(msg);
  await wait(rnd(700, 1100));
  await page.keyboard.press("Enter");
  await wait(rnd(2400, 3400));
  const after = await readBoss(page);
  const hit = after.mine.some((m) => norm(m).includes(norm(msg).slice(0, 18)));
  // 2026-12-10：BOSS 会话消息异步渲染，before 常读到 0（还没加载完），发送后 after=3~7。
  // 严格 +1 会把已发消息误标 unverified（当天 self 0->N|hit=true|val=0 全是这种）。
  // before=0 时改靠「文案命中 + 输入框已清空」判定。
  const grew = after.mine.length === before.mine.length + 1 || (before.mine.length === 0 && hit && after.mine.length > 0);
  const val = await page.evaluate(() => {
    const inp = document.querySelector(".chat-input") || document.querySelector("[contenteditable='true']");
    return inp ? (inp.value !== undefined ? inp.value.length : (inp.innerText || "").length) : -1;
  });
  return { ok: hit && grew && val === 0, before: before.mine.length, after: after.mine.length, hit, val, selected: after.selected };
}

// ---------- 猎聘 ----------
// 点「继续聊」（已投岗）/「聊一聊」（未投岗，取最后一个=详情区）
export async function lpEnterFromJob(page) {
  let btn = null;
  for (let a = 0; a < 3 && !btn; a++) {
    btn = await page.evaluate(() => {
      const norm = x => (x || "").trim();
      let els = [...document.querySelectorAll("a,button,div")].filter((e) => e.offsetParent && norm(e.innerText) === "继续聊");
      if (!els.length) els = [...document.querySelectorAll("a,button,div")].filter((e) => e.offsetParent && norm(e.innerText) === "聊一聊");
      if (!els.length) return null;
      const e = els[els.length - 1];
      // 去掉 target=_blank：会话在本标签内打开，不新开窗口
      try { e.removeAttribute("target"); } catch {}
      const b = e.getBoundingClientRect();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    });
    if (!btn) {
      await page.mouse.wheel(0, 260);
      await wait(700);
    }
  }
  if (!btn) return false;
  await click(page, btn.x, btn.y);
  return true;
}

// 读猎聘会话（2026-11 起「继续聊」直接进会话页，无弹层）
export async function readLp(page) {
  return page.evaluate(() => {
    const tas = [...document.querySelectorAll("textarea.im-ui-textarea, textarea")].filter(
      (t) => t.offsetParent && t.getBoundingClientRect().width > 100
    );
    const inp = tas.length ? tas[tas.length - 1] : null;
    const b = inp ? inp.getBoundingClientRect() : null;
    const act = document.querySelector(
      ".im-ui-contact-list-item.active, .im-ui-contact-list-item.im-ui-active, .im-ui-contact-list-item.selected"
    );
    const sbtns = [...document.querySelectorAll("button")].filter((x) => x.offsetParent && (x.innerText || "").trim() === "发送");
    const sb = sbtns.length ? sbtns[sbtns.length - 1].getBoundingClientRect() : null;
    return {
      conv: act ? (act.innerText || "").replace(/\s+/g, " ").trim() : "",
      bodyHead: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 700),
      mine: [...document.querySelectorAll(".im-ui-txt.send")]
        .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim())
        .filter((x) => x.length > 2),
      theirs: [...document.querySelectorAll(".im-ui-txt:not(.send)")]
        .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim())
        .filter((x) => x.length > 2),
      inp: b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null,
      send: sb ? { x: Math.round(sb.x + sb.width / 2), y: Math.round(sb.y + sb.height / 2) } : null,
    };
  });
}

// 猎聘发送（点按钮发，三重校验）
export async function lpSend(page, box, sendBtn, msg) {
  const before = await readLp(page);
  await click(page, box.x, box.y);
  await wait(rnd(320, 600));
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(msg);
  await wait(rnd(700, 1100));
  const typed = await page.evaluate(() => {
    const tas = [...document.querySelectorAll("textarea.im-ui-textarea, textarea")].filter((t) => t.offsetParent);
    return tas.length ? tas[tas.length - 1].value.length : 0;
  });
  if (sendBtn) await click(page, sendBtn.x, sendBtn.y);
  else await page.keyboard.press("Enter");
  await wait(rnd(2400, 3400));
  const after = await readLp(page);
  const hit = after.mine.some((m) => norm(m).includes(norm(msg).slice(0, 18)));
  const grew = after.mine.length === before.mine.length + 1;
  const val = await page.evaluate(() => {
    const tas = [...document.querySelectorAll("textarea.im-ui-textarea, textarea")].filter((t) => t.offsetParent);
    return tas.length ? tas[tas.length - 1].value.length : -1;
  });
  return { ok: typed > 40 && hit && grew && val === 0, typed, before: before.mine.length, after: after.mine.length, hit, val };
}

// 风控/登录检查
export async function riskOf(page) {
  return page.evaluate(() => {
    const t = (document.body.innerText || "").replace(/\s+/g, " ");
    return {
      ban: /safe\./.test(location.hostname) || /安全验证|账号行为异常|已暂时禁止访问|请完成验证|captcha/i.test(location.href + t.slice(0, 1500)),
      login: /短信验证码|登录\/注册|扫码登录/.test(t.slice(0, 600)),
    };
  });
}
