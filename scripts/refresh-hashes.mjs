/* 计算 uiAssets 每个文件的 SHA-256，回填 manifest.json（LF 换行）。
 * 用法：node scripts/refresh-hashes.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const assets = manifest.contributes.uiAssets;
for (const file of Object.keys(assets)) {
  const abs = path.join(root, file);
  const buf = fs.readFileSync(abs);
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  assets[file] = `sha256:${hash}`;
}

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log("uiAssets 哈希已回填：");
for (const [file, digest] of Object.entries(assets)) console.log(`  ${file}  ${digest}`);
