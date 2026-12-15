#!/usr/bin/env node
// orchestrator/unified-console.mjs
// T-627 统一工作台 3080：一个进程、一个端口，挂载 OpenCode / Orca / Cline 三席。
//
// 页面 = 3082 原界面（不复制、不改三件套）+ 增量壳（ui/unified-console/extra.mjs）：
//   顶部 ①–⑤ 五席四色状态点、左栏上 Orca 多席协作、左栏下跨席会话、底部发送目标。
// 后端 = 三台工厂建好但从不 listen 的 http.Server，经 lib/seat-mount.mjs 在进程内挂载；
//   任一席抛错/超时只染该席，进程整体崩溃由 supervisor 拉起。
//
// 用法：node orchestrator/unified-console.mjs [--port 3080] [--host 127.0.0.1] + 三席原有参数（原样透传）。
// 退出码：0 正常退出，1 启动失败。

import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PAGE_HTML } from './ui/opencode-console/page.mjs';
import { CLIENT_JS } from './ui/opencode-console/client.mjs';
import { STYLE_CSS } from './ui/opencode-console/style.mjs';
import { PAGE_HTML as ORCA_PAGE_HTML } from './ui/orca-console/page.mjs';
import { CLIENT_JS as ORCA_CLIENT_JS } from './ui/orca-console/client.mjs';
import { STYLE_CSS as ORCA_STYLE_CSS } from './ui/orca-console/style.mjs';
import { API_SHIM_JS, EXTRA_CSS, EXTRA_JS } from './ui/unified-console/extra.mjs';
import { SEATS, STATE_LABELS, createSeatStatus, aggregateSessions } from './lib/seat-status.mjs';
import { mountSeat, callSeat } from './lib/seat-mount.mjs';
import { startConsole as startOpenCodeConsole } from './opencode-web-console.mjs';
import { startOrcaConsole } from './orca-web-console.mjs';
import { startConsole as startClineConsole } from './cline-web-console.mjs';

export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 3080;
export const CSP = "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 统一页 = 3082 原资产 + 增量；shim 必须先于 3082 前端执行。
export function composeAssets({
  page = PAGE_HTML, css = STYLE_CSS, js = CLIENT_JS,
  shimJs = API_SHIM_JS, extraCss = EXTRA_CSS, extraJs = EXTRA_JS,
} = {}) {
  return { page, css: css + '\n' + extraCss, js: shimJs + '\n' + js + '\n' + extraJs };
}

