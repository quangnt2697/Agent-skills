#!/usr/bin/env node
/**
 * index.js — Entry point Discord Support Bot (Phase 1: Inbound Moderation -> Ack KH -> Compact Slack Noti).
 *
 * Cách chạy:
 *   node scripts/discord-support/index.js --check    # Kiểm tra cấu hình không kết nối Gateway
 *   node scripts/discord-support/index.js            # Khởi động bot lắng nghe realtime
 */

import { redactSensitiveText } from '../lib/redact-secrets.js';
import { sendSlackMessage } from '../lib/slack-client.js';
import { loadSupportConfig, validateConfig } from './config.js';
import { DiscordGatewayClient } from './discord-gateway.js';
import { getChannelMessage, getGuildMember, sendSafeDiscordMessage } from './discord-rest.js';
import { classifyCustomerIntent } from './intent-classifier.js';
import { suggestAnswerForQuestion } from './knowledge-engine.js';
import { buildCustomerAckMessage, buildSlackSupportPayload, matchRoutingRules } from './message-builder.js';
import { buildPolicyRefusalMessage, evaluateInboundQuestion } from './safety-guard.js';
import { hasProcessedMessage, hasProcessedThread, nextRoundRobinAssignee, saveTicket, updateTicketFlags } from './ticket-store.js';

