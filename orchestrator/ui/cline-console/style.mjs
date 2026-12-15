// orchestrator/ui/cline-console/style.mjs
// T-572 Cline 网页台样式（与 3082 同口径的暗色三栏，不引外部资源）。
// T-616：接入共享基础层；补齐输入/下拉/搜索的焦点样式。

import { BASE_CSS } from '../shared/base-css.mjs';

export const STYLE_CSS = `
:root { color-scheme: dark; --bg:#14161a; --panel:#1b1e24; --line:#2a2f38; --text:#d7dbe2; --dim:#8a93a2; --acc:#5aa9e6; --ok:#4caf7d; --warn:#d9a441; --bad:#d9534f; --focus-ring: var(--acc); }
${BASE_CSS}
* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: #2b3441 transparent; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #2b3441; border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; min-height: 32px; }
::-webkit-scrollbar-thumb:hover { background: #3a4555; background-clip: padding-box; }
::-webkit-scrollbar-corner { background: transparent; }
html, body { height: 100%; margin: 0; }
body { background: var(--bg); color: var(--text); font: 14px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; }
#app { display: flex; height: 100vh; }
#sidebar { width: 290px; min-width: 180px; max-width: 60vw; background: var(--panel); border-right: 0; display: flex; flex-direction: column; flex: 0 0 auto; }
/* 嵌入模式（T-657）：被 3080 抽屉 iframe 嵌入时只留对话区，会话由外层列表选择。 */
body.embed #sidebar, body.embed #splitter { display: none; }
.splitter { width: 6px; cursor: col-resize; background: var(--line); flex: 0 0 6px; transition: background .15s; user-select: none; }
.splitter:hover, .splitter.dragging { background: var(--accent, #4ea1ff); }
.side-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--line); }
.brand { font-weight: 600; }
.search { margin: 10px 12px; padding: 6px 8px; background: var(--bg); border: 1px solid var(--line); color: var(--text); border-radius: 6px; transition: border-color .15s; }
.search:focus { border-color: var(--acc); }
.session-groups { overflow: auto; flex: 1; padding: 0 8px 12px; }
.group-head { color: var(--dim); font-size: 12px; margin: 10px 4px 4px; }
.session-item { display: flex; justify-content: space-between; align-items: center; gap: 6px; width: 100%; text-align: left; background: transparent; color: var(--text); border: 0; border-radius: 6px; padding: 6px 8px; cursor: pointer; }
.session-item { transition: background .12s; }
.session-item.active { background: #263041; }
.session-item .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-item .m { color: var(--dim); font-size: 12px; flex: none; }
/* T-616：pin 改为并列的真按钮（键盘可达），行内右侧留白。 */
.session-row { position: relative; }
.session-item { padding-right: 34px; }
.session-row .pin-btn {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  background: transparent; border: 0; color: var(--dim); font-size: 13px; line-height: 1;
  padding: 4px 6px; border-radius: 6px; cursor: pointer; opacity: .6;
  transition: opacity .12s, color .12s, background .12s;
}
.session-row .pin-btn:hover, .session-row .pin-btn:focus-visible { opacity: 1; color: var(--text); background: rgba(255, 255, 255, .06); }
.session-row .pin-btn[aria-pressed="true"] { opacity: .95; color: var(--warn); }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--line); margin-right: 6px; }
.dot.busy { background: var(--ok); }
#main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
#topbar { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--line); background: var(--panel); }
.session-title { font-weight: 600; }
.session-sub { color: var(--dim); font-size: 12px; }
.top-actions { display: flex; gap: 8px; align-items: center; }
.messages-wrap { position: relative; flex: 1; min-height: 0; display: flex; --chat-width: 920px; }
.messages { flex: 1; overflow: auto; padding: 14px; }
.width-handle { position: absolute; top: 0; bottom: 0; width: 10px; cursor: col-resize; z-index: 5; }
.width-handle[data-side="left"] { right: calc(50% + var(--chat-width) / 2 + 24px); }
.width-handle[data-side="right"] { left: calc(50% + var(--chat-width) / 2 + 24px); }
.width-handle::after { content: ""; position: absolute; top: 0; bottom: 0; width: 2px; border-radius: 2px; background: var(--accent, #4ea1ff); opacity: 0; transition: opacity .15s; }
.width-handle[data-side="left"]::after { right: 4px; }
.width-handle[data-side="right"]::after { left: 4px; }
.width-handle:hover::after, .width-handle.dragging::after { opacity: .8; }
.policy-note { margin: 8px 14px 0; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; font-size: 12px; color: var(--warn); background: rgba(255, 193, 92, 0.06); }
.entry { margin: 0 auto 12px; max-width: var(--chat-width, 980px); }
.entry .meta { color: var(--dim); font-size: 12px; margin-bottom: 3px; }
.entry .bubble { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; word-break: break-word; }
.entry.user .bubble { border-color: #34506b; background: #1c2735; }
.entry.text .bubble { border-color: #2c4a3a; }
.entry.reasoning summary { color: var(--dim); cursor: pointer; }
.entry.reasoning pre { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; }
.entry.tool .tool-card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
.tool-head { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
.tool-card pre { margin: 6px 0 0; white-space: pre-wrap; word-break: break-word; color: var(--text); }
.badge { display: inline-block; border-radius: 10px; padding: 1px 8px; font-size: 12px; border: 1px solid var(--line); color: var(--dim); }
.badge.running { color: var(--acc); border-color: var(--acc); }
.badge.done { color: var(--ok); border-color: var(--ok); }
.badge.failed { color: var(--bad); border-color: var(--bad); }
.badge.interrupted { color: var(--warn); border-color: var(--warn); }
.badge.received { color: var(--dim); }
.badge.idle { color: var(--dim); }
.entry.status { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.entry.status .meta { margin: 0; }
#bottom { border-top: 1px solid var(--line); background: var(--panel); }
.statusbar { display: flex; gap: 16px; padding: 6px 14px; color: var(--dim); font-size: 12px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.composer { padding: 10px 14px; }
textarea#input { width: 100%; resize: vertical; min-height: 64px; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 8px; font: inherit; transition: border-color .15s; }
textarea#input:focus { border-color: var(--acc); }
.composer-row { display: flex; gap: 10px; align-items: flex-end; margin-top: 8px; }
.composer-controls { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.composer-actions { flex: none; display: flex; align-items: center; gap: 8px; margin-left: auto; }
#model-select { max-width: min(320px, 42vw); }
.sender-label select { max-width: 100%; }
@media (max-width: 720px) {
  .composer { padding: 8px 10px; }
  textarea#input { min-height: 52px; }
}
.sender-label { color: var(--dim); font-size: 12px; display: flex; gap: 4px; align-items: center; }
select { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 4px; padding: 3px 4px; font: inherit; }
select:focus, dialog input:focus { border-color: var(--acc); }
.btn { background: #2b3340; color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; cursor: pointer; font: inherit; transition: background .15s, border-color .15s; }
.btn:hover { border-color: var(--acc); }
.btn.small { padding: 3px 8px; font-size: 12px; }
.btn.primary { background: #2f5f8a; border-color: #3d76a8; }
.btn.danger { background: #6b2b2b; border-color: #8a3d3d; }
.btn.ghost { background: transparent; }
.spacer { flex: 1; }
dialog { background: var(--panel); color: var(--text); border: 1px solid var(--line); border-radius: 10px; min-width: 420px; }
dialog label { display: block; margin: 10px 0; color: var(--dim); }
dialog input { width: 100%; margin-top: 4px; background: var(--bg); border: 1px solid var(--line); color: var(--text); border-radius: 6px; padding: 6px 8px; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.toast { position: fixed; right: 18px; bottom: 18px; background: #2b3340; border: 1px solid var(--acc); border-radius: 8px; padding: 8px 14px; }
.empty { color: var(--dim); padding: 12px; }
.palette { border: 1px solid var(--line); border-radius: 8px; background: var(--bg); max-height: 240px; overflow: auto; margin-bottom: 6px; }
.palette-head { padding: 6px 10px; font-size: 12px; color: var(--dim, var(--fg-dim, #888)); border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--bg); }
.palette-list { padding: 4px; }
.palette-item { display: flex; gap: 10px; align-items: baseline; width: 100%; text-align: left; background: transparent; border: 0; color: var(--text, inherit); padding: 6px 8px; border-radius: 6px; cursor: pointer; font: inherit; }
.palette-item.active { background: var(--accent-2, var(--acc, #2b3340)); outline: 1px solid var(--accent, var(--acc, #4a6)); }
.palette-label { font-family: ui-monospace, monospace; font-size: 12px; }
.palette-desc { color: var(--dim, var(--fg-dim, #888)); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.palette-src { margin-left: auto; color: var(--dim, var(--fg-dim, #888)); font-size: 11px; border: 1px solid var(--line); border-radius: 10px; padding: 0 6px; }
.palette-empty { padding: 8px 10px; color: var(--dim, var(--fg-dim, #888)); font-size: 12px; }
.pin-btn { margin-left: 6px; cursor: pointer; opacity: .65; }
.pin-btn:hover { opacity: 1; }
`;
