// context-slice.mjs - 按需上下文供给（吸收自 tirth8205/code-review-graph，MIT）
//
// 吸收原则：只取机制、不搬代码。上游的核心思想是「本地优先的代码智能图 + 审查/编排时按需取
// 上下文，而不是把整库塞给模型」。本仓已有 import 图基建（lib/affected-tests.mjs：
// extractDeps/buildGraph/closureOf），本模块在其上补「上下文切片」：
//   - 正向依赖：改动文件 import 的模块 → 只取被引用到的导出符号（签名片段），不取全文；
//   - 反向依赖：import 改动文件的模块 → 只取提到这些符号的行（带行号锚）；
//   - 受影响测试：复用受影响测试选择器（如可用）列出测试文件；
//   - 预算：总字符预算内按「改动文件 > 反向依赖 > 正向依赖 > 测试」排序，超预算的记入 omitted。
// 与 context-mode 互补：context-mode 管模型输出，本模块管审查输入。
import { existsSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { buildGraph, collectSources } from './affected-tests.mjs';

export const DEFAULT_SLICE_BUDGET = 24000; // 字符预算（约 6k tokens 的保守近似）

/** 简单符号提取：export function/const/class/let + export { a, b } 列表 */
export function extractExports(text) {
  const out = new Map(); // name -> {line, kind}
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    let m = ln.match(/^\s*export\s+(?:async\s+)?(function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/);
    if (m) { out.set(m[2], { line: i + 1, kind: m[1] }); continue; }
    m = ln.match(/^\s*export\s*\{([^}]+)\}/);
    if (m) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop();
        if (name) out.set(name, { line: i + 1, kind: 'list' });
      }
    }
  }
  return out;
}

/** 取一段以 line 开头的片段：声明行起的连续行，最多 maxLines 行 */
export function snippetAt(text, line, maxLines = 12) {
  const lines = String(text || '').split(/\r?\n/);
  const start = Math.max(0, line - 1);
  const out = [];
  for (let i = start; i < Math.min(lines.length, start + maxLines); i++) {
    out.push(lines[i]);
    if (i > start && /^\}/.test(lines[i])) break; // 顶层块结束
  }
  return { text: out.join('\n'), startLine: line, endLine: line + out.length - 1 };
}

/** 标识符集合（用于判断「改动文件是否引用了某导出」） */
export function identifiers(text) {
  const set = new Set();
  for (const m of String(text || '').matchAll(/[A-Za-z_$][\w$]*/g)) set.add(m[0]);
  return set;
}

/** 反向索引：dep(绝对路径) -> Set<importer(绝对路径)> */
export function reverseGraph(graph) {
  const rev = new Map();
  for (const [file, deps] of graph) {
    for (const d of deps) {
      if (!rev.has(d)) rev.set(d, new Set());
      rev.get(d).add(file);
    }
  }
  return rev;
}

function fileSize(p) {
  try { return statSync(p).size; } catch { return 0; }
}

/**
 * 构建上下文切片。
 * @param {{root:string, changed:string[], graph?:Map, budget?:number, maxSnippetsPerFile?:number}} opts
 *   changed 为仓内相对路径（正斜杠或反斜杠均可）
 * @returns {{entries:Array<{path,reason,startLine,endLine,text,chars}>, omitted:Array<{path,reason}>, stats:object}}
 */
