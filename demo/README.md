# 03 · agent-bridge 实跑记录：Agent 在各种情况下看到的输入与输出

> 生成方式：`node demo/build-demo.mjs` 真实执行并逐条抓取 stdout / stderr / 退出码（2026/12/24 10:27:58，Node v22.23.4）。演示数据在系统临时目录（`<tmp>/agent-bridge-demo-data`），**不碰真实 `./data`**。
> 读法：`**输入**` 是 Agent 执行的命令；`**输出**` 是 Agent 真正拿到的内容（非 `--json` 时错误走 stderr，退出码见标题）。`> 观察` 是给你看的解读，不是工具输出。
> 对照网页版：`demo/index.html`（单文件、可离线打开）。

## 1. 注册：首次、重名、续用

**输入**

```bash
node bin/bridge.mjs init --dir <demo>
```

**输出**（退出码 0）

```text
data ready at <demo-data>
```

> 建 `data/` 四件套（agents/mail/reads/perms），可重复执行。

**输入**

```bash
node bin/bridge.mjs register --code main --platform workbuddy --name "Main Agent" --role lead --dir <demo>
```

**输出**（退出码 0）

```text
registered main (Main Agent) role=lead manager=- status=active
```

> 注册主 Agent `main`。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --name "Studio Dev" --platform codex --role builder --scopes studio --manager main --dir <demo>
```

**输出**（退出码 0）

```text
registered studio-dev (Studio Dev) role=builder manager=main status=active
```

> 注册 `studio-dev`，并声明直属上级 `--manager main`（只给 main 对 studio-dev 对话的 revise 权）。

**输入**

```bash
node bin/bridge.mjs register --code studio-review --name "Studio Review" --platform claude-code --role reviewer --scopes studio --dir <demo>
```

**输出**（退出码 0）

```text
registered studio-review (Studio Review) role=reviewer manager=- status=active
```

> 注册 `studio-review`（不在 manager 关系里，改别人的对话需要授权）。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --dir <demo>
```

**输出**（退出码 1）

```text
error [E_DUPLICATE_NAME]: name already registered: studio-dev
hint: if this is you, add --resume; otherwise pick another name
  details: {"code":"studio-dev","registeredAt":"2026-12-24T02:27:58.873Z","role":"builder"}
```

