// orchestrator/ui/cline-console/client.mjs
// T-572 Cline 网页台前端逻辑（以字符串形式由 3084 服务提供）。
// 纪律：所有来自会话/模型的内容只用 textContent 写入，绝不拼 innerHTML。

// 状态徽章纯逻辑：测试直接 import；页面内联同一份源码（toString），保证「测的就是跑的」。
import { parseTrigger, filterItems, moveIndex, applyCompletion } from '../shared/palette.mjs';
import { orderSessionsForLanding, togglePinned, readPinned, writePinned } from '../shared/landing.mjs';
import { summarizeEntriesUsage, usageText } from '../shared/usage.mjs';

export function statusClass(s) {
  var t = String(s || '');
  if (t.indexOf('执行中') === 0 || t.indexOf('运行') === 0) return 'running';
  if (t.indexOf('已完成') === 0) return 'done';
  if (t.indexOf('失败') === 0 || t.indexOf('超时') === 0) return 'failed';
  if (t.indexOf('已中断') === 0) return 'interrupted';
  return 'received';
}

// 模型下拉：provider/模型 去重成选项；value = provider + '|' + model。
export function buildModelOptions(providers) {
  var out = [];
  var seen = {};
  (providers || []).forEach(function (p) {
    var model = p.model || 'auto';
    var key = p.id + '|' + model;
    if (seen[key]) return;
    seen[key] = true;
    out.push({ value: key, label: p.id + ' / ' + model + (p.hasKey ? '' : '（无密钥）'), provider: p.id, model: model });
  });
  return out;
}

// 思考档下拉：来源 = 服务端给的 CLI 接受档位；空列表 = 不显示控件（不造假档）。
// xhigh 是 Cline CLI 最大档，界面上标注为 Max 级。
export function buildThinkingOptions(levels, current) {
  var list = Array.isArray(levels) ? levels : [];
  if (!list.length) return [];
  var cur = String(current || '');
  var out = [{ value: '', label: '默认（不传）' }];
  list.forEach(function (v) {
    v = String(v);
    out.push({ value: v, label: v === 'xhigh' ? 'xhigh（Max）' : v });
  });
  if (cur && !out.some(function (o) { return o.value === cur; })) out.push({ value: cur, label: cur + '（当前）' });
  return out;
}

