#!/usr/bin/env node
// orchestrator/weekly-sync.mjs — T-659 周包同步单链路：打包 → 成功才上传
//
// 为什么：TitanWeeklyPackage(23:00) 与 TitanWeeklyUpload(23:15) 是两个独立计划任务，
// 只有固定 15 分钟间隔。打包超时/失败时，上传会跑在半成品目录上，留卡片退出，之后无人补传；
// 两段也各有各的日志，没有端到端回执。
// 本脚本把两段串成一次运行：打包非零 → 不上传；打包成功 → 用实际产物目录上传。
// 单一锁 + 单一回执/日志；失败留卡片并以非零退出（计划任务 RestartCount=1 重试一次）。
//
// 用法：
//   node orchestrator/weekly-sync.mjs [--force] [--skip-v2] [--skip-v8] [--python <解释器>]
//        [--dir <周包目录>] [--no-notice] [--dry-run]
// 退出码：0=成功或无事可做；1=打包或上传失败；2=用法错误；3=另一个同步在跑
//
// 测试缝（仅测试用，生产不设）：TITAN_WEEKLY_PACKAGE_SCRIPT / TITAN_WEEKLY_UPLOAD_SCRIPT
// 覆盖两个子脚本，TITAN_WEEKLY_PACKAGE_STATE 覆盖打包状态文件，TITAN_WEEKLY_SYNC_RUNTIME 覆盖
// 锁/回执/日志目录，TITAN_WEEKLY_HOME 覆盖回传区（失败卡片落点，与上传器同口径）。

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const PACKAGE_SCRIPT = process.env.TITAN_WEEKLY_PACKAGE_SCRIPT || join(REPO, 'orchestrator', 'weekly-package.mjs');
const UPLOAD_SCRIPT = process.env.TITAN_WEEKLY_UPLOAD_SCRIPT || join(REPO, 'orchestrator', 'weekly-upload.mjs');
const PACKAGE_STATE = process.env.TITAN_WEEKLY_PACKAGE_STATE || join(REPO, 'tmp', 'weekly-package-state.json');
const RUNTIME = process.env.TITAN_WEEKLY_SYNC_RUNTIME || join(REPO, 'orchestrator', 'run-events');
const HOME = process.env.TITAN_WEEKLY_HOME || (process.env.USERPROFILE ? process.env.USERPROFILE + '\\Downloads\\回传区' : resolve(REPO, '..', 'Downloads', '回传区'));
const LOCK_FILE = join(RUNTIME, 'weekly-sync.lock.json');
const LOG_FILE = join(RUNTIME, 'weekly-sync.log');
const RECEIPT_PREFIX = 'weekly-sync-';
const LOCK_TTL_MS = 6 * 60 * 60 * 1000;
const PACKAGE_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const UPLOAD_TIMEOUT_MS = 60 * 60 * 1000;

function has(f) { return process.argv.includes('--' + f); }
function val(f) {
  const i = process.argv.indexOf('--' + f);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}
function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}
function readJson(p, fb) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fb; } }
function log(line) {
  const s = new Date().toISOString() + ' ' + line;
  console.log('[WEEKLY-SYNC] ' + line);
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, s + '\n', 'utf8');
  } catch { /* 日志失败不改变退出码 */ }
}

// ---- 跨宿主运行锁（与 weekly-upload 同口径：pid + 过期时间） ----
function acquireLock() {
  const now = Date.now();
  const cur = readJson(LOCK_FILE, null);
  if (cur && cur.pid && cur.expires_at > now) {
    let alive = true;
    try { process.kill(cur.pid, 0); } catch (e) { alive = e && e.code === 'EPERM'; }
    if (alive) return { ok: false, holder: cur };
  }
  mkdirSync(dirname(LOCK_FILE), { recursive: true });
  writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, at: new Date(now).toISOString(), expires_at: now + LOCK_TTL_MS }), 'utf8');
  return { ok: true };
}
function releaseLock() { try { writeFileSync(LOCK_FILE, JSON.stringify({ pid: 0, released_at: new Date().toISOString() })); } catch { /* ignore */ } }

// 上传目录判定：显式 --dir > 今天刚打出的包（状态文件 date 匹配且目录存在）。
// 不拿旧包自动重传：旧包要不要传是人的决定（--dir 显式给）。
export function decideUploadDir({ state, date, override, exists = existsSync }) {
  if (override) return exists(override) ? { dir: resolve(override), reason: 'explicit --dir' } : null;
  if (!state || !state.outDir || state.date !== date) return null;
  if (!exists(state.outDir)) return null;
  return { dir: state.outDir, reason: 'package state ' + date };
}

export function buildFailureCard({ date, stage, pkgExit, upExit, dir }) {
  return [
    '# 周包同步失败：' + date,
    '',
    '- 阶段：' + stage + '（package exit=' + pkgExit + (upExit === null || upExit === undefined ? '' : '，upload exit=' + upExit) + '）',
    '- 周包目录：' + (dir || '（未产出）'),
    '- 日志：' + LOG_FILE,
    '- 处置：修好后跑 `node orchestrator/weekly-sync.mjs --force` 重跑整条链路；只想补传就 `node orchestrator/weekly-upload.mjs --dir <目录> --force`。',
    ''
  ].join('\n');
}

