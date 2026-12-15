// orchestrator/ui/cline-console/page.mjs
// T-572 Cline 网页台页面骨架（静态 HTML，逻辑见 client.mjs，样式见 style.mjs）。

export const PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cline 网页台</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<div id="app">
  <aside id="sidebar">
    <div class="side-head">
      <span class="brand">Cline 网页台</span>
      <button id="btn-new" class="btn small" type="button">＋ 新会话</button>
    </div>
    <input id="search" class="search" type="search" placeholder="搜索会话…" autocomplete="off">
    <div id="session-list" class="session-groups"></div>
  </aside>
  <div id="splitter" class="splitter" role="separator" aria-orientation="vertical" aria-label="调整侧栏宽度（可拖动，或聚焦后用左右方向键）" tabindex="0" title="拖动调整宽度"></div>
  <main id="main">
    <header id="topbar">
      <div class="title-wrap">
        <div id="session-title" class="session-title">未选择会话</div>
        <div id="session-sub" class="session-sub"></div>
      </div>
      <div class="top-actions">
        <a id="link-full" class="btn small ghost" href="#" target="_blank" rel="noopener" hidden>全记录</a>
        <a id="link-export" class="btn small ghost" href="#" hidden>导出</a>
        <span id="busy-badge" class="badge idle">加载中…</span>
      </div>
    </header>
    <div id="approval-policy" class="policy-note">审批策略：保守等待（--auto-approve false）。本台无审批通道：需要审批的操作会等待到超时，可用「中断」结束本轮。</div>
    <section id="messages-wrap" class="messages-wrap">
      <div id="wh-left" class="width-handle" data-side="left" role="separator" aria-orientation="vertical" aria-label="调整正文宽度（可拖动，或聚焦后用左右方向键）" tabindex="0" title="拖动调整正文宽度"></div>
      <section id="messages" class="messages" aria-live="polite"></section>
      <div id="wh-right" class="width-handle" data-side="right" role="separator" aria-orientation="vertical" aria-label="调整正文宽度（可拖动，或聚焦后用左右方向键）" tabindex="0" title="拖动调整正文宽度"></div>
    </section>
    <footer id="bottom">
      <div id="statusbar" class="statusbar">
        <span id="status-busy" class="status-item">加载中…</span>
        <span id="status-queue" class="status-item">队列：0</span>
        <span id="status-count" class="status-item">条目：0</span>
        <span id="status-usage" class="status-item">用量：无数据</span>
        <span id="status-updated" class="status-item">最后更新：—</span>
      </div>
      <div id="composer" class="composer">
        <div id="palette" class="palette" hidden>
          <div id="palette-head" class="palette-head"></div>
          <div id="palette-list" class="palette-list"></div>
        </div>
        <textarea id="input" rows="3" placeholder="输入要发给 Cline 的话…（Enter 发送，Shift+Enter 换行；输入 / 命令或 @ 文件）"></textarea>
        <div class="composer-row">
          <div class="composer-controls">
            <label class="sender-label">发送者
              <select id="sender">
                <option value="Muse" selected>Muse</option>
                <option value="TITAN">TITAN</option>
              </select>
            </label>
            <label class="sender-label">模式
              <select id="send-mode" title="排队=等当前任务完成再执行；插队=立即中断当前任务并执行">
                <option value="queue" selected>排队</option>
                <option value="priority">插队</option>
              </select>
            </label>
            <label class="sender-label">模型
              <select id="model-select" title="本会话使用的 Cline provider/模型">
                <option value="">加载中…</option>
              </select>
            </label>
            <label id="thinking-label" class="sender-label" hidden>思考档
              <select id="thinking-select" title="思考档位：只列 Cline CLI 接受的档位；默认不传"></select>
            </label>
            <span id="write-hint" class="model-hint" title="B3：本回合 agent 对工作区的权限（Cline 子进程拥有工作区写权限）">本回合：可写</span>
          </div>
          <div class="composer-actions">
            <button id="btn-interrupt" class="btn small danger" type="button" hidden>中断</button>
            <button id="btn-send" class="btn primary" type="button">发送</button>
          </div>
        </div>
      </div>
    </footer>
  </main>
</div>
<dialog id="new-dialog" aria-labelledby="new-dialog-title">
  <form id="new-form" method="dialog">
    <h2 id="new-dialog-title">新建会话</h2>
    <label>标题（可空）
      <input id="new-title" type="text" placeholder="例如：3084 网页台联调">
    </label>
    <label>工作区目录
      <input id="new-dir" type="text" spellcheck="false">
    </label>
    <div class="dialog-actions">
      <button value="cancel" class="btn ghost" type="submit">取消</button>
      <button value="create" class="btn primary" type="submit">创建</button>
    </div>
  </form>
</dialog>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<script src="/client.js"></script>
</body>
</html>
`;
