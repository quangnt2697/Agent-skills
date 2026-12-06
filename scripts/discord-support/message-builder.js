/**
 * message-builder.js — Pure functions phân loại câu hỏi, tạo thông báo KH & Slack Card nổi bật cho kênh team.
 */

import { sanitizeCustomerMessage } from './safety-guard.js';

export function isCustomerQuestion({
  text = '',
  channelType = 'help',
  filters = {},
  hasAttachments = false
} = {}) {
  const clean = String(text || '').trim();
  const ignorePrefixes = Array.isArray(filters.ignorePrefixes) ? filters.ignorePrefixes : ['!', '/'];
  if (clean && ignorePrefixes.some((p) => clean.startsWith(p))) return false;

  if (!clean) return Boolean(hasAttachments);
  if (hasAttachments) return true;
  if (channelType === 'forum') return clean.length >= 3;

  const minLen = Number(filters.minQuestionLength ?? 12);
  if (clean.length < minLen && !clean.includes('?')) return false;

  if (filters.greetingOnlyRegex) {
    const greetRe = new RegExp(filters.greetingOnlyRegex, 'i');
    if (greetRe.test(clean)) return false;
  }
  return true;
}

export function matchRoutingRule(fullText, routingRules = [], defaultSlackUserId = '') {
  const lower = String(fullText || '').toLowerCase();
  for (const rule of routingRules) {
    const kws = Array.isArray(rule.keywords) ? rule.keywords : [];
    if (kws.some((kw) => kw && lower.includes(String(kw).toLowerCase()))) {
      return {
        category: rule.category || 'general',
        categoryLabel: rule.label || rule.category || 'Chung',
        slackUserId: rule.slackUserId || defaultSlackUserId || ''
      };
    }
  }
  return {
    category: 'general',
    categoryLabel: 'Hỗ trợ chung',
    slackUserId: defaultSlackUserId || ''
  };
}

export function buildCustomerAckMessage({
  authorId,
  channelType = 'help',
  templates = {}
} = {}) {
  const mention = authorId ? `<@${authorId}>` : 'bạn';
  const rawTemplate = channelType === 'forum'
    ? (templates.forum || 'Chào {mention}, cảm ơn bạn đã đặt câu hỏi tại **DNSE Developers**! Hệ thống đã ghi nhận nội dung và sẽ phản hồi bạn trong thời gian sớm nhất.')
    : (templates.help || 'Chào {mention}, cảm ơn bạn đã liên hệ! Câu hỏi của bạn đã được ghi nhận và đội ngũ DNSE sẽ phản hồi sớm nhất.');

  const filled = rawTemplate.replace(/\{mention\}/g, mention);
  return sanitizeCustomerMessage(filled, { fallbackOnTechnicalError: true }).safeText;
}

function escapeSlackMrkdwn(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function truncateText(text, maxLen = 600) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}…`;
}

/**
 * Tạo Slack Card bắt mắt với viền màu Discord Blurple (#5865F2) / Xanh lá (#16A34A khi có đề xuất),
 * đảm bảo đúng 5 thông tin (không hiển thị ID, ẩn đề xuất nếu chưa có tri thức):
 *  1. Tên khách hàng + Link Discord (nút bấm nổi bật)
 *  2. Kênh Forum / #help
 *  3. Nội dung câu hỏi
 *  4. Người trả lời (tag member, để trống nếu chưa cấu hình)
 *  5. Đề xuất trả lời (chỉ hiện khi có tri thức)
 */
export function buildSlackSupportPayload({
  channelType,
  channelName,
  authorName,
  questionTitle,
  questionBody,
  discordUrl,
  assignedSlackUserId,
  suggestedAnswer = '',
  kbSources = []
} = {}) {
  const hasSuggestion = Boolean(suggestedAnswer && String(suggestedAnswer).trim());
  const accentColor = hasSuggestion ? '#16A34A' : '#5865F2';
  const channelPill = channelType === 'forum' ? '💬 `Forum`' : `#️⃣ \`#${escapeSlackMrkdwn(channelName || 'help')}\``;
  const customerName = escapeSlackMrkdwn(authorName || 'Khách hàng');
  const customerText = `*👤 Khách hàng*\n*${customerName}*`;

  const trimmedBody = escapeSlackMrkdwn(truncateText(questionBody, 600));
  const titlePrefix = questionTitle ? `*${escapeSlackMrkdwn(truncateText(questionTitle, 140))}*\n` : '';
  const quotedBody = trimmedBody
    ? `> ${trimmedBody.replace(/\n+/g, '\n> ')}`
    : '> _(Không có nội dung văn bản)_';

  const assigneeText = assignedSlackUserId
    ? `👉 *Người trả lời:* <@${assignedSlackUserId}>`
    : '👉 *Người trả lời:* ';

  const cardBlocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: '📩 Câu hỏi mới từ Khách hàng Discord',
        emoji: true
      }
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: customerText },
        { type: 'mrkdwn', text: `*📍 Kênh*\n${channelPill}` }
      ]
    },
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*❓ Nội dung câu hỏi*\n${titlePrefix}${quotedBody}`
      }
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: assigneeText
      },
      ...(discordUrl
        ? {
            accessory: {
              type: 'button',
              text: { type: 'plain_text', text: 'Mở Discord ↗', emoji: true },
              style: 'primary',
              url: discordUrl
            }
          }
        : {})
    }
  ];

  if (hasSuggestion) {
    const cleanSuggested = escapeSlackMrkdwn(truncateText(suggestedAnswer, 2200));
    const sourceLine = Array.isArray(kbSources) && kbSources.length > 0
      ? `\n_Nguồn: ${kbSources.slice(0, 2).map(escapeSlackMrkdwn).join(' • ')}_`
      : '';
    cardBlocks.push(
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `💡 *Đề xuất trả lời (Copy-Paste):*\n\`\`\`\n${cleanSuggested}\n\`\`\`${sourceLine}`
        }
      }
    );
  }

  const fallbackSummary = escapeSlackMrkdwn(questionTitle || truncateText(questionBody, 90));
  return {
    text: `📩 [${channelType === 'forum' ? 'Forum' : `#${escapeSlackMrkdwn(channelName || 'help')}`}] ${customerName}: ${fallbackSummary}`,
    attachments: [
      {
        color: accentColor,
        blocks: cardBlocks
      }
    ]
  };
}