function writeFailureCard(args) {
  try {
    mkdirSync(HOME, { recursive: true });
    const card = join(HOME, '同步失败-' + args.date + '.md');
    writeFileSync(card, buildFailureCard(args), 'utf8');
    log('已写失败卡片: ' + card);
  } catch (e) { log('写卡片失败: ' + String((e && e.message) || e)); }
}

// 显式 --dir 会绕过上传器自己的回执检查：这里先看目录里有没有 ok:true 的回执，避免同日重跑重复上传。
// --force 时照传（用户明确要求重传）。
export function alreadyUploaded(dir, { readDir = (p) => readdirSync(p), read = readJson } = {}) {
  try {
    for (const name of readDir(dir)) {
      if (!/^upload-receipt-.*\.json$/.test(name)) continue;
      const r = read(join(dir, name), null);
      if (r && r.ok === true) return true;
    }
  } catch { /* 目录不可读按未上传处理，交给上传器报错 */ }
  return false;
}

function writeReceipt({ date, ok, pkg, up, dir }) {
  try {
    mkdirSync(RUNTIME, { recursive: true });
    const p = join(RUNTIME, RECEIPT_PREFIX + date + '.json');
    writeFileSync(p, JSON.stringify({ date, at: new Date().toISOString(), ok, dir: dir || null, package: pkg, upload: up }, null, 2) + '\n', 'utf8');
    log('回执: ' + p);
  } catch (e) { log('写回执失败: ' + String((e && e.message) || e)); }
}

function runStep(label, script, args, timeoutMs) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [script, ...args], { cwd: REPO, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 512 * 1024 * 1024 });
  const out = String(r.stdout || '');
  const err = String(r.stderr || '');
  if (out.trim()) console.log(out.trimEnd());
  if (err.trim()) console.error(err.trimEnd());
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  const exit = r.status === null ? (timedOut ? 124 : 1) : r.status;
  log(label + ' exit=' + exit + ' ' + (Date.now() - started) + 'ms' + (timedOut ? '（超时）' : ''));
  return { exit, ms: Date.now() - started, timedOut };
}

function main() {
  if (has('help')) {
    console.log('用法: node orchestrator/weekly-sync.mjs [--force] [--skip-v2] [--skip-v8] [--python <解释器>] [--dir <周包目录>] [--no-notice] [--dry-run]');
    return 0;
  }
  const date = localDate();
  const pkgArgs = [];
  if (has('force')) pkgArgs.push('--force');
  if (has('skip-v2')) pkgArgs.push('--skip-v2');
  if (has('skip-v8')) pkgArgs.push('--skip-v8');
  if (val('python')) pkgArgs.push('--python', val('python'));
  const upArgs = [];
  if (has('force')) upArgs.push('--force');
  if (has('no-notice')) upArgs.push('--no-notice');
  const explicitDir = val('dir');
  if (explicitDir && !existsSync(resolve(explicitDir))) { log('--dir 不存在: ' + explicitDir); return 2; }

  if (has('dry-run')) {
    log('dry-run：package=' + PACKAGE_SCRIPT + ' ' + pkgArgs.join(' ') + ' → 成功后 upload=' + UPLOAD_SCRIPT + ' ' + upArgs.join(' '));
    return 0;
  }

  const lock = acquireLock();
  if (!lock.ok) { log('另一个同步在跑（pid ' + lock.holder.pid + '，到期 ' + new Date(lock.holder.expires_at).toISOString() + '），本次让开'); return 3; }
  try {
    const pkg = runStep('package', PACKAGE_SCRIPT, pkgArgs, PACKAGE_TIMEOUT_MS);
    if (pkg.exit !== 0) {
      writeFailureCard({ date, stage: '打包', pkgExit: pkg.exit, upExit: null, dir: '' });
      writeReceipt({ date, ok: false, pkg, up: null, dir: '' });
      return 1;
    }
    const dirInfo = decideUploadDir({ state: readJson(PACKAGE_STATE, null), date, override: explicitDir ? resolve(explicitDir) : '' });
    if (!dirInfo) {
      log('无新周包，跳过上传（打包可能因无更新而跳过）');
      writeReceipt({ date, ok: true, pkg, up: null, dir: '' });
      return 0;
    }
    log('上传目录: ' + dirInfo.dir + '（' + dirInfo.reason + '）');
    if (!has('force') && alreadyUploaded(dirInfo.dir)) {
      log('该目录已有 ok:true 的上传回执，跳过（--force 重传）');
      writeReceipt({ date, ok: true, pkg, up: { exit: 0, skipped: 'already-uploaded' }, dir: dirInfo.dir });
      return 0;
    }
    const up = runStep('upload', UPLOAD_SCRIPT, ['--dir', dirInfo.dir, ...upArgs], UPLOAD_TIMEOUT_MS);
    const ok = up.exit === 0;
    writeReceipt({ date, ok, pkg, up, dir: dirInfo.dir });
    if (!ok) {
      writeFailureCard({ date, stage: '上传', pkgExit: pkg.exit, upExit: up.exit, dir: dirInfo.dir });
      return 1;
    }
    log('同步完成');
    return 0;
  } finally {
    releaseLock();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main());
