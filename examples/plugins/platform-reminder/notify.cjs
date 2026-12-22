'use strict';
/**
 * Example notifier plugin (kind: "notifier", mode: entry).
 *
 * Runs inside the bridge process when new unread mail is addressed to an agent
 * whose platform matches `platforms` in manifest.json ("*" = every platform).
 * Writes a reminder file per (platform, agent) so a platform adapter — e.g. a
 * Claude Code hook, a Codex wrapper or a WorkBuddy watcher — can pick it up and
 * inject it into that platform's conversation.
 *
 *   <dataDir>/state/reminders/<platform>/<agent>.json   latest unread digest
 *   <dataDir>/state/reminders/<platform>/<agent>.log    append-only one-liners
 */

const fs = require('node:fs');
const path = require('node:path');

exports.notify = async function notify(payload, ctx) {
  const platform = payload.platform || '_unknown';
  const dir = path.join(ctx.dataDir, 'state', 'reminders', platform);
  fs.mkdirSync(dir, { recursive: true });
  const agent = payload.agent.code;
  const doc = {
    updatedAt: payload.at,
    platform,
    agent: payload.agent,
    unreadCount: payload.unreadCount,
    conversations: payload.conversations,
    trigger: payload.trigger,
  };
  fs.writeFileSync(path.join(dir, `${agent}.json`), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  const line = `${payload.at} unread=${payload.unreadCount} trigger=${payload.trigger.type}:${payload.trigger.conv} subjects=${payload.conversations.map((c) => c.subject).join(' | ')}\n`;
  fs.appendFileSync(path.join(dir, `${agent}.log`), line, 'utf8');
};
