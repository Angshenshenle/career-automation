import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const writeJsonAtomic = async (filePath, value) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(value, null, 2), "utf8");
  await fs.rename(tempPath, filePath);
};

export const localRecordId = ({ href = "", co = "", role = "" }) =>
  crypto.createHash("sha256").update(`${href}|${co}|${role}`).digest("hex").slice(0, 32);

export async function readLocalLedger(filePath) {
  try {
    const value = JSON.parse(await fs.readFile(filePath, "utf8"));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export async function readLocalRows(filePath, ids) {
  const wanted = new Set((ids || []).map(String));
  const rows = await readLocalLedger(filePath);
  return rows.filter((row) => wanted.has(row.id));
}

export async function upsertApplication(filePath, record) {
  const rows = await readLocalLedger(filePath);
  const id = record.id || localRecordId(record);
  const next = {
    id,
    co: record.co || "",
    role: record.role || "",
    st: record.st || "已投递",
    prog: record.prog || "已投递",
    link: record.link || "",
    applied: record.applied || "",
    r1: record.r1 || "",
    r2: record.r2 || "",
    next: record.next || "",
    note: record.note || "",
    price: record.price || "",
    dir: record.dir || "",
    way: record.way || "",
    pri: record.pri || "",
  };
  const index = rows.findIndex((row) => row.id === id || (next.link && row.link === next.link));
  if (index >= 0) rows[index] = { ...rows[index], ...next };
  else rows.push(next);
  await writeJsonAtomic(filePath, rows);
  return next;
}

export async function markLocalFollowup(filePath, id, { round, date, next }) {
  const rows = await readLocalLedger(filePath);
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) throw new Error(`本地台账找不到记录：${id}`);
  const row = rows[index];
  row.st = round === 1 ? "跟进第一轮" : "跟进第二轮";
  row.prog = "跟进中";
  if (round === 1) row.r1 = date;
  else row.r2 = date;
  row.next = next || "";
  rows[index] = row;
  await writeJsonAtomic(filePath, rows);
  return row;
}