// 3083 Orca 协作台整套 UI 并进 3080：页面/样式/脚本原样复用，只改写资源路径并加一层 API 前缀 shim。
// 席位模型/思考档/职责、派单上下文包、审批回复、任务记录等 3083 能力一个不少。
export const ORCA_CSP = "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export const ORCA_SHIM_JS = `
/* T-627：Orca 协作台内嵌在 3080 时，/api/* 实际挂在 /api/orca 前缀下。 */
(function () {
  var PREFIX = '/api/orca';
  var map = function (u) {
    var s = typeof u === 'string' ? u : (u && typeof u.href === 'string' ? u.href : null);
    if (s && s.indexOf('/api/') === 0) return PREFIX + s;
    // 绝对 URL 也按同源路径处理，避免 /api/* 漏到工作台根路由。
    if (s && /^https?:\\/\\/[^/]+\\/api\\//.test(s)) return s.replace(/^(https?:\\/\\/[^/]+)(\\/api\\/)/, '$1' + PREFIX + '$2');
    return u;
  };
  var rawFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (typeof input === 'string' || (input && typeof input.href === 'string')) return rawFetch(map(input), init);
    return rawFetch(input, init);
  };
  var OrigES = window.EventSource;
  if (OrigES) {
    var ES = function (url, opts) { return new OrigES(map(url), opts); };
    ES.prototype = OrigES.prototype;
    ['CONNECTING', 'OPEN', 'CLOSED'].forEach(function (k) { try { ES[k] = OrigES[k]; } catch (e) {} });
    window.EventSource = ES;
  }
  // 「新派单」会把地址推到 /；在协作台里保持 /orca/，刷新才不会掉回工作台首页。
  var push = history.pushState.bind(history);
  var replace = history.replaceState.bind(history);
  var rewrite = function (u) { return (u === '/' || /^https?:\\/\\/[^/]+\\/?$/.test(String(u))) ? '/orca/' : u; };
  history.pushState = function (st, t, u) { return push(st, t, rewrite(u)); };
  history.replaceState = function (st, t, u) { return replace(st, t, rewrite(u)); };
})();
`;

export function composeOrcaAssets({ page = ORCA_PAGE_HTML, css = ORCA_STYLE_CSS, js = ORCA_CLIENT_JS, shim = ORCA_SHIM_JS } = {}) {
  const html = page
    .replace('<title>Orca 网页台</title>', '<title>团队网页台</title>')
    .replace('<link rel="stylesheet" href="/style.css">', '<link rel="stylesheet" href="/orca/style.css">')
    .replace('<span class="brand">Orca 网页台</span>', '<span class="brand">团队网页台</span><a class="back-home" href="/">← 工作台</a>')
    .replace('<script src="/client.js"></script>', '<script src="/orca/shim.js"></script>\n<script src="/orca/client.js"></script>');
  const extra = '\n.back-home { margin-left: 8px; font-size: 11px; color: #8b949e; text-decoration: none; border: 1px solid #30363d; border-radius: 5px; padding: 1px 6px; white-space: nowrap; }\n.back-home:hover { color: #79c0ff; border-color: #58a6ff; }\n';
  return { page: html, css: css + extra, js, shim };
}

// 出错时也要给出五席（页面永远有灯可点）。
function fallbackSeatRows(detail = '状态采样失败') {
  const at = Date.now();
  return SEATS.map((s) => ({ n: s.n, id: s.id, short: s.short, name: s.name, state: 'ERROR', label: STATE_LABELS.ERROR, detail, at }));
}

/**
 * @param {object} opts
 * @param {number} [opts.port]
 * @param {string} [opts.host]
 * @param {Array<{id: string, prefix: string, dispatch: (req, res) => Promise<boolean>}>} [opts.seats]
 * @param {() => Promise<object[]>} [opts.status]
 * @param {(q: {query: string, seat: string}) => Promise<{items: object[], errors: object[]}>} [opts.sessions]
 * @param {{page: string, css: string, js: string}} [opts.assets]
 */
export function createUnifiedServer({
  port = DEFAULT_PORT,
  host = HOST,
  seats = [],
  status = async () => fallbackSeatRows('未接线'),
  sessions = async () => ({ items: [], errors: [] }),
  assets = composeAssets(),
  orcaAssets = composeOrcaAssets(),
} = {}) {
  const send = (req, res, code, body, ctype = 'text/plain; charset=utf-8', extra = {}) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    res.writeHead(code, { 'Content-Type': ctype, 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(buf);
  };
  const sendJson = (req, res, code, obj) => send(req, res, code, JSON.stringify(obj), 'application/json; charset=utf-8');
  const sendPage = (req, res) => send(req, res, 200, assets.page, 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });

  const currentPort = () => server.address()?.port ?? port;
  const hostOk = (req) => {
    const h = String(req.headers.host || '').toLowerCase();
    const p = currentPort();
    return h === `127.0.0.1:${p}` || h === `localhost:${p}`;
  };
  const originOk = (req) => {
    const o = req.headers.origin;
    if (!o) return true;
    const p = currentPort();
    return o === `http://127.0.0.1:${p}` || o === `http://localhost:${p}`;
  };

  const server = http.createServer(async (req, res) => {
    try {
      // 安全口径与三台一致：Host 白名单先于一切路由，Origin 同源，不发 CORS。
      if (!hostOk(req)) return send(req, res, 403, 'forbidden: bad host');
      if (!originOk(req)) return send(req, res, 403, 'forbidden: bad origin');
      const method = req.method || 'GET';
      const url = new URL(req.url || '/', `http://${req.headers.host || HOST}`);
      const p = url.pathname;

      // ---- 统一页与资产 ----
      const isRead = method === 'GET' || method === 'HEAD'; // HEAD 与 GET 同路由，Node 自动抑制响应体
      if (isRead && (p === '/' || /^\/session\/[A-Za-z0-9_-]+\/?$/.test(p))) return sendPage(req, res);
      if (isRead && p === '/style.css') return send(req, res, 200, assets.css, 'text/css; charset=utf-8');
      if (isRead && p === '/client.js') return send(req, res, 200, assets.js, 'text/javascript; charset=utf-8');
      if (isRead && p === '/health') {
        return sendJson(req, res, 200, { ok: true, name: 'unified-console', port: currentPort(), seats: seats.map((s) => s.id), uptime: Math.round(process.uptime()) });
      }

      // ---- Orca 协作台：3083 整套 UI 并进同一进程/端口（任务记录页仍在席位里） ----
      if (isRead && (p === '/orca' || p === '/orca/' || /^\/task\/[A-Za-z0-9_-]+\/?$/.test(p))) {
        return send(req, res, 200, orcaAssets.page, 'text/html; charset=utf-8', { 'Content-Security-Policy': ORCA_CSP });
      }
      if (isRead && p === '/orca/style.css') return send(req, res, 200, orcaAssets.css, 'text/css; charset=utf-8');
      if (isRead && p === '/orca/client.js') return send(req, res, 200, orcaAssets.js, 'text/javascript; charset=utf-8');
      if (isRead && p === '/orca/shim.js') return send(req, res, 200, orcaAssets.shim, 'text/javascript; charset=utf-8');
      if (method === 'GET' && /^\/task\/[A-Za-z0-9_-]+\/full$/.test(p)) {
        const orca = seats.find((s) => s.id === 'orca');
        if (orca) {
          const reqView = Object.create(req);
          reqView.url = orca.prefix + url.pathname + url.search;
          if (await orca.dispatch(reqView, res)) return;
        }
      }

      // ---- 聚合 API：任何一席采样失败都不许 500 ----
      if (isRead && p === '/api/seats') {
        let rows;
        try { rows = await status(); } catch { rows = fallbackSeatRows(); }
        if (!Array.isArray(rows) || rows.length !== SEATS.length) rows = fallbackSeatRows('状态数据不完整');
        return sendJson(req, res, 200, { ok: true, seats: rows, at: new Date().toISOString() });
      }
      if (isRead && p === '/api/sessions') {
        let out;
        try { out = (await sessions({ query: url.searchParams.get('q') || '', seat: url.searchParams.get('seat') || '' })) || {}; }
        catch { out = { items: [], errors: [{ seat: '*', error: '会话聚合失败' }] }; }
        return sendJson(req, res, 200, { ok: true, items: out.items || [], errors: out.errors || [], at: new Date().toISOString() });
      }

      // ---- 全记录/导出留在 OpenCode 席：/session/<id>/full → /api/oc/session/<id>/full ----
      if (method === 'GET' && /^\/session\/[A-Za-z0-9_-]+\/full$/.test(p)) {
        const oc = seats.find((s) => s.id === 'opencode');
        if (oc) {
          const reqView = Object.create(req);
          reqView.url = oc.prefix + url.pathname + url.search;
          if (await oc.dispatch(reqView, res)) return;
        }
      }

      // ---- 席位路由：各席自己的前缀、自己的 Host 检查、自己的隔离 ----
      for (const seat of seats) if (await seat.dispatch(req, res)) return;

      return send(req, res, 404, 'not found');
    } catch (e) {
      // 只兜统一入口自身的错：简单 500，不带任何席位栈。
      try {
        if (!res.headersSent) send(req, res, 500, 'unified console error');
        else if (!res.writableEnded) res.end();
      } catch { /* 连接已断 */ }
    }
  });

  return server;
}

