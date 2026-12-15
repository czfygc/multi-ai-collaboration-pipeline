// orchestrator/ui/opencode-console/client.mjs
// T-562 OpenCode 网页台前端逻辑（以字符串形式由 3082 服务提供）。
// 纪律：所有来自会话/模型的内容只用 textContent 写入，绝不拼 innerHTML。
import { parseTrigger, filterItems, moveIndex, applyCompletion } from '../shared/palette.mjs';
import { orderSessionsForLanding, togglePinned, readPinned, writePinned } from '../shared/landing.mjs';

// 审批卡片回数字：有权限请求在等时，输入框里的纯数字 1/2/3 = 允许一次/始终允许/拒绝。
// 测试直接 import；页面内联同一份源码（toString），保证「测的就是跑的」。
export function parsePermissionReply(text, pendingCount) {
  var t = String(text || '').trim();
  if (!pendingCount) return null;
  if (t === '1') return { decision: 'once' };
  if (t === '2') return { decision: 'always' };
  if (t === '3') return { decision: 'reject' };
  return null;
}

// 主对话表单回数字：1/2/3… = 选该表单第一个有选项字段的第 N 项（审批卡片即 [1]继续/[2]拒绝/[3]中止）。
// 只有「其余必填字段都有默认值」时才能一键作答，否则返回 null 让用户补齐，不假装答全。
// 权限请求是另一套卡片（parsePermissionReply），两者不混用。
export function formAnswerFor(text, form) {
  var t = String(text || '').trim();
  if (!/^\d+$/.test(t) || !form) return null;
  var n = Number(t);
  var fields = (form.fields || []).filter(function (f) { return f && !f.hidden; });
  var pick = null;
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    if ((f.type === 'string' || f.type === 'multiselect') && f.options && f.options.length) { pick = f; break; }
  }
  if (!pick || n < 1 || n > pick.options.length) return null;
  var answer = {};
  for (var j = 0; j < fields.length; j++) {
    var g = fields[j];
    if (g === pick) continue;
    if (g.default !== undefined) { answer[g.key] = g.default; continue; }
    if (g.required) return null; // 还有必填项没答，不能只回一个数字
  }
  var v = pick.options[n - 1].value;
  answer[pick.key] = pick.type === 'multiselect' ? [v] : v;
  return { answer: answer, n: n, label: pick.options[n - 1].label };
}

// 模型下拉的纯逻辑：测试直接 import；页面里内联同一份源码（toString），保证「测的就是跑的」。
export function buildModelOptions(models) {
  const out = [];
  const groups = {};
  for (const m of models || []) {
    const item = {
      label: m.auto ? 'Auto: titan-ofm（自动）' : ((m.name && m.name !== m.id ? m.name : m.id) + (m.dupProvider && m.providerID ? ' @' + m.providerID : '')),
      value: m.id,
      provider: m.providerID || '',
    };
    if (m.auto) { out.push(item); continue; }
    const g = m.group || '其他';
    if (!groups[g]) { groups[g] = { group: g, options: [] }; out.push(groups[g]); }
    groups[g].options.push(item);
  }
  return out;
}

// 思考档位下拉的纯逻辑（A1）：模型 variants 非空才出选项；空列表 = 不显示控件（不造假档）。
export function buildVariantOptions(model, current) {
  var list = model && Array.isArray(model.variants) ? model.variants : [];
  if (!list.length) return [];
  var cur = String(current || '');
  var out = list.map(function (v) { return { value: String(v), label: String(v) }; });
  if (cur && !out.some(function (o) { return o.value === cur; })) out.unshift({ value: cur, label: cur + '（当前）' });
  if (!cur) out.unshift({ value: '', label: '默认档' });
  return out;
}

// 会话模型引用 provider/id#variant → 三段（模型与思考档下拉同步用）。
export function splitModelRef(ref) {
  var s = String(ref || '');
  var hash = s.indexOf('#');
  var variant = hash >= 0 ? s.slice(hash + 1) : '';
  var base = hash >= 0 ? s.slice(0, hash) : s;
  var slash = base.indexOf('/');
  return { providerID: slash > 0 ? base.slice(0, slash) : '', id: slash > 0 ? base.slice(slash + 1) : base, variant: variant };
}

// 图片附件（客户端能发截图，网页台对齐）：只把 data:image/* 转成上游 FileAttachment 输入。
export function imageFilesPayload(images) {
  return (Array.isArray(images) ? images : []).filter(function (im) {
    return im && typeof im.dataUrl === 'string' && /^data:image\//.test(im.dataUrl);
  }).slice(0, 3).map(function (im) {
    return { uri: im.dataUrl, name: String(im.name || 'image').slice(0, 80) };
  });
}

// 席位真名（T-605）：main/geczfy 只是内部路由 id，页面上一律显示席位真名。
// 未登记的 id 原样显示，不臆造名字。
export function seatName(id) {
  var names = { main: 'opencode-1', geczfy: 'opencode-2' };
  var s = String(id || '');
  return names[s] || (s || '未归属');
}

