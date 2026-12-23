#!/usr/bin/env node
/**
 * kb-scan-discord.js — Quét lịch sử Q&A từ Discord (`forum-discussion` & `#help`),
 * tự động tra cứu Role Staff qua Guild Member API + phân trang, làm sạch và nạp vào `kb_qa_fts`.
 *
 * Chạy: node scripts/discord-support/kb-scan-discord.js
 */

import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { getChannelMessages, getForumArchivedThreads, getGuildActiveThreads, getGuildMember } from './discord-rest.js';
import { classifyKbScope, sanitizeKbText } from './kb-scope.js';
import { getKbStats, getSyncState, setSyncState, upsertKbQa } from './kb-store.js';

function createStaffChecker(cfg, fetchGuildMember) {
  const memberRolesCache = new Map();

  return async function checkIsStaff(author, member) {
    if (!author) return false;
    if (cfg.discord.staffUserIds.has(String(author.id))) return true;
    let roles = Array.isArray(member?.roles) ? member.roles.map(String) : null;

    if (!roles && cfg.discord.staffRoleIds.size > 0 && cfg.discord.guildId && author.id) {
      const uid = String(author.id);
      if (memberRolesCache.has(uid)) {
        roles = memberRolesCache.get(uid);
      } else {
        const fetched = await fetchGuildMember(cfg.discord.botToken, cfg.discord.guildId, uid).catch(() => null);
        roles = Array.isArray(fetched?.roles) ? fetched.roles.map(String) : [];
        memberRolesCache.set(uid, roles);
      }
    }
    return Array.isArray(roles) && roles.some((r) => cfg.discord.staffRoleIds.has(r));
  };
}

function compareSnowflake(a, b) {
  const sA = String(a || '').trim();
  const sB = String(b || '').trim();
  if (!/^\d+$/.test(sA) || !/^\d+$/.test(sB)) return sA.localeCompare(sB);
  const bigA = BigInt(sA);
  const bigB = BigInt(sB);
  return bigA > bigB ? 1 : bigA < bigB ? -1 : 0;
}

async function fetchChannelMessagesPaginated(fetchMessages, botToken, channelId, maxMessages = 300, { stopAtId = '', overlapCount = 30 } = {}) {
  const all = [];
  let beforeId = '';
  let seenStopMarker = false;
  let extraAfterStop = 0;

  while (all.length < maxMessages) {
    const batchSize = Math.min(100, maxMessages - all.length);
    const batch = await fetchMessages(botToken, channelId, batchSize, beforeId).catch(() => []);
    if (!Array.isArray(batch) || batch.length === 0) break;

    for (const msg of batch) {
      all.push(msg);
      if (stopAtId) {
        if (!seenStopMarker && compareSnowflake(msg.id, stopAtId) <= 0) {
          seenStopMarker = true;
        } else if (seenStopMarker) {
          extraAfterStop += 1;
          if (extraAfterStop >= overlapCount) {
            return all;
          }
        }
      }
      if (all.length >= maxMessages) return all;
    }

    if (batch.length < batchSize) break;
    beforeId = String(batch[batch.length - 1].id);
  }
  return all;
}

async function fetchArchivedThreadsPaginated(fetchArchivedThreads, botToken, channelId, maxThreads = 500, { cutoffIso = '' } = {}) {
  const all = [];
  let beforeIso = '';
  const cutoffMs = cutoffIso ? Date.parse(cutoffIso) : 0;

  while (all.length < maxThreads) {
    const batchSize = Math.min(50, maxThreads - all.length);
    const res = await fetchArchivedThreads(botToken, channelId, batchSize, beforeIso).catch(() => ({ threads: [], has_more: false }));
    const list = Array.isArray(res?.threads) ? res.threads : [];
    let hitCutoff = false;
    for (const t of list) {
      const archIso = t?.thread_metadata?.archive_timestamp || '';
      const archMs = archIso ? Date.parse(archIso) : 0;
      if (cutoffMs > 0 && archMs > 0 && archMs < cutoffMs) {
        hitCutoff = true;
        break;
      }
      all.push(t);
      if (all.length >= maxThreads) break;
    }
    if (hitCutoff || !res?.has_more || list.length === 0) break;
    beforeIso = list[list.length - 1]?.thread_metadata?.archive_timestamp || '';
    if (!beforeIso) break;
  }
  return all;
}

