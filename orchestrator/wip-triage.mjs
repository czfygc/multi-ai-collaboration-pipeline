#!/usr/bin/env node
// orchestrator/wip-triage.mjs — 开工第一步：僵尸 WIP 巡检（T-273）
//
// 为什么要单独一个 CLI：
//   既有闸门全部挂在【提交边界】；「干一半、什么也不说、直接结束」不产生提交，
//   所以必须在【开工/巡检边界】才看得见。开工前先跑这一条，比读十页规范管用。
//
// 用法: node orchestrator/wip-triage.mjs [--json] [--strict] [--stale-days N] [--registry <path>]
// 退出码: 0=通过  1=拦截（有高置信悬空产物；--strict 下台账僵尸也拦）  2=参数/环境错误
import { readFileSync } from 'node:fs';
import { triage, collectWorktree, formatReport } from './lib/wip-triage.mjs';

const argv = process.argv.slice(2);
function flag(name) {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : null;
}
const USAGE = [
  '用法: node orchestrator/wip-triage.mjs [--json] [--strict] [--strict-hygiene] [--no-hygiene] [--stale-days N] [--registry <path>]',
  '  --json            机器可读输出（全量，不截断；含 hygiene 段）',
  '  --strict          台账僵尸（done 但 cv pending / in_progress 停滞）也判失败',
  '  --strict-hygiene  嵌套独立仓有未提交改动也判失败（默认只报）',
  '  --no-hygiene      跳过工作树卫生巡检（T-525）',
  '  --stale-days N    停滞阈值，默认 7 天',
].join('\n');
if (argv.includes('--help')) { console.log(USAGE); process.exit(0); }

const asJson = argv.includes('--json');
const strict = argv.includes('--strict');
const registryPath = flag('--registry') ?? 'ISSUE_REGISTRY.json';
const staleRaw = flag('--stale-days');
const staleDays = staleRaw == null ? 7 : Number(staleRaw);
if (!Number.isFinite(staleDays) || staleDays < 0) {
  console.error('[WIP-TRIAGE] --stale-days 非法: ' + String(staleRaw));
  process.exit(2);
}

let root;
try {
  root = JSON.parse(readFileSync(registryPath, 'utf8'));
} catch (e) {
  console.error('[WIP-TRIAGE] 台账读取/解析失败 ' + registryPath + ': ' + e.message);
  process.exit(2);
}
if (!root || !root.issues || typeof root.issues !== 'object') {
  console.error('[WIP-TRIAGE] 台账缺少 issues 对象: ' + registryPath);
  process.exit(2);
}

const wt = collectWorktree(process.cwd());
if (!wt.ok) { console.error('[WIP-TRIAGE] ' + wt.error); process.exit(2); }

const res = triage({ worktree: wt.paths, registry: root, nowIso: new Date().toISOString(), staleDays });

// ---------- T-525 工作树卫生巡检（嵌套独立仓 / 其他工作树） ----------
// 为什么放在开工边界：被 .gitignore 遮蔽的嵌套仓（如 freellmapi-src）在主仓 git status 里永远看不见，
// T-524 实录 72 项改动隐形数月。开工先照一遍「Git 根清单」，比事后收口便宜一个数量级。
// 默认只报不改判（开工边界不该拦人）；--strict-hygiene 时嵌套仓脏也判失败。可用 --no-hygiene 跳过。
let hygieneFailed = false;
if (!argv.includes('--no-hygiene')) {
  try {
    const mod = await import('./lib/worktree-hygiene.mjs');
    const { readFileSync: rf, existsSync: ex } = await import('node:fs');
    const cfgPath = 'orchestrator/config/worktree-hygiene.json';
    let cfgRaw = null;
    if (ex(cfgPath)) { try { cfgRaw = JSON.parse(rf(cfgPath, 'utf8')); } catch { cfgRaw = null; } }
    const hy = mod.inspectWorkspace({ workspaceRoot: process.cwd(), config: mod.normalizeConfig(cfgRaw) });
    res.hygiene = hy;
    if (!asJson) console.log(mod.formatReport(hy));
    const strictHygiene = argv.includes('--strict-hygiene');
    const dirtyNested = (hy.repos || []).filter((r) => r.kind === 'nested' && r.dirty);
    hygieneFailed = strictHygiene && dirtyNested.length > 0;
    if (dirtyNested.length > 0 && !strictHygiene) {
      console.log('[WIP-TRIAGE] 提示：' + dirtyNested.length + ' 个嵌套仓有未提交改动（--strict-hygiene 可判失败；提交时 pre-commit 会拦）');
    }
  } catch (e) {
    console.warn('[WIP-TRIAGE] 工作树卫生巡检跳过: ' + (e && e.message ? e.message : e));
  }
}

if (asJson) console.log(JSON.stringify(res, null, 2));
else console.log(formatReport(res));

const failed = !res.ok || hygieneFailed || (strict && res.zombies.length > 0);
process.exit(failed ? 1 : 0);
