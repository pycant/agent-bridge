# 03 · agent-bridge 实跑记录：Agent 在各种情况下看到的输入与输出

> 生成方式：`node demo/build-demo.mjs` 真实执行并逐条抓取 stdout / stderr / 退出码（2026/12/26 23:44:38，Node v22.23.4）。演示数据在系统临时目录（`<tmp>/agent-bridge-demo-data`），**不碰真实 `./data`**。
> 读法：`**输入**` 是 Agent 执行的命令；`**输出**` 是 Agent 真正拿到的内容（非 `--json` 时错误走 stderr，退出码见标题）。`> 观察` 是给你看的解读，不是工具输出。
> 对照网页版：`demo/index.html`（单文件、可离线打开）。

## 1. 注册：首次、重名、续用

**输入**

```bash
node bin/bridge.mjs init --dir <demo>
```

**输出**（退出码 0 · 25 字符 · 约 7 token）

```text
data ready at <demo-data>
```

> 建 `data/` 四件套（agents/mail/reads/perms），可重复执行。

**输入**

```bash
node bin/bridge.mjs register --code main --platform workbuddy --name "Main Agent" --role lead --dir <demo>
```

**输出**（退出码 0 · 62 字符 · 约 16 token）

```text
registered main (Main Agent) role=lead manager=- status=active
```

> 注册主 Agent `main`。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --name "Studio Dev" --platform codex --role builder --scopes studio --manager main --dir <demo>
```

**输出**（退出码 0 · 74 字符 · 约 19 token）

```text
registered studio-dev (Studio Dev) role=builder manager=main status=active
```

> 注册 `studio-dev`，并声明直属上级 `--manager main`（只给 main 对 studio-dev 对话的 revise 权）。

**输入**

```bash
node bin/bridge.mjs register --code studio-review --name "Studio Review" --platform claude-code --role reviewer --scopes studio --dir <demo>
```

**输出**（退出码 0 · 78 字符 · 约 21 token）

```text
registered studio-review (Studio Review) role=reviewer manager=- status=active
```

> 注册 `studio-review`（不在 manager 关系里，改别人的对话需要授权）。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --dir <demo>
```

**输出**（退出码 1 · 217 字符 · 约 57 token）

```text
error [E_DUPLICATE_NAME]: name already registered: studio-dev
hint: if this is you, add --resume; otherwise pick another name
  details: {"code":"studio-dev","registeredAt":"2026-12-26T15:44:38.590Z","role":"builder"}
```

> 重名且没加 `--resume` → 报 `E_DUPLICATE_NAME`，退出码 1；hint 直接告诉 Agent 怎么续用。

**输入**

```bash
node bin/bridge.mjs register --code studio-dev --resume --dir <demo>
```

**输出**（退出码 0 · 74 字符 · 约 19 token）

```text
registered studio-dev (Studio Dev) role=builder manager=main status=active
```

> 同名本人续用加 `--resume` → 通过。

## 2. 开工：发一条对话，另一侧看默认视图

**输入**

```bash
node bin/bridge.mjs create --as main --to studio-dev --kind task --project studio --branch ep/demo-31s --task p0-env --subject "补 README 双入口" --body "<800 字正文，完整内容见 §3>" --dir <demo>
```

**输出**（退出码 0 · 66 字符 · 约 20 token）

```text
created c-1798299879008-78e6 v1 main->studio-dev task 补 README 双入口
```

> 创建成功：输出给 Agent 一行确认（conv id、版本 v1、谁发给谁、标题）。正文共 800 个字。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0 · 151 字符 · 约 42 token）

```text
[unread] 78e6 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口 · v1
unread 1, related 1, shown 1; more: digest --all
```

> `studio-dev` 开工只跑这一条：默认池 = 发给它的未读 + 它发的；排序 = 收件对象（发给我的未读最前）→ 项目/分支/任务匹配 → 时间；默认 4 条，一行一条，约 60 字，不打印正文。

## 3. 读正文：300 字 → 280–600 → 全文

**输入**

```bash
node bin/bridge.mjs show c-1798299879008-78e6 --dir <demo>
```

**输出**（退出码 0 · 458 字符 · 约 240 token）

```text
c-1798299879008-78e6 (v1/1 · 补 README 双入口 · 800 chars · shown 0-300)
结论：先把 studio 的双入口文档补齐——README.md 给用户看，AGENTS.md 给 Agent 看；所有数字只指向 studio.config.json。
细节：
1. 第 1 条细节：把编号 1 的信息写进对应文件，并在验收清单里核对。
2. 第 2 条细节：把编号 2 的信息写进对应文件，并在验收清单里核对。
3. 第 3 条细节：把编号 3 的信息写进对应文件，并在验收清单里核对。
4. 第 4 条细节：把编号 4 的信息写进对应文件，并在验收清单里核对。
5. 第 5 条细节：把编号 5 的信息写进对应文件，并在验收清单里核对。
6. 第 6 条细节：把编号 6 的信息
-- next 500 chars: bridge show c-1798299879008-78e6 --range 300-600 (or --next) | --full
```

> 默认窗口 0–300 个码点；尾部直接告诉 Agent"后续多少字、下一段命令是什么、怎么看旧版"。

**输入**

```bash
node bin/bridge.mjs show c-1798299879008-78e6 --next --dir <demo>
```

**输出**（退出码 0 · 481 字符 · 约 272 token）

```text
c-1798299879008-78e6 (v1/1 · 补 README 双入口 · 800 chars · shown 280-600 · overlap 20)
6. 第 6 条细节：把编号 6 的信息写进对应文件，并在验收清单里核对。
7. 第 7 条细节：把编号 7 的信息写进对应文件，并在验收清单里核对。
8. 第 8 条细节：把编号 8 的信息写进对应文件，并在验收清单里核对。
9. 第 9 条细节：把编号 9 的信息写进对应文件，并在验收清单里核对。
10. 第 10 条细节：把编号 10 的信息写进对应文件，并在验收清单里核对。
11. 第 11 条细节：把编号 11 的信息写进对应文件，并在验收清单里核对。
12. 第 12 条细节：把编号 12 的信息写进对应文件，并在验收清单里核对。
13. 第 13 条细节：把编号 13 的信息写进对应文件，并在验收清单里核对。
14. 
-- next 200 chars: bridge show c-1798299879008-78e6 --range 600-800 | --full
```

