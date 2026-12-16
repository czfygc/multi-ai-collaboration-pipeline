#!/usr/bin/env node
// orchestrator/web-seat-console.mjs — T-253 UI-1888：本地网页席控制台（127.0.0.1:1888）
//
// 目标（paperclip research §0/§5.2 的 UI 落点 + T-212 Console 的最小形态）：
//   页面顶部 4 个席按钮（DeepSeek 可用；2026-11-08 起 Qwen 也接入实跑；Gemini/ChatGPT 置灰「待接入」）；
//   状态区展示纸上自检（/api/status：cdp/version、当前席 chat tab、editor 探针）；
//   消息发送/回复展示走 paperclip web_seat adapter（orchestrator/adapters/web-seat.mjs），
//   消息只走 CDP（不经页面手工打字）；1888 仅绑回环，禁 0.0.0.0；每席独立适配器实例 + 独立页面 tab。
//
// 用法：
//   node orchestrator/web-seat-console.mjs [--port 1888] [--host 127.0.0.1] [--start-browser]
//
// 退出码：0 正常；1 启动失败。

import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runSeatLoop } from './lib/seat-loop.mjs';
import { startCDPManager, CDPManager } from './lib/cdp-manager.mjs';
import { dispatch, getDispatchStatus, workLoop, getQueueStats } from './lib/dispatch.mjs';
import { PAGE } from './ui/console/page.mjs';
import { getSeatPermissionMode } from './lib/seat-permissions.mjs';
import { SEATS, buildSeatAdapters, preambleFor, type } from './lib/seat-wiring.mjs';
import { CDP } from './cdp-client.mjs';
// R2 (T-448): 健康状态聚合 + 通道自检探针
import * as R2Health from './lib/web-seat-health.mjs';
// R2 (T-448): 发送方全局唯一 ID/内容哈希 + 重发去重回执
import { genMsgId, hashContent, registerSend, updateSendStatus, isValidMsgId } from './lib/message-send.mjs';
import { capsOf } from './lib/seat-capabilities.mjs';
// H-1 (T-505): RERENDERING 自动退避重试
import { retryOnRerender } from './lib/bridge-retry.mjs';
// H-3 (T-505): 探针状态进状态端点
import { probeStatus } from './lib/bridge-probe.mjs';
import { getQueueStatus, getDeadLetters } from './lib/queue-manager.mjs';
import { readStopState } from './lib/emergency-stop.mjs';

// T-374：supervisor 运行态只读聚合（文件缺失/坏 JSON 不致命，返回 available:false）
const SUPERVISOR_DIR = path.join('orchestrator', 'run-events', 'supervisor');
function readJsonSafe(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }
function readSupervisorState() {
  const jobsSpec = readJsonSafe(path.join(SUPERVISOR_DIR, 'jobs.json'));
  const state = readJsonSafe(path.join(SUPERVISOR_DIR, 'state.json'));
  const jobsList = jobsSpec && Array.isArray(jobsSpec.jobs) ? jobsSpec.jobs : [];
  const stateJobs = state && state.jobs && typeof state.jobs === 'object' ? state.jobs : {};
  return {
    available: !!(jobsSpec && state),
    updated_at: state?.updated_at || null,
    jobs: jobsList.map((j) => {
      const st = stateJobs[j.id] || {};
      return { id: j.id, label: j.label || j.id, enabled: j.enabled !== false,
               restart: j.restart || null, max_restarts: Number.isFinite(j.max_restarts) ? j.max_restarts : null,
               status: st.status || 'stopped', pid: st.pid ?? null,
               restarts: Number.isFinite(st.restarts) ? st.restarts : 0,
               last_beat_at: st.last_beat_at || null, last_error: st.last_error || null };
    }),
  };
}
// T-374：探测端口（GET，超时 2.5s）——/api/runtime-status 与 /api/agents 共用
async function probePort(port, urlPath, label) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method: 'GET', signal: AbortSignal.timeout(2500), redirect: 'manual' });
    return { label: label || `${port}${urlPath}`, ok: r.status < 500, status: r.status };
  } catch { return { label: label || `${port}${urlPath}`, ok: false, status: 0 }; }
}

