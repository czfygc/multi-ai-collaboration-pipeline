---
name: titan-diagnosing-bugs
description: "【排障调研】难 bug/回退/挂死：先建可复现回路再排假设；含未知事物探寻 SOP。触发词：诊断 / 查这个 bug / 为什么报错 / 变慢了 / 先 Google 搜"
version: 1.2.0
requires: none
tests: "manual: 造一个可复现的失败用例并走完诊断闭环"
provenance: adapted:mattpocock/skills#unversioned-MIT
---

# TITAN 疑难 Bug 诊断

阶段化纪律。跳过任何阶段都要明确说明理由。**没有红色反馈回路，就不许进入假设阶段**——直接读代码猜原因是本技能要防的头号失败模式。

来源：改写自 mattpocock/skills 的 `diagnosing-bugs`（MIT, Copyright (c) 2026 Matt Pocock），接入 TITAN 的 M1-M7 与输出沙箱。

## 与 TITAN 流程的分工

| 事项 | 归属 |
|---|---|
| 任务状态、谁在修 | 台账（M1）；开工前确认目标文件无他人 `in_progress` |
| 大日志/大输出怎么读 | T-145 沙箱：`node orchestrator/sandbox.mjs file <日志>`，只读摘要，细节用 `search` |
| 谁验收 | M2：修的人不许自己验收，交给非作者客户端 |
| 密钥 | M5/M7：输出、截图、日志一律先脱敏，密钥永不进命令行 |

## 第 0 步：脱敏

展示命令、输出、抓包前，先替换密钥为 `<REDACTED>`。认证信息放环境变量，不写进要展示的文本。只引用携带信号的那几行。
脱敏后信息不足以判断时，直说并向用户要补充，不要脑补。

## 第 1 步：造反馈回路（本技能的核心）

**环境/CDP/浏览器/启动类 bug**：造回路之前，先读完专用入口（launcher / `.bat` / `findChromePath` 候选 / profile `Last Version`）。不读就动 shell 桩，你以为在修 Chrome，其实在把参数转交给用户的日常 Chrome。

一切后续都是机械动作。只要有一个**对这个 bug 会变红**的紧回路，原因迟早浮出来；没有回路，盯着代码看再久也没用。在这里投入不成比例的精力。

构造顺序（从前往后试）：

1. 失败测试：单元 / 集成 / 端到端，选能触达 bug 的接缝。
2. HTTP 脚本：curl 打本地服务，断言状态与响应体。
3. CLI + fixture：固定输入，stdout 与已知良好快照 diff。
4. 无头浏览器：Playwright 驱动 UI，断言 DOM / console / network。
5. 回放抓包：把真实请求/事件日志落盘，在隔离环境重放。
6. 一次性最小系统：只拉起复现所需的一个服务或一个函数调用。
7. 属性/模糊测试：偶发错误输出时，跑 1000 个随机输入找失败模式。
8. 二分台架：bug 出现在两个已知状态之间时，自动化"启动 X → 检查"，交给 `git bisect run`。
9. 差分回路：同一输入分别喂新旧版本/两种配置，diff 输出。
10. 人工回路：最后手段。用脚本驱动人点击（提示词写清每步），把人的输出再喂回回路。

### 数据聚合类 bug：先跑值域直方图（2026-11-09 T-329 教训）

一次把 617 个外部 `.gz` 聚合成分时 K 线，出来 35455 根里 **33986 根 close=0**。根因不是解析错，
是原始 feed 里混了 0.3–1.1% 的**合成心跳记录**（`{"p":"0","q":"0","X":"NA"}`）——它长得跟正常成交
一模一样，只有取值是 0。

**外部数据落盘前先跑这三行，成本 30 秒，省的是整列返工：**

```python
vals = [p for p in prices]                     # 已解析的数值列
print("n=%.0f zero=%d neg=%d" % (len(vals), sum(v==0 for v in vals), sum(v<0 for v in vals)))
print("p01=%.4f p50=%.4f p99=%.4f" % tuple(np.percentile(vals,[1,50,99])))
print("top5=", Counter(vals).most_common(5))   # 某个值占比 >20% 就要怀疑是占位符
```

判据：**零值/负值占比 >0.1%** 或 **单一取值占比 >20%** → 先把那个值找出来问清楚，别急着跑下游。
不止价格：成交量、时间戳、ID 列同理（占位符 `0` / `-1` / `"NA"` 是常见形态）。
下游先跑通再回头查值域，等于用一次完整回放换一条本可 30 秒发现的结论。

### 收紧回路

把回路当产品打磨：更快（缓存准备、缩小范围）、信号更锐（断言具体症状，不是"没崩"）、更确定（钉死时间、播种随机、隔离文件系统、冻结网络）。
30 秒还飘的回路约等于没有；2 秒确定的回路才是调试超能力。

### 非确定性 bug

目标不是干净复现，而是**提高复现率**：循环触发 100 次、并行、加压、缩小时间窗、注入延迟。50% 可调，1% 不可调——先把复现率抬起来。

