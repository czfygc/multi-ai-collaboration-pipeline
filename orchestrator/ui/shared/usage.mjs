// orchestrator/ui/shared/usage.mjs
// T-573 P5/B12：会话级 usage 汇总（3083/3084 共用；3082 由服务端算）。
// 兼容两种条目形状：e.usage = {input, output, cost} 与 e.receipt.usage = {inputTokens, outputTokens, totalCost}。
// 没有数据就 available=false，界面如实显示「无数据」，不拿 0 冒充。

export function summarizeEntriesUsage(entries) {
  var input = 0, output = 0, cost = 0, replies = 0, available = false;
  var list = Array.isArray(entries) ? entries : [];
  for (var i = 0; i < list.length; i++) {
    var e = list[i] || {};
    var u = e.usage || (e.receipt && e.receipt.usage) || null;
    if (!u) continue;
    var inN = Number(u.input != null ? u.input : u.inputTokens) || 0;
    var outN = Number(u.output != null ? u.output : u.outputTokens) || 0;
    var cN = Number(u.cost != null ? u.cost : u.totalCost) || 0;
    if (inN || outN || cN) available = true;
    input += inN; output += outN; cost += cN; replies++;
  }
  return { available: available, replies: replies, input: input, output: output, cost: cost };
}

export function usageText(u) {
  if (!u || !u.available) return '用量：无数据';
  var t = '用量：输入 ' + u.input + ' / 输出 ' + u.output;
  if (u.cost) t += ' / 成本 ' + u.cost.toFixed(4);
  return t;
}
