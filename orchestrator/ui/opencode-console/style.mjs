// orchestrator/ui/opencode-console/style.mjs
// T-562 OpenCode 网页台样式（单文件，无外部依赖）。T-605：审美整改 + 深色滚动条。
// T-616：接入共享基础层（焦点可见/减少动效/目标尺寸），小字对比度与字号终版。

import { BASE_CSS } from '../shared/base-css.mjs';

export const STYLE_CSS = `
:root {
  color-scheme: dark;
  --bg: #0c0e12; --bg-2: #11141a; --bg-3: #171c24; --bg-4: #1e242e;
  --line: #232a35; --line-2: #2e3745;
  --fg: #dde3ec; --fg-dim: #96a0b0; --fg-faint: #8a95a6; /* T-616：3.68:1 → 6.37:1（bg） */
  --accent: #69a7ff; --accent-2: #3f7fe0; --accent-glow: rgba(105, 167, 255, .18);
  --focus-ring: var(--accent);
  --user: #172a44; --user-line: #2d4f7c;
  --ok: #4cc38a; --warn: #e3b341; --bad: #ff6b6b;
  --radius: 10px; --radius-lg: 14px;
  --shadow: 0 12px 32px rgba(0, 0, 0, .38);
  --mono: "Cascadia Code", "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace;
  --sans: "Inter", "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
}
${BASE_CSS}
* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: var(--line-2) transparent; }
/* T-605：三条亮白滚动条像白蜡烛 → 统一深色细滚动条（Chromium + Firefox）。 */
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #2b3441; border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; min-height: 32px; }
::-webkit-scrollbar-thumb:hover { background: #3a4555; background-clip: padding-box; }
::-webkit-scrollbar-corner { background: transparent; }
html, body { height: 100%; }
body {
  margin: 0; background: radial-gradient(1200px 600px at 20% -10%, #141a24 0%, var(--bg) 55%) fixed, var(--bg);
  color: var(--fg); font: 14px/1.6 var(--sans); overflow: hidden;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
}
#app { display: flex; height: 100vh; }
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
::selection { background: rgba(105, 167, 255, .3); }

/* ---------- 侧边栏 ---------- */
#sidebar {
  width: 300px; min-width: 200px; max-width: 60vw; display: flex; flex-direction: column; flex: 0 0 auto;
  background: linear-gradient(180deg, #12151b 0%, #10131a 100%);
  border-right: 1px solid var(--line);
}
.splitter { width: 5px; cursor: col-resize; background: transparent; flex: 0 0 5px; transition: background .15s; user-select: none; }
.splitter:hover, .splitter.dragging { background: var(--accent-2); }
.side-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 10px; }
.brand { font-weight: 650; letter-spacing: .2px; display: inline-flex; align-items: center; font-size: 14px; }
.brand-dot { width: 8px; height: 8px; border-radius: 50%; margin-right: 8px; background: linear-gradient(135deg, var(--accent), #9b6bff); box-shadow: 0 0 12px var(--accent-glow); }
.search {
  margin: 0 12px 8px; padding: 8px 11px; background: var(--bg); border: 1px solid var(--line); border-radius: 9px;
  outline: none; transition: border-color .15s, box-shadow .15s;
}
.search::placeholder { color: var(--fg-faint); }
.search:focus { border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-glow); }
.session-groups { flex: 1; overflow-y: auto; padding: 0 8px 14px; }
.group { margin-top: 12px; }
.group-head {
  color: var(--fg-faint); font-size: 11px; letter-spacing: .4px; padding: 4px 8px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: uppercase;
  position: sticky; top: 0; background: linear-gradient(180deg, #10131a 70%, transparent); z-index: 1;
}
.session-item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; align-items: center;
  width: 100%; text-align: left; background: transparent; border: 0; border-radius: 10px;
  padding: 8px 10px; margin: 2px 0; color: var(--fg); transition: background .12s, box-shadow .12s;
}
.session-item:hover { background: var(--bg-3); }
.session-item.active { background: linear-gradient(90deg, rgba(105,167,255,.14), rgba(105,167,255,.05)); box-shadow: inset 2px 0 0 var(--accent); }
.session-item .t { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; grid-column: 1; font-size: 13px; }
.session-item .m { display: block; color: var(--fg-faint); font-size: 12px; font-family: var(--mono); grid-column: 1; }
/* T-616：pin 从「按钮内嵌 span」改为并列的真按钮（键盘可达）；行内预留右侧空间防遮挡。 */
.session-row { position: relative; }
.session-item { padding-right: 34px; }
.session-row .pin-btn {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  background: transparent; border: 0; color: var(--fg-faint); font-size: 13px; line-height: 1;
  padding: 4px 6px; border-radius: 6px; cursor: pointer; opacity: .55;
  transition: opacity .12s, color .12s, background .12s;
}
.session-row .pin-btn:hover, .session-row .pin-btn:focus-visible { opacity: 1; color: var(--fg); background: rgba(255, 255, 255, .06); }
.session-row .pin-btn[aria-pressed="true"] { opacity: .95; color: var(--warn); }
.session-item .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--ok); flex: none; }
.session-item .dot.busy { background: var(--accent); animation: pulse 1.2s infinite; }

/* ---------- 账号标记（T-573 单进程双账号，颜色区分，不含任何凭据） ---------- */
.account-filter { margin: 0 12px 8px; padding: 7px 11px; background: var(--bg); border: 1px solid var(--line); border-radius: 9px; outline: none; transition: border-color .15s, box-shadow .15s; }
.account-filter:focus { border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-glow); }
.account-badge {
  display: inline-flex; align-items: center; font-size: 10.5px; font-weight: 650; letter-spacing: .3px;
  padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line-2); color: var(--fg-dim);
  white-space: nowrap; background: rgba(255, 255, 255, .03);
}
.account-badge.acct-main { color: #a9d1ff; border-color: #33598a; background: rgba(63, 127, 224, .16); }
.account-badge.acct-geczfy { color: #ffd79a; border-color: #7d5a20; background: rgba(227, 179, 65, .14); }
.session-item .account-badge { margin-right: 2px; vertical-align: 1px; }
.perm-card .account-badge { margin-right: 6px; }
.account-alert { margin: 0 18px 8px; padding: 8px 12px; border: 1px solid var(--bad); border-radius: 9px; background: rgba(255, 107, 107, .1); color: #ffb4ae; font-size: 12px; }
.account-alert.sleeping { border-color: var(--warn); background: rgba(227, 179, 65, .1); color: #ffd79a; }
.conflict-banner { margin: 0 18px 8px; padding: 8px 12px; border: 1px solid var(--warn); border-radius: 9px; background: rgba(227, 179, 65, .1); color: #ffd79a; font-size: 12px; white-space: pre-wrap; word-break: break-word; }
.status-item.lease-wait { color: var(--warn); }

/* ---------- 主区 ---------- */
#main { flex: 1; display: flex; flex-direction: column; min-width: 0; background: linear-gradient(180deg, rgba(255,255,255,.012), transparent 240px); }
#topbar { display: flex; align-items: center; gap: 12px; padding: 12px 18px; border-bottom: 1px solid var(--line); background: rgba(17, 20, 26, .82); }
.title-wrap { flex: 1; min-width: 0; }
.session-title { font-weight: 650; font-size: 15px; letter-spacing: .1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-sub { color: var(--fg-faint); font-size: 12px; font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 1px; }
.top-actions { display: flex; align-items: center; gap: 8px; }

/* ---------- 消息流 ---------- */
.messages-wrap { position: relative; flex: 1; min-height: 0; display: flex; --chat-width: 920px; }
.messages { flex: 1; overflow-y: auto; padding: 20px 22px 10px; }
.entry { margin: 0 auto 12px; max-width: var(--chat-width, 980px); }
.width-handle { position: absolute; top: 0; bottom: 0; width: 10px; cursor: col-resize; z-index: 5; }
.width-handle[data-side="left"] { right: calc(50% + var(--chat-width) / 2 + 24px); }
.width-handle[data-side="right"] { left: calc(50% + var(--chat-width) / 2 + 24px); }
.width-handle::after { content: ""; position: absolute; top: 0; bottom: 0; width: 2px; border-radius: 2px; background: var(--accent-2); opacity: 0; transition: opacity .15s; }
.width-handle[data-side="left"]::after { right: 4px; }
.width-handle[data-side="right"]::after { left: 4px; }
.width-handle:hover::after, .width-handle.dragging::after { opacity: .8; }
.entry .meta { color: var(--fg-faint); font-size: 12px; font-family: var(--mono); margin-bottom: 4px; letter-spacing: .2px; }
.entry .meta .seq { color: var(--fg-dim); }
.bubble { background: var(--bg-3); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px 13px; white-space: pre-wrap; word-break: break-word; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .025); }
.entry.user .bubble { background: linear-gradient(180deg, #1b3352, var(--user)); border-color: var(--user-line); }
.entry.text .bubble { border-left: 3px solid var(--accent); }
.entry.reasoning summary { cursor: pointer; color: var(--fg-dim); font-size: 12px; }
.entry.reasoning pre { margin: 6px 0 0; padding: 9px 11px; background: var(--bg-2); border: 1px dashed var(--line); border-radius: 9px; color: var(--fg-dim); white-space: pre-wrap; word-break: break-word; font-family: var(--mono); font-size: 12px; }
.entry.tool .tool-card { border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg-2); padding: 9px 11px; }
.entry.tool .tool-head { display: flex; gap: 8px; align-items: center; font-family: var(--mono); font-size: 12px; }
.entry.tool pre { margin: 7px 0 0; padding: 7px 9px; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; overflow-x: auto; font-family: var(--mono); font-size: 12px; white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow-y: auto; }
.entry.status { display: flex; align-items: center; gap: 8px; }
.entry.status .meta { margin: 0; }
.entry.other .bubble { color: var(--fg-dim); font-family: var(--mono); font-size: 12px; }

/* ---------- 徽标 ---------- */
.badge { display: inline-flex; align-items: center; gap: 6px; padding: 1px 9px; border-radius: 999px; font-size: 11px; border: 1px solid transparent; white-space: nowrap; }
.badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .85; flex: none; }
.badge.received { color: #c9d1d9; background: #262c35; }
.badge.running { color: #cfe4ff; background: rgba(63, 127, 224, .2); border-color: #2c5588; animation: pulse 1.2s infinite; }
.badge.done { color: #b7f0c0; background: rgba(76, 195, 138, .12); border-color: #245c31; }
.badge.failed { color: #ffc9c5; background: rgba(255, 107, 107, .12); border-color: #7a2a2c; }
.badge.interrupted { color: #ffe1a8; background: rgba(227, 179, 65, .12); border-color: #6e5320; }
.badge.idle { color: var(--fg-dim); background: var(--bg-3); border-color: var(--line); }
.badge.busy { color: #cfe4ff; background: rgba(63, 127, 224, .2); border-color: #2c5588; animation: pulse 1.2s infinite; }
@keyframes pulse { 50% { opacity: .55; } }

/* ---------- 底部 ---------- */
#bottom { border-top: 1px solid var(--line); background: linear-gradient(180deg, #11141a, #0e1116); }
.statusbar { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 6px 18px; color: var(--fg-dim); font-size: 12px; font-family: var(--mono); border-bottom: 1px solid var(--line); }
.statusbar .on { color: var(--accent); }
.composer { padding: 12px 16px 14px; }
#input {
  width: 100%; resize: vertical; min-height: 66px; max-height: 40vh; padding: 11px 13px; background: var(--bg);
  border: 1px solid var(--line); border-radius: 12px; outline: none; transition: border-color .15s, box-shadow .15s;
}
#input::placeholder { color: var(--fg-faint); }
#input:focus { border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-glow); }
.composer-row { display: flex; align-items: flex-end; gap: 8px; margin-top: 10px; }
.composer-controls { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.composer-actions { flex: none; display: flex; align-items: center; gap: 8px; margin-left: auto; }
.sender-label select { max-width: 100%; }
#model-select { max-width: min(320px, 42vw); }
#variant-select { max-width: 130px; }
@media (max-width: 720px) {
  .composer { padding: 8px 10px 10px; }
  #input { min-height: 52px; padding: 8px 10px; }
  .composer-actions .btn { padding: 6px 10px; }
}
.spacer { flex: 1; }
.file-path { flex: 1 1 160px; width: auto; min-width: 0; max-width: 100%; padding: 6px 9px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; font-family: var(--mono); font-size: 12px; outline: none; }
.file-path:focus { border-color: var(--accent-2); }
.sender-label { color: var(--fg-dim); font-size: 12px; display: flex; align-items: center; gap: 6px; }
.sender-label select { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 4px 7px; outline: none; }
.sender-label select:focus { border-color: var(--accent-2); }
.model-hint { color: var(--warn); font-size: 11px; }
.btn {
  border: 1px solid var(--line-2); background: linear-gradient(180deg, var(--bg-4), var(--bg-3));
  border-radius: 9px; padding: 6px 13px; color: var(--fg);
  transition: background .15s, border-color .15s, box-shadow .15s, transform .05s;
}
.btn:hover { border-color: var(--fg-faint); background: linear-gradient(180deg, #262e3a, var(--bg-4)); }
.btn:active { transform: translateY(1px); }
.btn.small { padding: 4px 10px; font-size: 12px; border-radius: 8px; }
.btn.ghost { background: transparent; border-color: var(--line); color: var(--fg-dim); }
.btn.ghost:hover { color: var(--fg); border-color: var(--line-2); background: rgba(255, 255, 255, .04); }
.btn.primary { background: linear-gradient(180deg, #5b9bf5, var(--accent-2)); border-color: var(--accent); color: #fff; box-shadow: 0 4px 14px rgba(63, 127, 224, .25); }
.btn.primary:hover { background: linear-gradient(180deg, #6ba8ff, #4a8bee); }
.btn.danger { background: rgba(255, 107, 107, .1); border-color: #7a2a2c; color: #ffc9c5; }
.btn.danger:hover { background: rgba(255, 107, 107, .18); }
.btn:disabled { opacity: .45; cursor: default; box-shadow: none; }

/* ---------- 权限 ---------- */
.permissions { padding: 0 16px; }
.perm-card { margin-top: 8px; border: 1px solid #6e5320; background: linear-gradient(180deg, rgba(227,179,65,.09), rgba(227,179,65,.04)); border-radius: var(--radius); padding: 9px 11px; }
.perm-card .ph { font-size: 12px; color: #ffe1a8; margin-bottom: 4px; }
.perm-card .pr { font-family: var(--mono); font-size: 12px; color: var(--fg-dim); word-break: break-all; margin-bottom: 6px; }
.perm-card .pa { display: flex; gap: 6px; }
.form-card { margin-top: 8px; border: 1px solid #2b5f6e; background: linear-gradient(180deg, rgba(105,167,255,.08), rgba(105,167,255,.03)); border-radius: var(--radius); padding: 9px 11px; }
.form-card .ph { font-size: 12px; color: #a8e4ff; margin-bottom: 4px; }
.form-card .ft { font-size: 12px; color: #d8f2ff; margin: 4px 0 2px; }
.form-card .pr { font-family: var(--mono); font-size: 12px; color: var(--fg-dim); word-break: break-all; margin-bottom: 4px; }

/* ---------- 对话框 / 提示 ---------- */
dialog { background: var(--bg-2); color: var(--fg); border: 1px solid var(--line-2); border-radius: var(--radius-lg); padding: 20px; width: 460px; box-shadow: var(--shadow); }
dialog::backdrop { background: rgba(6, 8, 12, .72); backdrop-filter: blur(2px); }
dialog h2 { margin: 0 0 14px; font-size: 16px; letter-spacing: .2px; }
dialog label { display: block; margin-bottom: 10px; color: var(--fg-dim); font-size: 12px; }
dialog input { display: block; width: 100%; margin-top: 5px; padding: 8px 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; outline: none; }
dialog input:focus { border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-glow); }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.toast {
  position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
  background: #1c222c; color: #ffe1a8; border: 1px solid #6e5320; border-radius: 10px;
  padding: 9px 15px; z-index: 60; font-size: 13px; box-shadow: var(--shadow);
  animation: toast-in .18s ease-out;
}
@keyframes toast-in { from { opacity: 0; transform: translate(-50%, 6px); } }
.empty { color: var(--fg-faint); text-align: center; margin-top: 18vh; }
.palette { border: 1px solid var(--line-2); border-radius: 10px; background: var(--bg); max-height: 240px; overflow: auto; margin-bottom: 8px; box-shadow: var(--shadow); }
.palette-head { padding: 7px 11px; font-size: 12px; color: var(--dim, var(--fg-dim, #888)); border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--bg); z-index: 1; }
.palette-list { padding: 4px; }
.palette-item { display: flex; gap: 10px; align-items: baseline; width: 100%; text-align: left; background: transparent; border: 0; color: var(--text, inherit); padding: 6px 9px; border-radius: 7px; cursor: pointer; font: inherit; }
.palette-item.active { background: rgba(105, 167, 255, .14); outline: 1px solid rgba(105, 167, 255, .35); }
.palette-label { font-family: var(--mono); font-size: 12px; color: var(--accent); }
.palette-desc { color: var(--dim, var(--fg-dim, #888)); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.palette-src { margin-left: auto; color: var(--dim, var(--fg-dim, #888)); font-size: 11px; border: 1px solid var(--line); border-radius: 10px; padding: 0 6px; }
.palette-empty { padding: 8px 10px; color: var(--dim, var(--fg-dim, #888)); font-size: 12px; }
.pin-btn { margin-left: 6px; cursor: pointer; opacity: .45; transition: opacity .12s; }
.pin-btn:hover { opacity: 1; }
.image-chips { display: flex; gap: 8px; flex-wrap: wrap; padding: 4px 0; }
.image-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); border-radius: 9px; padding: 3px 7px; background: var(--bg); }
.image-chip .thumb { width: 34px; height: 34px; object-fit: cover; border-radius: 5px; }
.image-chip .name { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.image-chip .chip-x { background: transparent; border: 0; color: var(--fg-dim); cursor: pointer; font-size: 14px; }
`;