> `--next` 等价从 300 继续：显示 280–600（前 20 字重叠用于衔接），标出"重叠 20 字"。

**输入**

```bash
node bin/bridge.mjs show c-1798299879008-78e6 --range 600-900 --dir <demo>
```

**输出**（退出码 0 · 331 字符 · 约 188 token）

```text
c-1798299879008-78e6 (v1/1 · 补 README 双入口 · 800 chars · shown 580-800 · overlap 20)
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
node bin/bridge.mjs show c-1798299879008-78e6 --full --dir <demo>
```

**输出**（退出码 0 · 896 字符 · 约 580 token）

```text
c-1798299879008-78e6 (v1/1 · 补 README 双入口 · 800 chars · shown 0-800)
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
node bin/bridge.mjs ack --agent studio-dev --conv c-1798299879008-78e6 --dir <demo>
```

**输出**（退出码 0 · 27 字符 · 约 7 token）

```text
acked 78e6@v1 by studio-dev
```

> 回执写到 `reads.jsonl`（不改消息本身），记的是 `(conv, ver=1, agent)`。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --dir <demo>
```

**输出**（退出码 0 · 86 字符 · 约 23 token）

```text
digest empty (no unread; write with: bridge create --as studio-dev — see: bridge spec)
```

> 已读且未参与 → 不再出现在默认视图里。

## 5. 修改 = 新版本；拿旧版本号写会被拒

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299879008-78e6 --base-ver 1 --as main --subject "补 README 双入口（v2）" --body "结论：v2 修订版——把\"补 README 双入口\"拆成三小步。\n细节：其余条目沿用 v1；旧版仍可用 --ver 1 读。" --dir <demo>
```

**输出**（退出码 0 · 34 字符 · 约 9 token）

```text
revised c-1798299879008-78e6 -> v2
```

> owner 是 main，可以改；写新版本 v2，旧版 v1 永久保留。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --dir <demo>
```

**输出**（退出码 0 · 155 字符 · 约 45 token）

```text
[unread] 78e6 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v2
unread 1, related 1, shown 1; more: digest --all
```

> dev 只回过执到 v1，v2 出来后自动重新变成未读（版本号变了）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299879008-78e6 --base-ver 1 --as main --body 结论：拿旧版本号写的尝试 --dir <demo>
```

**输出**（退出码 3 · 248 字符 · 约 65 token）

```text
error [E_CONFLICT]: version conflict: 78e6 is at v2
hint: re-read (bridge show c-1798299879008-78e6) then retry with --base-ver 2
  details: {"conv":"c-1798299879008-78e6","currentVer":2,"currentActor":"main","currentTs":"2026-12-26T15:44:39.818Z"}
```

> 拿旧 `--base-ver 1` 写 → `E_CONFLICT`、退出码 3；hint 直接给出"重读 + 用 2"；日志一行都没加。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299879008-78e6 --base-ver 1 --as main --body 结论：拿旧版本号写的尝试 --dir <demo> --json
```

**输出**（退出码 3 · --json · 343 字符 · 约 90 token）

```text
{
  "error": {
    "code": "E_CONFLICT",
    "message": "version conflict: 78e6 is at v2",
    "hint": "re-read (bridge show c-1798299879008-78e6) then retry with --base-ver 2",
    "details": {
      "conv": "c-1798299879008-78e6",
      "currentVer": 2,
      "currentActor": "main",
      "currentTs": "2026-12-26T15:44:39.818Z"
    }
  }
}
```

> 同一次冲突的 `--json` 机器可读形态（Agent 走程序/MCP 时看到的）：错误对象带 code / hint / details（currentVer、currentActor、currentTs）。

## 6. 权限：非 owner 改不动 → 申请 → 授权 → 再改

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299879008-78e6 --base-ver 2 --as studio-review --body "结论：reviewer 想直接改" --dir <demo>
```

**输出**（退出码 6 · 316 字符 · 约 83 token）

```text
error [E_FORBIDDEN]: studio-review may not revise 78e6
hint: only owner (main), manager (none) or HUMAN may revise; request: bridge request-perm --conv c-1798299879008-78e6 --scope revise --as studio-review --note "why"
  details: {"conv":"c-1798299879008-78e6","owner":"main","manager":null,"actor":"studio-review"}
```

> `studio-review` 不是 owner、不是 manager、没有 grant → `E_FORBIDDEN`、退出码 6；hint 里直接给出申请命令和授权命令，Agent 不用猜。

**输入**

```bash
node bin/bridge.mjs request-perm --conv c-1798299879008-78e6 --scope revise --as studio-review --note 校对错别字 --dir <demo>
```

**输出**（退出码 0 · 71 字符 · 约 19 token）

```text
requested revise on 78e6 -> question c-1798299880320-d0b7 to main,HUMAN
```

> 申请 = 自动给 owner(main) 和 HUMAN 各发一条 question（带 `perm` 字段与 `replyTo`）。输出告诉申请者：发给谁、生成的是哪条 question。

**输入**

