// orchestrator/test/asset-index-verify.test.mjs —— T-310 资产索引对比层回归
//
// 覆盖：干净态 0 漂移 / 三类漂移各命中（stale、missing、added）/ 空索引全判 added /
//       CLI verify 干净 exit 0、篡改后 exit 1、--json 结构。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync, appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildIndex, verifyIndex } from '../lib/asset-index.mjs';
import { makeAssetRepo } from './helpers/asset-index-fixture.mjs';

const REPO = join(import.meta.dirname, '..', '..');
const KINDS = ['ledger', 'skill', 'note', 'tool'];

function makeRepo() {
  return makeAssetRepo({
    'ISSUE_REGISTRY.json': {
      issues: {
        'T-001': { id: 'T-001', title: '演示条目', type: 'fix', status: 'done', owner: 'harness', description: '演示描述', files: ['orchestrator/demo-tool.mjs'], evidence: {}, cross_validation: {} },
      },
    },
    '.agents/skills/demo-skill/SKILL.md': '---\nname: demo-skill\ndescription: 演示技能\n---\n\n正文\n',
    'titan-memory/notes/a.md': '# 笔记A\n\n内容A\n',
    'orchestrator/demo-tool.mjs': '// 演示工具\nconsole.log(1);\n',
  });
}

const idsOf = (arr) => arr.map((x) => x.id).sort();

test('干净态：0 漂移、ok=true', () => {
  const root = makeRepo();
  const index = buildIndex({ repoRoot: root, kinds: KINDS });
  const res = verifyIndex({ repoRoot: root, index });
  assert.equal(res.ok, true);
  assert.deepEqual(res.counts, { stale: 0, missing: 0, added: 0, indexed: index.entries.length, scanned: index.entries.length });
  assert.match(res.summary, /一致/);
  rmSync(root, { recursive: true, force: true });
});

test('三类漂移各命中：stale / missing / added', () => {
  const root = makeRepo();
  const index = buildIndex({ repoRoot: root, kinds: KINDS });
  appendFileSync(join(root, 'orchestrator', 'demo-tool.mjs'), 'console.log(2);\n');   // stale 工具
  rmSync(join(root, 'titan-memory', 'notes', 'a.md'));                                  // missing 笔记
  writeFileSync(join(root, 'titan-memory', 'notes', 'b.md'), '# 笔记B\n\n内容B\n');   // added 笔记
  const res = verifyIndex({ repoRoot: root, index });
  assert.equal(res.ok, false);
  assert.ok(idsOf(res.drift.stale).includes('tool:orchestrator/demo-tool.mjs'));
  assert.deepEqual(idsOf(res.drift.missing), ['note:titan-memory/notes/a.md']);
  assert.deepEqual(idsOf(res.drift.added), ['note:titan-memory/notes/b.md']);
  assert.equal(res.counts.stale, 1);
  assert.equal(res.counts.missing, 1);
  assert.equal(res.counts.added, 1);
  assert.match(res.summary, /3 处漂移/);
  rmSync(root, { recursive: true, force: true });
});

test('台账条目改动 → stale（ledger 粒度 sha）', () => {
  const root = makeRepo();
  const index = buildIndex({ repoRoot: root, kinds: KINDS });
  const reg = JSON.parse(readFileSync(join(root, 'ISSUE_REGISTRY.json'), 'utf8'));
  reg.issues['T-001'].description = '改过的描述';
  writeFileSync(join(root, 'ISSUE_REGISTRY.json'), JSON.stringify(reg));
  const res = verifyIndex({ repoRoot: root, index });
  assert.deepEqual(idsOf(res.drift.stale), ['T-001']);
  assert.deepEqual(idsOf(res.drift.missing), []);
  assert.deepEqual(idsOf(res.drift.added), []);
  rmSync(root, { recursive: true, force: true });
});

test('空索引 → 全部判 added、ok=false', () => {
  const root = makeRepo();
  const res = verifyIndex({ repoRoot: root, index: { entries: [], meta: { kinds: KINDS } } });
  assert.equal(res.ok, false);
  assert.equal(res.counts.indexed, 0);
  assert.equal(res.counts.added, res.counts.scanned);
  assert.ok(res.counts.added >= 4);
  rmSync(root, { recursive: true, force: true });
});

test('CLI verify：build 后 exit 0；篡改后 exit 1 且 --json 报 stale', () => {
  const root = makeRepo();
  const build = spawnSync(process.execPath, ['orchestrator/asset-index.mjs', 'build', '--root', root], { cwd: REPO, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const clean = spawnSync(process.execPath, ['orchestrator/asset-index.mjs', 'verify', '--root', root, '--json'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(clean.status, 0, clean.stderr);
  const cleanReport = JSON.parse(clean.stdout);
  assert.equal(cleanReport.ok, true);
  appendFileSync(join(root, 'orchestrator', 'demo-tool.mjs'), 'console.log(3);\n');
  const dirty = spawnSync(process.execPath, ['orchestrator/asset-index.mjs', 'verify', '--root', root, '--json'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(dirty.status, 1, dirty.stderr);
  const dirtyReport = JSON.parse(dirty.stdout);
  assert.equal(dirtyReport.ok, false);
  assert.ok(idsOf(dirtyReport.drift.stale).includes('tool:orchestrator/demo-tool.mjs'));
  rmSync(root, { recursive: true, force: true });
});
