#!/usr/bin/env node
// TITAN 状态碎片采集端（local-titan）——本地推、云端聚合。
// 产出：一份 titan-status/v1 碎片 JSON，POST 到聚合端 /ingest（或 --dry-run 落本地文件）。
// 令牌从 titan_secrets.env 读（TITAN_STATUS_TOKEN），不写死在脚本里，不进仓库。

import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileP = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..');
const SCHEMA = 'titan-status/v1';

// ---- 参数 ----
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const outDir = (() => {
  const i = args.indexOf('--out');
  return i >= 0 ? resolve(args[i + 1]) : resolve(ROOT, 'tmp', 'titan-status');
})();
const endpointIdx = args.indexOf('--endpoint');
const ENDPOINT = endpointIdx >= 0 ? args[endpointIdx + 1]
  : process.env.TITAN_STATUS_ENDPOINT || 'https://status.titan.invalid/ingest';

function nowIso() { return new Date().toISOString(); }
function toneOf(status) { return ['ok', 'warn', 'down', 'unknown'].includes(status) ? status : 'unknown'; }
function worstTone(tones) {
  if (tones.includes('down')) return 'down';
  if (tones.includes('warn')) return 'warn';
  if (tones.every((t) => t === 'ok')) return 'ok';
  return 'unknown';
}

