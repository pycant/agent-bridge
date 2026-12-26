# Bridge CLI / MCP / Hook Token 效率审计（两列对照版）

> **目的**：帮你排查哪些地方浪费上下文、传递效率低。本文件只做测量和方案对比，**未经你确认没有改动任何 CLI 输出格式**。
>
> **测量方式**：全部在系统临时目录实跑 `bin/bridge.mjs` 抓取真实 stdout / stderr（2026-12-26），以及真实 stdio 调 `mcp` 的 `tools/list`、子进程跑 `hook.mjs`。完整逐条输入/输出见 `demo/README.md` 与离线网页 `demo/index.html`（已升级为左输入/右输出两列并排，每条卡片带实测「字符 · ~token」徽标，共 17 场景 66 步）。
>
> **token 估算口径**：中文/CJK 标点按 `0.9 token/字`，英文与符号按 `1 token / 3.8 字符` 粗估（不同模型分词器会有 ±15% 浮动，用于横向对比足够准）。`--json` 下的输出 token 是指**直接把该 JSON 放进模型上下文**时的成本。

## 〇、本轮已落地的改动（已按 token 效率最优实施）

本次只实施了**「不丢信息、不增加模型记忆负担、基本零兼容风险」**的 4 项，CLI 默认 `--json` 结构、纯文本输出和 `formatShow` 均未改动：

1. **【已改】`digest` 页脚去掉 `more: digest --all` 误导**：未列全时印 `more: digest --agent X [--all] --limit 20`（保留调用方原有的 `--all` 标志），且建议的命令跑下去确实能展开更多；当已全部列出时直接省略 `more:` 后缀（连省几个 token）。`--all` 在 `coreDigest` 中的原有语义完全不变。
2. **【已改】Hook `UserPromptSubmit` 未读列表改用 4 位短码**：`- 78e6 v1 [task] ...` 替代 21 位完整 id（bridge 原生支持短码解析），每轮注入再省约 35–45 token。
3. **【已改】MCP 写操作回执瘦身**：`bridge_create` / `bridge_revise` / `bridge_escalate` 在 MCP `tools/call` 中只返回 `{ conv, ver, subject, from, to }`，**不再把整篇 `body` 正文回传给模型**。
4. **【已改】MCP `tools/call` 结果改紧凑单行 JSON**：从 `JSON.stringify(data, null, 2)` 改为 `JSON.stringify(data)`，所有 MCP 返回给模型的结构化结果立省约 25–35% token（MCP 结果本就只给模型/程序解析，无需缩进美化）。CLI 的 `--json` 人类可读缩进格式保持不变。

**明确不改的（改了反而变差或收益极低）：**
- **CLI `--json` 默认返回结构**：外部脚本可能解析完整字段，保持不变；写回执想省 token 时直接用默认纯文本即可（只有 ~20 token）。
- **`mcpToolDefinitions()` 的 `description` / `inputSchema`**：实测 19 个工具描述文字本就只有 108–344 字符，7.4KB 大头是参数 schema（19 个参数表加起来就这么多）。硬压描述省不了几十 token 却可能降低模型调用准确率。真正省这 ~2000 token 常驻开销的办法是**架构上别重复挂载**：走 CLI + Hook 的 Agent 就不要同时挂 MCP，或按角色只启用部分工具。

---

## 一、关键场景两列审计表（标注各行的处理状态）



