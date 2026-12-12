// Notion 台账读写（浏览器通道，需在 Notion 页上下文发起）
import { NOTION } from "./config.mjs";
import { wait } from "./util.mjs";

function requireNotion() {
  const required = ["space", "uid", "collection", "view", "ledgerPage"];
  const missing = required.filter((key) => !NOTION[key]);
  const fieldKeys = ["st", "prog", "r1", "r2", "next", "note", "co", "role", "link", "applied", "price", "dir", "way"];
  missing.push(...fieldKeys.filter((key) => !NOTION.K[key]).map((key) => `K.${key}`));
  const headerKeys = ["notion-client-version", "x-notion-cell-hint"];
  const placeholders = [
    ...required.filter((key) => String(NOTION[key]).includes("YOUR_")).map((key) => key),
    ...headerKeys
      .filter((key) => String(NOTION.headers[key] || "").includes("YOUR_"))
      .map((key) => `headers.${key}`),
    ...fieldKeys.filter((key) => String(NOTION.K[key]).includes("YOUR_")).map((key) => `K.${key}`),
  ];
  if (missing.length || placeholders.length) {
    const problems = [
      missing.length ? `缺少 ${missing.join(", ")}` : "",
      placeholders.length ? `仍是占位值 ${placeholders.join(", ")}` : "",
    ].filter(Boolean);
    throw new Error(`Notion 配置不可用：${problems.join("；")}`);
  }
}

// 拉全库（limit 2000 取全集；仍做 recordMap 补齐兜底）
export async function pullAll(page) {
  requireNotion();
  await page.goto(NOTION.ledgerPage, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await wait(5000);
  // 异步查询 + 轮询（evaluate 内 await fetch 可能超时）
  await page.evaluate(
    ({ collection, view, space }) => {
      window.__q = { done: false, err: null, ids: [], rm: {} };
      fetch("https://app.notion.com/api/v3/queryCollection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: { type: "collection", id: collection, spaceId: space },
          collectionView: { id: view, spaceId: space },
          loader: {
            type: "reducer",
            reducers: { collection_group_results: { type: "results", limit: 2000, loadContentCover: false } },
            searchQuery: "",
            userTimeZone: "Asia/Shanghai",
          },
        }),
      })
        .then((r) => r.json())
        .then((j) => {
          window.__q.ids = j.result?.reducerResults?.collection_group_results?.blockIds || [];
          window.__q.rm = j.recordMap?.block || {};
          window.__q.done = true;
        })
        .catch((e) => {
          window.__q.err = String(e);
          window.__q.done = true;
        });
    },
    { collection: NOTION.collection, view: NOTION.view, space: NOTION.space }
  );
  let base = { ids: [], rm: {} };
  for (let i = 0; i < 40; i++) {
    await wait(1500);
    const s = await page.evaluate(() => ({ done: window.__q.done, err: window.__q.err, ids: window.__q.ids, rm: window.__q.rm }));
    if (s.done) {
      if (s.err) throw new Error("queryCollection 失败: " + s.err);
      base = { ids: s.ids, rm: s.rm };
      break;
    }
  }
  const blockIds = base.ids;
  const recordMap = base.rm;
  // 补齐缺失（queryCollection 只返 1000 条 recordMap）
  const rm = { ...recordMap };
  const miss = blockIds.filter((id) => !rm[id] && !rm[id.replace(/-/g, "")]);
  for (let i = 0; i < miss.length; i += 10) {
    const batch = miss.slice(i, i + 10);
    const r = await page.evaluate(
      async ({ ids, space, headers }) => {
        // 扁平 body（{id,table,spaceId}）；pointer 形式会 400
        const resp = await fetch("https://app.notion.com/api/v3/getRecordValues", {
          method: "POST",
          headers,
          body: JSON.stringify({
            requests: ids.map((id) => ({
              id: id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"),
              table: "block",
              spaceId: space,
            })),
          }),
        });
        return resp.json();
      },
      { ids: batch, space: NOTION.space, headers: NOTION.headers }
    );
    for (const it of r.results || []) {
      let v = it.value || it;
      for (let d = 0; d < 6 && v && v.value && !v.properties; d++) v = v.value;
      const b = (v.id || "").replace(/-/g, "");
      if (b) rm[b] = v;
    }
    await wait(180);
  }
  // 建去横杠索引（recordMap 的 key 带横杠，blockIds 也带，但两种都兜）
  const all = {};
  for (const [k, v] of Object.entries(rm)) {
    all[k] = v;
    all[k.replace(/-/g, "")] = v;
  }
  // properties 在嵌套 value 里，逐层解包
  const unwrap = (r) => {
    let v = r;
    for (let i = 0; i < 6 && v; i++) {
      if (v.properties) return v;
      if (v.value) v = v.value;
      else break;
    }
    return v || {};
  };
  // 富文本/标题/select：逐段累加
  const txt = (p) => {
    if (!p) return "";
    let s = "";
    for (const seg of p) {
      if (!Array.isArray(seg)) continue;
      for (const t of seg) {
        if (typeof t === "string") s += t;
        else if (Array.isArray(t) && typeof t[0] === "string") s += t[0];
      }
    }
    return s.trim();
  };
  const date = (p) => {
    if (!p) return "";
    for (const seg of p) {
      if (!Array.isArray(seg) || seg[0] !== "\u2023" || !Array.isArray(seg[1])) continue;
      for (const t of seg[1]) if (Array.isArray(t) && t[0] === "d" && t[1] && t[1].start_date) return t[1].start_date;
    }
    return "";
  };
  const K = NOTION.K;
  const rows = [];
  for (const id of blockIds) {
    const pr = (unwrap(all[id.replace(/-/g, "")] || all[id]) || {}).properties || {};
    rows.push({
      id: id.replace(/-/g, ""),
      co: txt(pr[K.co]),
      role: txt(pr[K.role]),
      st: txt(pr[K.st]),
      prog: txt(pr[K.prog]),
      link: txt(pr[K.link]),
      applied: date(pr[K.applied]),
      r1: date(pr[K.r1]),
      r2: date(pr[K.r2]),
      next: date(pr[K.next]),
      note: txt(pr[K.note]),
      price: txt(pr[K.price]),
      dir: txt(pr[K.dir]),
      way: txt(pr[K.way]),
      pri: txt(pr["{`ij"]), // 优先级（K 表未含，12-03 增）
    });
  }
  return { rows, total: blockIds.length, recordMapCount: Object.keys(recordMap).length, missing: miss.length };
}

