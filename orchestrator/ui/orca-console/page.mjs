// orchestrator/ui/orca-console/page.mjs
// T-563 3083 Orca 网页台页面骨架（逻辑 client.mjs，样式 style.mjs）。

export const PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orca 网页台</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<div id="app">
  <aside id="sidebar">
    <div class="side-head">
      <span class="brand">Orca 网页台</span>
      <button id="btn-new" class="btn small" type="button">＋ 新派单</button>
    </div>
    <div id="orca-status" class="orca-status">运行时：检查中…</div>
    <div id="seat-list" class="seat-list"></div>
    <input id="search" class="search" type="search" placeholder="搜索任务…" autocomplete="off">
    <div id="task-list" class="session-groups"></div>
  </aside>
  <main id="main">
    <header id="topbar">
      <div class="title-wrap">
        <div id="task-title" class="session-title">未选择任务</div>
        <div id="task-sub" class="session-sub"></div>
      </div>
      <div class="top-actions">
        <a id="link-full" class="btn small ghost" href="#" target="_blank" rel="noopener" hidden>全记录</a>
        <a id="link-export" class="btn small ghost" href="#" hidden>导出</a>
        <span id="task-badge" class="badge idle">空闲</span>
      </div>
    </header>
    <section id="messages" class="messages" aria-live="polite"></section>
    <footer id="bottom">
      <div id="statusbar" class="statusbar">
        <span id="status-busy" class="status-item">空闲</span>
        <span id="status-updated" class="status-item">最后更新：—</span>
        <span id="status-count" class="status-item">条目：0</span>
        <span id="status-usage" class="status-item">用量：无数据</span>
      </div>
      <div id="composer" class="composer">
        <div class="dispatch-form">
          <div class="row">
            <input id="d-title" type="text" placeholder="标题（可空）">
            <input id="d-related" type="text" placeholder="关联编号（可空，如 3082 会话 ID / T-xxx）">
          </div>
          <div class="row">
            <input id="d-workspace" type="text" spellcheck="false" placeholder="工作区绝对路径">
          </div>
          <div class="row">
            <input id="d-goal" type="text" placeholder="上下文包·目标（可空）">
          </div>
          <div class="row">
            <input id="d-files" type="text" placeholder="上下文包·相关文件（可空，逗号分隔）">
            <input id="d-conclusions" type="text" placeholder="上下文包·既有结论（可空，分号分隔）">
          </div>
          <div id="seat-checks" class="seat-checks"></div>
          <div id="palette" class="palette" hidden>
            <div id="palette-head" class="palette-head"></div>
            <div id="palette-list" class="palette-list"></div>
          </div>
          <textarea id="d-spec" rows="3" placeholder="任务原文（原样交给 Orca 执行）；输入 / 命令或 @ 文件"></textarea>
          <div class="composer-row">
            <span class="hint">去重键 = 席位 + 工作区 + 原文（10 分钟内重复提交返回同一任务）</span>
            <span id="write-hint" class="hint" title="B3：本回合 agent 对工作区的权限（Orca worker 拥有工作区写权限）">本回合：可写</span>
            <span class="spacer"></span>
            <button id="btn-dispatch" class="btn primary" type="button">派单</button>
          </div>
        </div>
        <div class="approval-form">
          <div class="row">
            <input id="a-reply" type="text" placeholder="审批回复：1 继续/允许 · 2 拒绝 · 3 中止（等待人工时）">
            <input id="a-reason" type="text" placeholder="理由（可空）">
            <button id="btn-approval" class="btn" type="button">回复审批</button>
          </div>
        </div>
      </div>
    </footer>
  </main>
</div>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<script src="/client.js"></script>
</body>
</html>
`;