// ---------- 启动：三席在同一个进程里装配 ----------

function argValue(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  if (i !== -1 && argv[i + 1]) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(name + '='));
  return eq ? eq.slice(name.length + 1) : fallback;
}

// 去掉 --port/--host（三席各自的默认端口不同，必须统一改成 3080，否则 Host 白名单不认）。
function withoutArgs(argv, names) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (names.includes(argv[i])) { i++; continue; }
    if (names.some((n) => argv[i].startsWith(n + '='))) continue;
    out.push(argv[i]);
  }
  return out;
}

// 把 startConsole 里的 listen 变成 no-op：账号、令牌、租约、队列、运行时等装配原样复用。
// 同步窗口内打补丁、finally 恢复，不影响任何其他 server。
export function createSeatWithoutListening(startFn, argv = []) {
  const proto = http.Server.prototype;
  const hadOwn = Object.prototype.hasOwnProperty.call(proto, 'listen');
  const orig = proto.listen;
  proto.listen = function noListen() { return this; };
  try { return startFn(argv); }
  finally { if (hadOwn) proto.listen = orig; else delete proto.listen; }
}

function probeTcp(port, host = HOST, timeoutMs = 500) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    let done = false;
    const finish = (ok) => { if (done) return; done = true; sock.destroy(); resolve(ok); };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('timeout', () => finish(false));
    sock.on('error', () => finish(false));
  });
}

