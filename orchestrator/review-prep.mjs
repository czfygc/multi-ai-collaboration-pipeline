#!/usr/bin/env node
// review-prep.mjs - 审查预扫 CLI（确定性两段式审查的第一步：选择/分组/规则匹配）
//
// 用法：
//   node orchestrator/review-prep.mjs --from <git-ref> [--to HEAD] [--rules orchestrator/review-rules.json]
//        [--out tmp/review-prep] [--config <json 文件>] [--json]
//
// 输出：<out>/manifest.json（机器可读清单）+ <out>/bundle-<n>-<label>.md（逐包审查 prompt）
// 机制吸收自 alibaba/open-code-review（Apache-2.0），实现为本仓原创；核心逻辑见 lib/review-prep.mjs。
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_PREP_CONFIG, parseNameStatus, parseNumstat, buildPrepManifest, renderBundleMarkdown,
} from './lib/review-prep.mjs';

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const i = argv.findIndex((a) => a === name || a.startsWith(name + '='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : argv[i + 1];
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log('用法: node orchestrator/review-prep.mjs --from <git-ref> [--to HEAD] [--rules <json>] [--out <dir>] [--config <json>] [--json]');
  process.exit(0);
}

const from = flagValue('--from');
const to = flagValue('--to') || 'HEAD';
const rulesPath = flagValue('--rules') || 'orchestrator/review-rules.json';
const outDir = flagValue('--out') || join('tmp', 'review-prep-' + Date.now());
const configPath = flagValue('--config');
const asJson = argv.includes('--json');

if (!from) {
  console.error('[review-prep] 缺少 --from <git-ref>（固定点：commit/分支/tag）');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

let nameStatus;
let numstat;
try {
  nameStatus = git(['diff', '--name-status', '-M', from + '...' + to]);
  numstat = git(['diff', '--numstat', '-M', from + '...' + to]);
} catch (e) {
  console.error('[review-prep] git diff 失败（坏 ref 或非 git 目录）: ' + (e.stderr || e.message));
  process.exit(1);
}

const entries = parseNameStatus(nameStatus);
if (entries.length === 0) {
  console.log('[review-prep] 空 diff：' + from + '...' + to + '（固定点解析成功但没有变更）');
  process.exit(0);
}

let config = DEFAULT_PREP_CONFIG;
if (configPath) {
  if (!existsSync(configPath)) {
    console.error('[review-prep] --config 文件不存在: ' + configPath);
    process.exit(2);
  }
  config = { ...DEFAULT_PREP_CONFIG, ...JSON.parse(readFileSync(configPath, 'utf8')) };
}
let rulesDoc = null;
if (rulesPath && existsSync(rulesPath)) {
  rulesDoc = JSON.parse(readFileSync(rulesPath, 'utf8'));
} else if (rulesPath) {
  console.error('[review-prep] 警告：规则文件不存在，跳过规则匹配: ' + rulesPath);
}

const manifest = buildPrepManifest({ from, to, entries, numstat: parseNumstat(numstat), config, rulesDoc, root: process.cwd() });

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
manifest.bundles.forEach((b, i) => {
  const safe = b.label.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40);
  writeFileSync(join(outDir, 'bundle-' + (i + 1) + '-' + safe + '.md'), renderBundleMarkdown(manifest, b), 'utf8');
});

if (asJson) {
  console.log(JSON.stringify(manifest, null, 2));
} else {
  const s = manifest.stats;
  console.log('[review-prep] 区间 ' + from + '...' + to + '：变更 ' + s.changed + ' → 选中 ' + s.selected +
    '（过滤 ' + s.filtered + '）→ ' + s.bundles + ' 包，共 ' + s.changedLines + ' 变更行');
  if (manifest.ruleConfigSha256) console.log('  规则配置 sha256=' + manifest.ruleConfigSha256.slice(0, 16) + '…');
  for (const b of manifest.bundles) {
    console.log('  包 ' + b.index + ': ' + b.label + ' [' + b.files.length + ' 文件, ' + b.changedLines + ' 行] ' +
      b.files.map((f) => f.path).slice(0, 4).join(', ') + (b.files.length > 4 ? ' …' : ''));
  }
  if (manifest.filtered.length) {
    console.log('  过滤示例: ' + manifest.filtered.slice(0, 5).map((f) => f.path + '(' + f.reason + ')').join(', '));
  }
  console.log('  已写入: ' + outDir + '（manifest.json + ' + manifest.bundles.length + ' 个 bundle）');
}
