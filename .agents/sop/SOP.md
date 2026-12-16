---
sop_version: "0.3"
id: titan-campaign
kind: master
title: "TITAN 全方位作战地图：接单 → 认领 → 正向循环 → 验证 → 收口 → 沉淀"
gate: checkpoint
triggers: [作战地图, 接单, 开工, 任务闭环, 正向循环, 收口, 发布, 周包, campaign]
units:
  - use: sop://guardrails
  - use: sop://mount-brief
  - use: sop://positive-loop
  - use: sop://verify-gate
  - use: sop://close-retro
  - use: sop://publish-sync
  - use: sop://weekly-package
  - use: sop://loop-design
---

# TITAN 全方位作战地图（Master SOP）

> **这是地图，不是百科全书**：只编排顺序、门控与交接物；细节一律指回权威源。
> 权威源：宪法 `AGENTS.md`｜状态指针 `titan-memory/core/CORE.md`｜执行真相 `ISSUE_REGISTRY.json`｜技能 `.agents/skills/`。
> **四件套分工**：技能 = 武器（怎么做）｜台账 = 战况记录（打到哪）｜记忆 = 情报档案（以前踩过什么）｜SOP 地图 = 作战计划 + 索引（这一仗怎么排）。
> 格式：SOP.md v0.3（https://github.com/hooosberg/SOP.md）。本仓只接入不重叠的部分（T-644）。

## 1. 作战序列

| # | 单元 | 交接物（退出条件） |
|---|------|------------------|
| 0 | `guardrails` | 红线已过一遍（无需产出） |
| 1 | `mount-brief` | 台账已认领并提交（claimed/in_progress），无撞单 |
| 2 | `positive-loop` | 改动 + 证据 + 自查/更正记录（大闭环核心） |
| 3 | `verify-gate` | 非作者 CV 结果 + 回归/闸门输出入库 |
| 4 | `close-retro` | 台账 done + 复盘四件套 |

改任务范围、换 owner、跳过单元：MUST 先改台账并说明理由，不得静默跳过。

## 2. Human sign-off 显式清单（gate: human_signoff 的场合）

以下动作 MUST 由人确认后才可执行；其余按 `checkpoint`（在认领、验证、收口处停顿汇报）：

- 台账关单（`close-retro`，验收人点头）
- 高风险写入：宪法 / 台账 / 发布树 / 密钥（`run-gate.mjs` 提案 + 署名确认）
- `trails.log` 写入 `x`（硬否决）——防外部内容污染路由
- 发布 / 同步 GitHub / 推送公开树
- 密钥轮换与任何凭据变更
- 超过 120 分钟的大任务开工

## 3. 与现有机制的分工（不重复造）

| SOP.md 概念 | 本仓做法 |
|---|---|
| `*.sop.md` Master/Sub | 本目录（薄地图：顺序 + 门控 + 指针） |
| `sop-workspace.yaml` | 本目录（`registry` 注册子单元） |
| `run.yaml` 跨会话检查点 | 不启用：台账 `ISSUE_REGISTRY.json` 已是执行真相 |
| `trails.log` 半衰期路由 | 已启用（T-644）：外部端点/通道/席位近期可靠性 |
| `Field Notes` | 只放「已验证且跨任务可复用」的教训；长知识进 `titan-memory` |

## 4. 常备战役（recurring，按触发激活；不是每个任务都走）

| 战役 | 单元 | 触发 | 节奏 | 门控 |
|---|---|---|---|---|
| 发布同步（本地仓 → 发布树 → GitHub） | `sop://publish-sync` | 要更新发布 / 推 GitHub / 发 Release | 不定期 | `human_signoff`（apply / push / verify 需用户批准） |
| 周日打包同步（V2/V8 → Drive 投递区） | `sop://weekly-package` | 周日 23:00 自动；周一会话检查 | 每周 | `checkpoint`（失败卡片与人工上传在检查时处理） |

常备战役也 MUST 走 `mount-brief`（有台账单才动）与 `close-retro`（证据归档）；只有中段换成对应单元。

## 5. 验证命令

```powershell
cd <path-to-your-workspace>
.venv\Scripts\sop-md.exe validate .agents\sop
.venv\Scripts\sop-md.exe validate-graph .agents\sop
.venv\Scripts\sop-md.exe activate .agents\sop --query "接单"
.venv\Scripts\sop-md.exe smell .agents\sop
```

## Field Notes

- [verified: 2026-12] 地图只放「顺序 + 门控 + 指针」，内容细节留在技能与宪法里，否则会多出第四套真相源（五事研究报告 §3 裁定）。
- [verified: 2026-12] 回放/实验原型必须逐条对齐生产口径，否则验收结论会假一致（T-642，Coverage 报告 v2）。
- [verified: 2026-12] 共享工作树上**暂存后立即提交**：staged 期间别的会话提交会把你的暂存文件一并带走（T-678：脱敏改动被 T-679 提交夹带）；等外部 WIP 时不要把改动留在索引里。