```bash
node bin/bridge.mjs digest --agent main --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0 · 282 字符 · 约 78 token）

```text
[unread] d0b7 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-review→main,HUMAN · question · perm request: 78e6 revise · v1
[read] 78e6 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v2
unread 1, related 2, shown 2; more: digest --all
```

> main 的默认视图：最上面就是发给它未读的"perm request"（收件对象优先）；自己发的消息也列出但标 `[read]`。

**输入**

```bash
node bin/bridge.mjs grant --conv c-1798299879008-78e6 --to studio-review --scope revise --as main --note 校对 --dir <demo>
```

**输出**（退出码 0 · 39 字符 · 约 10 token）

```text
granted revise on 78e6 to studio-review
```

> owner 授权：写 `perms.jsonl`；文本输出只有一行确认，`--json` 的 data 里还会带授权后的 acl（revise / delete 名单）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299879008-78e6 --base-ver 2 --as studio-review --body "结论：reviewer 校对后的 v3。\n细节：只改了措辞。" --dir <demo>
```

**输出**（退出码 0 · 34 字符 · 约 9 token）

```text
revised c-1798299879008-78e6 -> v3
```

> 拿到 grant 后放行，成为 v3；actor 记录为 studio-review，owner 仍是 main。

## 7. manager：直属上级可改下属的对话，但仅限 revise

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 渲染参数备忘 --body "结论：1080p 导出统一加 18M 码率上限。\n细节：参数写在 studio.config.json，不在消息里重复。" --dir <demo>
```

**输出**（退出码 0 · 62 字符 · 约 20 token）

```text
created c-1798299880739-eb5b v1 studio-dev->main report 渲染参数备忘
```

> `studio-dev` 自己发的一条记录（owner = studio-dev）。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299880739-eb5b --base-ver 1 --as main --subject "渲染参数备忘（main 修订）" --body "结论：1080p 统一 18M 码率上限；4K 用 40M。\n细节：由 manager 补充了 4K 一行。" --dir <demo>
```

**输出**（退出码 0 · 34 字符 · 约 9 token）

```text
revised c-1798299880739-eb5b -> v2
```

> `studio-dev` 注册时写了 `--manager main`，所以 main 能直接修订 → 成为 v2，actor=main，owner 仍是 studio-dev。

**输入**

```bash
node bin/bridge.mjs delete --conv c-1798299880739-eb5b --base-ver 2 --as main --dir <demo>
```

**输出**（退出码 6 · 295 字符 · 约 78 token）

```text
error [E_FORBIDDEN]: main may not delete eb5b
hint: only owner (studio-dev) or HUMAN may delete/restore; request: bridge request-perm --conv c-1798299880739-eb5b --scope delete --as main --note "why"
  details: {"conv":"c-1798299880739-eb5b","owner":"studio-dev","manager":"main","actor":"main"}
```

> manager 不能 delete（只给了 revise）→ `E_FORBIDDEN`、退出码 6；hint 指向 owner / HUMAN / grant(delete)。

## 8. 删除 = 墓碑版本，可恢复

**输入**

```bash
node bin/bridge.mjs delete --conv c-1798299880739-eb5b --base-ver 2 --as studio-dev --reason 演示墓碑 --dir <demo>
```

**输出**（退出码 0 · 69 字符 · 约 18 token）

```text
deleted c-1798299880739-eb5b -> v3 (tombstone; old versions readable)
```

> owner 删除 → 追加 v3（type=delete）；不物理删任何一行。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --deleted --dir <demo>
```

**输出**（退出码 0 · 264 字符 · 约 80 token）

```text
[unread] 78e6 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v3
[deleted] eb5b · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v3
unread 1, related 2, shown 2; more: digest --all
```

> 默认视图隐藏已删；加 `--deleted` 才看到 `[deleted]` 行。

**输入**

```bash
node bin/bridge.mjs restore --conv c-1798299880739-eb5b --base-ver 3 --as studio-dev --dir <demo>
```

**输出**（退出码 0 · 35 字符 · 约 9 token）

```text
restored c-1798299880739-eb5b -> v4
```

> 恢复 → 追加 v4（type=restore），内容取最近一个非删除版本（v2）。

## 9. 查询：digest 里没有时，任何一个已注册 Agent 都能搜全部

**输入**

```bash
node bin/bridge.mjs search --as studio-review --text 码率 --dir <demo>
```

**输出**（退出码 0 · 206 字符 · 约 73 token）

```text
[read] eb5b · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v4 ｜ 结论：1080p 统一 18M 【码率】上限；4K 用 40M。
细节：由 ma…
hits 1, shown 1 (offset 0); narrow filters or --offset 1
```

> 返回仍与 digest 相同的一行摘要 + 正文命中 ≤60 字片段（【】标出命中），不返回正文；尾部给命中数与翻页提示。这里显示 `[read]` 只表示"相对调用者不是未读"。

**输入**

```bash
node bin/bridge.mjs search --as studio-review --dir <demo>
```

**输出**（退出码 1 · 158 字符 · 约 42 token）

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

**输出**（退出码 1 · 260 字符 · 约 68 token）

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

**输出**（退出码 1 · 3059 字符 · 约 805 token）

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
……（节选前 12 行展示；实际完整输出共 41 行 / 3059 字符；后面是完整规范）
```

