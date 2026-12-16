// orchestrator/lib/frontmatter.mjs — 单一 frontmatter 解析实现（T-677 收敛）
//
// 背景：此前 asset-index.mjs / load-skills.mjs / skill-quality.mjs 各有一份
// frontmatter 块解析（分隔符、CRLF、正文切分、字段映射各不相同，易漂移）。
// 现在块解析只有 parseFrontmatterBlock 一份；字段视图按各消费方的既有契约提供，
// 语义与收敛前逐字节一致（T-677 证据里有 35 份真实 SKILL.md 的新旧对比）。
//
// 视图：
//   parseFrontmatter      skill-quality 契约：{present, fields, raw}，嵌套映射、去引号
//   parseFrontmatterMeta  asset-index 契约：{meta, body}，顶层键 + 列表项挂到上一个键
//   parseFrontmatterFlat  load-skills 契约：扁平键值对象或 null，保留原值

/** 切出 frontmatter 元数据块：唯一的分隔符/CRLF/正文切分实现。
 * looseOpen/looseClose 只记录旧实现容忍过的畸形分隔符（`--- ` 带空白），
 * 供各视图复现收敛前的逐字节行为；正常 frontmatter 不会置位。
 * body = 严格视图（吞掉闭合分隔符后的空白+换行）；
 * bodyAfterDashes = asset-index 旧语义（只吞紧跟 `---` 的换行，空白留正文）。 */
export function parseFrontmatterBlock(text) {
  const src = String(text ?? '');
  const m = src.match(/^---([ \t]*)\r?\n([\s\S]*?)\r?\n---/);
  if (!m) {
    return { present: false, raw: null, lines: [], body: src, bodyAfterDashes: src, terminated: false, looseOpen: false, looseClose: false };
  }
  const after = src.slice(m[0].length);
  const close = after.match(/^([ \t]*)(\r?\n|$)/);
  return {
    present: true,
    raw: m[2],
    lines: m[2].split(/\r?\n/),
    body: src.slice(m[0].length + close[0].length),
    bodyAfterDashes: after.replace(/^\r?\n/, ''),
    terminated: close[2] !== '',
    looseOpen: m[1] !== '',
    looseClose: close[1] !== '',
  };
}

/** skill-quality 视图：嵌套映射、去引号；分隔符严格且闭合后必须换行（沿用旧语义）。 */
export function parseFrontmatter(text) {
  const fm = parseFrontmatterBlock(text);
  if (!fm.present || !fm.terminated || fm.looseOpen || fm.looseClose) return { present: false, fields: {}, raw: null };
  const fields = {};
  const lines = fm.lines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim().replace(/^["']|["']$/g, '');
    if (val !== '') {
      fields[key] = val;
      continue;
    }
    // 空值 -> 可能是嵌套映射（例：metadata:\n  version: "2.6"）
    const nested = {};
    let j = i + 1;
    for (; j < lines.length; j++) {
      const sub = lines[j].match(/^\s+([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!sub) break;
      nested[sub[1]] = sub[2].trim().replace(/^["']|["']$/g, '');
    }
    if (Object.keys(nested).length) {
      fields[key] = nested;
      i = j - 1;
    } else {
      fields[key] = '';
    }
  }
  return { present: true, fields, raw: fm.raw };
}

/** asset-index 视图：顶层键 + `- item` 列表项挂到上一个键；正文单独返回。 */
export function parseFrontmatterMeta(text) {
  const src = String(text ?? '');
  const fm = parseFrontmatterBlock(src);
  if (!fm.present || fm.looseOpen) return { meta: {}, body: src };
  const meta = {};
  for (const line of fm.lines) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    const item = line.match(/^\s+-\s*(.+)$/);
    if (item) {
      const k = Object.keys(meta).pop();
      if (k && meta[k] === '') meta[k] = [];
      if (k && Array.isArray(meta[k])) meta[k].push(item[1].trim().replace(/^["']|["']$/g, ''));
    }
  }
  return { meta, body: fm.bodyAfterDashes };
}

/** load-skills 视图：扁平键值、不去引号；无 frontmatter 返回 null（沿用旧语义）。 */
export function parseFrontmatterFlat(text) {
  const fm = parseFrontmatterBlock(text);
  if (!fm.present || !fm.terminated) return null;
  const fields = {};
  for (const line of fm.lines) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      const key = line.slice(0, colon).trim();
      const val = line.slice(colon + 1).trim();
      if (key) fields[key] = val;
    }
  }
  return fields;
}
