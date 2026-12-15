#!/usr/bin/env node
// orchestrator/video-ledger.mjs — 视频任务独立账本视图生成器（T-446）
//
// 设计：真相源仍是 registry.d/<id>.json（四端共用，30+ 工具硬编码 ISSUE_REGISTRY.json）。
//       本工具从主账本快照 ISSUE_REGISTRY.json 派生"视频账本视图"，不迁移、不修改真相源分片。
//       视频任务用 task_card.scope 含 "track:video" 标记。
//
// 用法:
//   node orchestrator/video-ledger.mjs --dry-run          打印视图（不落盘）
//   node orchestrator/video-ledger.mjs --write            生成 video-ledger/VIDEO_TASKS.json + README.md
//   node orchestrator/video-ledger.mjs --check            校验已落盘视图与主账本一致（退出码 0=一致）
//   node orchestrator/video-ledger.mjs --json             以 JSON 输出视图
// 退出码: 0=成功/一致, 1=不一致/失败, 2=用法错误

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const REGISTRY = join(REPO, 'ISSUE_REGISTRY.json');
const VIEW_DIR = join(REPO, 'video-ledger');
const VIEW_JSON = join(VIEW_DIR, 'VIDEO_TASKS.json');
const VIEW_MD = join(VIEW_DIR, 'README.md');
const TRACK = 'track:video';

const argv = process.argv.slice(2);
const isTrack = (t) => Array.isArray(t) && t.includes(TRACK);

function gitHead() {
  const r = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'UNKNOWN';
}

/** 从主账本派生视频任务视图 */
export function buildView() {
  const raw = JSON.parse(readFileSync(REGISTRY, 'utf8'));
  const issues = raw.issues && typeof raw.issues === 'object' && !Array.isArray(raw.issues)
    ? Object.values(raw.issues)
    : [];
  const video = issues
    .filter((t) => isTrack(t?.task_card?.scope))
    .map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      owner: t.owner,
      type: t.type,
      cv: {
        status: t.cross_validation?.status ?? null,
        verifier: t.cross_validation?.verifier ?? null,
        evidence: t.cross_validation?.evidence ?? null,
      },
      evidence: t.evidence ?? {},
      files: Array.isArray(t.files) ? t.files : [],
      scope: t.task_card?.scope ?? [],
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    schemaVersion: 1,
    generatedBy: 'orchestrator/video-ledger.mjs',
    sourceRegistry: 'ISSUE_REGISTRY.json',
    sourceCommit: gitHead(),
    generatedAt: new Date().toISOString(),
    track: TRACK,
    taskCount: video.length,
    tasks: video,
  };
}

function stableJson(view) {
  // 去掉生成元数据（每次生成/提交都会变）后比较，确保 --check 只验任务内容漂移。
  // sourceCommit = 生成时的 HEAD，generatedAt = 生成时间，均非内容。
  const { generatedAt, sourceCommit, ...rest } = view;
  return JSON.stringify(rest, null, 2) + '\n';
}

function renderMarkdown(view) {
  const L = [];
  L.push('# 视频任务账本视图（video-ledger）');
  L.push('');
  L.push('> 本文件由 `node orchestrator/video-ledger.mjs --write` 从主账本 `ISSUE_REGISTRY.json` 派生，');
  L.push('> 只含 `task_card.scope` 标记 `track:video` 的任务。真相源仍是 `registry.d/<id>.json`，');
  L.push('> 不要手改本文件；新增视频任务请打标记后重跑生成器。');
  L.push('');
  L.push(`- 生成时间：${view.generatedAt}`);
  L.push(`- 来源提交：\`${view.sourceCommit}\``);
  L.push(`- 视频任务数：**${view.taskCount}**`);
  L.push('');
  L.push('## 任务清单');
  L.push('');
  L.push('| ID | 状态 | Owner | CV | 标题 |');
  L.push('|---|---|---|---|---|');
  for (const t of view.tasks) {
    const cv = t.cv.status === 'pass' ? `PASS/${t.cv.verifier ?? '?'}` : (t.cv.status ?? '—');
    L.push(`| ${t.id} | ${t.status} | ${t.owner} | ${cv} | ${t.title.replace(/\|/g, '\\|')} |`);
  }
  L.push('');
  L.push('## 待办 / 进行中');
  const active = view.tasks.filter((t) => t.status !== 'done');
  if (active.length === 0) L.push('- （无）当前视频任务全部 done');
  else for (const t of active) L.push(`- ${t.id} [${t.status}] ${t.title}`);
  L.push('');
  L.push('## 验收口径（视频业务线独立账本）');
  L.push('- [ ] 视频任务均打 `track:video` 标记');
  L.push('- [ ] 视图由生成器派生，未手改');
  L.push('- [ ] done 任务均有非作者 CV');
  L.push('- [ ] `node orchestrator/video-ledger.mjs --check` 通过');
  return L.join('\n') + '\n';
}

if (!isMain) {
  // 作为模块被 import（如测试）：只导出 buildView，不跑 CLI
} else if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
  console.log([
    '用法: node orchestrator/video-ledger.mjs <--dry-run|--write|--check|--json> [--help]',
    '  --dry-run  打印视频任务视图（不落盘）',
    '  --write    生成 video-ledger/VIDEO_TASKS.json + README.md',
    '  --check    校验已落盘视图与主账本一致（忽略 generatedAt）',
    '  --json     以 JSON 输出视图',
  ].join('\n'));
  process.exit(argv.length === 0 ? 2 : 0);
}

if (isMain) {
  const view = buildView();

  if (argv.includes('--json')) {
    console.log(JSON.stringify(view, null, 2));
    process.exit(0);
  }
  if (argv.includes('--dry-run')) {
    console.log(`[VIDEO-LEDGER] 视频任务 ${view.taskCount} 个（来源 ${view.sourceCommit.slice(0, 8)}）`);
    for (const t of view.tasks) console.log(`  ${t.id} [${t.status}] ${t.title}`);
    process.exit(0);
  }
  if (argv.includes('--check')) {
    if (!existsSync(VIEW_JSON)) { console.error('[VIDEO-LEDGER] 视图不存在，请先 --write'); process.exit(1); }
    const disk = JSON.parse(readFileSync(VIEW_JSON, 'utf8'));
    const ok = stableJson(disk) === stableJson(view);
    console.log(`[VIDEO-LEDGER] check: ${ok ? '一致' : '不一致'}（视图 ${disk.taskCount} / 账本 ${view.taskCount}）`);
    process.exit(ok ? 0 : 1);
  }
  if (argv.includes('--write')) {
    mkdirSync(VIEW_DIR, { recursive: true });
    writeFileSync(VIEW_JSON, JSON.stringify(view, null, 2) + '\n', 'utf8');
    writeFileSync(VIEW_MD, renderMarkdown(view), 'utf8');
    console.log(`[VIDEO-LEDGER] 已生成 ${VIEW_JSON} + ${VIEW_MD}（${view.taskCount} 任务）`);
    process.exit(0);
  }

  console.error('未知参数: ' + argv.join(' '));
  process.exit(2);
}