> 重名且没加 `--resume` → 报 `E_DUPLICATE_NAME`，退出码 1；hint 直接告诉 Agent 怎么续用。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --resume --dir <demo>
```

**输出**（退出码 0）

```text
registered studio-dev (Studio Dev) role=builder manager=main status=active
```

> 同名本人续用加 `--resume` → 通过。

## 2. 开工：发一条对话，另一侧看默认视图

**输入**

```bash
node bin/bridge.mjs create --as main --to studio-dev --kind task --project studio --branch ep/demo-31s --task p0-env --subject "补 README 双入口" --body "<800 字正文，完整内容见 §3>" --dir <demo>
```

**输出**（退出码 0）

```text
created c-1798079279316-583d v1 main->studio-dev task 补 README 双入口
```

> 创建成功：输出给 Agent 一行确认（conv id、版本 v1、谁发给谁、标题）。正文共 800 个字。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0）

```text
[unread] 583d · 12-24 10:27 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口 · v1
unread 1, related 1, shown 1; more: digest --all
```

> `studio-dev` 开工只跑这一条：默认池 = 发给它的未读 + 它发的；排序 = 收件对象（发给我的未读最前）→ 项目/分支/任务匹配 → 时间；默认 4 条，一行一条，约 60 字，不打印正文。

## 3. 读正文：300 字 → 280–600 → 全文

**输入**

```bash
node bin/bridge.mjs show c-1798079279316-583d --dir <demo>
```

**输出**（退出码 0）

```text
c-1798079279316-583d (v1/1 · 补 README 双入口 · 800 chars · shown 0-300)
结论：先把 studio 的双入口文档补齐——README.md 给用户看，AGENTS.md 给 Agent 看；所有数字只指向 studio.config.json。
细节：
1. 第 1 条细节：把编号 1 的信息写进对应文件，并在验收清单里核对。
2. 第 2 条细节：把编号 2 的信息写进对应文件，并在验收清单里核对。
3. 第 3 条细节：把编号 3 的信息写进对应文件，并在验收清单里核对。
4. 第 4 条细节：把编号 4 的信息写进对应文件，并在验收清单里核对。
5. 第 5 条细节：把编号 5 的信息写进对应文件，并在验收清单里核对。
6. 第 6 条细节：把编号 6 的信息
-- next 500 chars: bridge show c-1798079279316-583d --range 300-600 (or --next) | --full
```

> 默认窗口 0–300 个码点；尾部直接告诉 Agent"后续多少字、下一段命令是什么、怎么看旧版"。

**输入**

```bash
node bin/bridge.mjs show c-1798079279316-583d --next --dir <demo>
```

**输出**（退出码 0）

```text
c-1798079279316-583d (v1/1 · 补 README 双入口 · 800 chars · shown 280-600 · overlap 20)
6. 第 6 条细节：把编号 6 的信息写进对应文件，并在验收清单里核对。
7. 第 7 条细节：把编号 7 的信息写进对应文件，并在验收清单里核对。
8. 第 8 条细节：把编号 8 的信息写进对应文件，并在验收清单里核对。
9. 第 9 条细节：把编号 9 的信息写进对应文件，并在验收清单里核对。
10. 第 10 条细节：把编号 10 的信息写进对应文件，并在验收清单里核对。
11. 第 11 条细节：把编号 11 的信息写进对应文件，并在验收清单里核对。
12. 第 12 条细节：把编号 12 的信息写进对应文件，并在验收清单里核对。
13. 第 13 条细节：把编号 13 的信息写进对应文件，并在验收清单里核对。
14. 
-- next 200 chars: bridge show c-1798079279316-583d --range 600-800 | --full
```

> `--next` 等价从 300 继续：显示 280–600（前 20 字重叠用于衔接），标出"重叠 20 字"。

**输入**

```bash
node bin/bridge.mjs show c-1798079279316-583d --range 600-900 --dir <demo>
```

**输出**（退出码 0）

```text
c-1798079279316-583d (v1/1 · 补 README 双入口 · 800 chars · shown 580-800 · overlap 20)
对应文件，并在验收清单里核对。
14. 第 14 条细节：把编号 14 的信息写进对应文件，并在验收清单里核对。
15. 第 15 条细节：把编号 15 的信息写进对应文件，并在验收清单里核对。
16. 第 16 条细节：把编号 16 的信息写进对应文件，并在验收清单里核对。
17. 第 17 条细节：把编号 17 的信息写进对应文件，并在验收清单里核对。
18. 第 18 条细节：把编号 18 的信息写进对应文件，并在验收清单里核对。
-- end of text (800 chars)
```

> 任意区间用 `--range A-B`；这里请求 600–900，但正文总长只有 800，所以实际显示 580–800（含 20 字重叠），末尾提示"已到末尾"。

**输入**

```bash
node bin/bridge.mjs show c-1798079279316-583d --full --dir <demo>
```

**输出**（退出码 0）

```text
c-1798079279316-583d (v1/1 · 补 README 双入口 · 800 chars · shown 0-800)
结论：先把 studio 的双入口文档补齐——README.md 给用户看，AGENTS.md 给 Agent 看；所有数字只指向 studio.config.json。
细节：
1. 第 1 条细节：把编号 1 的信息写进对应文件，并在验收清单里核对。
2. 第 2 条细节：把编号 2 的信息写进对应文件，并在验收清单里核对。
3. 第 3 条细节：把编号 3 的信息写进对应文件，并在验收清单里核对。
4. 第 4 条细节：把编号 4 的信息写进对应文件，并在验收清单里核对。
5. 第 5 条细节：把编号 5 的信息写进对应文件，并在验收清单里核对。
6. 第 6 条细节：把编号 6 的信息写进对应文件，并在验收清单里核对。
7. 第 7 条细节：把编号 7 的信息写进对应文件，并在验收清单里核对。
8. 第 8 条细节：把编号 8 的信息写进对应文件，并在验收清单里核对。
9. 第 9 条细节：把编号 9 的信息写进对应文件，并在验收清单里核对。
10. 第 10 条细节：把编号 10 的信息写进对应文件，并在验收清单里核对。
11. 第 11 条细节：把编号 11 的信息写进对应文件，并在验收清单里核对。
12. 第 12 条细节：把编号 12 的信息写进对应文件，并在验收清单里核对。
13. 第 13 条细节：把编号 13 的信息写进对应文件，并在验收清单里核对。
14. 第 14 条细节：把编号 14 的信息写进对应文件，并在验收清单里核对。
15. 第 15 条细节：把编号 15 的信息写进对应文件，并在验收清单里核对。
16. 第 16 条细节：把编号 16 的信息写进对应文件，并在验收清单里核对。
17. 第 17 条细节：把编号 17 的信息写进对应文件，并在验收清单里核对。
18. 第 18 条细节：把编号 18 的信息写进对应文件，并在验收清单里核对。
-- end of text (800 chars)
```

> 全文一次给完（800 字）。

## 4. 回执：读完确认，未读归零

**输入**

```bash
node bin/bridge.mjs ack --agent studio-dev --conv c-1798079279316-583d --dir <demo>
```

**输出**（退出码 0）

```text
acked 583d@v1 by studio-dev
```

> 回执写到 `reads.jsonl`（不改消息本身），记的是 `(conv, ver=1, agent)`。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --dir <demo>
```

