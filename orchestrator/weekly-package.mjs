#!/usr/bin/env node
// orchestrator/weekly-package.mjs — T-597 每周日打包 V2/V8（上传 Drive 仍人工）。
//
// 依据：工单《1888退役与闸门清理与周日打包-给OpenCode2-20261212》第 4 项。
//   - 有更新才打包：V2 看仓库 HEAD，V8 看 V8_ROOT（默认 <repo>/../V8，可用 TITAN_V8_ROOT 覆盖）HEAD；与上次状态一致则跳过并留一行日志。
//   - V2 包 = git archive HEAD（只含跟踪文件，天然排除 .env/运行产物）+ 逐文件 SHA256 清单。
//   - V8 包 = 复用 V8_ROOT\tools\package_v8.py（分层 source/data、凭据强制排除、打包后自检）。
//   - 摘要 = 本周台账变化 / 结案单号 / 最近一次闸门状态 / 包哈希。
//   - 失败重试一次由计划任务设置负责（RestartCount=1）；本脚本失败即非零退出。
//
// 用法：
//   node orchestrator/weekly-package.mjs [--out <目录>] [--date YYYYMMDD] [--force]
//        [--skip-v2] [--skip-v8] [--python <解释器>]
// 退出码：0=成功或无需打包；1=打包/自检失败；2=用法错误。

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const V8_ROOT = process.env.TITAN_V8_ROOT || resolve(REPO, '..', 'V8');
const DEFAULT_OUT = process.platform === 'win32'
  ? (process.env.USERPROFILE ? process.env.USERPROFILE + '\\Downloads\\回传区' : resolve(REPO, '..', 'Downloads', '回传区'))
  : join(REPO, 'dist');
const STATE_REL = join('tmp', 'weekly-package-state.json');
const LOG_REL = join('tmp', 'weekly-package.log');

function has(f) { return process.argv.includes('--' + f); }
function val(f) {
  const i = process.argv.indexOf('--' + f);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, ...opts });
}
function git(args, cwd = REPO) {
  const r = sh('git', args, { cwd });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' 失败: ' + String(r.stderr || r.error?.message || '').trim().slice(0, 200));
  return r;
}
function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }
function localDate(iso) {
  // YYYYMMDD（本机时区，不是 UTC 日期）
  const d = iso ? new Date(iso) : new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}
function nowIso() { return new Date().toISOString(); }

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
}

// V2 逐文件 SHA256：git ls-tree 取 blob oid，git cat-file --batch 流式解析，
// 哈希的是 HEAD 里的内容（与 git archive 产物一致），不受工作树脏改动影响。
export function parseLsTree(out) {
  return String(out).split('\0').filter(Boolean).map((rec) => {
    const tab = rec.indexOf('\t');
    const [mode, type, oid] = rec.slice(0, tab).split(' ');
    return { path: rec.slice(tab + 1), mode, type, oid };
  });
}

export function hashBlobs(oids) {
  // 返回 Map<oid, sha256>；只用于 blob。
  const map = new Map();
  if (oids.length === 0) return map;
  const r = spawnSync('git', ['cat-file', '--batch'], {
    cwd: REPO,
    input: oids.join('\n') + '\n',
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error('git cat-file --batch 失败: ' + String(r.stderr || '').slice(0, 200));
  const buf = r.stdout;
  let pos = 0;
  for (const oid of oids) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) throw new Error('cat-file 输出截断: ' + oid);
    const header = buf.subarray(pos, nl).toString('utf8');
    const parts = header.split(' ');
    if (parts[1] === 'missing') { map.set(oid, null); pos = nl + 1; continue; }
    const size = Number(parts[2]);
    const start = nl + 1;
    map.set(oid, sha256(buf.subarray(start, start + size)));
    pos = start + size + 1; // 内容后的换行
  }
  return map;
}

// 需要打包哪些组件：HEAD 与上次状态不同才算有更新（--force 全打）。
export function decideComponents({ last, v2Head, v8Head, force = false, v8Exists = true }) {
  const changed = (oldHead, head) => force || !oldHead || oldHead !== head;
  return {
    v2: changed(last?.v2Head, v2Head),
    v8: v8Exists && changed(last?.v8Head, v8Head),
  };
}

