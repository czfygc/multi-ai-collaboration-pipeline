#!/usr/bin/env node
// verify-after-write.mjs — T-192 写后验闸（用前验刃）
// 用法:
//   node orchestrator/verify-after-write.mjs <path> [path2 ...] [--json] [--allow <regex>] [--no-syntax]
//   <paths...> | node orchestrator/verify-after-write.mjs --stdin-paths [--json]
// 检查（架构借鉴 pre-commit/pre-commit-hooks MIT 与 crate-ci/typos Apache-2.0，只借规范不搬代码）:
//   ① .mjs/.js/.cjs -> node --check（语法损坏）
//   ② .json         -> JSON.parse（BOM 容错）
//   ③ UTF-8 严格解码 -> GBK 混写等编码事故当场抓
//   ④ 损坏词扫描    -> orchestrator/vaw-denylist.json 数据驱动（write 工具随机插词病）
//   ⑤ 写盘事故指纹 -> NUL 字节 / U+FFFD / 整文件=="undefined" / 整行 object-object 字面量
//   ⑥ KEY 零明文扫描 -> 从保管 KEY 的专门文件加载规则，字节级查 KEY 明文（AGENTS.md M5；保管文件本身豁免）
// 豁免: 行内含 vaw-ok 标记；--allow <regex> 命中行；denylist.allowPaths 整文件豁免；保管 KEY 的专门文件
// 退出码: 0=干净, 1=有问题, 2=用法错（报警=非零退出 + [VAW][ALARM] 行）

import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadSecretRules, scanFileBuffer } from './lib/secret-scan.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEXT_SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.zip', '.gz', '.7z', '.exe', '.dll',
  '.pdf', '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.sqlite', '.db', '.node', '.wasm', '.xlsx', '.docx']);
const JS_EXT = new Set(['.mjs', '.js', '.cjs']);
const CJK = /[一-鿿]/;

export function loadDenylist() {
  const p = join(__dirname, 'vaw-denylist.json');
  let raw;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error('denylist 损坏: ' + e.message);
  }
  const modes = new Set(['standalone', 'cjk-word', 'isolated-cjk', 'en-in-cjk']);
  if (!Array.isArray(raw.words)) throw new Error('denylist.words 必须是数组');
  for (const it of raw.words) {
    if (!it || typeof it.w !== 'string' || !it.w) throw new Error('denylist 条目缺 w: ' + JSON.stringify(it));
    if (!modes.has(it.mode)) throw new Error('denylist 未知 mode「' + it.mode + '」(w=' + it.w + ')');
  }
  if (!Array.isArray(raw.allowPaths)) raw.allowPaths = [];
  return raw;
}

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function buildMatchers(deny) {
  return deny.words.map((it) => {
    let re;
    if (it.mode === 'standalone') re = new RegExp('\\b' + esc(it.w) + '\\b');
    else if (it.mode === 'cjk-word') re = new RegExp(esc(it.w));
    else if (it.mode === 'isolated-cjk') re = new RegExp('(?<![' + '\\u4e00-\\u9fff])' + esc(it.w) + '(?![\\u4e00-\\u9fff])');
    else if (it.mode === 'en-in-cjk') re = new RegExp('\\b' + esc(it.w) + '\\b');
    return { w: it.w, mode: it.mode, re };
  });
}

// 返回问题数组 [{rule, line, snippet}]；不读盘（buf 由调用方给），纯函数便于测试
export function scanContent(buf, { allow, deny } = {}) {
  const problems = [];
  if (buf.includes(0)) problems.push({ rule: 'nul-byte', line: 0, snippet: '(NUL 字节)' });
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    problems.push({ rule: 'not-utf8', line: 0, snippet: '(非 UTF-8 字节序列，疑似 GBK/编码事故)' });
    return problems;
  }
  if (text.includes('\uFFFD')) {
    const ln = text.slice(0, text.indexOf('\uFFFD')).split('\n').length;
    problems.push({ rule: 'ufffd', line: ln, snippet: '(U+FFFD 替换符，编码损坏痕迹)' });
  }
  if (text.trim() === 'undefined') problems.push({ rule: 'whole-undefined', line: 1, snippet: 'undefined' });
  const lines = text.split('\n');
  const allowRe = allow || null;
  const matchers = matchersCache(deny);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('vaw-ok')) continue;
    if (allowRe && allowRe.test(line)) continue;
    const trimmed = line.trim();
    if (trimmed === '[object ' + 'Object]') {
      problems.push({ rule: 'object-object', line: i + 1, snippet: clip(line) });
      continue;
    }
    for (const m of matchers) {
      let hit = false;
      if (m.mode === 'en-in-cjk') {
        const cjkN = (line.match(/[一-鿿]/g) || []).length;
        const enN = (line.match(/[A-Za-z]/g) || []).length;
        hit = cjkN > 0 && cjkN >= enN && m.re.test(line);
      } else if (m.mode === 'isolated-cjk') {
        // T-624：只在「真像插入指纹」时报警，正常中文计数（如「共 2 个标签页」）不报。
        // 判据：孤字成立，且（与 ASCII 字母/数字相邻 或 整行没有其他中文）。
        const cjkN = (line.match(/[一-鿿]/g) || []).length;
        const asciiAdj = new RegExp('[A-Za-z0-9]' + esc(m.w) + '|' + esc(m.w) + '[A-Za-z0-9]').test(line);
        hit = m.re.test(line) && (asciiAdj || cjkN <= 1);
      } else {
        hit = m.re.test(line);
      }
      if (hit) problems.push({ rule: 'denylist:' + m.w + '(' + m.mode + ')', line: i + 1, snippet: clip(line) });
    }
  }
  return problems;
}

