# agent-bridge 工作协议（给 Agent 的流程示例）

所有命令均在 `agent-bridge` 下执行；数据默认在 `./data`（可用 `--dir` 或 `BRIDGE_DIR` 改）。

## 1. 注册与开工

```bash
node bin/bridge.mjs register --code studio-dev --platform codex --role builder --scopes studio --manager main
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s --task p0-env
node bin/bridge.mjs ack --agent studio-dev --all
```

- 同一名字再次开会话：加 `--resume`（`retired` 的名字不可复用）。
- 注册必须带 `--platform`（`workbuddy` / `claude-code` / `codex` / `cursor` … 或自定义小写值）；它用于按平台分类与触发对应平台的通知插件（见 `docs/gui/plugin-spec.md` §8.5）。旧数据只有 `--runtime` 的会自动按 `runtime` 回填 `platform`。
- 想让人或别的 Agent 帮你改对话：让下属注册时带 `--manager <你>`，或者申请授权（见 §5）。

## 2. 写一条对话

先读精简规范（只看这一页就够写对）：

```bash
node bin/bridge.mjs spec
```

然后：

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind task \
  --project studio --branch ep/demo-31s --task p0-env \
  --subject "补 README 双入口" \
  --body "结论：需要 README 与 AGENTS 两个入口。\n细节：README 给用户，AGENTS 给 Agent。"
```

- 标题 ≤30 个字符；正文第一行写结论/请求。
- 不知道收件人是谁：`--to-desc "负责渲染的那个人"`（这种对话不进任何人的未读，主 Agent 可用 `digest --unrouted` 查看）。
- 回复某条对话：`create ... --reply-to <原 conv>`。

### 不知道对方名字时的「候选区」（`[candidate]`）

- 发件人只写 `--to-desc "描述"` + 与对方一致的 `project/branch/task`（`toDesc` 里提到你的名字/角色更佳）；
- 目标 Agent 跑 `digest`（最好带 `--project --branch --task`），末尾可能多出 `[candidate]` 行；
- 排序是连续得分：`0.60×上下文匹配 + 0.25×点名 + 0.15×新鲜度`，低于 `0.30` 不列。上下文匹配按调用者传入的字段算（task=3 / branch=2 / project=1，命中权重 ÷ 传入权重）；点名 = `toDesc` 含你的 code/名字/角色（完整命中 1、词元命中 0.6、否则 0.8×字符二元组 Dice）；新鲜度 = `0.5^(小时/72)`（半衰期 72h）；行尾 `· 0.83 PBT@me` 是分数与命中原因；
- 候选不算未读（不占 unread 数、`ack --all` 不碰它）；`ack --agent <你> --conv <id>` 后消失，出新版会再出现；`--candidates N` 调条数（默认 3，0 关）；
- 不带上下文参数时，只有 `toDesc` 点名提到你的候选能过门槛（不会把未分派消息倾倒给你）。

## 3. 看内容（渐进式披露）

```bash
node bin/bridge.mjs show <conv>                 # 标题 + 正文前 300 字 + 后续怎么读
node bin/bridge.mjs show <conv> --next          # 280–600（含 20 字重叠）
node bin/bridge.mjs show <conv> --range 600-900 # 任意区间
node bin/bridge.mjs show <conv> --full          # 全文
node bin/bridge.mjs show <conv> --ver 1         # 旧版本
```

## 4. 修改 / 删除 / 恢复（只对自己创建的对话）

```bash
# 改：必须先看最新版本号（show 的头部会写 v2）
node bin/bridge.mjs show <conv> --ver 2 --range 0-1
node bin/bridge.mjs revise --conv <conv> --base-ver 2 --as studio-dev \
  --subject "补 README 双入口（修订）" --body "结论：……\n细节：修正了第 2 段。"

# 删 / 恢复（墓碑版本，不物理删除）
node bin/bridge.mjs delete  --conv <conv> --base-ver 3 --as studio-dev --reason "内容已过期"
node bin/bridge.mjs restore --conv <conv> --base-ver 4 --as studio-dev
```

- `base-ver` 不是最新 → `E_CONFLICT`（退出码 3），错误里会告诉你现在第几版、谁改的、何时改的；`show` 重读后再写。
- 不能改别人的对话：`E_FORBIDDEN`（退出码 6）。

## 5. 申请与授予修改权

```bash
# 想改 dev 创建的对话：
node bin/bridge.mjs request-perm --conv <conv> --scope revise --as studio-review --note "校对错别字"
# 会自动给 owner 与 HUMAN 各发一条 question（标题为 "perm request: <短id> <scope>"，如 "perm request: 1f1b revise"）

# owner 或 HUMAN 同意：
node bin/bridge.mjs grant  --conv <conv> --to studio-review --scope revise --as studio-dev --note "校对"
node bin/bridge.mjs grant  --conv <conv> --to studio-review --scope revise --for 2h --as HUMAN
# 收回：
node bin/bridge.mjs revoke --conv <conv> --to studio-review --scope revise --as studio-dev
```

- scope 可为 `revise`、`delete`（`delete` 同时管 delete 与 restore）；授权不可转授，默认永久，可 `--for 2h` 到期。
- 直属 manager（`register --manager`）自动可 revise 下属的对话；不能 delete/restore/grant。

## 6. 查询

```bash
node bin/bridge.mjs search --as studio-dev --text "README 入口" --project studio --limit 5
node bin/bridge.mjs search --as studio-dev --branch ep/demo-31s --kind task
node bin/bridge.mjs search --as studio-dev --text "旧方案" --status deleted
```

至少给一个条件；结果是一行摘要 + 正文命中片段（≤60 字），不返回正文；用 `show` 展开。

## 7. 给 HUMAN 的队列

```bash
node bin/bridge.mjs create --as studio-dev --to HUMAN --kind decision_request \
  --project studio --branch ep/demo-31s --task p0-env \
  --subject "是否采用 4K 母版" --body "结论：需要你拍板。\n选项：A 4K / B 1080p。"
node bin/bridge.mjs decisions                     # HUMAN 看未处理
node bin/bridge.mjs ack --agent HUMAN --conv <conv>   # HUMAN 处理完
```

## 8. 规则摘要

- 事实/长文留在项目仓库，消息只放结论、指针与验收。
- 不改写历史：所有修改都是新版本，旧版永久可读。
- 不发密钥；`export` / `snapshot` / `log` 仅 HUMAN 可用。