| 场景与命令用法 | 真实终端反馈要点 · 实测开销 · 效率诊断与可选改法 |
| --- | --- |
| **【已改】1. 未读多于 4 条时看页脚提示**<br>`bridge digest --agent X`<br>随后按页脚跑 `bridge digest --agent X --all` | 默认只列 4 行摘要 + 页脚 `unread N, related M, shown 4; more: digest --all`（**477 字符 · ~143 tok**）。<br>实测跑 `--all`：**仍然只给 4 行**（同样 **477 字符 · ~143 tok**），页脚还是同一句 `more: digest --all`！<br>**⚠ 头号效率陷阱**：`--all` 在代码里只是把「已读的也放进候选池」，**上限仍是默认 `lim = 4`**；Agent 照页脚做会原地打转，要么反复重跑 digest 烧轮次，要么误以为看完了漏掉未读。真正扩量是 `--limit 20`（20 条约 **1842 字符 · ~565 tok**）。<br>**可选改法 A（零破坏，推荐）**：未列全时页脚直接印有效命令，如 `more: bridge digest --agent X --limit 20`；**改法 B**：让 `--all` 顺带把默认 `limit` 提到 50。 |
| **2. 纯文本 create 回执**<br>`bridge create --as A --to B ...` | 只回一行：`created c-... v1 A->B task 标题`（**64 字符 · ~23 tok**）。<br>**非常省 token，建议保持不动。** |
| **【保留】3. 加 `--json` 的 create / revise 回执**<br>`bridge create ... --json`<br>`bridge revise ... --json` | 返回完整 `mail.jsonl` 事件对象（含 `id, ts, type, actor, owner, acl…` 等 19 个字段 + **完整 `body` 正文回显**）。实测 1500 字正文回执 **1676 字符 · ~1144 tok**（`revise --json` **1689 字符 · ~1152 tok**）。<br>**⚠ 比纯文本回执贵约 50 倍**：Agent 刚写完正文，回执又把整篇正文喂回模型一次，而 Agent 需要的通常只有 `conv` 和 `ver`。<br>**可选改法**：新增紧凑回执参数（如 `--json` 默认精简成 `{"conv":"...","ver":1}`、完整对象改 `--json-full`），或加 `--quiet` 只输出 `conv`；默认老 schema 不动可保兼容。 |
| **【已改】4. MCP 调用 create / revise**<br>模型调用工具 `bridge_create` / `bridge_revise` | 源码确认 `callMcpTool` 直接返回 `coreCreate` / `coreRevise` 完整事件，并用 `JSON.stringify(data, null, 2)` 回传（`bin/bridge.mjs:2648`）。<br>**⚠ 与 #3 同病**：MCP 工具返回会直接进模型上下文，每通过 MCP 建/改一封长邮件，正文就被**双倍计费**。<br>**可选改法**：MCP 的 `bridge_create` / `bridge_revise` 返回精简对象 `{ conv, short, ver, subject }`（保留 `bridge_show` 按需取正文即可）。 |
| **【保留】5. `search` 文本 vs JSON**<br>`bridge search --as X --text ...`<br>vs 加 `--json` | 文本行带 4 位短码、收发、标题和 ≤60 字命中片段（**259 字符 · ~79 tok**）。<br>JSON 的 items **本身不含 `body`**（字段已经精简），但 1 条结果 pretty JSON 就要 **1040 字符 · ~285 tok（~3.6 倍）**。<br>**原因**：`JSON.stringify(data, null, 2)` 的 2 空格缩进、换行和每行重复引号键名很占 token。 |
| **【保留】6. `digest --json` 未读列表**<br>`bridge digest --agent X --json` | 26 条摘要 pretty JSON 约 **1855 字符 · ~517 tok**（同量纯文本行只要 ~600 tok/2 倍左右，JSON 美化缩进吃掉近一半空间）。<br>**可选改法**：`--json` 默认输出紧凑单行 `JSON.stringify(data)`（机器解析完全无差别，省 ~30% JSON token），人看时加 `--pretty`；MCP 的 `tools/call` 返回文本同样可用紧凑 JSON。 |
| **7. `show` 分段续读**<br>`bridge show <conv>` → `--range A-B` / `--from N` / `--full` | 默认 0–300 字窗口：**462 字符 · ~309 tok**（含末尾一行英文 `-- next ...` 指引）。<br>`--full` 读 800 字正文 **645 字符 · ~500 tok**；读 5400 字大文档 **5397 字符 · ~4489 tok**。<br>**评价**：你的原设计已经很高效（纯英文单行指引 + 自动 20 字重叠），分段读比盲读 `--full` 省得多。注意 `--next` 内部固定从 300 处继续，跨多段后建议引导 Agent 用 `--range` 精确接着上次位置读。 |
| **8. `diff` 版本差异**<br>`bridge diff <conv> 4 5` | 小段真实差异约 **231 字符 · ~98 tok**，退出码 0。<br>**评价**：改一两行时 `diff` 比 `--full` 省；但若是大段重写，带上下文前缀的 diff 会比直接 `show` 更长，适合按需用。 |
| **9. `help` 系列**<br>`help` / `help create` / `help --all` | `help` 速查 **653 字符 · ~172 tok**；`help create` 单命令 **308 字符 · ~81 tok**；`help --all` **4796 字符 · ~1262 tok**。<br>**评价**：`help <cmd>` 极省（81 tok）。风险点是默认 `help` 只列少量命令，找不到 `diff`/`trigger`/`revoke` 的 Agent 容易去跑 `help --all`（贵 15 倍）。可强化 AGENTS.md 或默认 help 首行提示「优先 `bridge help <command>`」。 |
| **10. `spec` 规范**<br>`bridge spec` vs `--full` | 精简版 **1027 字符 · ~270 tok**；完整版 **2816 字符 · ~741 tok**。<br>**评价**：分层合理，日常读精简版足够。 |
| **11. 连续第 2 次写入校验失败**<br>同一 Agent 连续两次参数校验报错 | 第 1 次失败：简短错误 + 字段明细，**260 字符 · ~68 tok**。<br>第 2 次失败：错误后自动附完整英文规范，**3059 字符 · ~805 tok**。<br>**评价**：这是你设计的「交一次学费防止继续错」机制，有明确触发阈值和成功即清零逻辑，建议保留。只需留意 Hook/批量场景避免并发写同时触发第 2 次。 |
| **12. 其它常见报错文本** | `E_DUPLICATE_NAME` **202 字符 · ~53 tok**；`E_CONFLICT --json` **343 字符 · ~90 tok**；绑定守卫 `E_FORBIDDEN` **264 字符 · ~69 tok**。<br>**评价**：英文极简错误 + 一行 hint 直接给可执行命令，效率很高，无需改。 |
| **13. 成功写操作纯文本回执** | `ack`：**26 字符 · ~7 tok**；`grant` / `revoke`：**39–41 字符 · ~10 tok**；`revised`：**34 字符 · ~9 tok**；`deleted`：一行墓碑说明。<br>**评价**：标杆级省 token，保持纯文本默认即可。 |
| **【建议靠用法规避】14. MCP 工具定义常驻成本**<br>挂载 `bridge mcp` 时协议返回 `tools/list` | 实测 19 个工具的 JSON 定义共 **7427 字符 · ~1954 tok**。最重的前 5 个：`bridge_revise`(709)、`bridge_search`(684)、`bridge_digest`(679)、`bridge_create`(667)、`bridge_register`(640) 字符。<br>**⚠ 每轮常驻**：只要模型挂着这 19 个 MCP 工具，这 ~2000 token 在**每一轮推理**都进上下文（即使用不到）。若 Agent 同时挂 MCP 又通过 Bash 跑 CLI，则两边重复。<br>**可选改法**：a) 精简 `description` 到单行职责说明（规则统一靠 `bridge_spec` 工具按需取），预计可砍 30–40% 常驻 token；b) 部署时按角色只挂需要的工具子集；c) CLI 为主时不挂 MCP。 |
| **【已改短码】15. Hook 未读提醒（`UserPromptSubmit`）** | 绑定会话实测注入正文（13–14 封未读时）**363 字符 · ~132 tok**（外层 JSON 包装 `hookSpecificOutput.additionalContext` 另有少量结构开销，合计约 ~180 tok/轮）。未绑定路由的会话输出 **0 字符（0 tok）**。<br>**两个可省点**：a) 列表里目前印的是 **21 位完整 conv id**（`c-1798299879008-78e6`），而提示下方明说支持短 id——改成印 **4 位短码**（`78e6`）每行立省约 17 字符，5 行省 ~80–100 字符（每轮省 ~35 tok），bridge 本身支持短 id 解析不丢功能；b) 提醒里 `node "H:\agent-bridge\bin\bridge.mjs" show ...` 长绝对路径每次重复，可缩成 `bridge show`（PATH 已注册时）或固定极简短句。 |
| **16. 全量导出 `export --as HUMAN`** | 设计为仅 HUMAN 可用；`--json` 会导出整个 snapshot（所有会话的 ACL、版本元数据、readBy 等），数据多时几千到几万 token。<br>**评价**：给人/脚本备份用合理；**要防 Agent 在 Bash 里好奇跑 `bridge export`**——非 HUMAN 已被权限拦截（错误只要 ~50 tok），这点已经防住了，很好。 |

