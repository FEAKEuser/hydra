#!/usr/bin/env node
/**
 * check-i18n-zh-sync.mjs — 可执行版 i18n 规则（替代 .cursorrules 的 i18n 散文）
 *
 * 它替代的散文（.cursorrules ## Internationalization (i18n) 一节，现行原文）：
 *   "Add new translation keys to `src/locales/en/translation.json`"
 * 该句只提 en、从不提 zh，正是 issue #15 的成因（fork 新增 39 个 key 时 zh 漏译，
 * 后续 PR #26 又漏 2 个）。散文管不住的事，改成这条 CI 检查：
 *
 *   规则：凡 fork 自有 key（= 当前 en 相对上游基线的新增 key），zh 必须同步存在
 *        且值非空。上游自带 key 的 zh 缺口是社区翻译的整体状态（zh 覆盖率约
 *        35%，与 ja/ko/de 同档），不在本检查的失败条件内，只作信息输出。
 *
 * 基线：upstream-v4.4.2-en-keys.json（上游 v4.4.2 的 en 全部扁平 key 清单，
 *       与本脚本同目录）。fork 基线升级时重新生成：
 *         node check-i18n-zh-sync.mjs --regen-baseline <上游 en/translation.json 路径>
 *
 * 用法：
 *   node check-i18n-zh-sync.mjs [--root <仓库根>] [--en <en.json>] [--zh <zh.json>]
 *                               [--upstream-keys <基线 json>]
 *   退出码：0 = fork 自有 key 的 zh 全部同步；1 = 有缺失（清单打印在 stdout）。
 *
 * 接入建议（落地时）：放 scripts/check-i18n-zh-sync.mjs，在 lint.yml 的 PR
 * 流程里加一步 `node scripts/check-i18n-zh-sync.mjs`；基线文件一并入仓。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] =
        argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    }
  }
  return args;
}

function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v))
      flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const root = args.root ?? process.cwd();
const enPath = args.en ?? path.join(root, "src/locales/en/translation.json");
const zhPath = args.zh ?? path.join(root, "src/locales/zh/translation.json");
const baselinePath =
  args["upstream-keys"] ?? path.join(scriptDir, "upstream-v4.4.2-en-keys.json");

if (args["regen-baseline"]) {
  const upstreamEn = flatten(
    JSON.parse(readFileSync(args["regen-baseline"], "utf8"))
  );
  const keys = Object.keys(upstreamEn).sort();
  writeFileSync(baselinePath, JSON.stringify(keys, null, 2) + "\n");
  console.log(`baseline regenerated: ${keys.length} keys -> ${baselinePath}`);
  process.exit(0);
}

const en = flatten(JSON.parse(readFileSync(enPath, "utf8")));
const zh = flatten(JSON.parse(readFileSync(zhPath, "utf8")));
const upstreamKeys = new Set(JSON.parse(readFileSync(baselinePath, "utf8")));

const forkOwned = Object.keys(en)
  .filter((k) => !upstreamKeys.has(k))
  .sort();
const missing = forkOwned.filter(
  (k) =>
    !Object.hasOwn(zh, k) || typeof zh[k] !== "string" || zh[k].trim() === ""
);
const zhCoverage = (
  (Object.keys(zh).length / Object.keys(en).length) *
  100
).toFixed(1);

console.log(
  `en keys: ${Object.keys(en).length} | upstream baseline: ${upstreamKeys.size} | fork-owned: ${forkOwned.length}`
);
console.log(
  `zh keys: ${Object.keys(zh).length} (overall coverage ${zhCoverage}%, info only)`
);
console.log(`fork-owned keys missing in zh: ${missing.length}`);
for (const k of missing)
  console.log(`  MISSING ${k} = ${JSON.stringify(en[k])}`);

if (missing.length > 0) {
  console.log(
    "FAIL: fork-owned keys must be added to src/locales/zh/translation.json in the same change."
  );
  process.exit(1);
}
console.log("OK: all fork-owned keys are present in zh.");
