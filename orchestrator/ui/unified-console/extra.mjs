// orchestrator/ui/unified-console/extra.mjs
// T-627：统一工作台对 3082 前端的最小增量（不复制、不改 3082 三件套）。
//   API_SHIM_JS：把 3082 前端写死的根路径 /api/* 映射到 /api/oc 前缀；统一壳自己的请求走 __titanFetch 原路。
//   EXTRA_CSS  ：五席状态点、Orca 花名册、跨席会话列表、席位目标选择器。
//   EXTRA_JS   ：渲染上述三块并轮询 /api/seats、/api/sessions、/api/orca/api/info。

import { seatOfFilterValue, filterValueOfSeat, sortRecent } from './seat-filter.mjs';

export const API_SHIM_JS = `
/* T-627 shim: 3082 的 /api/* 走 /api/oc；统一壳用 window.__titanFetch 不受影响。 */
(function () {
  var PREFIX = '/api/oc';
  var map = function (u) { return typeof u === 'string' && u.indexOf('/api/') === 0 ? PREFIX + u : u; };
  var rawFetch = window.fetch.bind(window);
  window.__titanFetch = rawFetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string') return rawFetch(map(input), init);
    return rawFetch(input, init);
  };
  var OrigES = window.EventSource;
  if (OrigES) {
    var ES = function (url, opts) { return new OrigES(map(url), opts); };
    ES.prototype = OrigES.prototype;
    ['CONNECTING', 'OPEN', 'CLOSED'].forEach(function (k) { try { ES[k] = OrigES[k]; } catch (e) {} });
    window.EventSource = ES;
  }
})();
`;