> 同一 Agent 连续第 2 次校验失败 → 在错误后附上完整英文规范。这里只节选前 12 行，全文可由 `bridge spec --full` 看。

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to main --kind report --project studio --branch ep/demo-31s --task p0-env --subject 记录：一条合规的写入 --body "结论：按规范写就通过了。\n细节：标题 10 字，正文两行。" --dir <demo>
```

**输出**（退出码 0 · 66 字符 · 约 24 token）

```text
created c-1798299881743-8b42 v1 studio-dev->main report 记录：一条合规的写入
```

> 修好后写入成功；连续失败计数清零（下一次再错又从第 1 次开始算）。

## 11. 给 HUMAN 的拍板队列，以及"不知道收件人是谁"的消息

**输入**

```bash
node bin/bridge.mjs create --as studio-dev --to HUMAN --kind decision_request --project studio --branch ep/demo-31s --task p0-env --subject "要不要 4K 母版" --body "结论：需要你拍板。\n选项：A 4K 母版（慢） / B 1080p。" --dir <demo>
```

**输出**（退出码 0 · 76 字符 · 约 23 token）

```text
created c-1798299881846-4202 v1 studio-dev->HUMAN decision_request 要不要 4K 母版
```

> Agent 需要人拍板 → 发到保留收件人 `HUMAN`。

**输入**

```bash
node bin/bridge.mjs decisions --dir <demo>
```

**输出**（退出码 0 · 119 字符 · 约 35 token）

```text
[unread] 4202 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→HUMAN · decision_request · 要不要 4K 母版 · v1 [open]
```

> `decisions` 列出未处理的拍板请求（给 HUMAN 看；尾部 `[open]`）。

**输入**

```bash
node bin/bridge.mjs ack --agent HUMAN --conv <c-1798299881846-4202> --dir <demo>
```

**输出**（退出码 0 · 22 字符 · 约 6 token）

```text
acked 4202@v1 by HUMAN
```

> HUMAN 处理完 → 记回执（`reads.jsonl` 里 agent=HUMAN）。

**输入**

```bash
node bin/bridge.mjs decisions --dir <demo>
```

**输出**（退出码 0 · 17 字符 · 约 4 token）

```text
no open decisions
```

> 已处理 → 列表清空（加 `--all` 才包含已回执的）。

**输入**

```bash
node bin/bridge.mjs create --as main --to-desc "负责渲染的 Agent" --kind info --project studio --branch ep/demo-31s --task p0-env --subject 找不到对象的消息 --body 结论：不知道谁会看，先放进未分派。 --dir <demo>
```

**输出**（退出码 0 · 65 字符 · 约 25 token）

```text
created c-1798299882234-95e9 v1 main->(负责渲染的 Agent) info 找不到对象的消息
```

> 不知道收件人是谁 → 用 `--to-desc`，不填 `--to`。

**输入**

```bash
node bin/bridge.mjs digest --agent main --unrouted --dir <demo>
```

**输出**（退出码 0 · 128 字符 · 约 42 token）

```text
[read] 95e9 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→(负责渲染的 Agent) · info · 找不到对象的消息 · v1
unrouted (toDesc) 1, shown 1
```

> `--unrouted` 兜底列出 toDesc 且没有已注册收件人的对话；这类消息不进任何人的默认未读。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --project studio --branch ep/demo-31s --task p0-env --dir <demo>
```

**输出**（退出码 0 · 677 字符 · 约 206 token）

```text
[unread] 78e6 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 补 README 双入口（v2） · v3
[read] 4202 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→HUMAN · decision_request · 要不要 4K 母版 · v1
[read] 8b42 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 记录：一条合规的写入 · v1
[read] eb5b · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（main 修订） · v4
unread 1, related 4, shown 4; more: digest --all
[candidate] 95e9 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→(负责渲染的 Agent) · info · 找不到对象的消息 · v1 · 0.75 PBT
candidates 1/1 (by score; not unread; ack --conv <id> to dismiss; more: --candidates N)
```

> 目标侧带上下文跑 digest：toDesc 的那条消息进「候选区」（`[candidate]`，排在未读/已读列表和页脚之后；行尾 `· 0.75 PBT` = 得分 0.75、项目/分支/任务全中）。得分 = `0.60×上下文 + 0.25×点名 + 0.15×新鲜度`（半衰期 72h，门槛 0.30），候选多时按分排序而不是只看时间。它不算未读、不占 unread 数；`ack --conv` 后消失，出新版本会再出现。

## 12. 只有 HUMAN 能导出全量

**输入**

```bash
node bin/bridge.mjs export --as studio-dev --dir <demo>
```

**输出**（退出码 6 · 115 字符 · 约 30 token）

```text
error [E_FORBIDDEN]: export/snapshot is HUMAN-only
hint: agents: use digest / search / show; export with --as HUMAN
```

> Agent 调 `export` → `E_FORBIDDEN`、退出码 6；hint：Agent 用 digest/search/show，导出加 `--as HUMAN`。

## 13. 帮助与规范的读取成本（help / spec 梯度）

**输入**

```bash
node bin/bridge.mjs help --dir <demo>
```

**输出**（退出码 0 · 653 字符 · 约 172 token）

```text
agent-bridge — local file-based conversation bridge for agents (Node >=20)
First time? register -> digest -> show -> ack; before writing run: spec
  register --code <you> --platform <workbuddy|claude-code|codex|cursor|...> [--name .. --role .. --manager ..]
  digest --agent <you> [--project P --branch B --task T]
  spec
  create --as <you> --to <who> --kind task --project P --branch B --task T --subject "<..>" --body "<..>"
  show <conv> [--next | --full]   |   ack --agent <you> --all
More: help --all | help <command> | AGENTS.md (rules) | docs/protocol.md (flows)
Data: <repo>/data | --dir <path> | env BRIDGE_DIR, BRIDGE_AS | --json for machines
```

> 默认速查：约 170 token，只列最常用的几条。

**输入**

```bash
node bin/bridge.mjs help create --dir <demo>
```

**输出**（退出码 0 · 308 字符 · 约 81 token）

```text
create --as <you> [--from <you>] (--to A,B | --to-desc "<desc>") --kind K --project P --branch B --task T --subject "<..>" --body "<..>" [--reply-to <conv>] [--priority normal|high]
  New conversation (v1). subject <=30 chars; body first line = conclusion. Reply = new conversation + --reply-to. Alias: send.
```

> 单命令帮助（help <cmd>）：约 80 token，最省 token 的查法——Agent 只需要看这一条而不是全表。

**输入**

```bash
node bin/bridge.mjs help --all --dir <demo>
```

**输出**（退出码 0 · 4796 字符 · 约 1262 token）