export const CLIENT_JS = `
'use strict';
(function () {
  ${statusClass.toString()}
  ${buildModelOptions.toString()}
  ${buildThinkingOptions.toString()}
  ${parseTrigger.toString()}
  ${filterItems.toString()}
  ${moveIndex.toString()}
  ${applyCompletion.toString()}
  ${orderSessionsForLanding.toString()}
  ${togglePinned.toString()}
  ${readPinned.toString()}
  ${writePinned.toString()}
  ${summarizeEntriesUsage.toString()}
  ${usageText.toString()}
  var $ = function (id) { return document.getElementById(id); };
  // 统一入口挂载前缀（如 '/api/cline'）；独立运行时服务端注入空串，所有链接保持原样。
  var BASE = (typeof window !== 'undefined' && window.__CLINE_BASE) || '';
  var state = {
    sessions: [], current: null, session: null, gen: 0,
    entries: new Map(), elBySeq: new Map(), sigBySeq: new Map(),
    lastSeq: 0, running: false, timerLog: null, timerList: null,
    models: [], thinkingLevels: [], search: '', pinned: [], usage: null
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function fmtClock(ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function fmtDateTime(ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function pretty(v) {
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 4500);
  }
  async function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', cache: 'no-store', headers: {} };
    if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    var r = await fetch(BASE + path, init);
    var j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j || {};
  }

  // ---------- P3：/ 命令与 @ 文件面板 ----------
  var palette = { open: false, items: [], index: 0, mode: '', commands: null, files: [], filesQ: null };
  var BUILTIN = {
    new: function () { $('btn-new').click(); },
    full: function () { if (state.current) window.open(BASE + '/session/' + state.current + '/full', '_blank'); else toast('先选择一个会话'); },
    model: function () { $('model-select').focus(); },
    thinking: function () { $('thinking-select').focus(); },
    interrupt: function () { interrupt(); }
  };
  function paletteSource(trigger, query) {
    if (trigger === '@') {
      if (palette.filesQ !== query) {
        palette.filesQ = query;
        api('/api/files?q=' + encodeURIComponent(query) + '&limit=50').then(function (j) {
          if (palette.filesQ !== query) return;
          palette.files = (j.files || []).map(function (f) { return { id: f, label: f, description: '文件', insert: f + ' ' }; });
          if (palette.open && palette.mode === '@') { palette.items = filterItems(palette.files, query, 50); renderPalette(); }
        }).catch(function () { palette.files = []; });
      }
      return palette.files;
    }
    if (palette.commands === null) {
      palette.commands = [];
      api('/api/commands').then(function (j) {
        palette.commands = (j.commands || []).map(function (c) { return { id: c.name, label: '/' + c.name, description: c.description || '', source: c.source || '', insert: c.insert || ('/' + c.name + ' ') }; });
        if (palette.open && palette.mode === '/') { palette.items = filterItems(palette.commands, '', 50); renderPalette(); }
      }).catch(function () { palette.commands = []; });
    }
    return palette.commands;
  }
  function updatePalette() {
    var box = $('palette');
    if (!box) return;
    var inp = $('input');
    var trig = parseTrigger(inp.value, inp.selectionStart);
    if (!trig) { closePalette(); return; }
    palette.open = true; palette.mode = trig.trigger;
    palette.items = filterItems(paletteSource(trig.trigger, trig.query), trig.query, 50);
    if (palette.index >= palette.items.length) palette.index = 0;
    renderPalette();
  }
  function renderPalette() {
    var box = $('palette');
    var list = $('palette-list');
    var head = $('palette-head');
    if (!box || !list) return;
    if (!palette.open) { box.hidden = true; return; }
    box.hidden = false;
    head.textContent = palette.mode === '@' ? '@ 文件（只插入路径，读不读由 agent 决定）' : '/ 命令（内置命令直接执行；技能命令插入文本）';
    list.textContent = '';
    if (!palette.items.length) { list.appendChild(el('div', 'palette-empty', palette.mode === '@' ? '没有匹配的文件' : '没有匹配的命令')); return; }
    palette.items.forEach(function (it, i) {
      var row = el('button', 'palette-item' + (i === palette.index ? ' active' : ''));
      row.type = 'button';
      row.appendChild(el('span', 'palette-label', it.label));
      if (it.description) row.appendChild(el('span', 'palette-desc', it.description));
      if (it.source) row.appendChild(el('span', 'palette-src', it.source));
      row.addEventListener('mousedown', function (ev) { ev.preventDefault(); palette.index = i; choosePaletteItem(); });
      list.appendChild(row);
    });
    var active = list.children[palette.index];
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }
  function closePalette() {
    palette.open = false; palette.mode = ''; palette.index = 0; palette.filesQ = null;
    var b = $('palette'); if (b) b.hidden = true;
  }
  function choosePaletteItem() {
    var it = palette.items[palette.index];
    if (!it) return;
    var mode = palette.mode;
    var inp = $('input');
    if (mode === '/' && BUILTIN[it.id]) {
      var r0 = applyCompletion(inp.value, inp.selectionStart, { insert: '' });
      inp.value = r0.text; inp.setSelectionRange(r0.caret, r0.caret);
      closePalette();
      BUILTIN[it.id]();
      return;
    }
    var r = applyCompletion(inp.value, inp.selectionStart, it);
    inp.value = r.text; inp.setSelectionRange(r.caret, r.caret);
    closePalette();
    inp.focus();
  }
  $('input').addEventListener('keydown', function (ev) {
    if (!palette.open) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); palette.index = moveIndex(palette.index, 1, palette.items.length); renderPalette(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); palette.index = moveIndex(palette.index, -1, palette.items.length); renderPalette(); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); ev.stopImmediatePropagation(); choosePaletteItem(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closePalette(); }
  });
  $('input').addEventListener('input', updatePalette);
  $('input').addEventListener('click', updatePalette);

  function sidFromPath() {
    var p = location.pathname;
    if (BASE && p.indexOf(BASE) === 0) p = p.slice(BASE.length) || '/';
    var m = p.match(/^\\/session\\/([A-Za-z0-9_-]+)\\/?$/);
    return m ? m[1] : null;
  }
  function selectSession(id, push) {
    if (!id) return;
    clearTimeout(state.timerLog);
    state.gen++;
    state.current = id;
    state.session = null;
    state.entries.clear(); state.elBySeq.clear(); state.sigBySeq.clear();
    state.lastSeq = 0;
    $('messages').textContent = '';
    renderHeader(); renderStatusbar(); renderSidebar();
    if (push !== false) history.pushState({ sid: id }, '', BASE + '/session/' + id);
    pollLog();
  }

  function renderSidebar() {
    var box = $('session-list');
    box.textContent = '';
    var q = state.search.toLowerCase();
    var shown = 0;
    var list = orderSessionsForLanding(state.sessions.filter(function (s) {
      return !q || (s.title + ' ' + s.id).toLowerCase().indexOf(q) !== -1;
    }), state.pinned);
    // B5：按工作区分组（与 3082 同口径），组内固定置顶、其余按最近。
    var groups = [];
    var byDir = {};
    list.forEach(function (s) {
      var d = s.cwd || '(未知工作区)';
      if (!byDir[d]) { byDir[d] = { directory: d, sessions: [] }; groups.push(byDir[d]); }
      byDir[d].sessions.push(s);
    });
    groups.forEach(function (g) {
      var gd = el('div', 'group');
      var gh = el('div', 'group-head', String(g.directory).split(/[\\\\/]+/).filter(Boolean).slice(-2).join('\\\\') || g.directory);
      gh.title = g.directory;
      gd.appendChild(gh);
      g.sessions.forEach(function (s) {
        shown++;
        var row = el('div', 'session-row');
        var b = el('button', 'session-item' + (s.id === state.current ? ' active' : ''));
        b.type = 'button';
        var t = el('span', 't');
        t.appendChild(el('span', 'dot' + (s.status === 'running' || s.queue ? ' busy' : '')));
        t.appendChild(document.createTextNode(s.title || s.id));
        b.appendChild(t);
        b.appendChild(el('span', 'm', fmtClock(s.updated)));
        // T-616：pin 是并列的真按钮，不嵌套进会话按钮。
        var pinned = state.pinned.indexOf(s.id) !== -1;
        var pin = el('button', 'pin-btn', pinned ? '★' : '☆');
        pin.type = 'button';
        pin.title = pinned ? '取消固定' : '固定会话置顶';
        pin.setAttribute('aria-label', pin.title + '：' + (s.title || s.id));
        pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pin.addEventListener('click', function () {
          state.pinned = togglePinned(state.pinned, s.id);
          writePinned(localStorage, 'cline3084.pinned', state.pinned);
          renderSidebar();
        });
        b.addEventListener('click', function () { selectSession(s.id); });
        row.appendChild(b);
        row.appendChild(pin);
        gd.appendChild(row);
      });
      box.appendChild(gd);
    });
    if (!shown) box.appendChild(el('div', 'empty', '没有会话'));
  }
  async function loadSessions() {
    var j = await api('/api/sessions');
    state.sessions = j.sessions || [];
    renderSidebar();
  }
  function scheduleSessions() {
    clearTimeout(state.timerList);
    state.timerList = setTimeout(pollSessions, 5000);
  }
  async function pollSessions() {
    try { await loadSessions(); } catch (e) { /* 网络抖动继续 */ }
    scheduleSessions();
  }

  function metaLine(e, who) {
    var m = el('div', 'meta');
    m.appendChild(el('span', 'seq', '#' + e.seq));
    m.appendChild(document.createTextNode(' · ' + fmtDateTime(e.at) + ' · ' + who));
    return m;
  }
  function entryNode(e) {
    if (e.kind === 'status') {
      var d = el('div', 'entry status');
      d.appendChild(el('span', 'badge ' + statusClass(e.status), e.status));
      d.appendChild(el('span', 'meta', '#' + e.seq + ' · ' + fmtClock(e.at)));
      if (e.error) d.appendChild(el('div', 'bubble', e.error));
      return d;
    }
    if (e.kind === 'user' || e.kind === 'text' || e.kind === 'other') {
      var u = el('div', 'entry ' + e.kind);
      var um = metaLine(e, e.sender || '');
      if (e.kind === 'user' && e.contextIncluded) um.appendChild(el('span', 'badge received', ' 上下文 ' + (e.contextChars || 0) + ' 字符'));
      u.appendChild(um);
      u.appendChild(el('div', 'bubble', e.text || ''));
      return u;
    }
    if (e.kind === 'reasoning') {
      var r = el('details', 'entry reasoning');
      r.appendChild(el('summary', null, '思考 · #' + e.seq + ' · ' + fmtClock(e.at)));
      r.appendChild(el('pre', null, e.text || ''));
      return r;
    }
    if (e.kind === 'tool') {
      var td = el('div', 'entry tool');
      td.appendChild(metaLine(e, e.sender || 'Cline'));
      var card = el('div', 'tool-card');
      var head = el('div', 'tool-head');
      head.appendChild(el('span', 'badge ' + (({ completed: 'done', error: 'failed', running: 'running' })[e.tool.status] || 'received'), e.tool.status));
      head.appendChild(el('span', null, e.tool.name));
      card.appendChild(head);
      if (e.tool.input !== null && e.tool.input !== undefined) { var pi = el('pre'); pi.textContent = '输入:\\n' + pretty(e.tool.input); card.appendChild(pi); }
      if (e.tool.output) { var po = el('pre'); po.textContent = '输出:\\n' + e.tool.output; card.appendChild(po); }
      if (e.tool.error) { var pe = el('pre'); pe.textContent = '错误:\\n' + e.tool.error; card.appendChild(pe); }
      td.appendChild(card);
      return td;
    }
    if (e.kind === 'usage') {
      var us = el('div', 'entry status');
      us.appendChild(el('span', 'badge received', '用量'));
      us.appendChild(el('span', 'meta', '#' + e.seq + ' in=' + (e.usage.input || 0) + ' out=' + (e.usage.output || 0) + ' cost=' + (e.usage.cost || 0)));
      return us;
    }
    if (e.kind === 'receipt') {
      var rc = e.receipt || {};
      var rd = el('div', 'entry status');
      rd.appendChild(el('span', 'badge ' + (rc.finishReason === 'completed' ? 'done' : 'failed'), '回执 · ' + (rc.finishReason || '?')));
      rd.appendChild(el('span', 'meta', '#' + e.seq + ' · ' + ((rc.durationMs || 0) / 1000).toFixed(1) + 's · model=' + (rc.model ? (rc.model.provider + '/' + rc.model.id) : '?')));
      if (rc.usage) rd.appendChild(el('span', 'meta', 'tokens in=' + (rc.usage.inputTokens || 0) + ' out=' + (rc.usage.outputTokens || 0)));
      if (rc.text) rd.appendChild(el('div', 'bubble', rc.text));
      return rd;
    }
    var o = el('div', 'entry other');
    o.appendChild(metaLine(e, e.sender || ''));
    o.appendChild(el('div', 'bubble', e.text || ''));
    return o;
  }
  function renderEntries(incoming) {
    var box = $('messages');
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    incoming.slice().sort(function (a, b) { return a.seq - b.seq; }).forEach(function (e) {
      var sig = JSON.stringify(e);
      if (state.sigBySeq.get(e.seq) === sig) return;
      var node = entryNode(e);
      var old = state.elBySeq.get(e.seq);
      if (old) old.replaceWith(node); else box.appendChild(node);
      state.elBySeq.set(e.seq, node);
      state.sigBySeq.set(e.seq, sig);
      state.entries.set(e.seq, e);
      if (e.seq > state.lastSeq) state.lastSeq = e.seq;
    });
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
  function renderHeader() {
    var s = state.session;
    $('session-title').textContent = s ? (s.title || s.id) : (state.current || '未选择会话');
    $('session-sub').textContent = s ? (s.cwd + ' · ' + s.provider + '/' + s.model + (s.thinking ? ' · thinking=' + s.thinking : '') + ' · 自管会话（上下文接力，非底层续跑）') : '';
    var busy = $('busy-badge');
    if (s) { busy.textContent = state.running ? '执行中' : '空闲'; busy.className = 'badge ' + (state.running ? 'running' : 'idle'); }
    else { busy.textContent = '加载中…'; busy.className = 'badge idle'; }
    $('link-full').hidden = !state.current;
    if (state.current) $('link-full').href = BASE + '/session/' + state.current + '/full';
    var exp = $('link-export');
    if (exp) { exp.hidden = !state.current; if (state.current) exp.href = BASE + '/session/' + state.current + '/full?download=1'; }
    renderThinkingSelect();
  }
  // 思考档只在服务端给出 CLI 接受档位时显示；xhigh 标为 Max 级。默认项 = 不传参数。
  function renderThinkingSelect() {
    var sel = $('thinking-select');
    var label = $('thinking-label');
    if (!sel || !label) return;
    var cur = state.session ? (state.session.thinking || '') : '';
    var opts = buildThinkingOptions(state.thinkingLevels, cur);
    if (!opts.length) { label.hidden = true; sel.textContent = ''; sel.dataset.sig = ''; return; }
    label.hidden = false;
    var sig = JSON.stringify(opts.map(function (o) { return o.value; })) + '|' + cur;
    if (sel.dataset.sig === sig || document.activeElement === sel) return;
    sel.textContent = '';
    opts.forEach(function (o) { var op = el('option', null, o.label); op.value = o.value; sel.appendChild(op); });
    sel.dataset.sig = sig;
    sel.value = opts.some(function (o) { return o.value === cur; }) ? cur : '';
  }
  function renderStatusbar() {
    var s = state.session;
    $('status-busy').textContent = '状态：' + (s ? (state.running ? '执行中' : s.status) : '—');
    $('status-queue').textContent = '队列：' + (s ? s.queue : 0);
    $('status-count').textContent = '条目：' + state.lastSeq;
    $('status-updated').textContent = '最后更新：' + (s ? fmtClock(s.updated) : '—');
    // B12：会话级 usage 汇总（没有数据就显示无数据）
    if ($('status-usage')) $('status-usage').textContent = usageText(summarizeEntriesUsage(Array.from(state.entries.values())));
    $('btn-interrupt').hidden = !state.running;
  }
  function scheduleLog() {
    clearTimeout(state.timerLog);
    state.timerLog = setTimeout(pollLog, 1200);
  }
  async function pollLog() {
    var my = state.gen;
    var sid = state.current;
    if (!sid) return;
    try {
      var j = await api('/api/session/' + encodeURIComponent(sid) + '/log?since=' + state.lastSeq);
      if (my !== state.gen) return;
      state.session = j.session || state.session;
      state.running = !!j.running;
      renderEntries(j.entries || []);
      renderHeader(); renderStatusbar();
    } catch (e) { /* 抖动继续 */ }
    if (my === state.gen) scheduleLog();
  }

  async function loadModels() {
    try {
      var j = await api('/api/models');
      state.models = j.providers || [];
      state.thinkingLevels = Array.isArray(j.thinkingLevels) ? j.thinkingLevels : [];
      var sel = $('model-select');
      sel.textContent = '';
      buildModelOptions(state.models).forEach(function (o) {
        var op = el('option', null, o.label); op.value = o.value;
        sel.appendChild(op);
      });
      var s = state.session;
      if (s) sel.value = s.provider + '|' + s.model;
      renderThinkingSelect();
    } catch (e) { /* 模型列表不可用则不阻塞 */ }
  }
  async function sendMessage() {
    var box = $('input');
    var text = box.value;
    if (!text.trim() || !state.current) return;
    try {
      await api('/api/session/' + encodeURIComponent(state.current) + '/send', { method: 'POST', body: { text: text, sender: $('sender').value, mode: $('send-mode').value } });
      box.value = '';
      toast('已入队（' + $('send-mode').value + '）');
      pollLog();
    } catch (e) { toast('发送失败：' + e.message); }
  }
  async function interrupt() {
    if (!state.current) return;
    try { await api('/api/session/' + encodeURIComponent(state.current) + '/interrupt', { method: 'POST', body: {} }); toast('已请求中断'); pollLog(); }
    catch (e) { toast('中断失败：' + e.message); }
  }
  async function createSession(title, dir) {
    var j = await api('/api/sessions', { method: 'POST', body: { title: title, cwd: dir } });
    await loadSessions();
    selectSession(j.session.id);
  }
  function init() {
    // 嵌入模式（T-657）：被 3080 抽屉 iframe 打开时只留对话区，会话由外层列表选择。
    if (location.search.indexOf('embed=1') >= 0) document.body.classList.add('embed');
    state.pinned = readPinned(localStorage, 'cline3084.pinned');
    $('btn-send').addEventListener('click', sendMessage);
    $('btn-interrupt').addEventListener('click', interrupt);
    $('input').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); sendMessage(); }
    });
    $('search').addEventListener('input', function () { state.search = $('search').value; renderSidebar(); });
    $('sender').addEventListener('change', function () {});
    $('model-select').addEventListener('change', async function () {
      if (!state.current) return;
      var v = $('model-select').value.split('|');
      try {
        await api('/api/session/' + encodeURIComponent(state.current) + '/model', { method: 'POST', body: { provider: v[0], model: v[1] } });
        toast('模型已切换（对新消息生效）'); pollLog();
      } catch (e) { toast('切换失败：' + e.message); }
    });
    $('thinking-select').addEventListener('change', async function (ev) {
      if (!state.current) return;
      try {
        await api('/api/session/' + encodeURIComponent(state.current) + '/model', { method: 'POST', body: { thinking: ev.target.value } });
        toast('思考档：' + (ev.target.value || '默认（不传）') + '（对新消息生效）');
        pollLog();
      } catch (e) { toast('切换思考档失败：' + e.message); }
    });
    $('btn-new').addEventListener('click', function () {
      $('new-dir').value = state.session ? state.session.cwd : '';
      $('new-dialog').showModal();
    });
    $('new-form').addEventListener('submit', async function (ev) {
      var v = ev.submitter ? ev.submitter.value : 'cancel';
      if (v !== 'create') return;
      ev.preventDefault();
      var title = $('new-title').value.trim();
      var dir = $('new-dir').value.trim();
      $('new-dialog').close();
      try { await createSession(title, dir); } catch (e) { toast('创建失败：' + e.message); }
    });
    window.addEventListener('popstate', function () { var sid = sidFromPath(); if (sid) selectSession(sid, false); });
    // ---------- 可拖拽分栏（参考 3081：中间可调，两边可推拉） ----------
    (function initSplitter() {
      var sp = $('splitter'); var side = $('sidebar');
      if (!sp || !side) return;
      var key = 'cline3084.sidebarW';
      try { var w = parseInt(localStorage.getItem(key), 10); if (w >= 180 && w <= window.innerWidth * 0.6) side.style.width = w + 'px'; } catch (e) {}
      var dragging = false;
      function syncAria() {
        sp.setAttribute('aria-valuenow', String(parseInt(side.style.width, 10) || Math.round(side.getBoundingClientRect().width)));
        sp.setAttribute('aria-valuemin', '180');
        sp.setAttribute('aria-valuemax', String(Math.floor(window.innerWidth * 0.6)));
      }
      syncAria();
      sp.addEventListener('mousedown', function (ev) { dragging = true; sp.classList.add('dragging'); document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'; ev.preventDefault(); });
      window.addEventListener('mousemove', function (ev) { if (!dragging) return; var w = Math.min(Math.max(180, ev.clientX), Math.floor(window.innerWidth * 0.6)); side.style.width = w + 'px'; });
      window.addEventListener('mouseup', function () { if (!dragging) return; dragging = false; sp.classList.remove('dragging'); document.body.style.cursor = ''; document.body.style.userSelect = ''; try { localStorage.setItem(key, String(parseInt(side.style.width, 10))); } catch (e) {} syncAria(); });
      // T-616：键盘也能调宽度（分隔条可聚焦，左右方向键 ±16px，Shift 加速）。
      sp.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        ev.preventDefault();
        var step = ev.shiftKey ? 48 : 16;
        var cur = parseInt(side.style.width, 10) || Math.round(side.getBoundingClientRect().width);
        var w = Math.min(Math.max(180, cur + (ev.key === 'ArrowRight' ? step : -step)), Math.floor(window.innerWidth * 0.6));
        side.style.width = w + 'px';
        try { localStorage.setItem(key, String(w)); } catch (e) {}
        syncAria();
      });
    })();

    // ---------- 正文宽度可拖（参考 3081：中间内容宽度可调，两侧手柄） ----------
    (function initContentWidth() {
      var wrap = $('messages-wrap');
      if (!wrap) return;
      var key = 'cline3084.chatWidth';
      function clampWidth(w) {
        var max = Math.max(640, wrap.clientWidth - 176);
        return Math.round(Math.min(Math.max(640, w), max));
      }
      function defaultWidth() { return clampWidth((wrap.clientWidth || 1200) * 0.64); }
      var saved = 0;
      try { saved = parseInt(localStorage.getItem(key), 10); } catch (e) {}
      var width = saved > 0 ? clampWidth(saved) : defaultWidth();
      function apply(w) { width = clampWidth(w); wrap.style.setProperty('--chat-width', width + 'px'); }
      apply(width);
      window.addEventListener('resize', function () { apply(width); });
      ['wh-left', 'wh-right'].forEach(function (id) {
        var h = $(id);
        if (!h) return;
        h.addEventListener('wheel', function (ev) {
          if (ev.ctrlKey || ev.deltaY === 0) return;
          var box = $('messages'); if (!box) return;
          box.scrollTop += ev.deltaY;
          ev.preventDefault();
        }, { passive: false });
        h.addEventListener('mousedown', function (ev) {
          if (ev.button !== 0) return;
          ev.preventDefault();
          h.classList.add('dragging');
          var origin = ev.clientX; var base = width;
          document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none';
          function move(e2) {
            var dx = e2.clientX - origin;
            apply(h.getAttribute('data-side') === 'right' ? base + dx * 2 : base - dx * 2);
          }
          function up() {
            h.classList.remove('dragging');
            document.body.style.cursor = ''; document.body.style.userSelect = '';
            window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
            try { localStorage.setItem(key, String(width)); } catch (e) {}
          }
          window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
        });
        // T-616：手柄可聚焦，键盘也能调正文宽度（左右方向键，Shift 加速）。
        h.setAttribute('aria-valuenow', String(width));
        h.addEventListener('keydown', function (ev) {
          if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
          ev.preventDefault();
          var step = ev.shiftKey ? 64 : 24;
          var dir = (h.getAttribute('data-side') === 'right' ? 1 : -1) * (ev.key === 'ArrowRight' ? 1 : -1);
          apply(width + dir * step);
          h.setAttribute('aria-valuenow', String(width));
          try { localStorage.setItem(key, String(width)); } catch (e) {}
        });
      });
    })();

    loadModels();
    loadSessions().then(function () { var sid = sidFromPath(); if (sid) selectSession(sid, false); });
    pollSessions();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
`;
