// 通用工具：等待/点击/读写/续跑
const fs = await import("node:fs/promises");

export const wait = (ms) => new Promise((r) => setTimeout(r, Math.round(ms)));
export const rnd = (a, b) => a + Math.random() * (b - a);
export const waitR = (range) => wait(rnd(range[0], range[1]));

// 轮询等待条件成立：能等到就立刻返回，别用固定 sleep 硬等（12-09 提速改造）
// fn 可为 async；返回第一个 truthy 结果，超时返回 null
export async function waitUntil(fn, { timeout = 8000, interval = 300, label = "" } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await wait(interval);
  }
  if (label) console.warn(`[waitUntil] ${label} 超时 ${timeout}ms`);
  return null;
}

// 文本归一：去掉标点空白，用于文案命中判断
export const norm = (s) => (s || "").replace(/[\s，。、；：！？「」"'“”‘’·\-—_]/g, "");

// 招呼语开头只能是「姓+先生/女士」「姓+职务」或「您好」，绝对禁止直呼全名。
// 发送前强制过一遍：裸名开头一律改写成「您好」，不阻断流程但记 warn。
export function salutationSafe(msg) {
  const s = String(msg || "");
  const m = s.match(/^([\u4e00-\u9fa5]{2,4})(您好|你好)/);
  if (!m) return { msg: s, changed: false };
  const who = m[1];
  if (/(先生|女士|经理|总监|主任|主管|组长|老师|总)$/.test(who)) return { msg: s, changed: false };
  return { msg: "您好" + s.slice(m[0].length), changed: true, dropped: who };
}

// CDP 真实鼠标点击（比 element.click() 更贴近真人，能触发 SPA 事件）
export async function click(page, x, y) {
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
  await wait(rnd(80, 160));
  await page.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await wait(rnd(50, 110));
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

// 输入框清空 + 输入（兼容 textarea 与 contenteditable）
export async function typeInto(page, box, text) {
  await click(page, box.x, box.y);
  await wait(rnd(300, 600));
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(text);
  await wait(rnd(700, 1200));
}

export async function readJson(p, dflt = null) {
  try {
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch {
    return dflt;
  }
}
export async function writeJson(p, obj) {
  await fs.writeFile(p, JSON.stringify(obj, null, 1));
}

// 断点续跑：读已有结果，返回 done 判定函数
export async function resume(file, keyFn = (r) => r.id) {
  const out = (await readJson(file, [])) || [];
  const seen = new Set(
    out.filter((r) => ["sent", "sent-msg-pending-resume", "has-followup", "no-followup", "has-reply"].includes(r.status)).map(keyFn)
  );
  return {
    out,
    seen,
    has: (k) => seen.has(k),
    async add(rec) {
      out.push(rec);
      await writeJson(file, out);
    },
    async save() {
      await writeJson(file, out);
    },
  };
}

// 解析 "0-40" / "5" 这类区间
export function parseRange(s, total) {
  if (!s) return { start: 0, end: total };
  const m = String(s).match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) return { start: +m[1], end: Math.min(+m[2], total) };
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? { start: n, end: Math.min(n + 1, total) } : { start: 0, end: total };
}

// 极简参数解析：--key value / --flag
export function argv(list) {
  const a = { _: [] };
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t.startsWith("--")) {
      const k = t.slice(2);
      const next = list[i + 1];
      if (!next || next.startsWith("--")) a[k] = true;
      else {
        a[k] = next;
        i++;
      }
    } else a._.push(t);
  }
  return a;
}