// T-386：启动时把「缺失」的席位 chat 页开到 9222 浏览器（已存在的不重复开，
// 防止一席两 Tab 抢输入目标）。只导航、不登录——登录墙/反爬墙交给 Director 手动处理。
// --no-ensure-tabs 可关；POST /api/ensure-tabs 可手动重建。
async function ensureSeatTabs({ port = 9222, host = '127.0.0.1', log = console.log } = {}) {
  const results = [];
  const rec = (id, status, detail) => { results.push({ id, status, detail }); log(`[ensure-tabs] ${id}: ${status}${detail ? ' — ' + detail : ''}`); };
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let pages = null;
  try { pages = await fetch(`http://${host}:${port}/json/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()); }
  catch (e) { log(`[ensure-tabs] CDP /json/list 不可用（${e?.message || e}），跳过自动打开席位页`); return { ok: false, results }; }
  const missing = [];
  for (const s of SEATS.filter((x) => x.enabled)) {
    let hostPart = s.urlOpen; try { hostPart = new URL(s.urlOpen).host; } catch {}
    const re = new RegExp(escapeRe(hostPart), 'i');
    const found = Array.isArray(pages) && pages.some((p) => p && p.type === 'page' && re.test(p.url || ''));
    if (found) rec(s.id, 'exists'); else missing.push(s);
  }
  if (missing.length === 0) return { ok: true, results };
  let browserWs = null;
  try { browserWs = (await fetch(`http://${host}:${port}/json/version`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json())).webSocketDebuggerUrl; }
  catch (e) { log(`[ensure-tabs] /json/version 失败（${e?.message || e}），跳过`); return { ok: false, results }; }
  const cdp = new CDP(browserWs);
  try {
    await cdp.connect({ maxAttempts: 2, attemptTimeoutMs: 8000 });
    for (const s of missing) {
      try { await cdp.send('Target.createTarget', { url: s.urlOpen, newWindow: false }, undefined, 10000); rec(s.id, 'opened', s.urlOpen); }
      catch (e) { rec(s.id, 'error', String(e?.message || e)); }
    }
    return { ok: true, results };
  } catch (e) { log(`[ensure-tabs] CDP 连接失败（${e?.message || e}）`); return { ok: false, results }; }
  finally { cdp.close(); }
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 上传暂存目录（本地、只落此处；文件仅用于本次 CDP 直传，deepseek 侧消费后由用户自行清理）。
const UPLOAD_DIR = process.env.WEB_SEAT_UPLOAD_DIR
  || path.resolve(REPO_ROOT, '..', 'tmp', 'Temp', 'opencode', 'uploads');
const MAX_FILES = 9;             // deepseek 一次会话附件上限（EAgent 同款经验值）
const MAX_FILE_BYTES = 20 * 1024 * 1024;   // 单文件 20 MB
const MAX_TOTAL_BYTES = 45 * 1024 * 1024;  // 总附件 45 MB
const MAX_BODY_BYTES = 64 * 1024 * 1024;   // JSON+base64 体限制

// 文件名消毒：去路径、替换非法字符；最终仍带时间前缀落盘，绝不接受 .. 上跳。
function sanitizeFileName(name, index) {
  const base = String(name ?? 'file').split(/[\\/]/).pop() || 'file';
  const clean = base.replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '_').slice(0, 120) || 'file';
  return `${Date.now()}-${index}-${clean}`;
}

// 落盘 body.files（[{name, contentBase64}]）→ 返回 {paths, names, totalBytes}；失败抛 HttpError。
function badRequest(status, errorCode, errorMessage) { const e = new Error(errorMessage); e.status = status; e.errorCode = errorCode; return e; }

function materializeAttachments(files) {
  const list = Array.isArray(files) ? files : [];
  if (list.length === 0) return { paths: [], names: [], totalBytes: 0 };
  if (list.length > MAX_FILES) throw badRequest(400, 'TOO_MANY_FILES', `附件超过 ${MAX_FILES} 个（${list.length}）`);
  const out = [];
  let total = 0;
  mkdirSync(UPLOAD_DIR, { recursive: true }); // 上传目录只由控制台创建一次，可重入
  for (let i = 0; i < list.length; i++) {
    const f = list[i] || {};
    const b64 = typeof f.contentBase64 === 'string' ? f.contentBase64 : null;
    if (!b64) throw badRequest(400, 'BAD_BASE64', `附件 ${i + 1} 缺少 contentBase64`);
    // Node 的 base64 解码器对非法字符过于宽松，先严格校验再估算大小
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
      throw badRequest(400, 'BAD_BASE64', `附件 ${i + 1} contentBase64 非法`);
    }
    // base64 长度预估字节数，避免超限大文件全部解码才报 size
    const est = Math.floor((b64.length * 3) / 4);
    if (est > MAX_FILE_BYTES) throw badRequest(413, 'FILE_TOO_LARGE', `附件 ${i + 1} 超过 ${MAX_FILE_BYTES / 1048576} MB（估算 ${Math.floor(est / 1048576)} MB）`);
    if (total + est > MAX_TOTAL_BYTES) throw badRequest(413, 'ATTACHMENTS_TOO_LARGE', `附件总大小超过 ${MAX_TOTAL_BYTES / 1048576} MB`);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > MAX_FILE_BYTES) throw badRequest(413, 'FILE_TOO_LARGE', `附件 ${i + 1} 超过 ${MAX_FILE_BYTES / 1048576} MB`);
    total += buf.length;
    const name = sanitizeFileName(f.name, i);
    const abs = path.join(UPLOAD_DIR, name);
    writeFileSync(abs, buf);
    out.push({ abs, name });
  }
  return { paths: out.map((x) => x.abs), names: out.map((x) => x.name), totalBytes: total };
}



