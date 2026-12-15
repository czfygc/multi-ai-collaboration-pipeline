// orchestrator/tools/generate-daily-summary.mjs
// R6-E: 每日自动化摘要生成器（从运行日志 + 台账聚合生成 Markdown）
// 用法：node generate-daily-summary.mjs [YYYYMMDD]  // 默认昨天

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_FILE = path.resolve(__dirname, '../../archive/run-log/R7-unified-run.log');
const REGISTRY_FILE = path.resolve(__dirname, '../../ISSUE_REGISTRY.json');
const OUT_DIR = path.resolve(__dirname, '../../archive/daily-summary');

function parseLog(dateStr) {
  if (!fs.existsSync(LOG_FILE)) return [];
  const text = fs.readFileSync(LOG_FILE, 'utf8');
  const lines = text.trim().split('\n').filter(l => l);
  const dayLines = lines.filter(l => l.startsWith(dateStr.slice(0, 10))); // YYYY-MM-DD
  return dayLines.map(l => l.split('\t'));
}

function parseRegistry() {
  if (!fs.existsSync(REGISTRY_FILE)) return { issues: [] };
  const text = fs.readFileSync(REGISTRY_FILE, 'utf8');
  return JSON.parse(text);
}

function formatDate(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function formatDateDisplay(d) {
  return d.toISOString().slice(0, 10);
}

function seatFull(seat) {
  const map = { OC: 'OpenCode', HS: 'Harness', KL: 'Kilo', CL: 'Cline', MU: 'Muse' };
  return map[seat] || seat;
}

function main() {
  const argDate = process.argv[2];
  const targetDate = argDate
    ? new Date(argDate.slice(0,4) + '-' + argDate.slice(4,6) + '-' + argDate.slice(6,8))
    : new Date(Date.now() - 86400000); // 昨天
  const dateStr = targetDate.toISOString().slice(0, 10);
  const dateFile = formatDate(targetDate);
  const dateDisplay = formatDateDisplay(targetDate);

  const logRows = parseLog(dateStr);
  const registry = parseRegistry();

  // 按席位聚合
  const bySeat = {};
  let completedCount = 0;
  for (const row of logRows) {
    if (row.length < 10) continue;
    const [ts, seat, subtask, file, cmd, result, exitCode, duration, evidence, notes] = row;
    if (subtask.startsWith('DAILY-SUMMARY')) continue;
    if (!bySeat[seat]) bySeat[seat] = { completed: 0, current: null, tasks: new Set() };
    if (result === 'PASS') {
      bySeat[seat].completed++;
      completedCount++;
    } else {
      bySeat[seat].current = subtask;
    }
    // 提取父任务 ID (T-xxx)
    const m = subtask.match(/^(T-\d+)/);
    if (m) bySeat[seat].tasks.add(m[1]);
  }

  // 台账状态聚合（issues 是对象，需转数组）
  const issues = Object.values(registry.issues || {});
  const taskIssues = {};
  for (const issue of issues) {
    if (!issue.id) continue;
    const taskId = issue.id.split('-')[0] + '-' + issue.id.split('-')[1]; // T-448
    if (!taskIssues[taskId]) taskIssues[taskId] = { inProgress: 0, verifying: 0, blocked: 0, done: 0 };
    const s = issue.status;
    if (s === 'in_progress') taskIssues[taskId].inProgress++;
    else if (s === 'verifying') taskIssues[taskId].verifying++;
    else if (s === 'blocked') taskIssues[taskId].blocked++;
    else if (s === 'done') taskIssues[taskId].done++;
  }

  // 阻塞项
  const blockedItems = issues.filter(i => i.status === 'blocked').map(i => ({
    task: i.id,
    reason: i.blocked_reason || i.notes || '未知',
    owner: i.owner || '未指派',
    createdAt: i.created_at || i.claimed_at || '未知'
  }));

  // 证据包完整性（简单抽查：有目录且有文件）
  const evidenceChecks = [];
  const evidenceBase = path.resolve(__dirname, '../../archive/evidence');
  for (const taskId of Object.keys(taskIssues)) {
    const taskDir = path.join(evidenceBase, taskId);
    if (fs.existsSync(taskDir)) {
      const subdirs = fs.readdirSync(taskDir, { withFileTypes: true }).filter(d => d.isDirectory());
      for (const sd of subdirs.slice(0, 2)) {
        const subPath = path.join(taskDir, sd.name);
        const files = fs.readdirSync(subPath);
        const hasTestOutput = files.some(f => f.includes('test-output') || f.includes('output'));
        const hasDiff = files.some(f => f.includes('diff') || f.includes('patch'));
        const hasSummary = files.some(f => f.includes('summary') || f.includes('Summary') || f.endsWith('.md'));
        evidenceChecks.push({
          task: taskId,
          subtask: sd.name,
          path: path.relative(path.resolve(__dirname, '../../'), subPath),
          testOutput: hasTestOutput ? '✓' : '✗',
          diff: hasDiff ? '✓' : '✗',
          summary: hasSummary ? '✓' : '✗',
          status: (hasTestOutput && hasDiff && hasSummary) ? '完整' : '不完整'
        });
      }
    }
  }

  // 生成 Markdown
  const lines = [];
  lines.push(`# 每日自动化摘要 - ${dateDisplay}`);
  lines.push('');
  lines.push(`> 生成时间：${new Date().toISOString()} | 数据来源：archive/run-log/R7-unified-run.log + ISSUE_REGISTRY.json`);
  lines.push('');
  lines.push('---');
  lines.push('');

  // 一、全局概览
  lines.push('## 一、全局概览');
  lines.push('');
  const activeTasks = Object.values(taskIssues).reduce((sum, t) => sum + t.inProgress + t.verifying, 0);
  const verifyingCount = Object.values(taskIssues).reduce((sum, t) => sum + t.verifying, 0);
  const blockedCount = Object.values(taskIssues).reduce((sum, t) => sum + t.blocked, 0);
  lines.push('| 指标 | 数值 | 说明 |');
  lines.push('|------|------|------|');
  lines.push(`| 活跃任务数 | ${activeTasks} | 状态为 in_progress / verifying 的任务 |`);
  lines.push(`| 当日完成子单数 | ${completedCount} | 所有席位合计 |`);
  lines.push(`| 当日新增阻塞数 | ${blockedCount} | status=blocked |`);
  lines.push(`| 待验收子单数 | ${verifyingCount} | status=verifying |`);
  lines.push(`| 运行日志行数 | ${logRows.length} | 含 DAILY-SUMMARY 行 |`);
  lines.push('');

  // 二、各席位进度
  lines.push('---');
  lines.push('');
  lines.push('## 二、各席位进度（按运行日志聚合）');
  lines.push('');
  for (const [seat, data] of Object.entries(bySeat)) {
    lines.push(`### ${seatFull(seat)} (${seat})`);
    lines.push('');
    lines.push('| 任务 | 完成子单 | 进行中子单 | 预计剩余 | 备注 |');
    lines.push('|------|----------|------------|----------|------|');
    for (const task of data.tasks) {
      const ti = taskIssues[task] || { done: 0, inProgress: 0, verifying: 0 };
      const doing = ti.inProgress + ti.verifying;
      const remaining = doing > 0 ? '进行中' : '-';
      lines.push(`| ${task} | ${data.completed} | ${doing > 0 ? '1' : '-'} | ${remaining} | ${data.current ? data.current : '-'} |`);
    }
    if (data.tasks.size === 0) {
      lines.push('| - | 0 | - | - | 当日无推进 |');
    }
    lines.push('');
  }

  // 三、阻塞与风险
  lines.push('---');
  lines.push('');
  lines.push('## 三、阻塞与风险（阻塞项优先）');
  lines.push('');
  if (blockedItems.length > 0) {
    lines.push('| 任务 | 阻塞原因 | 责任方 | 需要动作 | 创建时间 |');
    lines.push('|------|----------|--------|----------|----------|');
    for (const b of blockedItems) {
      lines.push(`| ${b.task} | ${b.reason} | ${b.owner} | 待处理 | ${b.createdAt} |`);
    }
  } else {
    lines.push('无阻塞项。');
  }
  lines.push('');

  // 四、证据包完整性
  lines.push('---');
  lines.push('');
  lines.push('## 四、证据包完整性（抽查）');
  lines.push('');
  if (evidenceChecks.length > 0) {
    lines.push('| 任务 | 子单 | 证据路径 | test-output | git-diff | summary | 状态 |');
    lines.push('|------|------|----------|-------------|----------|---------|------|');
    for (const c of evidenceChecks) {
      lines.push(`| ${c.task} | ${c.subtask} | ${c.path} | ${c.testOutput} | ${c.diff} | ${c.summary} | ${c.status} |`);
    }
  } else {
    lines.push('暂无证据包可抽查。');
  }
  lines.push('');

  // 五、台账同步状态
  lines.push('---');
  lines.push('');
  lines.push('## 五、台账同步状态');
  lines.push('');
  lines.push('| 任务 | registry status | verifier | evidence_level | 备注 |');
  lines.push('|------|-----------------|----------|----------------|------|');
  for (const [task, counts] of Object.entries(taskIssues)) {
    const issue = issues.find(i => i.id.startsWith(task));
    const verifier = issue?.verifier || '-';
    const status = counts.inProgress > 0 ? 'in_progress' : counts.verifying > 0 ? 'verifying' : counts.blocked > 0 ? 'blocked' : 'done';
    lines.push(`| ${task} | ${status} | ${verifier} | ${evidenceChecks.some(c => c.task === task) ? 'verified' : 'unverified'} | |`);
  }
  lines.push('');

  // 六、关键指标趋势（最近 7 日，简化版：读取已有摘要文件）
  lines.push('---');
  lines.push('');
  lines.push('## 六、关键指标趋势（最近 7 日）');
  lines.push('');
  lines.push('| 日期 | 完成子单数 | 阻塞数 | 平均耗时/子单(min) | 日志行数 |');
  lines.push('|------|------------|--------|-------------------|----------|');
  // 尝试读取过去 6 天的摘要文件
  for (let i = 6; i >= 0; i--) {
    const d = new Date(targetDate.getTime() - i * 86400000);
    const df = formatDate(d);
    const summaryFile = path.join(OUT_DIR, `DAILY-${df}.md`);
    if (fs.existsSync(summaryFile) && df !== dateFile) {
      // 简化：不解析历史摘要，占位
      lines.push(`| ${formatDateDisplay(d)} | - | - | - | - |`);
    } else if (df === dateFile) {
      // 当天数据
      const avgDuration = logRows.length > 0
        ? Math.round(logRows.reduce((sum, r) => sum + parseInt(r[7] || '0'), 0) / logRows.length / 60000)
        : 0;
      lines.push(`| ${dateDisplay} | ${completedCount} | ${blockedCount} | ${avgDuration} | ${logRows.length} |`);
    }
  }
  lines.push('');

  // 七、待办提醒
  lines.push('---');
  lines.push('');
  lines.push('## 七、待办提醒（自动提取）');
  lines.push('');
  const todos = [];
  for (const [task, counts] of Object.entries(taskIssues)) {
    if (counts.inProgress > 0 || counts.verifying > 0) {
      const issue = issues.find(i => i.id.startsWith(task));
      const owner = issue?.owner || '未指派';
      todos.push(`- [ ] ${task}: 进行中 (owner: ${owner})`);
    }
    if (counts.blocked > 0) {
      todos.push(`- [ ] ${task}: 有阻塞项，需关注`);
    }
  }
  if (todos.length === 0) {
    todos.push('- [ ] 暂无进行中任务');
  }
  lines.push(todos.join('\n'));

  // H-3 (T-505): 网页席通道状态诚实可见 + 降级路（只读探针历史；未跑不等于通）。
  lines.push('');
  lines.push('## 网页席桥通道状态（T-505 H-3）');
  lines.push('');
  try {
    const hp = path.resolve(__dirname, '../run-events/bridge-probe/history.jsonl');
    const rows = fs.existsSync(hp) ? fs.readFileSync(hp, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    const last = rows[rows.length - 1] || null;
    if (!last) {
      lines.push('- 通道状态：**未探测**（探针未跑不等于通；本日无真实往返记录）。');
    } else {
      lines.push(`- 最近探针：${last.at} · ${last.seat} · ${last.ok ? '通' : '未通'} · 耗时 ${last.elapsedMs}ms。`);
      let fails = 0; for (let i = rows.length - 1; i >= 0 && rows[i].seat === last.seat && rows[i].ok === false; i--) fails++;
      if (fails >= 2) lines.push(`- ⚠️ 连续 ${fails} 次探针未通：通道可能断开，状态页已标红。`);
    }
  } catch (e) { lines.push('- 通道状态：读取失败（' + String(e.message).slice(0, 80) + '）。'); }
  lines.push('- 降级路：桥断期间文件类交付走 Drive 回传区或对话直传；本段只表明通道状态，不代表文件已送达验收方。');
  lines.push('- 红线：任何自然语言确认都不算通道证据，只有一次性口令探针真实往返才算。');

  // 写入文件
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outFile = path.join(OUT_DIR, `DAILY-${dateFile}.md`);
  fs.writeFileSync(outFile, lines.join('\n'), 'utf8');
  console.log('Generated:', outFile);
}

main();