function cached(fn, ms = 3000) {
  let at = 0;
  let value;
  let pending = null;
  return async () => {
    if (Date.now() - at < ms) return value;
    if (!pending) pending = Promise.resolve().then(fn).then((v) => { value = v; at = Date.now(); return v; }).finally(() => { pending = null; });
    return pending;
  };
}

async function seatJson(server, url, port, timeoutMs = 10000) {
  if (!server) throw new Error('席位未启动');
  const r = await callSeat(server, { url, port, timeoutMs });
  if (r.status !== 200) throw new Error(`${url} → ${r.error || 'HTTP ' + r.status}`);
  return JSON.parse(r.body || '{}');
}

// pending = 该账号待人工拍板的权限/表单请求数（由探针从会话日志取，纯函数仍可同步单测）。
// T-650：有 pending 一律先染 JUDGING（琥珀），即使用户刚刚把它从 busy 切成 idle——请求没答完就是等拍板。
export function summarizeOpenCodeAccount(sessions = [], account = 'main', pending = 0) {
  const mine = sessions.filter((s) => (s.account || 'main') === account);
  const busy = mine.filter((s) => s.busy);
  const count = Number(pending) || 0;
  if (count > 0) return { state: 'JUDGING', detail: `${count} 项等拍板${busy.length ? ' · ' + busy.length + ' 进行中' : ''}` };
  if (busy.length) return { state: 'RUNNING', detail: `${mine.length} 会话 · ${busy.length} 进行中` };
  return { state: 'IDLE', detail: `${mine.length} 会话` };
}

// 从会话日志取待批权限/表单数；查该账号最近更新的 3 个会话（不等它 busy——agent 等拍板时回合可能已转 idle），
// since 设大值让日志只回尾部 5 条 + 全部 pending 列表。
export async function countOpenCodePending({ seat, port, sessions = [], account = 'main' }) {
  const recent = sessions
    .filter((s) => (s.account || 'main') === account)
    .sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0))
    .slice(0, 3);
  let n = 0;
  for (const s of recent) {
    try {
      const url = `/api/session/${encodeURIComponent(s.id)}/log?account=${encodeURIComponent(account)}&since=999999999`;
      const log = await seatJson(seat, url, port);
      n += (Array.isArray(log.permissions) ? log.permissions.length : 0)
        + (Array.isArray(log.forms) ? log.forms.length : 0);
    } catch { /* 单条日志失败不误染色，其余会话照常 */ }
  }
  return n;
}

export function summarizeCline(sessions = []) {
  const running = sessions.filter((s) => s.status === 'running');
  const queued = sessions.reduce((n, s) => n + (Number(s.queue) || 0), 0);
  if (running.length) return { state: 'RUNNING', detail: `执行 ${running.length} · 排队 ${queued}` };
  if (queued) return { state: 'RUNNING', detail: `排队 ${queued}` };
  return { state: 'IDLE', detail: `${sessions.length} 会话` };
}

export function summarizeKiloQueue(state) {
  if (!state || typeof state !== 'object') return { state: 'IDLE', detail: '队列空闲' };
  const kindOf = (x) => (x && x.kind) || '';
  const holder = kindOf(state.holder);
  const waiting = Array.isArray(state.waiting) ? state.waiting : [];
  const kiloWaiting = waiting.filter((w) => kindOf(w) === 'kilo-cv').length;
  if (holder === 'kilo-cv') return { state: 'RUNNING', detail: 'Kilo CV 执行中' };
  if (kiloWaiting) return { state: 'RUNNING', detail: `Kilo CV 排队 ${kiloWaiting}` };
  if (state.holder) return { state: 'IDLE', detail: `闸门被 ${holder || '其他任务'} 占用` };
  return { state: 'IDLE', detail: '队列空闲' };
}

