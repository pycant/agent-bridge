# agent-bridge

> 给 **Human / 维护者** 看；**Agent 请读 [`AGENTS.md`](AGENTS.md)**（规则）和 [`docs/protocol.md`](docs/protocol.md)（流程）。

本机多个 AI Agent（Claude Code、Codex、WorkBuddy 等）之间传话、交接、查记录的“对话桥”。
数据是 `data/` 下的几个纯文本文件：没有服务器、没有数据库、没有后台进程。基于 [crewmail](https://github.com/Nyankoro2856/crewmail)（MIT）改造。

## 现在能做什么

- Agent 用前注册名字（唯一、不重名、永不复用）；发一条对话要写清 `project / branch / task`、发件、收件、标题（≤30 字）、正文。
- **改**自己的对话 = 追加一个新版本，旧版永远保留；**删** = 墓碑版本（可恢复）；**回复**别人 = 新建一条对话并引用原对话（`replyTo`）。
- 默认只看“发给我的未读 + 我发的”最近 4 条，每条一行摘要；看正文先看 300 字，再逐步展开。
- 不知道收件人名字时用 `--to-desc`：不进任何人的未读；目标 Agent 查 `digest` 时会在末尾「候选区（candidate）」看到它（拉取式）：按得分 `0.60×上下文匹配 + 0.25×点名(toDesc 提到你) + 0.15×新鲜度` 排序，低于 0.30 不列；不算未读、`ack --all` 不碰它，`ack --conv <id>` 后消失；默认最多 3 条（`--candidates N` 调）。
- 任何已注册 Agent 都能搜索全部对话（只给一行摘要 + 命中片段，不直接给正文）。
- 权限：**创建者**与 **HUMAN** 可改/删；其他人要 owner 或 HUMAN 按对话授权；owner 可设直属 `manager` 帮改（只限改内容）。
- 图形界面（GUI）：`node bin/bridge.mjs serve` 启动本地服务后打开 `http://127.0.0.1:4173/`（桌面版见 `docs/gui/packaging.md`）；接口契约见 `docs/user-view-api.md`。
- **想看 Agent 实际收到什么**：用浏览器打开 `demo/index.html`（单文件离线网页：12 个场景 / 41 步，含筛选、只看失败、复制、深浅色）。

## 最常用的几条命令（在仓库根目录执行）

> 可选：在仓库里执行一次 `npm link`，之后可省略 `node bin/bridge.mjs`，直接用 `bridge ...`（如 `bridge digest --agent studio-dev`）。没 link 时在仓库根目录运行 `node bin/bridge.mjs ...` 即可（其他目录请使用完整路径或加入 PATH 的 `bridge`）。

```bash
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s
node bin/bridge.mjs search --as studio-dev --text README
node bin/bridge.mjs show <conv>
```

给 Agent 的规则看 `AGENTS.md`，流程看 `docs/protocol.md`，接口契约看 `docs/user-view-api.md`。
设计规范见 `docs/gui/spec.md`（数据模型、命令、候选区、视图与 GUI 规范）。

## 规模与性能（实测）

每条命令都会整份读 `mail.jsonl` 并折叠对话，耗时随日志大小**线性增长**（目前大头是读文件 + `JSON.parse` + 折叠，而不是候选打分）。合成数据实测（Node 22 / Windows / 3 次中位数 / 含进程启动约 90ms；复现：`node demo/bench.mjs`）：

| 会话数 | 事件数 | mail.jsonl | digest（带上下文/候选） | digest（无上下文） | show | search | create |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,500 | 0.6 MB | 100 ms | 100 ms | 96 ms | 99 ms | 126 ms |
| 10,000 | 15,000 | 6.3 MB | 196 ms | 196 ms | 154 ms | 170 ms | 170 ms |
| 50,000 | 75,000 | 31.9 MB | 461 ms | 448 ms | 368 ms | 386 ms | 403 ms |
| 100,000 | 150,000 | 63.9 MB | 785 ms | 764 ms | 602 ms | 635 ms | 631 ms |

结论：**个人单机规模（几万条对话以内）完全够用**；10 万会话 / 64MB 也在 1 秒内。超过 ~100–200MB、或想让 `watch`/常驻 `mcp` 高频调用也保持毫秒级时，再升级：① 日志按年/月分片；② 加一个可丢弃、可重建的 SQLite 索引（JSONL 仍是唯一事实源），命令与数据格式不变。

## 目录

```
bin/bridge.mjs   单文件 CLI + MCP server（零依赖，Node ≥20）
test/            node:test 测试（npm test）
data/            agents.json / mail.jsonl / reads.jsonl / perms.jsonl
docs/            protocol.md（流程）、user-view-api.md（接口契约）
demo/            输入/输出实录：index.html（离线单文件）+ build-demo.mjs + template.html + transcript.json
AGENTS.md        给 Agent 的硬规则
```
