#!/usr/bin/env node
// orchestrator/tools/dsh-lean-guard.mjs — T-388：dsh-web-lean(3081) 单实例守护
//
// 病灶（2026-11-15 实证）：3081 有两条启动通道，谁先抢到端口谁活：
//   通道A: supervisor job `dsh-web-lean` -> bin\dsh-web-lean.bat（钉 npx 缓存路径）
//   通道B: HARNESS\recovery\start_dsh_web_lean.ps1:41 -> Start-Process cmd /c
//          "npx -y @deepseek-ai/dsh@0.1.6-alpha.2 --profile web-lean --port 3081"
//          并把 pid 写 HARNESS/recovery/dsh_recovery_start_lean_pid.txt
// 结果：通道B 抢先占住 3081，通道A 永远 EADDRINUSE，supervisor 指数退避（restarts=19）。
//
// 根治口径：不再靠"谁先抢到"，改成**幂等单实例**——
//   1) 启动前探测 3081：已有实例在听 → 直接退出 0（视为「已在服务」，不算失败，
//      不会被 supervisor 当成崩溃而疯狂重启）。
//   2) 端口被**非 dsh** 的进程占用 → 明确报错 + 非零退出 + 打印占用者 pid，
//      让人一眼看出病灶，而不是留给子进程 EADDRINUSE。
//   3) 端口空闲 → 正常 exec 真正的 dsh 启动命令。
//
// 用法（两条通道都调它，保证口径一致）：
//   node bin/dsh-lean-guard.mjs                # 守护（默认驻守：见下）
//   node bin/dsh-lean-guard.mjs --check-only   # 只体检并打印，不启动不驻守（排障用）
//
// 驻守语义（T-388 关键）：supervisor 眼里这个 job 应该一直「running」。
//   - 端口空闲               → 拉起 dsh 并等它（dsh 崩 → guard 带同样退出码退出，交给 supervisor 退避重启）
//   - 端口已有**自家** dsh    → 不重复拉，改为**看住**它：每 ADOPT_POLL_MS 探一次；
//                              它一旦消失 → 本 guard 立刻接管拉起（无空窗）；期间保持 running
//   - 端口被**外人**占用      → 打印占用者 pid，退出 1（让 supervisor 记 port_conflict，别瞎重启）
//
// 退出码：0=正常（dsh 退出 0 / 被 --check-only 提前收工） / 1=端口被别人的进程占 / 2=用法或环境错误

import { spawnSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildParentExitHandler } from '../lib/dsh-lean-guard-core.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
// Windows PowerShell 5.1 querying Get-NetTCPConnection takes >5s under load here
// (measured 5515ms), which made ownerPid() return null -> OWNER_PID=?.
// Prefer PowerShell 7 (~2300ms); fall back to 5.1 only when 7 is absent.
const PS_EXE = process.env.TITAN_PS_EXE
  || (spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore' }).status === 0 ? 'pwsh' : 'powershell');
const PS_TIMEOUT_MS = 12000;
const PORT = Number(process.env.TITAN_DSH_LEAN_PORT || 3081);
const PROFILE = process.env.TITAN_DSH_LEAN_PROFILE || 'web-lean';
const ADOPT_POLL_MS = Math.max(500, Number(process.env.TITAN_DSH_LEAN_ADOPT_POLL_MS || 5000));

// 钉死的 npx 缓存入口（升级时同步改这里与 bin\dsh-web-lean.bat）
const PINNED_BIN = process.env.TITAN_DSH_BIN
  || (process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '\\npm-cache\\_npx\\750cc96126099c02\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js' : '');
// T-371：supervisor 以 SYSTEM 跑，SYSTEM 的 ~/.dsh 不存在 → 必须显式指到用户家目录
const DSH_HOME = process.env.DSH_HOME || (process.env.USERPROFILE ? process.env.USERPROFILE + '\\.dsh' : '');

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check-only');

function probe(port, host, timeoutMs) {
  return new Promise((res) => {
    let settled = false;
    const done = (listening, reason) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch { /* 忽略 */ }
      res({ listening, reason });
    };
    const sock = connect({ port, host });
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true, 'connected'));
    sock.once('timeout', () => done(false, 'timeout'));
    sock.once('error', (e) => {
      const c = e && e.code;
      done(c === 'ECONNREFUSED' || c === 'EADDRNOTAVAIL' || c === 'EHOSTUNREACH' ? false : true, c || 'error');
    });
  });
}

