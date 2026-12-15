// orchestrator/ui/shared/palette.mjs
// T-573 P3：`/` 命令面板与 `@` 文件上下文的共享纯逻辑。
// 三台（3082/3083/3084）内联同一份源码（toString），测试直接 import 同一函数，防「接口有、页面没有」。

// 解析光标前的触发词：行首或空白后的 `/`、`@`，到光标为止。
// 返回 { trigger, query, start, end }；没有触发词返回 null。
export function parseTrigger(text, caret) {
  var t = String(text == null ? '' : text);
  var c = caret == null ? t.length : Math.max(0, Math.min(Number(caret) || 0, t.length));
  var before = t.slice(0, c);
  var m = before.match(/(^|[\s\n])([/@])([^\s\n]*)$/);
  if (!m) return null;
  var token = m[2] + m[3];
  return { trigger: m[2], query: m[3], start: c - token.length, end: c };
}

// 过滤候选项：label/description/keywords/insert 任一含 query（不区分大小写）；条数上限。
export function filterItems(items, query, limit) {
  var q = String(query || '').toLowerCase();
  var max = limit == null ? 50 : Math.max(1, Number(limit) || 50);
  var out = [];
  var list = Array.isArray(items) ? items : [];
  for (var i = 0; i < list.length; i++) {
    var it = list[i];
    if (!it || out.length >= max) continue;
    var hay = [it.label, it.description, it.keywords, it.insert].filter(Boolean).join(' ').toLowerCase();
    if (q && hay.indexOf(q) === -1) continue;
    out.push(it);
  }
  return out;
}

// ↑↓ 移动选中项：越界环绕。
export function moveIndex(index, delta, length) {
  var n = Math.max(0, Number(length) || 0);
  if (!n) return 0;
  var i = Math.max(0, Math.min(Number(index) || 0, n - 1));
  var d = Number(delta) || 0;
  if (!d) return i;
  return ((i + d) % n + n) % n;
}

// 选中候选项：把触发词（含 query）替换成 item.insert，返回新文本与光标位置。
export function applyCompletion(text, caret, item) {
  var t = String(text == null ? '' : text);
  var c = caret == null ? t.length : Math.max(0, Math.min(Number(caret) || 0, t.length));
  var trig = parseTrigger(t, c);
  if (!trig || !item) return { text: t, caret: c };
  var insert = String(item.insert != null ? item.insert : (item.label || ''));
  var next = t.slice(0, trig.start) + insert + t.slice(trig.end);
  return { text: next, caret: trig.start + insert.length };
}
