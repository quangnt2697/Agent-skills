/**
 * discord-rest.js — Gọi Discord REST API v10 (Node fetch thuần).
 *
 * RULE BẮT BUỘC: Mọi tin nhắn gửi ra kênh/thread khách hàng đều phải đi qua `sanitizeCustomerMessage()`.
 */

import { sanitizeCustomerMessage } from './safety-guard.js';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

async function discordRequest(botToken, method, endpoint, body = null, attempt = 0) {
  const headers = {
    'Authorization': `Bot ${botToken}`,
    'User-Agent': 'DNSE-Discord-Support-Bot (1.0)'
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${DISCORD_API_BASE}${endpoint}`, {
    method,
    headers,
    signal: AbortSignal.timeout(10000),
    ...(body !== null ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (res.status === 429 && attempt < 1) {
    const retryAfterSec = Number(data?.retry_after ?? res.headers.get('retry-after') ?? 1);
    const delayMs = Math.min(10000, Math.max(250, Math.ceil(retryAfterSec * 1000)));
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return discordRequest(botToken, method, endpoint, body, attempt + 1);
  }
  if (!res.ok) {
    throw new Error(`Discord REST ${method} ${endpoint} HTTP ${res.status}: ${data?.message || text.slice(0, 200)}`);
  }
  return data;
}

export async function getCurrentBotUser(botToken) {
  return await discordRequest(botToken, 'GET', '/users/@me');
}

export async function getChannelInfo(botToken, channelId) {
  return await discordRequest(botToken, 'GET', `/channels/${channelId}`);
}

export async function getChannelMessage(botToken, channelId, messageId) {
  return await discordRequest(botToken, 'GET', `/channels/${channelId}/messages/${messageId}`);
}

export async function getGuildMember(botToken, guildId, userId) {
  return await discordRequest(botToken, 'GET', `/guilds/${guildId}/members/${userId}`);
}

export async function getChannelMessages(botToken, channelId, limit = 50, beforeId = '') {
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  const qs = beforeId ? `?limit=${n}&before=${encodeURIComponent(beforeId)}` : `?limit=${n}`;
  return await discordRequest(botToken, 'GET', `/channels/${channelId}/messages${qs}`);
}

export async function getGuildActiveThreads(botToken, guildId) {
  return await discordRequest(botToken, 'GET', `/guilds/${guildId}/threads/active`);
}

export async function getForumArchivedThreads(botToken, channelId, limit = 50, beforeIso = '') {
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  const qs = beforeIso ? `?limit=${n}&before=${encodeURIComponent(beforeIso)}` : `?limit=${n}`;
  return await discordRequest(botToken, 'GET', `/channels/${channelId}/threads/archived/public${qs}`);
}

/**
 * Gửi tin nhắn vào channel hoặc thread trên Discord (bắt buộc qua safety-guard).
 */
export async function sendSafeDiscordMessage(botToken, channelOrThreadId, rawContent, { replyToMessageId = '' } = {}) {
  const { safeText, hadBlockedContent } = sanitizeCustomerMessage(rawContent, { fallbackOnTechnicalError: true });
  if (hadBlockedContent) {
    console.warn('[safety-guard] Đã tự động che thông tin nhạy cảm trước khi gửi sang Discord.');
  }

  const payload = {
    content: safeText.slice(0, 1950),
    allowed_mentions: { parse: ['users'] },
    ...(replyToMessageId
      ? {
          message_reference: {
            message_id: String(replyToMessageId),
            fail_if_not_exists: false
          }
        }
      : {})
  };

  return await discordRequest(botToken, 'POST', `/channels/${channelOrThreadId}/messages`, payload);
}
