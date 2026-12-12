/* 用与后端 appDocumentV3.ts 完全相同的清洗配置模拟宿主处理，
 * 校验：被禁标签被剥离、关键 id / 按钮 / 输入框保留。
 * 用法：node scripts/check-sanitize.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sanitizeHtml from "sanitize-html";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "ui/index.html"), "utf8");

const markup = sanitizeHtml(html, {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, "html", "head", "body", "title", "script", "style", "link", "img", "button", "input", "textarea", "select", "option", "label"],
  allowVulnerableTags: true,
  allowedAttributes: {
    "*": ["id", "class", "style", "title", "role", "data-*", "aria-*"],
    script: ["src", "type", "defer"], link: ["href", "rel"], img: ["src", "alt", "width", "height"],
    input: ["type", "value", "placeholder", "checked", "disabled", "min", "max"],
    button: ["type", "disabled"], textarea: ["rows", "placeholder"], option: ["value", "selected"], label: ["for"],
  },
  allowedSchemes: ["data"],
});

const forbidden = ["dialog", "form", "section", "header", "main", "nav", "article"];
const requiredIds = [
  "goal-meta", "status", "elapsed", "elapsed-sub", "remain", "remain-sub", "today-remain",
  "streak", "streak-sub", "longest", "rate", "month-count", "progress-fill", "progress-text",
  "btn-checkin", "checkin-status", "calendar", "history", "cal-grid", "cal-title", "cal-week",
  "goal-select", "btn-view", "overlay", "confirm-overlay", "confirm-title", "confirm-date",
  "f-name", "f-start", "f-days", "f-target", "f-duration", "f-note", "f-weekstart",
  "f-backfill", "f-confirm", "del-overlay", "del-text", "backup-overlay", "backup-title",
  "backup-text", "backup-status", "backup-copy", "backup-yes", "backup-close", "btn-new", "btn-edit",
  "btn-del", "btn-export", "btn-import", "cal-prev", "cal-next", "btn-cancel", "btn-save",
  "confirm-yes", "confirm-no", "del-no", "del-yes", "theme-colors", "presets",
];

let fail = 0;
for (const tag of forbidden) {
  if (markup.includes(`<${tag}`) || markup.includes(`<${tag} `)) {
    console.error(`✗ 禁用标签未剥离: <${tag}>`);
    fail++;
  }
}
for (const id of requiredIds) {
  if (!markup.includes(`id="${id}"`)) {
    console.error(`✗ 关键元素丢失: #${id}`);
    fail++;
  }
}
// 按钮：操作 13 + 翻页 2 + 主题色板 5 + 预设周期 5 + 备份 3 = 28
const buttonCount = (markup.match(/<button/g) || []).length;
console.log(`保留按钮数: ${buttonCount}`);
if (buttonCount !== 28) { console.error("✗ 按钮数量不符合预期"); fail++; }

if (fail === 0) {
  console.log("✓ 清洗校验通过：禁用标签已剥离，关键元素与按钮全部保留");
} else {
  console.error(`\n${fail} 项校验未通过`);
  process.exit(1);
}