### 真的造不出回路

停下来明说，列出试过的方法，向用户要：(a) 能复现的环境访问权；(b) 脱敏抓包（HAR/日志/core dump/带时间戳录屏）；(c) 临时加生产探针的授权。**没有回路不许猜。**

### 本机专属：假执行器复现（**零额度**，2026-10-22 T-168 教训）

本机的执行链（`orchestrator/titan-execute.mjs`）默认派**真模型**去改代码。
**绝不许拿真模型当"复现工具"**——一次复现就是一次额度消耗（实测：探针 4 个候选 × 每轮 implement
一次，把免费池额度探挂了，用户原话"模型都给你探挂了"；盲跑复现一次 implement ≈ 600s 墙钟 + 9 次调用）。

**正确姿势：用假执行器在本地把 bug 复现出来。**

| 步骤 | 做法 |
|---|---|
| 1. 造假执行器 | 在沙箱仓（`test-projects/landmine-001`）写一个 fixture 脚本：想模拟"挂死"就 `setTimeout(()=>{}, 20000)` 不输出；想模拟"慢"就 `sleep`；想模拟"模型不可用"就打印 `No candidate model has a configured, usable provider key` |
| 2. 写假档案 | 在沙箱 `config/executor-profiles.json` 里加一个 profile：`{ cmd: [process.execPath, 'hang.mjs'], modelFlag: '--model', defaultModel: 'x', env: {}, cwd: '.', timeoutMs: 600000 }`（测试结束必须还原该文件） |
| 3. 调小预算 | `TITAN_EXEC_TIMEOUT_MS=600`、`TITAN_EXEC_IDLE_MS=800`、`TITAN_EXEC_MAX_WALL_MS=3000`、`TITAN_EXEC_BACKOFF_MS=120` —— 秒级复现，不用等 600s |
| 4. 断言症状 | 断言**用户说的那个**症状：产物是否落盘？`execute-result.json` 的 `verifyStatus` 是不是 BLOCKED？检查点 `reviews/<dispatchId>/executor-trace.jsonl` 里最后一个事件是什么（`EXECUTOR_SPAWN` 之后没有 `EXECUTOR_EXIT` ⇒ 挂在子进程里） |
| 5. 一次只动一个变量 | 每改一处假设就重跑这条命令（秒级） |

现成的样板： `orchestrator/test/titan-execute-w6.test.mjs`（超时→退避→降档→BLOCKED 记账）、
`orchestrator/test/proc-tree.test.mjs`（挂起杀整棵树 + 孤儿清理）。
**新发现的挂死/超时类 bug，先照这个样板写一条秒级回归测试，再谈修。**

> 有了这条纪律，"挂死点定位"就**不再需要烧额度**——检查点文件（`executor-trace.jsonl`）直接告诉你挂在哪一步。

### 本阶段完成判据

用**一条命令**（脚本路径/测试调用/curl），**已经至少跑过一次**（贴出调用与输出，脱敏），且满足：

- [ ] 会红：驱动真实 bug 路径，断言用户描述的**那个**症状
- [ ] 确定：每次同一结论（偶发 bug：复现率已钉到可调）
- [ ] 快：秒级，不是分钟级
- [ ] 可无人值守：不需要人点

## 第 2 步：复现 + 最小化

- 回路变红，且是**用户说的那个**失败（不是旁边另一个失败）。
- 多次运行可复现（偶发 bug：复现率足够高）。
- 记下确切症状（报错原文、错误输出、耗时），供后续验证修复。

**最小化**：一次砍一个输入/调用方/配置/步骤，每砍一刀重跑回路，只保留对失败有支撑作用的元素。完成判据：去掉任何剩余元素都会让回路变绿。
没复现、没最小化，不要进下一阶段。

## 第 3 步：假设

先写 **3-5 条排序假设**，再测。单假设会锚死在第一个看起来合理的想法上。

每条必须可证伪，写成预测：
> 如果 <X> 是原因，那么 <改 Y> 会让 bug 消失 / <改 Z> 会让它更糟。

写不出预测的假设是感觉，丢掉或写锐。
**把排序后的清单给用户看**（M6：大白话），他常有领域信息能瞬间重排（"我们刚发了 #3 相关改动"）。用户不在场就按自己的排序继续，不阻塞。

## 第 4 步：插桩

每个探针必须对应第 3 步的一条预测。**一次只改一个变量。**

优先级：
1. 调试器 / REPL 检查（环境支持时）——一个断点胜过十条日志。
2. 能区分假设的边界日志。
3. 禁止"全量打日志再 grep"。

**调试日志统一加唯一前缀**，如 `[DEBUG-a4f2]`，收尾一条 grep 全部清掉；没前缀的日志会活下来。

**性能分支**：性能回归通常不吃日志。先建基线测量（计时台架 / `performance.now()` / profiler / 查询计划），再二分。先测量，后修复。

## 第 5 步：修复 + 回归测试

**先写回归测试，再修**——前提是存在**正确接缝**：测试要能在真实调用形态下复现 bug 模式。只有浅接缝（单调用方、跑不出触发链的单元测试）时，写在那里会给假信心。