export const EXTRA_CSS = `
/* ── T-627 统一工作台增量 ── */
:root { --st-run: #2da44e; --st-idle: #6e7681; --st-judge: #d29922; --st-err: #f85149; }
.seat-dots { display: flex; gap: 6px; align-items: center; margin-right: 4px; }
.seat-dot { border-radius: 8px; border: 1.5px solid #3d444d; background: #1c2129; color: #8b949e;
  padding: 6px 12px; font: 600 13px/1.15 ui-monospace, Consolas, monospace; cursor: pointer; white-space: nowrap; }
.seat-dot:hover { filter: brightness(1.15); }
.seat-dot[data-state="RUNNING"] { color: var(--st-run); border-color: var(--st-run); background: rgba(45,164,78,.14); }
.seat-dot[data-state="IDLE"] { color: #8b949e; border-color: #3d444d; background: #1c2129; }
.seat-dot[data-state="JUDGING"] { color: var(--st-judge); border-color: var(--st-judge); background: rgba(210,153,34,.14); }
@keyframes uni-judge-blink { 0%,100% { border-color: var(--st-judge); background: rgba(210,153,34,.14); } 50% { border-color: #f0b429; background: rgba(210,153,34,.30); } }
.seat-dot[data-state="JUDGING"] { animation: uni-judge-blink 1.4s ease-in-out infinite; }
.seat-dot[data-state="ERROR"] { color: var(--st-err); border-color: var(--st-err); background: rgba(248,81,73,.16); }
.seat-dot.cur { box-shadow: 0 0 0 2px rgba(88,166,255,.35); }
.seat-dot.seat-open::after { content: '\\2197'; margin-left: 3px; font-size: 9px; opacity: .75; }
.uni-sec { border-bottom: 1px solid var(--line, #30363d); padding: 8px 10px; }
.uni-sec .uni-hd { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.uni-sec .uni-hd .tag { font: 10px ui-monospace, Consolas, monospace; opacity: .6; border: 1px solid var(--line, #30363d); border-radius: 4px; padding: 0 4px; }
.uni-sec .uni-hd .add { margin-left: auto; font-size: 11px; font-weight: 400; opacity: .7; }
.uni-row { display: grid; grid-template-columns: 8px 1fr auto; gap: 7px; align-items: center; padding: 5px 6px; border: 1px solid var(--line, #30363d); border-radius: 5px; margin-bottom: 4px; font-size: 12px; }
.uni-row .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--st-idle); }
.uni-row[data-state="RUNNING"] .dot { background: var(--st-run); }
.uni-row[data-state="JUDGING"] .dot { background: var(--st-judge); }
.uni-row[data-state="ERROR"] .dot { background: var(--st-err); }
.uni-row .sub { display: block; font: 10px ui-monospace, Consolas, monospace; opacity: .55; margin-top: 1px; }
.uni-chip { font-size: 10px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line, #30363d); white-space: nowrap; }
.uni-chip[data-state="RUNNING"] { color: var(--st-run); border-color: var(--st-run); }
.uni-chip[data-state="JUDGING"] { color: var(--st-judge); border-color: var(--st-judge); }
.uni-chip[data-state="ERROR"] { color: var(--st-err); border-color: var(--st-err); }
.mix-list { max-height: 240px; overflow: auto; }
.mix-item { padding: 5px 6px; border-radius: 5px; cursor: pointer; font-size: 12px; }
.mix-item:hover { background: rgba(110,118,129,.14); }
.mix-item.sel { background: rgba(88,166,255,.12); outline: 1px solid rgba(88,166,255,.35); }
.mix-item .t { display: flex; gap: 6px; align-items: baseline; }
.mix-item .t b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.mix-item .t em { font: 10px ui-monospace, Consolas, monospace; opacity: .5; font-style: normal; }
.mix-item .m { display: flex; gap: 5px; margin-top: 2px; align-items: center; }
.mix-item.flash { outline: 1px solid var(--st-run); background: rgba(45,164,78,.10); }
.uni-row.clickable { cursor: pointer; }
.uni-row.clickable:hover { background: rgba(110,118,129,.14); }
.uni-actions { display: flex; gap: 6px; padding: 0 12px 8px; }
.uni-actions button { flex: 1; font-size: 12px; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--line, #30363d); background: var(--bg-2, #1c2129); color: inherit; cursor: pointer; }
.uni-actions button:hover { border-color: #58a6ff; color: #79c0ff; }
.uni-dialog { border: 1px solid #30363d; border-radius: 10px; background: #161b22; color: #e6edf3; padding: 16px 18px; width: 460px; max-width: 92vw; }
.uni-dialog::backdrop { background: rgba(0,0,0,.55); }
.uni-dialog h3 { margin: 0 0 10px; font-size: 14px; }
.uni-dialog textarea { width: 100%; box-sizing: border-box; min-height: 90px; background: #0d1117; color: inherit; border: 1px solid #30363d; border-radius: 7px; padding: 9px 11px; font: 13px/1.5 inherit; }
.uni-dialog .seat-picks { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 14px; }
.uni-dialog .seat-picks label { display: flex; gap: 5px; align-items: center; font-size: 12px; border: 1px solid #30363d; border-radius: 6px; padding: 4px 8px; cursor: pointer; }
.uni-dialog .row { display: flex; gap: 8px; justify-content: flex-end; }
.uni-dialog .row button { font-size: 12.5px; padding: 6px 14px; border-radius: 6px; border: 1px solid #30363d; background: #1c2129; color: inherit; cursor: pointer; }
.uni-dialog .row button.primary { background: rgba(88,166,255,.14); border-color: rgba(88,166,255,.55); color: #79c0ff; font-weight: 600; }
.uni-dialog .hint { font-size: 11px; opacity: .6; margin-top: 8px; }
.badge-seat { font: 10px ui-monospace, Consolas, monospace; border-radius: 4px; padding: 0 5px; border: 1px solid currentColor; opacity: .9; }
.badge-seat[data-seat="opencode-1"] { color: #79c0ff; }
.badge-seat[data-seat="opencode-2"] { color: #d2a8ff; }
.badge-seat[data-seat="dsh"] { color: #7ee787; }
.badge-seat[data-seat="kilo"] { color: #ffa657; }
.badge-seat[data-seat="cline"] { color: #ff9bce; }
.mix-open { font-size: 10px; opacity: .65; border: 1px solid var(--line, #30363d); border-radius: 4px; padding: 0 4px; background: none; color: inherit; cursor: pointer; }
.uni-toast { position: fixed; right: 18px; bottom: 18px; z-index: 99; background: #161b22; color: #e6edf3; border: 1px solid #30363d; border-radius: 8px; padding: 9px 13px; font-size: 12px; box-shadow: 0 6px 24px rgba(0,0,0,.4); opacity: 0; transform: translateY(6px); transition: all .18s; pointer-events: none; }
.uni-toast.show { opacity: 1; transform: none; }

/* ── 第二轮：灯牌等宽、左栏只留统一列表、发送目标跟随会话 ── */
.seat-dots { flex-wrap: wrap; min-width: 0; }
.seat-dots .seat-dot { width: 60px; min-width: 60px; padding-left: 0; padding-right: 0; text-align: center; }
@media (max-width: 1180px) { .seat-dots .seat-dot { width: 60px; min-width: 60px; font-size: 12px; } }
@media (max-width: 960px) { .seat-dots .seat-dot { width: 56px; min-width: 56px; font-size: 11px; padding-top: 5px; padding-bottom: 5px; } }
#session-groups { display: none; } /* 与统一「最近会话」重复，且会把侧栏挤出可视区只剩一条滚动缝 */
#mixed-sessions { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
#mixed-sessions .mix-list { flex: 1 1 auto; max-height: none; min-height: 90px; }
#orca-roster { flex: 0 0 auto; }
#search, #account-filter, .uni-actions { flex: 0 0 auto; }
#model-select { max-width: 190px; }
.uni-sec .uni-hd { flex-wrap: wrap; row-gap: 4px; } /* 侧栏可拖到 200px：标题行换行而不是溢出 */
.uni-hd .uni-title { font-weight: 600; color: inherit; text-decoration: none; }
.uni-hd .uni-title:hover { color: #79c0ff; }
.uni-seat-menu { position: fixed; z-index: 98; display: flex; flex-direction: column; min-width: 118px; padding: 4px; background: #161b22; border: 1px solid #30363d; border-radius: 8px; box-shadow: 0 8px 28px rgba(0,0,0,.45); }
.uni-seat-menu button { text-align: left; font-size: 12px; padding: 6px 9px; border: 0; border-radius: 5px; background: none; color: inherit; cursor: pointer; }
.uni-seat-menu button:hover, .uni-seat-menu button:focus { background: rgba(88,166,255,.14); color: #79c0ff; outline: none; }
.back-home { margin-left: 8px; font-size: 11px; color: #8b949e; text-decoration: none; border: 1px solid #30363d; border-radius: 5px; padding: 1px 6px; white-space: nowrap; }
.back-home:hover { color: #79c0ff; border-color: #58a6ff; }

/* ── T-649/T-651：当前会话状态组 + 1898 入口 ── */
.link-1898 { font-size: 11px; color: #d2a8ff; text-decoration: none; white-space: nowrap; border: 1px solid rgba(210,168,255,.42); border-radius: 5px; padding: 2px 7px; background: rgba(210,168,255,.08); }
.link-1898:hover { color: #fff; border-color: #d2a8ff; background: rgba(210,168,255,.18); }
.cur-session { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; border: 1px solid #30363d; border-radius: 7px; padding: 2px 7px 2px 8px; background: #161b22; }
.cur-session-label { font-size: 11px; color: #8b949e; }
.cur-session-label .cur-now { color: #58a6ff; font-weight: 700; }
.cur-session .account-badge, .cur-session .badge { margin: 0; }

/* ── T-650：四色图例（颜色之外必配文字，一眼区分四种状态） ── */
.seat-block { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; margin-right: 6px; }
.seat-legend { display: flex; gap: 8px; font-size: 9px; color: #6e7681; line-height: 1; }
.seat-legend-item { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
.seat-legend-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
.seat-legend-item[data-state="RUNNING"] .seat-legend-dot { background: var(--st-run); }
.seat-legend-item[data-state="JUDGING"] .seat-legend-dot { background: var(--st-judge); }
.seat-legend-item[data-state="ERROR"] .seat-legend-dot { background: var(--st-err); }
.seat-legend-item[data-state="IDLE"] .seat-legend-dot { background: var(--st-idle); }
@media (max-width: 960px) { .cur-session-label { display: none; } .seat-legend { display: none; } }

/* ── T-655/T-660：Cline 会话页内抽屉（不离开 3080 工作台） ── */
.uni-drawer { position: fixed; inset: 0; z-index: 90; display: none; background: rgba(3,6,10,.55); }
.uni-drawer.open { display: block; }
.uni-drawer-panel { position: absolute; top: 0; right: 0; bottom: 0; width: 100%; display: flex; flex-direction: column; background: var(--bg, #0c0e12); border-left: 1px solid var(--line, #30363d); box-shadow: -14px 0 34px rgba(0,0,0,.5); }
/* T-660：抽屉打开时外层会话列表自动收起，关闭即恢复；抽屉占满可用宽度。 */
body.uni-drawer-open #sidebar, body.uni-drawer-open #splitter { display: none; }
.uni-drawer-hd { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 4px 12px; border-bottom: 1px solid var(--line, #30363d); font-size: 13px; }
.uni-drawer-open { font-size: 11px; color: #8b949e; text-decoration: none; border: 1px solid #30363d; border-radius: 5px; padding: 2px 7px; white-space: nowrap; }
.uni-drawer-open:hover { color: #79c0ff; border-color: #58a6ff; }
.uni-drawer-close { border: 0; background: none; color: #8b949e; font-size: 14px; cursor: pointer; padding: 2px 6px; border-radius: 5px; }
.uni-drawer-close:hover { background: rgba(248,81,73,.15); color: #f85149; }
.uni-drawer-frame { flex: 1; width: 100%; border: 0; background: #0c0e12; }
`;