// 定向回读：按行 id 取指定字段（12-09 提速改造）
// 「200 ≠ 落库」必须回读，但不必拉全库：目标行 7 条时 pullAll 要 60s+，
// 还可能间歇返回 0 条把校验拖成 5 分钟空转。这里直接 getRecordValues（26s 内）。
export async function readRows(page, ids) {
  requireNotion();
  const want = [...new Set((ids || []).filter(isRowId))];
  if (!want.length) return [];
  const raw = await page.evaluate(
    async ({ bids, space, headers }) => {
      const fmt = (id) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
      const resp = await fetch("https://app.notion.com/api/v3/getRecordValues", {
        method: "POST",
        headers,
        body: JSON.stringify({ requests: bids.map((id) => ({ id: fmt(id), table: "block", spaceId: space })) }),
      });
      return await resp.json();
    },
    { bids: want, space: NOTION.space, headers: NOTION.headers }
  );
  const txt = (p) => {
    if (!p) return "";
    let s = "";
    for (const seg of p) {
      if (!Array.isArray(seg)) continue;
      for (const t of seg) {
        if (typeof t === "string") s += t;
        else if (Array.isArray(t) && typeof t[0] === "string") s += t[0];
      }
    }
    return s.trim();
  };
  const date = (p) => {
    if (!p) return "";
    for (const seg of p) {
      if (!Array.isArray(seg) || seg[0] !== "\u2023" || !Array.isArray(seg[1])) continue;
      for (const t of seg[1]) if (Array.isArray(t) && t[0] === "d" && t[1] && t[1].start_date) return t[1].start_date;
    }
    return "";
  };
  const K = NOTION.K;
  const out = [];
  for (const it of raw.results || []) {
    let v = it.value || it;
    for (let d = 0; d < 6 && v && v.value && !v.properties; d++) v = v.value;
    const pr = (v && v.properties) || {};
    out.push({
      id: (v.id || "").replace(/-/g, ""),
      co: txt(pr[K.co]),
      role: txt(pr[K.role]),
      st: txt(pr[K.st]),
      prog: txt(pr[K.prog]),
      link: txt(pr[K.link]),
      applied: date(pr[K.applied]),
      r1: date(pr[K.r1]),
      r2: date(pr[K.r2]),
      next: date(pr[K.next]),
      note: txt(pr[K.note]),
      price: txt(pr[K.price]),
      dir: txt(pr[K.dir]),
      way: txt(pr[K.way]),
      pri: txt(pr["{`ij"]),
    });
  }
  return out;
}

// 全库拉取（带稳定性保护）：0 条视为故障，最多试 tries 次，避免把 5 分钟耗在空转上
export async function pullAllStable(page, { tries = 2, min = 1000, reload = true } = {}) {
  let last = { rows: [], total: 0 };
  for (let a = 0; a < tries; a++) {
    last = await pullAll(page).catch(() => ({ rows: [], total: 0 }));
    if (last.rows.length >= min) return last;
    if (a < tries - 1) {
      if (reload) await page.reload({ timeout: 60000 }).catch(() => {});
      await wait(5000);
    }
  }
  return last;
}


// 12-09 硬防护：只接受真实 Notion block id（32 位 hex 或带横杠 UUID）。
// 事故：followup send 用占位 id「NEW-FEIZHI-BOSS」对不存在的行 update，
// Notion 返回 200 但根本没落库（假成功）。台账里没有的行必须先 createRow 拿真实 id。
const ROW_ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function isRowId(blockId) {
  return ROW_ID.test(String(blockId ?? "").trim());
}
export function assertRowId(blockId) {
  if (!isRowId(blockId)) {
    throw new Error(`非法行 id「${blockId}」：台账无此行或为占位 id，禁止 setProps 回写；先 createRow 建行再用真实 id`);
  }
}