- 有正确接缝：最小复现转成失败测试 → 看它红（若靠改代码/夹具强制红，先和干净副本 diff 证明改动生效）→ 修复 → 看它绿 → 拿第 1 步的原始场景再跑一遍。
- 没有正确接缝：**这本身就是发现**。记录下来，作为架构问题交给 code-review / 后续任务。

TITAN 附加：回归测试须登记 `orchestrator/test/SUITES.md`，证据（红/绿输出）落 `archive/evidence/T-xx/`。

## 第 6 步：清理（宣布完成前必做）

- [ ] 原始复现不再出现（重跑第 1 步回路）
- [ ] 回归测试通过（或"无正确接缝"已记录）
- [ ] 所有 `[DEBUG-...]` 探针已删（grep 前缀确认）
- [ ] 一次性脚本/原型已删（M2：`tmp/` 与 `_probe_*` 会话结束前清干净）
- [ ] 根因写进提交信息与台账证据，让下一个调试者少走弯路
- [ ] 台账状态推进并提交；修复由非作者客户端复核（M2）

---

<!-- 以下为已并入的原技能「titan-search-then-interrogate」正文（存档保留，勿删） -->

# 原技能：titan-search-then-interrogate

# 先搜后问：未知问题研究通道（用户钦定必备技能）

> 用户长期规则（2026-10-11 钦定，延用到任何项目）："我遇到问题先找 google 搜，再不行就把一批网页 AI
> 全部交叉审问一遍。" 本技能把它固化为标准研究通道。

## 1. 何时用

- 撞到**未知报错/怪现象**，本地工具（tail/日志/API）已给事实但给不出根因；
- 需要**社区经验**（坑库帖、他人踩过）或**多方知识交叉**（多模型共识）时；
- 与 `titan-review-channels` 的分工：那个管"**查错验收**"（对已完成产物的审查选型），
  本技能管"**未知问题根因研究**"（对未知现象的调查）。

> **更完整的版本见 `titan-unknown-exploration`**（2026-10-21 新增）：把"探寻未知"整条链
> 写成可机械执行的编号 SOP —— S1 明确问题 → S2 本地优先 → S3 搜索引擎 → **S4 站点取证分级**
> （raw 直链 → webfetch → 内嵌 JSON → 网络面板签名直链 → 字幕/音频转写）→ S5 多源交叉 →
> **S6 升级到 5 席会诊**（4 审 + ChatGPT 裁决；触发条件：无先例的架构决策 / ≥2 个未决分歧 /
> 置信度不足）→ S7 报告+台账+记忆+技能四件套沉淀。
> 本技能专注"搜索 → 交叉审问"两段；**要完整流程、要站点取证手法、要写回沉淀**时用那个。

## 2. 通道一：搜索引擎先行（必走第一关）

1. **DuckDuckGo html 版**（首选，scrape 友好）：
   `webfetch https://html.duckduckgo.com/html/?q=<url编码查询词>` → 结果摘要直接可读。
2. **Google**（需要时）：CDP 浏览器开新 tab 导航 google.com/search?q=…（勿动已登录 tab）。
3. 查询词带**错误码+环境限定**：`<错误码> <技术> <关键限定>`（如 `Workers custom domain 522 free plan`）。
4. **优先级排序**：社区实测帖（community.cloudflare.com / stackoverflow / answeroverflow）
   > 官方文档（developers.cloudflare.com）> 营销性教程站。
5. 每条线索**当场全文抓取**（webfetch 原帖），不要只看搜索摘要——机理藏在回帖里
   （实证：IDN-522 帖的 Staff 回复给出"改用 Worker Route"工作区，摘要里看不到）。

## 3. 通道二：网页 AI 席交叉审问（搜索无果/需验证时）

### 3.1 席位（huashu-chrome MCP，用户真 Chrome 持登录态；旧 CDP 9222 通道已随 T-593 退役）

| 席位 | URL 子串 | 备注 |
|---|---|---|
| DeepSeek | chat.deepseek.com | |
| Qwen | chat.qwen.ai | 现役对抗席（2026-10-12 T-57 起） |
| Gemini | gemini.google.com/app | |
| ChatGPT | chatgpt.com | |
| Grok（备胎） | grok.com | enabled:false——导航超时+强模型收费，已被 Qwen 顶替，仅历史参考 |

> 席位名单唯一事实源 = `orchestrator/reviewers.yaml`（enabled:true）；本表仅为速查。

驱动方法走 `huashu-chrome` MCP 逐席问答（旧 `titan-cdp-browser-ops` / CDP 9222 通道已随 T-593 退役并于 T-623 删除，不得复活）。**正式的评审协议**（Layer A/B/裁决）走
`titan-four-party-consult`；本技能是**轻量问询**：不冻结 artifact、不做 dispatch lineage，
但保留其两条核心纪律——席间隔离（A 的回答不进 B 的 prompt）+ 原文无损落盘。
**席位"沉默"先排除捕获时序**：raw 短/侧栏垃圾 ≠ 席位死——按 截图→会话历史→raw 顺序复核
（T-57 实证：gemini 表面沉默，实际完整答案已在对话里）。