export function startUnifiedConsole(argv = process.argv.slice(2)) {
  const port = Number(argValue(argv, '--port', String(DEFAULT_PORT))) || DEFAULT_PORT;
  const host = argValue(argv, '--host', HOST);
  const seatArgv = [...withoutArgs(argv, ['--port', '--host']), '--port', String(port), '--host', host];

  const built = [];
  const bootErrors = [];
  const buildSeat = (id, prefix, startFn) => {
    try {
      const server = createSeatWithoutListening(startFn, seatArgv);
      if (server.listening) { try { server.close(); } catch { /* ignore */ } throw new Error('席位意外处于监听状态（已关闭）'); }
      built.push({ id, prefix, server });
      console.log(`[unified] 席位 ${id} 已装配（未监听，${prefix}）`);
    }
    catch (e) {
      bootErrors.push({ id, error: String(e?.message || e) });
      console.error(`[unified] 席位 ${id} 装配失败（其余席继续）: ${e?.message || e}`);
    }
  };
  buildSeat('opencode', '/api/oc', startOpenCodeConsole);
  buildSeat('orca', '/api/orca', startOrcaConsole);
  buildSeat('cline', '/api/cline', startClineConsole);

  const seatOf = (id) => built.find((s) => s.id === id)?.server || null;
  const ocSeat = seatOf('opencode');
  const clineSeat = seatOf('cline');
  const gateQueuePath = path.join(REPO_ROOT, 'orchestrator', 'run-events', 'gate-queue.json');

  const ocSessions = cached(() => seatJson(ocSeat, '/api/sessions', port), 3000);
  const clineSessions = cached(() => seatJson(clineSeat, '/api/sessions', port), 3000);
  const gateState = cached(() => {
    try { return JSON.parse(readFileSync(gateQueuePath, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }, 3000);

  let status = null;
  const seats = built.map(({ id, prefix, server }) => ({
    id, prefix,
    dispatch: mountSeat({
      server, prefix, name: id,
      // 派单要冷启动 Orca 运行时并逐席 worker-start，可能远超 60s；给它 15 分钟，其余席保持 60s。
      timeoutMs: id === 'orca' ? 15 * 60 * 1000 : 60000,
      onError: (info) => {
        if (!status) return;
        if (id === 'opencode') status.mark('opencode-1', 'ERROR', info.message);
        else if (SEATS.some((s) => s.id === id)) status.mark(id, 'ERROR', info.message);
        else console.error(`[unified] ${id} 席位请求失败: ${info.message}`);
      },
    }),
  }));

  status = createSeatStatus({
    probes: {
      'opencode-1': async () => {
        const j = await ocSessions(); const list = j.sessions || [];
        const pending = await countOpenCodePending({ seat: ocSeat, port, sessions: list, account: 'main' });
        return summarizeOpenCodeAccount(list, 'main', pending);
      },
      'opencode-2': async () => {
        const j = await ocSessions(); const list = j.sessions || [];
        const pending = await countOpenCodePending({ seat: ocSeat, port, sessions: list, account: 'geczfy' });
        return summarizeOpenCodeAccount(list, 'geczfy', pending);
      },
      dsh: async () => {
        const up = await probeTcp(3081);
        return { state: up ? 'IDLE' : 'ERROR', detail: up ? 'Harness 在线 · 点 dsh 进入' : 'Harness 3081 不可达' };
      },
      kilo: async () => summarizeKiloQueue(await gateState()),
      cline: async () => summarizeCline((await clineSessions()).sessions || []),
    },
  });

  const sessions = async ({ query = '', seat = '' } = {}) => {
    const sources = [];
    if (ocSeat) {
      sources.push({ seat: 'opencode-1', list: async () => (await ocSessions()).sessions.filter((s) => (s.account || 'main') === 'main').map((s) => ({ id: s.id, title: s.title, at: s.updated, state: s.busy ? 'RUNNING' : 'IDLE' })) });
      sources.push({ seat: 'opencode-2', list: async () => (await ocSessions()).sessions.filter((s) => s.account === 'geczfy').map((s) => ({ id: s.id, title: s.title, at: s.updated, state: s.busy ? 'RUNNING' : 'IDLE' })) });
    }
    if (clineSeat) {
      sources.push({ seat: 'cline', list: async () => (await clineSessions()).sessions.map((s) => ({ id: s.id, title: s.title, at: s.updated, state: (s.status === 'running' || s.queue) ? 'RUNNING' : 'IDLE' })) });
    }
    return aggregateSessions({ sources, query, seat, limit: 200 });
  };

  const server = createUnifiedServer({ port, host, seats, status: () => status.snapshot(), sessions });
  server.listen(port, host, () => {
    const failed = bootErrors.length ? `；失败 ${bootErrors.map((e) => e.id).join(',')}` : '';
    console.log(`[unified-console] http://${host}:${port}/  (席位 ${built.map((s) => s.id).join(',') || '无'}${failed})`);
  });
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try { startUnifiedConsole(); }
  catch (e) { console.error('[unified-console] 启动失败: ' + (e?.message || e)); process.exit(1); }
}