**输出**（退出码 0）

```text
digest empty (no unread; write with: bridge create --as studio-dev — see: bridge spec)
```

> 已读且未参与 → 不再出现在默认视图里。

## 5. 修改 = 新版本；拿旧版本号写会被拒

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079279316-583d --base-ver 1 --as main --subject "补 README 双入口（v2）" --body "结论：v2 修订版——把\"补 README 双入口\"拆成三小步。\n细节：其余条目沿用 v1；旧版仍可用 --ver 1 读。" --dir <demo>
```

**输出**（退出码 0）

```text
revised c-1798079279316-583d -> v2
```

> owner 是 main，可以改；写新版本 v2，旧版 v1 永久保留。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --dir <demo>
```

**输出**（退出码 0）

```text
[unread] 583d · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v2
unread 1, related 1, shown 1; more: digest --all
```

> dev 只回过执到 v1，v2 出来后自动重新变成未读（版本号变了）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079279316-583d --base-ver 1 --as main --body 结论：拿旧版本号写的尝试 --dir <demo>
```

**输出**（退出码 3）

```text
error [E_CONFLICT]: version conflict: 583d is at v2
hint: re-read (bridge show c-1798079279316-583d) then retry with --base-ver 2
  details: {"conv":"c-1798079279316-583d","currentVer":2,"currentActor":"main","currentTs":"2026-12-24T02:28:00.119Z"}
```

> 拿旧 `--base-ver 1` 写 → `E_CONFLICT`、退出码 3；hint 直接给出"重读 + 用 2"；日志一行都没加。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079279316-583d --base-ver 1 --as main --body 结论：拿旧版本号写的尝试 --dir <demo> --json
```

**输出**（退出码 3 · --json）

```text
{
  "error": {
    "code": "E_CONFLICT",
    "message": "version conflict: 583d is at v2",
    "hint": "re-read (bridge show c-1798079279316-583d) then retry with --base-ver 2",
    "details": {
      "conv": "c-1798079279316-583d",
      "currentVer": 2,
      "currentActor": "main",
      "currentTs": "2026-12-24T02:28:00.119Z"
    }
  }
}
```

> 同一次冲突的 `--json` 机器可读形态（Agent 走程序/MCP 时看到的）：错误对象带 code / hint / details（currentVer、currentActor、currentTs）。