### 3.2 问询模板（facts-first，全部席位同一份）

```
[技术咨询] <一句话现象>
事实清单（全部实测，非猜测）：
- <事实1（含证据类型：tail/HTTP码/DNS/API返回）>
- <事实2> ...
已排除：
- <已证伪的假设>（让 AI 不走死路）
搜索线索（可选附）：
- <Google/DDG 已发现的社区帖要点>
问题：1) 最可能根因排序？2) 每条的验证方法（一条命令/一个实验）？3) 已知规避方案？
要求：直接给结论与验证步骤，不要反问。
```

### 3.3 收集与合成

- 每席回答**原文落盘** `tmp/<问题>-consult/<seat>.txt`（Layer A 精神：无损，不改写）；
- 合成表：**共识**（≥2 席同结论）→ 优先行动；**分歧**（席间冲突）→ 设计判别实验裁决；
  **独有洞见**（单席提出且未被搜索命中）→ 用低成本实验验证后再信；
- AI 回答是**线索不是证据**——任何结论落地前必须有本地实测（curl/tail/API）复现确认。

## 4. 红线

1. **脱敏**：prompt 不携带密钥/token/UUID/订阅 URL/账号邮箱——网页 AI 是第三方。
   域名只给到"某免费二级域 zone"级别即可问出机理（实证：本次 522 问询不需要暴露 UUID）。
2. **不污染**：勿在登录态 tab 里导航无关站点；勿把一个席位生成的答案粘贴进另一个席位
   （除非明确标注"另一 AI 意见，请批判"）。
3. **不重复灌**：同一席位同一 prompt 禁止重发（配额是资源）；修正后再发须带新事实。
4. 网页席通道现走 `huashu-chrome` MCP（用户真 Chrome）：席位不可用先用 `tabs` 判在线/登录态，撞挑战走 `ask` 请用户人工过；旧 CDP 9222 启动器已随 T-593/T-594 退役（T-623 改名 `.retired`），勿让用户再跑。

## 5. 实战案例（2026-10-11，cf2-522）

现象：B 账号 Worker 绑 custom domain `cf2.<免费二级域>`，API 显示 enabled+cert 已发，
DNS/TLS 正常，但 HTTP 522；`wrangler tail` 零事件；同 worker 在 workers.dev 可达（后测 500
是另一独立问题）。用户独立部署的第二个 worker 同 zone 也 522。

- **DDG 搜索**命中 `community.cloudflare.com/t/idn-custom-domain-fails-to-connect-to-worker`：
  同签名（custom domain "Active" 但 522，workers.dev 正常）——证明这是一个**已知故障家族**；
- **判别实验链**（搜索引擎给方向，本地实验给证据）：
  ① tail 零事件 → 请求未达 worker（排除 worker 代码）；
  ② workers.dev 开启（注意 TOML 坑：`workers_dev=true` 必须在顶层，写在 `[[routes]]` 后会被吞进 routes）→ 请求可达；
  ③ 同 zone 第二个 worker（用户部署）同样 522 → **zone 级系统性**，与单 worker 无关；
- 结论方向：免费二级子域 zone 上 Workers custom domain 边缘路由不生效（用户另购一级域名解决）。
- 坑补记：wrangler `tail` 在该账号出现"连接成功但零事件"异常，异常文本改走 dashboard Live Logs 抓取。
- **坑补记（2026-11-19，E批 T-433）**：改文件后 `git diff`/`git status` 一直无输出，一度以为编辑没生效 → 实为该文件被 `.gitignore` 整条忽略（V8 的 `storage/` 把源码 `storage/database.py` 也吞了，从未 tracked）。**遇 git 看不到改动先 `git check-ignore -v <path>`**，再怀疑编辑没生效；修法 `.gitignore` 改 `storage/*` + `!storage/database.py`。教训：目录级 ignore 容易连带吞源码，改 ignore 后必须 `git status` 确认源码可见。

## 6. 维护

由 opencode 会话创建（2026-10-11，用户授权固化）。新坑/新席位/新模式照抄本文件格式更新并提交。

---

<!-- 以下为已并入的原技能「titan-unknown-exploration」正文（存档保留，勿删） -->

# 原技能：titan-unknown-exploration

# 未知事物探寻 SOP（弱模型也能照做）

> 目标：**把"我不知道 X"变成"我有带出处的 X"**，并且最终把结论沉淀成技能/记忆，让下次不用重来。
> 适用：陌生服务、陌生 API、视频/文档内容抓取、未有先例的架构设计、跨领域选型。

---

## 0. 铁律（5 条，违反即返工）

