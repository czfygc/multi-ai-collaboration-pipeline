// orchestrator/ui/shared/landing.mjs
// T-573 P4/D3：固定落地页 —— 固定会话置顶，其余按最近更新；任何会话有稳定 URL。
// 三台内联同一份源码（toString），测试直接 import 同一函数。

export function orderSessionsForLanding(sessions, pinnedIds) {
  var pinned = {};
  (pinnedIds || []).forEach(function (id) { pinned[String(id)] = true; });
  var list = Array.isArray(sessions) ? sessions.slice() : [];
  return list.sort(function (a, b) {
    var pa = pinned[String(a && a.id)] ? 1 : 0;
    var pb = pinned[String(b && b.id)] ? 1 : 0;
    if (pa !== pb) return pb - pa;
    var ua = Number(a && a.updated) || 0;
    var ub = Number(b && b.updated) || 0;
    if (ub !== ua) return ub - ua;
    return String(a && a.id).localeCompare(String(b && b.id));
  });
}

export function togglePinned(list, id) {
  var out = Array.isArray(list) ? list.slice() : [];
  var key = String(id);
  var i = out.indexOf(key);
  if (i === -1) out.push(key); else out.splice(i, 1);
  return out;
}

export function readPinned(storage, key) {
  try {
    var v = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  } catch (e) { return []; }
}

export function writePinned(storage, key, list) {
  try { storage.setItem(key, JSON.stringify(Array.isArray(list) ? list : [])); } catch (e) { /* 隐私模式等 */ }
}
