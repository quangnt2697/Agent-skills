#!/usr/bin/env node
/**
 * kb-scan-discord.js — Quét lịch sử Q&A từ Discord (`forum-discussion` & `#help`),
 * ghép cặp câu hỏi KH với câu trả lời của Staff DNSE, làm sạch và nạp vào `kb_qa_fts`.
 *
 * Chạy: node scripts/discord-support/kb-scan-discord.js
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { getChannelMessages, getForumArchivedThreads, getGuildActiveThreads } from './discord-rest.js';
import { classifyKbScope, sanitizeKbText } from './kb-scope.js';
import { getKbStats, upsertKbQa } from './kb-store.js';

function isStaffAuthor(cfg, author, member) {
  if (!author) return false;
  if (cfg.discord.staffUserIds.has(String(author.id))) return true;
  const roles = Array.isArray(member?.roles) ? member.roles.map(String) : [];
  return roles.some((r) => cfg.discord.staffRoleIds.has(r));
}

export async function scanDiscordHistoryToKb(cfg, deps = {}) {
  const fetchMessages = deps.getChannelMessages || getChannelMessages;
  const fetchActiveThreads = deps.getGuildActiveThreads || getGuildActiveThreads;
  const fetchArchivedThreads = deps.getForumArchivedThreads || getForumArchivedThreads;

  let savedQa = 0;
  let scannedThreads = 0;

  // 1. Quét Forum Threads (active + archived public)
  if (cfg.discord.forumChannelId) {
    const threadMap = new Map();
    if (cfg.discord.guildId) {
      const active = await fetchActiveThreads(cfg.discord.botToken, cfg.discord.guildId).catch(() => ({ threads: [] }));
      for (const t of (active.threads || [])) {
        if (String(t.parent_id) === cfg.discord.forumChannelId) threadMap.set(String(t.id), t);
      }
    }
    const archived = await fetchArchivedThreads(cfg.discord.botToken, cfg.discord.forumChannelId).catch(() => ({ threads: [] }));
    for (const t of (archived.threads || [])) threadMap.set(String(t.id), t);

    for (const [threadId, thread] of threadMap.entries()) {
      scannedThreads += 1;
      const msgs = await fetchMessages(cfg.discord.botToken, threadId, 50).catch(() => []);
      if (!Array.isArray(msgs) || msgs.length === 0) continue;
      const chronological = [...msgs].reverse();
      const firstMsg = chronological[0];
      const staffReplies = chronological.slice(1).filter((m) => !m.author?.bot && isStaffAuthor(cfg, m.author, m.member));
      if (staffReplies.length === 0) continue;

      const qText = sanitizeKbText([thread.name, firstMsg?.content].filter(Boolean).join('\n'));
      const aText = sanitizeKbText(staffReplies.map((m) => m.content).filter(Boolean).join('\n\n'));
      const scope = classifyKbScope(thread.name || qText, `${qText}\n${aText}`);
      if (!qText || !aText || !scope.allowed) continue;

      upsertKbQa(cfg.dbPath, {
        sourceId: `forum-${threadId}`,
        channelType: 'forum',
        question: qText,
        answer: aText,
        sourceUrl: cfg.discord.guildId ? `https://discord.com/channels/${cfg.discord.guildId}/${threadId}` : '',
        scopeTag: scope.scopeTag
      });
      savedQa += 1;
    }
  }

  // 2. Quét #help (lấy 100 tin nhắn gần nhất có reply của Staff)
  if (cfg.discord.helpChannelId) {
    const msgs = await fetchMessages(cfg.discord.botToken, cfg.discord.helpChannelId, 100).catch(() => []);
    const byId = new Map(msgs.map((m) => [String(m.id), m]));
    for (const m of msgs) {
      if (m.author?.bot || !isStaffAuthor(cfg, m.author, m.member)) continue;
      const refId = m.message_reference?.message_id ? String(m.message_reference.message_id) : '';
      const parent = refId ? byId.get(refId) : null;
      if (!parent || parent.author?.bot || isStaffAuthor(cfg, parent.author, parent.member)) continue;

      const qText = sanitizeKbText(parent.content || '');
      const aText = sanitizeKbText(m.content || '');
      const scope = classifyKbScope(qText.slice(0, 100), `${qText}\n${aText}`);
      if (!qText || !aText || !scope.allowed) continue;

      upsertKbQa(cfg.dbPath, {
        sourceId: `help-${parent.id}-${m.id}`,
        channelType: 'help',
        question: qText,
        answer: aText,
        sourceUrl: cfg.discord.guildId ? `https://discord.com/channels/${cfg.discord.guildId}/${cfg.discord.helpChannelId}/${parent.id}` : '',
        scopeTag: scope.scopeTag
      });
      savedQa += 1;
    }
  }

  return { scannedThreads, savedQa, kbStats: getKbStats(cfg.dbPath) };
}

async function main() {
  const cfg = loadSupportConfig();
  if (!cfg.discord.botToken) {
    throw new Error('Thiếu DISCORD_BOT_TOKEN trong .env');
  }
  const res = await scanDiscordHistoryToKb(cfg);
  console.log(JSON.stringify(res, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi scan Discord Q&A:', err.message);
    process.exit(1);
  });
}