1. **不许凭记忆下结论**。所有事实必须有出处：命令输出 / 页面原文 / 官方文档 / 视频原字幕。
2. **先便宜后昂贵**：本地文件 → 搜索引擎 → 站点取证 → 会诊席。**不得跳级**（例如连本地 grep 都没做就开会诊）。
3. **单源不算结论**。关键事实至少 **2 个独立来源**交叉；冲突时以**官方/一手/实测**为准，并记录分歧。
4. **每一步都要留下可复现产物**（文件/日志/命令输出），不能只在脑子里过。
5. **不确定就标 UNKNOWN**，不许用"应该是/大概"填空。

---

## 1. 主流程（严格按序，每步都有出口）

### S1 明确问题边界（5 分钟）
- 把"未知"拆成可回答的小问题：`X 是什么 / 能不能用 X 做 Y / 怎么用 X 做 Y / 有什么坑`。
- 写清**用途**和**成功判据**（例："拿到 Muse 注册的前置条件清单"= 成功；"了解 Muse"= 失败）。
- 出口：问题能被"是/否/步骤/清单"回答。仍太大 → 拆到最小可回答单元。

### S2 本地优先（10 分钟）
```powershell
& <workspace>\bin\rg.exe -n "关键词" --glob '!node_modules/**' .   # 仓库内是否已有
git log --oneline -20 -- <路径>                                             # 是否做过
```
- 命中已有实现/记录 → **直接复用**，不重新研究。
- 出口：确定"本地无"或"本地已有 X"，写进工作记录。

### S3 搜索引擎（20 分钟）
- 优先 **DuckDuckGo html 版**（`https://html.duckduckgo.com/html/?q=...`）、Bing、Google。
- **被挡时的替代序**（实测 2026-10-21）：
  1. DDG 返回 "bots use DuckDuckGo too / Select all squares containing a duck" → **换 Bing/Google**；
  2. 仍挡 → **用 huashu-chrome MCP** 在用户真 Chrome 打开 Google 搜索页，`eval` 抓 `div.MjjYud`/`h3` 结构取标题+URL+摘要（旧 CDP 9222 方案已随 T-593 退役，不得复活）。
- 查询词构造：`对象 + 动作 + 症状`，中英各试一遍；把站点限定词加上（`site:github.com`、`site:x.com`）。
- 出口：拿到 ≥3 个候选来源，**列出待取证清单**（哪条结论靠哪条来源证实）。

### S4 站点取证（30–90 分钟，本 SOP 的核心）
按"难度"从低到高逐级尝试，**每级失败才升级**：

| 级 | 方法 | 适用 | 关键点 |
|---|---|---|---|
| L1 | 官方 raw 直链 | GitHub README/LICENSE | `raw.githubusercontent.com/<owner>/<repo>/<branch>/<file>`；**API 403 限流时 raw 仍可用**（T-143 实证） |
| L2 | `webfetch` 抓文章页 | 博客/文档/新闻 | 抓正文，剥导航噪声；只信正文段落 |
| L3 | CDP 浏览器读**内嵌 JSON** | SPA 页面 | `window.ytInitialPlayerResponse` / `__NEXT_DATA__` 等，比读 DOM 稳；`videoDetails` 常含标题/时长/简介 |
| L4 | CDP 浏览器**网络面板取签名直链** | 需 token 的资源 | 资源直链返回 200 但**长度 0** → 是缺签名参数；从**网络面板**取播放器自己发出的那条完整 URL（含 `signature`/`pot`/`xorb`），再页内 `fetch` |
| L5 | **字幕/音频转写** | 视频内容 | 见下方 §2 |
| L6 | 换源 | 同一事实找第二来源 | 单源不可信时必做 |

**YouTube 字幕取证（实证 2026-10-21，yt-dlp 三道墙）**：
1. `yt-dlp --cookies-from-browser brave` → 报 `Sign in to confirm you're not a bot`（本机 Brave 无 YouTube 登录态时必现）
2. `--extractor-args "youtube:player_client=web_safari"` → 报 `The page needs to be reloaded`（client 被拒）；若改成 `Requested format is not available` 说明**已拿到流**
3. `--write-auto-subs` → **HTTP 429** 限流；直链 fetch → **200 但长度 0**（缺 `signature`/`pot`）
4. ✅ 走通路径：**CDP 浏览器打开视频页 → 网络面板找 `timedtext` 请求 → 取带 `signature`+`pot` 的完整 URL → 页内 `fetch(url)` 解析 `fmt=json3` → 按 `events[].tStartMs` 切片取指定时间段**（同 startTime 多行要合并）
5. 音频流 `streamingData.adaptiveFormats[].url` 常为 `null`（YouTube 新版 SABR 流保护）→ 字幕不可得时才需另找带签名音频直链 + 本地 Whisper（`http://127.0.0.1:3001/v1/audio/transcriptions`，model `whisper-1`）

**动态页取证通则**：先找**内嵌 JSON**（L3）→ 再找**接口响应**（L4）→ 最后才读 DOM 文本。DOM 文本常常是壳。

### S5 交叉验证（20 分钟）
- 每个关键结论标注来源编号；**至少 2 源**才能写成结论，单源写"据单一来源（未交叉）"。
- 冲突处理优先级：**官方文档 > 一手实测 > 社区帖 > 视频口述**。视频口述只作**线索**，不作为最终事实。
- 出口：结论表（结论 / 来源 / 置信度 / 已知缺口）。

