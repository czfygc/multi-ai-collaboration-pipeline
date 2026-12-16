#!/usr/bin/env node
// orchestrator/tools/ledger-shard-migrate.mjs — T-352 一次性台账分片迁移（deprecated-after-use，保留作修复通道）
//
// 默认（migrate）：读取 ISSUE_REGISTRY.json → 生成 registry.d/<id>.json + _meta.json
//   → 逐条深比较校验（必须 0 mismatch）→ 典范化重写快照（一次性大 diff）→ 打印报告。
//   ⚠ 只做文件生成与校验，**不代替 git add/commit**（迁移提交由操作者完成，须先认领对应台账）。
//
// --rebuild-from-snapshot :
//   紧急修复：从 ISSUE_REGISTRY.json 重建全部分片（快照为真相源，用于 registry.d 损坏/丢失）。
//   重写前先把现有分片备份到 registry.d.bak-<ts>/。
//
// --root <dir> : 覆盖仓库根（测试用，默认 cwd）
// --evidence-out <path> : 迁移报告额外写入该文件（建议 archive/evidence/T-xxx/）
//
// 退出码：0=成功，1=校验失败/运行错误，2=参数错误
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { atomicWriteFileSync } from '../lib/atomic-write.mjs';
import { stableStringify } from '../lib/stable-stringify.mjs';
import {
  SHARD_DIR, SHARD_META, SNAPSHOT_REL,
  parseSnapshot, scanShards, serializeCanonical, sha256Utf8,
  shardPath, metaPayload, diffSnapshotVsIssues,
} from '../lib/ledger-aggregate.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const flagValue = (name) => {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : null;
};
const root = resolve(flagValue('--root') ?? '.');
const registryPath = join(root, SNAPSHOT_REL);
const shardDir = join(root, SHARD_DIR);
const evidenceOut = flagValue('--evidence-out');
const rebuild = has('--rebuild-from-snapshot');
const errMsg = (e) => (e && e.message) ? e.message : String(e);

function fail(msg) { console.error('[LEDGER-MIGRATE] ' + msg); process.exit(1); }
if (flagValue('--evidence-out') === null || flagValue('--root') === null) {
  console.error('用法: ledger-shard-migrate.mjs [--rebuild-from-snapshot] [--root <dir>] [--evidence-out <path>]');
  process.exit(2);
}

const report = [];
const log = (s) => { report.push(s); console.log(s); };

if (!existsSync(registryPath)) fail('快照不存在: ' + registryPath);
let snapRaw = readFileSync(registryPath, 'utf8');
let snapRoot;
try { snapRoot = parseSnapshot(snapRaw, SNAPSHOT_REL); } catch (e) { fail(errMsg(e)); }
const ids = Object.keys(snapRoot.issues);
if (ids.length === 0) fail('快照 issues 为空，拒绝迁移');

if (rebuild) {
  if (existsSync(shardDir)) {
    const bak = shardDir + '.bak-' + Date.now();
    renameSync(shardDir, bak);
    log('[LEDGER-MIGRATE] 现有分片目录已备份到 ' + bak);
  }
  mkdirSync(shardDir, { recursive: true });
  for (const id of ids) {
    atomicWriteFileSync(shardPath(shardDir, id), JSON.stringify(snapRoot.issues[id], null, 2) + '\n');
  }
  const canonical = serializeCanonical(snapRoot);
  atomicWriteFileSync(join(shardDir, SHARD_META), metaPayload(ids.length, sha256Utf8(canonical)));
  log('[LEDGER-MIGRATE] 已从快照重建 ' + ids.length + ' 个分片（未重写 ISSUE_REGISTRY.json）');
  finish();
} else {
  if (existsSync(shardDir)) {
    const existing = scanShards(shardDir);
    if (existing.entries.size > 0) {
      fail('registry.d/ 已存在且非空（' + existing.entries.size + ' 个分片）——已迁移过？要强制重建请用 --rebuild-from-snapshot');
    }
  } else {
    mkdirSync(shardDir, { recursive: true });
  }
  // 1) 写分片
  for (const id of ids) {
    atomicWriteFileSync(shardPath(shardDir, id), JSON.stringify(snapRoot.issues[id], null, 2) + '\n');
  }
  log('[LEDGER-MIGRATE] 已生成 ' + ids.length + ' 个分片 → ' + shardDir);
  // 2) 分片 vs 原快照逐条深比较（内容语义，非字节）
  const { entries } = scanShards(shardDir);
  const mismatch = [];
  for (const id of ids) {
    if (!entries.has(id)) { mismatch.push(id + '(missing)'); continue; }
    if (stableStringify(entries.get(id)) !== stableStringify(snapRoot.issues[id])) mismatch.push(id);
  }
  if (mismatch.length) fail('分片与原快照逐条不一致 ' + mismatch.length + ' 条: ' + mismatch.slice(0, 20).join(', '));
  log('[LEDGER-MIGRATE] 逐条深比较 PASS（' + ids.length + ' 条，0 mismatch）');
  // 3) 典范化重写快照（一次性大 diff，接受）
  const canonical = serializeCanonical(snapRoot);
  const changed = canonical !== snapRaw;
  atomicWriteFileSync(registryPath, canonical);
  log('[LEDGER-MIGRATE] 快照已典范化重写（sorted ids + 2 空格 + 末尾换行；字节变化=' + (changed ? '是（一次性预期）' : '否') + '，sha256=' + sha256Utf8(canonical).slice(0, 16) + '…）');
  // 4) _meta.json（确定性内容）
  atomicWriteFileSync(join(shardDir, SHARD_META), metaPayload(ids.length, sha256Utf8(canonical)));
  log('[LEDGER-MIGRATE] registry.d/_meta.json 已生成（count=' + ids.length + '）');
  // 5) 回读校验：磁盘聚合 vs 新快照
  const { entries: re } = scanShards(shardDir);
  const cur = parseSnapshot(readFileSync(registryPath, 'utf8'), SNAPSHOT_REL);
  const after = diffSnapshotVsIssues(cur, Object.fromEntries(re));
  if (after.length) fail('重写后快照与分片不一致 ' + after.length + ' 条: ' + after.slice(0, 20).join(', '));
  log('[LEDGER-MIGRATE] 回读校验 PASS（快照 == 磁盘聚合）');
  log('[LEDGER-MIGRATE] 完成。下一步：git add registry.d ISSUE_REGISTRY.json，并确保 claim manifest 覆盖全部分片条目后再 commit。');
  finish();
}

function finish() {
  if (evidenceOut) {
    try {
      mkdirSync(dirname(resolve(evidenceOut)), { recursive: true });
      writeFileSync(resolve(evidenceOut), report.join('\n') + '\n', 'utf8');
      console.log('[LEDGER-MIGRATE] 报告已写入 ' + evidenceOut);
    } catch (e) {
      console.error('[LEDGER-MIGRATE] 报告写入失败（迁移本身已成功）: ' + errMsg(e));
    }
  }
  process.exit(0);
}