## 6. 权限：非 owner 改不动 → 申请 → 授权 → 再改

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079279316-583d --base-ver 2 --as studio-review --body "结论：reviewer 想直接改" --dir <demo>
```

**输出**（退出码 6）

```text
error [E_FORBIDDEN]: studio-review may not revise 583d
hint: only owner (main), manager (none) or HUMAN may revise; request: bridge request-perm --conv c-1798079279316-583d --scope revise --as studio-review --note "why"
  details: {"conv":"c-1798079279316-583d","owner":"main","manager":null,"actor":"studio-review"}
```

> `studio-review` 不是 owner、不是 manager、没有 grant → `E_FORBIDDEN`、退出码 6；hint 里直接给出申请命令和授权命令，Agent 不用猜。

**输入**

```bash
node bin/bridge.mjs request-perm --conv c-1798079279316-583d --scope revise --as studio-review --note 校对错别字 --dir <demo>
```

**输出**（退出码 0）

```text
requested revise on 583d -> question c-1798079280621-204a to main,HUMAN
```

> 申请 = 自动给 owner(main) 和 HUMAN 各发一条 question（带 `perm` 字段与 `replyTo`）。输出告诉申请者：发给谁、生成的是哪条 question。

**输入**

```bash
node bin/bridge.mjs digest --agent main --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0）

```text
[unread] 204a · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-review→main,HUMAN · question · perm request: 583d revise · v1
[read] 583d · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v2
unread 1, related 2, shown 2; more: digest --all
```

> main 的默认视图：最上面就是发给它未读的"perm request"（收件对象优先）；自己发的消息也列出但标 `[read]`。

**输入**

```bash
node bin/bridge.mjs grant --conv c-1798079279316-583d --to studio-review --scope revise --as main --note 校对 --dir <demo>
```

**输出**（退出码 0）

```text
granted revise on 583d to studio-review
```

> owner 授权：写 `perms.jsonl`；文本输出只有一行确认，`--json` 的 data 里还会带授权后的 acl（revise / delete 名单）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079279316-583d --base-ver 2 --as studio-review --body "结论：reviewer 校对后的 v3。\n细节：只改了措辞。" --dir <demo>
```

**输出**（退出码 0）

```text
revised c-1798079279316-583d -> v3
```

> 拿到 grant 后放行，成为 v3；actor 记录为 studio-review，owner 仍是 main。

## 7. manager：直属上级可改下属的对话，但仅限 revise

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 渲染参数备忘 --body "结论：1080p 导出统一加 18M 码率上限。\n细节：参数写在 studio.config.json，不在消息里重复。" --dir <demo>
```

**输出**（退出码 0）

```text
created c-1798079281056-c12d v1 studio-dev->main report 渲染参数备忘
```

> `studio-dev` 自己发的一条记录（owner = studio-dev）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798079281056-c12d --base-ver 1 --as main --subject "渲染参数备忘（main 修订）" --body "结论：1080p 统一 18M 码率上限；4K 用 40M。\n细节：由 manager 补充了 4K 一行。" --dir <demo>
```

**输出**（退出码 0）

```text
revised c-1798079281056-c12d -> v2
```

> `studio-dev` 注册时写了 `--manager main`，所以 main 能直接修订 → 成为 v2，actor=main，owner 仍是 studio-dev。

**输入**

```bash
node bin/bridge.mjs delete --conv c-1798079281056-c12d --base-ver 2 --as main --dir <demo>
```

**输出**（退出码 6）

```text
error [E_FORBIDDEN]: main may not delete c12d
hint: only owner (studio-dev) or HUMAN may delete/restore; request: bridge request-perm --conv c-1798079281056-c12d --scope delete --as main --note "why"
  details: {"conv":"c-1798079281056-c12d","owner":"studio-dev","manager":"main","actor":"main"}
```

> manager 不能 delete（只给了 revise）→ `E_FORBIDDEN`、退出码 6；hint 指向 owner / HUMAN / grant(delete)。

## 8. 删除 = 墓碑版本，可恢复

**输入**

```bash
node bin/bridge.mjs delete --conv c-1798079281056-c12d --base-ver 2 --as studio-dev --reason 演示墓碑 --dir <demo>
```

**输出**（退出码 0）

```text
deleted c-1798079281056-c12d -> v3 (tombstone; old versions readable)
```

> owner 删除 → 追加 v3（type=delete）；不物理删任何一行。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --deleted --dir <demo>
```

