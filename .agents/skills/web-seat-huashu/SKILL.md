---
name: web-seat-huashu
description: "【浏览器】huashu-chrome MCP 网页席标准流程：先 learnings 再 tabs/snapshot/read_text，act 批量发问，原文无损落盘，多席隔离与红线。触发词：网页席 / huashu / 问网页 AI / 多席问答 / 网页写入"
version: 1.0.0
requires: huashu-chrome-mcp
tests: "manual: 对已登录的网页 AI 执行一次只读问答并用 read_text 读回"
provenance: original
---

# 网页席（huashu-chrome）标准流程

> 旧 CDP 9222 / 1888 通道已于 2026-12-12 退役（T-593/T-594），不得复活，也不得再启动带 `--remote-debugging-port` 的浏览器。本技能是现行唯一网页席操作口径。
> 触发词：网页席 / huashu / 问网页 AI / 多席问答 / 网页写入

## 0. 前提

- `huashu-chrome` MCP 已启用（按需装载：任务结束释放，AGENTS.md M7）。
- 它控制用户的真实 Chrome，带真实登录态；标签在**后台**打开，绝不抢焦点。
- 席位名单事实源 = `orchestrator/reviewers.yaml`（enabled:true）。

## 1. 标准流程（每步都有可验证产物）

| 步 | 动作 | 验证 |
|---|---|---|
| 0 | 对目标域名调 `learnings`，有已存经验先读 | 读到 playbook 就按它做 |
| 1 | `tabs`（列出标签） | 已有目标站标签就复用，不乱开 |
| 2 | `snapshot` 看可交互元素（带 ref）；文章/长文用 `read_text`；大量 DOM 数据用 `query` | 确认编辑器、发送按钮、登录态 |
| 3 | `fill` 编辑器 → `click` 发送；可预测的多步操作合并成一个 `act` | 发送按钮状态变化 |
| 4 | 等生成结束（停止按钮消失 / 发送按钮恢复）再 `read_text` 读回 | 拿到完整回答，不是半截 |
| 5 | 原文无损落盘 `archive/evidence/T-*/`，摘要另写 | 文件字节 > 0 且与页面一致 |
| 6 | 关掉自己开的标签（`tabs` 关闭动作），任务结束释放 MCP | 不残留后台标签/进程 |

## 2. 多席并行

- 一席一标签；**席间隔离**：A 席回答不得进 B 席 prompt，除非明确标注「另一 AI 意见，请批判」。
- 所有席位用同一份 facts-first prompt；失败只重排该席，**同席同 prompt 不重发**（配额是资源）。
- 席位数多时先判断是否真需要并行；串行更省资源。

## 3. 红线

- **不自动过验证码/Turnstile**：撞挑战用 `ask` 请用户人工过。
- 不代登录；不碰金融/隐私数据；不批量下载。
- 有后果的操作（发送、支付、提交表单）先向用户确认。
- OS 文件对话框超出扩展能力：下载前按工具说明处理，不让对话框弹到用户桌面。
- 写入通道的两段式确认：先展示要写的内容，用户确认后才 `click` 提交。

## 4. 排障

| 现象 | 先查 | 处置 |
|---|---|---|
| `tabs` 为空 | 扩展是否启用、Chrome 是否运行 | 请用户开 Chrome/启用扩展，不自行重启 |
| 席位「沉默」 | 捕获时序：截图 → 会话历史 → `read_text` | 按顺序复核，不要判死 |
| 撞验证码 | `snapshot` 是否挑战页 | `ask` 用户人工过，禁止自动点 |
| MCP 工具不出现 | `opencode.json` 的 `mcp.servers.huashu-chrome.enabled` | 置 true 后**重启客户端**（只在启动时读开关） |
| `INTERNAL 连不上桥`（扩展面板却显示「已连接」） | 是否另一个会话/agent 占着桥 | 扩展同一时刻只接一个本地端：点**本会话**面板的「重连」把连接拉回来；同一时刻只让一个会话启用 huashu-chrome MCP（用完即卸，AGENTS M7）；多 agent 共用时每条命令带 `tabId` |
| SYSTEM 会话下桥连不上 | `~` 是否解析到 `systemprofile` | MCP 配置需把 `HOME`/`USERPROFILE` 指向真实用户目录（不是 `systemprofile`；桥配置在 `~/.huashu-chrome/bridge.json`，端口 8899） |
| 读回是侧栏/UI 垃圾 | 是否抓错容器 | 用 `read_text` 指定正文，或 `query` 精确选择器 |

## 5. 实施计划与回滚

- **实施顺序**：只读问答验证通道 → 写回（两段式确认）→ 附件/截图 → 多席。
- **回滚点**：本技能无代码改动，删除技能目录即回退；若改过 MCP 配置，用 `.bak` 备份恢复并重启客户端。
- **负结论锚**：不改提示词去绕登录/验证码（T-593 以来反复证明无效）；通道问题只查 MCP 开关、扩展启用、登录态三处。

## 6. 关联

- 正式评审协议（Layer A/B、裁决）：`titan-four-party-consult`。
- 查错/难 bug：`titan-diagnosing-bugs`。
- 被挡住时换路：`find-a-way`。
