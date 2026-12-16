// orchestrator/test/ledger-aggregate.test.mjs — T-352 台账分片聚合层测试
// 覆盖：canonical 序列化稳定性 / 分片命名安全 / git-aware 聚合（含「他端未提交分片不入快照」红线）
//      / diffSnapshotVsIssues / migrate→aggregate 往返一致 / mixed-diff-gate 分片场景
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  serializeCanonical, shardIdFromFilename,
  aggregateFromIndex, aggregateGitAware, aggregateFromDisk,
  parseSnapshot, scanShards, diffSnapshotVsIssues, sha256Utf8, metaPayload,
} from '../lib/ledger-aggregate.mjs';
import { stableStringify } from '../lib/stable-stringify.mjs';
import { runMixedDiffGate } from '../lib/mixed-diff-gate.mjs';

function git(cwd, args, opts = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', ...opts });
  if (r.status !== 0 && !opts.allowFail) {
    throw new Error('git ' + args.join(' ') + ' -> ' + (r.stderr || r.stdout));
  }
  return r;
}

function makeFixtureRepo({ entries }) {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-agg-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.name', 'fixture']);
  git(dir, ['config', 'user.email', 'fixture@test']);
  mkdirSync(join(dir, 'registry.d'), { recursive: true });
  mkdirSync(join(dir, 'tmp'), { recursive: true });
  const issues = {};
  for (const [id, e] of Object.entries(entries)) {
    issues[id] = { ...e, id };
    writeFileSync(join(dir, 'registry.d', id + '.json'), JSON.stringify(issues[id], null, 2) + '\n');
  }
  const snapshot = serializeCanonical({ schema_version: '1.0', issues });
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), snapshot);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'fixture: migrated ledger']);
  return dir;
}

const fixtureEntries = () => ({
  'T-001': { title: 'alpha', type: 'feat', status: 'done', owner: 'opencode', claimed_at: null, in_progress_at: null, done_at: '2026-11-01T00:00:00+08:00', verifier: 'kilo', branch: 'main', description: 'a', files: ['x'], evidence: {}, cross_validation: { status: 'pass' }, evidence_level: 'firsthand', stage: '', stage_results: {}, task_card: {}, fix_rounds: 0 },
  'T-002': { title: 'beta', type: 'fix', status: 'in_progress', owner: 'cline', claimed_at: '2026-11-02T00:00:00+08:00', in_progress_at: '2026-11-02T00:00:00+08:00', done_at: null, verifier: null, branch: 'main', description: 'b', files: ['y'], evidence: {}, cross_validation: { status: 'pending' }, evidence_level: 'unverified', stage: '', stage_results: {}, task_card: {}, fix_rounds: 0 },
  'T-003': { title: 'gamma', type: 'docs', status: 'todo', owner: 'kilo', claimed_at: null, in_progress_at: null, done_at: null, verifier: null, branch: 'main', description: 'c', files: [], evidence: {}, cross_validation: { status: 'pending' }, evidence_level: 'unverified', stage: '', stage_results: {}, task_card: {}, fix_rounds: 0 },
});

test('serializeCanonical：ids 升序、末尾换行、sha256 稳定', () => {
  const issues = { 'T-010': { id: 'T-010', b: 1, a: 2 }, 'T-002': { id: 'T-002' }, 'T-1': { id: 'T-1' } };
  const s1 = serializeCanonical({ schema_version: '1.0', issues });
  const s2 = serializeCanonical({ schema_version: '1.0', issues: { ...issues } });
  assert.equal(s1, s2);
  assert.ok(s1.endsWith('\n'));
  assert.deepEqual(Object.keys(JSON.parse(s1).issues), ['T-002', 'T-010', 'T-1']);
  assert.equal(sha256Utf8(s1), sha256Utf8(s2));
});