let _cache = null;
function matchersCache(deny) {
  if (!_cache || _cache.deny !== deny) _cache = { deny, matchers: buildMatchers(deny) };
  return _cache.matchers;
}

function clip(s, n = 120) {
  const t = s.trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

let _secretRules; // undefined=未加载；null=加载失败（不阻断常规检查，但打印一次 WARN）
function secretRules() {
  if (_secretRules === undefined) {
    try { _secretRules = loadSecretRules(); }
    catch (error) {
      _secretRules = null;
      console.warn('[VAW][WARN] KEY 零明文扫描未启用（保管 KEY 的专门文件不可读：' + (error?.message ?? error) + '）');
    }
  }
  return _secretRules;
}

export function scanFile(path, { allow, deny, noSyntax } = {}) {
  const ext = extname(path).toLowerCase();
  const problems = [];
  // ⑥ KEY 零明文（AGENTS.md M5）：先于一切检查，含二进制扩展名，只报 env 变量名
  const sr = secretRules();
  if (sr) {
    const scan = scanFileBuffer(path, sr);
    for (const h of scan.hits) problems.push({ rule: 'key-plaintext:' + h.name, line: 0, snippet: '(KEY 明文，AGENTS.md M5 零明文)' });
  }
  if (TEXT_SKIP_EXT.has(ext)) return problems;
  if (!existsSync(path)) return [{ rule: 'missing', line: 0, snippet: '(文件不存在)' }];
  if (!statSync(path).isFile()) return [{ rule: 'not-file', line: 0, snippet: '(不是普通文件)' }];
  if (deny.allowPaths.some((p) => resolve(p) === resolve(path))) return problems;
  const buf = readFileSync(path);
  for (const pr of scanContent(buf, { allow, deny })) problems.push(pr);
  if (!noSyntax) {
    if (JS_EXT.has(ext)) {
      const r = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
      if (r.status !== 0) {
        const msg = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(0, 3).join(' | ') || ('exit ' + r.status);
        problems.push({ rule: 'node-check', line: 0, snippet: msg });
      }
    } else if (ext === '.json') {
      try { JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); }
      catch (e) { problems.push({ rule: 'json-parse', line: 0, snippet: clip(e.message, 160) }); }
    }
  }
  return problems;
}

// ---------- CLI ----------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (!isMain) {
  // 被测试/工具 import 时不执行 CLI 副作用
} else {
const argv = process.argv.slice(2);
const paths = [];
let jsonOut = false, noSyntax = false, stdinPaths = false, allowRe = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') jsonOut = true;
  else if (a === '--no-syntax') noSyntax = true;
  else if (a === '--stdin-paths') stdinPaths = true;
  else if (a === '--allow') { allowRe = new RegExp(argv[++i] || ''); }
  else if (a === '--help' || a === '-h') { console.log('用法: node verify-after-write.mjs <path>... [--json] [--allow <regex>] [--no-syntax] | --stdin-paths'); process.exit(0); }
  else paths.push(a);
}

let deny;
try { deny = loadDenylist(); }
catch (e) { console.error('[VAW] 配置加载失败: ' + e.message); process.exit(2); }

if (stdinPaths) {
  const data = readFileSync(0, 'utf8');
  for (const line of data.split(/\r?\n/)) if (line.trim()) paths.push(line.trim());
}
if (paths.length === 0) {
  console.error('[VAW] 用法: node orchestrator/verify-after-write.mjs <path>... [--json] [--allow <regex>] [--no-syntax] | --stdin-paths');
  process.exit(2);
}

const files = [];
let bad = 0;
for (const p of paths) {
  const problems = scanFile(p, { allow: allowRe, deny, noSyntax });
  const ok = problems.length === 0;
  if (!ok) bad++;
  files.push({ path: p, ok, problems });
  if (!jsonOut) {
    if (ok) console.log('[VAW] OK ' + p);
    else for (const pr of problems) console.log('[VAW][ALARM] ' + p + ':' + pr.line + ' ' + pr.rule + ' :: ' + pr.snippet);
  }
}
if (jsonOut) {
  console.log(JSON.stringify({ ok: bad === 0, files }, null, 2));
} else {
  console.log('[VAW] -- 检查 ' + files.length + ' 文件, 问题 ' + bad + ' --');
}
process.exit(bad > 0 ? 1 : 0);
}
