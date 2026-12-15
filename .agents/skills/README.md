# 技能索引（M7 技能速查表）

> 2026-12-13（T-613）起从 `AGENTS.md` M7 迁到此处：AGENTS.md 只留指针，常驻预算从 19943B 降到 16947B（上限 20000B）。
> 本表是「技能什么时候用」的唯一人工维护处；`orchestrator/skill-manifest.mjs registry` / `categories` 从本表 + 各 `SKILL.md` 生成路由元数据（`registry.json` / `categories.json`）。
> 每行格式：`| 分组 | \`技能名\` | 什么时候用（含触发词） |`。
> 机器检查：`node orchestrator/skill-manifest.mjs index --check`；补齐缺失行/清理僵尸行：`index --write`（既有行原文保留，只增删，不改写）。
> 新增技能纪律：同一提交内在本表加行并跑 `index --check`（AGENTS.md M7 规则）。

| 分组 | 技能（/ 命令） | 什么时候用 |
|---|---|---|
| 调用验证 | `titan-headless-clients` | 后台调用/交叉验证/派谁/查错通道/8方查错/串行互斥/并行拒绝 |
| 评审 | `titan-code-review` | 评审分支/PR/改动（双轴并排） |
| 评审 | `titan-defect-census` | 全仓缺陷普查。触发词：缺陷普查 |
| 评审 | `titan-four-party-consult` | 4 会诊/多方独立复核（网页 4 席） |
| 评审 | `decision-matrix` | 加权评分/利弊/前瞻分析比较（EAgent） |
| 排障 | `titan-diagnosing-bugs` | 难 bug/挂死/复现不了；先造反馈回路 |
| 开发 | `titan-tdd` | TDD 红绿重构；跑测试只看结构化结论 |
| 开发 | `zero-slop` | 检测/改写公式化散文（质量闸，EAgent） |
| 开发 | `titan-complex-implementation` | 写复杂逻辑前先落可执行实施计划 |
| 开发 | `ui-ux-pro-max` | UI/UX 设计智能：风格/配色/字体/图标/图表/组件/可访问性，本地可查不联网。触发词：UI设计 / 配色 / 排版 / shadcn / 面板土味 |
| 台账 | `titan-registry-edit` | 台账新增/更新；跨会话记忆：加载/调出/读取记忆 |
| 流程 | `titan-parallel-delegation` | 4 客户端并行（分区）。触发词：并行/派活 |
| 流程 | `titan-grilling` | 需求有歧义时先盘问（每问附推荐答案） |
| 流程 | `titan-handoff` | 交接文档（换会话/换代理继续） |
| 流程 | `titan-evidence-before-claims` | 宣称完成前跑新鲜验证。触发词：完成 |
| 流程 | `titan-session-retro` | 复盘四问 + 四件套；全量会话复盘/合并同类条目/会话清理 |
| 运维 | `titan-publish-sync` | 同步发布树/推 GitHub。触发词：推 GitHub |
| 运维 | `titan-cleanup` | 工作区大扫除（不丢证据）/删前引用扫描/清理空间 |
| 运维 | `titan-snapshot-rollback` | 高风险改动前快照+SHA256。触发词：快照 |
| 运维 | `documentation-writer` | Diátaxis 文档编写。触发词：写文档 |
| 运维 | `titan-delivery-discipline` | 交付物传递：路径/命名严格按原文，有疑问先问。触发词：交付/回传/传文件/交给muse |
| 运维 | `msix-binary-patch` | 改 WindowsApps/MSIX 包内文件、二进制等长补丁。触发词：等长替换 / Access denied / Ghidra 超时 |
| 浏览器 | `web-seat-huashu` | huashu-chrome 网页席标准流程：learnings/tabs/snapshot/act/read_text、多席隔离、红线。触发词：网页席 / 问网页 AI |
| 工具 | `titan-plugin-mining` | 挖插件/技能（只借鉴规范不 vendor） |
| 流程 | `local-seat-delivery` | 3080 /api/deliver 或 dsh 3081 桥投递给本地席位（oc-1/oc-2/Cline/Harness 实投；Kilo 走任务派发）。触发词：投递消息 / 席位互通 |
| 工具 | `titan-best-practices` | 按需加载与技能触发词瘦身/避坑 |
| 工具 | `cue-omni-reader` | 解析 URL/文档（Cue Omni）。触发词：解析 URL |
| 工具 | `nodekit-staleness-checklist` | 改 nodekit/*.py 重启 3003 UI。触发词：nodekit |
| 量化 | `titan-quant-tool-discipline` | 量化选型纪律（点时/OOS/DSR） |
| 图表 | `diagram-design` | 架构图/流程图/时序图/状态机/ER/泳道 |
| 流程 | `titan-skill-evolution` | 复盘收尾收割信号。触发词：复盘收尾 |
| 流程 | `titan-positive-loop` | 正向循环：技能→实战→多方会诊→落地→自查更正→窄口径复验→沉淀。触发词：正向循环 / 自查更正 / 回放口径 / 多方智慧 |
| 流程 | `titan-gate-triage` | 闸门红分诊：真红/假红/欠账。触发词：闸门红 |
| 流程 | `titan-secret-hygiene` | KEY 零明文：写前过清单。触发词：密钥/泄露 |
| 流程 | `find-a-way` | 被挡住/交回前先换路（403/登录墙/限流/空结果）。触发词：被挡住 |