test('shardIdFromFilename：合法/非法/保留名', () => {
  assert.equal(shardIdFromFilename('T-1.json'), 'T-1');
  assert.equal(shardIdFromFilename('T-1793333397-skill-evo-titan-complex-implementation.json'), 'T-1793333397-skill-evo-titan-complex-implementation');
  assert.equal(shardIdFromFilename('_meta.json'), null);
  assert.equal(shardIdFromFilename('..json'), null);
  assert.equal(shardIdFromFilename('a/b.json'), null);
  assert.equal(shardIdFromFilename('T-1.txt'), null);
});

test('aggregateGitAware：本次分片取磁盘新版，其余取 HEAD', (t) => {
  const dir = makeFixtureRepo({ entries: fixtureEntries() });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // 模拟本客户端更新 T-002（写新分片内容直接调用 aggregate，不落盘 also ok）
  const newEntry = { ...fixtureEntries()['T-002'], status: 'done', done_at: '2026-11-10T00:00:00+08:00' };
  const out = aggregateGitAware({ repoRoot: dir, registryPath: join(dir, 'ISSUE_REGISTRY.json'), targetId: 'T-002', targetRaw: JSON.stringify(newEntry, null, 2) + '\n' });
  const issues = parseSnapshot(out.serialized, 'snapshot').issues;
  assert.equal(issues['T-002'].status, 'done');
  assert.equal(issues['T-001'].status, 'done'); // HEAD 版未变
  assert.equal(out.count, 3);
});

test('aggregateGitAware：他端【未提交】分片绝不进快照（反夹带红线）', (t) => {
  const dir = makeFixtureRepo({ entries: fixtureEntries() });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // 他端（另一客户端）在工作树偷偷改了 T-003 分片、未提交
  const foreign = { ...fixtureEntries()['T-003'], status: 'in_progress', owner: 'harness' };
  writeFileSync(join(dir, 'registry.d', 'T-003.json'), JSON.stringify(foreign, null, 2) + '\n');
  // 本客户端更新 T-002 并聚合
  const newEntry = { ...fixtureEntries()['T-002'], status: 'verifying' };
  const out = aggregateGitAware({ repoRoot: dir, registryPath: join(dir, 'ISSUE_REGISTRY.json'), targetId: 'T-002', targetRaw: JSON.stringify(newEntry, null, 2) + '\n' });
  const issues = parseSnapshot(out.serialized, 'snapshot').issues;
  assert.equal(issues['T-002'].status, 'verifying');
  assert.equal(issues['T-003'].status, 'todo', '他端未提交的 T-003 改动绝不能混进本端快照');
  assert.equal(issues['T-003'].owner, 'kilo');
});

test('aggregateFromIndex：暂存区 == HEAD∪暂存分片；手工篡改快照被识破', (t) => {
  const dir = makeFixtureRepo({ entries: fixtureEntries() });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // 本客户端：改 T-002 分片 + 重新聚合 + 暂存二者（模拟 edit-issue --auto-commit 的 staged 状态）
  const newEntry = { ...fixtureEntries()['T-002'], status: 'done' };
  writeFileSync(join(dir, 'registry.d', 'T-002.json'), JSON.stringify(newEntry, null, 2) + '\n');
  const staged = aggregateGitAware({ repoRoot: dir, registryPath: join(dir, 'ISSUE_REGISTRY.json'), targetId: 'T-002' });
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), staged.serialized);
  git(dir, ['add', 'ISSUE_REGISTRY.json', 'registry.d/T-002.json']);
  const idx = aggregateFromIndex({ repoRoot: dir });
  const stagedRaw = readFileSync(join(dir, 'ISSUE_REGISTRY.json'), 'utf8');
  assert.equal(stagedRaw, idx.serialized, '暂存快照应与 index 聚合一致');
  // 手工篡改 staged 快照（加一个假条目）→ 聚合对不上
  const tampered = JSON.parse(stagedRaw);
  tampered.issues['T-999'] = { id: 'T-999', status: 'done' };
  const tamperedRaw = JSON.stringify(tampered, null, 2) + '\n';
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), tamperedRaw);
  git(dir, ['add', 'ISSUE_REGISTRY.json']);
  const idx2 = aggregateFromIndex({ repoRoot: dir });
  const stagedRaw2 = git(dir, ['show', ':ISSUE_REGISTRY.json']).stdout;
  assert.notEqual(stagedRaw2, idx2.serialized, '篡改后的 staged 快照必须被识破');
});

