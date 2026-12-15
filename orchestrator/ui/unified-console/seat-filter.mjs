// orchestrator/ui/unified-console/seat-filter.mjs
// T-627：统一页「最近会话」筛选与排序的纯逻辑。
// 浏览器端由 extra.mjs 用 toString() 注入 EXTRA_JS，node 端直接 import 测试。

// 3082 原生下拉值（''/main/geczfy）或我们追加的 seat:* → 统一席位 id。
export function seatOfFilterValue(v) {
  v = String(v || '');
  if (v === 'main') return 'opencode-1';
  if (v === 'geczfy') return 'opencode-2';
  if (v.indexOf('seat:') === 0) return v.slice(5);
  return '';
}

// 统一席位 id → 3082 原生下拉值（OpenCode 两席复用 main/geczfy，不重复加选项）。
export function filterValueOfSeat(seat) {
  if (seat === 'opencode-1') return 'main';
  if (seat === 'opencode-2') return 'geczfy';
  return seat ? 'seat:' + seat : '';
}

// 最近会话：越新越靠上；不改原数组。
export function sortRecent(items) {
  return (items || []).slice().sort(function (a, b) {
    return ((b && b.at) || 0) - ((a && a.at) || 0);
  });
}
