#!/usr/bin/env node
// context-slice.mjs - 按需上下文供给 CLI（代码图切片，吸收自 tirth8205/code-review-graph，MIT）
//
// 用法：
//   node orchestrator/context-slice.mjs --from <git-ref> [--to HEAD] [--budget 24000] [--json] [--out <文件>]
//   node orchestrator/context-slice.mjs --changed <file1,file2> [...]
//
// 输出：上下文切片 markdown（默认 stdout）+ 统计（基线字符 vs 切片字符、节省比例）。
// 机制见 lib/context-slice.mjs；索引按需构建（复用 lib/affected-tests.mjs 的 import 图），不常驻。
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { buildContextSlice, renderContextSlice, DEFAULT_SLICE_BUDGET } from './lib/context-slice.mjs';

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const i = argv.findIndex((a) => a === name || a.startsWith(name + '='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : argv[i + 1];
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log('用法: node orchestrator/context-slice.mjs --from <git-ref> [--to HEAD] [--budget N] [--json] [--out <文件>]');
  console.log('      node orchestrator/context-slice.mjs --changed <file1,file2> [--budget N]');
  process.exit(0);
}

const root = process.cwd();
let changed = [];
const changedArg = flagValue('--changed');
if (changedArg) {
  changed = changedArg.split(',').map((s) => s.trim()).filter(Boolean);
} else {
  const from = flagValue('--from');
  const to = flagValue('--to') || 'HEAD';
  if (!from) {
    console.error('[context-slice] 需要 --from <git-ref> 或 --changed <files>');
    process.exit(2);
  }
  try {
    const out = execFileSync('git', ['diff', '--name-only', from + '...' + to], { encoding: 'utf8' });
    changed = out.split(/\r?\n/).filter(Boolean);
  } catch (e) {
    console.error('[context-slice] git diff 失败: ' + (e.stderr || e.message));
    process.exit(1);
  }
}
if (changed.length === 0) {
  console.log('[context-slice] 空改动集');
  process.exit(0);
}

const budget = Number(flagValue('--budget') || DEFAULT_SLICE_BUDGET);
const slice = buildContextSlice({ root, changed, budget });
const outFile = flagValue('--out');
if (outFile) writeFileSync(outFile, renderContextSlice(slice), 'utf8');
if (argv.includes('--json')) {
  console.log(JSON.stringify({ ...slice, entries: slice.entries.map((e) => ({ ...e, text: '<' + e.chars + ' chars>' })) }, null, 2));
} else {
  if (!outFile) process.stdout.write(renderContextSlice(slice));
  const s = slice.stats;
  console.error('[context-slice] 改动 ' + s.changedFiles + ' 文件；一跳闭包 ' + s.closureFiles + ' 文件；闭包全文 ' + s.closureFullChars +
    ' 字符 → 按需片段 ' + s.snippetChars + ' 字符（省 ' + s.savedPct + '%；' + s.snippets + ' 片段，省略 ' + s.omitted + '）');
}
