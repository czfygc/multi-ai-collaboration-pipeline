// orchestrator/lib/asset-index.mjs —— TITAN 资产按需加载（progressive disclosure）核心
//
// T-271。设计见 design-specs/on-demand-asset-loading-20261103.md。
//
// 目的：把四类资产（台账 / 技能 / 知识库笔记 / 工具脚本）提炼成可检索的摘要索引，
// 让 agent「先搜后取」而不是「全量读入」。台账 484 KB + 技能 253 KB + 工具 1.17 MB
// 合计约 48 万 token，真实开工只需要其中几条。
//
// 红线（设计文档 §8）：
//   1. 摘要不是第二真相源 —— 每条必须带 ref 指回原文 + sourceSha256 + generatedAt，
//      需要「当前状态」时必须回原文核对。
//   2. 零新依赖（只用 node:fs / node:path / node:crypto），不调模型、不用向量库。
//   3. 索引本身也不该全量塞进上下文 —— 它是给 search 用的，不是给 read 用的。
//
// 确定性：同样的源文件 → 同样的索引（除 generatedAt 外），便于幂等测试。

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, basename, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { beijingTimestamp } from './beijing-time.mjs';
import { parseFrontmatterMeta } from './frontmatter.mjs';
import { stableStringify } from './stable-stringify.mjs';

export const SCHEMA_VERSION = 1;
export const ALL_KINDS = Object.freeze(['ledger', 'skill', 'note', 'tool']);

const SUMMARY_MAX = 200;
const MIN_SUMMARY = 40;

// 中文停用词极少，主要过滤英文噪声词与标点碎片
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are',
  'be', 'by', 'as', 'at', 'it', 'this', 'that', 'from', 'not', 'no', 'do', 'does',
  'mjs', 'js', 'json', 'md', 'node', 'orchestrator', 'lib', 'test',
]);

export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 北京时间的 ISO 字符串（+08:00），不依赖本地时区（与 lib/beijing-time.mjs 同口径；2026-11-18 合并消重，原本地实现跨日会错误地不 +1 天） */
export const nowBeijing = (at) => beijingTimestamp(at);

// ---------------------------------------------------------------- 分词

/** 英文按词切；中文按二元组切（无空格语言，bigram 是零依赖下最稳的办法） */
export function tokenize(text) {
  if (!text) return [];
  const out = new Set();
  const lower = String(text).toLowerCase();
  for (const w of lower.split(/[^a-z0-9\u4e00-\u9fff_.-]+/u)) {
    if (!w) continue;
    if (/[\u4e00-\u9fff]/.test(w)) {
      // 中文串：整串 + 所有 bigram
      if (w.length >= 2) {
        for (let i = 0; i + 1 < w.length; i++) out.add(w.slice(i, i + 2));
      }
      if (w.length <= 8) out.add(w);
    } else if (w.length >= 2 && !STOPWORDS.has(w)) {
      out.add(w);
    }
  }
  return [...out];
}

// ---------------------------------------------------------------- 摘要提炼

const SENTENCE_END = /[。！？；\n]/;

