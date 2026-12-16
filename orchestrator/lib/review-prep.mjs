// review-prep.mjs - 确定性审查预扫（吸收自 alibaba/open-code-review，Apache-2.0）
//
// 吸收原则：只取机制、不搬代码。上游 internal/agent/grouping.go、internal/config/rules/system_rules.go
// 的核心思想用本仓语言重写：
//   ① 确定性文件选择：只审真正有意义的变更（过滤锁文件/生成物/二进制/大文件）；
//   ② 智能分组（bundle）：语义相关文件合成一个审查单元，每单元独立上下文、可并发；
//      小改动集合直接打包，单包受 maxFilesPerBundle 与字符预算两道阀门约束（超限降级为逐文件组）；
//   ③ 细粒度规则匹配：路径 glob → 规则文本，分层 first-match-wins；merge_system_rule 时
//      系统规则（强制）与用户规则合并而非替换；规则配置规范化后取 sha256 进 manifest（可复现）；
//   ④ 行级 finding 契约：file + line/endLine + severity + rule + evidence 锚点，供 V2 审查环/Kilo CV 汇总。
//
// 本模块纯函数优先（不碰 git、不写盘），CLI 在 orchestrator/review-prep.mjs。
import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { globToRegExp } from './worktree-hygiene.mjs';

export const SEVERITIES = ['blocker', 'major', 'minor', 'info'];

// 默认预扫配置：阈值对齐上游 grouping 的语义（maxFilesPerGroup=10、小改动集合打包、
// token 预算超限降级为逐文件），数值按本仓规模收敛，全部可经 --config 覆盖。
export const DEFAULT_PREP_CONFIG = {
  maxFilesPerBundle: 10,
  bundleLineThreshold: 400, // 变更行数 <= 此值的小改动集合直接打包
  smallChangeSetMaxFiles: 12, // 文件数 <= 此值且行数未超阈值才走「小改动集合」
  maxBundleChars: 60000, // 单包 prompt 字符预算（token 预算的保守近似）
  maxFileChangedLines: 3000, // 单文件变更行超过此值：独占一组并标注（防止淹没同组文件）
  excludePatterns: [
    '**/node_modules/**',
    '**/.venv/**',
    '**/__pycache__/**',
    '**/dist/**',
    '**/build/**',
    '**/*.lock',
    '**/package-lock.json',
    '**/pnpm-lock.yaml',
    '**/yarn.lock',
    '**/*.min.js',
    '**/*.min.css',
    '**/*.map',
    '**/*.png', '**/*.jpg', '**/*.jpeg', '**/*.gif', '**/*.ico',
    '**/*.pdf', '**/*.zip', '**/*.gz', '**/*.woff', '**/*.woff2', '**/*.ttf',
  ],
  // 内容标记：命中即视为生成物（只对文本文件生效）
  generatedMarkers: ['Code generated', 'DO NOT EDIT', 'auto-generated', '@generated'],
};

/** 规范化路径：统一正斜杠、去掉 ./ 前缀 */
export function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/** 解析 `git diff --name-status -M` 输出 → [{status, path, oldPath}] */
export function parseNameStatus(text) {
  const entries = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('\t');
    const status = parts[0];
    if (status.startsWith('R') || status.startsWith('C')) {
      // R100\told\tnew
      entries.push({ status: status[0], oldPath: normalizePath(parts[1]), path: normalizePath(parts[2]) });
    } else {
      entries.push({ status: status[0], path: normalizePath(parts[1]) });
    }
  }
  return entries;
}

/** 解析 `git diff --numstat` 输出 → Map<path, {added, deleted}>（二进制记 0/0 + binary 标记） */
export function parseNumstat(text) {
  const map = new Map();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [a, d, ...rest] = parts;
    let path = rest[rest.length - 1]; // rename 时可能是 "old => new"
    if (path.includes(' => ')) path = path.split(' => ').pop();
    path = normalizePath(path);
    const binary = a === '-' || d === '-';
    map.set(path, { added: binary ? 0 : Number(a), deleted: binary ? 0 : Number(d), binary });
  }
  return map;
}