test('aggregateFromDisk：磁盘聚合与逐条深比较', (t) => {
  const dir = makeFixtureRepo({ entries: fixtureEntries() });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const disk = aggregateFromDisk({ shardDir: join(dir, 'registry.d'), schemaVersion: '1.0' });
  const { entries } = scanShards(join(dir, 'registry.d'));
  const cur = parseSnapshot(readFileSync(join(dir, 'ISSUE_REGISTRY.json'), 'utf8'), 's');
  const mismatch = diffSnapshotVsIssues(cur, Object.fromEntries(entries));
  assert.deepEqual(mismatch, []);
  assert.equal(disk.count, 3);
});

test('mixed-diff-gate：一致 staged 通过；篡改快照拦截；外来分片拦截', (t) => {
  const dir = makeFixtureRepo({ entries: fixtureEntries() });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const writeManifest = (ids) => writeFileSync(join(dir, 'tmp', '.claim-manifest.json'), JSON.stringify({ version: 1, ids: [...ids].sort(), updated: new Date().toISOString() }));
  // 场景 1：本客户端改 T-002 + 聚合 + 暂存 → PASS
  const newEntry = { ...fixtureEntries()['T-002'], status: 'verifying' };
  writeFileSync(join(dir, 'registry.d', 'T-002.json'), JSON.stringify(newEntry, null, 2) + '\n');
  const staged = aggregateGitAware({ repoRoot: dir, registryPath: join(dir, 'ISSUE_REGISTRY.json'), targetId: 'T-002' });
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), staged.serialized);
  git(dir, ['add', 'ISSUE_REGISTRY.json', 'registry.d/T-002.json']);
  writeManifest(['T-002']);
  let r = runMixedDiffGate({ repoCwd: dir, env: {} });
  assert.equal(r.ok, true, '一致 staged 应通过: ' + (r.error || ''));
  // 场景 2：篡改 staged 快照 → FAIL
  const tampered = JSON.parse(staged.serialized);
  tampered.issues['T-002'].status = 'done';
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), JSON.stringify(tampered, null, 2) + '\n');
  git(dir, ['add', 'ISSUE_REGISTRY.json']);
  r = runMixedDiffGate({ repoCwd: dir, env: {} });
  assert.equal(r.ok, false, '篡改快照必须被拦截');
  // 场景 3：manifest 不含外来分片 → FAIL
  git(dir, ['reset', '-q']);
  const staged2 = aggregateGitAware({ repoRoot: dir, registryPath: join(dir, 'ISSUE_REGISTRY.json'), targetId: 'T-002' });
  writeFileSync(join(dir, 'ISSUE_REGISTRY.json'), staged2.serialized);
  git(dir, ['add', 'ISSUE_REGISTRY.json', 'registry.d/T-002.json']);
  writeManifest(['T-999']); // 认领的是别的条目
  r = runMixedDiffGate({ repoCwd: dir, env: {} });
  assert.equal(r.ok, false, '外来分片必须被拦截');
  assert.ok((r.foreign || []).includes('T-002'));
});

test('metaPayload：确定性、无易变字段', () => {
  const a = metaPayload(255, 'abc123');
  const b = metaPayload(255, 'abc123');
  assert.equal(a, b);
  assert.ok(!a.includes('generated_at'));
  assert.deepEqual(JSON.parse(a), { schema_version: '1.0', kind: 'ledger-shards', count: 255, snapshot_sha256: 'abc123' });
});