export function buildContextSlice({ root, changed, graph = null, budget = DEFAULT_SLICE_BUDGET, maxSnippetsPerFile = 6 }) {
  const g = graph || buildGraph(root, collectSources(root));
  const rev = reverseGraph(g);
  const abs = (p) => join(root, String(p).replace(/\\/g, '/'));
  const rel = (p) => relative(root, p).replace(/\\/g, '/');
  const changedAbs = changed.map(abs).filter((p) => existsSync(p));
  const changedSet = new Set(changedAbs);
  const entries = [];
  const omitted = [];

  // 基线：整闭包全文（有/无图的对照组）＝ 改动文件的一跳依赖 + 反依赖的全文总字节
  let baselineChars = 0;
  const closureFiles = new Set();
  for (const c of changedAbs) {
    for (const d of g.get(c) || []) closureFiles.add(d);
    for (const d of rev.get(c) || []) closureFiles.add(d);
  }
  for (const f of closureFiles) baselineChars += fileSize(f);

  const push = (entry) => {
    const used = entries.reduce((s, e) => s + e.chars, 0);
    if (used + entry.chars > budget) { omitted.push({ path: entry.path, reason: entry.reason + ':budget' }); return; }
    entries.push(entry);
  };

  // ① 反向依赖：谁用了改动文件的导出 → 只摘提到这些符号的行
  for (const c of changedAbs) {
    let cText = '';
    try { cText = readFileSync(c, 'utf8'); } catch { continue; }
    const cExports = extractExports(cText);
    for (const imp of rev.get(c) || []) {
      if (changedSet.has(imp)) continue;
      let iText = '';
      try { iText = readFileSync(imp, 'utf8'); } catch { continue; }
      const lines = iText.split(/\r?\n/);
      let n = 0;
      for (let i = 0; i < lines.length && n < maxSnippetsPerFile; i++) {
        for (const name of cExports.keys()) {
          const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
          if (re.test(lines[i])) {
            const from = Math.max(0, i - 2), to = Math.min(lines.length - 1, i + 2);
            const text = lines.slice(from, to + 1).join('\n');
            push({ path: rel(imp), reason: 'importer-of:' + rel(c) + '#' + name, startLine: from + 1, endLine: to + 1, text, chars: text.length });
            n++;
            i = to;
            break;
          }
        }
      }
    }
  }

  // ② 正向依赖：改动文件 import 的模块 → 只取被引用的导出符号签名
  for (const c of changedAbs) {
    let cText = '';
    try { cText = readFileSync(c, 'utf8'); } catch { continue; }
    const usedIds = identifiers(cText);
    for (const dep of g.get(c) || []) {
      if (changedSet.has(dep)) continue;
      let dText = '';
      try { dText = readFileSync(dep, 'utf8'); } catch { continue; }
      const exps = extractExports(dText);
      let n = 0;
      for (const [name, meta] of exps) {
        if (!usedIds.has(name) || n >= maxSnippetsPerFile) continue;
        const sn = snippetAt(dText, meta.line);
        push({ path: rel(dep), reason: 'dependency-of:' + rel(c) + '#' + name, startLine: sn.startLine, endLine: sn.endLine, text: sn.text, chars: sn.text.length });
        n++;
      }
    }
  }

  const sliceChars = entries.reduce((s, e) => s + e.chars, 0);
  const changedChars = changedAbs.reduce((s, f) => s + fileSize(f), 0);
  // 对照口径：改动文件全文两边都有（审查必需），差异只在「一跳闭包怎么给」——
  // 无图 = 闭包全文，有图 = 按需片段。savedPct 只算闭包这部分，避免被改动文件本身体量稀释。
  const savedChars = baselineChars - sliceChars;
  return {
    schema: 'context-slice/v1',
    budget,
    entries,
    omitted,
    stats: {
      changedFiles: changedAbs.length,
      closureFiles: closureFiles.size,
      changedFullChars: changedChars,
      closureFullChars: baselineChars,
      snippetChars: sliceChars,
      baselineChars: baselineChars + changedChars, // 有图之前：改动文件 + 闭包全文
      sliceChars: sliceChars + changedChars, // 有图之后：改动文件 + 按需切片
      savedChars,
      savedPct: baselineChars > 0 ? Math.round((savedChars / baselineChars) * 1000) / 10 : 0,
      snippets: entries.length,
      omitted: omitted.length,
    },
  };
}

/** 渲染为 markdown（供审查 prompt 内嵌） */
export function renderContextSlice(slice) {
  const lines = ['## 代码图上下文切片（按需供给）', ''];
  for (const e of slice.entries) {
    lines.push('### `' + e.path + '`（' + e.reason + '，行 ' + e.startLine + '-' + e.endLine + '）');
    lines.push('```');
    lines.push(e.text);
    lines.push('```');
    lines.push('');
  }
  if (slice.omitted.length) lines.push('> 超预算省略：' + slice.omitted.map((o) => o.path + '(' + o.reason + ')').join(', '));
  lines.push('> 统计：基线 ' + slice.stats.baselineChars + ' 字符 → 切片 ' + slice.stats.sliceChars + ' 字符（省 ' + slice.stats.savedPct + '%）');
  return lines.join('\n') + '\n';
}
