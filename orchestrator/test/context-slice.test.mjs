// context-slice 回归：代码图按需上下文（吸收自 tirth8205/code-review-graph，MIT）
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractExports, snippetAt, identifiers, reverseGraph, buildContextSlice, renderContextSlice,
} from '../lib/context-slice.mjs';
import { buildGraph, collectSources } from '../lib/affected-tests.mjs';

const fix = mkdtempSync(join(tmpdir(), 't676-ctx-'));
after(() => rmSync(fix, { recursive: true, force: true }));

const lib = join(fix, 'lib');
const test_ = join(fix, 'test');
mkdirSync(lib, { recursive: true });
mkdirSync(test_, { recursive: true });

writeFileSync(join(lib, 'b.mjs'), [
  '// 依赖模块：导出 used 与 unused',
  'export function used(x) {',
  '  return x + 1;',
  '}',
  '',
  'export function unused() {',
  '  return 42;',
  '}',
  '',
].join('\n'));
writeFileSync(join(lib, 'a.mjs'), [
  "import { used } from './b.mjs';",
  'export const a = used(1);',
  'export function helper() { return a; }',
  '',
].join('\n'));
writeFileSync(join(test_, 'a.test.mjs'), [
  "import { a, helper } from '../lib/a.mjs';",
  'export const t = helper() + a;',
  '',
].join('\n'));

test('extractExports：函数/常量/列表导出', () => {
  const ex = extractExports("export function f() {}\nexport const g = 1;\nexport { h as hh };\n");
  assert.deepEqual([...ex.keys()].sort(), ['f', 'g', 'hh']);
  assert.equal(ex.get('f').kind, 'function');
});

test('snippetAt：从声明行起截取并在顶层块结束处收口', () => {
  const text = 'a\nb\nexport function f() {\n  x;\n}\nc\n';
  const sn = snippetAt(text, 3, 10);
  assert.equal(sn.startLine, 3);
  assert.equal(sn.endLine, 5);
  assert.match(sn.text, /export function f/);
  assert.ok(!sn.text.includes('\nc'));
});

test('identifiers：去重标识符集合', () => {
  const s = identifiers('const a = b + b;');
  assert.ok(s.has('a') && s.has('b'));
  assert.equal(s.size, 3);
});

test('reverseGraph：被依赖 → 依赖者', () => {
  const g = new Map([['/r/a.mjs', new Set(['/r/b.mjs'])], ['/r/c.mjs', new Set(['/r/b.mjs'])]]);
  const rev = reverseGraph(g);
  assert.deepEqual([...rev.get('/r/b.mjs')].sort(), ['/r/a.mjs', '/r/c.mjs']);
});

test('buildContextSlice：只取被引用导出 + 反向依赖锚行 + 基线大于切片', () => {
  const graph = buildGraph(fix, collectSources(fix));
  const slice = buildContextSlice({ root: fix, changed: ['lib/a.mjs'], graph, budget: 100000 });
  const paths = slice.entries.map((e) => e.path);
  assert.ok(paths.includes('lib/b.mjs'), '正向依赖被纳入');
  assert.ok(paths.includes('test/a.test.mjs'), '反向依赖被纳入');
  const dep = slice.entries.find((e) => e.reason.startsWith('dependency-of') && e.path === 'lib/b.mjs');
  assert.match(dep.text, /export function used/);
  assert.ok(!slice.entries.some((e) => e.reason.includes('#unused')), '未被引用的导出不纳入');
  assert.ok(slice.stats.baselineChars > slice.stats.sliceChars, '切片应小于全文基线');
  assert.ok(slice.stats.savedPct > 0);
});

test('buildContextSlice：预算超限时省略并记录', () => {
  const graph = buildGraph(fix, collectSources(fix));
  const slice = buildContextSlice({ root: fix, changed: ['lib/a.mjs'], graph, budget: 1 });
  assert.equal(slice.entries.length, 0);
  assert.ok(slice.omitted.length > 0);
  assert.ok(slice.omitted.every((o) => o.reason.endsWith('budget')));
});

test('renderContextSlice：含统计与省略说明', () => {
  const graph = buildGraph(fix, collectSources(fix));
  const md = renderContextSlice(buildContextSlice({ root: fix, changed: ['lib/a.mjs'], graph, budget: 100000 }));
  assert.match(md, /代码图上下文切片/);
  assert.match(md, /省 \d/);
});
