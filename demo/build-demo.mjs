import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Rebuilds the demo transcript (markdown + JSON + offline HTML).
// Usage: node demo/build-demo.mjs   (from the repo root)
// Demo data goes to a temp dir; it never touches ./data.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'bridge.mjs');
const D = path.join(os.tmpdir(), 'agent-bridge-demo-data');
const DEMO_DIR = path.join(ROOT, 'demo');
const DOC_MD = path.join(DEMO_DIR, 'README.md');
const DEMO_HTML = path.join(DEMO_DIR, 'index.html');
const TRANSCRIPT = path.join(DEMO_DIR, 'transcript.json');
const TEMPLATE = path.join(DEMO_DIR, 'template.html');

fs.rmSync(D, { recursive: true, force: true });
fs.mkdirSync(DEMO_DIR, { recursive: true });

const transcript = {
  title: 'agent-bridge · Agent 输入 / 输出实录',
  generatedAt: new Date().toISOString(),
  node: process.version,
  sections: []
};

let cur = null;
function section(title) {
  cur = { id: `s${transcript.sections.length + 1}`, title, steps: [] };
  transcript.sections.push(cur);
}

function quoteArg(a) {
  const s = String(a);
  return /[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"` : s;
}

function run(args, { display, json = false, env = null } = {}) {
  const argv = [BIN, ...args, '--dir', D];
  if (json) argv.push('--json');
  const r = spawnSync(process.execPath, argv, { encoding: 'utf8', env: env ? { ...process.env, ...env } : process.env });
  // Keep the generated transcript free of local absolute paths (e.g. the temp dir).
  const scrub = (s) => String(s || '').trimEnd().split(D).join('<demo-data>').split(D.replace(/\\/g, '/')).join('<demo-data>');
  return {
    cmd: display || args.map(quoteArg).join(' '),
    code: r.status,
    stdout: scrub(r.stdout),
    stderr: scrub(r.stderr),
    json
  };
}

function estTokens(text) {
  let cjk = 0, other = 0;
  for (const ch of String(text || '')) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) cjk += 1; else other += 1;
  }
  return Math.round(cjk * 0.9 + other / 3.8);
}

function step(r, { comment = '', maxLines, tailTitle, badgeLabel } = {}) {
  const whole = r.json ? r.stdout : (r.code === 0 ? r.stdout : (r.stderr || r.stdout));
  const lines = whole.split('\n');
  const chars = whole.length;
  const tokens = estTokens(whole);
  let out = whole;
  let truncated = false;
  if (maxLines && lines.length > maxLines) {
    truncated = true;
    out = [...lines.slice(0, maxLines), `……（节选前 ${maxLines} 行展示；实际完整输出共 ${lines.length} 行 / ${chars} 字符${tailTitle ? `；${tailTitle}` : ''}）`].join('\n');
  }
  cur.steps.push({ cmd: r.cmd, code: r.code, json: r.json, out, lines: lines.length, chars, tokens, truncated, comment, badgeLabel });
}

// Push a measured (non-standard-argv) record, e.g. MCP stdio payload or Hook output.
function measuredStep(label, outText, fullChars, fullTokens, { code = 0, comment = '', badgeLabel } = {}) {
  cur.steps.push({ cmd: label, code, json: false, out: outText, lines: outText.split('\n').length, chars: fullChars, tokens: fullTokens, truncated: true, comment, badgeLabel: badgeLabel || '实采测量' });
}

const items = Array.from({ length: 18 }, (_, i) => `${i + 1}. 第 ${i + 1} 条细节：把编号 ${i + 1} 的信息写进对应文件，并在验收清单里核对。`);
const longBody = ['结论：先把 studio 的双入口文档补齐——README.md 给用户看，AGENTS.md 给 Agent 看；所有数字只指向 studio.config.json。', '细节：', ...items].join('\n');
const longLen = Array.from(longBody).length;