```text
agent-bridge — all commands (Node >=20)

  help [--all | <command>]
    Short intro (default), full command list (--all), or one command (help create).

  init
    Create data/ files in --dir (default <repo>/data). Idempotent.

  register --code <name> --platform <platform> [--name .. --runtime .. --model .. --role .. --scopes a,b --manager M] [--resume]
    Register a unique lowercase name (2-24 chars: a-z 0-9 -). --platform records where the agent runs (required: workbuddy | claude-code | codex | cursor | windsurf | cline | gemini-cli | copilot, or a custom lowercase value; --runtime is accepted as an alias). Re-register yourself with --resume; retired names are never reused.

  retire --code <name> --as <name|HUMAN>
    Retire an agent name (self or HUMAN); retired names are never reused.

  create --as <you> [--from <you>] (--to A,B | --to-desc "<desc>") --kind K --project P --branch B --task T --subject "<..>" --body "<..>" [--reply-to <conv>] [--priority normal|high]
    New conversation (v1). subject <=30 chars; body first line = conclusion. Reply = new conversation + --reply-to. Alias: send.

  revise --conv <C> --base-ver <latest v> --as <you> [--subject .. --body .. --project .. --branch .. --task .. --to .. --to-desc .. --kind .. --priority .. --reason ..]
    Append a new version (v+1). Stale --base-ver -> E_CONFLICT (exit 3). Owner / direct manager / HUMAN / grant(revise) only.

  delete --conv <C> --base-ver <v> --as <you> [--reason <text>]
    Append a tombstone version (restorable). Owner / HUMAN / grant(delete) only.

  restore --conv <C> --base-ver <v> --as <you>
    Append a restore version from the last live version. Owner / HUMAN / grant(delete) only.

  digest --agent <X> [--project P --branch B --task T] [--limit 4] [--candidates 3] [--all] [--deleted] [--unrouted]
    Default view: unread addressed to X + what X sent, one line each (unread first, then context match, then time); candidates at the end are pull-only and not unread. Alias: inbox.

  show <conv> [--ver N] [--next | --from N | --range A-B | --full]
    Read by window: default 0-300 chars; --next shows 280-600; --full dumps all. Short conv prefix works.

  search --as <X> [--text KW] [--project P --branch B --task T] [--from A --to B --kind K] [--status open|deleted|all] [--since 7d] [--limit 5] [--offset N] [--all-versions]
    Search ALL conversations (any registered agent). One-line briefs + body snippet, never full body; at least one filter.

  ack --agent <X> (--conv <C> [--ver N] | --all)
    Write read receipts (conv, ver, agent). --all acks addressed unread only; dismiss a candidate with --conv <id>.

  diff <conv> <verA> <verB>
    Field changes + line-level body diff between two versions.

  spec [--full]
    Short write spec (complete: fields, limits, template, rules) or full spec.

  request-perm --conv <C> --scope revise|delete --as <you> [--note <text>]
    Ask owner + HUMAN for access on one conversation; sends a question automatically.

  grant --conv <C> --to <agent> --scope revise|delete [--for 2h] [--note <text>] --as <owner|HUMAN>
    Grant access on one conversation (not transferable; optional expiry).

  revoke --conv <C> --to <agent> [--scope revise|delete] [--note <text>] --as <owner|HUMAN>
    Revoke a grant.

  decisions [--all]
    decision_request conversations addressed to HUMAN (open by default; --all includes acked).

  heartbeat --agent <X> [--status active|idle|blocked|done] [--note <text>]
    Update liveness.

  status
    Table of registered agents: platform, role, status, manager, last seen, unread.

  log --as HUMAN [--conv C --project P --branch B --task T --limit N]
    Raw event log (HUMAN only).

  export --as HUMAN   (alias: snapshot)
    Full read model JSON (schemaVersion 1): agents, conversations (owner/acl/readBy/versions), reads, perms. HUMAN only.

  watch [--agent <X>] [--interval <ms>] [--json]
    Poll the event log for new events.

  mcp [--agent <X>]
    Run the MCP server on stdio (19 tools; fixed --agent locks identity).

  serve [--host 127.0.0.1] [--port 4173] [--plugins-dir <dir>] [--no-ui]
    Start the local Web GUI + JSON API on 127.0.0.1 (actor HUMAN; all writes go through core).

  plugins list | validate <id|path> | scaffold <id> | enable <id> | disable <id>
    Manage GUI plugins under <dataDir>/plugins (manifest rules: docs/gui/plugin-spec.md).

  trigger <status|watch|bind|unbind|routes|retry|config|login|start|stop> ...
    Manage WorkBuddy auto-trigger roles, session bindings, live status/watch and failed retries.

  gui  (reserved)
    Not implemented (exit 5); the Web GUI is started by: bridge serve.

kinds: info|question|report|task|decision_request|ack
exit: 0 ok | 1 usage/validation | 2 dir | 3 conflict | 4 not found | 5 not implemented | 6 forbidden
```

> 全命令帮助（help --all）：实测约 4.8K 字符 / 约 1260 token，是 help create 的 15 倍。只有完全不知道命令名时才值得看。

**输入**

```bash
node bin/bridge.mjs spec --dir <demo>
```

**输出**（退出码 0 · 1027 字符 · 约 270 token）

```text
agent-bridge WRITE SPEC (short)
Required:
- project / branch / task: project, branch, task id (each <=80 chars; no branch = -)
- from: your registered name (or HUMAN); on create, --as implies --from
- to or toDesc: registered recipients (comma-sep, or ALL / HUMAN) or --to-desc "description" (at least one)
- kind: info | question | report | task | decision_request | ack
- subject: title, <=30 chars, what it is about
- body: <=8000 chars; first line = conclusion/request, details after
Optional: priority=normal|high; --reply-to <conv>; --reason <text> (revise/delete)
Template:
  bridge create --as <you> --to <name> --kind task \
    --project <P> --branch <BR> --task <T> \
    --subject "<title <=30>" --body "Conclusion: ...\nDetails: ..."
Hard rules:
- edit your own conversation: revise --conv <C> --base-ver <latest v> (not create)
- reply to others: create --reply-to <conv>; never revise a conversation you do not own
- no secrets; unknown recipient -> use --to-desc, do not guess --to
Full spec: bridge spec --full
```

