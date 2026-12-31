#!/usr/bin/env node
/**
 * index.js — Entry point Discord Support Bot (Phase 1: Inbound Moderation -> Ack KH -> Compact Slack Noti).
 *
 * Cách chạy:
 *   node scripts/discord-support/index.js --check    # Kiểm tra cấu hình không kết nối Gateway
 *   node scripts/discord-support/index.js            # Khởi động bot lắng nghe realtime
 */

import fs from 'node:fs';
import path from 'node:path';
import { redactSensitiveText } from '../lib/redact-secrets.js';
import { sendSlackMessage } from '../lib/slack-client.js';
import { loadSupportConfig, validateConfig } from './config.js';
import { DiscordGatewayClient } from './discord-gateway.js';
import { getChannelInfo, getChannelMessage, getChannelMessages, getGuildActiveThreads, getGuildMember, sendSafeDiscordMessage } from './discord-rest.js';
import { classifyCustomerIntent } from './intent-classifier.js';
import { suggestAnswerForQuestion } from './knowledge-engine.js';
import { buildCustomerAckMessage, buildSlackForumChannelPayload, buildSlackSupportPayload, matchRoutingRules } from './message-builder.js';
import { buildPolicyRefusalMessage, evaluateInboundQuestion } from './safety-guard.js';
import { createKbScheduler } from './scheduler.js';
import {
  closeAllSupportDbs,
  findRecentDuplicateTicket,
  hasProcessedMessage,
  hasProcessedThread,
  nextRoundRobinAssignee,
  normalizeQuestionForDedup,
  saveTicket,
  updateTicketFlags
} from './ticket-store.js';

// Tên nội bộ: `064-DNSE-Chi.Doan-QLGD`, `DNSE-Dev`, `DNSE.Team`, `DNSE_Support`.
// Không nhận diện khách hàng chỉ đặt nick bắt đầu bằng "DNSE " (khoảng trắng).
const DNSE_STAFF_NAME_RE = /^(?:\d{2,4}[-_\s]*)?dnse[-._]/i;

function isStaffMember(cfg, author, member) {
  if (!author) return true;
  if (author.bot) return true;
  if (cfg.discord.staffUserIds.has(String(author.id))) return true;
  const roles = Array.isArray(member?.roles) ? member.roles.map(String) : [];
  if (roles.some((rid) => cfg.discord.staffRoleIds.has(rid))) return true;
  const names = [member?.nick, author.global_name, author.username].filter(Boolean);
  return names.some((n) => DNSE_STAFF_NAME_RE.test(String(n).trim()));
}

function buildDiscordUrl(guildId, channelOrThreadId, messageId) {
  if (!guildId || !channelOrThreadId) return '';
  return messageId
    ? `https://discord.com/channels/${guildId}/${channelOrThreadId}/${messageId}`
    : `https://discord.com/channels/${guildId}/${channelOrThreadId}`;
}