// 1
section('1. 注册：首次、重名、续用');
step(run(['init'], { display: 'init' }), { comment: '建 `data/` 四件套（agents/mail/reads/perms），可重复执行。' });
step(run(['register', '--code', 'main', '--platform', 'workbuddy', '--name', 'Main Agent', '--role', 'lead']), { comment: '注册主 Agent `main`。' });
step(run(['register', '--code', 'studio-dev', '--name', 'Studio Dev', '--platform', 'codex', '--role', 'builder', '--scopes', 'studio', '--manager', 'main']), { comment: '注册 `studio-dev`，并声明直属上级 `--manager main`（只给 main 对 studio-dev 对话的 revise 权）。' });
step(run(['register', '--code', 'studio-review', '--name', 'Studio Review', '--platform', 'claude-code', '--role', 'reviewer', '--scopes', 'studio']), { comment: '注册 `studio-review`（不在 manager 关系里，改别人的对话需要授权）。' });
step(run(['register', '--code', 'studio-dev']), { comment: '重名且没加 `--resume` → 报 `E_DUPLICATE_NAME`，退出码 1；hint 直接告诉 Agent 怎么续用。' });
step(run(['register', '--code', 'studio-dev', '--resume']), { comment: '同名本人续用加 `--resume` → 通过。' });