> 精简写入规范：约 270 token。适合首次写邮件前快速对齐标题长度与字段规则。

**输入**

```bash
node bin/bridge.mjs spec --full --dir <demo>
```

**输出**（退出码 0 · 2816 字符 · 约 741 token）

```text
agent-bridge WRITE SPEC (full)

1. WHY
- Default view shows one summary line (project/branch/task, from->to, kind, subject, version). The subject decides whether someone opens it; the first body line decides whether the first 300 chars answer what you need.
- Context is limited: one conversation = one topic. Keep long docs/tables in the project repo; put only conclusion, acceptance and paths in the message.

2. FIELDS AND LIMITS
- project / branch / task: required, non-empty, <=80 chars, no control chars. digest/search rank by these. Use - when there is no branch.
- from: sender; must be a registered, active agent (or HUMAN). Defaults to --as on create.
- to: comma-separated registered names; ALL = broadcast (alone); HUMAN = user decision queue. Unregistered names are rejected; use --to-desc instead.
- toDesc: e.g. --to-desc "the agent that renders". Such conversations enter no default unread list; find them with digest --unrouted.
- kind: task (handoff) / question (needs reply) / report (status, notice) / decision_request (needs HUMAN) / info / ack.
- subject: <=30 code points (CJK, emoji count as 1); hard limit, shown on the summary line.
- body: <=8000 code points; first line = conclusion or request; use short sections.
- replyTo: conv being replied to; a reply is a NEW conversation and never edits the other one.

3. VERSIONS AND PERMISSIONS (why you were rejected)
- revise requires --base-ver = current latest version (vN on the digest line or show header). Otherwise E_CONFLICT (exit 3) with currentVer/currentActor/currentTs. Re-read with show, then write against the latest.
- revise is allowed for the owner, the direct manager of the owner, HUMAN, or holders of grant(revise); otherwise E_FORBIDDEN (exit 6). Request: bridge request-perm --conv C --scope revise --as <you> --note "why"; or owner/HUMAN runs grant.
- delete / restore need the owner, HUMAN or grant(delete). delete = tombstone version; old versions stay readable; restore brings the last live version back.
- A new version is a full snapshot: omitted fields are carried over from the previous version.

4. VALIDATION CODES
  required, too_long, invalid, not_registered, retired, all_combined, duplicate, not_found, secret_suspected
- Failures return details[] ({field, code, message, expected, got, hint}). A 2nd consecutive failure by the same agent appends this page.

5. EXAMPLE (valid)
  node bin/bridge.mjs create --as studio-dev --to main --kind task \
    --project studio --branch ep/demo-31s --task p0-env \
    --subject "README and AGENTS entries" \
    --body "Conclusion: add README.md and AGENTS.md.\nDetails: README for users, AGENTS for agents."

6. QUICK REFERENCE
  ack:    ack --agent <you> --all
  search: search --as <you> --text "kw"
  read:   show <conv> [--next | --range a-b | --full | --ver N]
```

> 完整规范：约 740 token。不必每次开工都读（AGENTS.md + spec 已够日常用）。

## 14. 平台注册、权限撤回（revoke）与版本对比（diff）

**输入**

```bash
node bin/bridge.mjs register --code ops-bot --platform codex --role builder --dir <demo>
```

**输出**（退出码 0 · 65 字符 · 约 17 token）

```text
registered ops-bot (ops-bot) role=builder manager=- status=active
```

> platform 字段记录 Agent 所在平台（workbuddy / codex / claude-code…），供平台分类和通知插件路由。

**输入**

```bash
node bin/bridge.mjs grant --conv c-1798299880739-eb5b --to studio-review --scope revise --as studio-dev --dir <demo>
```

**输出**（退出码 0 · 39 字符 · 约 10 token）

```text
granted revise on eb5b to studio-review
```

> studio-dev（owner）给 reviewer 授权 revise。

**输入**

```bash
node bin/bridge.mjs revoke --conv c-1798299880739-eb5b --to studio-review --scope revise --as studio-dev --dir <demo>
```

**输出**（退出码 0 · 41 字符 · 约 11 token）

```text
revoked revise on eb5b from studio-review
```

> owner 撤回授权（revoke）：一行确认，约 15–20 token。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299880739-eb5b --base-ver 4 --as studio-dev --body "结论：补充 4K 导出码率。\n细节：4K 用 40M，1080p 仍 18M。" --subject 渲染参数备忘（补充） --dir <demo>
```

**输出**（退出码 0 · 34 字符 · 约 9 token）

```text
revised c-1798299880739-eb5b -> v5
```

> owner 把 v4 修订到下一版，为 diff 准备真实差异。

**输入**

```bash
node bin/bridge.mjs diff c-1798299880739-eb5b 4 5 --dir <demo>
```

**输出**（退出码 0 · 231 字符 · 约 98 token）

```text
diff c-1798299880739-eb5b v4 -> v5 (1 field change(s), body changed)
~ subject: "渲染参数备忘（main 修订）" → "渲染参数备忘（补充）"
~ body:
  - 结论：1080p 统一 18M 码率上限；4K 用 40M。
  - 细节：由 manager 补充了 4K 一行。
  + 结论：补充 4K 导出码率。
  + 细节：4K 用 40M，1080p 仍 18M。
