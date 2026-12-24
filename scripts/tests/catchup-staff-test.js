#!/usr/bin/env node
/**
 * Test catch-up không bắn lại câu hỏi đã được Staff trả lời:
 * - Nhận diện Staff qua Role khi tra cứu Guild Member.
 * - Không cache lỗi tra cứu member (tránh downgrade Staff thành khách hàng).
 * - Gộp burst nhiều tin liên tiếp của cùng khách khi Staff reply vào 1 tin trong burst.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { createSupportEventHandler } from '../discord-support/index.js';

const tmpDirs = [];
function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-staff-test-'));
  tmpDirs.push(dir);
  return path.join(dir, 'support.db');
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

function makeCfg(dbPath, overrides = {}) {
  return {
    dbPath,
    rootDir: process.cwd(),
    discord: {
      botToken: 'tok',
      guildId: 'g1',
      forumChannelId: 'forum-1',
      helpChannelId: 'help-1',
      staffRoleIds: new Set(['role-staff']),
      staffUserIds: new Set(),
      replyEnabled: false
    },
    slack: { webhookUrl: 'https://example.invalid/wh', botToken: '', channelId: '' },
    acknowledgement: {},
    filters: {},
    routing: [],
    defaultSlackUserId: '',
    fallbackRoundRobinSlackUserIds: [],
    catchup: { enabled: true, lookbackHours: 72, delayMs: 0 },
    ...overrides
  };
}

function makeHandler(cfg, deps = {}) {
  const sentSlack = [];
  const handler = createSupportEventHandler(cfg, {
    sendSafeDiscordMessage: async () => ({ id: 'ok' }),
    sendSlackMessage: async (payload) => { sentSlack.push(payload); return { ok: true }; },
    suggestAnswerForQuestion: async () => ({ suggestedAnswer: '', kbSources: [], matchedScopeTags: [], hits: 0 }),
    classifyCustomerIntent: async () => ({ intent: 'question', shouldRespond: true, imageSummary: '', reason: 'test' }),
    getGuildMember: async (_token, _guild, uid) => ({ roles: uid === 'staff-1' ? ['role-staff'] : [] }),
    logger: { log: () => {}, warn: () => {} },
    ...deps
  });
  return { handler, sentSlack };
}

describe('catch-up — không bắn lại câu hỏi đã có Staff trả lời', () => {
  it('bỏ qua burst nhiều tin liên tiếp khi Staff role reply vào 1 tin trong burst', async () => {
    const dbPath = makeTempDb();
    const now = Date.now();
    const iso = (msAgo) => new Date(now - msAgo).toISOString();
    const { handler, sentSlack } = makeHandler(makeCfg(dbPath), {
      getGuildActiveThreads: async () => ({ threads: [] }),
      getChannelMessages: async () => [
        { id: '300', type: 19, timestamp: iso(1000 * 60), content: 'Hi b, đang gặp issue gì à', author: { id: 'staff-1', username: 'hyhy95' }, message_reference: { message_id: '299' } },
        { id: '299', type: 0, timestamp: iso(1000 * 60 * 3), content: 'email-otp', author: { id: 'cust-1', username: 'homida' } },
        { id: '298', type: 0, timestamp: iso(1000 * 60 * 3 + 3000), content: 'SEND_OTP_ERROR', author: { id: 'cust-1', username: 'homida' } },
        { id: '297', type: 0, timestamp: iso(1000 * 60 * 3 + 6000), content: 'reverse position', author: { id: 'cust-1', username: 'homida' } }
      ]
    });
    const res = await handler.catchupMissedQuestions({ lookbackHours: 72, delayMs: 0 });
    assert.equal(sentSlack.length, 0);
    assert.equal(res.helpSent, 0);
    assert.ok(res.skippedHandled >= 2);
  });

  it('không cache lỗi getGuildMember: tin Staff tiếp theo vẫn được retry và nhận diện đúng', async () => {
    const dbPath = makeTempDb();
    const now = Date.now();
    const iso = (msAgo) => new Date(now - msAgo).toISOString();
    let memberCalls = 0;
    const warnings = [];
    const { handler, sentSlack } = makeHandler(makeCfg(dbPath), {
      getGuildActiveThreads: async () => ({ threads: [] }),
      getChannelMessages: async () => [
        { id: '402', type: 0, timestamp: iso(1000 * 60 * 2), content: 'Cảm ơn bạn đã phản hồi', author: { id: 'staff-1', username: 'hyhy95' } },
        { id: '401', type: 0, timestamp: iso(1000 * 60 * 4), content: 'Kiểm tra lại giúp mình nhé', author: { id: 'staff-1', username: 'hyhy95' } }
      ],
      getGuildMember: async () => {
        memberCalls += 1;
        if (memberCalls === 1) throw new Error('HTTP 429 rate limited');
        return { roles: ['role-staff'] };
      },
      logger: { log: () => {}, warn: (m) => warnings.push(String(m)) }
    });
    await handler.catchupMissedQuestions({ lookbackHours: 72, delayMs: 0 });
    assert.equal(memberCalls, 2);
    assert.ok(warnings.some((w) => w.includes('Không tra cứu được Guild Member')));
    // Tin staff thứ 2 được nhận diện nên không có ticket Slack nào cho nó; tin đầu bị lỗi fetch nên chỉ có thể 1 ticket
    assert.ok(sentSlack.length <= 1);
  });

  it('bỏ qua thread Forum khi Staff role đã trả lời trong thread', async () => {
    const dbPath = makeTempDb();
    const nowIso = new Date().toISOString();
    const { handler, sentSlack } = makeHandler(makeCfg(dbPath), {
      getGuildActiveThreads: async () => ({
        threads: [{
          id: 'thread-1',
          parent_id: 'forum-1',
          guild_id: 'g1',
          name: 'Nhờ hỗ trợ API',
          thread_metadata: { create_timestamp: nowIso }
        }]
      }),
      // Discord REST trả newest -> oldest
      getChannelMessages: async () => ([
        { id: '502', content: 'Bạn gửi thêm thông tin nhé', author: { id: 'staff-1', username: 'hyhy95' } },
        { id: '501', content: 'Nhờ các anh IT hỗ trợ vài vấn đề', author: { id: 'cust-1', username: 'khach' } }
      ])
    });
    const res = await handler.catchupMissedQuestions({ lookbackHours: 72, delayMs: 0 });
    assert.equal(sentSlack.length, 0);
    assert.equal(res.forumSent, 0);
    assert.ok(res.skippedHandled >= 1);
  });
});