function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 262144) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createConsoleServer({ adapter, adapters, seats = SEATS }) {
  const enabledIds = new Set(seats.filter((s) => s.enabled).map((s) => s.id));
  const bySeat = adapters ?? (adapter ? { deepseek: adapter } : {});
  const pickSeat = (id) => (typeof id === 'string' && enabledIds.has(id) && bySeat[id]) ? bySeat[id] : null;
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && u.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      if (req.method === 'GET' && u.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(PAGE);
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/seats') {
        const seatMode = (id) => { try { return getSeatPermissionMode(id); } catch { return 'ask'; } };
        json(res, 200, { seats: seats.map((s) => ({ ...s, active: s.id === 'deepseek', mode: seatMode(s.id), capabilities: capsOf(s.id) })) });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/health/seats') {
        json(res, 200, { ok: true, checkedAt: new Date().toISOString(), seats: Object.keys(adapters).map((id) => R2Health.seatHealth(id)).filter((h) => adapters[h.seat]) });
        return;
      }

      if (req.method === 'GET' && u.pathname === '/api/status') {
        const seatId = u.searchParams.get('seat') ?? 'deepseek';
        const ad = pickSeat(seatId);
        if (!ad) { json(res, 409, { ok: false, errorCode: 'SEAT_DISABLED', errorMessage: `${seatId} 席未启用或未挂载` }); return; }
        const env = await ad.testEnvironment();
        // H-3 (T-505): 状态诚实可见——通道三态 + 探针状态；真断开标降级路。
        const probe = probeStatus(path.join(process.cwd(), 'orchestrator', 'run-events', 'bridge-probe', 'history.jsonl'), seatId);
        let r6 = null;
        try {
          r6 = {
            emergencyStop: readStopState(),
            queue: getQueueStatus(),
            deadLetters: getDeadLetters().slice(-20),
          };
        } catch {}
        json(res, 200, {
          ...env,
          bridgeProbe: probe,
          channelState: env.channelState ?? 'ok',
          degradation: env.channelState === 'cdp_broken' || probe.alert
            ? '通道异常：文件类交付请走 Drive 回传区或对话直传；本状态页只表明通道，不代表文件已收到。'
            : null,
          r6,
        });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/history') {
        const seatId = u.searchParams.get('seat') ?? 'deepseek';
        const ad = pickSeat(seatId);
        if (!ad) { json(res, 409, { ok: false, errorCode: 'SEAT_DISABLED', errorMessage: `${seatId} 席未启用或未挂载`, messages: [], source: 'dom' }); return; }
        const h = typeof ad.readHistory === 'function'
          ? await ad.readHistory({ options: { max: 60 } })
          : { ok: false, errorCode: 'NOT_SUPPORTED', errorMessage: 'adapter 未实现 readHistory', messages: [], source: 'dom' };
        json(res, 200, h);
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/runtime-status') {
        const [s1888, s3081, s9222, s3001] = await Promise.all([
          probePort(1888, '/', '1888 web 席控制台'),
          probePort(3081, '/', '3081 DSH 控制台'),
          probePort(9222, '/json/version', '9222 CDP'),
          probePort(3001, '/v1/models', '3001 freellmapi'),
        ]);
        const seatStates = {};
        for (const seat of seats) {
          const ad = pickSeat(seat.id);
          seatStates[seat.id] = { enabled: seat.enabled, ready: !!(ad && (seat.enabled === true)) };
          if (ad && typeof ad.testEnvironment === 'function') {
            try { const env = await ad.testEnvironment(); seatStates[seat.id].env = env; } catch { seatStates[seat.id].envOk = false; }
          }
        }
        json(res, 200, { ok: true, checkedAt: new Date().toISOString(), probes: { '1888': s1888, '3081': s3081, '9222': s9222, '3001': s3001 }, seats: seatStates });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/agents') {
        const [s1888, s3081, s9222, s3001, s18787, s18788] = await Promise.all([
          probePort(1888, '/', '1888 web 席控制台'),
          probePort(3081, '/', '3081 DSH 控制台'),
          probePort(9222, '/json/version', '9222 CDP'),
          probePort(3001, '/v1/models', '3001 freellmapi'),
          probePort(18787, '/', '18787 billion-context'),
          probePort(18788, '/', '18788 billion-context'),
        ]);
        // billion-context 端口会自增（dsh 自己挑下一个空闲口；实测 18787→18788）——
        // 任意一个应答即算健康；两个口的状态都如实回传。
        const bili = s18787.ok || s18788.ok
          ? { label: 'billion-context', ok: true, status: s18787.ok ? 18787 : 18788 }
          : { label: 'billion-context', ok: false, status: 0 };
        json(res, 200, {
          ok: true, checkedAt: new Date().toISOString(),
          probes: { '1888': s1888, '3081': s3081, '9222': s9222, '3001': s3001, '18787': s18787, '18788': s18788, 'billion-context': bili },
          supervisor: readSupervisorState(),
          seats: seats.map((s) => ({ id: s.id, name: s.name, enabled: !!s.enabled, urlOpen: s.urlOpen })),
        });
        return;
      }
      // L2: 统一派单契约（/dispatch 与 /api/dispatch 同一处理器——对齐统一 HTTP 契约）
      const dpath = (u.pathname === '/api/dispatch' || u.pathname.startsWith('/api/dispatch/')) ? u.pathname.slice(4) : u.pathname;
      if (req.method === 'POST' && dpath === '/dispatch') {
        const raw = await readBody(req, MAX_BODY_BYTES);
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { json(res, 400, { ok: false, errorCode: 'BAD_JSON', errorMessage: 'body 不是合法 JSON' }); return; }
        const result = await dispatch(body);
        const code = result.ok ? 200 : (result.errorCode === 'DUPLICATE_RUNID' ? 409 : result.errorCode === 'BUDGET_EXHAUSTED' ? 402 : result.errorCode === 'QUEUE_BUSY' ? 503 : 400);
        json(res, code, result);
        return;
      }
      if (req.method === 'GET' && dpath.startsWith('/dispatch/')) {
        const runId = dpath.slice('/dispatch/'.length);
        if (!runId) { json(res, 400, { ok: false, errorCode: 'BAD_REQUEST', errorMessage: '缺少 runId' }); return; }
        const status = getDispatchStatus(runId);
        const code = status.ok ? 200 : 404;
        json(res, code, status);
        return;
      }
      if (req.method === 'GET' && dpath === '/dispatch') {
        const stats = getQueueStats();
        json(res, 200, { ok: true, ...stats });
        return;
      }
      if (req.method === 'POST' && dpath === '/dispatch/work') {
        const raw = await readBody(req, MAX_BODY_BYTES);
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { json(res, 400, { ok: false, errorCode: 'BAD_JSON', errorMessage: 'body 不是合法 JSON' }); return; }
        const workerId = body.workerId || 'console-' + process.pid;
        const maxTasks = Number.isInteger(body.maxTasks) ? body.maxTasks : 10;
        const result = await workLoop(workerId, maxTasks);
        json(res, 200, { ok: true, ...result });
        return;
      }
      if (req.method === 'POST' && u.pathname === '/api/ensure-tabs') {
        const r = await ensureSeatTabs({ port: 9222, host: '127.0.0.1' });
        json(res, r.ok ? 200 : 503, { ok: r.ok, results: r.results });
        return;
      }
      if (req.method === 'POST' && u.pathname === '/api/send') {
        const raw = await readBody(req, MAX_BODY_BYTES);
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { json(res, 400, { ok: false, errorCode: 'BAD_JSON', errorMessage: 'body 不是合法 JSON' }); return; }
        let materialized = { paths: [], names: [] };
        try { materialized = materializeAttachments(body.files); }
        catch (e) { json(res, e.status ?? 400, { ok: false, errorCode: e.errorCode ?? 'ATTACHMENT_ERROR', errorMessage: e.message }); return; }
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message && materialized.paths.length === 0) { json(res, 400, { ok: false, errorCode: 'EMPTY_MESSAGE', errorMessage: 'message 不能为空且无附件' }); return; }
        if (message.length > 32000) { json(res, 400, { ok: false, errorCode: 'MESSAGE_TOO_LONG', errorMessage: 'message 超过 32000 字符' }); return; }
        const seatId = typeof body.seat === 'string' && body.seat ? body.seat : 'deepseek';
        const adapter = pickSeat(seatId);
        if (!adapter) { json(res, 409, { ok: false, errorCode: 'SEAT_DISABLED', errorMessage: `${seatId} 席未启用或未挂载` }); return; }
        const startedAt = Date.now();
        const runId = `ui-1888-${startedAt}`;
        const maxMs = 600000;
        const retryTrace = []; // H-1 (T-505): 记录 RERENDERING 重试轨迹
        // T-358：deepseek DeepThink 慢思考（>60s 才出字）——普通 fastFail 判死会误杀，给 3 分钟
        const seatTimeoutOpts = seatId === 'deepseek' ? { fastFailMs: 180000 } : {};
        // R2 (T-448): 生成全局唯一 ID + 内容哈希，重发同 ID 直接去重回执，不再执行
        const msgId = (typeof body.msgId === 'string' && isValidMsgId(body.msgId)) ? body.msgId : genMsgId(seatId); // 非法 override → 回退生成
        const contentHash = hashContent(seatId, message);
        const sendReg = registerSend({ msgId, seatId, contentHash: contentHash, sentAt: runId });
        if (!sendReg.ok) {
          json(res, 409, { ok: false, errorCode: 'DUP_MESSAGE', errorMessage: `重复 msgId（已去重，不再执行）`, msgId });
          return;
        }
        let sessionDisplayId = null;
        // 人工窗口= qualified 体验的核心：DeepSeek 的动作块首轮注入后走闸杀→执行→回注闭环。
        // 附件只随第一轮消息注入（第二轮起 DeepSeek 已经看见你的话了，无需重复传）。
        const sendFn = async (prompt, round) => {
          const firstRound = round === 1;
          // H-1 (T-505): RERENDERING 是瞬时状态，自动退避重试；真断开不重试。
          // 重试全程沿用同一 msgId，靠 R2 去重保证只执行一次。
          const execution = await retryOnRerender(
            () => adapter.execute({
              taskId: runId, runId, prompt,
              attachments: firstRound ? materialized.paths : [],
              options: { maxMs, ...seatTimeoutOpts, msgId, contentHash, msgSendTs: runId },
            }),
            { msgId },
          );
          const r = execution.result;
          if (execution.retries > 0) retryTrace.push(...execution.trace);
          sessionDisplayId = r.sessionDisplayId ?? sessionDisplayId;
          if (r.exitCode !== 0) {
            const e = new Error(`ADAPTER_FAILED(${r.exitCode}): ${r.errorMessage || r.errorCode || 'unknown'}`);
            e.raw = r;
            e.code = 'ADAPTER_FAILED';
            throw e;
          }
          return r.resultJson?.reply ?? '';
        };
        // 注意：用户只给附件不写字 → 自动造一个体面任务描述，而不是撞空 prompt
        const taskPrompt = message || '（用户只附上了文件，请先自行分析附件内容并说明接下来要做什么；不要执行任何破坏性动作。）';
        // 2026-11-14 用户裁定：1888 默认工具闭环，但必须能"只发你输入的原文"。
        // body.agent === false → 不注入工具协议前缀，disableTools=true，回复原样返回（去除动作块标记）。
        const agentMode = body.agent !== false;
        let loopResult;
        try {
          const preamble = agentMode ? preambleFor(seatId) : '';
          loopResult = await runSeatLoop(sendFn, taskPrompt, { maxRounds: agentMode ? 10 : 1, workspaceRoot: process.cwd(), runId, preamble, seatId, disableTools: !agentMode });
        } catch (err) {
          const msg = String(err?.message || err);
          const errCode = String(err?.code ?? err?.raw?.errorCode ?? 'FAILED');
          updateSendStatus(msgId, { status: 'error', errorCode: errCode, errorMessage: msg.slice(0, 300) });
          if (String(err?.code) === 'ADAPTER_FAILED') {
            json(res, 503, {
              ok: false,
              adapterType: type,
              exitCode: err?.raw?.exitCode ?? 1,
              errorCode: err?.raw?.errorCode ?? 'ADAPTER_FAILED',
              errorMessage: String(err?.raw?.errorMessage ?? msg).slice(0, 300),
              status: 'adapter_failed',
              latencyMs: Date.now() - startedAt,
              fileNames: materialized.names,
              filesAttached: materialized.paths.length,
              msgId, contentHash,
            });
            return;
          }
          json(res, 500, { ok: false, errorCode: 'LOOP_EXCEPTION', errorMessage: msg.slice(0, 300), msgId, contentHash });
          return;
        }
        const status = loopResult.status;
        const ok = status === 'done' || status === 'ask_human';
        const trace = Array.isArray(loopResult.trace) ? loopResult.trace : [];
        const actionsExecuted = trace.filter((t) => t.kind === 'action').map((t) => ({
          seq: t.round, action: t.action, ok: t.ok === true, errorCode: t.errorCode ?? null,
        }));
        const replyText = typeof loopResult.finalText === 'string' ? loopResult.finalText : '';
        const replyEmpty = replyText.trim().length === 0 && (status === 'done' || status === 'ask_human');
        const parseRejected = trace.filter((t) => t.kind === 'reply').reduce((n, t) => n + (Number(t.rejected) || 0), 0);
        // R2 (T-448): 回执写最终状态（ok/error）。
        updateSendStatus(msgId, ok ? { status: 'ok', replyLen: replyText.length } : { status: 'error', errorCode: String(status).toUpperCase(), errorMessage: String(status).slice(0, 300) });
        if (replyEmpty) {
          console.warn(`[1888 send] seat=${seatId} agent=${agentMode} status=${status} rounds=${Number(loopResult.rounds) || 0} actions=${actionsExecuted.length} rejected=${parseRejected} replyEmpty=true msgId=${msgId}`);
        } else {
          console.log(`[1888 send] seat=${seatId} agent=${agentMode} status=${status} rounds=${Number(loopResult.rounds) || 0} actions=${actionsExecuted.length} rejected=${parseRejected} replyLen=${replyText.length} retries=${retryTrace.length} msgId=${msgId}`);
        }
        const payload = {
          ok,
          adapterType: type,
          status,
          exitCode: ok ? 0 : (status === 'round_limit' ? 2 : status === 'policy_blocked' ? 3 : 1),
          errorCode: ok ? undefined : String(status).toUpperCase(),
          latencyMs: Date.now() - startedAt,
          rounds: loopResult.rounds,
          dropped: Array.isArray(loopResult.dropped)
            ? loopResult.dropped.slice(0, 10).map((d) => ({ action: d.action ?? null, reason: d.reason ?? null, decision: d.decision ?? null }))
            : undefined,
          sessionDisplayId,
          reply: replyText,
          replyEmpty,
          retries: retryTrace.length, // H-1 (T-505): 本轮 RERENDERING 自动重试次数
          retryTrace: retryTrace.length ? retryTrace : undefined,
          question: status === 'ask_human'
            ? { prompt: loopResult.pending?.[0]?.question ?? '需要人工裁决', choices: loopResult.pending?.[0]?.choices ?? null }
            : undefined,
          filesAttached: materialized.paths.length,
          fileNames: materialized.names,
          actionsExecuted,
          msgId,
          contentHash,
          dedup: 'first',
        };
        json(res, ok ? 200 : 503, payload);
        return;
      }
      json(res, 404, { ok: false, errorCode: 'NOT_FOUND' });
    } catch (err) {
      json(res, 500, { ok: false, errorCode: 'CONSOLE_EXCEPTION', errorMessage: String(err?.message || err) });
    }
  });
  return { server };
}