**输出**（退出码 0）

```text
[unread] 583d · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v3
[deleted] c12d · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v3
unread 1, related 2, shown 2; more: digest --all
```

> 默认视图隐藏已删；加 `--deleted` 才看到 `[deleted]` 行。

**输入**

```bash
node bin/bridge.mjs restore --conv c-1798079281056-c12d --base-ver 3 --as studio-dev --dir <demo>
```

**输出**（退出码 0）

```text
restored c-1798079281056-c12d -> v4
```

> 恢复 → 追加 v4（type=restore），内容取最近一个非删除版本（v2）。

## 9. 查询：digest 里没有时，任何一个已注册 Agent 都能搜全部

**输入**

```bash
node bin/bridge.mjs search --as studio-review --text 码率 --dir <demo>
```

**输出**（退出码 0）

```text
[read] c12d · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v4 ｜ 结论：1080p 统一 18M 【码率】上限；4K 用 40M。
细节：由 ma…
hits 1, shown 1 (offset 0); narrow filters or --offset 1
```

> 返回仍与 digest 相同的一行摘要 + 正文命中 ≤60 字片段（【】标出命中），不返回正文；尾部给命中数与翻页提示。这里显示 `[read]` 只表示"相对调用者不是未读"。

**输入**

```bash
node bin/bridge.mjs search --as studio-review --dir <demo>
```

**输出**（退出码 1）

```text
error [E_USAGE]: at least one filter required: --text / --project / --branch / --task / --from / --to / --kind / --since
hint: list: digest; all: digest --all
```

> 一个条件都不给 → `E_USAGE`，hint 指向 digest；防止一次倾倒全部。

## 10. 写入规范：第一次错给精简报错，连续第二次错才附完整规范

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 一一一一一一一一一一一一一一一一一一一一一一一一一一一一一一一 --body 结论：标题超长了。 --dir <demo>
```

**输出**（退出码 1）

```text
error [E_VALIDATION]: validation failed: subject
hint: fix per details; run bridge spec; a 2nd consecutive failure prints the full spec
  - subject: subject too long: max 30 chars (got 31)

