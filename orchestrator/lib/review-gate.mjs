// review-gate.mjs - 审查闸策略引擎（吸收自 openqodex，Apache-2.0）
//
// 吸收原则：只取机制、不搬代码。上游的要点是「独立审查者 + 推送前本地检查与 CI 双模 +
// 触发方式与配置解耦、自托管无自有服务器」。本模块只实现策略层：
//   - 策略（policy）与触发（trigger: manual / pre-push / ci）分离：同一套判据，不同触发只决定跑哪些检查；
//   - findings 来自 review-prep 产出的行级契约（见 lib/review-prep.mjs validateFinding），支持去重；
//   - 判定：block / warn / pass，按 severity 阈值与路径白名单；
//   - 确定性检查：diff 新增行密钥扫描（不依赖任何外部服务）。
// 审查内容本身仍由 Kilo CV / V2 审查环负责（第 1 条），本闸只做「收口判定」，不重复审。
import { existsSync, readFileSync } from 'node:fs';
import { validateFinding } from './review-prep.mjs';
import { globToRegExp } from './worktree-hygiene.mjs';

export const GATE_TRIGGERS = ['manual', 'pre-push', 'ci'];
export const VERDICTS = ['pass', 'warn', 'block'];

export const DEFAULT_GATE_POLICY = {
  enabled: true,
  mode: 'warn', // warn | block（默认 warn：先报告模式，与「一周 report-only」纪律一致）
  blockSeverities: ['blocker'],
  maxMajor: null, // 数字则超过即 block
  allowPaths: [], // 命中这些 glob 的 finding 不阻断（仍记录）
  requireEvidence: true,
  triggers: {
    manual: { enabled: true, checks: ['findings'] },
    'pre-push': { enabled: false, checks: ['secrets', 'findings'] },
    ci: { enabled: true, checks: ['secrets', 'findings'] },
  },
  secretPatterns: [
    'sk-[A-Za-z0-9]{20,}',
    'ghp_[A-Za-z0-9]{20,}',
    'AKIA[0-9A-Z]{16}',
    'xox[baprs]-[A-Za-z0-9-]{10,}',
  ],
};

/** 合并策略：文件覆盖默认；未知顶层键拒绝（fail-closed，防止拼错键静默失效） */
export function loadPolicy(doc) {
  if (doc == null) return { ...DEFAULT_GATE_POLICY };
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error('policy 必须是对象');
  const known = new Set(Object.keys(DEFAULT_GATE_POLICY));
  for (const k of Object.keys(doc)) if (!known.has(k)) throw new Error('policy 未知键: ' + k);
  const merged = { ...DEFAULT_GATE_POLICY, ...doc };
  merged.triggers = { ...DEFAULT_GATE_POLICY.triggers, ...(doc.triggers || {}) };
  for (const t of Object.keys(merged.triggers)) {
    if (!GATE_TRIGGERS.includes(t)) throw new Error('policy 未知 trigger: ' + t);
  }
  if (!VERDICTS.includes(merged.mode)) throw new Error('policy.mode 必须是 pass|warn|block');
  return merged;
}

/** 该触发要跑哪些检查（触发与配置解耦的核心） */
export function decideChecks(policy, trigger) {
  if (!GATE_TRIGGERS.includes(trigger)) throw new Error('未知触发: ' + trigger);
  const t = policy.triggers?.[trigger] || {};
  return { run: policy.enabled !== false && t.enabled !== false, checks: Array.isArray(t.checks) ? t.checks : [] };
}

/**
 * 解析 findings 文本：JSONL 每行一个 finding，或单行 `NO-FINDINGS`。
 * @returns {{findings: object[], errors: string[]}}
 */
export function parseFindings(text) {
  const findings = [];
  const errors = [];
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line === 'NO-FINDINGS') return;
    // 容错：从整行中抠出第一个 JSON 对象（Kilo 输出常带前缀说明）
    const start = line.indexOf('{');
    const end = line.lastIndexOf('}');
    if (start < 0 || end <= start) { errors.push('第 ' + (i + 1) + ' 行不是 JSON finding: ' + line.slice(0, 60)); return; }
    let obj;
    try { obj = JSON.parse(line.slice(start, end + 1)); } catch (e) { errors.push('第 ' + (i + 1) + ' 行 JSON 解析失败: ' + e.message); return; }
    findings.push(obj);
  });
  return { findings, errors };
}

