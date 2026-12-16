// orchestrator/lib/ledger-aggregate.mjs — T-352 台账分片聚合层（纯逻辑 + git 交互隔离）
//
// 设计（design-specs/20261110-ledger-sharding-spec.md §1b/§1d 决策 D1=A′）：
//   真相源 = registry.d/<id>.json（每条一文件）。
//   ISSUE_REGISTRY.json = 聚合快照（canonical 序列化，可重复生成，sha256 稳定）。
//   快照重生成必须 **git-aware**：除本次目标分片外，其余分片一律取 HEAD 版本，
//   绝不把他端未提交的分片烘焙进本端提交（堵死 T-132/T-326 式「夹带」的文件级变体）。
//
// 本模块同时服务三个场景：
//   1. edit-issue.mjs 写路径：写完目标分片后重聚合快照（git-aware）。
//   2. mixed-diff-gate：pre-commit 时按【暂存区】重聚合并比对 staged ISSUE_REGISTRY.json（--check）。
//   3. 迁移/修复工具：ledger-shard-migrate.mjs / ledger-shard-snapshot.mjs。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { stableStringify } from './stable-stringify.mjs';

export const SHARD_DIR = 'registry.d';
export const SHARD_META = '_meta.json';
export const SNAPSHOT_REL = 'ISSUE_REGISTRY.json';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** 分片文件名 → 条目 id；非分片（_meta/非法名）→ null。 */
export function shardIdFromFilename(name) {
  const m = /^([^/\\]+)\.json$/.exec(String(name || ''));
  if (!m) return null;
  if (m[1] === '_meta') return null;
  return ID_RE.test(m[1]) ? m[1] : null;
}

/** 条目 id → 分片绝对路径（非法 id fail-closed）。 */
export function shardPath(shardDir, id) {
  if (!ID_RE.test(String(id || ''))) throw new Error('非法条目 id（分片文件名不安全）: ' + String(id));
  return join(shardDir, id + '.json');
}

/** canonical 序列化：issues 按 id 升序、2 空格缩进、末尾换行。同一分片集合必得同一字节流。 */
export function serializeCanonical(root) {
  const issues = (root && root.issues && typeof root.issues === 'object') ? root.issues : {};
  const sorted = {};
  for (const id of Object.keys(issues).sort()) sorted[id] = issues[id];
  const sv = root && root.schema_version != null ? root.schema_version : '1.0';
  return JSON.stringify({ schema_version: sv, issues: sorted }, null, 2) + '\n';
}

export function sha256Utf8(s) {
  return createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/** registry.d/_meta.json 内容（确定性：无时间戳，仅 count 与 snapshot sha256）。 */
export function metaPayload(count, snapshotSha256) {
  return JSON.stringify({ schema_version: '1.0', kind: 'ledger-shards', count, snapshot_sha256: snapshotSha256 }, null, 2) + '\n';
}

/** 解析快照 JSON（含结构校验）。失败抛错。 */
export function parseSnapshot(raw, label) {
  let root;
  try { root = JSON.parse(raw); } catch (e) { throw new Error((label || 'ISSUE_REGISTRY.json') + ' 不可解析: ' + e.message); }
  if (!root || typeof root !== 'object' || Array.isArray(root) || !root.issues || typeof root.issues !== 'object' || Array.isArray(root.issues)) {
    throw new Error((label || 'ISSUE_REGISTRY.json') + ' 缺少 issues 对象');
  }
  return root;
}

/** 解析单个分片 JSON。失败抛错（fail-closed）。 */
export function parseShard(raw, id) {
  let entry;
  try { entry = JSON.parse(raw); } catch (e) { throw new Error('分片 ' + id + '.json 不可解析: ' + e.message); }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('分片 ' + id + '.json 不是 JSON 对象');
  if (entry.id !== undefined && String(entry.id) !== String(id)) {
    throw new Error('分片 ' + id + '.json 内 id=' + entry.id + ' 与文件名不一致');
  }
  return entry;
}

/** 磁盘扫描分片目录。返回 { exists, entries: Map<id, entry> }（不排序，交给调用方）。 */
export function scanShards(shardDir) {
  if (!existsSync(shardDir)) return { exists: false, entries: new Map() };
  const entries = new Map();
  for (const name of readdirSync(shardDir)) {
    const id = shardIdFromFilename(name);
    if (!id) continue;
    const raw = readFileSync(join(shardDir, name), 'utf8');
    entries.set(id, parseShard(raw, id));
  }
  return { exists: true, entries };
}

/** 是否已处于分片模式（目录存在且至少一个分片）。 */
export function isSharded(shardDir) {
  if (!existsSync(shardDir)) return false;
  for (const name of readdirSync(shardDir)) {
    if (shardIdFromFilename(name)) return true;
  }
  return false;
}

// ---------- git 交互层（唯一碰 git 的地方） ----------

function gitOutBuf(repoRoot, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: repoRoot, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

/** HEAD 中 registry.d/ 下的全部分片 id（不含 _meta）。 */
export function gitListHeadShardIds(repoRoot) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', SHARD_DIR + '/'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return [];
  const ids = [];
  for (const p of r.stdout.split('\0')) {
    const s = p.trim().replace(/\\/g, '/');
    if (!s) continue;
    const id = shardIdFromFilename(s.split('/').pop());
    if (id) ids.push(id);
  }
  return ids;
}

/** 暂存区（index）中的分片 id。 */
export function gitListStagedShardIds(repoRoot) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '-z', '--', SHARD_DIR], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return [];
  const ids = [];
  for (const p of r.stdout.split('\0')) {
    const s = p.trim().replace(/\\/g, '/');
    if (!s) continue;
    const id = shardIdFromFilename(s.split('/').pop());
    if (id) ids.push(id);
  }
  return ids;
}

