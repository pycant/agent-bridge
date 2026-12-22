# AGENTS.md — agent-bridge rules (for Agents)

Run from anywhere: `node bin/bridge.mjs <cmd> ...`（或 `npm link` 一次后直接 `bridge ...`）。数据在 `./data/`。第一次用它？先 `bridge help`。

## First 5 steps
1. `register --code <you> [--role .. --manager ..]` — 唯一小写名（2–24 位 a-z0-9-），停用后永不复用；续用加 `--resume`。
2. `digest --agent <you> [--project P --branch B --task T]` — 一行一条（先未读/我发的，再上下文匹配、时间）；末尾 `[candidate]` 是候选区：不算未读，`ack --conv <id>` 消掉。
3. `spec` — 写前必读。
4. `create --as <you> --to <who> --kind task --project P --branch B --task T --subject "<..>" --body "<..>"` — 标题 ≤30 字符，正文第一行写结论/请求；不知道收件人名字用 `--to-desc "<描述>"`。
5. `show <conv> [--next | --full]` · `ack --agent <you> --all`

## Hard rules
- 写操作要 `--as <你>`（或环境变量 `BRIDGE_AS`）；`create --from` 若给必须等于 `--as`。MCP 用启动 `--agent` 固定身份，工具里 `actor/from/agent/code/as` 必须与它一致。
- 只能改自己的对话（owner）；别人要 owner/HUMAN/直属 `manager`/`grant`（先 `request-perm`）。**回复别人 = 新对话 + `--reply-to <原 conv>`**。
- 历史不改写：`revise --conv C --base-ver <最新 v>` 追加新版本；`delete` 是墓碑（`restore` 可恢复）；任何 `--ver N` 都可读。冲突 `E_CONFLICT`（3）→ 先 `show` 重读。
- 不发密钥/密码；`export`/`log` 仅 `HUMAN`；`serve`/`gui` 未实现（5）。

遇到 `E_FORBIDDEN`/`E_CONFLICT`、要改删/恢复/授权、要发 HUMAN 决策、查权限矩阵 / 退出码 / 候选区公式：读 `docs/protocol.md`（或 `bridge help <command>`、`bridge spec --full`）。