/** 去重：file:line:title 相同视为同一条（多包/多子代理重复上报时） */
export function dedupeFindings(findings) {
  const seen = new Set();
  const out = [];
  for (const f of findings) {
    const k = String(f.file || '') + ':' + String(f.line || '') + ':' + String(f.title || '');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

function pathAllowed(path, globs) {
  if (!globs || globs.length === 0) return false;
  const norm = String(path || '').replace(/\\/g, '/');
  for (const g of globs) {
    if (globToRegExp(String(g)).test(norm)) return true;
  }
  return false;
}

/**
 * 判定 findings。
 * @returns {{verdict, mode, counts, blocked: object[], invalid: object[], reasons: string[]}}
 */
export function evaluateFindings(findings, policy = DEFAULT_GATE_POLICY) {
  const mode = policy.mode || 'warn';
  const counts = { blocker: 0, major: 0, minor: 0, info: 0 };
  const blocked = [];
  const invalid = [];
  const reasons = [];
  for (const f of findings) {
    const v = validateFinding(f);
    if (!v.ok || (policy.requireEvidence && !f.evidence)) {
      invalid.push({ finding: f, errors: v.ok ? ['缺 evidence'] : v.errors });
      continue;
    }
    counts[f.severity] = (counts[f.severity] || 0) + 1;
    if (pathAllowed(f.file, policy.allowPaths)) continue;
    if ((policy.blockSeverities || []).includes(f.severity)) blocked.push(f);
  }
  if (policy.maxMajor != null && counts.major > policy.maxMajor) {
    reasons.push('major 超限: ' + counts.major + ' > ' + policy.maxMajor);
  }
  if (invalid.length) reasons.push('无效 finding ' + invalid.length + ' 条（缺字段/缺证据）');
  const hardBlock = mode === 'block' && (blocked.length > 0 || invalid.length > 0 ||
    (policy.maxMajor != null && counts.major > policy.maxMajor));
  const verdict = hardBlock ? 'block' : (blocked.length > 0 || invalid.length > 0 ? 'warn' : 'pass');
  if (verdict === 'warn' && mode === 'warn') reasons.push('warn 模式：不阻断，但需人工过目');
  return { verdict, mode, counts, blocked, invalid, reasons };
}

/** diff 新增行密钥扫描：返回 [{file, line, pattern}] */
export function scanSecrets(diffText, patterns = DEFAULT_GATE_POLICY.secretPatterns) {
  const hits = [];
  let file = null;
  let lineNo = 0;
  for (const raw of String(diffText || '').split(/\r?\n/)) {
    const m = raw.match(/^\+\+\+ b\/(.+)$/);
    if (m) { file = m[1]; continue; }
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (h) { lineNo = Number(h[1]); continue; }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      for (const p of patterns) {
        if (new RegExp(p).test(raw)) hits.push({ file, line: lineNo, pattern: p });
      }
      lineNo++;
    } else if (!raw.startsWith('-')) {
      lineNo++;
    }
  }
  return hits;
}

export function renderVerdict(result, extra = {}) {
  const lines = ['REVIEW-GATE VERDICT: ' + String(result.verdict).toUpperCase() + ' (mode=' + result.mode + ')'];
  lines.push('counts: blocker=' + result.counts.blocker + ' major=' + result.counts.major +
    ' minor=' + result.counts.minor + ' info=' + result.counts.info);
  if (extra.secretHits) lines.push('secret-hits: ' + extra.secretHits);
  for (const r of result.reasons) lines.push('reason: ' + r);
  for (const f of result.blocked) lines.push('blocked: ' + f.file + ':' + f.line + ' [' + f.severity + '] ' + (f.title || ''));
  for (const f of result.invalid) lines.push('invalid: ' + (f.finding?.file || '?') + ':' + (f.finding?.line || '?') + ' ' + f.errors.join('; '));
  return lines.join('\n') + '\n';
}

/** 读取 findings 文件（不存在返回 null） */
export function readFindingsFile(path) {
  if (!path || !existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}
