import fs from "node:fs/promises";
import path from "node:path";

export function cleanResumeText(value) {
  return String(value || "")
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractResumeText(sourcePath) {
  const ext = path.extname(sourcePath).toLowerCase();
  let text = "";
  if (ext === ".txt" || ext === ".md") {
    text = await fs.readFile(sourcePath, "utf8");
  } else if (ext === ".pdf") {
    const { PDFParse } = await import("pdf-parse");
    const data = await fs.readFile(sourcePath);
    const parser = new PDFParse({ data });
    try {
      text = (await parser.getText()).text;
    } finally {
      await parser.destroy();
    }
  } else if (ext === ".docx") {
    const mammoth = await import("mammoth");
    text = (await mammoth.extractRawText({ path: sourcePath })).value;
  } else {
    throw new Error(`不支持的简历格式：${ext || "(无扩展名)"}；支持 .txt、.md、.pdf、.docx`);
  }
  const cleaned = cleanResumeText(text);
  if (cleaned.length < 40) {
    throw new Error("简历文本过短，可能扫描版或解析失败；请提供可提取文字的 PDF/DOCX 或文本文件");
  }
  return cleaned;
}

export async function importResume(sourcePath, privateDir) {
  const resumeDir = path.join(privateDir, "resume");
  await fs.mkdir(resumeDir, { recursive: true });
  const filename = path.basename(sourcePath);
  const archivedPath = path.join(resumeDir, filename);
  await fs.copyFile(sourcePath, archivedPath);
  const text = await extractResumeText(sourcePath);
  const textPath = path.join(privateDir, "resume.txt");
  await fs.writeFile(textPath, text, "utf8");
  return {
    originalFilename: filename,
    archivedFile: path.relative(path.dirname(privateDir), archivedPath),
    textFile: path.relative(path.dirname(privateDir), textPath),
    characters: text.length,
  };
}