// 写单个属性（saveTransactions，必须从 Notion 页面上下文发起）
export async function setProps(page, blockId, ops) {
  requireNotion();
  assertRowId(blockId);
  return page.evaluate(
    async ({ bidRaw, ops, space, uid, headers }) => {
      const bid = bidRaw.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
      const body = {
        requestId: crypto.randomUUID(),
        transactions: [
          {
            id: crypto.randomUUID(),
            spaceId: space,
            debug: { userAction: "updateProperty", clientCommitTimeMs: Date.now() },
            operations: [
              ...ops.map((op) => ({
                command: "updateBlockPropertyValue",
                pointer: { id: bid, table: "block", spaceId: space },
                path: ["properties", op.key],
                args: { primitiveOp: { command: "set", args: op.args } },
                blockPropertyValueExpectedVersions: {},
                additionalUpdatedPointers: [{ id: bid, table: "block", spaceId: space }],
              })),
              {
                pointer: { id: bid, table: "block", spaceId: space },
                path: [],
                args: { last_edited_time: Date.now(), last_edited_by_id: uid, last_edited_by_table: "notion_user" },
                command: "update",
              },
            ],
          },
        ],
      };
      const resp = await fetch("https://app.notion.com/api/v3/saveTransactions", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      return resp.status;
    },
    { bidRaw: blockId, ops, space: NOTION.space, uid: NOTION.uid, headers: NOTION.headers }
  );
}

// 更新跟进状态（第一轮/第二轮）+ 同步真实进展 + 日期 + 备注
export function followupOps(round, today, next7) {
  requireNotion();
  const K = NOTION.K;
  const D = [["‣", [["d", { type: "date", start_date: today }]]]];
  const N = [["‣", [["d", { type: "date", start_date: next7 }]]]];
  if (round === 1) {
    return [
      { key: K.st, args: [["跟进第一轮"]] },
      { key: K.prog, args: [["跟进中"]] },
      { key: K.r1, args: D },
      { key: K.note, args: [[`${today} 第一轮跟进已发送（career.mjs，三重校验通过）。`]] },
      { key: K.next, args: N },
    ];
  }
  return [
    { key: K.st, args: [["跟进第二轮"]] },
    { key: K.prog, args: [["跟进中"]] },
    { key: K.r2, args: D },
    { key: K.note, args: [[`${today} 第二轮跟进已发送（career.mjs，三重校验通过）。`]] },
    { key: K.next, args: [[]] },
  ];
}

// 创建台账行（走公开 API 更稳，用页面 fetch 的 /api/v3/pages）
export async function createRow(page, props) {
  requireNotion();
  // props: { 岗位, 公司, 报价, 投递途径, 状态, 真实进展, 链接, 备注, 投递日期, 下次跟进, 具体方向 }
  return page.evaluate(
    async ({ collection, space, headers, p, K }) => {
      const fmt = (v) => {
        // 防坑(12-11)：调用方可能传 {type:/date/,start:/.../} 甚至嵌套，必须取出字符串再用，否则 start_date 会写入对象 → Notion 前端显示空白
        if (v && typeof v === "object" && !Array.isArray(v)) {
          const sd = typeof v.start_date === "string" ? v.start_date : typeof v.start === "string" ? v.start : "";
          if (sd) return [["‣", [["d", { type: "date", start_date: sd }]]]];
        }
        if (Array.isArray(v)) return [v.map((x) => [x])];
        return [[v]];
      };
      const properties = {};
      const map = {
        岗位: "title",
        公司: K.co,
        报价: K.price,
        投递途径: K.way,
        状态: K.st,
        真实进展: K.prog,
        链接: K.link,
        备注: K.note,
        具体方向: K.dir,
      };
      for (const [k, v] of Object.entries(p)) {
        if (k === "投递日期") properties[K.applied] = fmt({ type: "date", start: v });
        else if (k === "下次跟进") properties[K.next] = fmt({ type: "date", start: v });
        else if (map[k]) properties[map[k]] = fmt(v);
      }
      const body = {
        requestId: crypto.randomUUID(),
        transactions: [
          {
            id: crypto.randomUUID(),
            spaceId: space,
            debug: { userAction: "createRow" },
            operations: [
              {
                command: "set",
                pointer: { table: "block", id: crypto.randomUUID(), spaceId: space },
                path: [],
                args: {
                  type: "page",
                  id: crypto.randomUUID(),
                  version: 1,
                  parent_id: collection.replace("collection://", ""),
                  parent_table: "collection",
                  alive: true,
                  properties,
                },
              },
            ],
          },
        ],
      };
      const resp = await fetch("https://app.notion.com/api/v3/saveTransactions", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      return resp.status;
    },
    { collection: NOTION.sourceUrl, space: NOTION.space, headers: NOTION.headers, p: props, K: NOTION.K }
  );
}