export async function scanDiscordHistoryToKb(cfg, deps = {}) {
  const fetchMessages = deps.getChannelMessages || getChannelMessages;
  const fetchActiveThreads = deps.getGuildActiveThreads || getGuildActiveThreads;
  const fetchArchivedThreads = deps.getForumArchivedThreads || getForumArchivedThreads;
  const fetchGuildMember = deps.getGuildMember || getGuildMember;
  const checkIsStaff = createStaffChecker(cfg, fetchGuildMember);
  const incremental = Boolean(deps.incremental);
  const lookbackHours = Number(deps.lookbackHours || process.env.DISCORD_SCAN_LOOKBACK_HOURS || 72);
  const overlapHelpMessages = Number(deps.overlapHelpMessages || 30);
  const maxForumThreads = Number(deps.maxThreads || process.env.DISCORD_SCAN_MAX_THREADS || (incremental ? 100 : 500));
  const maxHelpMessages = Number(deps.maxHelpMessages || process.env.DISCORD_SCAN_MAX_HELP_MESSAGES || (incremental ? 400 : 3000));

  const prevHelpLastId = incremental ? getSyncState(cfg.dbPath, 'discord_help_last_id') : '';
  const prevForumSyncAt = incremental ? getSyncState(cfg.dbPath, 'discord_forum_last_sync_at') : '';
  const forumCutoffIso = incremental
    ? (() => {
        const nowMs = Date.now();
        const lookbackMs = nowMs - lookbackHours * 3600 * 1000;
        const prevMs = prevForumSyncAt ? Date.parse(prevForumSyncAt) - 24 * 3600 * 1000 : 0;
        const chosenMs = prevMs > 0 ? Math.min(prevMs, lookbackMs) : lookbackMs;
        return new Date(chosenMs).toISOString();
      })()
    : '';

  let savedQa = 0;
  let unchangedQa = 0;
  let scannedThreads = 0;
  let scannedHelpMessages = 0;
  let skippedOutOfScope = 0;
  const adminStats = new Map();

  function recordAdminTopic(author, scopeTag) {
    if (!author?.id) return;
    const uid = String(author.id);
    if (!adminStats.has(uid)) {
      adminStats.set(uid, {
        id: uid,
        username: author.username || '',
        globalName: author.global_name || '',
        totalQa: 0,
        categories: {}
      });
    }
    const entry = adminStats.get(uid);
    entry.totalQa += 1;
    const tag = scopeTag || 'unclassified';
    entry.categories[tag] = (entry.categories[tag] || 0) + 1;
  }

  // 1. Quét Forum Threads (active + archived public có phân trang)
  if (cfg.discord.forumChannelId) {
    const threadMap = new Map();
    if (cfg.discord.guildId) {
      const active = await fetchActiveThreads(cfg.discord.botToken, cfg.discord.guildId).catch(() => ({ threads: [] }));
      for (const t of (active.threads || [])) {
        if (String(t.parent_id) === cfg.discord.forumChannelId) threadMap.set(String(t.id), t);
      }
    }
    const archivedList = await fetchArchivedThreadsPaginated(
      fetchArchivedThreads,
      cfg.discord.botToken,
      cfg.discord.forumChannelId,
      maxForumThreads,
      { cutoffIso: forumCutoffIso }
    );
    for (const t of archivedList) threadMap.set(String(t.id), t);

    for (const [threadId, thread] of threadMap.entries()) {
      scannedThreads += 1;
      const msgs = await fetchMessages(cfg.discord.botToken, threadId, 100).catch(() => []);
      if (!Array.isArray(msgs) || msgs.length === 0) continue;
      const chronological = [...msgs].reverse();
      const firstMsg = chronological[0];

      const staffReplies = [];
      for (const m of chronological.slice(1)) {
        if (!m.author?.bot && await checkIsStaff(m.author, m.member)) {
          staffReplies.push(m);
        }
      }
      if (staffReplies.length === 0) continue;

      const qText = sanitizeKbText([thread.name, firstMsg?.content].filter(Boolean).join('\n'));
      const aText = sanitizeKbText(staffReplies.map((m) => m.content).filter(Boolean).join('\n\n'));
      const scope = classifyKbScope(thread.name || qText, `${qText}\n${aText}`, { sourceType: 'discord-qa' });
      if (!qText || !aText) continue;
      if (!scope.allowed) {
        skippedOutOfScope += 1;
        continue;
      }

      const uniqueResponders = new Map();
      for (const sr of staffReplies) {
        if (sr.author?.id) uniqueResponders.set(String(sr.author.id), sr.author);
      }
      for (const respAuthor of uniqueResponders.values()) {
        recordAdminTopic(respAuthor, scope.scopeTag);
      }

      const upsertRes = upsertKbQa(cfg.dbPath, {
        sourceId: `forum-${threadId}`,
        channelType: 'forum',
        question: qText,
        answer: aText,
        sourceUrl: cfg.discord.guildId ? `https://discord.com/channels/${cfg.discord.guildId}/${threadId}` : '',
        scopeTag: scope.scopeTag,
        scopeTags: scope.scopeTags,
        docLayer: 'discord_qa'
      });
      if (upsertRes?.skipped) unchangedQa += 1;
      else savedQa += 1;
    }
  }

  // 2. Quét #help (phân trang tin nhắn gần nhất có reply của Staff)
  let newestHelpMsgId = '';
  if (cfg.discord.helpChannelId) {
    const msgs = await fetchChannelMessagesPaginated(
      fetchMessages,
      cfg.discord.botToken,
      cfg.discord.helpChannelId,
      maxHelpMessages,
      { stopAtId: prevHelpLastId, overlapCount: overlapHelpMessages }
    );
    scannedHelpMessages = msgs.length;
    if (msgs.length > 0) {
      newestHelpMsgId = msgs.reduce(
        (maxId, m) => (compareSnowflake(m.id, maxId) > 0 ? String(m.id) : maxId),
        String(msgs[0].id)
      );
    }
    const byId = new Map(msgs.map((m) => [String(m.id), m]));
    for (const m of msgs) {
      if (m.author?.bot) continue;
      const refId = m.message_reference?.message_id ? String(m.message_reference.message_id) : '';
      const parent = refId ? byId.get(refId) : null;
      if (!parent || parent.author?.bot) continue;
      if (!(await checkIsStaff(m.author, m.member))) continue;
      if (await checkIsStaff(parent.author, parent.member)) continue;

      const qText = sanitizeKbText(parent.content || '');
      const aText = sanitizeKbText(m.content || '');
      const scope = classifyKbScope(qText.slice(0, 100), `${qText}\n${aText}`, { sourceType: 'discord-qa' });
      if (!qText || !aText) continue;
      if (!scope.allowed) {
        skippedOutOfScope += 1;
        continue;
      }

      recordAdminTopic(m.author, scope.scopeTag);

      const upsertRes = upsertKbQa(cfg.dbPath, {
        sourceId: `help-${parent.id}-${m.id}`,
        channelType: 'help',
        question: qText,
        answer: aText,
        sourceUrl: cfg.discord.guildId ? `https://discord.com/channels/${cfg.discord.guildId}/${cfg.discord.helpChannelId}/${parent.id}` : '',
        scopeTag: scope.scopeTag,
        scopeTags: scope.scopeTags,
        docLayer: 'discord_qa'
      });
      if (upsertRes?.skipped) unchangedQa += 1;
      else savedQa += 1;
    }
  }

  if (cfg.dbPath) {
    setSyncState(cfg.dbPath, 'discord_forum_last_sync_at', new Date().toISOString());
    if (newestHelpMsgId && (!prevHelpLastId || compareSnowflake(newestHelpMsgId, prevHelpLastId) > 0)) {
      setSyncState(cfg.dbPath, 'discord_help_last_id', newestHelpMsgId);
    }
  }

  return {
    incremental,
    scannedThreads,
    scannedHelpMessages,
    savedQa,
    unchangedQa,
    skippedOutOfScope,
    adminBreakdown: [...adminStats.values()].sort((a, b) => b.totalQa - a.totalQa),
    kbStats: getKbStats(cfg.dbPath)
  };
}

async function main() {
  const args = process.argv.slice(2);
  const incremental = args.includes('--incremental');
  const cfg = loadSupportConfig();
  if (!cfg.discord.botToken) {
    throw new Error('Thiếu DISCORD_BOT_TOKEN trong .env');
  }
  const res = await scanDiscordHistoryToKb(cfg, { incremental });
  console.log(JSON.stringify(res, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi scan Discord Q&A:', err.message);
    process.exit(1);
  });
}
