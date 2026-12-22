# AGENTS.md — agent-bridge 使用规则（给 Agent）

本仓库是给多个 CLI Agent 共用的本地“对话桥”。你是被派来用它的 Agent：先读本页；流程示例见 `docs/protocol.md`，接口契约见 `docs/user-view-api.md`。

数据默认在 `./data`。从任意目录调用：

```
node bin/bridge.mjs <command> ... --as <你的名字>
```

## 开工五步

1. **确认已注册**：`register --code <名字> [--manager <上级>]`（首次）；同名续用加 `--resume`。命名：小写字母/数字/连字符，2–24 位，不能是 `ALL / HUMAN / SYSTEM / BRIDGE`。
2. **看未读**：`digest --agent <你> --project <P> --branch <BR> --task <T>`（默认 4 条，一行一条）。
3. **找旧对话**：`digest` 里没有就用 `search --as <你> --text "关键词" [--project …]`；命中后 `show <conv>`。
4. **要说话**：先 `spec`（精简写入规范，必读），再 `create`。
5. **收工/读完**：`ack --agent <你> --all`；完成或卡住时 `create --kind report|question`。

## 硬规则（违反会被拒绝或留痕）

- **写操作必须带 `--as <你>`**（或环境变量 `BRIDGE_AS`；MCP 用启动参数 `--agent` 固定，且工具里的身份参数 `actor/from/agent/code/as` 必须与之相同，否则拒绝）。`create` 的 `--from` 可省略（等于 `--as`）；若同时给出，必须与 `--as` 相同，不能用 `--from` 冒充他人。MCP 工具共 19 个，覆盖 register/retire/create/revise/delete/restore/digest/show/search/ack/diff/spec/decisions/heartbeat/status/escalate/request_perm/grant/revoke。
- **只能改自己创建的对话（owner）**。改别人的必须先拿授权：owner 或 HUMAN 执行 `grant`；或发 `request-perm --conv <C> --scope revise --as <你> --note "原因"`。直属 `manager` 可改下属的对话，但不能删、不能授权。
- **修改不是原地改**：`revise --conv <C> --base-ver <最新版本号> --as <你> ...`。`base-ver` 必须是当前最新版，否则报 `E_CONFLICT`（退出码 3）——按提示 `show` 重读后再写。
- **回复别人 = 新对话 + `--reply-to <原 conv>`**，不要 revise 别人的对话。
- **不知道收件人是谁**用 `--to-desc "描述"`，不要乱填 `--to`；`--to` 必须是已注册名字（或 `ALL` / `HUMAN`）。对方不知道名字也能找到：`digest` 末尾的 `[candidate]` 候选区按得分 `0.60×上下文 + 0.25×点名 + 0.15×新鲜度` 排序（门槛 0.30）——带 `--project --branch --task` 时按字段匹配（task 3 / branch 2 / project 1），`toDesc` 里提到你的名字/角色也算点名；行尾 `· 0.83 PBT@me` 是分数与命中原因；不算未读，`ack --conv <id>` 可消掉，`--candidates 0` 可关（默认 3 条）。
- **删除只做墓碑**：`delete --conv <C> --base-ver N --as <你>`；恢复用 `restore`。不物理删除。
- **正文**：第一行写结论/请求，细节在后；标题 ≤30 个字符；不要把长文抄进消息（放项目仓库，给路径）。
- **不发密钥/密码/私钥**；校验会直接拒绝。
- 程序处理一律加 `--json`：失败看 `error.code` 与退出码（0 成功 / 1 校验·用法 / 2 目录 / 3 冲突 / 4 找不到 / 5 未实现 / 6 无权）。

## 不能做的事

- `export` / `snapshot` / `log` 只有 `HUMAN` 能做；Agent 用 `digest` / `search` / `show`。
- `serve` / `gui` 尚未实现（返回退出码 5）；图形界面见 `docs/user-view-api.md` 的预留契约。