export const CLIENT_JS = `
'use strict';
(function () {
  ${parsePermissionReply.toString()}
  ${formAnswerFor.toString()}
  ${buildModelOptions.toString()}
  ${buildVariantOptions.toString()}
  ${splitModelRef.toString()}
  ${imageFilesPayload.toString()}
  ${seatName.toString()}
  ${parseTrigger.toString()}
  ${filterItems.toString()}
  ${moveIndex.toString()}
  ${applyCompletion.toString()}
  ${orderSessionsForLanding.toString()}
  ${togglePinned.toString()}
  ${readPinned.toString()}
  ${writePinned.toString()}
  var $ = function (id) { return document.getElementById(id); };
  var state = {
    sessions: [], groups: [], workspace: '',
    accounts: [], accountInfo: [], accountFilter: '', currentAccount: '', leases: [], pinned: [],
    current: null, session: null, gen: 0,
    entries: new Map(), elBySeq: new Map(), sigBySeq: new Map(),
    lastSeq: 0, busy: false, stale: false, usage: null, models: [], modelStale: false, switching: false, modelReloadPending: false,
    timerLog: null, timerList: null, es: null, sseFailedAt: 0, lastEventAt: 0,
    permsSig: '', perms: [], forms: [], formsSig: '', search: '', images: []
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
  function shortDir(d) {
    if (!d) return '(未知工作区)';
    var parts = String(d).split(/[\\\\/]+/).filter(Boolean);
    return parts.slice(-2).join('\\\\') || d;
  }
  function accountLabel(a) { return seatName(a); }
  function paintBadge(node, a) {
    if (!node) return;
    if (!a) { node.hidden = true; node.textContent = ''; return; }
    node.hidden = false;
    node.className = 'account-badge acct-' + a;
    node.textContent = accountLabel(a);
    node.title = '会话归属席位：' + seatName(a) + '（内部账号 id：' + a + '）';
  }
  function paintAccountAlert(errorMsg) {
    var n = $('account-alert');
    if (!n) return;
    if (errorMsg) {
      n.hidden = false; n.className = 'account-alert';
      n.textContent = '账号服务不可达：' + errorMsg + '（发送/打开会话时按该账号 XDG 环境自动拉起）';
      return;
    }
    n.hidden = true; n.textContent = '';
  }
  function paintConflict(c) {
    var n = $('conflict-banner');
    if (!n) return;
    if (!c || !c.conflict) { n.hidden = true; n.textContent = ''; return; }
    n.hidden = false;
    n.textContent = '回合期间检测到文件变化（需人工核对，系统未自动合并、未覆盖）：\\n' + c.summary;
  }
  async function loadLeases() {
    try {
      var j = await api('/api/leases');
      state.leases = j.leases || [];
    } catch (e) { return; }
    var node = $('status-lease');
    if (!node) return;
    var curDir = state.session && state.session.directory;
    var mine = state.leases.find(function (x) { return !!(curDir && x.workspace && String(x.workspace).toLowerCase() === String(curDir).toLowerCase()); });
    var q = mine && mine.queue.find(function (x) { return x.sid === state.current; });
    var writers = (mine && mine.writers) || [];
    if (writers.length) {
      node.className = 'status-item lease-wait';
      var who = writers.map(function (w) { return w.sid + '（' + seatName(w.account) + '）'; });
      node.textContent = '写者：' + writers.length + ' 个会话正在改这个工作区：' + who.slice(0, 3).join('、') + (who.length > 3 ? ' …' : '');
    } else if (q) {
      node.className = 'status-item lease-wait';
      node.textContent = '等待写锁：第 ' + q.position + ' 位（' + (mine.holder ? mine.holder.sid : '空闲') + ' 持锁）';
    } else if (mine && mine.holder) {
      node.className = 'status-item lease-wait';
      node.textContent = '写者：会话 ' + mine.holder.sid + '（' + seatName(mine.holder.account) + '）正在改这个工作区';
    } else {
      node.className = 'status-item';
      node.textContent = '写者：空闲';
    }
  }
  async function loadAccounts() {
    var j = await api('/api/accounts');
    state.accountInfo = j.accounts || [];
    state.accounts = state.accountInfo.map(function (x) { return String(x.id); });
    var filter = $('account-filter');
    var prevFilter = filter.value;
    filter.textContent = '';
    var all = el('option', null, '全部账号'); all.value = ''; filter.appendChild(all);
    state.accounts.forEach(function (id) { var o = el('option', null, seatName(id)); o.value = id; filter.appendChild(o); });
    filter.value = state.accounts.indexOf(prevFilter) !== -1 ? prevFilter : '';
    state.accountFilter = filter.value;

    var sel = $('new-account');
    var last = '';
    try { last = localStorage.getItem('opencode3082.lastAccount') || ''; } catch (e) {}
    sel.textContent = '';
    state.accounts.forEach(function (id) { var o = el('option', null, seatName(id)); o.value = id; sel.appendChild(o); });
    var pick = state.accounts.indexOf(last) !== -1 ? last : (j.default || state.accounts[0] || '');
    if (pick) sel.value = pick;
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
    var j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j || {};
  }

  // ---------- P3：/ 命令与 @ 文件面板 ----------
  var palette = { open: false, items: [], index: 0, mode: '', commands: null, files: [], filesQ: null };
  var BUILTIN = {
    new: function () { $('btn-new').click(); },
    full: function () { if (state.current) window.open('/session/' + state.current + '/full', '_blank'); else toast('先选择一个会话'); },
    interrupt: function () { interrupt(); },
    model: function () { $('model-select').focus(); },
    compact: function () { compactContext(); }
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
      api('/api/commands' + (state.currentAccount ? '?account=' + encodeURIComponent(state.currentAccount) : '')).then(function (j) {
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
    head.textContent = palette.mode === '@' ? '@ 文件（只插入路径，读不读由 agent 决定）' : '/ 命令（内置命令直接执行；客户端/技能命令插入文本）';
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

  // ---------- 路由 ----------
  function sidFromPath() {
    var m = location.pathname.match(/^\\/session\\/([A-Za-z0-9_-]+)\\/?$/);
    return m ? m[1] : null;
  }
  function selectSession(id, push) {
    if (!id) return;
    clearTimeout(state.timerLog);
    closeEvents();
    state.sseFailedAt = 0;
    state.gen++;
    var prevAccount = state.currentAccount;
    var found = state.sessions.find(function (s) { return s.id === id; });
    state.currentAccount = (found && found.account) || '';
    if (state.currentAccount !== prevAccount) loadModels(state.currentAccount);
    paintBadge($('account-badge'), state.currentAccount);
    state.current = id;
    state.session = null;
    state.entries.clear(); state.elBySeq.clear(); state.sigBySeq.clear();
    state.lastSeq = 0; state.permsSig = ''; state.stale = false;
    $('messages').textContent = '';
    $('permissions').textContent = '';
    renderHeader(); renderStatusbar();
    if (push !== false) history.pushState({ sid: id }, '', '/session/' + id);
    renderSidebar();
    pollLog();
  }

  // ---------- 侧边栏 ----------
  function renderSidebar() {
    var box = $('session-groups');
    var keepScroll = box.scrollTop;
    box.textContent = '';
    var q = state.search.toLowerCase();
    var any = false;
    state.groups.forEach(function (g) {
      var sessions = orderSessionsForLanding(g.sessions.filter(function (s) {
        if (state.accountFilter && s.account !== state.accountFilter) return false;
        if (!q) return true;
        return (s.title + ' ' + s.id + ' ' + g.directory).toLowerCase().indexOf(q) !== -1;
      }), state.pinned);
      if (!sessions.length) return;
      any = true;
      var gd = el('div', 'group');
      var gh = el('div', 'group-head', shortDir(g.directory));
      gh.title = g.directory;
      gd.appendChild(gh);
      sessions.forEach(function (s) {
        var row = el('div', 'session-row');
        var b = el('button', 'session-item' + (s.id === state.current ? ' active' : ''));
        b.type = 'button';
        var t = el('span', 't');
        t.appendChild(el('span', 'dot' + (s.busy ? ' busy' : '')));
        if (s.account) t.appendChild(el('span', 'account-badge acct-' + s.account, seatName(s.account)));
        t.appendChild(document.createTextNode(s.title));
        b.appendChild(t);
        b.appendChild(el('span', 'm', fmtClock(s.updated)));
        // T-616：pin 是与会话按钮并列的真按钮（不能把交互元素嵌套进按钮里），键盘可聚焦。
        var pinned = state.pinned.indexOf(s.id) !== -1;
        var pin = el('button', 'pin-btn', pinned ? '★' : '☆');
        pin.type = 'button';
        pin.title = pinned ? '取消固定' : '固定会话置顶';
        pin.setAttribute('aria-label', pin.title + '：' + (s.title || s.id));
        pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pin.addEventListener('click', function () {
          state.pinned = togglePinned(state.pinned, s.id);
          writePinned(localStorage, 'opencode3082.pinned', state.pinned);
          renderSidebar();
        });
        b.addEventListener('click', function () { selectSession(s.id); });
        row.appendChild(b);
        row.appendChild(pin);
        gd.appendChild(row);
      });
      box.appendChild(gd);
    });
    if (!any) box.appendChild(el('div', 'empty', '没有会话'));
    box.scrollTop = keepScroll; // 每 5 秒轮询重建列表时保持滚动位置
  }

  async function loadSessions() {
    var j = await api('/api/sessions');
    state.sessions = j.sessions || [];
    state.groups = j.groups || [];
    state.workspace = j.workspace || '';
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

  // ---------- 消息流 ----------
  function statusClass(s) {
    if (s === '执行中') return 'running';
    if (s === '已完成') return 'done';
    if (s === '失败') return 'failed';
    if (s === '已中断') return 'interrupted';
    return 'received';
  }
  function metaLine(e, who) {
    var m = el('div', 'meta');
    m.appendChild(el('span', 'seq', '#' + e.seq));
    m.appendChild(document.createTextNode(' · ' + e.time + ' · ' + who));
    if (e.model) m.appendChild(document.createTextNode(' · ' + e.model));
    if (typeof e.durationMs === 'number') m.appendChild(document.createTextNode(' · ' + (e.durationMs / 1000).toFixed(1) + 's'));
    return m;
  }
  function entryNode(e) {
    if (e.kind === 'status') {
      var d = el('div', 'entry status');
      d.appendChild(el('span', 'badge ' + statusClass(e.status), e.status));
      d.appendChild(el('span', 'meta', '#' + e.seq + ' · ' + e.time));
      if (e.error) d.appendChild(el('div', 'bubble', e.error));
      return d;
    }
    if (e.kind === 'user' || e.kind === 'text') {
      var u = el('div', 'entry ' + (e.kind === 'user' ? 'user' : 'text'));
      var meta = metaLine(e, e.sender);
      if (e.taskStatus) meta.appendChild(el('span', 'badge ' + statusClass(e.taskStatus), ' ' + e.taskStatus));
      u.appendChild(meta);
      u.appendChild(el('div', 'bubble', e.text || ''));
      return u;
    }
    if (e.kind === 'reasoning') {
      var r = el('details', 'entry reasoning');
      r.appendChild(el('summary', null, '思考 · #' + e.seq + ' · ' + e.time));
      r.appendChild(el('pre', null, e.text || ''));
      return r;
    }
    if (e.kind === 'tool') {
      var td = el('div', 'entry tool');
      td.appendChild(metaLine(e, 'OpenCode'));
      var card = el('div', 'tool-card');
      var head = el('div', 'tool-head');
      var cls = ({ completed: 'done', error: 'failed', running: 'running', streaming: 'received' })[e.tool.status] || 'received';
      head.appendChild(el('span', 'badge ' + cls, e.tool.status));
      head.appendChild(el('span', null, e.tool.name));
      card.appendChild(head);
      if (e.tool.input !== null && e.tool.input !== undefined) {
        var pi = el('pre'); pi.textContent = '输入:\\n' + pretty(e.tool.input); card.appendChild(pi);
      }
      if (e.tool.output) { var po = el('pre'); po.textContent = '输出:\\n' + e.tool.output; card.appendChild(po); }
      if (e.tool.error) { var pe = el('pre'); pe.textContent = '错误:\\n' + e.tool.error; card.appendChild(pe); }
      td.appendChild(card);
      return td;
    }
    var o = el('div', 'entry other');
    o.appendChild(metaLine(e, e.sender));
    o.appendChild(el('div', 'bubble', e.text || ''));
    return o;
  }
  function renderEntries(incoming) {
    var box = $('messages');
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    var sorted = incoming.slice().sort(function (a, b) { return a.seq - b.seq; });
    sorted.forEach(function (e) {
      var sig = JSON.stringify(e);
      if (state.sigBySeq.get(e.seq) === sig) return;
      var node = entryNode(e);
      var old = state.elBySeq.get(e.seq);
      if (old) {
        var open = old.tagName === 'DETAILS' ? old.open : null;
        old.replaceWith(node);
        if (open !== null && node.tagName === 'DETAILS') node.open = open;
      } else {
        box.appendChild(node);
      }
      state.elBySeq.set(e.seq, node);
      state.sigBySeq.set(e.seq, sig);
    });
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function renderHeader() {
    var s = state.session;
    if (s && s.account) state.currentAccount = s.account;
    paintBadge($('account-badge'), (s && s.account) || state.currentAccount);
    $('session-title').textContent = s ? s.title : '未选择会话';
    $('session-sub').textContent = s ? ((s.account ? '[' + seatName(s.account) + '] ' : '') + s.id + ' · ' + s.directory) : '';
    var b = $('busy-badge');
    if (!s) {
      b.textContent = '加载中…';
      b.className = 'badge idle';
      b.title = '';
    } else {
      var busy = !!s.busy;
      b.textContent = busy ? '工作中' : '空闲';
      b.className = 'badge ' + (busy ? 'busy' : 'idle');
      b.title = '数据时刻 ' + fmtDateTime(s.updated);
    }
    var full = $('link-full');
    if (s) { full.href = '/session/' + s.id + '/full'; full.hidden = false; } else full.hidden = true;
    var exp = $('link-export');
    if (exp) { if (s) { exp.href = '/session/' + s.id + '/full?download=1'; exp.hidden = false; } else exp.hidden = true; }
    $('btn-interrupt').hidden = !(s && s.busy);
  }
  function renderStatusbar() {
    var s = state.session;
    var sb = $('status-busy');
    if (!s) {
      sb.textContent = '加载中…';
      sb.className = 'status-item';
    } else {
      var busy = !!s.busy;
      sb.textContent = busy ? '工作中' : '空闲';
      sb.className = 'status-item' + (busy ? ' on' : '');
    }
    $('status-updated').textContent = '最后更新：' + (s && s.updated ? fmtDateTime(s.updated) : '—') + (state.stale ? '（数据可能滞后）' : '');
    $('status-count').textContent = '条目：' + state.lastSeq;
    var u = state.usage;
    var ut = $('status-usage');
    if (!u) ut.textContent = '用量：无数据';
    else if (!u.available) ut.textContent = '用量：无数据（' + u.replies + ' 条回复未带 token）';
    else ut.textContent = '用量：输入 ' + u.input + ' / 输出 ' + u.output + ' / 思考 ' + u.reasoning + ' / 缓存读 ' + u.cacheRead + (u.cost ? ' / 成本 ' + u.cost.toFixed(4) : '');
  }
  function syncModelSelect() {
    var sel = $('model-select');
    if (!state.session || !state.session.model) { renderVariantSelect(); return; }
    var cur = state.session.model.replace(/#.*$/, '');
    var slash = cur.indexOf('/');
    var prov = slash > 0 ? cur.slice(0, slash) : '';
    var id = slash > 0 ? cur.slice(slash + 1) : cur;
    var match = null;
    sel.querySelectorAll('option').forEach(function (o) {
      if (match !== null) return;
      if (o.value !== id) return;
      if (prov && o.dataset.provider && o.dataset.provider !== prov) return;
      match = o.value;
    });
    if (match !== null && sel.value !== match) sel.value = match;
    renderVariantSelect();
  }
  function selectedModel() {
    var sel = $('model-select');
    var id = sel.value;
    if (!id) return null;
    var opt = sel.selectedOptions && sel.selectedOptions[0];
    var prov = opt && opt.dataset ? (opt.dataset.provider || '') : '';
    for (var i = 0; i < state.models.length; i++) {
      var m = state.models[i];
      if (m.id === id && (!prov || !m.providerID || m.providerID === prov)) return m;
    }
    return null;
  }
  // A1：思考档位只在模型真实支持（variants 非空）时显示；freellmapi 的 max 降级如实标注。
  function renderVariantSelect() {
    var sel = $('variant-select');
    var label = $('variant-label');
    if (!sel || !label) return;
    var hint = $('variant-hint');
    var m = selectedModel();
    var ref = state.session && state.session.model ? splitModelRef(state.session.model) : null;
    var sameModel = !!(ref && m && ref.id === m.id && (!ref.providerID || !m.providerID || ref.providerID === m.providerID));
    var cur = sameModel ? ref.variant : '';
    var opts = buildVariantOptions(m, cur);
    if (!opts.length) {
      label.hidden = true;
      sel.textContent = '';
      sel.dataset.sig = '';
      if (hint) { hint.hidden = true; hint.textContent = ''; }
      return;
    }
    label.hidden = false;
    sel.title = '思考档位：只显示 ' + m.id + ' 真实支持的档位';
    var sig = JSON.stringify(opts.map(function (o) { return o.value; })) + '|' + cur;
    if (sel.dataset.sig !== sig && document.activeElement !== sel) {
      sel.textContent = '';
      opts.forEach(function (o) { var op = el('option', null, o.label); op.value = o.value; sel.appendChild(op); });
      sel.dataset.sig = sig;
      sel.value = cur;
      if (sel.value !== cur) sel.value = '';
    }
    var gw = sel.value === 'max' && /^freellmapi/.test(String(m.providerID || ''));
    if (hint) { hint.hidden = !gw; hint.textContent = gw ? '已请求 max，网关实际 high' : ''; }
  }
  async function loadModels(account) {
    var sel = $('model-select');
    var hint = $('model-hint');
    var acc = account || state.currentAccount || '';
    try {
      var j = await api('/api/models' + (acc ? '?account=' + encodeURIComponent(acc) : ''));
      var prev = sel.value;
      state.models = j.models || [];
      state.modelStale = !!((j.client && j.client.ok === false) || !state.models.length);
      sel.textContent = '';
      buildModelOptions(state.models).forEach(function (o) {
        if (o.group) {
          var og = document.createElement('optgroup');
          og.label = o.group;
          o.options.forEach(function (it) { var op = el('option', null, it.label); op.value = it.value; op.dataset.provider = it.provider; og.appendChild(op); });
          sel.appendChild(og);
        } else {
          var op2 = el('option', null, o.label);
          op2.value = o.value;
          op2.dataset.provider = o.provider;
          sel.appendChild(op2);
        }      });
      if (prev) {
        var still = false;
        sel.querySelectorAll('option').forEach(function (o) { if (o.value === prev) still = true; });
        if (still) sel.value = prev;
      }
      var why = [];
      if (j.client && j.client.ok === false) why.push('客户端: ' + (j.client.error || '不可用'));
      if (state.modelStale) {
        hint.textContent = '⚠ 模型列表加载不完整' + (why.length ? '（' + why.join('；') + '）' : '') + '，点下拉可重试';
        hint.hidden = false;
      } else { hint.hidden = true; hint.textContent = ''; }
      sel.title = '数据源：' + (acc || '默认账号') + ' 客户端模型列表（' + state.models.length + ' 个，按平台分组）';
      syncModelSelect();
    } catch (e) {
      state.modelStale = true;
      sel.textContent = '';
      var o = el('option', null, '模型列表加载失败');
      o.value = '';
      sel.appendChild(o);
      hint.textContent = '⚠ 模型列表加载失败（' + e.message + '），点下拉可重试';
      hint.hidden = false;
    }
  }

  function renderPermissions(list) {
    list = list || [];
    state.perms = list;
    var sig = JSON.stringify(list);
    if (sig === state.permsSig) return;
    state.permsSig = sig;
    var box = $('permissions');
    box.textContent = '';
    list.forEach(function (p, i) {
      var card = el('div', 'perm-card');
      var ph = el('div', 'ph');
      if (state.currentAccount) ph.appendChild(el('span', 'account-badge acct-' + state.currentAccount, seatName(state.currentAccount)));
      ph.appendChild(document.createTextNode('需要授权' + (list.length > 1 ? '（第 ' + (i + 1) + '/' + list.length + ' 条）' : '') + '：' + p.action));
      card.appendChild(ph);
      card.appendChild(el('div', 'pr', (p.resources || []).join('  ')));
      if (i === 0) card.appendChild(el('div', 'pr', '在输入框回数字即可：'));
      var row = el('div', 'pa');
      [['[1] 允许一次', 'once'], ['[2] 始终允许', 'always'], ['[3] 拒绝', 'reject']].forEach(function (pair) {
        var btn = el('button', 'btn small' + (pair[1] === 'reject' ? ' danger' : ''), pair[0]);
        btn.type = 'button';
        btn.addEventListener('click', function () { replyPermission(p.id, pair[1]); });
        row.appendChild(btn);
      });
      card.appendChild(row);
      box.appendChild(card);
    });
  }
  async function replyPermission(id, decision) {
    try {
      await api('/api/session/' + encodeURIComponent(state.current) + '/permissions/' + encodeURIComponent(id) + '/reply', { method: 'POST', body: { decision: decision, account: state.currentAccount } });
    } catch (e) { toast('授权操作失败：' + e.message); }
  }

  // 主对话表单卡片（与权限卡片分开渲染，语义不混用）。
  function renderForms(list) {
    list = list || [];
    state.forms = list;
    var sig = JSON.stringify(list);
    if (sig === state.formsSig) return;
    state.formsSig = sig;
    var box = $('forms');
    box.textContent = '';
    list.forEach(function (form, i) {
      var card = el('div', 'form-card');
      var head = el('div', 'ph');
      if (state.currentAccount) head.appendChild(el('span', 'account-badge acct-' + state.currentAccount, seatName(state.currentAccount)));
      head.appendChild(document.createTextNode('待回答' + (list.length > 1 ? '（第 ' + (i + 1) + '/' + list.length + ' 个）' : '') + '：' + (form.title || form.id)));
      card.appendChild(head);
      (form.fields || []).forEach(function (f) {
        if (f.title) card.appendChild(el('div', 'ft', f.title + (f.required ? '（必填）' : '')));
        if (f.description) card.appendChild(el('div', 'pr', f.description));
        if (f.options && f.options.length) {
          f.options.forEach(function (o, k) { card.appendChild(el('div', 'pr', '[' + (k + 1) + '] ' + o.label)); });
        } else if (f.default !== undefined) {
          card.appendChild(el('div', 'pr', '默认值：' + String(f.default)));
        }
      });
      card.appendChild(el('div', 'pr', '在输入框回数字即可（例：1 = 第一项）。'));
      box.appendChild(card);
    });
  }
  async function replyForm(formId, answer) {
    try {
      await api('/api/session/' + encodeURIComponent(state.current) + '/forms/' + encodeURIComponent(formId) + '/reply', { method: 'POST', body: { answer: answer, account: state.currentAccount } });
    } catch (e) { toast('表单回复失败：' + e.message); }
  }

  function handleLog(j) {
    state.lastEventAt = Date.now();
    state.session = j.session;
    state.stale = false;
    state.usage = j.usage || null;
    (j.entries || []).forEach(function (e) {
      state.entries.set(e.seq, e);
      if (e.seq > state.lastSeq) state.lastSeq = e.seq;
    });
    renderEntries(j.entries || []);
    renderHeader(); renderStatusbar(); renderPermissions(j.permissions); renderForms(j.forms); paintAccountAlert(); paintConflict(j.conflict);
    syncModelSelect();
  }
  function closeEvents() {
    if (state.es) { try { state.es.close(); } catch (e) {} state.es = null; }
  }
  // D2：优先 SSE（服务端推同一份增量记录）；失败回退轮询，30 秒后才重试 SSE，避免紧循环。
  function startEvents(gen) {
    if (typeof EventSource === 'undefined') return false;
    var es;
    try {
      es = new EventSource('/api/session/' + encodeURIComponent(state.current) + '/events?since=' + state.lastSeq + (state.currentAccount ? '&account=' + encodeURIComponent(state.currentAccount) : ''));
    } catch (e) { return false; }
    state.es = es;
    state.lastEventAt = Date.now();
    es.addEventListener('ping', function () { state.lastEventAt = Date.now(); });
    es.addEventListener('log', function (ev) {
      if (gen !== state.gen) return;
      try { handleLog(JSON.parse(ev.data)); } catch (e) {}
    });
    es.addEventListener('error', function () {
      if (state.es !== es) return;
      state.sseFailedAt = Date.now();
      closeEvents();
      if (gen === state.gen) pollLog();
    });
    return true;
  }
  async function pollLog() {
    clearTimeout(state.timerLog);
    var gen = state.gen;
    if (!state.current) { state.timerLog = setTimeout(pollLog, 1000); return; }
    if (!state.es && Date.now() - (state.sseFailedAt || 0) > 30000 && startEvents(gen)) return;
    if (state.es) return;
    try {
      var j = await api('/api/session/' + encodeURIComponent(state.current) + '/log?since=' + state.lastSeq + (state.currentAccount ? '&account=' + encodeURIComponent(state.currentAccount) : ''));
      if (gen !== state.gen) return;
      handleLog(j);
    } catch (e) {
      if (gen === state.gen) { state.stale = true; renderStatusbar(); paintAccountAlert(e.message); }
    }
    if (gen === state.gen) state.timerLog = setTimeout(pollLog, 1000);
  }

  // ---------- 发送 ----------
  async function sendMessage() {
    var input = $('input');
    var text = input.value.trim();
    if (!text && !state.images.length) return;
    if (!state.current) { toast('先选择一个会话'); return; }
    // 有权限请求在等时：纯数字 = 回复审批卡片（[1] 允许一次 / [2] 始终允许 / [3] 拒绝），不当作消息发送。
    var reply = parsePermissionReply(text, state.perms.length);
    if (reply) {
      await replyPermission(state.perms[0].id, reply.decision);
      input.value = '';
      return;
    }
    // 主对话表单：数字 = 选第 N 项（[1]继续 / [2]拒绝 / [3]中止 由表单自己的选项定义）。
    if (state.forms.length) {
      var fa = formAnswerFor(text, state.forms[0]);
      if (fa) {
        await replyForm(state.forms[0].id, fa.answer);
        input.value = '';
        return;
      }
      if (/^\d+$/.test(text)) { toast('该表单没有第 ' + text + ' 项，或有必填字段需补齐'); return; }
    }
    var mode = $('send-mode').value; // 'queue' | 'priority'
    var imgs = imageFilesPayload(state.images);
    var payload = { text: text, sender: $('sender').value, mode: mode, account: state.currentAccount, readonly: !!($('send-readonly') && $('send-readonly').checked) };
    if (imgs.length) payload.files = imgs;
    $('btn-send').disabled = true;
    try {
      var receipt = await api('/api/session/' + encodeURIComponent(state.current) + '/send', { method: 'POST', body: payload });
      input.value = '';
      state.images = [];
      renderImageChips();
      // T-592：服务端先收下再排队执行（忙时不再卡住发送）；排队时给明确提示。
      if (receipt && receipt.queued) {
        toast('已收下，排队执行中（' + (receipt.job || 'job') + '）');
        // 排队后的失败也要让人看见：最多跟 2 分钟（与租约等待上限一致）
        (function watch(id, n) {
          setTimeout(async function () {
            try {
              var q = await api('/api/send-queue');
              var j = (q.jobs || []).filter(function (x) { return x.id === id; })[0];
              if (!j || j.state === 'done') return;
              if (j.state === 'error') {
                toast('排队发送失败：' + (j.error || '未知错误'));
                var inp = $('input');
                if (inp && !inp.value.trim()) { inp.value = text; inp.focus(); }
                return;
              }
            } catch (e) { return; }
            if (n < 60) watch(id, n + 1);
          }, 2000);
        })(receipt.job, 1);
      }
      clearTimeout(state.timerLog);
      pollLog();
    } catch (e) {
      toast('发送失败：' + e.message);
    } finally { $('btn-send').disabled = false; }
  }
  async function interrupt() {
    if (!state.current) return;
    try { await api('/api/session/' + encodeURIComponent(state.current) + '/interrupt', { method: 'POST', body: { account: state.currentAccount } }); }
    catch (e) { toast('中断失败：' + e.message); }
  }
  async function compactContext() {
    if (!state.current) { toast('先选择一个会话'); return; }
    var b = $('btn-compact');
    if (b) b.disabled = true;
    try {
      await api('/api/session/' + encodeURIComponent(state.current) + '/compact', { method: 'POST', body: { account: state.currentAccount } });
      toast('已请求压缩上下文（在下一步边界执行）');
      pollLog();
    } catch (e) { toast('压缩失败：' + e.message); }
    finally { if (b) b.disabled = false; }
  }

  // ---------- 图片附件（截图/图片） ----------
  function renderImageChips() {
    var box = $('image-chips');
    if (!box) return;
    box.textContent = '';
    state.images.forEach(function (im, i) {
      var chip = el('span', 'image-chip');
      var img = document.createElement('img');
      img.className = 'thumb';
      img.alt = im.name;
      img.src = im.dataUrl; // 只放本地 data:image，CSP 允许 data: 图片
      chip.appendChild(img);
      chip.appendChild(el('span', 'name', im.name));
      var x = el('button', 'chip-x', '×');
      x.type = 'button';
      x.title = '移除这张图片';
      x.setAttribute('aria-label', '移除这张图片：' + im.name);
      x.addEventListener('click', function () { state.images.splice(i, 1); renderImageChips(); });
      chip.appendChild(x);
      box.appendChild(chip);
    });
    box.hidden = !state.images.length;
  }
  function addImageFiles(list) {
    Array.prototype.slice.call(list || []).forEach(function (f) {
      if (!f || !/^image\\//.test(f.type || '')) return;
      if (f.size > 3 * 1024 * 1024) { toast('图片太大（>3MB）：' + (f.name || '')); return; }
      if (state.images.length >= 3) { toast('最多 3 张图片'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        state.images.push({ name: f.name || 'image', dataUrl: String(reader.result || '') });
        renderImageChips();
      };
      reader.readAsDataURL(f);
    });
  }

  // ---------- 事件接线 ----------
  $('search').addEventListener('input', function (ev) { state.search = ev.target.value; renderSidebar(); });
  $('account-filter').addEventListener('change', function (ev) { state.accountFilter = ev.target.value; renderSidebar(); });
  $('btn-send').addEventListener('click', sendMessage);
  $('btn-interrupt').addEventListener('click', interrupt);
  $('btn-compact').addEventListener('click', compactContext);
  $('model-select').addEventListener('focus', function () {
    if (!state.modelStale) return;
    // 正在展开下拉时不重建选项（避免中途触发 change），收起后再刷新
    if ($('model-select').options.length <= 1) loadModels(state.currentAccount);
    else state.modelReloadPending = true;
  });
  $('model-select').addEventListener('blur', function () {
    if (state.modelReloadPending) { state.modelReloadPending = false; loadModels(state.currentAccount); }
  });
  $('model-select').addEventListener('change', async function (ev) {
    var opt = ev.target.selectedOptions[0];
    if (!opt || !opt.value || !state.current) return;
    if (state.switching) return; // 一次用户选择只触发一次切换
    state.switching = true;
    try {
      var body = { modelId: opt.value, account: state.currentAccount };
      if (opt.dataset.provider) body.providerID = opt.dataset.provider;
      var j = await api('/api/session/' + encodeURIComponent(state.current) + '/model', { method: 'POST', body: body });
      toast('模型已切换：' + j.model.providerID + '/' + j.model.id + (j.model.variant ? '#' + j.model.variant : '') + '（对新消息生效）');
      renderVariantSelect();
      pollLog();
    } catch (e) { toast('切换失败：' + e.message); }
    finally { state.switching = false; }
  });
  $('variant-select').addEventListener('change', async function (ev) {
    var m = selectedModel();
    if (!m || !state.current) return;
    try {
      var body = { modelId: m.id, account: state.currentAccount };
      if (m.providerID) body.providerID = m.providerID;
      if (ev.target.value) body.variant = ev.target.value;
      var j = await api('/api/session/' + encodeURIComponent(state.current) + '/model', { method: 'POST', body: body });
      toast('思考档位：' + (j.model.variant || '默认') + '（对新消息生效）');
      renderVariantSelect();
      pollLog();
    } catch (e) { toast('档位切换失败：' + e.message); }
  });
  $('input').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sendMessage(); }
  });
  $('btn-file').addEventListener('click', function () {
    var f = $('file-path');
    f.hidden = !f.hidden;
    if (!f.hidden) f.focus();
  });
  $('file-path').addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    var v = ev.target.value.trim();
    if (v) {
      var inp = $('input');
      inp.value = (inp.value ? inp.value.replace(/\\s*$/, ' ') : '') + v + ' ';
      inp.focus();
    }
    ev.target.value = '';
    ev.target.hidden = true;
  });
  $('btn-image').addEventListener('click', function () { $('image-input').click(); });
  $('image-input').addEventListener('change', function (ev) { addImageFiles(ev.target.files); ev.target.value = ''; });
  // 粘贴截图：剪贴板里有图片就直接进附件，不插文本。
  $('input').addEventListener('paste', function (ev) {
    var items = ev.clipboardData && ev.clipboardData.items;
    if (!items) return;
    var picked = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\\//.test(items[i].type || '')) {
        var f = items[i].getAsFile();
        if (f) picked.push(f);
      }
    }
    if (picked.length) { ev.preventDefault(); addImageFiles(picked); }
  });
  $('btn-new').addEventListener('click', async function () {
    $('new-dir').value = state.workspace;
    $('new-title').value = '';
    $('new-dialog').showModal();
    try { await loadAccounts(); } catch (e) { /* 保持已有列表，不阻断新建 */ }
  });
  $('new-form').addEventListener('submit', async function (ev) {
    if (ev.submitter && ev.submitter.value !== 'create') return;
    ev.preventDefault();
    try {
      var newAccount = $('new-account').value;
      try { localStorage.setItem('opencode3082.lastAccount', newAccount); } catch (e) {}
      var j = await api('/api/sessions', { method: 'POST', body: { directory: $('new-dir').value.trim(), title: $('new-title').value.trim(), account: newAccount } });
      $('new-dialog').close();
      await loadSessions();
      if (j.session && j.session.id) selectSession(j.session.id);
    } catch (e) { toast('创建失败：' + e.message); }
  });
  window.addEventListener('popstate', function () {
    var sid = sidFromPath();
    if (sid && sid !== state.current) selectSession(sid, false);
  });

  // ---------- 启动 ----------
  // 模型库随账号增减变化：每 24 小时刷新一次（用户正在操作下拉时不打扰）。
  setInterval(function () {
    if (document.activeElement !== $('model-select')) loadModels(state.currentAccount);
  }, 24 * 60 * 60 * 1000);
  setInterval(loadLeases, 2000);
  // SSE 看门狗：连接还开着但 12 秒没有任何事件（服务端每秒都会发 log 或 ping）→ 判死，回退轮询。
  setInterval(function () {
    if (!state.es) return;
    if (Date.now() - (state.lastEventAt || 0) > 12000) {
      state.sseFailedAt = Date.now();
      closeEvents();
      pollLog();
    }
  }, 5000);

  // ---------- 可拖拽分栏（参考 3081：中间可调，两边可推拉） ----------
  (function initSplitter() {
    var sp = $('splitter'); var side = $('sidebar');
    if (!sp || !side) return;
    var key = 'opencode3082.sidebarW';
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
    var key = 'opencode3082.chatWidth';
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

  (async function boot() {
    state.pinned = readPinned(localStorage, 'opencode3082.pinned');
    try { await loadAccounts(); } catch (e) { /* 账号接口暂缺时按单账号继续 */ }
    try { await loadSessions(); }
    catch (e) { /* 首屏失败也继续试 */ }
    var fromPath = sidFromPath();
    if (fromPath) selectSession(fromPath, false);
    else {
      // D3 固定落地页：不自动跳会话；列表里固定置顶、其余按最近，URL 由选择动作产生。
      renderSidebar();
      $('messages').appendChild(el('div', 'empty', '从左侧选择一个会话（固定会话置顶；地址栏 URL 始终对应所选会话）'));
    }
    loadModels(state.currentAccount);
    loadLeases();
    scheduleSessions();
  })();
})();
`;