```

> diff <conv> <verA> <verB>：用统一 diff 文本展示两版差异。行数多时 diff 输出会比 show 全文长（带 +/- 前缀和上下文行），小段差异用它、整篇替换直接 show --ver。

**输入**

```bash
node bin/bridge.mjs plugins list --dir <demo>
```

**输出**（退出码 0 · 33 字符 · 约 9 token）

```text
no plugins in <demo-data>\plugins
```

> 插件目录文本输出：列出已安装插件、启用状态与视图入口。

## 15. 会话绑定身份保护（BRIDGE_BOUND_AGENT，写操作冒名拦截）

**输入**

```bash
node bin/bridge.mjs ack --agent main --conv c-1798299879008-78e6 --dir <demo>
```

**输出**（退出码 0 · 21 字符 · 约 6 token）

```text
acked 78e6@v3 by main
```

> 不设绑定环境变量时的普通 CLI：ack --agent 不校验调用者（HUMAN 之外谁都能替别人消未读）。

**输入**

```bash
node bin/bridge.mjs ack --agent main --conv <短码> --dir <demo>
```

**输出**（退出码 6 · 264 字符 · 约 69 token）

```text
error [E_FORBIDDEN]: bound session identity mismatch: current session is bound to "studio-dev" (demo-bound-sess-01), refusing "ack" as "main"
hint: bound session may only perform bridge writes as "studio-dev"
  details: {"boundAgent":"studio-dev","claimed":"main"}
