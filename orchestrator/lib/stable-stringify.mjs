// orchestrator/lib/stable-stringify.mjs — 单一稳定 JSON 序列化实现（T-677 收敛）
//
// 此前 asset-index.mjs / ledger-aggregate.mjs / mixed-diff-gate.mjs 各有一份
// 字节相同的实现。对象键排序，用于幂等哈希与结构深比较。

/** 稳定 JSON 序列化（对象键排序）。 */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}