function matchAnyGlob(path, globs) {
  const norm = normalizePath(path).toLowerCase();
  for (const g of globs || []) {
    if (globToRegExp(String(g).toLowerCase()).test(norm)) return g;
  }
  return null;
}

/**
 * 确定性文件选择：过滤删除/锁文件/生成物/二进制/超大文件。
 * @param {Array<{status,path}>} entries parseNameStatus 的结果
 * @param {Map<string,{added,deleted,binary}>} numstat parseNumstat 的结果
 * @param {object} config
 * @param {{root?:string}} opts root 给出时额外做生成物内容标记检查（读文件头 ≤8KB）
 * @returns {{selected: Array<{path,changedLines,status}>, filtered: Array<{path,reason}>}}
 */
export function selectChangedFiles(entries, numstat = new Map(), config = DEFAULT_PREP_CONFIG, opts = {}) {
  const selected = [];
  const filtered = [];
  for (const e of entries) {
    const path = e.path;
    if (e.status === 'D') { filtered.push({ path, reason: 'deleted' }); continue; }
    const st = numstat.get(path) || { added: 0, deleted: 0, binary: false };
    if (st.binary) { filtered.push({ path, reason: 'binary' }); continue; }
    const excludedBy = matchAnyGlob(path, config.excludePatterns);
    if (excludedBy) { filtered.push({ path, reason: 'exclude:' + excludedBy }); continue; }
    if (opts.root && config.generatedMarkers?.length && looksGenerated(join(opts.root, path), config.generatedMarkers)) {
      filtered.push({ path, reason: 'generated' });
      continue;
    }
    const changedLines = st.added + st.deleted;
    selected.push({ path, changedLines, status: e.status, oldPath: e.oldPath });
  }
  // 大于 maxFileChangedLines 的标超大（仍审，但独占一组）
  for (const s of selected) {
    if (s.changedLines > (config.maxFileChangedLines ?? 3000)) s.huge = true;
  }
  return { selected, filtered };
}

/** 读文件头（默认 8KB）判生成物标记 */
function looksGenerated(absPath, markers) {
  let head = '';
  try {
    const fd = openSync(absPath, 'r');
    try {
      const buf = Buffer.alloc(8192);
      const n = readSync(fd, buf, 0, buf.length, 0);
      head = buf.subarray(0, n).toString('utf8');
    } finally { closeSync(fd); }
  } catch { return false; }
  return markers.some((m) => head.includes(m));
}

/**
 * 智能分组：相关文件合成审查单元。
 * 规则（确定性，不调 LLM）：
 *   - 小改动集合（文件数 <= smallChangeSetMaxFiles 且总行数 <= bundleLineThreshold）→ 单包；
 *   - 否则按「目录 + 扩展族」聚合，同 stem 的源文件与测试凑一组（foo.mjs 与 foo.test.mjs）；
 *   - 每包最多 maxFilesPerBundle 个文件；字符预算超限则降级拆包；
 *   - 超大文件独占一组。
 * @returns {Array<{label, files: string[], reason}>}
 */
