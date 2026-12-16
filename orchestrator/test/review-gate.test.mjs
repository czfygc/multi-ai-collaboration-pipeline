// review-gate 回归：审查闸策略引擎（触发与配置解耦；机制吸收自 openqodex，Apache-2.0）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GATE_POLICY, loadPolicy, decideChecks, parseFindings, dedupeFindings,
  evaluateFindings, scanSecrets, renderVerdict,
} from '../lib/review-gate.mjs';

const blocker = { file: 'orchestrator/a.mjs', line: 3, severity: 'blocker', title: 'b', evidence: 'cmd' };
const info = { file: 'orchestrator/b.mjs', line: 7, severity: 'info', title: 'i', evidence: 'cmd' };

test('loadPolicy：默认/合并/未知键与坏值 fail-closed', () => {
  assert.equal(loadPolicy(null).mode, 'warn');
  const p = loadPolicy({ mode: 'block', triggers: { ci: { enabled: false } } });
  assert.equal(p.mode, 'block');
  assert.equal(p.triggers.ci.enabled, false);
  assert.equal(p.triggers.manual.enabled, true, '未覆盖的 trigger 保留默认');
  assert.throws(() => loadPolicy({ mod: 'block' }), /未知键/);
  assert.throws(() => loadPolicy({ mode: 'nope' }), /mode/);
  assert.throws(() => loadPolicy({ triggers: { deploy: {} } }), /trigger/);
});

test('decideChecks：触发与配置解耦', () => {
  assert.deepEqual(decideChecks(DEFAULT_GATE_POLICY, 'manual'), { run: true, checks: ['findings'] });
  assert.equal(decideChecks(DEFAULT_GATE_POLICY, 'pre-push').run, false);
  const p = loadPolicy({ triggers: { 'pre-push': { enabled: true, checks: ['secrets'] } } });
  assert.deepEqual(decideChecks(p, 'pre-push'), { run: true, checks: ['secrets'] });
  assert.throws(() => decideChecks(p, 'deploy'), /未知触发/);
  assert.equal(decideChecks(loadPolicy({ enabled: false }), 'ci').run, false);
});

test('parseFindings：JSONL/前缀噪音/NO-FINDINGS/坏行', () => {
  const text = [
    '# 注释',
    JSON.stringify(info),
    '说明前缀 ' + JSON.stringify(blocker),
    'NO-FINDINGS',
    'not json at all',
    '{broken',
  ].join('\n');
  const { findings, errors } = parseFindings(text);
  assert.equal(findings.length, 2);
  assert.equal(findings[1].severity, 'blocker');
  assert.equal(errors.length, 2);
});

test('dedupeFindings：file:line:title 去重', () => {
  const out = dedupeFindings([blocker, { ...blocker }, info]);
  assert.equal(out.length, 2);
});

test('evaluateFindings：pass/warn/block 与 allowPaths/无效项', () => {
  const pass = evaluateFindings([info], DEFAULT_GATE_POLICY);
  assert.equal(pass.verdict, 'pass');

  const warn = evaluateFindings([blocker], DEFAULT_GATE_POLICY); // 默认 warn 模式
  assert.equal(warn.verdict, 'warn');
  assert.equal(warn.blocked.length, 1);

  const block = evaluateFindings([blocker], { ...DEFAULT_GATE_POLICY, mode: 'block' });
  assert.equal(block.verdict, 'block');

  const allowed = evaluateFindings([{ ...blocker, file: 'archive/evidence/T-1/x.txt' }],
    { ...DEFAULT_GATE_POLICY, mode: 'block', allowPaths: ['archive/evidence/**'] });
  assert.equal(allowed.verdict, 'pass');

  const invalid = evaluateFindings([{ file: 'x', line: 0, severity: 'fatal' }], { ...DEFAULT_GATE_POLICY, mode: 'block' });
  assert.equal(invalid.verdict, 'block');
  assert.equal(invalid.invalid.length, 1);

  const noEvidence = evaluateFindings([{ ...info, evidence: '' }], DEFAULT_GATE_POLICY);
  assert.equal(noEvidence.invalid.length, 1);

  const maxMajor = evaluateFindings([{ ...info, severity: 'major', line: 9 }], { ...DEFAULT_GATE_POLICY, mode: 'block', maxMajor: 0 });
  assert.equal(maxMajor.verdict, 'block');
});

test('scanSecrets：只报新增行并给 file:line', () => {
  const diff = [
    'diff --git a/x.mjs b/x.mjs',
    '--- a/x.mjs',
    '+++ b/x.mjs',
    '@@ -1,2 +1,3 @@',
    ' const a = 1;',
    '+const KEY = "sk-' + 'abcdefghijklmnopqrstuvwxyz0123456789";',
    '-const OLD = "ghp_' + 'abcdefghijklmnopqrstuvwx1234";',
    '+const ok = 2;',
  ].join('\n');
  const hits = scanSecrets(diff);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].file, 'x.mjs');
  assert.equal(hits[0].line, 2);
  assert.equal(scanSecrets('+const ok = 1;\n').length, 0);
});

test('renderVerdict：结论/计数/原因齐全', () => {
  const r = evaluateFindings([blocker, { ...info, evidence: '' }], { ...DEFAULT_GATE_POLICY, mode: 'block' });
  const text = renderVerdict(r, { secretHits: 0 });
  assert.match(text, /REVIEW-GATE VERDICT: BLOCK/);
  assert.match(text, /counts: blocker=1/);
  assert.match(text, /invalid: /);
});
