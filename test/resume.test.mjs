import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanResumeText, extractResumeText } from "../lib/resume.mjs";

function makeTextPdf(text) {
  const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let content = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(content));
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(content);
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index++) {
    content += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(content, "ascii");
}

test("resume text cleanup removes nulls and excessive blank lines", () => {
  assert.equal(cleanResumeText(" A \u0000\r\n\r\n\r\nB \n"), "A\n\nB");
});

test("PDF resumes are extracted with the current pdf-parse API", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-pdf-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "resume.pdf");
  await fs.writeFile(
    file,
    makeTextPdf("Manufacturing digitalization and AI delivery experience across production and operations."),
  );
  const text = await extractResumeText(file);
  assert.match(text, /Manufacturing digitalization/);
});

test("unsupported resume extensions fail clearly", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-resume-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "resume.rtf");
  await fs.writeFile(file, "example", "utf8");
  await assert.rejects(() => extractResumeText(file), /不支持的简历格式/);
});
