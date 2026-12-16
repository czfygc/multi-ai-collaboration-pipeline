// orchestrator/test/asset-index.test.mjs —— T-271 资产按需加载回归
//
// 覆盖：build 幂等 / search 命中 / search 空结果 / get 带 ref+sourceSha256 /
//       增量重建只重算变化项 / kinds 过滤 / 中文 bigram 检索 / 摘要不替代原文。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeAssetRepo } from './helpers/asset-index-fixture.mjs';
import {
  buildIndex,
  searchAssets,
  getAsset,
  statsOf,
  tokenize,
  ALL_KINDS,
} from '../lib/asset-index.mjs';

/** 造一个最小仓库 */
function makeRepo() {
  return makeAssetRepo({
    'ISSUE_REGISTRY.json': {
      issues: {
        'T-001': {
          id: 'T-001',
          title: 'billion-context 压缩端点漂移修复',
          type: 'fix',
          status: 'done',
          owner: 'opencode',
          description: '端点漂移导致请求打到死端口。修法：直连 3001。',
          files: ['orchestrator/check-client-endpoints.mjs'],
          evidence: { kilo_cv: 'archive/evidence/T-001/kilo.txt' },
        },
        'T-002': {
          id: 'T-002',
          title: '完全无关的台账任务',
          type: 'chore',
          status: 'todo',
          owner: 'cline',
          description: '整理根目录散落文件。',
          files: [],
          evidence: {},
        },
      },
    },
    '.agents/skills/demo-skill/SKILL.md': ['---', 'name: demo-skill', 'category: testing', 'description: 演示技能，用于验证按需加载。', '---', '', '# 演示', '', '这是技能正文第一段。'].join('\n'),
    'titan-memory/notes/demo-note.md': ['# 演示笔记', '', '笔记正文第一段，讲端点漂移。'].join('\n'),
    'orchestrator/demo-tool.mjs': ['#!/usr/bin/env node', '/**', ' * 只读巡检工具：检查端点漂移。', ' */', 'console.log(1);'].join('\n'),
    'orchestrator/lib/demo-lib.mjs': ['// 写工具：带 --fix 会自动回写。', 'export const x = 1;', 'writeFileSync;'].join('\n'),
  });
}

test('buildIndex 覆盖四类资产且条目结构完整', () => {
  const root = makeRepo();
  const { entries, meta } = buildIndex({ repoRoot: root });
  assert.equal(meta.schemaVersion, 1);
  assert.deepEqual([...meta.kinds].sort(), [...ALL_KINDS].sort());

  const kinds = new Set(entries.map((e) => e.kind));
  assert.deepEqual([...kinds].sort(), [...ALL_KINDS].sort());

  for (const e of entries) {
    assert.ok(e.id, 'id 缺失');
    assert.ok(e.kind, 'kind 缺失');
    assert.ok(e.title !== undefined, 'title 缺失');
    assert.ok(typeof e.summary === 'string', 'summary 必须是字符串');
    assert.ok(e.ref, 'ref 缺失（摘要不得替代原文）');
    assert.match(e.sourceSha256, /^[0-9a-f]{64}$/, 'sourceSha256 必须是 64 位 hex');
    assert.match(e.generatedAt, /\+08:00$/, 'generatedAt 必须是北京时间');
    assert.ok(Array.isArray(e.keywords), 'keywords 必须是数组');
  }
});

test('buildIndex 幂等：同源跑两次条目一致（generatedAt 除外）', () => {
  const root = makeRepo();
  const a = buildIndex({ repoRoot: root, generatedAt: '2026-11-03T10:00:00+08:00' });
  const b = buildIndex({ repoRoot: root, generatedAt: '2026-11-03T10:00:00+08:00' });
  const strip = (x) => JSON.stringify(x.entries);
  assert.equal(strip(a), strip(b));
});

test('tokenize 支持中文 bigram（无空格语言也能检索）', () => {
  const t = tokenize('端点漂移');
  assert.ok(t.includes('端点'), '应切出 bigram「端点」');
  assert.ok(t.includes('漂移'), '应切出 bigram「漂移」');
});

test('searchAssets 命中台账条目并给出分数与 ref', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root });
  const hits = searchAssets(idx, { query: '端点漂移' });
  assert.ok(hits.length > 0, '应至少命中一条');
  const top = hits[0];
  assert.equal(top.id, 'T-001');
  assert.equal(top.kind, 'ledger');
  assert.ok(top.score > 0);
  assert.equal(top.ref, 'ISSUE_REGISTRY.json#issues.T-001');
});

test('searchAssets 无命中返回空数组（不抛错）', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root });
  const hits = searchAssets(idx, { query: 'zzzznotexistkeyword' });
  assert.deepEqual(hits, []);
});

test('searchAssets --kind 过滤生效', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root });
  const all = searchAssets(idx, { query: '端点漂移', limit: 50 });
  assert.ok(all.some((h) => h.kind === 'ledger'));
  assert.ok(all.some((h) => h.kind === 'note'));

  const onlyNote = searchAssets(idx, { query: '端点漂移', kinds: ['note'], limit: 50 });
  assert.ok(onlyNote.length > 0);
  assert.ok(onlyNote.every((h) => h.kind === 'note'));

  const onlyTool = searchAssets(idx, { query: '端点漂移', kinds: ['tool'], limit: 50 });
  assert.ok(onlyTool.every((h) => h.kind === 'tool'));
});