// 2
section('2. 开工：发一条对话，另一侧看默认视图');
const rCreate = run(['create', '--as', 'main', '--to', 'studio-dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '补 README 双入口', '--body', longBody], { display: `create --as main --to studio-dev --kind task --project studio --branch ep/demo-31s --task p0-env --subject "补 README 双入口" --body "<${longLen} 字正文，完整内容见 §3>"` });
step(rCreate, { comment: `创建成功：输出给 Agent 一行确认（conv id、版本 v1、谁发给谁、标题）。正文共 ${longLen} 个字。` });
const cid1 = rCreate.stdout.match(/created (c-[0-9a-z-]+)/)[1];
step(run(['digest', '--agent', 'studio-dev', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env']), { comment: '`studio-dev` 开工只跑这一条：默认池 = 发给它的未读 + 它发的；排序 = 收件对象（发给我的未读最前）→ 项目/分支/任务匹配 → 时间；默认 4 条，一行一条，约 60 字，不打印正文。' });

// 3
section('3. 读正文：300 字 → 280–600 → 全文');
step(run(['show', cid1]), { comment: '默认窗口 0–300 个码点；尾部直接告诉 Agent"后续多少字、下一段命令是什么、怎么看旧版"。' });
step(run(['show', cid1, '--next']), { comment: '`--next` 等价从 300 继续：显示 280–600（前 20 字重叠用于衔接），标出"重叠 20 字"。' });
step(run(['show', cid1, '--range', '600-900']), { comment: '任意区间用 `--range A-B`；这里请求 600–900，但正文总长只有 800，所以实际显示 580–800（含 20 字重叠），末尾提示"已到末尾"。' });
step(run(['show', cid1, '--full']), { comment: `全文一次给完（${longLen} 字）。`, maxLines: 34, tailTitle: '正文在此结束' });

// 4
section('4. 回执：读完确认，未读归零');
step(run(['ack', '--agent', 'studio-dev', '--conv', cid1]), { comment: '回执写到 `reads.jsonl`（不改消息本身），记的是 `(conv, ver=1, agent)`。' });
step(run(['digest', '--agent', 'studio-dev']), { comment: '已读且未参与 → 不再出现在默认视图里。' });

// 5
section('5. 修改 = 新版本；拿旧版本号写会被拒');
step(run(['revise', '--conv', cid1, '--base-ver', '1', '--as', 'main', '--subject', '补 README 双入口（v2）', '--body', '结论：v2 修订版——把"补 README 双入口"拆成三小步。\n细节：其余条目沿用 v1；旧版仍可用 --ver 1 读。']), { comment: 'owner 是 main，可以改；写新版本 v2，旧版 v1 永久保留。' });
step(run(['digest', '--agent', 'studio-dev']), { comment: 'dev 只回过执到 v1，v2 出来后自动重新变成未读（版本号变了）。' });
const staleArgs = ['revise', '--conv', cid1, '--base-ver', '1', '--as', 'main', '--body', '结论：拿旧版本号写的尝试'];
step(run(staleArgs), { comment: '拿旧 `--base-ver 1` 写 → `E_CONFLICT`、退出码 3；hint 直接给出"重读 + 用 2"；日志一行都没加。' });
step(run(staleArgs, { json: true }), { comment: '同一次冲突的 `--json` 机器可读形态（Agent 走程序/MCP 时看到的）：错误对象带 code / hint / details（currentVer、currentActor、currentTs）。' });

// 6
section('6. 权限：非 owner 改不动 → 申请 → 授权 → 再改');
step(run(['revise', '--conv', cid1, '--base-ver', '2', '--as', 'studio-review', '--body', '结论：reviewer 想直接改']), { comment: '`studio-review` 不是 owner、不是 manager、没有 grant → `E_FORBIDDEN`、退出码 6；hint 里直接给出申请命令和授权命令，Agent 不用猜。' });
step(run(['request-perm', '--conv', cid1, '--scope', 'revise', '--as', 'studio-review', '--note', '校对错别字']), { comment: '申请 = 自动给 owner(main) 和 HUMAN 各发一条 question（带 `perm` 字段与 `replyTo`）。输出告诉申请者：发给谁、生成的是哪条 question。' });
step(run(['digest', '--agent', 'main', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env']), { comment: 'main 的默认视图：最上面就是发给它未读的"perm request"（收件对象优先）；自己发的消息也列出但标 `[read]`。' });
step(run(['grant', '--conv', cid1, '--to', 'studio-review', '--scope', 'revise', '--as', 'main', '--note', '校对']), { comment: 'owner 授权：写 `perms.jsonl`；文本输出只有一行确认，`--json` 的 data 里还会带授权后的 acl（revise / delete 名单）。' });
step(run(['revise', '--conv', cid1, '--base-ver', '2', '--as', 'studio-review', '--body', '结论：reviewer 校对后的 v3。\n细节：只改了措辞。']), { comment: '拿到 grant 后放行，成为 v3；actor 记录为 studio-review，owner 仍是 main。' });

// 7
section('7. manager：直属上级可改下属的对话，但仅限 revise');
const rC2 = run(['create', '--as', 'studio-dev', '--to', 'main', '--kind', 'report', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '渲染参数备忘', '--body', '结论：1080p 导出统一加 18M 码率上限。\n细节：参数写在 studio.config.json，不在消息里重复。']);
step(rC2, { comment: '`studio-dev` 自己发的一条记录（owner = studio-dev）。' });
const cid2 = rC2.stdout.match(/created (c-[0-9a-z-]+)/)[1];
step(run(['revise', '--conv', cid2, '--base-ver', '1', '--as', 'main', '--subject', '渲染参数备忘（main 修订）', '--body', '结论：1080p 统一 18M 码率上限；4K 用 40M。\n细节：由 manager 补充了 4K 一行。']), { comment: '`studio-dev` 注册时写了 `--manager main`，所以 main 能直接修订 → 成为 v2，actor=main，owner 仍是 studio-dev。' });
step(run(['delete', '--conv', cid2, '--base-ver', '2', '--as', 'main']), { comment: 'manager 不能 delete（只给了 revise）→ `E_FORBIDDEN`、退出码 6；hint 指向 owner / HUMAN / grant(delete)。' });

// 8
section('8. 删除 = 墓碑版本，可恢复');
step(run(['delete', '--conv', cid2, '--base-ver', '2', '--as', 'studio-dev', '--reason', '演示墓碑']), { comment: 'owner 删除 → 追加 v3（type=delete）；不物理删任何一行。' });
step(run(['digest', '--agent', 'studio-dev', '--deleted']), { comment: '默认视图隐藏已删；加 `--deleted` 才看到 `[deleted]` 行。' });
step(run(['restore', '--conv', cid2, '--base-ver', '3', '--as', 'studio-dev']), { comment: '恢复 → 追加 v4（type=restore），内容取最近一个非删除版本（v2）。' });

// 9
section('9. 查询：digest 里没有时，任何一个已注册 Agent 都能搜全部');
step(run(['search', '--as', 'studio-review', '--text', '码率']), { comment: '返回仍与 digest 相同的一行摘要 + 正文命中 ≤60 字片段（【】标出命中），不返回正文；尾部给命中数与翻页提示。这里显示 `[read]` 只表示"相对调用者不是未读"。' });
step(run(['search', '--as', 'studio-review']), { comment: '一个条件都不给 → `E_USAGE`，hint 指向 digest；防止一次倾倒全部。' });

// 10
section('10. 写入规范：第一次错给精简报错，连续第二次错才附完整规范');
const badCreate = ['create', '--as', 'studio-dev', '--to', 'main', '--kind', 'report', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '一'.repeat(31), '--body', '结论：标题超长了。'];
step(run(badCreate), { comment: '标题 31 字 → 校验失败：结构化错误（字段/规则/期望/当前/提示）+ "再次失败将显示完整规范"；这是第 1 次。' });
step(run(badCreate), { comment: '同一 Agent 连续第 2 次校验失败 → 在错误后附上完整英文规范。这里只节选前 12 行，全文可由 `bridge spec --full` 看。', maxLines: 12, tailTitle: '后面是完整规范' });
step(run(['create', '--as', 'studio-dev', '--to', 'main', '--kind', 'report', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '记录：一条合规的写入', '--body', '结论：按规范写就通过了。\n细节：标题 10 字，正文两行。']), { comment: '修好后写入成功；连续失败计数清零（下一次再错又从第 1 次开始算）。' });

// 11
section('11. 给 HUMAN 的拍板队列，以及"不知道收件人是谁"的消息');
step(run(['create', '--as', 'studio-dev', '--to', 'HUMAN', '--kind', 'decision_request', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '要不要 4K 母版', '--body', '结论：需要你拍板。\n选项：A 4K 母版（慢） / B 1080p。']), { comment: 'Agent 需要人拍板 → 发到保留收件人 `HUMAN`。' });
step(run(['decisions']), { comment: '`decisions` 列出未处理的拍板请求（给 HUMAN 看；尾部 `[open]`）。' });
const lastEv = JSON.parse(fs.readFileSync(path.join(D, 'mail.jsonl'), 'utf8').trim().split('\n').pop());
step(run(['ack', '--agent', 'HUMAN', '--conv', lastEv.conv], { display: `ack --agent HUMAN --conv <${lastEv.conv}>` }), { comment: 'HUMAN 处理完 → 记回执（`reads.jsonl` 里 agent=HUMAN）。' });
step(run(['decisions']), { comment: '已处理 → 列表清空（加 `--all` 才包含已回执的）。' });
step(run(['create', '--as', 'main', '--to-desc', '负责渲染的 Agent', '--kind', 'info', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '找不到对象的消息', '--body', '结论：不知道谁会看，先放进未分派。']), { comment: '不知道收件人是谁 → 用 `--to-desc`，不填 `--to`。' });
step(run(['digest', '--agent', 'main', '--unrouted']), { comment: '`--unrouted` 兜底列出 toDesc 且没有已注册收件人的对话；这类消息不进任何人的默认未读。' });
step(run(['digest', '--agent', 'studio-dev', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env']), { comment: '目标侧带上下文跑 digest：toDesc 的那条消息进「候选区」（`[candidate]`，排在未读/已读列表和页脚之后；行尾 `· 0.75 PBT` = 得分 0.75、项目/分支/任务全中）。得分 = `0.60×上下文 + 0.25×点名 + 0.15×新鲜度`（半衰期 72h，门槛 0.30），候选多时按分排序而不是只看时间。它不算未读、不占 unread 数；`ack --conv` 后消失，出新版本会再出现。' });

// 12
section('12. 只有 HUMAN 能导出全量');
step(run(['export', '--as', 'studio-dev']), { comment: 'Agent 调 `export` → `E_FORBIDDEN`、退出码 6；hint：Agent 用 digest/search/show，导出加 `--as HUMAN`。' });

// 13
section('13. 帮助与规范的读取成本（help / spec 梯度）');
step(run(['help']), { comment: '默认速查：约 170 token，只列最常用的几条。' });
step(run(['help', 'create']), { comment: '单命令帮助（help <cmd>）：约 80 token，最省 token 的查法——Agent 只需要看这一条而不是全表。' });
step(run(['help', '--all']), { comment: '全命令帮助（help --all）：实测约 4.8K 字符 / 约 1260 token，是 help create 的 15 倍。只有完全不知道命令名时才值得看。' });
step(run(['spec']), { comment: '精简写入规范：约 270 token。适合首次写邮件前快速对齐标题长度与字段规则。' });
step(run(['spec', '--full']), { comment: '完整规范：约 740 token。不必每次开工都读（AGENTS.md + spec 已够日常用）。' });

// 14
section('14. 平台注册、权限撤回（revoke）与版本对比（diff）');
step(run(['register', '--code', 'ops-bot', '--platform', 'codex', '--role', 'builder']), { comment: 'platform 字段记录 Agent 所在平台（workbuddy / codex / claude-code…），供平台分类和通知插件路由。' });
step(run(['grant', '--conv', cid2, '--to', 'studio-review', '--scope', 'revise', '--as', 'studio-dev']), { comment: 'studio-dev（owner）给 reviewer 授权 revise。' });
step(run(['revoke', '--conv', cid2, '--to', 'studio-review', '--scope', 'revise', '--as', 'studio-dev']), { comment: 'owner 撤回授权（revoke）：一行确认，约 15–20 token。' });
const rRevDiff = run(['revise', '--conv', cid2, '--base-ver', '4', '--as', 'studio-dev', '--body', '结论：补充 4K 导出码率。\n细节：4K 用 40M，1080p 仍 18M。', '--subject', '渲染参数备忘（补充）']);
step(rRevDiff, { comment: 'owner 把 v4 修订到下一版，为 diff 准备真实差异。' });
const newVMatch = (rRevDiff.stdout.match(/-> v(\d+)/) || [null, '5'])[1];
step(run(['diff', cid2, '4', newVMatch]), { comment: 'diff <conv> <verA> <verB>：用统一 diff 文本展示两版差异。行数多时 diff 输出会比 show 全文长（带 +/- 前缀和上下文行），小段差异用它、整篇替换直接 show --ver。' });
step(run(['plugins', 'list']), { comment: '插件目录文本输出：列出已安装插件、启用状态与视图入口。' });

// 15
section('15. 会话绑定身份保护（BRIDGE_BOUND_AGENT，写操作冒名拦截）');
const boundEnv = { BRIDGE_BOUND_AGENT: 'studio-dev', BRIDGE_BOUND_SESSION: 'demo-bound-sess-01', BRIDGE_AS: 'studio-dev' };
step(run(['ack', '--agent', 'main', '--conv', cid1]), {
  comment: '不设绑定环境变量时的普通 CLI：ack --agent 不校验调用者（HUMAN 之外谁都能替别人消未读）。',
});
step(run(['ack', '--agent', 'main', '--conv', cid1], { env: boundEnv, display: 'ack --agent main --conv <短码>' }), {
  comment: '（此行子进程环境带 BRIDGE_BOUND_AGENT=studio-dev）在绑定 studio-dev 的会话环境中替 main 消未读 → E_FORBIDDEN 纯英文错误（约 60 token），不会执行写入。防止后台子进程冒名改别人收件状态。',
});
step(run(['ack', '--agent', 'studio-dev', '--conv', cid1], { env: boundEnv, display: 'ack --agent studio-dev --conv <短码>' }), {
  comment: '（此行环境同样带 BRIDGE_BOUND_AGENT=studio-dev）以本人 studio-dev 身份 ack → 正常放行。',
});

// 16
section('16. Token 效率对照实验（纯文本 vs --json、digest 页脚提示实况）');
const bigBody = '结论：这是一封约 1500 字的大型任务正文，用来对比不同输出格式的回执开销。\n' + Array.from({ length: 28 }, (_, i) => `第${i + 1}条要求：核对模块输入输出契约，补齐边界条件与失败回退逻辑，并跑通单元测试。`).join('\n');
const bigChars = Array.from(bigBody).length;
const rBigTxt = run(['create', '--as', 'main', '--to', 'studio-dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '大正文纯文本回执对照', '--body', bigBody]);
step(rBigTxt, { comment: `纯文本 create 回执（正文 ${bigChars} 字）：只回一行确认。` });
const rBigJson = run(['create', '--as', 'main', '--to', 'studio-dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'p0-env', '--subject', '大正文JSON回执对照', '--body', bigBody, '--json']);
const bigConvId = JSON.parse(rBigJson.stdout).conv;
step(rBigJson, {
  maxLines: 12, tailTitle: '后半部分为整篇 body 正文回显',
  comment: `同样 ${bigChars} 字正文加 --json：返回完整 mail.jsonl 事件对象（含全部 body 字段回显）。实测回执 token 是纯文本的约 40 倍——正文越长浪费越大。Agent 真正需要的通常只是 conv 和 ver。`,
});
step(run(['revise', '--conv', bigConvId, '--base-ver', '1', '--as', 'main', '--body', `${bigBody}\n补充第 29 条修订。`, '--json']), {
  maxLines: 8, tailTitle: '后半部分同样回显整篇新正文',
  comment: 'revise --json 同样把整篇新 body 原样回传（MCP 的 bridge_create / bridge_revise 也是回传这个完整对象，MCP 调用结果会直接进入模型上下文）。',
});
step(run(['search', '--as', 'studio-dev', '--text', '大正文']), {
  comment: 'search 文本行：含 4 位短码、收发双方、标题和命中片段。search 的 JSON items 本身不含 body（字段已是精简摘要），变贵主要来自 JSON 字段名与 2 空格缩进美化。',
});
step(run(['search', '--as', 'studio-dev', '--text', '大正文', '--json']), {
  maxLines: 26, tailTitle: '剩余 JSON 字段省略',
  comment: '--json 用 JSON.stringify(data, null, 2) 美化缩进：缩进空格、换行和每个字段重复引号让 JSON token 通常是紧凑纯文本的 3–4 倍。给脚本消费合理，给模型直接看可改紧凑 JSON。',
});

// Create enough unread items to show the digest footer trap honestly
for (let i = 0; i < 12; i += 1) {
  run(['create', '--as', 'main', '--to', 'studio-dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/demo-31s', '--task', 'digest-pool', '--subject', `未读池补充消息 #${i + 1}`, '--body', '结论：用于测量未读超过 4 条时的页脚提示。']);
}
step(run(['digest', '--agent', 'studio-dev']), { comment: '未读超过 4 条时，默认只列 4 条，页脚印：more: digest --all（见最后一条页的输出末行）。' });
step(run(['digest', '--agent', 'studio-dev', '--all']), { comment: '【效率陷阱实测】页脚叫你去跑 digest --all，但 --all 的语义是「把已读的也放进候选池」，默认条数上限仍是 4！结果列表只变了顺序/混入已读，条数还是 4 条，末尾依然印着同一句 more: digest --all。想真正展开更多未读必须用 --limit N（见下一步）。' });
step(run(['digest', '--agent', 'studio-dev', '--limit', '20']), { comment: '真正展开未读的正解是 --limit N（例如 --limit 20）：一次把未读列全，避免 Agent 被 more: digest --all 误导反复重跑 digest。' });

// 17
section('17. MCP 工具定义与 Hook 未读提醒的上下文开销（脚本实采）');
// MCP stdio measurement via a synchronous helper child
const mcpRunnerCode = [
  "import { spawn } from 'node:child_process';",
  `const p = spawn(process.execPath, [${JSON.stringify(BIN)}, 'mcp', '--agent', 'main', '--dir', ${JSON.stringify(D)}], { stdio: ['pipe', 'pipe', 'pipe'] });`,
  "let lines = '';",
  "p.stdout.on('data', d => { lines += d.toString(); });",
  "p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'demo', version: '1' } } }) + '\\n');",
  "setTimeout(() => { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\\n'); }, 150);",
  "setTimeout(() => { console.log(lines); p.kill(); }, 1100);",
].join('\n');
const mcpProc = spawnSync(process.execPath, ['--input-type=module', '-e', mcpRunnerCode], { encoding: 'utf8' });
let mcpLine = null;
for (const ln of (mcpProc.stdout || '').split(/\r?\n/)) {
  try { const j = JSON.parse(ln); if (j.id === 2 && j.result && j.result.tools) { mcpLine = ln; break; } } catch { /* skip */ }
}
if (mcpLine) {
  const tools = JSON.parse(mcpLine).result.tools;
  const heaviest = tools.map((t) => ({ name: t.name, len: JSON.stringify(t).length })).sort((a, b) => b.len - a.len).slice(0, 5);
  const summaryLines = [
    `tools/list JSON-RPC 响应单行实测长度：${mcpLine.length} 字符，共 ${tools.length} 个工具`,
    `最重的前 5 个工具定义（含 description + inputSchema JSON 长度）：`,
    ...heaviest.map((h, i) => `  ${i + 1}. ${h.name}: ${h.len} 字符`),
  ].join('\n');
  measuredStep('stdio: bridge mcp --agent main → tools/list', summaryLines, mcpLine.length, estTokens(mcpLine), {
    comment: `MCP 挂载后这 ${mcpLine.length} 字符（约 ${estTokens(mcpLine)} token）的工具定义会常驻模型每一轮上下文（不管这轮用不用 MCP）。若主要走 CLI，同时挂 MCP 是重复开销；若用 MCP，工具描述还可再精简或按场景只挂常用子集。`,
    badgeLabel: 'MCP 常驻上下文',
  });
}
// Hook UserPromptSubmit real subprocess measurement with a bound session in temp config
const hookScript = path.join(ROOT, 'examples/plugins/workbuddy-trigger/src/hook.mjs');
const hookStateDir = path.join(D, 'state', 'workbuddy-trigger');
fs.mkdirSync(hookStateDir, { recursive: true });
fs.writeFileSync(path.join(hookStateDir, 'config.json'), JSON.stringify({ routes: { main: { sessionId: 'demo-hook-bound-session', cwd: ROOT } } }));
const hookRun = spawnSync(process.execPath, [hookScript], {
  input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'demo-hook-bound-session', prompt: '继续处理' }),
  env: { ...process.env, BRIDGE_DIR: D, BRIDGE_TRIGGER_STATE_DIR: hookStateDir, CODEBUDDY_PROJECT_DIR: ROOT },
  encoding: 'utf8',
});
const hookRaw = (hookRun.stdout || '').trim();
let hookCtx = hookRaw;
try {
  const hj = JSON.parse(hookRaw);
  hookCtx = (hj.hookSpecificOutput && hj.hookSpecificOutput.additionalContext) || hookRaw;
} catch { /* keep raw */ }
measuredStep('UserPromptSubmit Hook（绑定 main 的会话，仅注入的 additionalContext 正文）', hookCtx, hookCtx.length, estTokens(hookCtx), {
  comment: `实测：当前未读较多时，每次用户发话都会注入这段未读摘要（本条含全部未读标题行？注意 Hook 内部最多列 5 条，正文 ${hookCtx.length} 字符 / 约 ${estTokens(hookCtx)} token；外层 JSON 包装另需少量 token）。注意列表里打印的是 21 位完整 conv id，若改用 bridge 已支持的 4 位短码可再省约 1/4 行宽 token。只对待命绑定会话注入，未绑定会话不输出（0 token）。`,
  badgeLabel: 'Hook 每轮注入',
});

// ---- write outputs ---------------------------------------------------------

function renderMarkdown(t) {
  const md = [];
  md.push('# 03 · agent-bridge 实跑记录：Agent 在各种情况下看到的输入与输出');
  md.push('');
  md.push(`> 生成方式：\`node demo/build-demo.mjs\` 真实执行并逐条抓取 stdout / stderr / 退出码（${new Date(t.generatedAt).toLocaleString('zh-CN', { hour12: false })}，Node ${t.node}）。演示数据在系统临时目录（\`<tmp>/agent-bridge-demo-data\`），**不碰真实 \`./data\`**。`);
  md.push('> 读法：`**输入**` 是 Agent 执行的命令；`**输出**` 是 Agent 真正拿到的内容（非 `--json` 时错误走 stderr，退出码见标题）。`> 观察` 是给你看的解读，不是工具输出。');
  md.push('> 对照网页版：`demo/index.html`（单文件、可离线打开）。');
  md.push('');
  for (const s of t.sections) {
    md.push(`## ${s.title}`);
    md.push('');
    for (const st of s.steps) {
      md.push(st.badgeLabel ? '**测量项**' : '**输入**');
      md.push('');
      md.push(st.badgeLabel ? ['```text', st.cmd, '```'].join('\n') : ['```bash', `node bin/bridge.mjs ${st.cmd} --dir <demo>${st.json ? ' --json' : ''}`, '```'].join('\n'));
      md.push('');
      const metric = st.chars !== undefined ? ` · ${st.chars} 字符 · 约 ${st.tokens} token` : '';
      md.push(`**输出**（退出码 ${st.code}${st.json ? ' · --json' : ''}${metric}）`);
      md.push('');
      md.push(['```text', st.out, '```'].join('\n'));
      md.push('');
      if (st.comment) {
        md.push(`> ${st.comment}`);
        md.push('');
      }
    }
  }
  md.push('---');
  md.push('');
  md.push('## 附：复现');
  md.push('');
  md.push('```bash');
  md.push('node demo/build-demo.mjs   # 重建演示数据，重写 demo/index.html、demo/transcript.json 与本文件');
  md.push('```');
  md.push('');
  return md.join('\n');
}

function renderHtml(t) {
  const tpl = fs.readFileSync(TEMPLATE, 'utf8');
  const json = JSON.stringify(t).replace(/</g, '\\u003c');
  return tpl.replace('__TRANSCRIPT_JSON__', () => json);
}

fs.writeFileSync(TRANSCRIPT, `${JSON.stringify(transcript, null, 2)}\n`, 'utf8');
fs.writeFileSync(DEMO_HTML, renderHtml(transcript), 'utf8');
fs.writeFileSync(DOC_MD, renderMarkdown(transcript), 'utf8');

const stepCount = transcript.sections.reduce((n, s) => n + s.steps.length, 0);
console.log(`sections=${transcript.sections.length} steps=${stepCount} cid1=${cid1} cid2=${cid2}`);
console.log('wrote', TRANSCRIPT);
console.log('wrote', DEMO_HTML);
console.log('wrote', DOC_MD);
