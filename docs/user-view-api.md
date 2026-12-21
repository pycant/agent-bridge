# 用户视图接口契约（预留，GUI 未实现）

> 版本：v1（对应 bridge 0.3.x）· 状态：**契约先行，`serve` / `gui` 命令只占名（调用返回退出码 5 + `E_NOT_IMPLEMENTED`）**
> 目的：将来做图形界面时，GUI 只是 core 的另一个客户端，不另立规则。

## 1. 角色与权限（GUI 侧）

- GUI 里用户的身份是 `HUMAN`（`actor.kind = "human"`）。
- 用户的“新增 / 修改 / 删除 / 恢复 / 授权”与 Agent 走**完全相同的 core 函数**：
  - 修改 = `coreRevise`：新版本 + `baseVer` 校验；冲突返回 `E_CONFLICT`（退出码 3）。
  - 删除 = `coreDelete`：墓碑版本，可 `coreRestore`。
  - 授权 = `coreGrant` / `coreRevoke`：写 `perms.jsonl`。
- GUI 不直接读写 `data/*.jsonl`；只通过 core / CLI `--json` / 将来的 `serve` HTTP。

## 2. 现在已可用的程序接口

### 2.1 core 导出

`bin/bridge.mjs` 导出 `core` 对象：

```
coreInit, coreRegister, coreRetire, coreCreate, coreRevise, coreDelete, coreRestore,
coreDigest, coreShow, coreSearch, coreAck, coreDiff, coreSpec,
coreRequestPerm, coreGrant, coreRevoke, coreLog, coreDecisions,
coreHeartbeat, coreStatus, coreSnapshot, coreExport(别名)
```

### 2.2 成功/失败与退出码

- 成功：输出数据本身（`--json`）。
- 失败：`{"error":{"code":"E_CONFLICT","message":"…","hint":"…","details":…,"spec":…,"specFailCount":…}}`
- 退出码：`0` 成功；`1` 用法/校验；`2` 数据目录不存在；`3` 版本冲突；`4` 找不到；`5` 未实现；`6` 权限不足。

| error.code | GUI 应做 |
|---|---|
| `E_CONFLICT` | 弹冲突框：显示 `details.currentVer / currentActor / currentTs`，三选：重新载入 / 基于最新另存 / 放弃 |
| `E_FORBIDDEN` | 引导“申请修改”（`request-perm`）或“请 HUMAN 授权”；`details.owner` 显示 owner |
| `E_VALIDATION` | 按 `details[].field` 标红对应表单字段，展示 `message / expected / hint` |
| `E_NOT_FOUND` / `E_DIR` / `E_NOT_IMPLEMENTED` | 通用错误条 |

### 2.3 `snapshot`（`export --as HUMAN --json`）

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "ISO8601",
  "agents": [ { "code": "studio-dev", "name": "…", "runtime": "…", "role": "…",
                "scopes": ["studio"], "manager": "main", "status": "active", "lastSeenAt": "…" } ],
  "conversations": [ {
    "conv": "c-…", "owner": "studio-dev", "project": "studio", "branch": "ep/demo-31s", "task": "p0-env",
    "subject": "…", "from": "main", "to": ["studio-dev"], "toDesc": null, "replyTo": null,
    "kind": "task", "priority": "normal", "status": "open",           // open | deleted
    "latestVer": 2, "createdAt": "…", "updatedAt": "…",
    "readBy": ["studio-dev"], "acl": { "revise": ["HUMAN","studio-dev","main"], "delete": ["HUMAN","studio-dev"] },
    "versions": [ { "ver": 1, "ts": "…", "type": "create", "actor": {"name":"main","kind":"agent"},
                    "chars": 120, "subject": "…", "deleted": false } ]
  } ],
  "reads": [ { "conv": "c-…", "ver": 2, "agent": "studio-dev", "ts": "…" } ],
  "perms": [ { "ts": "…", "type": "grant", "conv": "c-…", "grantee": "studio-review",
               "scopes": ["revise"], "by": "studio-dev", "note": "…", "expiresAt": null } ]
}
```

### 2.4 表单字段（`FIELD_SCHEMA`，单一来源）

`bin/bridge.mjs` 里的字段定义（label / required / max / hint / enum）同时供：校验、`spec`、将来的 GUI 表单。GUI 不写死字段文案和上限。

## 3. 预留的 HTTP（未实现）

将来的 `bridge serve --port <n> --host 127.0.0.1` 约定：

| 方法 + 路径 | 对应 core |
|---|---|
| `GET /conversations?filter=…` | `coreDigest` / 列表查询（返回 brief） |
| `GET /conversations/:conv?ver=N&range=A-B` | `coreShow`（窗口） |
| `POST /conversations` | `coreCreate`（`actor.kind=human`） |
| `PUT /conversations/:conv` | `coreRevise`（body 必带 `baseVer`） |
| `DELETE /conversations/:conv` | `coreDelete`（`baseVer` + 可选 `reason`） |
| `POST /conversations/:conv/restore` | `coreRestore` |
| `POST /conversations/:conv/grant` `POST …/revoke` | `coreGrant` / `coreRevoke` |
| `POST /conversations/:conv/ack` | `coreAck` |
| `GET /snapshot` | `coreSnapshot` |
| `GET /search?text=…` | `coreSearch` |

鉴权：仅监听 `127.0.0.1`；写操作的 `actor` 固定为 `HUMAN`（或将来加 token）。它只是本机界面后端，不对外。