export function bundleFiles(selected, config = DEFAULT_PREP_CONFIG, opts = {}) {
  const maxFiles = config.maxFilesPerBundle ?? 10;
  const totalLines = selected.reduce((s, f) => s + (f.changedLines || 0), 0);
  if (selected.length === 0) return [];
  if (selected.length <= 1) {
    return [{ label: selected[0].path, files: [selected[0].path], reason: 'single' }];
  }
  if (selected.length <= (config.smallChangeSetMaxFiles ?? 12) && totalLines <= (config.bundleLineThreshold ?? 400)) {
    const bundles = [];
    for (let i = 0; i < selected.length; i += maxFiles) {
      const slice = selected.slice(i, i + maxFiles);
      bundles.push({ label: 'small change set', files: slice.map((f) => f.path), reason: 'small-change-set' });
    }
    return enforceCharBudget(bundles, selected, config, opts);
  }
  // 正常分组：先按 basename stem 配对（源+测试），再按目录桶
  const stemGroups = new Map(); // 'x|mjs' -> [{path,isTest}]
  for (const s of selected) {
    const base = s.path.slice(s.path.lastIndexOf('/') + 1);
    const m = base.match(/^(.*?)(\.test)?\.([^./]+)$/);
    if (!m) continue;
    const key = m[1] + '|' + m[3];
    if (!stemGroups.has(key)) stemGroups.set(key, []);
    stemGroups.get(key).push({ path: s.path, isTest: Boolean(m[2]) });
  }
  const paired = new Map(); // path -> pairKey
  for (const [key, files] of stemGroups) {
    const tests = files.filter((f) => f.isTest);
    const sources = files.filter((f) => !f.isTest);
    // 仅当恰好一个源文件且有测试时配对，避免 index.mjs 遍地同名误并
    if (tests.length > 0 && sources.length === 1) {
      for (const f of files) paired.set(f.path, key);
    }
  }
  const dirBuckets = new Map();
  const singles = [];
  for (const s of selected) {
    if (s.huge) { singles.push([s.path]); continue; }
    const pairKey = paired.get(s.path);
    if (pairKey) {
      const bk = 'pair:' + pairKey;
      if (!dirBuckets.has(bk)) dirBuckets.set(bk, []);
      dirBuckets.get(bk).push(s.path);
      continue;
    }
    const dir = s.path.includes('/') ? s.path.slice(0, s.path.lastIndexOf('/')) : '.';
    const ext = (s.path.match(/\.([^./]+)$/) || [])[1] || 'noext';
    const family = ['.mjs', '.js', '.cjs', '.ts', '.tsx', '.jsx'].includes('.' + ext) ? 'js'
      : ['.md'].includes('.' + ext) ? 'md'
        : ['.json', '.yaml', '.yml'].includes('.' + ext) ? 'data' : ext;
    const bk = dir + '|' + family;
    if (!dirBuckets.has(bk)) dirBuckets.set(bk, []);
    dirBuckets.get(bk).push(s.path);
  }
  const bundles = [];
  for (const [bk, files] of dirBuckets) {
    for (let i = 0; i < files.length; i += maxFiles) {
      bundles.push({ label: bk.replace('|', '/') + (files.length > maxFiles ? '#' + (i / maxFiles + 1) : ''), files: files.slice(i, i + maxFiles), reason: 'directory-family' });
    }
  }
  for (const s of singles) bundles.push({ label: s[0] + ' (huge)', files: s, reason: 'huge-file' });
  return enforceCharBudget(bundles, selected, config, opts);
}

function enforceCharBudget(bundles, selected, config, opts) {
  const budget = opts.charBudget ?? config.maxBundleChars ?? 60000;
  const churn = new Map(selected.map((s) => [s.path, s.changedLines || 0]));
  const out = [];
  for (const b of bundles) {
    const estimate = b.files.reduce((s, f) => s + 400 + churn.get(f) * 40, 0); // 固定开销 + 每行约 40 字符
    if (estimate <= budget || b.files.length === 1) { out.push(b); continue; }
    // 超预算：拆成逐文件组（与上游「降级为 per-file groups」同一语义）
    for (const f of b.files) out.push({ label: f, files: [f], reason: 'char-budget-split' });
  }
  return out;
}

/** 花括号展开：`src/{a,b}/*.js` → ['src/a/*.js','src/b/*.js']（不嵌套） */
export function expandBraces(pattern) {
  const p = String(pattern || '');
  const m = p.match(/\{([^{}]+)\}/);
  if (!m) return [p];
  return m[1].split(',').flatMap((alt) => expandBraces(p.slice(0, m.index) + alt.trim() + p.slice(m.index + m[0].length)));
}

/** 规则文档结构：{ layers?: ['custom','project','global'], system?: [entries], project?: [entries] } 或兼容 { rules: [...] } */
function ruleLayers(rulesDoc) {
  if (Array.isArray(rulesDoc?.rules)) return [{ name: 'project', entries: rulesDoc.rules }];
  const layers = [];
  for (const name of rulesDoc?.layers || ['custom', 'project', 'global']) {
    if (Array.isArray(rulesDoc?.[name])) layers.push({ name, entries: rulesDoc[name] });
  }
  if (Array.isArray(rulesDoc?.system)) layers.push({ name: 'system', entries: rulesDoc.system });
  return layers;
}