// 本周结案单：done_at（或 done 的 updated_at）落在窗口内。
export function closedSince(issues, sinceMs) {
  const rows = [];
  for (const [id, v] of Object.entries(issues || {})) {
    if (!v || v.status !== 'done') continue;
    const at = Date.parse(v.done_at || v.updated_at || '');
    if (Number.isFinite(at) && at >= sinceMs) rows.push({ id, title: v.title || '', at: v.done_at || v.updated_at });
  }
  return rows.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function lastGateStatus() {
  // 最新一份 tmp/gate-*.log 里的 RESULT 行；本脚本不代跑闸门，摘要如实标注来源。
  const dir = join(REPO, 'tmp');
  if (!existsSync(dir)) return '未记录（本脚本不代跑闸门）';
  let best = null;
  for (const name of readdirSync(dir)) {
    if (!/^gate-.*\.log$/.test(name)) continue;
    const p = join(dir, name);
    const m = statSync(p);
    if (!best || m.mtimeMs > best.mtimeMs) best = { p, name, mtimeMs: m.mtimeMs };
  }
  if (!best) return '未记录（本脚本不代跑闸门）';
  const lines = readFileSync(best.p, 'utf8').split(/\r?\n/).filter((l) => /RESULT:/.test(l));
  const m = lines.length ? lines[lines.length - 1].match(/RESULT:\s*(OK|FAIL)[^\r\n]*/) : null;
  const result = m ? m[0] : '无 RESULT 行';
  return result + '（来源 ' + best.name + '，' + new Date(best.mtimeMs).toISOString() + '）';
}

function logLine(line) {
  try {
    mkdirSync(join(REPO, 'tmp'), { recursive: true });
    appendFileSync(join(REPO, LOG_REL), nowIso() + ' ' + line + '\n', 'utf8');
  } catch { /* 日志失败不改变退出码 */ }
}

function packageV2({ outDir, date }) {
  const zip = join(outDir, 'v2-pipeline-' + date + '.zip');
  const r = sh('git', ['archive', '--format=zip', '-o', zip, 'HEAD'], { cwd: REPO });
  if (r.status !== 0) throw new Error('git archive 失败: ' + String(r.stderr || '').slice(0, 300));
  const entries = parseLsTree(git(['ls-tree', '-r', '-z', 'HEAD']).stdout);
  const blobs = entries.filter((e) => e.type === 'blob');
  const hashes = hashBlobs(blobs.map((b) => b.oid));
  const manifest = join(outDir, 'MANIFEST-v2-' + date + '.txt');
  const lines = blobs.map((b) => (hashes.get(b.oid) || 'MISSING') + '  ' + b.path);
  writeFileSync(manifest, lines.join('\n') + '\n', 'utf8');
  return { zip, manifest, files: blobs.length, bytes: statSync(zip).size, sha256: sha256(readFileSync(zip)) };
}

function resolveV8Python(explicit) {
  const candidates = [explicit, process.env.TITAN_PYTHON, process.env.PYTHON, 'python',
    join(REPO, '.venv', 'Scripts', 'python.exe'), 'python3', 'py'].filter(Boolean);
  const tried = [];
  for (const cand of candidates) {
    const probe = sh(cand, ['-c', 'import sys;print(sys.version_info[0])'], { timeout: 20000 });
    tried.push(cand + ':exit=' + (probe.status === null ? 'spawn-error' : probe.status));
    if (probe.status !== 0 || (probe.stdout || '').trim() !== '3') continue;
    // 锁文件匹配才用：V8 的 requirements.lock 是某个具体环境 freeze 的。
    const lock = sh(cand, [join(V8_ROOT, 'tools', 'package_v8.py'), '--check-lock'], { timeout: 60000 });
    if (lock.status === 0) return cand;
  }
  throw new Error('找不到与 ' + join(V8_ROOT, 'requirements.lock') + ' 匹配的 python3（试过: ' + tried.join(', ') + '）');
}

function packageV8({ outDir, date, python }) {
  const py = resolveV8Python(python);
  const r = sh(py, [join(V8_ROOT, 'tools', 'package_v8.py'), '--out', outDir, '--version', date, '--json'], { timeout: 1800000 });
  if (r.status !== 0) throw new Error('package_v8.py 失败(exit ' + r.status + '): ' + String(r.stderr || r.stdout || '').slice(-1500));
  const payload = JSON.parse(r.stdout);
  const report = join(outDir, 'MANIFEST-v8-' + date + '.json');
  writeFileSync(report, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { python: py, report, packages: payload.packages || [] };
}

function buildSummary({ date, v2, v8, v2Head, v8Head, last, gateStatus, registry }) {
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const closed = closedSince(registry.issues, since);
  const lines = [
    '# 周包摘要 ' + date,
    '',
    '- 生成时间：' + nowIso(),
    '- V2 HEAD：' + v2Head + (last?.v2Head ? '（上次 ' + last.v2Head + (last.date ? ' @' + last.date : '') + '）' : '（无上次记录）'),
    '- V8 HEAD：' + (v8Head || '无（' + V8_ROOT + ' 不存在）') + (last?.v8Head ? '（上次 ' + last.v8Head + '）' : ''),
    '',
    '## 本周台账变化（近 7 天结案）',
    ...(closed.length ? closed.map((c) => '- ' + c.id + ' ' + c.title + '（' + c.at + '）') : ['- 无']),
    '',
    '## 结案单号',
    closed.length ? closed.map((c) => c.id).join(', ') : '无',
    '',
    '## 闸门状态',
    '- ' + gateStatus + '（注：最近一次已记录运行，非本脚本现跑）',
    '',
    '## 包与哈希',
    ...(v2 ? ['- ' + 'v2-pipeline-' + date + '.zip：' + v2.bytes + ' B／' + v2.files + ' 文件／SHA256 ' + v2.sha256, '  - 清单：MANIFEST-v2-' + date + '.txt（逐文件 SHA256）'] : ['- V2：本次未打包（无更新）']),
    ...(v8 ? [
      ...v8.packages.map((p) => '- ' + p.package + '：' + p.bytes + ' B／' + p.entries + ' 条目／SHA256 ' + p.sha256 + '（forbidden=' + p.forbidden_count + ' zero_byte=' + p.zero_byte_count + '）'),
      '  - 清单：MANIFEST-v8-' + date + '.json（package_v8.py 自检报告）'
    ] : ['- V8：本次未打包（无更新或跳过）']),
    '',
    '## 上传（人工）',
    '- 目标：Drive 投递区 1MbjSQNKiXExSbE32QkbS32V4tLOKN6ox（不共享给任何人）',
    '- 本目录内容整体上传后，按上方 SHA256 逐包核对；核对通过再删除本地暂存。'
  ];
  return lines.join('\n') + '\n';
}

function main() {
  if (has('help')) {
    console.log('用法: node orchestrator/weekly-package.mjs [--out <目录>] [--date YYYYMMDD] [--force] [--skip-v2] [--skip-v8] [--python <解释器>]');
    return 0;
  }
  const date = val('date') || localDate();
  const outRoot = val('out') || DEFAULT_OUT;
  const outDir = join(outRoot, 'weekly-' + date);
  const statePath = join(REPO, STATE_REL);
  const last = readJson(statePath, null);

  const v2Head = git(['rev-parse', 'HEAD']).stdout.trim();
  const v8Exists = existsSync(V8_ROOT) && existsSync(join(V8_ROOT, '.git'));
  const v8Head = v8Exists ? sh('git', ['rev-parse', 'HEAD'], { cwd: V8_ROOT }).stdout.trim() : '';
  const todo = decideComponents({ last, v2Head, v8Head, force: has('force'), v8Exists });
  if (has('skip-v2')) todo.v2 = false;
  if (has('skip-v8')) todo.v8 = false;

  if (!todo.v2 && !todo.v8) {
    const line = '无更新，跳过（v2=' + v2Head.slice(0, 8) + ', v8=' + (v8Head || 'none').slice(0, 8) + '）';
    console.log('[WEEKLY] ' + line);
    logLine(line);
    return 0;
  }

  mkdirSync(outDir, { recursive: true });
  console.log('[WEEKLY] 输出目录: ' + outDir);
  const result = { date, outDir, v2: null, v8: null };
  try {
    if (todo.v2) {
      result.v2 = packageV2({ outDir, date });
      console.log('[WEEKLY] V2 ' + result.v2.zip + ' ' + result.v2.bytes + 'B ' + result.v2.files + ' 文件 sha256=' + result.v2.sha256);
    }
    if (todo.v8) {
      result.v8 = packageV8({ outDir, date, python: val('python') });
      for (const p of result.v8.packages) console.log('[WEEKLY] V8 ' + p.package + ' ' + p.bytes + 'B ' + p.entries + ' 条目 sha256=' + p.sha256);
    }
  } catch (e) {
    console.error('[WEEKLY] 失败: ' + String(e?.message || e));
    logLine('失败: ' + String(e?.message || e));
    return 1;
  }

  const registry = readJson(join(REPO, 'ISSUE_REGISTRY.json'), { issues: {} });
  const summary = join(outDir, 'SUMMARY-' + date + '.md');
  writeFileSync(summary, buildSummary({
    date, v2: result.v2, v8: result.v8, v2Head, v8Head, last,
    gateStatus: lastGateStatus(), registry
  }), 'utf8');
  writeFileSync(statePath, JSON.stringify({
    date,
    // 只推进实际打包过的组件：--skip 的组件保持旧 HEAD，下次仍会被判为有更新。
    v2Head: todo.v2 ? v2Head : (last?.v2Head || ''),
    v8Head: todo.v8 ? v8Head : (last?.v8Head || ''),
    outDir,
    v2: result.v2 ? { sha256: result.v2.sha256, bytes: result.v2.bytes } : (last?.v2 || null),
    v8: result.v8 ? result.v8.packages.map((p) => ({ package: p.package, sha256: p.sha256, bytes: p.bytes })) : (last?.v8 || null),
    updated: nowIso()
  }, null, 2) + '\n', 'utf8');
  console.log('[WEEKLY] 摘要: ' + summary);
  logLine('完成 date=' + date + ' out=' + outDir + ' v2=' + (result.v2 ? result.v2.sha256.slice(0, 12) : 'skip') + ' v8=' + (result.v8 ? result.v8.packages.length + '包' : 'skip'));
  return 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main());
