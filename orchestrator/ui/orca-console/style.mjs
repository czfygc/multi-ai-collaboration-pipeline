// orchestrator/ui/orca-console/style.mjs
// T-563 3083 Orca 网页台样式（沿用 3082 视觉口径）。
// T-616：接入共享基础层，小字对比度终版（fg-faint 3.13:1 → 6.18:1）。

import { BASE_CSS } from '../shared/base-css.mjs';

export const STYLE_CSS = `
:root {
  color-scheme: dark;
  --bg: #101216; --bg-2: #161a20; --bg-3: #1d222a; --line: #2a313c;
  --fg: #d7dde6; --fg-dim: #aab4c2; --fg-faint: #8b95a3;
  --accent: #4c9aff; --accent-2: #2f6fd0; --user: #1f3a5c; --ok: #3fb950; --warn: #d29922; --bad: #f85149;
  --focus-ring: var(--accent);
  --mono: "Cascadia Mono", "Consolas", "Courier New", monospace;
  --sans: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
}
${BASE_CSS}
* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: #2b3441 transparent; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #2b3441; border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; min-height: 32px; }
::-webkit-scrollbar-thumb:hover { background: #3a4555; background-clip: padding-box; }
::-webkit-scrollbar-corner { background: transparent; }
html, body { height: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.55 var(--sans); overflow: hidden; }
#app { display: flex; height: 100vh; }
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }

#sidebar { width: 320px; min-width: 240px; background: var(--bg-2); border-right: 1px solid var(--line); display: flex; flex-direction: column; }
.side-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 8px; }
.brand { font-weight: 600; letter-spacing: .3px; }
.orca-status { margin: 0 12px 6px; padding: 6px 9px; border: 1px solid var(--line); border-radius: 8px; color: var(--fg-dim); font-size: 12px; }
.orca-status .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--fg-faint); margin-right: 6px; vertical-align: 1px; }
.orca-status.on .dot { background: var(--ok); }
.orca-status.off .dot { background: var(--bad); }
.seat-list { margin: 0 12px 8px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.seat-row { padding: 5px 8px; border-bottom: 1px solid var(--line); font-size: 12px; }
.seat-row:last-child { border-bottom: 0; }
.seat-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.seat-line .sid { font-family: var(--mono); color: var(--fg); min-width: 74px; }
.seat-line .why { color: var(--fg-faint); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seat-line .seat-model { max-width: 150px; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 1px 4px; font-size: 11px; color: var(--fg-dim); }
.seat-line .role { color: var(--fg-faint); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.btn.mini { padding: 0 6px; font-size: 11px; border-radius: 6px; }
.search { margin: 0 12px 8px; padding: 7px 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; outline: none; }
.search:focus { border-color: var(--accent-2); }
.session-groups { flex: 1; overflow-y: auto; padding: 0 8px 12px; }
.group { margin-top: 8px; }
.group-head { color: var(--fg-dim); font-size: 12px; padding: 4px 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-item { display: block; width: 100%; text-align: left; background: transparent; border: 0; border-radius: 8px; padding: 7px 8px; margin: 1px 0; color: var(--fg); }
.session-item { transition: background .12s; }
.session-item.active { background: #23364f; }
.session-item .t { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-item .m { display: block; color: var(--fg-faint); font-size: 12px; }
/* T-616：pin 改为并列的真按钮（键盘可达），行内右侧留白。 */
.session-row { position: relative; }
.session-item { padding-right: 34px; }
.session-row .pin-btn {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  background: transparent; border: 0; color: var(--fg-faint); font-size: 13px; line-height: 1;
  padding: 4px 6px; border-radius: 6px; cursor: pointer; opacity: .6;
  transition: opacity .12s, color .12s, background .12s;
}
.session-row .pin-btn:hover, .session-row .pin-btn:focus-visible { opacity: 1; color: var(--fg); background: rgba(255, 255, 255, .06); }
.session-row .pin-btn[aria-pressed="true"] { opacity: .95; color: var(--warn); }

#main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
#topbar { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--bg-2); }
.title-wrap { flex: 1; min-width: 0; }
.session-title { font-weight: 600; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-sub { color: var(--fg-faint); font-size: 12px; font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.top-actions { display: flex; align-items: center; gap: 8px; }

.messages { flex: 1; overflow-y: auto; padding: 16px 18px 8px; }
.entry { margin: 0 0 10px; max-width: 980px; }
.entry .meta { color: var(--fg-faint); font-size: 12px; font-family: var(--mono); margin-bottom: 3px; }
.entry .meta .seq { color: var(--fg-dim); }
.bubble { background: var(--bg-3); border: 1px solid var(--line); border-radius: 10px; padding: 9px 12px; white-space: pre-wrap; word-break: break-word; }
.entry.dispatch .bubble { background: var(--user); border-color: #2c4f78; }
.entry.output .bubble { border-left: 3px solid var(--accent); font-family: var(--mono); font-size: 12px; }
.entry.inbox .bubble { border-left: 3px solid var(--warn); }
.entry.status { display: flex; align-items: center; gap: 8px; }
.entry.status .meta { margin: 0; }

.badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid transparent; white-space: nowrap; }
.badge.ok { color: #b7f0c0; background: #17351f; border-color: #245c31; }
.badge.bad { color: #ffc9c5; background: #43191b; border-color: #7a2a2c; }
.badge.run { color: #cfe4ff; background: #1d3a5f; border-color: #2c5588; animation: pulse 1.2s infinite; }
.badge.wait { color: #ffe1a8; background: #3d2e12; border-color: #6e5320; }
.badge.idle { color: var(--fg-dim); background: var(--bg-3); border-color: var(--line); }
@keyframes pulse { 50% { opacity: .55; } }

#bottom { border-top: 1px solid var(--line); background: var(--bg-2); }
.statusbar { display: flex; gap: 16px; padding: 5px 16px; color: var(--fg-faint); font-size: 12px; font-family: var(--mono); border-bottom: 1px solid var(--line); }
.statusbar .on { color: var(--accent); }
.composer { padding: 10px 14px 12px; }
.dispatch-form .row { display: flex; gap: 8px; margin-bottom: 6px; }
.dispatch-form .row input { flex: 1; padding: 6px 9px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; outline: none; }
.seat-checks { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 6px; }
.seat-checks label { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--fg-dim); border: 1px solid var(--line); border-radius: 8px; padding: 3px 8px; }
.seat-checks label.off { opacity: .45; }
#d-spec { width: 100%; resize: vertical; min-height: 60px; max-height: 30vh; padding: 9px 11px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; outline: none; }
#d-spec:focus { border-color: var(--accent-2); }
.composer-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.composer-row .hint { color: var(--fg-faint); font-size: 11px; }
.spacer { flex: 1; }
.btn { border: 1px solid var(--line); background: var(--bg-3); border-radius: 8px; padding: 6px 12px; color: var(--fg); transition: background .15s, border-color .15s; }
.btn:hover { border-color: var(--fg-faint); background: var(--bg-2); }
.btn.small { padding: 3px 9px; font-size: 12px; }
.btn.ghost { background: transparent; }
.btn.primary { background: var(--accent-2); border-color: var(--accent); color: #fff; }
.btn.primary:hover { background: var(--accent); }
.btn:disabled { opacity: .5; cursor: default; }
.toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); background: #2b230f; color: #ffe1a8; border: 1px solid #6e5320; border-radius: 10px; padding: 8px 14px; z-index: 60; font-size: 13px; }
.empty { color: var(--fg-faint); text-align: center; margin-top: 18vh; }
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