function matchEntries(entries, path) {
  const lower = normalizePath(path).toLowerCase();
  for (const entry of entries || []) {
    if (!entry || (entry.rule === '' && !entry.merge_system_rule)) continue;
    for (const p of expandBraces(entry.path)) {
      if (globToRegExp(String(p).toLowerCase()).test(lower)) return entry;
    }
  }
  return null;
}

/**
 * 路径 → 规则文本。用户层 first-match-wins（custom > project > global，与上游一致）；
 * 系统层为强制基线：全部命中条目合并（本仓适配——上游系统规则按语言各一，我们允许
 * 通用基线 + 语言规则同时命中），merge_system_rule=true 时系统规则与用户规则合并。
 * @returns {{text, source, pattern}}
 */
export function resolveRuleForPath(rulesDoc, path) {
  const layers = ruleLayers(rulesDoc);
  const system = layers.find((l) => l.name === 'system');
  const systemText = system ? allMatchingRules(system.entries, path) : '';
  for (const layer of layers) {
    if (layer.name === 'system') continue;
    const entry = matchEntries(layer.entries, path);
    if (!entry) continue;
    if (entry.merge_system_rule) {
      const merged = mergeRules(systemText, entry.rule || '');
      return { text: merged, source: layer.name, pattern: entry.path };
    }
    return { text: entry.rule || '', source: layer.name, pattern: entry.path };
  }
  if (systemText) {
    const first = matchEntries(system.entries, path);
    return { text: systemText, source: 'system', pattern: first ? first.path : null };
  }
  return { text: '', source: null, pattern: null };
}

function allMatchingRules(entries, path) {
  const lower = normalizePath(path).toLowerCase();
  const texts = [];
  for (const entry of entries || []) {
    if (!entry || !entry.rule) continue;
    for (const p of expandBraces(entry.path)) {
      if (globToRegExp(String(p).toLowerCase()).test(lower)) { texts.push(entry.rule); break; }
    }
  }
  return texts.join('\n\n');
}

/** 系统规则 + 用户规则合并（顺序与上游一致：系统在前、用户在后） */
export function mergeRules(systemRule, userRule) {
  if (!systemRule) return userRule;
  if (!userRule) return systemRule;
  return '## System-Specific Rules (Mandatory)\n\n' + systemRule +
    '\n\n---\n\n## User-Specific Rules (Mandatory)\n\n' + userRule;
}

/** 规则配置规范化 + sha256（对齐上游 CanonicalConfig：字段带层标签，顺序不排序，first-match-wins） */
export function canonicalRuleConfig(rulesDoc) {
  const fields = [];
  for (const layer of ruleLayers(rulesDoc)) {
    for (const e of layer.entries || []) {
      fields.push('layer', layer.name, 'path', String(e.path || ''), 'rule', String(e.rule || ''), 'merge', e.merge_system_rule ? '1' : '0');
    }
  }
  const joined = fields.map((f) => f.length + ':' + f).join('|');
  const sha256 = createHash('sha256').update(joined, 'utf8').digest('hex');
  return { fields, sha256 };
}

/**
 * 汇总预扫清单：文件选择 + 分组 + 每包规则解析。
 * @param {{from:string,to:string,entries:Array,numstat:Map,config?:object,rulesDoc?:object}} input
 */
