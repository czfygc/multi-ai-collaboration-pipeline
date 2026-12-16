#!/usr/bin/env node
// review-gate.mjs - 审查闸 CLI（触发方式与配置解耦；机制吸收自 openqodex，Apache-2.0）
//
// 用法：
//   node orchestrator/review-gate.mjs --findings <文件> [--policy orchestrator/config/review-gate.json]
//        [--trigger manual|pre-push|ci] [--mode warn|block] [--diff-from <ref> --diff-to <ref>] [--json] [--out <文件>]
//   node orchestrator/review-gate.mjs --install-hook [--policy <文件>]     # 可选：装 .git/hooks/pre-push
//   node orchestrator/review-gate.mjs --remove-hook
//
// 退出码：0 pass/warn（warn 不阻断），1 block，2 参数/配置错误。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, unlinkSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_GATE_POLICY, loadPolicy, decideChecks, parseFindings, dedupeFindings,
  evaluateFindings, scanSecrets, renderVerdict, readFindingsFile,
} from './lib/review-gate.mjs';

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const i = argv.findIndex((a) => a === name || a.startsWith(name + '='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : argv[i + 1];
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log('用法: node orchestrator/review-gate.mjs --findings <文件> [--trigger manual|pre-push|ci] [--mode warn|block] [--policy <json>] [--diff-from <ref> --diff-to <ref>] [--json] [--out <文件>]');
  console.log('      node orchestrator/review-gate.mjs --install-hook | --remove-hook');
  process.exit(0);
}

const policyPath = flagValue('--policy') || 'orchestrator/config/review-gate.json';
let policy;
try {
  policy = loadPolicy(existsSync(policyPath) ? JSON.parse(readFileSync(policyPath, 'utf8')) : null);
} catch (e) {
  console.error('[review-gate] 策略加载失败: ' + e.message);
  process.exit(2);
}
const modeOverride = flagValue('--mode');
if (modeOverride) {
  if (!['warn', 'block'].includes(modeOverride)) { console.error('[review-gate] --mode 必须是 warn|block'); process.exit(2); }
  policy = { ...policy, mode: modeOverride };
}

const hookPath = join('.git', 'hooks', 'pre-push');
if (argv.includes('--install-hook')) {
  if (!existsSync('.git/hooks')) { console.error('[review-gate] 找不到 .git/hooks（不在仓库根？）'); process.exit(2); }
  const content = ['#!/bin/sh', '# T-676: 推送前审查闸（触发与配置解耦；策略见 ' + policyPath + '）',
    'node orchestrator/review-gate.mjs --trigger pre-push', ''].join('\n');
  writeFileSync(hookPath, content, 'utf8');
  try { chmodSync(hookPath, 0o755); } catch { /* Windows 忽略 */ }
  console.log('[review-gate] 已安装 pre-push 钩子: ' + hookPath);
  process.exit(0);
}
if (argv.includes('--remove-hook')) {
  if (existsSync(hookPath)) { unlinkSync(hookPath); console.log('[review-gate] 已移除 pre-push 钩子'); }
  else console.log('[review-gate] 没有 pre-push 钩子');
  process.exit(0);
}

const trigger = flagValue('--trigger') || 'manual';
let decided;
try { decided = decideChecks(policy, trigger); } catch (e) { console.error('[review-gate] ' + e.message); process.exit(2); }
if (!decided.run) {
  console.log('[review-gate] trigger=' + trigger + ' 未启用（策略 ' + policyPath + '），跳过');
  process.exit(0);
}

// 可选：对真实 diff 做确定性密钥扫描
let secretHits = [];
const diffFrom = flagValue('--diff-from');
const diffTo = flagValue('--diff-to') || 'HEAD';
if (decided.checks.includes('secrets') && diffFrom) {
  try {
    const diff = execFileSync('git', ['diff', diffFrom + '...' + diffTo], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    secretHits = scanSecrets(diff, policy.secretPatterns);
  } catch (e) {
    console.error('[review-gate] git diff 失败: ' + (e.stderr || e.message));
    process.exit(2);
  }
}

// findings：--findings 文件；pre-push 触发时若未给，读默认位置（存在才用）
let findingsText = readFindingsFile(flagValue('--findings'));
if (findingsText == null && trigger === 'pre-push' && existsSync(join('tmp', 'review-findings.jsonl'))) {
  findingsText = readFindingsFile(join('tmp', 'review-findings.jsonl'));
}

let result;
if (decided.checks.includes('findings') && findingsText != null) {
  const parsed = parseFindings(findingsText);
  const findings = dedupeFindings(parsed.findings);
  result = evaluateFindings(findings, policy);
  if (parsed.errors.length) result.reasons.push('解析错误 ' + parsed.errors.length + ' 行（见 --json）');
  result.parseErrors = parsed.errors;
} else {
  result = evaluateFindings([], policy);
  result.reasons.push('无 findings 输入（只跑了确定性检查）');
}

if (secretHits.length) {
  result.verdict = policy.mode === 'block' ? 'block' : 'warn';
  result.reasons.push('密钥扫描命中 ' + secretHits.length + ' 处新增行');
}

const text = renderVerdict(result, { secretHits: secretHits.length });
const outFile = flagValue('--out');
if (outFile) writeFileSync(outFile, text, 'utf8');
if (argv.includes('--json')) {
  console.log(JSON.stringify({ ...result, secretHits, trigger, checks: decided.checks }, null, 2));
} else {
  process.stdout.write(text);
  for (const h of secretHits.slice(0, 5)) console.log('secret: ' + h.file + ':' + h.line + ' (' + h.pattern + ')');
  console.log('[review-gate] trigger=' + trigger + ' checks=' + decided.checks.join(',') + (outFile ? ' out=' + outFile : ''));
}
process.exit(result.verdict === 'block' ? 1 : 0);