/** 取第一段有意义的文字，截断到 SUMMARY_MAX */
function firstMeaningful(text) {
  const cleaned = String(text || '')
    .replace(/\r/g, '')
    .replace(/^\s*#+\s*/gm, '')
    .trim();
  if (!cleaned) return '';
  // 按句末切，累积到够长为止
  const parts = cleaned.split(SENTENCE_END).map((s) => s.trim()).filter(Boolean);
  let acc = '';
  for (const p of parts) {
    acc = acc ? acc + '。' + p : p;
    if (acc.length >= MIN_SUMMARY) break;
  }
  if (!acc) acc = cleaned;
  return acc.length > SUMMARY_MAX ? acc.slice(0, SUMMARY_MAX) + '…' : acc;
}

function keywordsOf({ title, summary, extra = [] }) {
  const bag = new Set();
  for (const t of tokenize(title)) bag.add(t);
  for (const t of tokenize(summary)) bag.add(t);
  for (const e of extra) for (const t of tokenize(e)) bag.add(t);
  return [...bag].slice(0, 20);
}

// ---------------------------------------------------------------- ledger

/**
 * 台账是单文件多条目，不能按文件粒度缓存 → 每个条目单独算 sha256。
 * 关键词里额外加入 filesTop3 的 basename（文件名的检索价值极高）。
 */
export function summarizeLedgerEntry(id, entry, { generatedAt, sourceSha256 }) {
  const title = String(entry.title || id);
  const summary = firstMeaningful(entry.description || title);
  const files = Array.isArray(entry.files) ? entry.files : [];
  const filesTop3 = files.slice(0, 3);
  const evidenceKeys = entry.evidence && typeof entry.evidence === 'object' ? Object.keys(entry.evidence) : [];
  const fileNames = filesTop3.map((f) => basename(String(f).replace(/\\/g, '/')));
  return {
    id,
    kind: 'ledger',
    title,
    status: entry.status || null,
    type: entry.type || null,
    owner: entry.owner || null,
    summary,
    filesTop3,
    evidenceKeys,
    keywords: keywordsOf({ title, summary, extra: fileNames }),
    ref: 'ISSUE_REGISTRY.json#issues.' + id,
    sourceSha256: sourceSha256 || sha256(stableStringify(entry)),
    generatedAt,
  };
}

// ---------------------------------------------------------------- skill

export function summarizeSkill(repoRoot, name, { generatedAt }) {
  const rel = '.agents/skills/' + name + '/SKILL.md';
  const abs = join(repoRoot, ...rel.split('/'));
  if (!existsSync(abs)) return null;
  const raw = readFileSync(abs, 'utf8');
  const { meta } = parseFrontmatterMeta(raw);
  const title = meta.name || name;
  const desc = String(meta.description || '');
  const triggers = meta.triggers
    ? (Array.isArray(meta.triggers) ? meta.triggers : String(meta.triggers).split(',').map((s) => s.trim()))
    : [];
  // 仅用 frontmatter 生成摘要（不含 SKILL.md 正文）；正文通过 getAsset 按需加载
  const summary = firstMeaningful(desc) || title;
  return {
    id: 'skill:' + name,
    kind: 'skill',
    title,
    category: meta.category || null,
    summary,
    triggers: triggers.filter(Boolean),
    keywords: keywordsOf({ title, summary, extra: triggers }),
    ref: rel,
    sourceSha256: sha256(raw),
    generatedAt,
  };
}

// ---------------------------------------------------------------- note

export function summarizeNote(repoRoot, rel, { generatedAt }) {
  const abs = join(repoRoot, ...rel.split('/'));
  if (!existsSync(abs)) return null;
  const raw = readFileSync(abs, 'utf8');
  const firstHeading = (raw.match(/^#\s+(.+)$/m) || [])[1] || basename(rel);
  const body = raw.replace(/^#\s+.+$/m, '');
  return {
    id: 'note:' + rel,
    kind: 'note',
    title: firstHeading.trim(),
    summary: firstMeaningful(body),
    keywords: keywordsOf({ title: firstHeading, summary: firstMeaningful(body) }),
    ref: rel,
    sourceSha256: sha256(raw),
    generatedAt,
  };
}

// ---------------------------------------------------------------- tool

const WRITE_HINTS = ['--fix', '--apply', 'writeFileSync', 'appendFileSync', 'safe-write', 'copyFileSync'];

/** 取文件头注释里的第一句有效描述；同时判定读/写 */
export function summarizeTool(repoRoot, rel, { generatedAt }) {
  const abs = join(repoRoot, ...rel.split('/'));
  if (!existsSync(abs)) return null;
  let raw;
  try {
    raw = readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
  const head = raw.split(/\r?\n/).slice(0, 60).join('\n');
  const lines = head
    .split(/\r?\n/)
    .filter((l) => !/^#!/.test(l))
    .map((l) => l.replace(/^\s*(\/\*\*?|\*\/|\*)\s?/, '').trim())
    .filter(Boolean);
  const descLine = lines.find((l) => l.length >= 6 && !/^[=*\-]+$/.test(l)) || '';
  const title = basename(rel).replace(/\.mjs$/, '');
  const mode = WRITE_HINTS.some((h) => raw.includes(h)) ? 'write' : 'read';
  return {
    id: 'tool:' + rel,
    kind: 'tool',
    title,
    summary: firstMeaningful(descLine) || title,
    invoke: 'node ' + rel,
    mode,
    keywords: keywordsOf({ title, summary: descLine }),
    ref: rel,
    sourceSha256: sha256(raw),
    generatedAt,
  };
}

// ---------------------------------------------------------------- build

function listSkillNames(repoRoot) {
  const dir = join(repoRoot, '.agents', 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

function listNotes(repoRoot) {
  const out = [];
  const notesDir = join(repoRoot, 'titan-memory', 'notes');
  if (existsSync(notesDir)) {
    for (const f of readdirSync(notesDir).filter((n) => n.endsWith('.md')).sort()) {
      out.push('titan-memory/notes/' + f);
    }
  }
  const core = join(repoRoot, 'titan-memory', 'core', 'CORE.md');
  if (existsSync(core)) out.push('titan-memory/core/CORE.md');
  return out;
}

function listTools(repoRoot) {
  const out = [];
  const add = (dir, prefix) => {
    const abs = join(repoRoot, dir);
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.mjs')) out.push(prefix + e.name);
    }
  };
  add('orchestrator', 'orchestrator/');
  add(join('orchestrator', 'lib'), 'orchestrator/lib/');
  return out.sort();
}

/**
 * 构建索引。
 * @param {{repoRoot:string, kinds?:string[], prev?:object, generatedAt?:string}} opts
 * prev 提供时做增量：条目 sha256 未变则直接复用。
 */
export function buildIndex({ repoRoot, kinds = ALL_KINDS, prev = null, generatedAt }) {
  const at = generatedAt || nowBeijing();
  const want = new Set(kinds);
  const prevById = new Map();
  if (prev && Array.isArray(prev.entries)) for (const e of prev.entries) prevById.set(e.id, e);

  let reused = 0;
  let rebuilt = 0;
  const entries = [];

  const push = (entry, fingerprint) => {
    if (!entry) return;
    const old = prevById.get(entry.id);
    if (old && old.sourceSha256 === fingerprint) {
      entries.push({ ...old, generatedAt: old.generatedAt });
      reused++;
    } else {
      entries.push({ ...entry, sourceSha256: fingerprint, generatedAt: at });
      rebuilt++;
    }
  };

  if (want.has('ledger')) {
    const regPath = join(repoRoot, 'ISSUE_REGISTRY.json');
    if (existsSync(regPath)) {
      const raw = readFileSync(regPath, 'utf8');
      const reg = JSON.parse(raw);
      const issues = reg.issues && typeof reg.issues === 'object' ? reg.issues : {};
      for (const id of Object.keys(issues).sort()) {
        const fp = sha256(stableStringify(issues[id]));
        push(summarizeLedgerEntry(id, issues[id], { generatedAt: at }), fp);
      }
    }
  }

  if (want.has('skill')) {
    for (const name of listSkillNames(repoRoot)) {
      const abs = join(repoRoot, '.agents', 'skills', name, 'SKILL.md');
      const fp = sha256(readFileSync(abs, 'utf8'));
      push(summarizeSkill(repoRoot, name, { generatedAt: at }), fp);
    }
  }

  if (want.has('note')) {
    for (const rel of listNotes(repoRoot)) {
      const abs = join(repoRoot, ...rel.split('/'));
      const fp = sha256(readFileSync(abs, 'utf8'));
      push(summarizeNote(repoRoot, rel, { generatedAt: at }), fp);
    }
  }

  if (want.has('tool')) {
    for (const rel of listTools(repoRoot)) {
      const abs = join(repoRoot, ...rel.split('/'));
      let fp;
      try {
        fp = sha256(readFileSync(abs, 'utf8'));
      } catch {
        continue;
      }
      push(summarizeTool(repoRoot, rel, { generatedAt: at }), fp);
    }
  }

  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    entries,
    meta: {
      schemaVersion: SCHEMA_VERSION,
      builtAt: at,
      kinds: [...want],
      count: entries.length,
      reused,
      rebuilt,
    },
  };
}

// ---------------------------------------------------------------- verify（T-310 对比层）

/**
 * T-310：索引（orchestrator/config/asset-index.json）vs 工作树现状对比。
 * 三类漂移：stale（sourceSha256 变了）/ missing（索引有、工作树无）/ added（工作树有、索引无）。
 * 只读：不写索引文件，重建只在内存里做。
 * @returns {{ok:boolean, drift:{stale:Array,missing:Array,added:Array}, counts:object, summary:string}}
 */
export function verifyIndex({ repoRoot, index, kinds = null } = {}) {
  const entries = index && Array.isArray(index.entries) ? index.entries : [];
  const want = Array.isArray(kinds) && kinds.length
    ? kinds
    : (index && index.meta && Array.isArray(index.meta.kinds) && index.meta.kinds.length ? index.meta.kinds : ALL_KINDS);
  const fresh = buildIndex({ repoRoot, kinds: want });
  const freshById = new Map(fresh.entries.map((x) => [x.id, x]));
  const oldIds = new Set();
  const stale = [];
  const missing = [];
  for (const entry of entries) {
    oldIds.add(entry.id);
    const f = freshById.get(entry.id);
    if (!f) {
      missing.push({ id: entry.id, kind: entry.kind, ref: entry.ref });
      continue;
    }
    if (f.sourceSha256 !== entry.sourceSha256) {
      stale.push({ id: entry.id, kind: entry.kind, ref: entry.ref, before: entry.sourceSha256, after: f.sourceSha256 });
    }
  }
  const added = fresh.entries.filter((x) => !oldIds.has(x.id)).map((x) => ({ id: x.id, kind: x.kind, ref: x.ref }));
  const counts = { stale: stale.length, missing: missing.length, added: added.length, indexed: entries.length, scanned: fresh.entries.length };
  const total = stale.length + missing.length + added.length;
  return {
    ok: total === 0,
    drift: { stale, missing, added },
    counts,
    summary: total === 0
      ? '索引与工作树一致（' + counts.indexed + ' 条）'
      : '检测到 ' + total + ' 处漂移：stale ' + counts.stale + ' / missing ' + counts.missing + ' / added ' + counts.added,
  };
}

// ---------------------------------------------------------------- search

const KIND_PRIORITY = { ledger: 0, skill: 1, note: 2, tool: 3 };

/**
 * 关键词检索（BM25 极简版，无依赖、可解释）。
 * @returns {Array<{id,kind,title,summary,score,ref}>}
 */
export function searchAssets(index, { query, kinds = null, limit = 10 } = {}) {
  const entries = index && Array.isArray(index.entries) ? index.entries : [];
  const q = tokenize(query);
  if (!q.length) return [];
  const want = kinds ? new Set(Array.isArray(kinds) ? kinds : [kinds]) : null;

  const scored = [];
  for (const e of entries) {
    if (want && !want.has(e.kind)) continue;
    const inKeywords = new Set(e.keywords || []);
    const titleTokens = new Set(tokenize(e.title));
    const summaryTokens = new Set(tokenize(e.summary));
    const idTokens = new Set(tokenize(e.id));
    let score = 0;
    for (const t of q) {
      if (idTokens.has(t)) score += 1.5;
      if (titleTokens.has(t)) score += 2.0;
      if (inKeywords.has(t)) score += 1.0;
      if (summaryTokens.has(t)) score += 0.5;
    }
    if (score > 0) {
      scored.push({
        id: e.id,
        kind: e.kind,
        title: e.title,
        summary: e.summary,
        score: Math.round(score * 100) / 100,
        ref: e.ref,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const pa = KIND_PRIORITY[a.kind] ?? 9;
    const pb = KIND_PRIORITY[b.kind] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return scored.slice(0, limit);
}

/** 取单条全文元数据；同时判断索引是否已过期。
 * 对于 skill 类，若提供 repoRoot 则额外加载 SKILL.md 正文（body）实现按需加载。
 */
export function getAsset(index, { id, repoRoot } = {}) {
  const entries = index && Array.isArray(index.entries) ? index.entries : [];
  const hit = entries.find((e) => e.id === id);
  if (!hit) return null;
  let isStale = null;
  let raw = null;
  if (repoRoot && hit.kind !== 'ledger') {
    try {
      const abs = join(repoRoot, ...String(hit.ref).split('/'));
      if (existsSync(abs)) {
        raw = readFileSync(abs, 'utf8');
        isStale = sha256(raw) !== hit.sourceSha256;
      }
    } catch {
      isStale = null;
      raw = null;
    }
  }
  // skill 按需加载正文：复用上面已读内容，同一文件只读一次（T-677）
  if (repoRoot && hit.kind === 'skill' && raw !== null) {
    const { meta, body } = parseFrontmatterMeta(raw);
    return { ...hit, isStale, body: body.trim(), frontmatter: meta };
  }
  return { ...hit, isStale };
}

/** 统计：按 kind 计数与摘要压缩比 */
export function statsOf(index) {
  const entries = index && Array.isArray(index.entries) ? index.entries : [];
  const byKind = {};
  for (const k of ALL_KINDS) byKind[k] = 0;
  let summaryBytes = 0;
  for (const e of entries) {
    byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    summaryBytes += Buffer.byteLength(JSON.stringify(e), 'utf8');
  }
  return {
    total: entries.length,
    byKind,
    indexBytes: summaryBytes,
    avgEntryBytes: entries.length ? Math.round(summaryBytes / entries.length) : 0,
    builtAt: index && index.meta ? index.meta.builtAt : null,
  };
}

export default { buildIndex, verifyIndex, searchAssets, getAsset, statsOf, tokenize, sha256, nowBeijing, SCHEMA_VERSION, ALL_KINDS };
