// orchestrator/lib/mixed-diff-gate.mjs — 台账混合 diff 绑定闸（T-204 之后）
//
// 背景（2026-11-10 会话铁证）：其他客户端在工作树悬挂一份未提交的
// ISSUE_REGISTRY.json diff（T-334~T-350 合计 507 行新条目 + 关联清单）时，
// 任何客户端都无法原子地认领自己的条目并提交——git 以文件为单位暂存，
// 混提即夹带他人未提交工作。宪法 claim-by-commit 假设串行，现实是并发。
//
// 规则：
//   git index(暂存区) 中的台账条目 diff  ⊆ 本次提交认领的条目（claim manifest）
//   T-352 扩展（分片模式见 lib/ledger-aggregate.mjs）：
//     ① staged registry.d/<id>.json 的条目集合 ⊆ claim manifest；
//     ② 只暂存分片不暂存快照 → 拦截（必须同提交）；
//     ③ staged ISSUE_REGISTRY.json == HEAD ∪ staged 分片的 git-aware 聚合（手工改快照/聚合器损坏均拦；
//        提交边界 LEDGER-SYNC（pre-commit-check.mjs）先自动重放聚合，本闸为 tripwire）。
//   否则硬拦截，并打印全部 foreign 条目。
//
//   - 台账未暂存 → 闸门不适用（不拦截）。
//   - 可解析 diff = 条目级结构对比（HEAD 版 vs 暂存版，JSON 深比较），
//     不靠正则猜 hunk 位置，天然覆盖新增/删除/修改/删除条目四种形态。
//   - 无 claim manifest → fail-closed（拒绝；提示必须经 edit-issue.mjs 认领）。
//   - 显式放行需 PRE_COMMIT_ALLOW_FOREIGN_REGISTRY=<id,id>（逗号分隔、精确列举，
//     全部匹配才放行，并在输出里打印放行的 foreign 清单，不静默）。
//
// 本模块为纯逻辑（节点 execFileSync 风格与 staged-files.mjs 一致），
// CLI 壳在 orchestrator/pre-commit-check.mjs。

import { spawnSync } from 'node:child_process';
import { readClaimManifest } from './claim-manifest.mjs';
import { aggregateFromIndex, shardIdFromFilename, SHARD_DIR } from './ledger-aggregate.mjs';
import { stableStringify } from './stable-stringify.mjs';

const REGISTRY_REL = 'ISSUE_REGISTRY.json';

function normPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^[A-Za-z]:\//, '').toLowerCase();
}

function gitOut(cwd, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    encoding: 'utf8',
    cwd,
    maxBuffer: 128 * 1024 * 1024,
  });
  return r.status === 0 ? r.stdout : null;
}

/**
 * 计算 staged 版 vs HEAD 版台账的【条目级】变更 id 集合（新增/修改/删除）。
 * 解析失败 → 抛异常（fail-closed）。
 */
export function diffEntryIds(stagedRaw, headRaw) {
  const staged = JSON.parse(stagedRaw);
  const head = JSON.parse(headRaw);
  const stagedIssues = (staged && staged.issues && typeof staged.issues === 'object' && !Array.isArray(staged.issues)) ? staged.issues : {};
  const headIssues = (head && head.issues && typeof head.issues === 'object' && !Array.isArray(head.issues)) ? head.issues : {};
  const ids = new Set([...Object.keys(stagedIssues), ...Object.keys(headIssues)]);
  const changed = [];
  for (const id of ids) {
    const a = headIssues[id];
    const b = stagedIssues[id];
    if (a === undefined || b === undefined) { changed.push(id); continue; }
    if (stableStringify(a) !== stableStringify(b)) changed.push(id);
  }
  return changed;
}

/**
 * 运行「台账混合 diff 绑定闸」。
 * @param {{repoCwd?:string, env?:object}} opts
 * @returns {{ok:boolean, skipped?:boolean, error?:string, changed?:string[], allowed?:string[], foreign?:string[], bypassed?:string[], manifestUpdated?:string|null, warning?:string}}
 */
// shardIdFromFilename 已排除 _meta.json；basename 兼容 Windows 反斜杠
function shardIdOfStaged(fileRel) {
  const norm = String(fileRel || '').replace(/\\/g, '/');
  if (!norm.startsWith(SHARD_DIR + '/')) return null;
  return shardIdFromFilename(norm.split('/').pop());
}