function isStaffMember(cfg, author, member) {
  if (!author) return true;
  if (author.bot) return true;
  if (cfg.discord.staffUserIds.has(String(author.id))) return true;
  const roles = Array.isArray(member?.roles) ? member.roles.map(String) : [];
  return roles.some((rid) => cfg.discord.staffRoleIds.has(rid));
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
    saveTicket: deps.saveTicket || saveTicket,
    updateTicketFlags: deps.updateTicketFlags || updateTicketFlags,
    nextRoundRobinAssignee: deps.nextRoundRobinAssignee || nextRoundRobinAssignee
  };
  const sendDiscord = deps.sendSafeDiscordMessage || sendSafeDiscordMessage;
  const sendSlack = deps.sendSlackMessage || sendSlackMessage;
  const fetchMsg = deps.getChannelMessage || getChannelMessage;
  const fetchGuildMember = deps.getGuildMember || getGuildMember;
  const getSuggestion = deps.suggestAnswerForQuestion || suggestAnswerForQuestion;
  const classifyIntent = deps.classifyCustomerIntent || classifyCustomerIntent;

  let botUserId = deps.botUserId || '';
  const setBotUserId = (id) => { botUserId = String(id || ''); };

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
        status: 'rejected_policy'
      });

      const refusalText = buildPolicyRefusalMessage({ authorId: author.id });
      let refusalSent = false;
      try {
        await sendDiscord(cfg.discord.botToken, targetId, refusalText, {
          replyToMessageId: channelType === 'help' ? messageId : ''
        });
        refusalSent = true;
      } catch (err) {
        console.error(`[discord-support] Lỗi gửi thông báo từ chối (${ticketCode}):`, err.message);
      }

      store.updateTicketFlags(cfg.dbPath, ticketCode, { ackSent: refusalSent, slackSent: false, status: 'rejected_policy' });
      return { ticketCode, blocked: true, reasonCode: policy.reasonCode, refusalSent, slackSent: false };
    }

    // 0b. Phân loại ý định 2 tầng (câu hỏi / báo lỗi vs câu kể / cảm thán / xã giao + đọc ảnh bằng Vision)
    const intentInputText = [questionTitle, rawText || questionBody].filter(Boolean).join('\n').trim();
    const intentRes = await classifyIntent({
      text: intentInputText,
      channelType,
      filters: cfg.filters,
      attachments,
      geminiCfg: cfg.gemini,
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
          rootDir: cfg.rootDir || ''
        });
        suggestedAnswer = suggestion?.suggestedAnswer || '';
        kbSources = suggestion?.kbSources || [];
        kbScopeTags = Array.isArray(suggestion?.matchedScopeTags) ? suggestion.matchedScopeTags : [];
      } catch (err) {
        console.warn(`[discord-support] Bỏ qua đề xuất KB (${messageId}):`, err.message);
      }
    }

    // 2. Định tuyến đa tầng theo từ khóa câu hỏi + phân loại tri thức tìm thấy từ KB
    const route = matchRoutingRules(enrichedQuery, cfg.routing, {
      extraCategories: kbScopeTags,
      defaultSlackUserId: cfg.defaultSlackUserId
    });
    const assignedSlackUserIds = route.slackUserIds.length > 0
      ? route.slackUserIds
      : (() => {
          const rr = store.nextRoundRobinAssignee(cfg.dbPath, cfg.fallbackRoundRobinSlackUserIds);
          return rr ? [rr] : [];
        })();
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
      assignedSlackUserId: primaryAssignee
    });

    // 3. Gửi thông báo đã ghi nhận cho KH trên đúng Forum thread hoặc reply đúng tin nhắn #help
    const ackText = buildCustomerAckMessage({
      authorId: author.id,
      channelType,
      templates: cfg.acknowledgement
    });
    let ackSent = false;
    try {
      await sendDiscord(cfg.discord.botToken, targetId, ackText, {
        replyToMessageId: channelType === 'help' ? messageId : ''
      });
      ackSent = true;
    } catch (err) {
      console.error(`[discord-support] Lỗi gửi xác nhận KH (${ticketCode}):`, err.message);
    }

    // 4. Bắn thông tin câu hỏi gọn gàng về Slack + ping toàn bộ người phụ trách từng loại tri thức (+ đề xuất nếu có)
    const slackPayload = buildSlackSupportPayload({
      channelType,
      channelName: channelType === 'forum' ? 'forum-discussion' : 'help',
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
  }

  async function handleDispatch(eventType, data) {
    if (!data) return;
    const resolvedGuildId = data.guild_id || cfg.discord.guildId;
    if (cfg.discord.guildId && data.guild_id && String(data.guild_id) !== cfg.discord.guildId) return;

    // A. Bài viết mới trong kênh Forum (forum-discussion)
    if (eventType === 'THREAD_CREATE') {
      if (!cfg.discord.forumChannelId || String(data.parent_id) !== cfg.discord.forumChannelId) return;
      if (data.newly_created === false) return;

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

    // B. Tin nhắn mới trong kênh #help (Text Channel)
    if (eventType === 'MESSAGE_CREATE') {
      if (!cfg.discord.helpChannelId || String(data.channel_id) !== cfg.discord.helpChannelId) return;
      // Bỏ qua tin nhắn hệ thống Discord (VD: type 7 = Welcome member join, type 6 = Pin)
      if (data.type !== undefined && data.type !== 0 && data.type !== 19) return;
      if (botUserId && String(data.author?.id) === botUserId) return;
      if (isStaffMember(cfg, data.author, data.member)) return;

      const { body } = buildBodyWithAttachments(data.content, data.attachments);
      return await processCustomerQuestion({
        channelType: 'help',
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

  return { handleDispatch, setBotUserId, processCustomerQuestion };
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
      slackConfigured: Boolean(cfg.slack.webhookUrl || (cfg.slack.botToken && cfg.slack.channelId))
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
  const gateway = new DiscordGatewayClient({
    botToken: cfg.discord.botToken,
    onReady: (readyData) => {
      const user = readyData?.user;
      if (user?.id) handler.setBotUserId(user.id);
      console.log(`🤖 Discord Support Bot đã sẵn sàng (${user?.username || 'Bot'})`);
      console.log(`   • Forum Channel ID: ${cfg.discord.forumChannelId || 'N/A'}`);
      console.log(`   • Help Channel ID : ${cfg.discord.helpChannelId || 'N/A'}`);
    },
    onDispatch: (t, d) => handler.handleDispatch(t, d)
  });

  const shutdown = () => {
    console.log('\n🔄 Đang dừng Discord Support Bot...');
    gateway.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  gateway.start();
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isCli) {
  main();
}