/**
 * 一次 `git cat-file --batch` 批量读 blob。
 * @param {string} repoRoot
 * @param {Array<{spec:string, key:string}>} items spec 如 'HEAD:registry.d/T-1.json' 或 ':registry.d/T-1.json'（暂存区）
 * @returns {Map<string, Buffer|null>} key -> 内容（找不到为 null，贪心容错）
 */
export function gitCatFileBatch(repoRoot, items) {
  const out = new Map();
  if (!items.length) return out;
  const input = items.map((it) => it.spec).join('\n') + '\n';
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: repoRoot, input: Buffer.from(input, 'utf8'), encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0 || r.error) {
    // 降级：逐条 git show（慢但可靠）
    for (const it of items) {
      const one = spawnSync('git', ['show', it.spec], { cwd: repoRoot, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
      out.set(it.key, one.status === 0 ? one.stdout : null);
    }
    return out;
  }
  const buf = r.stdout;
  let offset = 0;
  for (const it of items) {
    // 找头行 \n
    let nl = buf.indexOf(0x0A, offset);
    if (nl === -1) { out.set(it.key, null); break; }
    const header = buf.toString('utf8', offset, nl).trim();
    offset = nl + 1;
    if (header.endsWith(' missing')) { out.set(it.key, null); continue; }
    const m = /(\S+)\s+(\S+)\s+(\d+)$/.exec(header);
    if (!m) { out.set(it.key, null); break; }
    const size = parseInt(m[3], 10);
    out.set(it.key, Buffer.from(buf.subarray(offset, offset + size)));
    offset += size + 1; // blob 后跟一个 \n
  }
  return out;
}

function readSpecs(repoRoot, pairs) {
  // pairs: Array<{key, spec}> -> Map<key, string>
  const blobs = gitCatFileBatch(repoRoot, pairs);
  const map = new Map();
  for (const [key, buf] of blobs) map.set(key, buf == null ? null : buf.toString('utf8'));
  return map;
}

/**
 * git-aware 聚合：HEAD 全部分片，用 targetId 的磁盘新版覆盖/叠加，canonical 序列化。
 * @returns {{serialized:string, count:number, sha256:string}}
 */
export function aggregateGitAware({ repoRoot, registryPath, targetId, targetRaw }) {
  const shardDir = join(dirname(registryPath), SHARD_DIR);
  const schemaVersion = readSchemaVersion(registryPath);
  const headIds = gitListHeadShardIds(repoRoot);
  const wanted = new Set(headIds);
  if (targetId) wanted.add(targetId);
  const wantIds = [...wanted].sort();
  const others = wantIds.filter((id) => id !== targetId);
  const blobs = others.length
    ? readSpecs(repoRoot, others.map((id) => ({ key: id, spec: 'HEAD:' + SHARD_DIR + '/' + id + '.json' })))
    : new Map();
  const issues = {};
  for (const id of wantIds) {
    let raw;
    if (id === targetId) {
      if (targetRaw != null) {
        raw = targetRaw;
      } else {
        const tp = shardPath(shardDir, id);
        if (!existsSync(tp)) throw new Error('目标分片不存在（先写分片再聚合）: ' + tp);
        raw = readFileSync(tp, 'utf8');
      }
    } else {
      raw = blobs.get(id);
      if (raw == null) continue; // HEAD 列出了但读不到（理论不可达）→ 跳过而非带病聚合
    }
    issues[id] = parseShard(raw, id);
  }
  const serialized = serializeCanonical({ schema_version: schemaVersion, issues });
  return { serialized, count: Object.keys(issues).length, sha256: sha256Utf8(serialized) };
}

/**
 * 暂存区聚合（mixed-diff-gate 用）：HEAD 分片 + 暂存分片覆盖，canonical 序列化。
 * 与工作树无关，不受他端未提交内容污染。返回 {serialized, count, stagedIds, schemaVersion}
 */
export function aggregateFromIndex({ repoRoot, schemaVersion }) {
  const stagedIds = gitListStagedShardIds(repoRoot);
  const headIds = gitListHeadShardIds(repoRoot);
  const wanted = new Set([...headIds, ...stagedIds]);
  const wantIds = [...wanted].sort();
  const specs = [];
  for (const id of wantIds) {
    specs.push({ key: 'staged:' + id, spec: ':' + SHARD_DIR + '/' + id + '.json' });
    specs.push({ key: 'head:' + id, spec: 'HEAD:' + SHARD_DIR + '/' + id + '.json' });
  }
  const blobs = specs.length ? readSpecs(repoRoot, specs) : new Map();
  const issues = {};
  for (const id of wantIds) {
    const stagedRaw = blobs.get('staged:' + id);
    const headRaw = blobs.get('head:' + id);
    const raw = stagedRaw != null ? stagedRaw : headRaw;
    if (raw == null) continue;
    issues[id] = parseShard(raw, id);
  }
  let sv = schemaVersion;
  if (sv == null) {
    const stagedSnap = gitCatFileBatch(repoRoot, [{ key: 'snap', spec: ':' + SNAPSHOT_REL }]).get('snap');
    if (stagedSnap) { try { sv = JSON.parse(stagedSnap.toString('utf8')).schema_version; } catch { /* fallthrough */ } }
  }
  if (sv == null) {
    try { sv = JSON.parse(readFileSync(join(repoRoot, SNAPSHOT_REL), 'utf8')).schema_version; } catch { sv = '1.0'; }
  }
  if (sv == null) sv = '1.0';
  const serialized = serializeCanonical({ schema_version: sv, issues });
  return { serialized, count: Object.keys(issues).length, stagedIds, schemaVersion: sv };
}

/** 磁盘聚合（仅验证用途；会含他端未提交分片，勿用于提交内容生成）。 */
export function aggregateFromDisk({ shardDir, schemaVersion = '1.0' }) {
  const { entries } = scanShards(shardDir);
  const issues = {};
  for (const [id, entry] of [...entries.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) issues[id] = entry;
  return { serialized: serializeCanonical({ schema_version: schemaVersion, issues }), count: entries.size };
}

function readSchemaVersion(registryPath) {
  try {
    const root = JSON.parse(readFileSync(registryPath, 'utf8'));
    return root && root.schema_version != null ? root.schema_version : '1.0';
  } catch { return '1.0'; }
}

/** 聚合结果 vs 现有快照逐条比对，返回 mismatch 列表（空=一致）。 */
export function diffSnapshotVsIssues(snapshotRoot, issuesMap) {
  const snap = (snapshotRoot && snapshotRoot.issues) || {};
  const mismatch = [];
  const ids = new Set([...Object.keys(snap), ...Object.keys(issuesMap)]);
  for (const id of ids) {
    const a = snap[id];
    const b = issuesMap[id];
    if (stableStringify(a) !== stableStringify(b)) mismatch.push(id);
  }
  return mismatch;
}