export const EXTRA_JS = `
/* T-627 统一壳：五席状态点 + Orca 花名册 + 跨席会话 + 席位目标选择器。 */
(function () {
  'use strict';
  ${seatOfFilterValue.toString()}
  ${filterValueOfSeat.toString()}
  ${sortRecent.toString()}
  var SEATS = [
    { n: 1, id: 'opencode-1', short: 'OC1', name: 'OpenCode · main' },
    { n: 2, id: 'opencode-2', short: 'OC2', name: 'OpenCode · geczfy' },
    { n: 3, id: 'dsh', short: 'dsh', name: 'Harness · dsh', open: 'http://127.0.0.1:3081/' },
    { n: 4, id: 'kilo', short: 'kilo', name: 'Kilo' },
    { n: 5, id: 'cline', short: 'cline', name: 'Cline' }
  ];
  var LABEL = { RUNNING: '工作中', IDLE: '空闲', JUDGING: '等拍板', ERROR: '报错停止' };
  var fetchRaw = window.__titanFetch || window.fetch.bind(window);
  var state = { seats: [], mixed: [], selected: null, rosterSeats: [], seatFilter: '' };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function getJson(url) {
    return fetchRaw(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); });
  }
  function toast(msg) {
    var t = document.getElementById('uni-toast');
    if (!t) { t = el('div', 'uni-toast'); t.id = 'uni-toast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // ── ① 顶部五席状态点 ──
  function seatDot(seat) {
    var b = el('button', 'seat-dot');
    b.type = 'button';
    b.dataset.seat = seat.id;
    b.dataset.state = 'IDLE';
    b.title = seat.name;
    b.textContent = seat.short;
    b.setAttribute('aria-label', '席位 ' + seat.n + ' ' + seat.short);
    // dsh 是独立应用（3081，浏览器 cookie 为主机级、已登录直接可用）：徽章即入口，不再当会话筛选。
    if (seat.open) {
      b.classList.add('seat-open');
      b.addEventListener('click', function () { location.href = seat.open; });
    } else {
      b.addEventListener('click', function () { focusSeat(seat.id, { toast: true }); });
    }
    return b;
  }
  function mountDots() {
    var bar = document.getElementById('topbar');
    if (!bar) return null;
    var box = el('div', 'seat-dots');
    SEATS.forEach(function (s) { box.appendChild(seatDot(s)); });
    // T-650：图例常驻，颜色之外配文字——绿工作中 / 琥珀等拍板 / 红故障 / 灰空闲。
    var legend = el('div', 'seat-legend');
    [['RUNNING', '工作中'], ['JUDGING', '等拍板'], ['ERROR', '故障'], ['IDLE', '空闲']].forEach(function (p) {
      var item = el('span', 'seat-legend-item');
      item.dataset.state = p[0];
      item.appendChild(el('i', 'seat-legend-dot'));
      item.appendChild(document.createTextNode(p[1]));
      legend.appendChild(item);
    });
    var block = el('div', 'seat-block');
    block.appendChild(box);
    block.appendChild(legend);
    var actions = bar.querySelector('.top-actions');
    bar.insertBefore(block, actions || null);
    return box;
  }
  // T-649：把账号徽章 + 工作中/空闲徽章收拢成一块带「当前」前缀的信息组，
  // 并在它前面放一个到 1898 只读观察面板的入口。只搬 DOM、不复制 3082 三件套，
  // 也不改两个徽章的 id —— renderHeader() 仍按 id 找到它们。
  function mountCurrentStatus() {
    var actions = document.querySelector('#topbar .top-actions');
    var acc = document.getElementById('account-badge');
    var busy = document.getElementById('busy-badge');
    if (!actions || !acc || !busy) return null;
    var wrap = el('div', 'cur-session');
    wrap.id = 'cur-session';
    var label = el('span', 'cur-session-label');
    var now = el('b', 'cur-now', '当前');
    now.title = '当前会话所在席位与状态';
    label.appendChild(now);
    // T-651：「当前」后面直接就是席位名 + 状态，去掉冗余的 7 字文案。
    wrap.appendChild(label);
    var link = el('a', 'link-1898', 'V8 面板');
    link.id = 'link-1898';
    link.href = 'http://127.0.0.1:1898/';
    // T-651：同标签页跳转，不新开标签页（省资源）；返回靠 V8 页内的「← 3080」。
    link.title = '在当前标签页打开 TITAN V8 只读观察面板（1898）';
    actions.insertBefore(wrap, acc);
    wrap.appendChild(acc);
    wrap.appendChild(busy);
    actions.insertBefore(link, wrap);
    return wrap;
  }
  // T-651：3082 的 renderHeader()→paintBadge() 把账号徽章写成 opencode-1/2（长名字）。
  // 不改 3082 三件套，在增量壳里把「当前」组的席位名压成 OC1/OC2 省横向空间。
  // MutationObserver 兜住每次会话切换后 renderHeader 的重写；比较后再写，避免自激循环。
  var ACCT_ABBR = { main: 'OC1', geczfy: 'OC2' };
  function abbrevCurSeat() {
    var badge = document.querySelector('#cur-session .account-badge');
    if (!badge) return;
    var m = /(?:^|\s)acct-(main|geczfy)(?:\s|$)/.exec(badge.className || '');
    if (!m) return;
    var short = ACCT_ABBR[m[1]];
    if (badge.textContent !== short) badge.textContent = short;
  }
  function watchCurSeat() {
    var wrap = document.getElementById('cur-session');
    if (!wrap) return;
    abbrevCurSeat();
    new MutationObserver(abbrevCurSeat).observe(wrap, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['class'],
    });
  }
  function renderSeats(rows) {
    state.seats = rows || [];
    var byId = {};
    state.seats.forEach(function (r) { byId[r.id] = r; });
    document.querySelectorAll('.seat-dot').forEach(function (d) {
      var r = byId[d.dataset.seat];
      if (!r) return;
      d.dataset.state = r.state || 'IDLE';
      d.title = (r.name || '') + ' · ' + (LABEL[r.state] || r.state) + (r.detail ? ' · ' + r.detail : '');
    });
  }
  function pollSeats() {
    getJson('/api/seats').then(function (j) { renderSeats(j.seats || []); }).catch(function () {});
  }

  // ── ② 左栏上：Orca 多席协作 ──
  function mountRoster() {
    var side = document.getElementById('sidebar');
    if (!side) return null;
    var head = side.querySelector('.side-head');
    if (head) head.style.display = 'none'; // 用户要求：去掉「OpenCode 网页台 / ＋ 新会话」字样，改由下方快捷按钮承担
    var sec = el('section', 'uni-sec');
    sec.id = 'orca-roster';
    var hd = el('div', 'uni-hd');
    // 用户口径：标题本身就是协作台入口，点「团队协作」跳 /orca/；右侧不再放「协作台」。
    var a = el('a', 'uni-title', '团队协作');
    a.href = '/orca/';
    a.title = '打开完整团队协作台：席位模型/思考档/职责、派单、审批、任务记录';
    hd.appendChild(a);
    sec.appendChild(hd);
    side.insertBefore(sec, head ? head.nextSibling : side.firstChild);
    return sec;
  }

  // 花名册只在「+ 新协作」需要时懒加载：平时不占左栏、不发请求、不拖慢首页。
  function loadRosterSeats() {
    if (state.rosterSeats.length) return Promise.resolve(state.rosterSeats);
    return getJson('/api/orca/api/state').then(function (j) {
      state.rosterSeats = j.seats || [];
      return state.rosterSeats;
    }).catch(function () { return []; });
  }

  // ── ③ 左栏下：跨席会话（3082 自己的列表保持原样，这里补齐其余席位） ──
  function mountMixed() {
    var side = document.getElementById('sidebar');
    if (!side) return null;
    var sec = el('section', 'uni-sec');
    sec.id = 'mixed-sessions';
    var list = el('div', 'mix-list');
    list.id = 'mixed-list';
    sec.appendChild(list);
    var groups = document.getElementById('session-groups');
    var filter = document.getElementById('account-filter');
    var anchor = groups || filter;
    if (anchor && anchor.parentNode === side) side.insertBefore(sec, anchor);
    else side.appendChild(sec);
    return sec;
  }
  function renderMixed(data) {
    if (data && data.items) state.mixed = data.items;
    var list = document.getElementById('mixed-list');
    if (!list) return;
    list.textContent = '';
    var items = state.mixed.slice();
    if (state.seatFilter) {
      items = items.filter(function (it) { return (SEAT_ALIAS[it.seat] || it.seat) === state.seatFilter; });
    }
    // 用户口径：最近会话越新越靠上（服务端顺序不作为契约）。
    items = sortRecent(items);
    if (!items.length) { list.appendChild(el('div', 'mix-item', state.seatFilter ? '该席位暂无会话' : '暂无会话')); return; }
    items.slice(0, 60).forEach(function (it) {
      var row = el('div', 'mix-item');
      row.dataset.seat = it.seat || '';
      if (state.selected && state.selected.seat === it.seat && state.selected.id === it.id) row.classList.add('sel');
      var t = el('div', 't');
      t.appendChild(el('b', '', it.title || it.id));
      t.appendChild(el('em', '', fmtClock(it.at)));
      row.appendChild(t);
      var m = el('div', 'm');
      var badge = el('span', 'badge-seat', it.seat);
      badge.dataset.seat = it.seat;
      m.appendChild(badge);
      if (it.state) m.appendChild(el('span', 'uni-chip', LABEL[it.state] || it.state));
      var open = el('button', 'mix-open', '打开');
      open.type = 'button';
      open.addEventListener('click', function (ev) { ev.stopPropagation(); openItem(it); });
      m.appendChild(open);
      row.appendChild(m);
      row.addEventListener('click', function () {
        state.selected = { seat: it.seat, id: it.id };
        renderMixed(data);
        openItem(it);
      });
      list.appendChild(row);
    });
  }
  // ── T-655：Cline 会话页内抽屉：留在 3080 工作台，不再整页跳走 ──
  function openClineDrawer(id) {
    if (!id) return;
    var pageUrl = '/api/cline/session/' + encodeURIComponent(id);
    var url = pageUrl + '?embed=1'; // 嵌入模式：Cline 页隐藏自身会话列表，只留对话区
    var box = document.getElementById('uni-cline-drawer');
    if (!box) {
      box = document.createElement('div');
      box.id = 'uni-cline-drawer';
      box.className = 'uni-drawer';
      box.innerHTML = '<div class="uni-drawer-panel" role="dialog" aria-modal="true" aria-label="Cline 会话">'
        + '<div class="uni-drawer-hd">'
        + '<a class="uni-drawer-open" target="_blank" rel="noopener">独立页打开 ↗</a>'
        + '<button type="button" class="uni-drawer-close" title="关闭（Esc）">✕</button></div>'
        + '<iframe class="uni-drawer-frame" title="Cline 会话"></iframe></div>';
      document.body.appendChild(box);
      box.querySelector('.uni-drawer-close').addEventListener('click', closeClineDrawer);
      box.addEventListener('click', function (ev) { if (ev.target === box) closeClineDrawer(); });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && box.classList.contains('open')) closeClineDrawer();
      });
    }
    box.querySelector('.uni-drawer-open').href = pageUrl;
    var frame = box.querySelector('.uni-drawer-frame');
    if (frame.getAttribute('src') !== url) frame.setAttribute('src', url);
    document.body.classList.add('uni-drawer-open'); // 外层会话列表收起，抽屉占满
    box.classList.add('open');
  }
  function closeClineDrawer() {
    var box = document.getElementById('uni-cline-drawer');
    if (box) box.classList.remove('open');
    document.body.classList.remove('uni-drawer-open'); // 关闭即恢复外层布局
  }
  function openItem(it) {
    var u = null;
    var seat = String(it.seat || '');
    if (seat === 'cline') { openClineDrawer(it.id); return; }
    else if (seat === 'orca') u = '/api/orca/task/' + encodeURIComponent(it.id);
    else if (seat.indexOf('opencode') === 0) u = '/session/' + encodeURIComponent(it.id);
    // 用户口径：会话记录在当前标签页打开，不再制造新标签页（标签页多 = 资源占用高）。
    if (u) location.href = u;
    else toast(seat + ' 暂无可打开的网页会话');
  }
  function pollMixed() {
    getJson('/api/sessions').then(renderMixed).catch(function () {});
  }

  // ── ④ 席位筛选：点灯牌或账号下拉即筛选最近会话 ──
  var SEAT_ALIAS = { opencode: 'opencode-1', opencode2: 'opencode-2', dsh: 'dsh', kilo: 'kilo', cline: 'cline' };
  function flashSeat(id) {
    var row = document.querySelector('.mix-item[data-seat="' + id + '"]');
    if (!row) return;
    try { row.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
    setTimeout(function () { row.classList.remove('flash'); }, 1200);
  }
  function focusSeat(id, opts) {
    opts = opts || {};
    state.seatFilter = id;
    document.querySelectorAll('.seat-dot').forEach(function (d) { d.classList.toggle('cur', d.dataset.seat === id); });
    var acc = document.getElementById('account-filter');
    var want = filterValueOfSeat(id);
    if (acc && acc.value !== want && [].some.call(acc.options, function (o) { return o.value === want; })) acc.value = want;
    renderMixed();
    if (!opts.quiet) flashSeat(id);
    if (opts.toast) toast('筛选：' + id);
  }

  // ── ⑤ 快捷新建：+ 新会话（单席，先选席位）/ + 新协作（多席） ──
  function newSession(id) {
    id = id || 'opencode-1';
    var acc = document.getElementById('account-filter');
    if (id === 'opencode-1' || id === 'opencode-2') {
      var want = id === 'opencode-1' ? 'main' : 'geczfy';
      if (acc) { acc.value = want; acc.dispatchEvent(new Event('change', { bubbles: true })); }
      var nb = document.getElementById('btn-new');
      if (!nb) return toast('页面没有新建按钮');
      nb.click();
      setTimeout(function () {
        var na = document.getElementById('new-account');
        if (na) na.value = want;
        var nt = document.getElementById('new-title');
        if (nt) nt.focus();
      }, 100);
      return toast('在 ' + id + ' 新建 OpenCode 会话');
    }
    if (id === 'cline') {
      fetchRaw('/api/cline/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '新会话 ' + new Date().toLocaleTimeString() }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) return toast('Cline 新建失败：' + (j.error || ''));
          toast('已建 Cline 会话');
          pollMixed();
          openItem({ seat: 'cline', id: j.session.id });
        })
        .catch(function (e) { toast('Cline 新建失败：' + e.message); });
      return;
    }
    toast(id + ' 不支持网页新建会话，请用「+ 新协作」派单');
  }

  function orcaSeatId(id) {
    if (id === 'opencode-1') return 'opencode';
    if (id === 'opencode-2') return 'opencode2';
    return id;
  }
  // 协作台席位清单：已知五席立即可用；Orca 的实际花名册在点开时懒加载补齐。
  function collabSeatList() {
    if (state.rosterSeats.length) return state.rosterSeats;
    return SEATS.map(function (s) { return { id: orcaSeatId(s.id), label: s.short }; });
  }
  function renderCollabPicks() {
    var box = document.getElementById('uni-collab-seats');
    if (!box) return;
    var checked = {};
    [].forEach.call(box.querySelectorAll('input:checked'), function (c) { checked[c.value] = true; });
    var firstRender = !box.querySelector('input');
    box.textContent = '';
    collabSeatList().forEach(function (s, i) {
      var lab = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = s.id;
      cb.checked = firstRender ? i === 0 : !!checked[s.id];
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(s.label || s.id));
      box.appendChild(lab);
    });
  }

  function openCollab() {
    var dlg = document.getElementById('uni-collab-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'uni-collab-dialog';
      dlg.className = 'uni-dialog';
      var h = el('h3', '', '新建协作任务');
      var ta = document.createElement('textarea');
      ta.id = 'uni-collab-spec';
      ta.placeholder = '任务内容：会派给下面选中的席位…';
      var picks = el('div', 'seat-picks');
      picks.id = 'uni-collab-seats';
      var row = el('div', 'row');
      var cancel = el('button', '', '取消');
      cancel.type = 'button';
      cancel.addEventListener('click', function () { dlg.close(); });
      var create = el('button', 'primary', '创建');
      create.type = 'button';
      create.addEventListener('click', submitCollab);
      row.appendChild(cancel);
      row.appendChild(create);
      dlg.appendChild(h);
      dlg.appendChild(ta);
      dlg.appendChild(picks);
      dlg.appendChild(row);
      dlg.appendChild(el('div', 'hint', '单席任务用「+ 新会话」；这里走 Orca 多席派单。'));
      document.body.appendChild(dlg);
    }
    renderCollabPicks();
    if (!state.rosterSeats.length) {
      loadRosterSeats().then(function (list) { if (list.length && dlg.open) renderCollabPicks(); });
    }
    dlg.showModal();
    document.getElementById('uni-collab-spec').focus();
  }

  function submitCollab() {
    var dlg = document.getElementById('uni-collab-dialog');
    var spec = (document.getElementById('uni-collab-spec') || {}).value || '';
    var seats = [].map.call(document.querySelectorAll('#uni-collab-seats input:checked'), function (c) { return c.value; });
    if (!spec.trim()) return toast('任务内容为空');
    if (!seats.length) return toast('至少选一个席位');
    fetchRaw('/api/orca/api/dispatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ spec: spec, seats: seats }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) return toast('Orca 拒绝：' + (j.error || ''));
        toast('已派单：' + (j.taskId || ''));
        if (dlg) dlg.close();
      })
      .catch(function (e) { toast('派单失败：' + e.message); });
  }

  // 「+ 新会话」自己带席位菜单：不占常驻空间，也不用再维护一个「发送给」下拉。
  function openSeatMenu(anchor) {
    var old = document.getElementById('uni-seat-menu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var menu = el('div', 'uni-seat-menu');
    menu.id = 'uni-seat-menu';
    SEATS.forEach(function (s) {
      var b = el('button', '', s.short);
      b.type = 'button';
      b.dataset.seat = s.id;
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        close();
        newSession(s.id);
      });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    var r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.round(r.left)) + 'px';
    menu.style.bottom = Math.round(window.innerHeight - r.top + 6) + 'px';
    function close() {
      if (menu.parentNode) menu.parentNode.removeChild(menu);
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    }
    function outside(ev) { if (!menu.contains(ev.target) && ev.target !== anchor) close(); }
    function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); close(); anchor.focus(); } }
    setTimeout(function () {
      document.addEventListener('click', outside, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    var first = menu.querySelector('button');
    if (first) first.focus();
  }

  function mountActions() {
    // 用户口径：+ 新协作 放在团队协作标题行右侧（原「协作台」位置）；+ 新会话 放在「中断」与「发送」之间。
    var hd = document.querySelector('#orca-roster .uni-hd');
    var collab = el('button', 'btn small ghost', '+ 新协作');
    collab.type = 'button';
    collab.id = 'uni-new-collab';
    collab.title = '选择多个席位，经 Orca 派发协作任务';
    collab.addEventListener('click', openCollab);
    if (hd) { collab.style.marginLeft = 'auto'; hd.appendChild(collab); }
    var actions = document.querySelector('.composer-actions');
    var send = document.getElementById('btn-send');
    var ns = el('button', 'btn small ghost', '+ 新会话');
    ns.type = 'button';
    ns.id = 'uni-new-session';
    ns.title = '选择席位新建单席会话';
    ns.addEventListener('click', function (ev) { ev.stopPropagation(); openSeatMenu(ns); });
    if (actions && send) actions.insertBefore(ns, send);
  }

  // 账号/席位筛选：3082 原生的 main/geczfy 就是 OpenCode 两席，只补其余三席；
  // 同一席只出现一次（不再同时有 opencode-1 与 OC1），并把「全部账号」改成「最近会话」。
  function relabelAccountFilter() {
    var acc = document.getElementById('account-filter');
    if (!acc) return;
    var text = { '': '最近会话', main: 'OC1', geczfy: 'OC2' };
    [].forEach.call(acc.options, function (o) {
      if (Object.prototype.hasOwnProperty.call(text, o.value)) o.textContent = text[o.value];
    });
    acc.title = '按席位筛选最近会话';
  }
  function ensureSeatOptions() {
    var acc = document.getElementById('account-filter');
    if (!acc) return;
    SEATS.forEach(function (s) {
      if (s.id === 'opencode-1' || s.id === 'opencode-2') return; // 用原生 main/geczfy 选项
      var v = 'seat:' + s.id;
      if (![].some.call(acc.options, function (o) { return o.value === v; })) {
        var o = document.createElement('option');
        o.value = v;
        o.textContent = s.short;
        acc.appendChild(o);
      }
    });
    relabelAccountFilter();
  }
  function restoreSeatFilter() {
    if (!state.seatFilter) return;
    var acc = document.getElementById('account-filter');
    if (!acc) return;
    // 只恢复「3082 重建选项后被清空」的情况；非空值代表用户或原生逻辑刚选过，绝不覆盖。
    if (acc.value !== '') return;
    var want = filterValueOfSeat(state.seatFilter);
    if ([].some.call(acc.options, function (o) { return o.value === want; })) acc.value = want;
  }
  function watchAccountFilter() {
    var acc = document.getElementById('account-filter');
    if (!acc) return;
    ensureSeatOptions();
    // 3082 原生的 change 监听直接挂在 select 上、注册更早；同一目标上 capture 不改变顺序。
    // 所以改挂 document 的 capture 阶段：先拦下，stopPropagation 后原生 handler 不再执行。
    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (!t || t.id !== 'account-filter') return;
      var v = String(t.value || '');
      var seat = seatOfFilterValue(v);
      if (v.indexOf('seat:') !== 0) {
        // OpenCode 两席/全部：原生逻辑照常跑；统一列表筛选与灯牌一起同步（一个状态）。
        state.seatFilter = seat;
        if (seat) focusSeat(seat, { quiet: true });
        else document.querySelectorAll('.seat-dot.cur').forEach(function (d) { d.classList.remove('cur'); });
        renderMixed();
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      focusSeat(seat, { quiet: true });
      flashSeat(seat);
      toast('筛选：' + seat);
    }, true);
    new MutationObserver(function () {
      ensureSeatOptions();
      // 3082 的 loadAccounts 会重建选项并把值重置为「全部账号」；席位筛选激活时恢复显示。
      restoreSeatFilter();
    }).observe(acc, { childList: true });
  }

  // 原生「新建会话」对话框：账号下拉补三席（OpenCode 两席用原生 main/geczfy，不重复）；选非 OpenCode 席时接管提交。
  function ensureNewAccountOptions() {
    var na = document.getElementById('new-account');
    if (!na) return;
    SEATS.forEach(function (s) {
      if (s.id === 'opencode-1' || s.id === 'opencode-2') return; // 用原生 main/geczfy 选项
      var v = 'seat:' + s.id;
      if (![].some.call(na.options, function (o) { return o.value === v; })) {
        var o = document.createElement('option');
        o.value = v;
        o.textContent = s.short;
        na.appendChild(o);
      }
    });
    var text = { main: 'OC1', geczfy: 'OC2' };
    [].forEach.call(na.options, function (o) { if (text[o.value]) o.textContent = text[o.value]; });
  }
  function watchNewDialog() {
    var form = document.getElementById('new-form');
    var na = document.getElementById('new-account');
    if (!form || !na) return;
    ensureNewAccountOptions();
    new MutationObserver(ensureNewAccountOptions).observe(na, { childList: true });
    // 原生 submit 监听在 form 上且注册更早 → 在 document 的 capture 阶段先接管 seat:* 提交。
    document.addEventListener('submit', function (ev) {
      var t = ev.target;
      if (!t || t.id !== 'new-form') return;
      // 与原生同一判据：取消按钮（value=cancel，method=dialog）不接管，让对话框正常关闭。
      if (ev.submitter && ev.submitter.value !== 'create') return;
      var cur = document.getElementById('new-account');
      if (!cur || String(cur.value || '').indexOf('seat:') !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      var id = cur.value.slice(5);
      var title = (document.getElementById('new-title') || {}).value || '';
      var dir = (document.getElementById('new-dir') || {}).value || '';
      if (id === 'opencode-1' || id === 'opencode-2') {
        cur.value = id === 'opencode-1' ? 'main' : 'geczfy';
        t.requestSubmit();
        return;
      }
      if (id === 'cline') {
        fetchRaw('/api/cline/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: title, cwd: dir }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!j.ok) return toast('Cline 新建失败：' + (j.error || ''));
            var d = document.getElementById('new-dialog');
            if (d) d.close();
            toast('已建 Cline 会话');
            pollMixed();
            openItem({ seat: 'cline', id: j.session.id });
          })
          .catch(function (e) { toast('Cline 新建失败：' + e.message); });
        return;
      }
      var d0 = document.getElementById('new-dialog');
      if (d0) d0.close();
      toast(id + ' 不支持网页新建会话');
    }, true);
  }

  // 3082 原逻辑只在当前会话忙碌时显示「中断」；用户要求常驻，忙时可点、闲时禁用。
  // 忙碌真相看 #busy-badge（renderHeader 同步维护 class/text）。不要观察按钮自身的
  // hidden：我们强制它常驻可见，观察它会被自己的写入再次触发，空闲时误判为「忙」。
  function keepInterruptVisible() {
    var b = document.getElementById('btn-interrupt');
    if (!b) return;
    var badge = document.getElementById('busy-badge');
    var sync = function () {
      var busy = !!badge && (badge.classList.contains('busy') || /工作中/.test(badge.textContent || ''));
      b.hidden = false;
      b.disabled = !busy;
      b.title = busy ? '中断当前回合' : '当前没有进行中的回合';
    };
    sync();
    if (!badge) { b.disabled = true; return; }
    new MutationObserver(sync).observe(badge, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
  }

  function fmtClock(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // T-653：输入框草稿缓存（每框一份，跨页面/重启）。DRAFT-BEGIN
  var DRAFT_KEY = 'uni3080.draft';
  var KEYISH = /sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|PRIVATE KEY-----/;
  function saveDraft() {
    var input = document.getElementById('input');
    if (!input) return;
    var v = input.value || '';
    if (KEYISH.test(v)) return; // M5：疑似 KEY/令牌一律不落盘
    try {
      if (v) localStorage.setItem(DRAFT_KEY, v);
      else localStorage.removeItem(DRAFT_KEY);
    } catch (e) {}
  }
  function restoreDraft() {
    var input = document.getElementById('input');
    if (!input || input.value) return;
    try {
      var v = localStorage.getItem(DRAFT_KEY) || '';
      if (!v) return;
      if (KEYISH.test(v)) { localStorage.removeItem(DRAFT_KEY); return; }
      input.value = v;
      // 通知 3082 的 updatePalette 刷新发送按钮（程序化赋值不触发 input）
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (e) {}
  }
  function mountDraftCache() {
    var input = document.getElementById('input');
    if (!input) return;
    restoreDraft();
    var timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(saveDraft, 250);
    });
    window.addEventListener('beforeunload', saveDraft);
    var btn = document.getElementById('btn-send');
    if (btn) btn.addEventListener('click', function () {
      // 3082 成功发出会把 input.value 置空；失败保留原文。轮询到空才清草稿。
      var n = 0;
      var poll = setInterval(function () {
        var cur = document.getElementById('input');
        if (!cur || !cur.value || ++n > 600) {
          clearInterval(poll);
          if (!cur || !cur.value) {
            try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
          }
        }
      }, 50);
    });
  }
  // T-653：DRAFT-END

  mountDots();
  mountCurrentStatus();
  watchCurSeat();
  mountDraftCache();
  mountRoster();
  mountActions();
  mountMixed();
  watchAccountFilter();
  watchNewDialog();
  keepInterruptVisible();
  pollSeats(); setInterval(pollSeats, 4000);
  pollMixed(); setInterval(pollMixed, 10000);
})();
`;