export function buildPrepManifest({ from, to, entries, numstat, config = DEFAULT_PREP_CONFIG, rulesDoc = null, root = null }) {
  const { selected, filtered } = selectChangedFiles(entries, numstat, config, root ? { root } : {});
  const bundles = bundleFiles(selected, config);
  const rules = rulesDoc ? canonicalRuleConfig(rulesDoc) : null;
  const bundleInfo = bundles.map((b, i) => {
    const perFile = b.files.map((f) => {
      const r = rulesDoc ? resolveRuleForPath(rulesDoc, f) : { text: '', source: null, pattern: null };
      const s = selected.find((x) => x.path === f);
      return { path: f, changedLines: s?.changedLines || 0, ruleSource: r.source, rulePattern: r.pattern, ruleText: r.text };
    });
    return {
      index: i + 1,
      label: b.label,
      reason: b.reason,
      files: perFile,
      changedLines: perFile.reduce((s, f) => s + f.changedLines, 0),
    };
  });
  return {
    schema: 'review-prep/v1',
    from,
    to,
    generatedAt: new Date().toISOString(),
    config,
    ruleConfigSha256: rules?.sha256 || null,
    stats: {
      changed: entries.length,
      selected: selected.length,
      filtered: filtered.length,
      bundles: bundleInfo.length,
      changedLines: selected.reduce((s, f) => s + (f.changedLines || 0), 0),
    },
    filtered,
    bundles: bundleInfo,
  };
}

/** 渲染单包的审查 prompt（Markdown，可直接交给 Kilo CV / 子代理） */
export function renderBundleMarkdown(manifest, bundle) {
  const lines = [];
  lines.push('# Review bundle ' + bundle.index + '/' + manifest.bundles.length + '：' + bundle.label);
  lines.push('');
  lines.push('- 区间：`' + manifest.from + '...' + manifest.to + '`（三点 diff，对 merge-base 比较）');
  lines.push('- 分组理由：' + bundle.reason + '；文件数 ' + bundle.files.length + '；变更行 ' + bundle.changedLines);
  lines.push('- 规则配置 sha256：`' + (manifest.ruleConfigSha256 || '-').slice(0, 16) + '…`');
  lines.push('');
  lines.push('## 待审文件与匹配规则');
  for (const f of bundle.files) {
    lines.push('');
    lines.push('### `' + f.path + '`（变更行 ' + f.changedLines + (f.ruleSource ? '；规则来源 ' + f.ruleSource + '：' + f.rulePattern : '') + '）');
    if (f.ruleText) lines.push('', f.ruleText);
  }
  lines.push('');
  lines.push('## 审查要求');
  lines.push('1. 先跑 `git diff ' + manifest.from + '...' + manifest.to + ' -- ' + bundle.files.map((f) => '`' + f.path + '`').join(' ') + '` 读真实 diff。');
  lines.push('2. 逐文件/逐 hunk 报告：违反规则处、逻辑缺陷、安全隐患；每条须引用文件 + 行号 + 规则或证据锚。');
  lines.push('3. 上报前先自我反驳（refuter-per-finding）：能合理解释/反例成立 → 降级或撤回，不凑数。');
  lines.push('4. 单锚（只有印象/只有一句话）不得升级为 blocker；blocker 需 ≥2 个独立锚（文件/命令）。');
  lines.push('5. 输出行级 finding（每行一个 JSON）：');
  lines.push('   `{"file":"...","line":1,"endLine":2,"severity":"blocker|major|minor|info","rule":"rule-id 或 spec/standards/smell","title":"...","detail":"...","evidence":"命令或 file:line 锚"}`');
  lines.push('6. 无发现时输出 `NO-FINDINGS` 并说明审过的范围。');
  return lines.join('\n') + '\n';
}

/** 校验行级 finding（供汇总器/测试用） */
export function validateFinding(f) {
  const errors = [];
  if (!f || typeof f !== 'object') return { ok: false, errors: ['finding 必须是对象'] };
  if (!f.file || typeof f.file !== 'string') errors.push('file 必填（字符串）');
  if (!Number.isInteger(f.line) || f.line < 1) errors.push('line 必填（>=1 的整数）');
  if (f.endLine !== undefined && (!Number.isInteger(f.endLine) || f.endLine < f.line)) errors.push('endLine 若给出须为 >= line 的整数');
  if (!SEVERITIES.includes(f.severity)) errors.push('severity 必须是 ' + SEVERITIES.join('|'));
  if (!f.title || typeof f.title !== 'string') errors.push('title 必填（字符串）');
  if (!f.evidence || typeof f.evidence !== 'string') errors.push('evidence 必填（命令或 file:line 锚）');
  return { ok: errors.length === 0, errors };
}