export function createSupportEventHandler(cfg, deps = {}) {
  const store = {
    hasProcessedMessage: deps.hasProcessedMessage || hasProcessedMessage,
    hasProcessedThread: deps.hasProcessedThread || hasProcessedThread,
    findRecentDuplicateTicket: deps.findRecentDuplicateTicket || findRecentDuplicateTicket,
    saveTicket: deps.saveTicket || saveTicket,
    updateTicketFlags: deps.updateTicketFlags || updateTicketFlags,
    nextRoundRobinAssignee: deps.nextRoundRobinAssignee || nextRoundRobinAssignee
  };
  const sendDiscord = deps.sendSafeDiscordMessage || sendSafeDiscordMessage;
  const sendSlack = deps.sendSlackMessage || sendSlackMessage;
  const fetchMsg = deps.getChannelMessage || getChannelMessage;
  const fetchMessages = deps.getChannelMessages || getChannelMessages;
  const fetchActiveThreads = deps.getGuildActiveThreads || getGuildActiveThreads;
  const fetchChannel = deps.getChannelInfo || getChannelInfo;
  const fetchGuildMember = deps.getGuildMember || getGuildMember;
  const getSuggestion = deps.suggestAnswerForQuestion || suggestAnswerForQuestion;
  const classifyIntent = deps.classifyCustomerIntent || classifyCustomerIntent;
  const logger = deps.logger || console;
  let catchupRunning = false;
  // Khoá chống trùng trong tiến trình (khách gửi lại cùng câu hỏi khi tin trước còn đang xử lý LLM/KB)
  const inFlightDedupKeys = new Map();

  const MAX_CHANNEL_META_CACHE = 500;
  const channelMetaCache = new Map();
  const setChannelMeta = (key, value) => {
    const k = String(key || '');
    if (!k) return;
    if (channelMetaCache.has(k)) channelMetaCache.delete(k);
    else if (channelMetaCache.size >= MAX_CHANNEL_META_CACHE) {
      const oldestKey = channelMetaCache.keys().next().value;
      if (oldestKey !== undefined) channelMetaCache.delete(oldestKey);
    }
    channelMetaCache.set(k, value);
  };
  if (cfg.discord.forumChannelId) {
    setChannelMeta(cfg.discord.forumChannelId, { type: 15, name: 'forum-discussion' });
  }
  if (cfg.discord.helpChannelId) {
    setChannelMeta(cfg.discord.helpChannelId, { type: 0, name: 'help' });
  }

  let botUserId = deps.botUserId || '';
  const setBotUserId = (id) => { botUserId = String(id || ''); };

  const getFallbackAssignees = () => {
    const candidates = [
      ...(Array.isArray(cfg.fallbackRoundRobinSlackUserIds) ? cfg.fallbackRoundRobinSlackUserIds : []),
      ...(Array.isArray(cfg.allPrimarySlackUserIds) ? cfg.allPrimarySlackUserIds : [])
    ];
    if (candidates.length === 0) {
      for (const r of (cfg.routing || [])) {
        if (Array.isArray(r.slackUserIds)) candidates.push(...r.slackUserIds);
        if (r.slackUserId) candidates.push(r.slackUserId);
      }
      if (cfg.defaultSlackUserId) candidates.push(cfg.defaultSlackUserId);
    }
    return [...new Set(candidates.map((id) => String(id || '').trim()).filter(Boolean))];
  };

  function buildBodyWithAttachments(rawContent, attachments) {
    const cleanBody = String(rawContent || '').trim();
    const list = Array.isArray(attachments) ? attachments : [];
    if (list.length === 0) return { body: cleanBody, hasAttachments: false };
    const attachmentNote = `[Đính kèm ${list.length} tệp/ảnh]`;
    return {
      body: cleanBody ? `${cleanBody}\n${attachmentNote}` : attachmentNote,
      hasAttachments: true
    };
  }

  async function processCustomerQuestion({
    channelType,
    channelName = '',
    guildId,
    channelId,
    threadId = '',
    messageId,
    author,
    questionTitle = '',
    questionBody = '',
    rawText = '',
    attachments = []
  }) {
    if (channelType === 'forum' && threadId && store.hasProcessedThread(cfg.dbPath, threadId)) return { skipped: 'duplicate_thread' };
    if (messageId && store.hasProcessedMessage(cfg.dbPath, messageId)) return { skipped: 'duplicate_message' };

    const combinedText = [questionTitle, questionBody].filter(Boolean).join('\n').trim();
    const targetId = threadId || channelId;
    const discordUrl = buildDiscordUrl(guildId || cfg.discord.guildId, targetId, messageId);
    const authorName = author.global_name || author.username || `User-${author.id}`;

    // Chống bắn trùng Slack: khách gửi lại cùng nội dung (VD quên tag mention rồi gửi lại) trong cửa sổ dedup
    const dedupWindowMs = Math.max(0, Number(cfg.dedup?.windowMs ?? 120000));
    const questionNorm = normalizeQuestionForDedup([questionTitle, rawText || questionBody].filter(Boolean).join('\n'));
    const dedupKey = `${author?.id || ''}|${channelType === 'forum_reply' ? `thread:${threadId}` : `ch:${channelId}`}|${questionNorm}`;
    const saveDuplicateTicket = (duplicateOf) => {
      const { ticketCode } = store.saveTicket(cfg.dbPath, {
        channelType,
        guildId: guildId || cfg.discord.guildId,
        channelId,
        threadId,
        messageId,
        authorId: author?.id || '',
        authorName,
        questionTitle: redactSensitiveText(questionTitle),
        questionBody: redactSensitiveText(questionBody),
        discordUrl,
        category: 'duplicate',
        assignedSlackUserId: '',
        status: 'duplicate_content',
        questionNorm
      });
      store.updateTicketFlags(cfg.dbPath, ticketCode, { ackSent: false, slackSent: false });
      logger.log(`[discord-support] Bỏ qua câu hỏi trùng (${ticketCode} ~ ${duplicateOf || 'unknown'})`);
      return { ticketCode, skipped: 'duplicate_content', duplicateOf: duplicateOf || '', ackSent: false, slackSent: false };
    };
    if (dedupWindowMs > 0 && questionNorm.length >= 6) {
      if (inFlightDedupKeys.has(dedupKey)) {
        return saveDuplicateTicket('in_flight');
      }
      const existingDup = store.findRecentDuplicateTicket(cfg.dbPath, {
        authorId: String(author?.id || ''),
        channelType,
        channelId: String(channelId || ''),
        threadId: String(threadId || ''),
        questionNorm,
        windowMs: dedupWindowMs
      });
      if (existingDup) {
        return saveDuplicateTicket(existingDup.ticket_code);
      }
      inFlightDedupKeys.set(dedupKey, Date.now());
    }
    const releaseDedupKey = () => {
      if (dedupWindowMs > 0 && questionNorm.length >= 6) inFlightDedupKeys.delete(dedupKey);
    };
    try {

      // 0. Kiểm duyệt câu hỏi đầu vào (18+, thông tin cá nhân KH/thành viên, khủng bố/bạo lực, hack/bí mật)
      const policy = evaluateInboundQuestion(combinedText);
      if (!policy.allowed) {
        const { ticketCode } = store.saveTicket(cfg.dbPath, {
          channelType,
          guildId: guildId || cfg.discord.guildId,
          channelId,
          threadId,
          messageId,
          authorId: author.id,
          authorName,
          questionTitle: redactSensitiveText(questionTitle),
          questionBody: '[BLOCKED_BY_POLICY]',
          discordUrl,
          category: policy.reasonCode,
          assignedSlackUserId: '',
          status: 'rejected_policy',
          questionNorm
        });

        const refusalText = buildPolicyRefusalMessage({ authorId: author.id });
        let refusalSent = false;
        if (cfg.discord.replyEnabled !== false) {
          try {
            await sendDiscord(cfg.discord.botToken, targetId, refusalText, {
              replyToMessageId: (channelType === 'help' || channelType === 'forum_reply') ? messageId : ''
            });
            refusalSent = true;
          } catch (err) {
            console.error(`[discord-support] Lỗi gửi thông báo từ chối (${ticketCode}):`, err.message);
          }
        }

        store.updateTicketFlags(cfg.dbPath, ticketCode, { ackSent: refusalSent, slackSent: false, status: 'rejected_policy' });
        return { ticketCode, blocked: true, reasonCode: policy.reasonCode, refusalSent, slackSent: false };
      }

      // 0b. Phân loại ý định 2 tầng (câu hỏi / báo lỗi vs câu kể / cảm thán / xã giao + đọc ảnh bằng Vision)
      // Lưu ý: với `forum_reply`, CHỈ phân loại trên nội dung tin nhắn mới để tránh tiêu đề thread cũ làm sai kết quả lọc cảm ơn/xã giao
      const intentInputText = channelType === 'forum_reply'
        ? String(rawText || questionBody || '').trim()
        : [questionTitle, rawText || questionBody].filter(Boolean).join('\n').trim();
      const intentRes = await classifyIntent({
        text: intentInputText,
        channelType,
        filters: cfg.filters,
        attachments,
        geminiCfg: cfg.gemini,
        localAiCfg: cfg.localAi,
        rootDir: cfg.rootDir || ''
      });
      if (!intentRes?.shouldRespond) {
        return { skipped: intentRes?.intent || 'not_a_question', reason: intentRes?.reason || '' };
      }

      const imageSummary = String(intentRes.imageSummary || '').trim();
      const enrichedBody = imageSummary
        ? [questionBody, `[Nội dung ảnh: ${imageSummary}]`].filter(Boolean).join('\n')
        : questionBody;
      const enrichedQuery = [questionTitle, rawText || questionBody, imageSummary].filter(Boolean).join('\n').trim();

      // 1. Tra cứu Kho Tri Thức (Phase 2) trước để nhận diện đầy đủ tầng tri thức & đề xuất trả lời
      let suggestedAnswer = '';
      let kbSources = [];
      let kbScopeTags = [];
      if (cfg.kb?.enabled !== false) {
        try {
          const suggestion = await getSuggestion({
            questionText: enrichedQuery,
            dbPath: cfg.dbPath,
            apiKey: cfg.gemini?.apiKey || '',
            model: cfg.gemini?.flashModel || 'gemini-flash-lite-latest',
            timeoutMs: cfg.kb?.timeoutMs ?? 7000,
            rootDir: cfg.rootDir || '',
            localAi: cfg.localAi
          });
          suggestedAnswer = suggestion?.suggestedAnswer || '';
          kbSources = suggestion?.kbSources || [];
          kbScopeTags = Array.isArray(suggestion?.matchedScopeTags) ? suggestion.matchedScopeTags : [];
        } catch (err) {
          console.warn(`[discord-support] Bỏ qua đề xuất KB (${messageId}):`, err.message);
        }
      }

      // 2. Định tuyến đa tầng theo từ khóa câu hỏi + phân loại tri thức tìm thấy từ KB
      // Nếu không khớp rule cụ thể -> ping toàn bộ nhóm phụ trách chính (VD cả 4 người), tuyệt đối không ping <!channel>
      const route = matchRoutingRules(enrichedQuery, cfg.routing, {
        extraCategories: kbScopeTags,
        defaultSlackUserId: cfg.defaultSlackUserId
      });
      const assignedSlackUserIds = route.slackUserIds.length > 0
        ? route.slackUserIds
        : getFallbackAssignees();
      const primaryCategory = route.categories.join(',');
      const primaryAssignee = assignedSlackUserIds.join(',');

      const safeTitle = redactSensitiveText(questionTitle);
      const safeBody = redactSensitiveText(enrichedBody);

      const { ticketCode } = store.saveTicket(cfg.dbPath, {
        channelType,
        guildId: guildId || cfg.discord.guildId,
        channelId,
        threadId,
        messageId,
        authorId: author.id,
        authorName,
        questionTitle: safeTitle,
        questionBody: safeBody,
        discordUrl,
        category: primaryCategory,
        assignedSlackUserId: primaryAssignee,
        questionNorm
      });

      // 3. Gửi thông báo đã ghi nhận cho KH trên đúng Forum thread hoặc reply đúng tin nhắn #help (khi DISCORD_REPLY_ENABLED=true)
      const ackText = buildCustomerAckMessage({
        authorId: author.id,
        channelType: channelType === 'forum_reply' ? 'forum' : channelType,
        templates: cfg.acknowledgement
      });
      let ackSent = false;
      if (cfg.discord.replyEnabled !== false) {
        try {
          await sendDiscord(cfg.discord.botToken, targetId, ackText, {
            replyToMessageId: (channelType === 'help' || channelType === 'forum_reply') ? messageId : ''
          });
          ackSent = true;
        } catch (err) {
          console.error(`[discord-support] Lỗi gửi xác nhận KH (${ticketCode}):`, err.message);
        }
      }

      // 4. Bắn thông tin câu hỏi gọn gàng về Slack + ping toàn bộ người phụ trách từng loại tri thức (+ đề xuất nếu có)
      const slackPayload = buildSlackSupportPayload({
        channelType,
        channelName: channelName || ((channelType === 'forum' || channelType === 'forum_reply') ? 'forum-discussion' : 'help'),
        authorName,
        questionTitle: safeTitle,
        questionBody: safeBody,
        discordUrl,
        assignedSlackUserIds,
        suggestedAnswer,
        kbSources
      });

      let slackSent = false;
      for (let attempt = 1; attempt <= 2 && !slackSent; attempt += 1) {
        try {
          const res = await sendSlack({
            ...slackPayload,
            webhookUrl: cfg.slack.webhookUrl || undefined,
            channel: cfg.slack.channelId || undefined
          });
          slackSent = Boolean(res?.ok);
        } catch (err) {
          console.error(`[discord-support] Lỗi gửi Slack lần ${attempt}/2 (${ticketCode}):`, err.message);
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, deps.slackRetryDelayMs ?? 1500));
        }
      }

      store.updateTicketFlags(cfg.dbPath, ticketCode, { ackSent, slackSent });
      return { ticketCode, ackSent, slackSent, category: primaryCategory, categories: route.categories, assignedSlackUserIds };
    } finally {
      releaseDedupKey();
    }
  }

  async function resolveForumChannelMeta(parentId) {
    const pid = String(parentId || '').trim();
    if (!pid) return null;
    if (cfg.discord.forumChannelId && pid === cfg.discord.forumChannelId) {
      return channelMetaCache.get(pid) || { type: 15, name: 'forum-discussion' };
    }
    if (cfg.discord.helpChannelId && pid === cfg.discord.helpChannelId) return null;
    if (channelMetaCache.has(pid)) {
      const cached = channelMetaCache.get(pid);
      return (cached?.type === 15 || cached?.type === 16) ? cached : null;
    }
    try {
      const info = await fetchChannel(cfg.discord.botToken, pid);
      if (info && info.id) {
        const meta = { type: Number(info.type), name: String(info.name || ''), parentId: String(info.parent_id || '') };
        setChannelMeta(info.id, meta);
        return (meta.type === 15 || meta.type === 16) ? meta : null;
      }
    } catch (err) {
      console.warn(`[discord-support] Không kiểm tra được metadata kênh ${pid}:`, err.message);
    }
    return null;
  }

  async function resolveForumThreadContext(channelId) {
    const cid = String(channelId || '').trim();
    if (!cid) return null;
    if (cfg.discord.helpChannelId && cid === cfg.discord.helpChannelId) return null;

    let meta = channelMetaCache.get(cid);
    if (!meta) {
      try {
        const info = await fetchChannel(cfg.discord.botToken, cid);
        if (info && info.id) {
          meta = { type: Number(info.type), name: String(info.name || ''), parentId: String(info.parent_id || '') };
          setChannelMeta(cid, meta);
        }
      } catch (err) {
        console.warn(`[discord-support] Không kiểm tra được thread ${cid}:`, err.message);
      }
    }
    if (!meta || (meta.type !== 10 && meta.type !== 11 && meta.type !== 12) || !meta.parentId) return null;

    const forumMeta = await resolveForumChannelMeta(meta.parentId);
    if (!forumMeta) return null;
    return {
      threadId: cid,
      threadName: meta.name || '',
      forumChannelId: meta.parentId,
      forumChannelName: forumMeta.name || 'forum-discussion'
    };
  }

  async function handleDispatch(eventType, data) {
    if (!data) return;
    const resolvedGuildId = data.guild_id || cfg.discord.guildId;
    if (cfg.discord.guildId && data.guild_id && String(data.guild_id) !== cfg.discord.guildId) return;

    // 0. Đồng bộ danh sách kênh & thread khi Bot join/ready để nhận diện mọi Forum channel và thread
    if (eventType === 'GUILD_CREATE') {
      if (Array.isArray(data.channels)) {
        for (const ch of data.channels) {
          if (ch?.id) setChannelMeta(ch.id, { type: Number(ch.type), name: String(ch.name || ''), parentId: String(ch.parent_id || '') });
        }
      }
      if (Array.isArray(data.threads)) {
        for (const th of data.threads) {
          if (th?.id) setChannelMeta(th.id, { type: Number(th.type || 11), name: String(th.name || ''), parentId: String(th.parent_id || '') });
        }
      }
      return;
    }
    if ((eventType === 'CHANNEL_UPDATE' || eventType === 'THREAD_UPDATE') && data.id) {
      setChannelMeta(data.id, { type: Number(data.type), name: String(data.name || ''), parentId: String(data.parent_id || '') });
      return;
    }

    // 0b. Kênh Forum mới được tạo (type 15 = GUILD_FORUM, 16 = GUILD_MEDIA) -> báo vào Slack
    if (eventType === 'CHANNEL_CREATE' && data.id) {
      const chType = Number(data.type);
      setChannelMeta(data.id, { type: chType, name: String(data.name || '') });
      if (chType !== 15 && chType !== 16) return;

      const dedupMsgId = `forumch-${data.id}`;
      if (store.hasProcessedMessage(cfg.dbPath, dedupMsgId)) return { skipped: 'duplicate_forum_channel' };

      const discordUrl = buildDiscordUrl(resolvedGuildId, String(data.id), '');
      const { ticketCode } = store.saveTicket(cfg.dbPath, {
        channelType: 'forum_channel',
        guildId: resolvedGuildId,
        channelId: String(data.id),
        threadId: '',
        messageId: dedupMsgId,
        authorId: 'system',
        authorName: 'Discord Server',
        questionTitle: String(data.name || 'forum-moi'),
        questionBody: redactSensitiveText(String(data.topic || '')),
        discordUrl,
        category: 'forum-channel-created',
        assignedSlackUserId: ''
      });

      const forumChannelPayload = buildSlackForumChannelPayload({
        channelName: data.name || '',
        topic: data.topic || '',
        discordUrl,
        assignedSlackUserIds: getFallbackAssignees()
      });
      let slackSent = false;
      for (let attempt = 1; attempt <= 2 && !slackSent; attempt += 1) {
        try {
          const res = await sendSlack({
            ...forumChannelPayload,
            webhookUrl: cfg.slack.webhookUrl || undefined,
            channel: cfg.slack.channelId || undefined
          });
          slackSent = Boolean(res?.ok);
        } catch (err) {
          console.error(`[discord-support] Lỗi báo tạo kênh Forum (${ticketCode}) lần ${attempt}/2:`, err.message);
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, deps.slackRetryDelayMs ?? 1500));
        }
      }
      store.updateTicketFlags(cfg.dbPath, ticketCode, { ackSent: false, slackSent });
      return { ticketCode, event: 'forum_channel_created', channelId: String(data.id), slackSent };
    }

    // A. Bài viết mới trong BẤT KỲ kênh Forum nào (type 15 / 16 hoặc DISCORD_FORUM_CHANNEL_ID)
    if (eventType === 'THREAD_CREATE') {
      if (data.id) {
        setChannelMeta(data.id, {
          type: Number(data.type || 11),
          name: String(data.name || ''),
          parentId: String(data.parent_id || '')
        });
      }
      if (data.newly_created === false) return;
      const forumMeta = await resolveForumChannelMeta(data.parent_id);
      if (!forumMeta) return;

      const threadId = String(data.id);
      if (store.hasProcessedThread(cfg.dbPath, threadId)) return { skipped: 'duplicate_thread' };

      let starterMsg = null;
      try {
        starterMsg = await fetchMsg(cfg.discord.botToken, threadId, threadId);
      } catch (err) {
        console.warn(`[discord-support] Không đọc được starter message của thread ${threadId}:`, err.message);
      }

      const author = starterMsg?.author || { id: data.owner_id, username: 'Khách hàng' };
      if (botUserId && String(author.id) === botUserId) return;

      // Discord REST GET /channels/{id}/messages/{id} không trả về field `member`, cần fallback tra cứu member theo Guild
      let member = starterMsg?.member || data.member?.member || data.member || null;
      if (!Array.isArray(member?.roles) && cfg.discord.staffRoleIds.size > 0 && resolvedGuildId && author?.id) {
        member = await fetchGuildMember(cfg.discord.botToken, resolvedGuildId, author.id).catch(() => null);
      }
      if (isStaffMember(cfg, author, member)) return;

      const { body } = buildBodyWithAttachments(starterMsg?.content, starterMsg?.attachments);
      return await processCustomerQuestion({
        channelType: 'forum',
        channelName: forumMeta.name || 'forum-discussion',
        guildId: data.guild_id,
        channelId: data.parent_id,
        threadId,
        messageId: starterMsg?.id || threadId,
        author,
        questionTitle: data.name || '',
        questionBody: body,
        rawText: starterMsg?.content || '',
        attachments: starterMsg?.attachments || []
      });
    }

    // B. Tin nhắn mới trong kênh #help HOẶC câu hỏi nối tiếp của KH trong thread Forum
    if (eventType === 'MESSAGE_CREATE') {
      // Bỏ qua tin nhắn hệ thống Discord (VD: type 7 = Welcome member join, type 6 = Pin)
      if (data.type !== undefined && data.type !== 0 && data.type !== 19) return;
      if (botUserId && String(data.author?.id) === botUserId) return;

      const isHelpChannel = Boolean(cfg.discord.helpChannelId && String(data.channel_id) === cfg.discord.helpChannelId);
      let forumThreadCtx = null;
      if (!isHelpChannel) {
        // Tin mở đầu thread Forum mới có data.id === data.channel_id -> đã được xử lý ở THREAD_CREATE
        if (String(data.id) === String(data.channel_id)) return;
        forumThreadCtx = await resolveForumThreadContext(data.channel_id);
        if (!forumThreadCtx) return;
      }

      let member = data.member || null;
      if (!Array.isArray(member?.roles) && cfg.discord.staffRoleIds.size > 0 && resolvedGuildId && data.author?.id) {
        member = await fetchGuildMember(cfg.discord.botToken, resolvedGuildId, data.author.id).catch(() => null);
      }
      if (isStaffMember(cfg, data.author, member)) return;

      const { body } = buildBodyWithAttachments(data.content, data.attachments);
      if (forumThreadCtx) {
        return await processCustomerQuestion({
          channelType: 'forum_reply',
          channelName: forumThreadCtx.forumChannelName,
          guildId: data.guild_id,
          channelId: forumThreadCtx.forumChannelId,
          threadId: forumThreadCtx.threadId,
          messageId: String(data.id),
          author: data.author,
          questionTitle: forumThreadCtx.threadName,
          questionBody: body,
          rawText: data.content || '',
          attachments: data.attachments || []
        });
      }

      return await processCustomerQuestion({
        channelType: 'help',
        channelName: channelMetaCache.get(cfg.discord.helpChannelId)?.name || 'help',
        guildId: data.guild_id,
        channelId: data.channel_id,
        threadId: '',
        messageId: String(data.id),
        author: data.author,
        questionTitle: '',
        questionBody: body,
        rawText: data.content || '',
        attachments: data.attachments || []
      });
    }
  }

  async function catchupMissedQuestions({
    lookbackHours = cfg.catchup?.lookbackHours ?? 72,
    delayMs = cfg.catchup?.delayMs ?? 1000,
    nowMs = Date.now()
  } = {}) {
    if (cfg.catchup?.enabled === false) return { skipped: 'disabled', forumSent: 0, helpSent: 0, skippedHandled: 0 };
    if (catchupRunning) return { skipped: 'already_running', forumSent: 0, helpSent: 0, skippedHandled: 0 };
    catchupRunning = true;

    const cutoffMs = nowMs - Math.max(1, Number(lookbackHours)) * 3600 * 1000;
    const memberCache = new Map();
    const resolveMember = async (author, existingMember) => {
      if (Array.isArray(existingMember?.roles)) return existingMember;
      const uid = String(author?.id || '');
      if (!uid || !cfg.discord.guildId || cfg.discord.staffRoleIds.size === 0) return existingMember || null;
      if (memberCache.has(uid)) return memberCache.get(uid);
      try {
        const fetched = await fetchGuildMember(cfg.discord.botToken, cfg.discord.guildId, uid);
        memberCache.set(uid, fetched);
        return fetched;
      } catch (err) {
        // Không cache kết quả lỗi để lần sau (tin khác cùng tác giả) thử lại thay vì downgrade Staff thành khách hàng
        logger.warn(`[catch-up] Không tra cứu được Guild Member ${uid} (${author?.username || '?'}): ${err.message}`);
        return null;
      }
    };
    const isMsgFromStaff = async (msg) => {
      if (!msg?.author) return true;
      if (botUserId && String(msg.author.id) === botUserId) return true;
      const member = await resolveMember(msg.author, msg.member);
      return isStaffMember(cfg, msg.author, member);
    };

    let forumSent = 0;
    let helpSent = 0;
    let skippedHandled = 0;

    try {
      // 1. Quét bù bài Forum tạo trong lookbackHours gần nhất, chưa có trong DB và CHƯA có Staff trả lời
      if (cfg.discord.guildId && cfg.discord.forumChannelId) {
        const active = await fetchActiveThreads(cfg.discord.botToken, cfg.discord.guildId).catch(() => ({ threads: [] }));
        const candidateThreads = [];
        for (const t of (active?.threads || [])) {
          const createdMs = Date.parse(t?.thread_metadata?.create_timestamp || '');
          if (!Number.isFinite(createdMs) || createdMs < cutoffMs) continue;
          const forumMeta = await resolveForumChannelMeta(t.parent_id);
          if (!forumMeta) continue;
          candidateThreads.push({ thread: t, forumMeta, createdMs });
        }
        candidateThreads.sort((a, b) => a.createdMs - b.createdMs);

        for (const { thread, forumMeta } of candidateThreads) {
          const threadId = String(thread.id);
          if (store.hasProcessedThread(cfg.dbPath, threadId)) continue;

          const msgs = await fetchMessages(cfg.discord.botToken, threadId, 50).catch(() => []);
          if (!Array.isArray(msgs) || msgs.length === 0) continue;
          const chronological = [...msgs].reverse();
          const starter = chronological[0];
          if (!starter?.author || (await isMsgFromStaff(starter))) continue;

          let hasStaffReply = false;
          for (const reply of chronological.slice(1)) {
            if (!reply?.author?.bot && (await isMsgFromStaff(reply))) {
              hasStaffReply = true;
              break;
            }
          }
          if (hasStaffReply) {
            skippedHandled += 1;
            continue;
          }

          const { body } = buildBodyWithAttachments(starter.content, starter.attachments);
          const res = await processCustomerQuestion({
            channelType: 'forum',
            channelName: forumMeta.name || 'forum-discussion',
            guildId: thread.guild_id || cfg.discord.guildId,
            channelId: String(thread.parent_id),
            threadId,
            messageId: String(starter.id || threadId),
            author: starter.author,
            questionTitle: thread.name || '',
            questionBody: body,
            rawText: starter.content || '',
            attachments: starter.attachments || []
          });
          if (res?.slackSent) {
            forumSent += 1;
            if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }

      // 2. Quét bù tin nhắn #help trong lookbackHours gần nhất, chưa có trong DB và CHƯA có Staff trả lời
      if (cfg.discord.helpChannelId) {
        const rawMsgs = await fetchMessages(cfg.discord.botToken, cfg.discord.helpChannelId, 100).catch(() => []);
        const recent = (Array.isArray(rawMsgs) ? rawMsgs : [])
          .filter((m) => {
            const ts = Date.parse(m?.timestamp || '');
            const validType = m?.type === undefined || m.type === 0 || m.type === 19;
            return validType && Number.isFinite(ts) && ts >= cutoffMs;
          })
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

        const staffMessages = [];
        const customerMessages = [];
        for (const m of recent) {
          if (m.author?.bot) continue;
          if (await isMsgFromStaff(m)) {
            staffMessages.push(m);
          } else {
            customerMessages.push(m);
          }
        }
        const recentById = new Map(recent.map((m) => [String(m.id), m]));

        for (const m of customerMessages) {
          const msgId = String(m.id);
          if (store.hasProcessedMessage(cfg.dbPath, msgId)) continue;

          const qTs = Date.parse(m.timestamp);
          const custId = String(m.author?.id || '');
          const hasStaffReply = staffMessages.some((sm) => {
            if (Date.parse(sm.timestamp) < qTs) return false;
            const refId = String(sm.message_reference?.message_id || '');
            if (refId === msgId) return true;
            if (custId && Array.isArray(sm.mentions) && sm.mentions.some((u) => String(u?.id) === custId)) return true;
            if (custId && String(sm.content || '').includes(`<@${custId}>`)) return true;
            // Khách gửi nhiều tin liên tiếp (burst) và Staff reply vào 1 tin trong burst -> coi cả burst đã được xử lý
            if (refId) {
              const refMsg = recentById.get(refId);
              const refTs = Date.parse(refMsg?.timestamp || '');
              if (refMsg && custId && String(refMsg.author?.id || '') === custId && Number.isFinite(refTs) && Math.abs(qTs - refTs) <= 120000) {
                return true;
              }
            }
            return false;
          });
          if (hasStaffReply) {
            skippedHandled += 1;
            continue;
          }

          const { body } = buildBodyWithAttachments(m.content, m.attachments);
          const res = await processCustomerQuestion({
            channelType: 'help',
            channelName: channelMetaCache.get(cfg.discord.helpChannelId)?.name || 'help',
            guildId: m.guild_id || cfg.discord.guildId,
            channelId: String(cfg.discord.helpChannelId),
            threadId: '',
            messageId: msgId,
            author: m.author,
            questionTitle: '',
            questionBody: body,
            rawText: m.content || '',
            attachments: m.attachments || []
          });
          if (res?.slackSent) {
            helpSent += 1;
            if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }

      logger.log(`🔄 [catch-up] Hoàn tất kiểm tra ${lookbackHours}h gần nhất: forum=${forumSent}, help=${helpSent}, skippedHandled=${skippedHandled}`);
      return { forumSent, helpSent, skippedHandled };
    } finally {
      catchupRunning = false;
    }
  }

  return { handleDispatch, setBotUserId, processCustomerQuestion, catchupMissedQuestions };
}

export function writeBotHealthFile(healthPath, connected, pid = process.pid) {
  try {
    fs.mkdirSync(path.dirname(healthPath), { recursive: true });
    const tmpPath = `${healthPath}.${pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({
      ok: Boolean(connected),
      connected: Boolean(connected),
      pid,
      ts: Date.now()
    }), 'utf8');
    fs.renameSync(tmpPath, healthPath);
    return true;
  } catch (_) {
    return false;
  }
}

export function isBotHealthFileFresh(healthPath, maxAgeMs = 120000, now = Date.now()) {
  try {
    const d = JSON.parse(fs.readFileSync(healthPath, 'utf8'));
    return Boolean(d && d.ok && d.connected && (now - d.ts) < maxAgeMs);
  } catch (_) {
    return false;
  }
}

export function bootstrapSupportGateway({
  cfg,
  handler,
  scheduler,
  createGateway = (opts) => new DiscordGatewayClient(opts),
  healthPath = path.join(path.dirname(cfg.dbPath), 'health.json'),
  logger = console
} = {}) {
  const inFlightDispatches = new Set();
  const trackTask = (promise) => {
    const p = Promise.resolve(promise).finally(() => inFlightDispatches.delete(p));
    inFlightDispatches.add(p);
    return p;
  };
  const writeHealth = (connected) => writeBotHealthFile(healthPath, connected, process.pid);

  let healthTimer = null;
  const gateway = createGateway({
    botToken: cfg.discord.botToken,
    onReady: (readyData) => {
      const user = readyData?.user;
      if (user?.id) handler.setBotUserId?.(user.id);
      writeHealth(true);
      if (!healthTimer) {
        healthTimer = setInterval(() => {
          writeHealth(gateway.isHealthy());
        }, 30000);
        healthTimer.unref?.();
      }
      logger.log(`🤖 Discord Support Bot đã sẵn sàng (${user?.username || 'Bot'})`);
      logger.log(`   • Forum Channel ID: ${cfg.discord.forumChannelId || 'N/A'}`);
      logger.log(`   • Help Channel ID : ${cfg.discord.helpChannelId || 'N/A'}`);
      logger.log(`   • Staff Roles: ${cfg.discord.staffRoleIds?.size || 0} | Staff Users: ${cfg.discord.staffUserIds?.size || 0}`);
      if ((cfg.discord.staffRoleIds?.size || 0) === 0 && (cfg.discord.staffUserIds?.size || 0) === 0) {
        logger.warn('   ⚠️ Chưa cấu hình DISCORD_STAFF_ROLE_IDS/DISCORD_STAFF_USER_IDS — catch-up có thể nhầm Staff thành khách hàng và bắn lại câu hỏi đã trả lời.');
      }
      scheduler?.start?.();
      if (cfg.catchup?.enabled !== false && typeof handler.catchupMissedQuestions === 'function') {
        trackTask(handler.catchupMissedQuestions().catch((err) => logger.warn('[catch-up] Lỗi quét bù:', err.message)));
      }
    },
    onDispatch: (t, d) => trackTask(handler.handleDispatch(t, d))
  });

  let shuttingDown = false;
  const shutdown = async ({ exit = true } = {}) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log('\n🔄 Đang dừng Discord Support Bot...');
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
    writeHealth(false);
    scheduler?.stop?.();
    gateway.stop?.();
    if (inFlightDispatches.size > 0) {
      await Promise.race([
        Promise.allSettled([...inFlightDispatches]),
        new Promise((resolve) => setTimeout(resolve, 5000))
      ]);
    }
    closeAllSupportDbs();
    if (exit) process.exit(0);
  };

  // Reset health.json trước khi kết nối để tránh stale ok:true sau crash/SIGKILL trước khi WebSocket READY
  writeHealth(false);
  gateway.start();

  return { gateway, healthPath, writeHealth, shutdown };
}

function main() {
  const args = process.argv.slice(2);
  const cfg = loadSupportConfig();
  const validation = validateConfig(cfg);

  if (args.includes('--check')) {
    console.log(JSON.stringify({
      valid: validation.valid,
      errors: validation.errors,
      configSource: cfg.configSource,
      guildId: cfg.discord.guildId || '(all)',
      forumChannelId: cfg.discord.forumChannelId || '(unset)',
      helpChannelId: cfg.discord.helpChannelId || '(unset)',
      replyEnabled: cfg.discord.replyEnabled !== false,
      staffRoleIdsCount: cfg.discord.staffRoleIds.size,
      staffUserIdsCount: cfg.discord.staffUserIds.size,
      llm: {
        localConfigured: Boolean(cfg.localAi?.enabled),
        localModel: cfg.localAi?.enabled ? cfg.localAi.model : '',
        geminiFallbackConfigured: Boolean(cfg.gemini?.apiKey && !/^your_.*_here$/i.test(cfg.gemini.apiKey))
      },
      slackConfigured: Boolean(cfg.slack.webhookUrl || (cfg.slack.botToken && cfg.slack.channelId)),
      scheduler: cfg.scheduler,
      catchup: cfg.catchup
    }, null, 2));
    process.exit(validation.valid ? 0 : 1);
  }

  if (!validation.valid) {
    console.error('❌ Cấu hình Discord Support Bot chưa hợp lệ:');
    for (const err of validation.errors) console.error(`  - ${err}`);
    console.error('👉 Xem hướng dẫn cấu hình tại: docs/guides/discord-support-bot.md');
    process.exit(1);
  }

  const handler = createSupportEventHandler(cfg);
  const scheduler = createKbScheduler(cfg);
  const { shutdown } = bootstrapSupportGateway({ cfg, handler, scheduler });
  process.on('SIGINT', () => shutdown({ exit: true }));
  process.on('SIGTERM', () => shutdown({ exit: true }));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isCli) {
  main();
}