function parseCli(argv) {
  const a = { port: 1888, host: '127.0.0.1', startBrowser: false, app: false, ensureTabs: true };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--port') a.port = Number(argv[++i]);
    else if (k === '--host') a.host = argv[++i];
    else if (k === '--start-browser') a.startBrowser = true;
    else if (k === '--app') a.app = true; // 裸 1888 窗口 + DeepSeek 主窗口最小化
    else if (k === '--no-ensure-tabs') a.ensureTabs = false;
    else if (k === '--help' || k === '-h') a.help = true;
  }
  return a;
}

async function main() {
  const cli = parseCli(process.argv);
  if (cli.help) {
    console.log('node orchestrator/web-seat-console.mjs [--port 1888] [--host 127.0.0.1] [--start-browser] [--app] [--no-ensure-tabs]');
    process.exit(0);
  }
  if (cli.host !== '127.0.0.1' && cli.host !== 'localhost') {
    console.error('拒绝绑定非回环地址：1888 控制台只允许 127.0.0.1/localhost（M5 本机安全纪律）');
    process.exit(1);
  }
  if (cli.startBrowser) {
    const { startCDPManager } = await import('./lib/cdp-manager.mjs');
    const r = await startCDPManager({
      port: 9222,
      userDataDir: process.env.WEB_SEAT_CDP_PROFILE || path.resolve(REPO_ROOT, '..', 'tmp', 'cdp-profile'),
    });
    console.log('invoke start-browser:', JSON.stringify(r));
  }
  const adapters = await buildSeatAdapters();
  if (cli.ensureTabs) {
    try { await ensureSeatTabs({ port: 9222, host: '127.0.0.1' }); } catch (e) { console.log('[ensure-tabs] 异常:', e?.message || e); }
  }
  const { server } = createConsoleServer({ adapters, seats: SEATS });
  // R2 (T-448) 通道自检探针：启动+每小时各发一条带一次性暗号的测试消息。
  // 2026-11-23 用户指令关停（本地每小时暗号消息属噪音，非必需）。默认关闭，保留能力：
  // 仅当显式设 TITAN_R2_PROBE=1 才启用（R3-R5 / 排障需要时临时打开）。
  // 注意：supervisor job web-seat-1888 的 env_allow=[]，从 supervisor 启动时该变量无法透传，
  // 即常规运维路径下探针恒关；如需临时恢复须同时给 job 加 env_allow 或手工前台启动。
  // seatHealth（GET /api/health/seats 只读聚合）不受影响，仍可读历史探针数据。
  if (process.env.TITAN_R2_PROBE === '1') {
    R2Health.runProbeLoop(adapters);
  } else {
    console.log('[R2-probe] 通道自检探针已关闭（默认，2026-11-23 用户指令）；如需启用设 TITAN_R2_PROBE=1');
  }
  server.listen(cli.port, cli.host, () => {
    console.log(`UI-1888 console listening on http://${cli.host}:${cli.port} (seats: ${SEATS.filter((s) => s.enabled).map((s) => s.id).join('+')})`);
  });
  server.on('error', (e) => { console.error('server error:', e?.message || e); process.exit(1); });
}

const invokedAsScript = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  // T-512 三残留③定版（2026-12-16）：1888 已退役（T-593/T-594）。本文件保留为历史回归夹具，
  // createConsoleServer 仍可被测试导入；脚本入口一律 fail-fast，绝不再监听端口。
  console.error('[RETIRED] 9222/1888 已于 2026-12-12 退役（T-593/T-594）；web-seat-console 仅作历史回归夹具，不再启动。');
  process.exit(2);
}
