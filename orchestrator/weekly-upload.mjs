#!/usr/bin/env node
// orchestrator/weekly-upload.mjs — T-629 周包上传器（把 weekly-package.mjs 的产物送进 Drive 投递区）
//
// 为什么要有：weekly-package.mjs 明说「上传 Drive 仍人工」，计划任务 TitanWeeklyPackage 只打包不上传，
// 于是每个同步日还得有人在场补后半段。本脚本把后半段做成纯脚本（不需要 AI 在场）：
//   找周包目录 → 连 Chrome 桥（BridgeClient.connect 会在没桥时自己拉起）→ 打开投递区 → 逐个上传 → 核对文件名 → 写回执。
// 设计借自 DSH 的定时插件（dafeiyu-bili）：定时器宿主 + 跨宿主运行锁 + 状态/报告文件 + 回调不抛异常。
//
// 前置：Chrome 开着且 huashu-chrome 扩展已连接、Drive 已登录（登录态无法脚本化，这是硬前提）。
// 失败不静默：写待上传卡片到回传区，退出码 1。
//
// 用法：
//   node orchestrator/weekly-upload.mjs [--dir <周包目录>] [--dry-run] [--force] [--no-notice]
// 退出码：0=全部上传并核对通过（或无事可做）；1=有失败（已留卡片）；2=用法/环境错误（--dir 不存在等）。

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const HOMES = [
  process.env.TITAN_WEEKLY_HOME || (process.env.USERPROFILE ? process.env.USERPROFILE + '\\Downloads\\回传区' : resolve(REPO, '..', 'Downloads', '回传区')),
  join(REPO, 'dist'),
];
const FOLDER_URL = 'https://drive.google.com/drive/u/0/folders/1MbjSQNKiXExSbE32QkbS32V4tLOKN6ox';
const HUASHU_LIB = process.env.HUASHU_LIB
  || resolve(REPO, '..', 'local', 'huashu-chrome', 'node_modules', 'huashu-chrome', 'src', 'lib', 'rpc.js');
const LOCK_FILE = join(REPO, 'orchestrator', 'run-events', 'weekly-upload.lock.json');
const LOG_FILE = join(REPO, 'orchestrator', 'run-events', 'weekly-upload.log');
const LOCK_TTL_MS = 60 * 60 * 1000;
const RECEIPT_PREFIX = 'upload-receipt-';
const NOTICE_PREFIX = '给MUSE-查收-';

function has(f) { return process.argv.includes('--' + f); }
function val(f) {
  const i = process.argv.indexOf('--' + f);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}
function log(line) {
  const s = new Date().toISOString() + ' ' + line;
  console.log('[WEEKLY-UPLOAD] ' + line);
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, s + '\n', 'utf8');
  } catch { /* 日志失败不改变退出码 */ }
}
function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}
function readJson(p, fb) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fb; } }

// ---- 跨宿主运行锁（DSH 模式：pid + 过期时间；锁本身写不了就走失败路径留卡片，不假装拿到） ----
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

// ---- 找周包目录：显式 --dir > 今天的 weekly-<date>（只认今天，避免把旧包重复传上去） ----
// 回执只认 ok===true：失败的运行也写回执（ok:false），不能让它挡住同日的重跑。
function findWeeklyDir() {
  const explicit = val('dir');
  if (explicit) return resolve(explicit);
  const today = 'weekly-' + localDate();
  for (const home of HOMES) {
    const p = join(home, today);
    if (!existsSync(p)) continue;
    let receiptName = null;
    try { receiptName = readdirSync(p).find((n) => n.startsWith(RECEIPT_PREFIX)); } catch { receiptName = null; }
    if (receiptName && !has('force')) {
      const receipt = readJson(join(p, receiptName), null);
      if (receipt && receipt.ok === true) return null;   // 真的传完了才跳过
    }
    return p;
  }
  return null;
}

// ---- 页面操作（桥协议 = MCP 工具同名命令；参考 huashu-chrome mcp-server.js） ----
async function openBridge() {
  if (!existsSync(HUASHU_LIB)) throw new Error('找不到 huashu-chrome 库: ' + HUASHU_LIB + '（设 HUASHU_LIB 环境变量）');
  const mod = await import(pathToFileURL(HUASHU_LIB).href);
  const client = new mod.BridgeClient({ client: 'titan', label: 'weekly-upload' });
  await client.connect();
  return client;
}

const textOf = (r) => String(r && (r.text ?? r.content ?? r) || '');