test('getAsset 返回完整条目并带 ref 与 sourceSha256；未找到返回 null', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root });
  const one = getAsset(idx, { id: 'T-001', repoRoot: root });
  assert.ok(one);
  assert.equal(one.id, 'T-001');
  assert.equal(one.ref, 'ISSUE_REGISTRY.json#issues.T-001');
  assert.match(one.sourceSha256, /^[0-9a-f]{64}$/);

  assert.equal(getAsset(idx, { id: 'T-999', repoRoot: root }), null);
});

test('增量重建只重算变化的条目', () => {
  const root = makeRepo();
  const first = buildIndex({ repoRoot: root, generatedAt: '2026-11-03T10:00:00+08:00' });
  assert.equal(first.meta.rebuilt, first.meta.count, '首轮应全部重建');
  assert.equal(first.meta.reused, 0);

  // 只改台账里 T-002 的内容 → 只有 T-002 需要重建
  const regPath = join(root, 'ISSUE_REGISTRY.json');
  const reg = JSON.parse(readFileSync(regPath, 'utf8'));
  reg.issues['T-002'].description = '整理根目录散落文件（已修改描述）。';
  writeFileSync(regPath, JSON.stringify(reg, null, 2), 'utf8');

  const second = buildIndex({ repoRoot: root, prev: first, generatedAt: '2026-11-03T11:00:00+08:00' });
  assert.equal(second.meta.rebuilt, 1, '只有 T-002 应重建');
  assert.equal(second.meta.reused, second.meta.count - 1);

  const t2 = second.entries.find((e) => e.id === 'T-002');
  assert.equal(t2.generatedAt, '2026-11-03T11:00:00+08:00');
  const t1 = second.entries.find((e) => e.id === 'T-001');
  assert.equal(t1.generatedAt, '2026-11-03T10:00:00+08:00', '未变化的条目应保留原 generatedAt');
});

test('tool 条目区分只读与写入（mode）', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root, kinds: ['tool'] });
  const readTool = idx.entries.find((e) => e.id === 'tool:orchestrator/demo-tool.mjs');
  const writeTool = idx.entries.find((e) => e.id === 'tool:orchestrator/lib/demo-lib.mjs');
  assert.equal(readTool.mode, 'read');
  assert.equal(writeTool.mode, 'write');
});

test('statsOf 给出四类计数与索引体量', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root });
  const s = statsOf(idx);
  assert.equal(s.total, idx.entries.length);
  assert.equal(s.byKind.ledger, 2);
  assert.equal(s.byKind.skill, 1);
  assert.ok(s.byKind.tool >= 1);
  assert.ok(s.indexBytes > 0);
  assert.ok(s.avgEntryBytes > 0);
});

test('夹具台账：buildIndex 索引台账并可按描述命中条目（不依赖真实台账）', () => {
  const root = makeRepo();
  const regPath = join(root, 'ISSUE_REGISTRY.json');
  const reg = JSON.parse(readFileSync(regPath, 'utf8'));
  reg.issues['T-9001'] = {
    id: 'T-9001',
    title: '冲突配置',
    type: 'fix',
    status: 'done',
    owner: 'opencode',
    description: 'conflicting configuration between two providers',
    files: [],
    evidence: {},
  };
  writeFileSync(regPath, JSON.stringify(reg), 'utf8');
  const { entries } = buildIndex({ repoRoot: root, kinds: ['ledger'] });
  assert.ok(entries.length >= 3, '台账条目数应 >= 3，实际 ' + entries.length);
  const hits = searchAssets({ entries }, { query: 'conflicting configuration', limit: 5 });
  assert.ok(hits.length > 0, '应命中含 conflicting configuration 的台账条目');
  const ids = hits.map((h) => h.id);
  assert.ok(ids.includes('T-9001'), '应命中 T-9001，实际命中 ' + JSON.stringify(ids));
});

test('T-304 技能两阶段发现：索引摘要不含正文，getAsset 按需加载正文', () => {
  const root = makeRepo();
  const idx = buildIndex({ repoRoot: root, kinds: ['skill'] });
  const skillEntry = idx.entries.find((e) => e.kind === 'skill');
  assert.ok(skillEntry, '应有 skill 条目');

  // 索引摘要只包含 frontmatter 信息，不含正文首行特征串
  const skillSummary = JSON.stringify(skillEntry);
  assert.ok(!skillSummary.includes('这是技能正文第一段'), '索引摘要不应包含正文内容');

  // getAsset 按需加载正文
  const loaded = getAsset(idx, { id: skillEntry.id, repoRoot: root });
  assert.ok(loaded, 'getAsset 应返回条目');
  assert.ok(loaded.body, '应包含 body 字段');
  assert.ok(loaded.body.includes('这是技能正文第一段'), 'body 应包含正文内容');
  assert.ok(loaded.frontmatter, '应包含 frontmatter 字段');
  assert.equal(loaded.frontmatter.name, 'demo-skill', 'frontmatter.name 应正确');
});