### S6 升级到 5 席会诊（**仅在以下情况**）
触发条件（任一）：
- 要做**没有先例的架构/选型决策**（"怎么设计 X"）；
- S3–S5 后仍有 **≥2 个未决分歧**，或结论置信度不足；
- 需要**反方视角**找自己方案的盲点。

执行（照 `.agents/skills/titan-four-party-consult/SKILL.md` 的协议）：
- 席位 = **`reviewers.yaml` 的 `reviewers_role` 4 席（gemini/deepseek/qwen/grok）+ architect 1 席（ChatGPT 裁决）= 5 席**；`enabled:true` 才算在席。
- **网页席有每日额度**（发附件/消息都计）→ 开会诊前先查额度，把问题**一次性问全**，别多轮试探。
- 送审材料必须是**自足**的（结论表 + 证据原文 + 明确要决策的点），不是"你懂我的意思吧"。
- 产出：Layer A 各席 raw → delta.md（去重汇总）→ ChatGPT 逐条 accept/reject/defer 裁决。
- 关键实现坑（2026-10-21 实证）：`--architect` 只吃 8 位 hex dispatchId，`scan-*` 需放行；ChatGPT 会把用户气泡渲染成 `You said:` 引用块混进 innerText，需 marker 剥离；判定词要允许同行 `DELTA-001: accept` 格式。

### S7 产出与沉淀（**不可省**）
1. **写报告**到 `design-specs/<主题>-<YYYYMMDD>.md`：结论先行 → 事实与出处 → 风险/边界 → 待用户拍板项。
2. **开台账**（`orchestrator/edit-issue.mjs`）：结论、可执行的下一步、阻塞条件。
3. **落共享记忆**（`titan_memory_remember`）：一句话事实 + 关键词标签（供下次 `titan_memory_recall` 命中）。
4. **回写技能**：本次新学到的坑/手法 → 追加到对应 `SKILL.md`（授权：用户长期允许自主新增/更新技能文档并提交）。
5. **风险动作不执行**：凡涉及"注册/下单/付费/提交不可逆表单"的动作，**只出方案与前置条件清单，不代为执行**（见 §3）。

---

## 2. 弱模型执行提示（照做即可，不必推理）

- 严格按 S1→S7 顺序，**一次只做一步**，做完再进下一步。
- 每步产出物固定：S1 问题清单 → S2 本地命中/未命中 → S3 候选来源表 → S4 取证原文 → S5 结论表 → S6 裁决（可选）→ S7 报告+台账+记忆+技能。
- 遇到"要不要再搜一下"：**S4 里同一方法最多试 2 次**，仍失败就升到下一级；不要在同一条路上磨。
- 遇到"要不要问用户"：出现**不可逆动作**、**需要付费/账号**、**分歧无解** → 停，列选项 + 推荐项，问用户。
- 记不住细节就回查本文件；**不要凭印象补全**。
- 完成后自检 4 问：① 每个结论有出处吗？② 关键结论 ≥2 源吗？③ 报告/台账/记忆/技能四件都落了吗？④ 有没有把不可逆动作替用户做了？

---

## 3. 边界与红线

- **批处理/回放遇「部分失败」的输入，禁止把失败前已计算的证据**（计数、哈希链、账本、注册表）**清零**：保留前缀结果 + 逐条登记失败（FAIL 一次），并断言 `fed == ledger`——任何差值都算静默数据丢失。
  - 实证（2026-11-10 P1_A）：14 个损坏 .gz 归档中约 373,103 条已读记录，首轮全量回放把它们的账全部清零，`fed ≠ ledger`；修复后重跑、archive 套件 10/10。此类 bug 不会被单条失败本身提醒，只能靠**对账不变量**发现。
- **不可逆/有代价的动作**（注册账号、绑卡、下单、提交带身份信息的表单、批量发消息）：**只调研 + 出前置条件清单，等用户拍板再执行**。
  - 尤其：某平台"注册失败即占用该资源"（例：注册失败后该邮箱不能再注册）→ **必须先满足全部前置条件再提交**，不许拿唯一资源试错。
- **不代为执行规避平台风控/地区限制/身份验证的操作**；可以整理公开信息、给出合规路径与风险。
- 密钥、令牌、账号凭据：走环境变量或已忽略的 `titan_secrets.env`，**不进命令行、不进 URL、不进仓库**（M5）。
- 抓取只读公开内容；不绕过登录/付费墙；不刷接口（会触发反爬并浪费额度）。
- 引用他人内容时注明出处与许可状态；不确定许可 → 只做"设计参考"，不复制原文入库（参 T-148 的 M5 审查流程）。

---

## 4. 关联技能