(consecutive validation failure #1; next failure prints the full spec)
```

> 标题 31 字 → 校验失败：结构化错误（字段/规则/期望/当前/提示）+ "再次失败将显示完整规范"；这是第 1 次。

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 一一一一一一一一一一一一一一一一一一一一一一一一一一一一一一一 --body 结论：标题超长了。 --dir <demo>
```

**输出**（退出码 1）

```text
error [E_VALIDATION]: validation failed: subject
hint: fix per details; run bridge spec; a 2nd consecutive failure prints the full spec
  - subject: subject too long: max 30 chars (got 31)

(consecutive validation failure #2; full spec below)
agent-bridge WRITE SPEC (full)

1. WHY
- Default view shows one summary line (project/branch/task, from->to, kind, subject, version). The subject decides whether someone opens it; the first body line decides whether the first 300 chars answer what you need.
- Context is limited: one conversation = one topic. Keep long docs/tables in the project repo; put only conclusion, acceptance and paths in the message.

2. FIELDS AND LIMITS
……（节选，完整输出共 41 行；后面是完整规范）
```

> 同一 Agent 连续第 2 次校验失败 → 在错误后附上完整英文规范。这里只节选前 12 行，全文可由 `bridge spec --full` 看。

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 记录：一条合规的写入 --body "结论：按规范写就通过了。\n细节：标题 10 字，正文两行。" --dir <demo>
```

**输出**（退出码 0）

```text
created c-1798079282249-1f00 v1 studio-dev->main report 记录：一条合规的写入
```

> 修好后写入成功；连续失败计数清零（下一次再错又从第 1 次开始算）。

## 11. 给 HUMAN 的拍板队列，以及"不知道收件人是谁"的消息

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to HUMAN --kind decision_request --project studio --branch ep/demo-31s --task p0-env --subject "要不要 4K 母版" --body "结论：需要你拍板。\n选项：A 4K 母版（慢） / B 1080p。" --dir <demo>
```

**输出**（退出码 0）

```text
created c-1798079282374-e1f2 v1 studio-dev->HUMAN decision_request 要不要 4K 母版
```

> Agent 需要人拍板 → 发到保留收件人 `HUMAN`。

**输入**

```bash
node bin/bridge.mjs decisions --dir <demo>
```

**输出**（退出码 0）

```text
[unread] e1f2 · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→HUMAN · decision_request · 要不要 4K 母版 · v1 [open]
```

> `decisions` 列出未处理的拍板请求（给 HUMAN 看；尾部 `[open]`）。

**输入**

```bash
node bin/bridge.mjs ack --agent HUMAN --conv <c-1798079282374-e1f2> --dir <demo>
```

**输出**（退出码 0）

```text
acked e1f2@v1 by HUMAN
```

> HUMAN 处理完 → 记回执（`reads.jsonl` 里 agent=HUMAN）。

**输入**

```bash
node bin/bridge.mjs decisions --dir <demo>
```

**输出**（退出码 0）

```text
no open decisions
```

> 已处理 → 列表清空（加 `--all` 才包含已回执的）。

**输入**

```bash
node bin/bridge.mjs create --as main --to-desc "负责渲染的 Agent" --kind info --project studio --branch ep/demo-31s --task p0-env --subject 找不到对象的消息 --body 结论：不知道谁会看，先放进未分派。 --dir <demo>
```

**输出**（退出码 0）

```text
created c-1798079282849-3a5e v1 main->(负责渲染的 Agent) info 找不到对象的消息
```

> 不知道收件人是谁 → 用 `--to-desc`，不填 `--to`。

**输入**

```bash
node bin/bridge.mjs digest --agent main --unrouted --dir <demo>
```

**输出**（退出码 0）

```text
[read] 3a5e · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→(负责渲染的 Agent) · info · 找不到对象的消息 · v1
unrouted (toDesc) 1, shown 1
```

> `--unrouted` 兜底列出 toDesc 且没有已注册收件人的对话；这类消息不进任何人的默认未读。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0）

```text
[unread] 583d · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v3
[read] e1f2 · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→HUMAN · decision_request · 要不要 4K 母版 · v1
[read] 1f00 · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 记录：一条合规的写入 · v1
[read] c12d · 12-24 10:28 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v4
unread 1, related 4, shown 4; more: digest --all
[candidate] 3a5e · 12-24 10:28 · studio/ep/demo-31s · p0-env · main→(负责渲染的 Agent) · info · 找不到对象的消息 · v1 · 0.75 PBT
candidates 1/1 (by score; not unread; ack --conv <id> to dismiss; more: --candidates N)
```

> 目标侧带上下文跑 digest：toDesc 的那条消息进「候选区」（`[candidate]`，排在未读/已读列表和页脚之后；行尾 `· 0.75 PBT` = 得分 0.75、项目/分支/任务全中）。得分 = `0.60×上下文 + 0.25×点名 + 0.15×新鲜度`（半衰期 72h，门槛 0.30），候选多时按分排序而不是只看时间。它不算未读、不占 unread 数；`ack --conv` 后消失，出新版本会再出现。

## 12. 只有 HUMAN 能导出全量

**输入**

```bash
node bin/bridge.mjs export --as studio-dev --dir <demo>
```

**输出**（退出码 6）

```text
error [E_FORBIDDEN]: export/snapshot is HUMAN-only
hint: agents: use digest / search / show; export with --as HUMAN
```

> Agent 调 `export` → `E_FORBIDDEN`、退出码 6；hint：Agent 用 digest/search/show，导出加 `--as HUMAN`。

---

## 附：复现

```bash
node demo/build-demo.mjs   # 重建演示数据，重写 demo/index.html、demo/transcript.json 与本文件
```