async function snapshot(bridge, tabId) {
  return textOf(await bridge.call('snapshot', {}, { tabId, timeoutMs: 60000 }));
}
function findRef(snap, re) {
  const line = String(snap).split('\n').find((l) => /^\s*\[e\d+\]/.test(l) && re.test(l));
  const m = line && line.match(/\[(e\d+)\]/);
  return m ? m[1] : null;
}

async function ensureDriveTab(bridge) {
  const list = textOf(await bridge.call('tabs', { action: 'list' }, { timeoutMs: 30000 }));
  const line = String(list).split('\n').find((l) => l.includes('drive.google.com') && l.includes('1MbjSQNKiXExSbE32QkbS32V4tLOKN6ox'));
  if (line) {
    const m = line.match(/\[(\d+)\]/);
    if (m) return Number(m[1]);
  }
  const out = textOf(await bridge.call('tabs', { action: 'new', url: FOLDER_URL, label: 'weekly-upload' }, { timeoutMs: 60000 }));
  const m = out.match(/\[(\d+)\]/);
  if (!m) throw new Error('开不了投递区标签页: ' + out.slice(0, 200));
  const tabId = Number(m[1]);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const s = await snapshot(bridge, tabId).catch(() => '');
    if (/投递区/.test(s)) break;
  }
  return tabId;
}

const PATCH_EXPR = "(() => { if (!window.__titanOrigClick) { window.__titanOrigClick = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function(){ if (this.type === 'file') { window.__titanLastFileInput = this; return; } return window.__titanOrigClick.apply(this, arguments); }; } return 'patched'; })()";
const RESTORE_EXPR = "(() => { if (window.__titanOrigClick) { HTMLInputElement.prototype.click = window.__titanOrigClick; window.__titanOrigClick = null; return 'restored'; } return 'nothing'; })()";
const TAG_EXPR = "(() => { document.querySelectorAll('input.titan-target').forEach(i=>i.classList.remove('titan-target')); const el = window.__titanLastFileInput; if (el) el.classList.add('titan-target'); return !!el; })()";

async function openUploadMenu(bridge, tabId) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const snap = await snapshot(bridge, tabId);
    const newRef = findRef(snap, /button\s+"新建"/);
    if (!newRef) throw new Error('找不到「新建」按钮（Drive 页面结构变了？）');
    await bridge.call('click', { ref: newRef }, { tabId, timeoutMs: 30000 });
    await new Promise((r) => setTimeout(r, 1200));
    const snap2 = await snapshot(bridge, tabId);
    const upRef = findRef(snap2, /menuitem\s+"上传文件/);
    if (upRef) return upRef;
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error('「上传文件」菜单反复点不开（6 次）');
}

async function uploadOne(bridge, tabId, file, name) {
  const upRef = await openUploadMenu(bridge, tabId);
  await bridge.call('eval', { expr: PATCH_EXPR }, { tabId, timeoutMs: 30000 });
  await bridge.call('click', { ref: upRef }, { tabId, timeoutMs: 30000 });
  await new Promise((r) => setTimeout(r, 800));
  const tagged = textOf(await bridge.call('eval', { expr: TAG_EXPR }, { tabId, timeoutMs: 30000 }));
  if (!/true/.test(tagged)) throw new Error('没截获到文件输入框（' + name + '）');
  const st = statSync(file);
  const mime = name.endsWith('.zip') ? 'application/zip' : name.endsWith('.json') ? 'application/json' : name.endsWith('.md') ? 'text/markdown' : 'text/plain';
  const up = textOf(await bridge.call('upload', {
    path: file, name, type: mime, bytes: st.size, selector: 'input.titan-target',
  }, { tabId, timeoutMs: Math.max(120000, Math.round(st.size / (1024 * 1024)) * 4000) }));
  // 等它出现在列表里（大文件上传 + Drive 处理需要时间）
  const deadline = Date.now() + Math.max(180000, Math.round(st.size / (1024 * 1024)) * 8000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const s = await snapshot(bridge, tabId).catch(() => '');
    const t = textOf(await bridge.call('read_text', { scope: 'page' }, { tabId, timeoutMs: 60000 }).catch(() => ''));
    if (t.includes(name)) return { name, bytes: st.size, sha256: sha256(file), drive_seen: true, tool: up.slice(0, 120) };
  }
  return { name, bytes: st.size, sha256: sha256(file), drive_seen: false, tool: up.slice(0, 120) };
}