export function runMixedDiffGate(opts = {}) {
  const cwd = opts.repoCwd || process.cwd();
  const env = opts.env || process.env;

  const nameOnlyRaw = gitOut(cwd, ['diff', '--cached', '--name-only', '-z']);
  const staged = (nameOnlyRaw || '').split('\0').filter(Boolean);
  const stagedShardIds = staged.map(shardIdOfStaged).filter(Boolean);
  const headShards = (() => {
    const r = spawnSync('git', ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', SHARD_DIR + '/'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0 || !r.stdout) return [];
    return r.stdout.split('\0').map((s) => s.trim()).filter(Boolean).map((p) => shardIdFromFilename(p.split('/').pop())).filter(Boolean);
  })();
  const shardedRegime = headShards.length > 0 || stagedShardIds.length > 0;
  const hasStagedRegistry = staged.some((f) => normPath(f) === normPath(REGISTRY_REL));

  if (!hasStagedRegistry && stagedShardIds.length === 0) {
    return { ok: true, skipped: true };
  }

  const manifest = readClaimManifest(cwd);
  if (!manifest) {
    return {
      ok: false,
      error: '台账已暂存但缺少 claim manifest（认领证明）——暂存台账必须经 orchestrator/edit-issue.mjs 认领后提交；禁止手工 git add 台账',
    };
  }
  const manifestIds = new Set(manifest.ids);

  // T-352 ①：暂存分片 ⊆ claim manifest 认领条目（文件级，天然对应单条条目）
  const foreignShards = [...new Set(stagedShardIds)].filter((id) => !manifestIds.has(id));
  if (foreignShards.length) {
    return {
      ok: false,
      error: '拦截：staged registry.d/ 含非本次认领的条目分片 ' + foreignShards.join(', ') + '（他端悬挂的未提交工作——混入即被迫为他人结账）',
      foreign: foreignShards,
    };
  }
  // T-352 ②：分片与快照必须同提交（只暂存分片不暂存快照 → 快照与真相漂移）
  if (shardedRegime && stagedShardIds.length > 0 && !hasStagedRegistry) {
    return {
      ok: false,
      error: '拦截：registry.d/ 分片已暂存但聚合快照 ISSUE_REGISTRY.json 未暂存——两者必须同提交。修复：git add ISSUE_REGISTRY.json（或跑 node orchestrator/tools/ledger-shard-snapshot.mjs --write 后再 add）',
    };
  }
  // T-352 ③：快照 == git-aware 聚合（HEAD ∪ staged 分片），否则为手工编辑或聚合器损坏。
  // 纯快照同步提交（无分片变更）允许：此时聚合 == HEAD，staged 快照若与之相等则放行（changed=[]）。
  if (shardedRegime && hasStagedRegistry) {
    let agg;
    try {
      agg = aggregateFromIndex({ repoRoot: cwd });
    } catch (e) {
      return { ok: false, error: '快照 git-aware 聚合失败（fail-closed）: ' + (e && e.message ? e.message : String(e)) };
    }
    const stagedRawAgg = gitOut(cwd, ['show', ':' + REGISTRY_REL]);
    if (stagedRawAgg === null) {
      return { ok: false, error: 'staged 版台账不可读（git show :ISSUE_REGISTRY.json 失败）——拒绝提交' };
    }
    if (stagedRawAgg !== agg.serialized) {
      return {
        ok: false,
        error: '拦截：staged ISSUE_REGISTRY.json ≠ git-aware 聚合（HEAD ∪ staged 分片）——快照必须由 edit-issue.mjs / ledger-shard-snapshot.mjs 自动生成，禁止手工编辑。修复：node orchestrator/tools/ledger-shard-snapshot.mjs --write 后重新 git add ISSUE_REGISTRY.json',
      };
    }
  }

  const stagedRaw = gitOut(cwd, ['show', ':' + REGISTRY_REL]);
  if (stagedRaw === null) {
    return { ok: false, error: 'staged 版台账不可读（git show :ISSUE_REGISTRY.json 失败）——拒绝提交' };
  }
  const headRaw = gitOut(cwd, ['show', 'HEAD:' + REGISTRY_REL]);
  if (headRaw === null) {
    return { ok: false, error: 'HEAD 台账不可读（本仓无台账基线，拒绝提交——不存在可信对比基线）' };
  }

  let changed;
  try {
    changed = diffEntryIds(stagedRaw, headRaw).sort();
  } catch (e) {
    return { ok: false, error: '台账条目级 diff 解析失败: ' + (e && e.message ? e.message : String(e)) };
  }

  const allowed = manifestIds;
  const foreign = changed.filter((id) => !allowed.has(id));
  const allowedNow = changed.filter((id) => allowed.has(id));

  if (foreign.length === 0) {
    return { ok: true, changed, allowed: allowedNow, bypassed: [], manifestUpdated: manifest.updated };
  }

  const allowRaw = String(env.PRE_COMMIT_ALLOW_FOREIGN_REGISTRY || '');
  const allowSet = new Set(allowRaw.split(',').map((s) => s.trim()).filter(Boolean));
  const bypassed = foreign.filter((id) => allowSet.has(id));
  const remaining = foreign.filter((id) => !allowSet.has(id));
  if (remaining.length > 0) {
    return {
      ok: false,
      error: '拦截：staged 台账含非本次认领的条目 ' + remaining.join(', ') + '（他端悬挂的未提交工作——混入即被迫为他人结账）',
      foreign: remaining,
      changed,
      allowed: allowedNow,
    };
  }
  return {
    ok: true,
    changed,
    allowed: allowedNow,
    bypassed,
    manifestUpdated: manifest.updated,
    warning: '已按 PRE_COMMIT_ALLOW_FOREIGN_REGISTRY 显式放行: ' + bypassed.join(', '),
  };
}