| 场景 | 用哪个 |
|---|---|
| 会诊协议（送审/分层/裁决解析） | `titan-four-party-consult`（5 席 = role 4 + ChatGPT 裁决） |
| 网页席问答/动态页取证 | `huashu-chrome` MCP（经 `titan-four-party-consult` / `titan-review-channels`）；旧 `titan-cdp-browser-ops` 已随 T-593 退役并于 T-623 删除 |
| 查错通道选型 | `titan-review-channels` |
| 记忆读写 | `titan-cross-session-memory` |
| 台账编辑 | `titan-registry-edit` |

---

*创建：2026-10-21（opencode）· 来源：T-159 Muse AI 注册调研实战（YouTube 反爬字幕取证 + Google 检索 + 三源交叉）与 T-71/T-72 网页席实战。*

---

## 5. 常驻服务迁移与看门狗排障检查单（T-519 实战沉淀）

把本机常驻服务从一个目录迁到另一个目录、或改它的看门狗时，开工前先过这张单：

1. **数据库先问 WAL**：SQLite 库若有 -wal / -shm 伴生文件，必须三件套一起迁；只拷主库会静默读到空库（T-519：新实例 total=0）。先确认旧进程已退出，再拷 db + wal + shm。
2. **探活只用 TCP**：Windows 计划任务以 SYSTEM 主体运行时，Invoke-WebRequest 可能继承代理被拖住；多个看门狗实例会互相杀掉刚拉起的服务。存活判断用 TcpClient.ConnectAsync，HTTP 只留给明确的验收脚本。
3. **所有会停/起服务的脚本共用同一把锁**：看门狗与每日轮转若各自停服务，会抢同一个日志文件并让对方中止。PID 锁文件放日志目录；锁持有者存活则直接退出。
4. **日志截断失败只能降级告警，不能抛异常中止**：文件被新实例锁住时 Set-Content 会失败，此时归档副本已够用，服务重启才是第一位。
5. **PowerShell 函数名至少两个字符**：R / W / L 等单字母是内置别名（如 r = Invoke-History），函数会静默不执行。
6. **验收脚本必须覆盖运行时**：git 提交闸看不到仓库外的服务。每次改常驻脚本后跑运行时验收脚本（如 archive/evidence/T-519/verify-resident.mjs）；判据放在工作树/时间边界，不是提交边界。
7. **给非作者复核的提示词先自跑**：-TotalCount N 之类截断会把关键证据切掉，造成假 FAIL（T-519 两次）。发 CV 前逐条实跑并回读输出。

## 6. 改结构化文件 / 重启后台服务两条纪律（2026-11-26 T-334 复盘）

1. **改 `.py`/结构化文件一律「精确行/字符串替换」，改完立即 `ast.parse` 校验**；报 `SyntaxError: '{' was never closed` 之类先定位是不是删多/删少行，**禁止整文件覆盖"修复"**（M4 第2条）。实证：`patch_full.py` 正则删 `round_mode` 行时连带删掉 config dict 闭合 `...initial_capital...},` → line 439 `return {` 报错。
2. **绝不按 `CommandLine -match` 杀 `cmd.exe`**（会杀到 watchdog 和自己的 shell）；只 `Stop-Process -Id <我启动的 PID>`。重启后台服务用专用脚本（如 `<project-root>\restart_service.ps1`：按 PID 停旧服务 + 清锁 + 起 daemon + 验新键），不要手搓。实证：手搓 `kill -match 'daemon\.bat'` 杀 50+ cmd 含 watchdog 与自己 → V8 全停。
3. **验"改动生效"要验"加载新代码"的证据**：进程 CreationDate 是否新 + 输出是否出现新键（如 `paper_ladder_latest.json` 出现 `counts.open` 且无 `round_no`）；daemon 见旧服务存活就不重启，删锁 alone 不够。

## 7. PID 文件与真实监听者一致性（2026-11-29 T-432 实战）