async function main() {
  if (has('help')) {
    console.log('用法: node orchestrator/weekly-upload.mjs [--dir <周包目录>] [--dry-run] [--force] [--no-notice]');
    return 0;
  }
  const dir = findWeeklyDir();
  if (val('dir') && dir && !existsSync(dir)) { log('--dir 不存在: ' + dir); return 2; }
  if (!dir) { log('没有待上传的周包目录（今天无周包或已传完；--force 重传）'); return 0; }
  const date = (String(dir).match(/(\d{8})\s*$/) || [])[1] || localDate();
  // 完整性：打包器失败时会留半成品目录（先 mkdir 后打包），绝不把半成品传上去
  const missing = ['SUMMARY-' + date + '.md', 'MANIFEST-v2-' + date + '.txt'].filter((n) => !existsSync(join(dir, n)));
  if (missing.length) {
    log('周包不完整，缺: ' + missing.join(', ') + '（多半是打包那步失败留下的）');
    writePendingCard(dir, []);
    return 1;
  }
  const files = readdirSync(dir).filter((n) => !n.startsWith(RECEIPT_PREFIX) && !n.startsWith(NOTICE_PREFIX) && statSync(join(dir, n)).isFile());
  if (!files.length) { log('目录为空: ' + dir); return 0; }
  log('周包目录: ' + dir + '（' + files.length + ' 个文件）');
  const lock = acquireLock();
  if (!lock.ok) { log('另一个上传器在跑（pid ' + lock.holder.pid + '，到期 ' + new Date(lock.holder.expires_at).toISOString() + '），本机让开'); return 0; }
  const receiptPath = join(dir, RECEIPT_PREFIX + localDate() + '.json');
  try {
    // Muse 查收通知（作为文件放进同一目录一起上传：他的 Drive 插件读得到，不做聊天 UI 自动化）
    const notice = join(dir, NOTICE_PREFIX + localDate() + '.md');
    const noticeName = NOTICE_PREFIX + localDate() + '.md';
    if (!existsSync(notice) && !has('no-notice')) {
      const lines = ['# 给 Muse：' + localDate() + ' 周包已投递，请查收', '', '投递区：' + FOLDER_URL, '', '| 文件 | 字节 | SHA256 |', '|---|---|---|',
        ...files.map((n) => { const p = join(dir, n); return '| ' + n + ' | ' + statSync(p).size + ' | ' + sha256(p) + ' |'; }), ''];
      writeFileSync(notice, lines.join('\n'), 'utf8');
      files.push(noticeName);
    } else if (has('force') && existsSync(notice) && !files.includes(noticeName) && !has('no-notice')) {
      files.push(noticeName);   // 重跑时通知也要再传一次，否则 Muse 永远收不到
    }
    if (has('dry-run')) {
      log('dry-run：将上传 ' + files.join(', ') + '（不连桥）');
      return 0;
    }
    const bridge = await openBridge();
    const tabId = await ensureDriveTab(bridge);
    log('投递区标签页: ' + tabId);
    const results = [];
    for (const name of files) {
      const file = join(dir, name);
      log('上传中: ' + name + '（' + statSync(file).size + ' B）');
      const r = await uploadOne(bridge, tabId, file, name);
      log((r.drive_seen ? 'OK ' : '未确认 ') + name + ' sha256=' + r.sha256.slice(0, 16) + '…');
      results.push(r);
      if (!r.drive_seen) break;
    }
    await bridge.call('eval', { expr: RESTORE_EXPR }, { tabId, timeoutMs: 30000 }).catch(() => null);
    const ok = results.length === files.length && results.every((r) => r.drive_seen);
    const receipt = { date: localDate(), dir, at: new Date().toISOString(), ok, files: results, muse_acceptance: '待回执' };
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
    if (ok) { log('全部上传并核对通过，回执: ' + receiptPath); return 0; }
    writePendingCard(dir, results);
    return 1;
  } catch (e) {
    log('失败: ' + String((e && e.message) || e));
    writePendingCard(dir, []);
    return 1;
  } finally {
    releaseLock();
  }
}

function writePendingCard(dir, results) {
  try {
    const card = join(dirname(dir), '待上传-' + localDate() + '.md');
    const lines = ['# 待上传：' + localDate() + ' 周包', '', '上传器失败或缺前置（Chrome/桥/登录）。目录：' + dir, '',
      '- 处置：任一席在场时跑 `node orchestrator/weekly-upload.mjs --force`，或手工上传到投递区。',
      ...results.filter((r) => !r.drive_seen).map((r) => '- 未确认: ' + r.name), ''];
    writeFileSync(card, lines.join('\n'), 'utf8');
    log('已写待上传卡片: ' + card);
  } catch (e) { log('写卡片失败: ' + String((e && e.message) || e)); }
}

process.exit(await main());
