// orchestrator/ui/orca-console/client.mjs
// T-563 3083 Orca 网页台前端逻辑（字符串形式由服务提供）。
// 纪律：来自 Orca/模型的内容只用 textContent 写入，绝不拼 innerHTML。

import { parseTrigger, filterItems, moveIndex, applyCompletion } from '../shared/palette.mjs';
import { orderSessionsForLanding, togglePinned, readPinned, writePinned } from '../shared/landing.mjs';
import { summarizeEntriesUsage, usageText } from '../shared/usage.mjs';

// 思考档下拉：来源 = 服务端探到的该席 agent 档位；空列表 = 不支持/未验证，不显示控件（不造假档）。
export function buildEffortOptions(levels, current) {
  var list = Array.isArray(levels) ? levels : [];
  if (!list.length) return [];
  var out = [{ value: '', label: '默认（不传）' }];
  list.forEach(function (v) {
    v = String(v);
    out.push({ value: v, label: v === 'default' ? 'default（等同不传）' : v });
  });
  var cur = String(current || '');
  if (cur && !out.some(function (o) { return o.value === cur; })) out.push({ value: cur, label: cur + '（当前）' });
  return out;
}

export const CLIENT_JS = `
'use strict';
(function () {
  ${buildEffortOptions.toString()}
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
  var state = {
    seats: [], orca: null, deps: {}, tasks: [], workspace: '',
    seatConfig: {}, modelCatalog: [],
    current: null, task: null, gen: 0,
    entries: new Map(), elBySeq: new Map(), sigBySeq: new Map(),
    lastSeq: 0, status: '', stale: false,
    timerLog: null, timerState: null, search: '', seatsSig: '', pinned: []
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function fmtClock(ms) {
    if (!ms) return '—';
    var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function fmtDateTime(ms) {
    if (!ms) return '—';
    var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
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
    var r = await fetch(path, init);
    var j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j || {};
  }

  // ---------- P3：/ 命令与 @ 文件面板 ----------
  var palette = { open: false, items: [], index: 0, mode: '', commands: null, files: [], filesQ: null };
  var BUILTIN = {
    new: function () { $('btn-new').click(); },
    full: function () { if (state.current) window.open('/task/' + state.current + '/full', '_blank'); else toast('先选择一个任务'); },
    approval: function () { $('a-reply').focus(); }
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
    var inp = $('d-spec');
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
    var inp = $('d-spec');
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
  $('d-spec').addEventListener('keydown', function (ev) {
    if (!palette.open) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); palette.index = moveIndex(palette.index, 1, palette.items.length); renderPalette(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); palette.index = moveIndex(palette.index, -1, palette.items.length); renderPalette(); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); ev.stopImmediatePropagation(); choosePaletteItem(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closePalette(); }
  });
  $('d-spec').addEventListener('input', updatePalette);
  $('d-spec').addEventListener('click', updatePalette);

  // ---------- 席位 / 运行时 ----------
  function statusBadge(s) {
    if (s.role && s.role !== 'worker') return el('span', 'badge idle', s.stateText || '按角色');
    if (!state.orca || !state.orca.running) return el('span', 'badge bad', '未运行');
    if (s.ready) return el('span', 'badge ok', '就绪');
    return el('span', 'badge bad', '不可用');
  }
  function seatModelSelect(s) {
    var sel = document.createElement('select');
    sel.className = 'seat-model';
    var def = el('option', null, '默认模型');
    def.value = '';
    sel.appendChild(def);
    var cur = (state.seatConfig.models || {})[s.id] || '';
    var groups = {};
    (state.modelCatalog || []).forEach(function (m) {
      var o = el('option', null, m.auto ? 'Auto: titan-ofm（自动）' : m.id + (m.dupProvider && m.providerID ? ' @' + m.providerID : ''));
      o.value = m.providerID && m.id.indexOf(m.providerID + '/') !== 0 ? (m.providerID + '/' + m.id) : m.id;
      if (m.auto) { sel.appendChild(o); return; }
      var g = m.group || '其他';
      if (!groups[g]) { groups[g] = document.createElement('optgroup'); groups[g].label = g; }
      groups[g].appendChild(o);
    });
    Object.keys(groups).forEach(function (g) { sel.appendChild(groups[g]); });
    if (cur) {
      var has = false;
      sel.querySelectorAll('option').forEach(function (o) { if (o.value === cur) has = true; });
      if (!has) { var o2 = el('option', null, cur); o2.value = cur; sel.appendChild(o2); }
      sel.value = cur;
    }
    sel.title = '该席后续派单使用的模型（数据源：3001 网关 + 客户端模型；选择即保存）';
    sel.addEventListener('change', function () { saveSeatConfig(s.id, { modelId: sel.value }); });
    return sel;
  }
  function seatEffortControl(s) {
    var box = el('span', 'seat-effort');
    var levels = s.effortLevels || [];
    var cur = (state.seatConfig.efforts || {})[s.id] || '';
    if (!levels.length) {
      if (s.effortNote) {
        var note = el('span', 'role', '思考档：' + s.effortNote);
        note.title = '依据：Orca 该 agent 的能力声明';
        box.appendChild(note);
      }
      return box;
    }
    var sel = document.createElement('select');
    sel.className = 'seat-model';
    buildEffortOptions(levels, cur).forEach(function (o) {
      var op = el('option', null, o.label); op.value = o.value; sel.appendChild(op);
    });
    sel.value = cur && levels.indexOf(cur) !== -1 ? cur : '';
    var hasModel = !!((state.seatConfig.models || {})[s.id]);
    sel.disabled = !hasModel;
    sel.title = hasModel ? '该席后续派单的思考档（--effort；仅 Orca Chat 模式生效；来源：Orca 该 agent 支持的档位）' : '先选模型：Orca 要求 --effort 必须配 --model';
    sel.addEventListener('change', function () { saveSeatConfig(s.id, { effort: sel.value }); });
    box.appendChild(sel);
    return box;
  }
  function seatRoleBits(s) {
    var role = (state.seatConfig.roles || {})[s.id] || s.stateText || (s.role === 'worker' ? '执行席（在 Orca 工作树跑）' : '');
    var span = el('span', 'role', role);
    var btn = el('button', 'btn mini', '改职责');
    btn.type = 'button';
    btn.title = '职责是给派单与验收看的口径标注，不约束 Orca 行为';
    btn.addEventListener('click', function () {
      var v = prompt('职责说明（口径标注，不约束 Orca 行为）', role);
      if (v !== null) saveSeatConfig(s.id, { roleNote: v.trim() });
    });
    return { span: span, btn: btn };
  }
  async function saveSeatConfig(seat, patch) {
    try {
      var body = Object.assign({ seat: seat }, patch);
      var j = await api('/api/seat-config', { method: 'POST', body: body });
      state.seatConfig = j.seatConfig || {};
      renderSeats();
      toast('已保存 ' + seat + ' 的配置');
    } catch (e) { toast('保存失败：' + e.message); }
  }
  async function loadModelCatalog() {
    try { var j = await api('/api/models'); state.modelCatalog = j.models || []; } catch (e) { state.modelCatalog = []; }
  }
  function renderSeats() {
    var box = $('seat-list');
    box.textContent = '';
    var st = $('orca-status');
    var running = !!(state.orca && state.orca.running);
    st.className = 'orca-status ' + (running ? 'on' : 'off');
    st.textContent = '';
    st.appendChild(el('span', 'dot'));
    st.appendChild(document.createTextNode('Orca 运行时：' + (running ? '已就绪' : '未运行')));
    (state.seats || []).forEach(function (s) {
      var row = el('div', 'seat-row');
      var line1 = el('div', 'seat-line');
      line1.appendChild(el('span', 'sid', s.id));
      line1.appendChild(statusBadge(s));
      if (!s.ready && s.reason) line1.appendChild(el('span', 'why', s.reason));
      row.appendChild(line1);
      var line2 = el('div', 'seat-line');
      line2.appendChild(seatModelSelect(s));
      line2.appendChild(seatEffortControl(s));
      var bits = seatRoleBits(s);
      line2.appendChild(bits.span);
      line2.appendChild(bits.btn);
      row.appendChild(line2);
      box.appendChild(row);
    });
    renderSeatChecks();
  }
  function renderSeatChecks() {
    var box = $('seat-checks');
    var checked = {};
    box.querySelectorAll('input:checked').forEach(function (i) { checked[i.value] = true; });
    box.textContent = '';
    (state.seats || []).forEach(function (s) {
      if (s.role && s.role !== 'worker') return;
      var lab = el('label', s.ready ? '' : 'off');
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = s.id; cb.disabled = !s.ready;
      if (checked[s.id] || (!Object.keys(checked).length && s.ready && box.childElementCount === 0)) cb.checked = s.ready;
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(s.id + (s.ready ? '' : '（不可用）')));
      lab.title = s.reason || '';
      box.appendChild(lab);
    });
  }

  // ---------- 任务列表 ----------
  function statusClass(s) {
    if (s === '已完成') return 'ok';
    if (s === '失败') return 'bad';
    if (s === '执行中') return 'run';
    if (s === '等待人工') return 'wait';
    return 'idle';
  }
  function renderTasks() {
    var box = $('task-list');
    box.textContent = '';
    var q = state.search.toLowerCase();
    var list = state.tasks.filter(function (t) {
      return !q || (t.title + ' ' + t.id + ' ' + (t.seats || []).join(' ') + ' ' + (t.workspace || '')).toLowerCase().indexOf(q) !== -1;
    });
    if (!list.length) { box.appendChild(el('div', 'empty', '还没有派单')); return; }
    var ordered = orderSessionsForLanding(list.map(function (t) { return { id: t.id, updated: t.updatedAt, task: t }; }), state.pinned).map(function (x) { return x.task; });
    // B5：按工作区分组（固定置顶、其余最近在前）。
    var groups = [];
    var byWs = {};
    ordered.forEach(function (t) {
      var w = t.workspace || '(未知工作区)';
      if (!byWs[w]) { byWs[w] = { ws: w, tasks: [] }; groups.push(byWs[w]); }
      byWs[w].tasks.push(t);
    });
    groups.forEach(function (g) {
      var gd = el('div', 'group');
      gd.appendChild(el('div', 'group-head', '任务 · ' + (String(g.ws).split(/[\\\\/]+/).filter(Boolean).slice(-2).join('\\\\') || g.ws)));
      g.tasks.forEach(function (t) {
        var row = el('div', 'session-row');
        var b = el('button', 'session-item' + (t.id === state.current ? ' active' : ''));
        b.type = 'button';
        var title = el('span', 't', t.title || t.id);
        b.appendChild(title);
        b.appendChild(el('span', 'm', (t.seats || []).join('+') + ' · ' + t.status + ' · ' + fmtClock(t.updatedAt)));
        // T-616：pin 是并列的真按钮，不嵌套进会话按钮。
        var pinned = state.pinned.indexOf(t.id) !== -1;
        var pin = el('button', 'pin-btn', pinned ? '★' : '☆');
        pin.type = 'button';
        pin.title = pinned ? '取消固定' : '固定任务置顶';
        pin.setAttribute('aria-label', pin.title + '：' + (t.title || t.id));
        pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pin.addEventListener('click', function () {
          state.pinned = togglePinned(state.pinned, t.id);
          writePinned(localStorage, 'orca3083.pinned', state.pinned);
          renderTasks();
        });
        b.addEventListener('click', function () { selectTask(t.id); });
        row.appendChild(b);
        row.appendChild(pin);
        gd.appendChild(row);
      });
      box.appendChild(gd);
    });
  }
  async function loadTasks() {
    var j = await api('/api/tasks');
    state.tasks = j.tasks || [];
    state.workspace = j.workspace || state.workspace;
    state.seatConfig = j.seatConfig || state.seatConfig;
    if (!$('d-workspace').value && state.workspace) $('d-workspace').value = state.workspace;
    renderTasks();
  }
  async function loadState() {
    var j = await api('/api/state');
    state.seats = j.seats || []; state.orca = j.orca || null; state.deps = j.deps || {};
    state.tasks = j.tasks || []; state.workspace = j.workspace || '';
    state.seatConfig = j.seatConfig || {};
    if (!$('d-workspace').value) $('d-workspace').value = state.workspace;
    renderSeats(); renderTasks();
  }
  function scheduleState() {
    clearTimeout(state.timerState);
    // 页面不可见时降频：后台标签不值得每 10 秒 spawn 一次 Orca CLI。
    state.timerState = setTimeout(pollState, document.hidden ? 60000 : 10000);
  }
  async function pollState() {
    try { await loadState(); } catch (e) { /* 保持轮询 */ }
    scheduleState();
  }

  // ---------- 任务路由与记录 ----------
  function taskIdFromPath() {
    var m = location.pathname.match(/^\\/task\\/([A-Za-z0-9_-]+)\\/?$/);
    return m ? m[1] : null;
  }
  function selectTask(id, push) {
    if (!id) return;
    clearTimeout(state.timerLog);
    state.gen++;
    state.current = id; state.task = null;
    state.entries.clear(); state.elBySeq.clear(); state.sigBySeq.clear();
    state.lastSeq = 0; state.status = ''; state.stale = false;
    $('messages').textContent = '';
    if (push !== false) history.pushState({ tid: id }, '', '/task/' + id);
    renderHeader(); renderStatusbar(); renderTasks();
    pollLog();
  }
  function kindClass(k) { return k; }
  function entryNode(e) {
    if (e.kind === 'status') {
      var d = el('div', 'entry status');
      d.appendChild(el('span', 'badge ' + statusClass(e.status), e.status));
      d.appendChild(el('span', 'meta', '#' + e.seq + ' · ' + e.time));
      return d;
    }
    var box = el('div', 'entry ' + kindClass(e.kind));
    var m = el('div', 'meta');
    m.appendChild(el('span', 'seq', '#' + e.seq));
    m.appendChild(document.createTextNode(' · ' + e.time + ' · ' + (e.sender || '系统')));
    box.appendChild(m);
    box.appendChild(el('div', 'bubble', e.text || ''));
    return box;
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
      state.elBySeq.set(e.seq, node); state.sigBySeq.set(e.seq, sig);
    });
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
  function renderHeader() {
    var t = state.task;
    $('task-title').textContent = t ? (t.title || t.id) : '未选择任务';
    $('task-sub').textContent = t ? (t.id + ' · ' + (t.seats || []).join('+') + ' · ' + (t.workspace || '') + (t.related ? ' · 关联 ' + t.related : '') + (t.context ? ' · 含上下文包' : '')) : '';
    var b = $('task-badge');
    if (!t) { b.textContent = '空闲'; b.className = 'badge idle'; }
    else { b.textContent = t.status; b.className = 'badge ' + statusClass(t.status); }
    var full = $('link-full');
    if (t) { full.href = '/task/' + t.id + '/full'; full.hidden = false; } else full.hidden = true;
    var exp = $('link-export');
    if (exp) { if (t) { exp.href = '/task/' + t.id + '/full?download=1'; exp.hidden = false; } else exp.hidden = true; }
  }
  function renderStatusbar() {
    var t = state.task;
    var sb = $('status-busy');
    sb.textContent = t ? t.status : '空闲';
    sb.className = 'status-item' + (t && t.status === '执行中' ? ' on' : '');
    $('status-updated').textContent = '最后更新：' + (t ? fmtDateTime(t.updatedAt) : '—') + (state.stale ? '（数据可能滞后）' : '');
    $('status-count').textContent = '条目：' + state.lastSeq;
    if ($('status-usage')) $('status-usage').textContent = usageText(summarizeEntriesUsage(Array.from(state.entries.values())));
  }
  async function pollLog() {
    clearTimeout(state.timerLog);
    var gen = state.gen;
    if (!state.current) { state.timerLog = setTimeout(pollLog, 2000); return; }
    try {
      var j = await api('/api/task/' + encodeURIComponent(state.current) + '/log?since=' + state.lastSeq);
      if (gen !== state.gen) return;
      state.task = j.task; state.status = j.status; state.stale = false;
      (j.entries || []).forEach(function (e) {
        state.entries.set(e.seq, e);
        if (e.seq > state.lastSeq) state.lastSeq = e.seq;
      });
      renderEntries(j.entries || []);
      renderHeader(); renderStatusbar();
      var idx = state.tasks.findIndex(function (x) { return x.id === j.task.id; });
      if (idx >= 0) state.tasks[idx] = j.task; else state.tasks.unshift(j.task);
      renderTasks();
    } catch (e) {
      if (gen === state.gen) { state.stale = true; renderStatusbar(); }
    }
    if (gen === state.gen) state.timerLog = setTimeout(pollLog, 2000);
  }

  // ---------- 派单 ----------
  async function dispatch() {
    var spec = $('d-spec').value.trim();
    if (!spec) { toast('任务原文为空'); return; }
    var seats = [];
    $('seat-checks').querySelectorAll('input:checked').forEach(function (i) { seats.push(i.value); });
    if (!seats.length) { toast('先选席位'); return; }
    $('btn-dispatch').disabled = true;
    try {
      var j = await api('/api/dispatch', { method: 'POST', body: {
        seats: seats, workspace: $('d-workspace').value.trim(), spec: spec,
        title: $('d-title').value.trim(), related: $('d-related').value.trim(),
        context: {
          goal: $('d-goal').value.trim(),
          files: $('d-files').value.trim(),
          conclusions: $('d-conclusions').value.trim()
        }
      } });
      toast(j.duplicate ? ('重复派单：已存在任务 ' + j.taskId) : ('已派单 ' + j.taskId + '（序号 ' + j.seq + '）'));
      $('d-spec').value = '';
      $('d-goal').value = ''; $('d-files').value = ''; $('d-conclusions').value = '';
      await loadState();
      selectTask(j.taskId);
    } catch (e) {
      toast('派单失败：' + e.message);
    } finally { $('btn-dispatch').disabled = false; }
  }

  // ---------- 审批卡片回复（A2） ----------
  async function replyApproval() {
    if (!state.current) { toast('先选择一个任务'); return; }
    var txt = $('a-reply').value.trim();
    var m = txt.match(/^(\\d+)/);
    if (!m) { toast('请以数字开头：1/2/3'); return; }
    try {
      var j = await api('/api/task/' + encodeURIComponent(state.current) + '/approval', { method: 'POST', body: { choice: Number(m[1]), reason: $('a-reason').value.trim() } });
      toast('已裁定：' + ((j.resolved || []).join(', ') || '（无）'));
      $('a-reply').value = ''; $('a-reason').value = '';
      await pollLog();
    } catch (e) {
      toast('裁定失败：' + e.message);
    }
  }

  // ---------- 事件 ----------
  $('btn-new').addEventListener('click', function () {
    clearTimeout(state.timerLog);
    state.gen++; state.current = null; state.task = null;
    $('messages').textContent = '';
    history.pushState({}, '', '/');
    renderHeader(); renderStatusbar();
    $('d-spec').focus();
  });
  $('btn-dispatch').addEventListener('click', dispatch);
  $('btn-approval').addEventListener('click', replyApproval);
  $('search').addEventListener('input', function (ev) { state.search = ev.target.value; renderTasks(); });
  window.addEventListener('popstate', function () { var id = taskIdFromPath(); if (id) selectTask(id, false); });
  // 回到前台立即刷新一次，不等后台降频的长定时器。
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    clearTimeout(state.timerState);
    pollState();
  });

  (async function boot() {
    state.pinned = readPinned(localStorage, 'orca3083.pinned');
    // 先取任务列表（毫秒级），席位探测（秒级）放后面；模型清单与状态并行取。
    try { await loadTasks(); } catch (e) { /* 状态接口会再补 */ }
    await Promise.all([
      loadModelCatalog().catch(function () { /* 空清单 */ }),
      loadState().catch(function (e) { toast('加载失败：' + e.message); })
    ]);
    var id = taskIdFromPath();
    if (id) selectTask(id, false);
    else {
      // D3 固定落地页：不自动跳任务；固定置顶、其余按最近，URL 由选择动作产生。
      renderTasks();
      $('messages').appendChild(el('div', 'empty', '从左侧选择一个任务（固定任务置顶；地址栏 URL 始终对应所选任务）'));
    }
    scheduleState();
  })();

  // 模型库随账号增减变化：每 24 小时刷新一次（用户正在操作席位区时不打扰）。
  setInterval(async function () {
    var ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#seat-list')) return;
    await loadModelCatalog();
    renderSeats();
  }, 24 * 60 * 60 * 1000);
})();
`;