function ownerPid(port) {
  if (process.platform !== 'win32') return null;
  try {
    const r = spawnSync(PS_EXE, ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`],
      { encoding: 'utf8', timeout: PS_TIMEOUT_MS, windowsHide: true });
    const pid = Number(String(r.stdout || '').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch { return null; }
}

// 判断端口上的进程是不是我们自己的 dsh（命令行含 @deepseek-ai\dsh 或 bin.js）
function ownerIsOurDsh(pid) {
  if (!pid || process.platform !== 'win32') return false;
  try {
    const r = spawnSync(PS_EXE, ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction SilentlyContinue).CommandLine`],
      { encoding: 'utf8', timeout: PS_TIMEOUT_MS, windowsHide: true });
    const cmd = String(r.stdout || '').trim();
    return /@deepseek-ai[\\/]dsh|dsh[\\/]lib[\\/]bin\.js|dsh-web-lean/i.test(cmd);
  } catch { return false; }
}

function log(msg) { console.log('[DSH-LEAN] ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// T-388：两套通道可能同时各起一个 guard（supervisor 的 + ps1 的），若都在驻守，
// dsh 一死就会双拉起抢端口。用 pid 锁把 guard 自身也做成单实例：
//   锁已存在且该 pid 仍活着 → 本 guard 立刻退出 0（有人已经在管这个端口了）。
const LOCK_PATH = resolve(REPO_ROOT, 'tmp', 'dsh-lean-guard-' + PORT + '.lock');

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

function acquireGuardLock() {
  try {
    if (existsSync(LOCK_PATH)) {
      const raw = readFileSync(LOCK_PATH, 'utf8').trim();
      const prev = Number((raw.match(/(\d+)/) || [])[1]);
      if (prev !== process.pid && pidAlive(prev)) {
        log('已有 guard 在管端口 ' + PORT + '（guard pid=' + prev + '），本次不重复驻守');
        log('GUARD_SINGLETON=already-running PID=' + prev);
        return false;
      }
      log('发现过期 guard 锁（pid=' + (prev || '?') + ' 已不在），接管');
    }
    mkdirSync(resolve(REPO_ROOT, 'tmp'), { recursive: true });
    writeFileSync(LOCK_PATH, 'pid=' + process.pid + '\n', 'utf8');
    return true;
  } catch (e) {
    log('guard 锁处理失败（继续运行，不影响主流程）: ' + (e && e.message || e));
    return true;
  }
}

function releaseGuardLock() {
  try {
    if (!existsSync(LOCK_PATH)) return;
    const prev = Number(((readFileSync(LOCK_PATH, 'utf8').match(/(\d+)/) || [])[1]));
    if (prev === process.pid) rmSync(LOCK_PATH, { force: true });
  } catch { /* 忽略 */ }
}

// 拉起真正 dsh，返回其退出码（正常退出/崩溃都由调用方决定怎么报）
function launch() {
  if (!existsSync(PINNED_BIN)) {
    log('找不到钉死的 dsh 入口: ' + PINNED_BIN);
    log('若已升级 npx 缓存，请同步更新 orchestrator/tools/dsh-lean-guard.mjs 的 PINNED_BIN，或 bin\\dsh-web-lean.bat 的对应路径');
    return null;
  }
  log('拉起 dsh: profile=' + PROFILE + ' port=' + PORT + '（DSH_HOME=' + DSH_HOME + '）');
  const child = spawn(process.execPath, [PINNED_BIN, '--profile', PROFILE, '--port', String(PORT), '--no-open'], {
    cwd: REPO_ROOT,
    env: { ...process.env, DSH_HOME },
    stdio: 'inherit',
    windowsHide: true,
  });
  log('已拉起 dsh pid=' + (child.pid || '?'));
  return child;
}

function waitExit(child) {
  return new Promise((res) => {
    child.on('exit', (c) => res(c === null || c === undefined ? 0 : c));
    child.on('error', (e) => { log('spawn 失败: ' + (e && e.message || e)); res(2); });
  });
}

async function classify() {
  const r = await probe(PORT, '127.0.0.1', 1200);
  if (!r.listening) return { state: 'free' };
  const pid = ownerPid(PORT);
  const ours = ownerIsOurDsh(pid);
  return { state: ours ? 'ours' : 'foreign', pid };
}

async function main() {
  if (!checkOnly && !acquireGuardLock()) return 0;
  // 父进程看护：supervisor 停 job 时只 kill 了 cmd.exe（Windows 上 TerminateProcess 不连带子进程），
  // guard 与 dsh 会变成孤儿，导致下一次启动的新 guard 撞锁后秒退、supervisor 空转。
  // 两条通道口径不同，用 TITAN_DSH_LEAN_PARENT_WATCH 显式控制：
  //   bat 通道（supervisor→cmd.exe /c）默认开：父进程一死就收工，交给下一轮 guard 接管
  //   ps1 通道（Start-Process，powershell 启动完就退出）必须设 0，否则 guard 会立刻自尽
  const spawnParent = Number(process.ppid || 0);
  const parentWatch = process.env.TITAN_DSH_LEAN_PARENT_WATCH !== '0';
  if (!checkOnly && parentWatch && spawnParent > 0 && pidAlive(spawnParent)) {
    let watchTimer = null;
    let exitHandled = false;
    const onParentExit = buildParentExitHandler({
      classify,
      onKeep: () => { if (watchTimer) clearInterval(watchTimer); },
      onRetire: () => { releaseGuardLock(); process.exit(0); },
      log,
    });
    watchTimer = setInterval(() => {
      if (pidAlive(spawnParent)) return;
      if (exitHandled) return;
      exitHandled = true;
      onParentExit(spawnParent);
    }, ADOPT_POLL_MS);
  }
  try {
    return await runLoop();
  } finally {
    if (!checkOnly) releaseGuardLock();
  }
}

async function runLoop() {
  for (;;) {
    const c = await classify();

    if (c.state === 'foreign') {
      log('端口 ' + PORT + ' 被**非 dsh** 进程占用（pid=' + (c.pid || '?') + '），拒绝启动以免 EADDRINUSE');
      log('处置：确认该进程是否该占 ' + PORT + '，必要时结束它或改本 profile 端口');
      log('PORT_CONFLICT=' + PORT + ' OWNER_PID=' + (c.pid || '?'));
      return 1;
    }

    if (c.state === 'ours') {
      // 已有自家实例在服务：不重复拉，改为看住它，保持本 job 一直 running。
      log('端口 ' + PORT + ' 已有本 profile 的 dsh 在服务（pid=' + (c.pid || '?') + '），转入驻守不重复启动');
      log('SINGLETON=already-running PID=' + (c.pid || '?'));
      if (checkOnly) return 0;
      while (true) {
        await sleep(ADOPT_POLL_MS);
        const n = await classify();
        if (n.state === 'free') { log('被驻守的实例已消失，接管拉起'); break; }
        if (n.state === 'foreign') { log('驻守期间端口被外人接管（pid=' + (n.pid || '?') + '），退出让上层处置'); return 1; }
        if (n.pid && c.pid && n.pid !== c.pid) {
          log('驻守目标换人：' + c.pid + ' → ' + n.pid + '（仍为本 profile dsh，继续驻守）');
          c.pid = n.pid;
        }
      }
      continue;
    }

    // free
    log('端口 ' + PORT + ' 空闲，启动 profile=' + PROFILE);
    if (checkOnly) { log('CHECK_ONLY=free'); return 0; }
    const child = launch();
    if (!child) return 2;
    const code = await waitExit(child);
    log('dsh 退出 code=' + code);
    return code;
  }
}

main().then((code) => { releaseGuardLock(); process.exit(code); }).catch((e) => {
  log('未捕获异常: ' + (e && e.stack || e));
  releaseGuardLock();
  process.exit(2);
});

for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  try { process.on(sig, () => { releaseGuardLock(); process.exit(0); }); } catch { /* 平台不支持 */ }
}