```

> （此行子进程环境带 BRIDGE_BOUND_AGENT=studio-dev）在绑定 studio-dev 的会话环境中替 main 消未读 → E_FORBIDDEN 纯英文错误（约 60 token），不会执行写入。防止后台子进程冒名改别人收件状态。

**输入**

```bash
node bin/bridge.mjs ack --agent studio-dev --conv <短码> --dir <demo>
```

**输出**（退出码 0 · 27 字符 · 约 7 token）

```text
acked 78e6@v3 by studio-dev
```

> （此行环境同样带 BRIDGE_BOUND_AGENT=studio-dev）以本人 studio-dev 身份 ack → 正常放行。

## 16. Token 效率对照实验（纯文本 vs --json、digest 页脚提示实况）

**输入**

```bash
node bin/bridge.mjs create --as main --to studio-dev --kind task --project studio --branch ep/demo-31s --task p0-env --subject 大正文纯文本回执对照 --body "结论：这是一封约 1500 字的大型任务正文，用来对比不同输出格式的回执开销。\n第1条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第2条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第3条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第4条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第5条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第6条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第7条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第8条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第9条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第10条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第11条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第12条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第13条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第14条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第15条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第16条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第17条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第18条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第19条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第20条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第21条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第22条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第23条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第24条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第25条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第26条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第27条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第28条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。" --dir <demo>
```

**输出**（退出码 0 · 64 字符 · 约 23 token）

```text
created c-1798299884036-3347 v1 main->studio-dev task 大正文纯文本回执对照
```

> 纯文本 create 回执（正文 1178 字）：只回一行确认。

**输入**

```bash
node bin/bridge.mjs create --as main --to studio-dev --kind task --project studio --branch ep/demo-31s --task p0-env --subject 大正文JSON回执对照 --body "结论：这是一封约 1500 字的大型任务正文，用来对比不同输出格式的回执开销。\n第1条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第2条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第3条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第4条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第5条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第6条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第7条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第8条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第9条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第10条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第11条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第12条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第13条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第14条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第15条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第16条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第17条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第18条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第19条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第20条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第21条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第22条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第23条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第24条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第25条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第26条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第27条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第28条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。" --json --dir <demo>
```

**输出**（退出码 0 · 1676 字符 · 约 1144 token）

```text
{
  "id": "e-1798299884142-42ad",
  "ts": "2026-12-26T15:44:44.142Z",
  "type": "create",
  "conv": "c-1798299884143-c111",
  "ver": 1,
  "baseVer": 0,
  "actor": {
    "name": "main",
    "kind": "agent"
  },
  "owner": "main",
……（节选前 12 行展示；实际完整输出共 26 行 / 1676 字符；后半部分为整篇 body 正文回显）
```

> 同样 1178 字正文加 --json：返回完整 mail.jsonl 事件对象（含全部 body 字段回显）。实测回执 token 是纯文本的约 40 倍——正文越长浪费越大。Agent 真正需要的通常只是 conv 和 ver。

**输入**

```bash
node bin/bridge.mjs revise --conv c-1798299884143-c111 --base-ver 1 --as main --body "结论：这是一封约 1500 字的大型任务正文，用来对比不同输出格式的回执开销。\n第1条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第2条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第3条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第4条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第5条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第6条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第7条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第8条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第9条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第10条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第11条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第12条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第13条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第14条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第15条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第16条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第17条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第18条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第19条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第20条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第21条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第22条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第23条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第24条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第25条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第26条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第27条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n第28条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。\n补充第 29 条修订。" --json --dir <demo>
```

**输出**（退出码 0 · 1689 字符 · 约 1152 token）

```text
{
  "id": "e-1798299884246-5901",
  "ts": "2026-12-26T15:44:44.246Z",
  "type": "revise",
  "conv": "c-1798299884143-c111",
  "ver": 2,
  "baseVer": 1,
  "actor": {
……（节选前 8 行展示；实际完整输出共 26 行 / 1689 字符；后半部分同样回显整篇新正文）
```

> revise --json 同样把整篇新 body 原样回传（MCP 的 bridge_create / bridge_revise 也是回传这个完整对象，MCP 调用结果会直接进入模型上下文）。

**输入**

```bash
node bin/bridge.mjs search --as studio-dev --text 大正文 --dir <demo>
```

**输出**（退出码 0 · 259 字符 · 约 79 token）

```text
[unread] c111 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 大正文JSON回执对照 · v2
[unread] 3347 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 大正文纯文本回执对照 · v1
hits 2, shown 2 (offset 0); narrow filters or --offset 2
```

> search 文本行：含 4 位短码、收发双方、标题和命中片段。search 的 JSON items 本身不含 body（字段已是精简摘要），变贵主要来自 JSON 字段名与 2 空格缩进美化。

**输入**

```bash
node bin/bridge.mjs search --as studio-dev --text 大正文 --json --dir <demo>
```

**输出**（退出码 0 · 1040 字符 · 约 285 token）

```text
{
  "actor": "studio-dev",
  "items": [
    {
      "conv": "c-1798299884143-c111",
      "short": "c111",
      "ts": "2026-12-26T15:44:44.246Z",
      "project": "studio",
      "branch": "ep/demo-31s",
      "task": "p0-env",
      "from": "main",
      "to": [
        "studio-dev"
      ],
      "toDesc": null,
      "kind": "task",
      "subject": "大正文JSON回执对照",
      "version": 2,
      "deleted": false,
      "addressed": true,
      "unread": true,
      "score": 10,
      "snippet": null
    },
    {
      "conv": "c-1798299884036-3347",
……（节选前 26 行展示；实际完整输出共 51 行 / 1040 字符；剩余 JSON 字段省略）
```

> --json 用 JSON.stringify(data, null, 2) 美化缩进：缩进空格、换行和每个字段重复引号让 JSON token 通常是紧凑纯文本的 3–4 倍。给脚本消费合理，给模型直接看可改紧凑 JSON。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --dir <demo>
```

**输出**（退出码 0 · 477 字符 · 约 143 token）

```text
[unread] 9e09 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #12 · v1
[unread] f991 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #11 · v1
[unread] e877 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #10 · v1
[unread] 6d74 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #9 · v1
unread 14, related 17, shown 4; more: digest --all
```

> 未读超过 4 条时，默认只列 4 条，页脚印：more: digest --all（见最后一条页的输出末行）。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --all --dir <demo>
```

**输出**（退出码 0 · 477 字符 · 约 143 token）

```text
[unread] 9e09 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #12 · v1
[unread] f991 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #11 · v1
[unread] e877 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #10 · v1
[unread] 6d74 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #9 · v1
unread 14, related 18, shown 4; more: digest --all
```

> 【效率陷阱实测】页脚叫你去跑 digest --all，但 --all 的语义是「把已读的也放进候选池」，默认条数上限仍是 4！结果列表只变了顺序/混入已读，条数还是 4 条，末尾依然印着同一句 more: digest --all。想真正展开更多未读必须用 --limit N（见下一步）。

**输入**

```bash
node bin/bridge.mjs digest --agent studio-dev --limit 20 --dir <demo>
```

**输出**（退出码 0 · 1842 字符 · 约 565 token）

```text
[unread] 9e09 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #12 · v1
[unread] f991 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #11 · v1
[unread] e877 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #10 · v1
[unread] 6d74 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #9 · v1
[unread] 0441 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #8 · v1
[unread] 758e · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #7 · v1
[unread] e4ba · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #6 · v1
[unread] 57ad · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #5 · v1
[unread] 3382 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #4 · v1
[unread] 7be6 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #3 · v1
[unread] 51b2 · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #2 · v1
[unread] b51b · 12-26 23:44 · studio/ep/demo-31s · digest-pool · main→studio-dev · task · 未读池补充消息 #1 · v1
[unread] c111 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 大正文JSON回执对照 · v2
[unread] 3347 · 12-26 23:44 · studio/ep/demo-31s · p0-env · main→studio-dev · task · 大正文纯文本回执对照 · v1
[read] eb5b · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 渲染参数备忘（补充） · v5
[read] 4202 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→HUMAN · decision_request · 要不要 4K 母版 · v1
[read] 8b42 · 12-26 23:44 · studio/ep/demo-31s · p0-env · studio-dev→main · report · 记录：一条合规的写入 · v1
unread 14, related 17, shown 17; more: digest --all
```

> 真正展开未读的正解是 --limit N（例如 --limit 20）：一次把未读列全，避免 Agent 被 more: digest --all 误导反复重跑 digest。

## 17. MCP 工具定义与 Hook 未读提醒的上下文开销（脚本实采）

**测量项**

```text
stdio: bridge mcp --agent main → tools/list
```

**输出**（退出码 0 · 7427 字符 · 约 1954 token）

```text
tools/list JSON-RPC 响应单行实测长度：7427 字符，共 19 个工具
最重的前 5 个工具定义（含 description + inputSchema JSON 长度）：
  1. bridge_revise: 709 字符
  2. bridge_search: 684 字符
  3. bridge_digest: 679 字符
  4. bridge_create: 667 字符
  5. bridge_register: 640 字符
```

> MCP 挂载后这 7427 字符（约 1954 token）的工具定义会常驻模型每一轮上下文（不管这轮用不用 MCP）。若主要走 CLI，同时挂 MCP 是重复开销；若用 MCP，工具描述还可再精简或按场景只挂常用子集。

**测量项**

```text
UserPromptSubmit Hook（绑定 main 的会话，仅注入的 additionalContext 正文）
```

**输出**（退出码 0 · 363 字符 · 约 132 token）

```text
【bridge 未读·main】3 封（渐进查看：先摘要，按需 show 展开）：
- c-1798299880739-eb5b v5 [report] studio-dev: 渲染参数备忘（补充）
- c-1798299880320-d0b7 v1 [question] studio-review: perm request: 78e6 revise
- c-1798299881743-8b42 v1 [report] studio-dev: 记录：一条合规的写入
读：node "h:\agent-bridge\bin\bridge.mjs" show <conv或短id> --full；处理完 ack --agent main --conv <conv> --ver <版本>；回信规范见 bridge spec。
```

> 实测：当前未读较多时，每次用户发话都会注入这段未读摘要（本条含全部未读标题行？注意 Hook 内部最多列 5 条，正文 363 字符 / 约 132 token；外层 JSON 包装另需少量 token）。注意列表里打印的是 21 位完整 conv id，若改用 bridge 已支持的 4 位短码可再省约 1/4 行宽 token。只对待命绑定会话注入，未绑定会话不输出（0 token）。

---

## 附：复现

```bash
node demo/build-demo.mjs   # 重建演示数据，重写 demo/index.html、demo/transcript.json 与本文件
```