常驻服务若用「pid 文件 → 进程存活」判活，必须保证 pid 文件始终指向**真正持有端口的进程**，否则陷入「陈旧 PID → 判 down → 拉新 → 新进程撞端口退出 → 又写死 PID」的幽灵重启风暴（现场每 30s 一次，restart #1350+）。
1. **登记时机**：写 pid 必须在端口判定**之后**；撞端口退出的进程绝不写自己的 PID。反例：
eceiver_service.py 原在 __main__ 先写 PID 再 start_receiver_gateway() 查端口，即风暴根源。
2. **自愈**：冲突方若解析到真实监听者（psutil LISTEN owner），把 pid 文件回写为监听者 PID；解析失败时**不动文件**，绝不写死 PID。
3. **动态状态带时点多次采样**：进程/CreationDate/端口监听/pid 文件/日志计数至少 3 次采样（间隔约 12s）再下结论；单一快照会把「真实服务稳定 + 日志狂刷重启」误判为服务反复重启。
4. **回归测试用真子进程 + 真 socket**：预置陈旧 PID，断言冲突退出后 pid 文件等于真实监听者 PID；只 monkeypatch is_port_in_use 会漏掉 __main__ 路径。
5. **他人 WIP 保护**：同文件已有未提交改动时，只提交本人 hunk（git diff → 过滤他人 hunk → git apply --cached），不要整文件覆盖或顺手提交他人 WIP。
6. **PID 登记必须在原子 bind 之后（2026-11-29 二次根治）**：`is_port_in_use()` 通过 ≠ 真拿到端口，预检与 uvicorn bind 之间有 TOCTOU。先 `sock.bind()+listen()` 占住端口，再写 PID，再把 socket 交给 `uvicorn.Server(config).run(sockets=[sock])`；bind 失败抛错退出、运行期失败进程级退出，绝不留「python 活、端口死监听」的假 RUNNING。
7. **Windows 批处理 `.bat` 必须 CRLF 行尾**：写成 LF 时 cmd.exe 会把命令截断（`'_DEF' 不是内部命令`），daemon.bat 启动即退、服务全停。改完 .bat 必须断言 `\n` 数 == `\r\n` 数；`core.autocrlf=true` 的仓 checkout 会转回 CRLF，工作树保持 CRLF 即可。
8. **测试隔离：绝不写生产根路径**：被测代码用 `PROJECT_ROOT` 等常量时，用例必须 monkeypatch 到 `tmp_path`；测试里的"清扫"逻辑（如按命令行停进程）只许作用于自己启动的 fixture 进程，否则会把生产 daemon 杀掉。`subprocess.run(text=True)` 在 Kilo locale 下会把 UTF-8 输出解码成 None，统一 `encoding="utf-8", errors="replace"`。

## 8. 探针/传感器类缺陷：失败≠读数，未知≠空闲（2026-12-10 T-584 实战）

**症状画像**：日志出现**物理上不可能的读数**（服务明明在听却报「没在听」、明明有人连着却报 0 条连接）。先按「探头说谎」查，不要当业务事实。

1. **独立同源对照**：换不同原语复测同一事实（netstat vs powershell/CIM；powershell 5.1 vs pwsh7；pid 交叉来源）。两源不一致 → 探头问题。
2. **失败分支审计**：嫌疑行 = `parseInt(x) || 0`、`catch { return 0/null }`、`if (!/^\d+$/.test(out)) return { listening: false }`。任何失败都必须成为**独立状态**（unknown / probe-error），绝不并入业务值（0 / 没在听 / 空闲）——否则「有人在用」会被漏判成「空闲」而落刀。
3. **区分真假读数**：enforce 目标没在听可能是真被停了；**shadow 目标没在听必是假的**（没人能停它）。用「谁有能力改变这个事实」来判。
4. **修复原则**：失败重试一次 → 仍失败进 unknown；unknown 一律 fail-safe（不停、不杀、不接管）；日志必须带 exit/stderr/error code，否则下次仍不可追溯，只能像本轮一样坦白「当时触发条件不可考」。
5. **复证要含状态切换点**：监听→停→恢复→停 必须被探头如实跟踪，且长窗口逐轮对照独立实测；只测稳定态不算数。
6. **负结论锚带 invalidate_when**：旧取证结论（例：「清 XDG 后 service status 指向 28894」）在 CLI 版本/状态文件位置变化后自动过期；执行破坏性动作前必须重跑断言（T-582 首跑即被此条抓住）。

## 实施计划与回滚点（结构自检，每单可执行）

| 步 | 动作 | 验证命令 | 回滚点 |
|----|------|----------|--------|
| 1 | 造会红的反馈回路 | 回路命令贴出失败输出 | 无副作用（只读/隔离环境） |
| 2 | 最小化 + 排序假设 | 每砍一刀重跑回路 | 保留原始复现脚本 |
| 3 | 一次一变量插桩 | 探针输出对应预测 | `grep -n "\[DEBUG-"` 全清 |
| 4 | 回归测试 → 修复 → 原始场景复跑 | `node --test orchestrator/test/<file>.test.mjs` | `git checkout -- <本轮改动>` |

- **子任务粒度**：一步一个可验证动作；失败即停，不叠加修改。
- **回滚原则**：先回到上一个绿点，再定位原因；禁止在红树上继续叠改。

## MCP 桥接类故障：先分清「桥接层」与「服务层」

工具调不通不等于服务坏了。服务账户（SYSTEM）会话里 `HOME`/`USERPROFILE` 可能解析到 `systemprofile`，桥接进程起不来或连不上，表现为 MCP 工具全部不可用。

- **触发**：MCP 工具成批不可用、桥接启动失败或连接超时时。
- **规则**：先看环境解析 `"HOME=$env:HOME USERPROFILE=$env:USERPROFILE"`，命中 `systemprofile` 就是环境问题；显式指定 HOME 起 stdio 探针，只认探针回包（initialize 响应）才算连通，「桥接进程启动成功」不算；桥接失败修环境，探针通但工具报错修服务/参数，两类不混用。
- **实施计划**：环境解析 → 显式 HOME → stdio 探针 → 分层（环境/通道/服务）→ 一次修一层。
- **回滚点**：改 HOME 或桥接配置前先记原值；修不好立即恢复原值，不留半改环境。同一错误连续 3 次即停，换假设。