// 从 titan_secrets.env 读一个 key（不 echo 值）
function readSecret(name) {
  const p = join(ROOT, 'titan_secrets.env');
  if (!existsSync(p)) return null;
  const txt = readFileSync(p, 'utf8');
  for (const line of txt.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

// 安全跑只读命令，超时 60s，失败不抛、返回 null
async function run(cmd, cmdArgs, timeoutMs = 60000) {
  try {
    const { stdout, stderr } = await execFileP(cmd, cmdArgs, { cwd: ROOT, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return { ok: true, stdout, stderr, code: 0 };
  } catch (e) {
    return { ok: false, stdout: e.stdout || '', stderr: e.stderr || String(e.message || e), code: typeof e.code === 'number' ? e.code : -1 };
  }
}

// ---- 采集 1：asset-index stats（仓索引规模 + 构建时刻） ----
async function collectEng() {
  const [stats, triage] = await Promise.all([
    run(process.execPath, ['orchestrator/asset-index.mjs', 'stats']),
    run(process.execPath, ['orchestrator/wip-triage.mjs', '--json']),
  ]);

  let indexMetrics = [];
  let indexUpdatedAt = null;
  if (stats.ok) {
    const s = stats.stdout;
    const total = (s.match(/total=(\d+)/) || [])[1];
    const byKind = (s.match(/byKind=(\{[^}]+\})/) || [])[1];
    const builtAt = (s.match(/builtAt=(\S+)/) || [])[1];
    indexUpdatedAt = builtAt || null;
    if (total) indexMetrics.push({ label: '索引条目', value: total, tone: 'ok' });
    if (byKind) {
      try {
        const k = JSON.parse(byKind);
        indexMetrics.push({ label: '技能/工具', value: `${k.skill ?? '?'} / ${k.tool ?? '?'}`, tone: 'ok' });
      } catch { /* 忽略解析失败 */ }
    }
  }

  let zombies = null;
  let orphans = null;
  let zombiesTone = 'ok';
  if (triage.ok) {
    try {
      const j = JSON.parse(triage.stdout);
      zombies = Array.isArray(j.zombies) ? j.zombies.length : 0;
      orphans = Array.isArray(j.orphans) ? j.orphans.length : 0;
      if (zombies > 0) zombiesTone = 'warn';
      if (zombies > 5) zombiesTone = 'warn';
    } catch { /* 忽略 */ }
  }

  const metrics = [...indexMetrics];
  if (zombies !== null) metrics.push({ label: '僵尸/孤儿', value: `${zombies} / ${orphans}`, tone: zombiesTone });

  // git HEAD（仓位置）
  const head = await run('git', ['log', '-1', '--format=%h %s']);
  if (head.ok && head.stdout.trim()) metrics.push({ label: 'HEAD', value: head.stdout.trim().slice(0, 60), tone: 'ok' });

  const tones = metrics.map((m) => m.tone);
  // 索引过期也算陈旧信号
  if (indexUpdatedAt && (Date.now() - new Date(indexUpdatedAt).getTime()) > 24 * 3600 * 1000) tones.push('warn');

  return {
    id: 'eng',
    title: '工程线',
    status: worstTone(tones.length ? tones : ['unknown']),
    metrics,
    updatedAt: indexUpdatedAt || nowIso(),
    note: indexUpdatedAt ? `索引构建于 ${indexUpdatedAt}` : '索引构建时刻未知',
  };
}

// ---- 采集 2：V8 状态摘要（占位/可插拔，读本地文件） ----
async function collectV8() {
  const summaryPath = join(ROOT, 'orchestrator', 'state', 'v8-status-summary.json');
  if (!existsSync(summaryPath)) {
    return {
      id: 'v8',
      title: 'V8',
      status: 'unknown',
      metrics: [],
      updatedAt: nowIso(),
      note: '未找到本地状态摘要（v8-status-summary.json）',
    };
  }
  try {
    const j = JSON.parse(readFileSync(summaryPath, 'utf8'));
    const metrics = [];
    if (j.dailyBaseline) metrics.push({ label: '日测基线', value: String(j.dailyBaseline), tone: toneOf(j.dailyBaselineTone) });
    if (j.shadow !== undefined) metrics.push({ label: 'shadow', value: String(j.shadow), tone: toneOf(j.shadowTone) });
    if (j.integrity !== undefined) metrics.push({ label: '完整性', value: String(j.integrity), tone: toneOf(j.integrityTone) });
    return {
      id: 'v8',
      title: 'V8',
      status: worstTone(metrics.map((m) => m.tone).concat(j.overallTone ? [toneOf(j.overallTone)] : [])),
      metrics,
      updatedAt: j.updatedAt || nowIso(),
      note: j.note || 'V8 本地状态',
    };
  } catch (e) {
    return { id: 'v8', title: 'V8', status: 'unknown', metrics: [], updatedAt: nowIso(), note: `摘要读取失败: ${e.message}` };
  }
}

// ---- 采集 3：倒计时（静态日期表） ----
async function collectCountdown() {
  const items = [
    { label: 'EXAONE 到期', date: '2026-12-20' },
    { label: 'Simular credits', date: '2027-02-18' },
  ];
  const dayMs = 24 * 3600 * 1000;
  const metrics = items.map((it) => {
    const days = Math.ceil((new Date(it.date).getTime() - Date.now()) / dayMs);
    const tone = days < 0 ? 'down' : days <= 14 ? 'warn' : 'ok';
    return { label: it.label, value: days < 0 ? `过期 ${-days} 天` : `${days} 天`, tone };
  });
  return {
    id: 'countdown',
    title: '倒计时',
    status: worstTone(metrics.map((m) => m.tone)),
    metrics,
    updatedAt: nowIso(),
  };
}

// ---- 采集 4：fleet（HTTP 可达性探针） ----
// 已知公网地址做 HEAD/GET 可达性检查（不带认证，不碰额度数字——额度走云端碎片）。
const FLEET_ENDPOINTS = [
  { id: 'freellmapi', label: 'FreeLLMAPI', url: 'http://127.0.0.1:3001/health' },
  { id: 'gemini', label: 'Gemini', url: 'https://generativelanguage.googleapis.com/' },
  { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/' },
  { id: 'cloudflare', label: 'Cloudflare', url: 'https://api.cloudflare.com/' },
  { id: 'qwen', label: 'Qwen/DashScope', url: 'https://dashscope.aliyuncs.com/' },
  { id: 'cloady', label: 'Cloady', url: 'https://cloady.ai/' },
];

async function probeEndpoint(ep) {
  const start = Date.now();
  try {
    const res = await fetch(ep.url, { method: 'GET', signal: AbortSignal.timeout(10000), redirect: 'manual' });
    const ms = Date.now() - start;
    // 2xx/3xx/401/403 = 可达（服务在，只是没带认证）；5xx = 不可用
    const tone = res.status >= 500 ? 'down' : res.status >= 400 ? 'warn' : 'ok';
    return { id: ep.id, label: ep.label, status: res.status, latencyMs: ms, tone };
  } catch (e) {
    const ms = Date.now() - start;
    return { id: ep.id, label: ep.label, status: 0, latencyMs: ms, tone: 'down', error: String(e.message || e).slice(0, 120) };
  }
}

async function collectFleet() {
  const probes = await Promise.all(FLEET_ENDPOINTS.map(probeEndpoint));
  const metrics = probes.map((p) => ({
    label: p.label,
    value: p.status > 0 ? `${p.status} · ${p.latencyMs}ms` : `down · ${p.latencyMs}ms`,
    tone: p.tone,
  }));
  return {
    id: 'fleet',
    title: '舰队',
    status: worstTone(metrics.map((m) => m.tone)),
    metrics,
    updatedAt: nowIso(),
    note: 'HTTP 可达性探针（额度数字走云端碎片）',
  };
}

// ---- 组装碎片 ----
async function buildFragment() {
  const generatedAt = nowIso();
  const [fleet, v8, eng, countdown] = await Promise.all([
    collectFleet(), collectV8(), collectEng(), collectCountdown(),
  ]);
  return {
    schema: SCHEMA,
    source: 'local-titan',
    generatedAt,
    ttlSeconds: 7200,
    node: { id: 'local', label: '本地席 · ' + (process.env.TITAN_WORKSPACE || (process.env.USERPROFILE ? process.env.USERPROFILE.replace(/\\/g, '/') + '/TITAN_ARCHAEOLOGY' : 'TITAN_ARCHAEOLOGY')) },
    cards: [fleet, v8, eng, countdown],
  };
}

async function push(fragment) {
  const token = readSecret('TITAN_STATUS_TOKEN');
  if (!token) {
    console.error('[status-producer] 未找到 TITAN_STATUS_TOKEN（titan_secrets.env），跳过推送。用 --dry-run 仅产出本地文件。');
    return false;
  }
  const body = JSON.stringify(fragment);
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-status-token': token },
    body,
  });
  const text = await res.text().catch(() => '');
  console.log(`[status-producer] POST ${ENDPOINT} -> ${res.status} ${text.slice(0, 200)}`);
  return res.ok;
}

// ---- main ----
const main = async () => {
  const fragment = await buildFragment();
  if (!dryRun) {
    const pushed = await push(fragment);
    if (!pushed) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'status.json'), JSON.stringify(fragment, null, 2), 'utf8');
      process.exitCode = 1;
      return;
    }
  }
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'status.json');
  writeFileSync(outPath, JSON.stringify(fragment, null, 2), 'utf8');
  console.log(`[status-producer] 碎片已写入 ${outPath}`);
};

main().catch((e) => { console.error('[status-producer] 致命错误:', e); process.exit(1); });