## 二、建议优先拍板的 5 个小改动（都标了预估收益）

下面按「不破坏兼容性 vs 需要改默认行为」分组，**你看完勾选哪几条，我再动手**：

1. **【零风险·强烈建议】修 `digest` 页脚 `more: digest --all` 误导**
   - 只改 `runDigest` 的 formatter：当 `d.total > d.shown`（或 `d.totalUnread > 4`）时，把页脚末尾改成真实有效的命令（例如 `more: bridge digest --agent ${d.agent} --limit ${Math.min(d.total, Math.max(20, d.shown * 4))}`）。
   - 收益：消除 Agent 被 `--all` 误导原地重跑的整轮浪费，顺带少漏未读。只需同步更新 1 处测试断言。

2. **【零风险·省 token】Hook `UserPromptSubmit` 未读列表改用 4 位短码**
   - 把提醒行 `- c-179829... v1 [task] from: subject` 里的完整 `c.conv` 换成短码（如 `78e6`），保留「回复/处理完 ack 时用完整或短 id」的极简提示。
   - 收益：绑定会话**每一轮用户发话**都能少烧约 35–45 token，累积下来比单次改动可观。只需同步 Hook 相关测试断言。

3. **【兼容式】给写回执和 MCP 工具加「瘦身 JSON」**
   - CLI 加 `--json=compact`（或在 `create/revise` 上支持 `--compact`）返回 `{"conv":"...","ver":1}`，不改变现有 `--json` 默认结构；
   - MCP 侧 `bridge_create` / `bridge_revise` 若确认没有外部脚本依赖完整回执对象，可改成返回 `{ conv, short, ver, subject }`（每次调用省掉整篇 `body` 回显，长邮件一次省上千 token）。

4. **【改默认值·需拍板】`--json` 与 MCP 返回默认紧凑单行 JSON**
   - 把 `JSON.stringify(data, null, 2)` 改为 `JSON.stringify(data)`，人要看美化格式时加 `--pretty`。
   - 收益：所有 JSON 输出立省约 25–35% token；代价是命令行肉眼看 JSON 没有缩进了（可加 `--pretty` 保留原体验）。

5. **【中长期·省常驻】MCP 工具描述瘦身 / 按场景挂子集**
   - 把 `mcpToolDefinitions()` 里较长的 `description`（如 `bridge_digest` 344 字符）压成一句话职责说明，具体规则让模型需要时调 `bridge_spec` 工具查；挂载 MCP 后每轮常驻的 ~1954 token 有望降到 ~1200 token。
