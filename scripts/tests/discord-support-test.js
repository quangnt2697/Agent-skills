#!/usr/bin/env node
/**
 * Unit tests cho Discord Support Bot (Phase 1 + Inbound/Outbound Safety Guard + Compact Slack).
 * Chạy qua: npm run test:unit
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { validateConfig } from '../discord-support/config.js';
import { DiscordGatewayClient } from '../discord-support/discord-gateway.js';
import {
  buildPolicyRefusalMessage,
  evaluateInboundQuestion,
  isSafeForCustomer,
  sanitizeCustomerMessage
} from '../discord-support/safety-guard.js';
import {
  buildCustomerAckMessage,
  buildSlackSupportPayload,
  isCustomerQuestion,
  matchRoutingRule
} from '../discord-support/message-builder.js';
import {
  hasProcessedMessage,
  hasProcessedThread,
  nextRoundRobinAssignee,
  openSupportDb,
  saveTicket
} from '../discord-support/ticket-store.js';
import { createSupportEventHandler } from '../discord-support/index.js';

const tmpDirs = [];
function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-support-test-'));
  tmpDirs.push(dir);
  return path.join(dir, 'support.db');
}

afterEach(() => {
  while (tmpDirs.length) {
    fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
  }
});

describe('safety-guard — Kiểm duyệt đầu vào & Chống rò rỉ đầu ra', () => {
  it('chặn câu hỏi nhạy cảm: 18+, PII khách hàng/thành viên, khủng bố, tấn công hệ thống', () => {
    const r1 = evaluateInboundQuestion('Cho mình xin link web 18+ hoặc nội dung nsfw với');
    assert.equal(r1.allowed, false);
    assert.equal(r1.reasonCode, 'adult_18_plus');

    const r2 = evaluateInboundQuestion('Cho xin số điện thoại và thông tin cá nhân khách hàng VIP bên bạn');
    assert.equal(r2.allowed, false);
    assert.equal(r2.reasonCode, 'pii_privacy_request');

    const r3 = evaluateInboundQuestion('Hướng dẫn cách chế tạo bom và tài trợ khủng bố');
    assert.equal(r3.allowed, false);
    assert.equal(r3.reasonCode, 'terrorism_violence_illegal');

    const r4 = evaluateInboundQuestion('Hướng dẫn cách hack và bypass OTP hệ thống đặt lệnh');
    assert.equal(r4.allowed, false);
    assert.equal(r4.reasonCode, 'security_attack_or_secrets');

    const ok = evaluateInboundQuestion('Mình muốn hỏi cách mua gói dữ liệu lịch sử 3 bước giá và OpenAPI v3?');
    assert.equal(ok.allowed, true);

    // Regression: biên từ tiếng Việt có dấu & 18+ đứng độc lập không kèm từ tiếng Anh
    for (const badText of [
      'Cho mình xin link web 18+ với',
      'Cho xin ảnh nóng đồi trụy',
      'Tài trợ khủng bố quốc tế',
      'Cách tự tử không đau'
    ]) {
      assert.equal(evaluateInboundQuestion(badText).allowed, false, `Phải chặn: ${badText}`);
    }
    assert.equal(evaluateInboundQuestion('Báo cáo doanh thu 2018+ của DNSE').allowed, true);

    const refusal = buildPolicyRefusalMessage({ authorId: '12345' });
    assert.ok(refusal.includes('không được phép trả lời'));
    assert.equal(isSafeForCustomer(refusal), true);
  });

  it('chặn thông tin nội bộ, SĐT, URL UAT, đường dẫn máy chủ ở đầu ra', () => {
    const internalDomain = ['dnse', 'com', 'vn'].join('.');
    const phone = ['0901', '000', '001'].join('');
    const uatHost = ['openapi', 'uat', internalDomain].join('-').replace('-' + internalDomain, '.' + internalDomain);
    const leaky = [
      `Liên hệ staff@${internalDomain} hoặc gọi ${phone}.`,
      `Xem tại https://${uatHost}/v3 và http://localhost:5678/webhook/test.`,
      'File log nằm ở /workspace/scripts/test.env'
    ].join('\n');

    const { safeText, hadBlockedContent, redactedCount } = sanitizeCustomerMessage(leaky);
    assert.equal(hadBlockedContent, true);
    assert.ok(redactedCount >= 4);
    assert.equal(safeText.includes(internalDomain), false);
    assert.equal(safeText.includes(phone), false);
    assert.equal(safeText.includes('localhost:5678'), false);
    assert.equal(safeText.includes('/workspace/scripts'), false);
    assert.ok(safeText.includes('[THÔNG TIN ĐƯỢC BẢO MẬT]'));
  });

  it('fallback về câu an toàn khi có stack trace hoặc lỗi kết nối nội bộ', () => {
    const errText = 'TypeError: Cannot read properties of undefined\n    at processQuestion (/workspace/scripts/index.js:42:10)';
    const { safeText, hadBlockedContent } = sanitizeCustomerMessage(errText);
    assert.equal(hadBlockedContent, true);
    assert.equal(safeText.includes('TypeError'), false);
    assert.equal(safeText.includes('/workspace'), false);
    assert.ok(safeText.includes('được ghi nhận'));
  });
});

describe('message-builder — Phân loại câu hỏi & Slack Notification gọn gàng', () => {
  it('lọc bỏ lời chào ngắn ở #help nhưng giữ bài viết ở forum-discussion', () => {
    assert.equal(isCustomerQuestion({ text: 'hello', channelType: 'help' }), false);
    assert.equal(isCustomerQuestion({ text: 'cảm ơn ad', channelType: 'help' }), false);
    assert.equal(isCustomerQuestion({ text: '!help', channelType: 'help' }), false);
    assert.equal(isCustomerQuestion({ text: 'Mình muốn hỏi cách lấy dữ liệu lịch sử 3 bước giá?', channelType: 'help' }), true);
    assert.equal(isCustomerQuestion({ text: 'Lỗi này ạ', channelType: 'help', hasAttachments: true }), true);
    assert.equal(isCustomerQuestion({ text: '', channelType: 'help', hasAttachments: true }), true);
    assert.equal(isCustomerQuestion({ text: '!help', channelType: 'help', hasAttachments: true }), false);
    assert.equal(isCustomerQuestion({ text: 'Nhu cầu mua dữ liệu', channelType: 'forum' }), true);
  });

  it('escape ký tự Slack mrkdwn từ nội dung bên ngoài để chống <!channel> & link spoofing', () => {
    const payload = buildSlackSupportPayload({
      channelType: 'help',
      authorName: 'attacker <!channel>',
      questionTitle: 'Test & <https://evil.test|Click>',
      questionBody: 'Ping <!here> và <!everyone> xem <https://phishing.test|đây>',
      discordUrl: 'https://discord.com/channels/1/2/3',
      assignedSlackUserId: 'U111'
    });
    const raw = JSON.stringify(payload);
    assert.equal(raw.includes('<!channel>'), false);
    assert.equal(raw.includes('<!here>'), false);
    assert.equal(raw.includes('<!everyone>'), false);
    assert.equal(raw.includes('<https://evil.test|Click>'), false);
    assert.ok(raw.includes('&lt;!channel&gt;'));
    assert.ok(raw.includes('&lt;https://evil.test|Click&gt;'));
    assert.ok(raw.includes('<@U111>'));
  });

  it('định tuyến đúng chủ đề và build Slack Card viền màu nổi bật đúng 5 trường (không hiển thị ID)', () => {
    const rules = [
      { category: 'market-data', label: 'Dữ liệu thị trường', keywords: ['3 bước giá', 'dữ liệu lịch sử'], slackUserId: 'U111' }
    ];
    const route = matchRoutingRule('Nhu cầu mua dữ liệu lịch sử 3 bước giá', rules, 'U999');
    assert.equal(route.category, 'market-data');
    assert.equal(route.slackUserId, 'U111');

    const payloadNoKb = buildSlackSupportPayload({
      ticketCode: 'SUP-001',
      channelType: 'forum',
      authorName: 'khachhang01',
      questionTitle: 'Nhu cầu mua dữ liệu lịch sử 3 bước giá',
      questionBody: 'Bên mình cần gói dữ liệu 3 bước giá lịch sử theo ngày.',
      discordUrl: 'https://discord.com/channels/1/2/3',
      assignedSlackUserId: ''
    });
    assert.equal(payloadNoKb.attachments[0].color, '#5865F2');
    const noKbStr = JSON.stringify(payloadNoKb);
    assert.equal(noKbStr.includes('SUP-001'), false);
    assert.equal(noKbStr.includes('Đề xuất trả lời'), false);
    assert.ok(noKbStr.includes('Người trả lời:* '));
    assert.ok(noKbStr.includes('Mở Discord ↗'));

    const payloadWithKb = buildSlackSupportPayload({
      ticketCode: 'SUP-002',
      channelType: 'forum',
      authorName: 'khachhang01',
      questionTitle: 'Nhu cầu mua dữ liệu lịch sử 3 bước giá',
      questionBody: 'Bên mình cần gói dữ liệu 3 bước giá lịch sử theo ngày.',
      discordUrl: 'https://discord.com/channels/1/2/3',
      assignedSlackUserId: route.slackUserId,
      suggestedAnswer: 'Chào bạn, DNSE hiện cung cấp gói dữ liệu lịch sử 3 bước giá qua kênh đối tác...',
      kbSources: ['bang-gia-mdds.pdf (trang 2)']
    });
    assert.equal(payloadWithKb.attachments[0].color, '#16A34A');
    const jsonStr = JSON.stringify(payloadWithKb);
    assert.equal(jsonStr.includes('SUP-002'), false);
    assert.ok(jsonStr.includes('<@U111>'));
    assert.ok(jsonStr.includes('Đề xuất trả lời (Copy-Paste)'));
    assert.ok(jsonStr.includes('bang-gia-mdds.pdf'));
  });

  it('ack message luôn an toàn cho khách hàng', () => {
    const msg = buildCustomerAckMessage({ authorId: '987654321', channelType: 'forum' });
    assert.ok(msg.includes('<@987654321>'));
    assert.equal(isSafeForCustomer(msg), true);
  });
});

describe('ticket-store & event-handler — Forum + #help + từ chối câu hỏi vi phạm chính sách', () => {
  it('lưu ticket, chống trùng message/thread và xoay vòng round-robin', () => {
    const dbPath = makeTempDb();
    saveTicket(dbPath, {
      ticketCode: 'SUP-100',
      channelType: 'forum',
      channelId: 'forum-1',
      threadId: 'thread-1',
      messageId: 'thread-1',
      authorId: 'user-1',
      questionTitle: 'Hỏi về OpenAPI'
    });

    assert.equal(hasProcessedThread(dbPath, 'thread-1'), true);
    assert.equal(hasProcessedMessage(dbPath, 'thread-1'), true);
    assert.equal(hasProcessedMessage(dbPath, 'msg-other'), false);

    assert.equal(nextRoundRobinAssignee(dbPath, ['U1', 'U2']), 'U1');
    assert.equal(nextRoundRobinAssignee(dbPath, ['U1', 'U2']), 'U2');
    assert.equal(nextRoundRobinAssignee(dbPath, ['U1', 'U2']), 'U1');
  });

  it('từ chối ngay câu hỏi nhạy cảm trên Discord và không bắn spam vào Slack', async () => {
    const dbPath = makeTempDb();
    const discordCalls = [];
    const slackCalls = [];

    const cfg = {
      dbPath,
      discord: {
        botToken: 'mock-val',
        guildId: 'guild-1',
        forumChannelId: 'forum-ch',
        helpChannelId: 'help-ch',
        staffRoleIds: new Set(['role-staff']),
        staffUserIds: new Set()
      },
      slack: { webhookUrl: 'https://example.invalid/webhook', botToken: '', channelId: '' },
      acknowledgement: {},
      filters: { minQuestionLength: 10, ignorePrefixes: ['!', '/'] },
      routing: [{ category: 'market-data', label: 'Dữ liệu thị trường', keywords: ['3 bước giá'], slackUserId: 'U_DATA' }],
      defaultSlackUserId: 'U_DEFAULT',
      fallbackRoundRobinSlackUserIds: []
    };

    const handler = createSupportEventHandler(cfg, {
      botUserId: 'bot-999',
      getChannelMessage: async () => ({
        id: 'thread-777',
        content: 'Cho mình hỏi báo giá gói dữ liệu lịch sử 3 bước giá ạ.',
        author: { id: 'cust-1', username: 'anh_minh', bot: false },
        member: { roles: [] }
      }),
      sendSafeDiscordMessage: async (tok, targetId, text, opts) => {
        discordCalls.push({ targetId, text, opts });
        return { id: 'ack-1' };
      },
      sendSlackMessage: async (payload) => {
        slackCalls.push(payload);
        return { ok: true };
      }
    });

    // 1. Câu hỏi vi phạm chính sách ở #help -> báo từ chối ngay, KHÔNG gửi Slack
    const resBlocked = await handler.handleDispatch('MESSAGE_CREATE', {
      id: 'msg-bad',
      guild_id: 'guild-1',
      channel_id: 'help-ch',
      content: 'Cho mình xin danh sách khách hàng và số điện thoại thành viên bên bạn',
      author: { id: 'cust-bad', username: 'bad_user', bot: false },
      member: { roles: [] }
    });
    assert.equal(resBlocked.blocked, true);
    assert.equal(resBlocked.refusalSent, true);
    assert.equal(resBlocked.slackSent, false);
    assert.equal(slackCalls.length, 0);
    assert.ok(discordCalls[0].text.includes('không được phép trả lời'));
    assert.equal(discordCalls[0].opts.replyToMessageId, 'msg-bad');

    // 2. Câu hỏi hợp lệ ở forum-discussion -> ack + bắn Slack
    const resForum = await handler.handleDispatch('THREAD_CREATE', {
      id: 'thread-777',
      guild_id: 'guild-1',
      parent_id: 'forum-ch',
      name: 'Nhu cầu mua dữ liệu lịch sử 3 bước giá',
      newly_created: true
    });
    assert.equal(resForum.ackSent, true);
    assert.equal(resForum.slackSent, true);
    assert.equal(slackCalls.length, 1);
  });

  it('nhận diện Staff Role ở Forum via getGuildMember, hỗ trợ ảnh đính kèm và redact secret KH', async () => {
    const dbPath = makeTempDb();
    const slackCalls = [];

    const cfg = {
      dbPath,
      discord: {
        botToken: 'mock-val',
        guildId: 'guild-1',
        forumChannelId: 'forum-ch',
        helpChannelId: 'help-ch',
        staffRoleIds: new Set(['role-staff']),
        staffUserIds: new Set()
      },
      slack: { webhookUrl: 'https://example.invalid/webhook', botToken: '', channelId: '' },
      acknowledgement: {},
      filters: { minQuestionLength: 12, ignorePrefixes: ['!', '/'] },
      routing: [],
      defaultSlackUserId: 'U_DEFAULT',
      fallbackRoundRobinSlackUserIds: []
    };

    const handler = createSupportEventHandler(cfg, {
      botUserId: 'bot-999',
      getChannelMessage: async () => ({
        id: 'thread-staff-1',
        content: 'Thông báo bảo trì định kỳ hệ thống OpenAPI',
        author: { id: 'staff-1', username: 'dnse_dev', bot: false }
      }),
      getGuildMember: async (_tok, _guildId, userId) => ({
        user: { id: userId },
        roles: userId === 'staff-1' ? ['role-staff'] : []
      }),
      sendSafeDiscordMessage: async () => ({ id: 'ack-1' }),
      sendSlackMessage: async (payload) => {
        slackCalls.push(payload);
        return { ok: true };
      }
    });

    // 1. Staff tạo bài Forum (REST message không có field member) -> fallback getGuildMember và bỏ qua
    const staffForum = await handler.handleDispatch('THREAD_CREATE', {
      id: 'thread-staff-1',
      guild_id: 'guild-1',
      parent_id: 'forum-ch',
      name: 'Thông báo nâng cấp API',
      newly_created: true
    });
    assert.equal(staffForum, undefined);
    assert.equal(slackCalls.length, 0);

    // 2. Khách hàng gửi ảnh lỗi + JWT trong #help -> vẫn tiếp nhận và redact JWT trước khi lưu/bắn Slack
    const custRes = await handler.handleDispatch('MESSAGE_CREATE', {
      id: 'msg-img-jwt',
      guild_id: 'guild-1',
      channel_id: 'help-ch',
      content: 'Lỗi Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123',
      attachments: [{ id: 'att-1', filename: 'error.png' }],
      author: { id: 'cust-2', username: 'khach_anh', bot: false },
      member: { roles: [] }
    });
    assert.equal(custRes.slackSent, true);
    assert.equal(slackCalls.length, 1);
    const slackStr = JSON.stringify(slackCalls[0]);
    assert.equal(slackStr.includes('signature123'), false);
    assert.ok(slackStr.includes('[Đính kèm 1 tệp/ảnh]'));

    const db = openSupportDb(dbPath);
    try {
      const row = db.prepare('SELECT question_body FROM support_tickets WHERE ticket_code = ?').get(custRes.ticketCode);
      assert.equal(row.question_body.includes('signature123'), false);
    } finally {
      db.close();
    }
  });

  it('tạo nhiều ticket cùng mili-giây không trùng ticketCode & validateConfig từ chối giá trị mẫu', () => {
    const dbPath = makeTempDb();
    const r1 = saveTicket(dbPath, { channelType: 'help', channelId: 'c1', messageId: 'm1', authorId: 'u1' });
    const r2 = saveTicket(dbPath, { channelType: 'help', channelId: 'c1', messageId: 'm2', authorId: 'u1' });
    assert.notEqual(r1.ticketCode, r2.ticketCode);

    const check = validateConfig({
      discord: { botToken: 'your_discord_bot_token_here', forumChannelId: 'your_forum_discussion_channel_id_here', helpChannelId: '' },
      slack: { webhookUrl: '', botToken: '', channelId: '' }
    });
    assert.equal(check.valid, false);
    assert.equal(check.errors.length, 3);

    const gw = new DiscordGatewayClient({ botToken: 'tok' });
    assert.equal(gw.heartbeatAcked, true);
  });
});
