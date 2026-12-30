import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("app");
const sourceExtensions = new Set([".js", ".jsx", ".ts", ".tsx"]);
const files = [];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath);
    } else if (sourceExtensions.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
}

const issues = [];
await walk(root);

for (const file of files) {
  const source = await readFile(file, "utf8");
  const relative = path.relative(process.cwd(), file);

  if (/<img\b/i.test(source)) {
    issues.push(`${relative}: gunakan next/image alih-alih elemen <img> mentah.`);
  }
  if (/<script\b/i.test(source)) {
    issues.push(`${relative}: jangan menulis tag <script> mentah; gunakan next/script jika diperlukan.`);
  }

  // Internal application-page navigation should use next/link. API links are
  // allowed intentionally because this prototype exposes JSON verification.
  const anchorPattern = /<a\b[^>]*\bhref\s*=\s*["'](\/[A-Za-z0-9_\-/?.=&%#]*)["']/gi;
  for (const match of source.matchAll(anchorPattern)) {
    const href = match[1];
    if (!href.startsWith("/api/") && href !== "/") {
      issues.push(`${relative}: gunakan next/link untuk navigasi halaman internal (${href}).`);
    }
  }
}

const layoutPath = path.join(root, "layout.tsx");
try {
  const layout = await readFile(layoutPath, "utf8");
  if (!/<html\b[^>]*\blang\s*=\s*["'][^"']+["']/i.test(layout)) {
    issues.push("app/layout.tsx: elemen <html> harus mendefinisikan atribut lang.");
  }
} catch {
  issues.push("app/layout.tsx: root layout tidak ditemukan.");
}

if (issues.length) {
  console.error("Pemeriksaan konvensi Next.js gagal:");
  for (const issue of issues) console.error(`- ${issue}`);
  process.exitCode = 1;
} else {
  console.log(`Pemeriksaan konvensi Next.js lulus (${files.length} file sumber diperiksa).`);
}
