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

function matchesRoutingKeyword(lowerText, rawKeyword) {
  const kw = String(rawKeyword || '').trim().toLowerCase();
  if (!kw) return false;
  if (kw.length <= 4 && /^[\p{L}\p{N}_-]+$/u.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(lowerText);
  }
  return lowerText.includes(kw);
}

/**
 * Định tuyến đa tầng: khớp toàn bộ chủ đề theo từ khóa trong câu hỏi HOẶC từ `extraCategories` của KB.
 * Hỗ trợ mỗi chủ đề khai báo 1 (`slackUserId`) hoặc nhiều member (`slackUserIds: []`).
 */
export function matchRoutingRules(fullText, routingRules = [], { extraCategories = [], defaultSlackUserId = '' } = {}) {
  const lower = String(fullText || '').toLowerCase();
  const extraSet = new Set(Array.isArray(extraCategories) ? extraCategories.map(String) : []);
  const categories = [];
  const categoryLabels = [];
  const slackUserIds = [];

  for (const rule of routingRules) {
    const kws = Array.isArray(rule.keywords) ? rule.keywords : [];
    const matchedByKeyword = kws.some((kw) => matchesRoutingKeyword(lower, kw));
    const matchedByKb = rule.category && extraSet.has(String(rule.category));
    if (matchedByKeyword || matchedByKb) {
      if (rule.category) categories.push(String(rule.category));
      if (rule.label || rule.category) categoryLabels.push(String(rule.label || rule.category));
      const ids = [
        ...(Array.isArray(rule.slackUserIds) ? rule.slackUserIds : []),
        ...(rule.slackUserId ? [rule.slackUserId] : [])
      ].map((id) => String(id || '').trim()).filter(Boolean);
      for (const id of ids) {
        if (!slackUserIds.includes(id)) slackUserIds.push(id);
      }
    }
  }

  if (categories.length === 0) {
    return {
      categories: ['general'],
      categoryLabels: ['Hỗ trợ chung'],
      slackUserIds: defaultSlackUserId ? [String(defaultSlackUserId)] : []
    };
  }
  if (slackUserIds.length === 0 && defaultSlackUserId) {
    slackUserIds.push(String(defaultSlackUserId));
  }
  return { categories, categoryLabels, slackUserIds };
}

export function matchRoutingRule(fullText, routingRules = [], defaultSlackUserId = '') {
  const multi = matchRoutingRules(fullText, routingRules, { defaultSlackUserId });
  return {
    category: multi.categories[0],
    categoryLabel: multi.categoryLabels[0],
    slackUserId: multi.slackUserIds[0] || ''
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

const VIETNAMESE_DIACRITIC_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

function isValidInlineCodeSpan(inner) {
  if (!inner || /^\s|\s$/.test(inner)) return false;
  if (inner.split(/\s+/).length >= 4 && VIETNAMESE_DIACRITIC_RE.test(inner)) return false;
  return true;
}

function sanitizeInlineBackticksLine(line) {
  const ticks = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '`') ticks.push(i);
  }
  if (ticks.length === 0) return line;

  const validPairs = [];
  let cursor = 0;
  while (cursor + 1 < ticks.length) {
    const start = ticks[cursor];
    const end = ticks[cursor + 1];
    const inner = line.slice(start + 1, end);
    if (isValidInlineCodeSpan(inner)) {
      validPairs.push([start, end]);
      cursor += 2;
    } else {
      cursor += 1;
    }
  }

  const keepIndices = new Set();
  for (const [s, e] of validPairs) {
    keepIndices.add(s);
    keepIndices.add(e);
  }

  let cleaned = '';
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '`' && !keepIndices.has(i)) continue;
    cleaned += line[i];
  }
  return cleaned
    .replace(/([(\[{])`([^`\n]+)`/g, '$1 `$2`')
    .replace(/`([^`\n]+)`([)\]}])/g, '`$1` $2');
}

function formatSlackSuggestionMrkdwn(raw) {
  let out = escapeSlackMrkdwn(truncateText(raw, 2200));
  // Chuyển heading Markdown (#, ##, ###) -> *Heading*
  out = out.replace(/^#{1,4}\s+([^\n]+)$/gm, '*$1*');
  // Chuyển Markdown **bold** -> Slack *bold*
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
  // Bỏ language hint (```json -> ```) và đảm bảo ``` nằm trên dòng riêng để Slack render code block chuẩn
  out = out.replace(/```[a-z0-9_-]*\n?/gi, '\n```\n');
  const fenceCount = (out.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) {
    out = `${out}\n\`\`\``;
  }
  // Tách code block ```...``` ra để xử lý inline backtick an toàn trên Slack
  const fencePlaceholders = [];
  out = out.replace(/```[\s\S]*?```/g, (block) => {
    const idx = fencePlaceholders.length;
    fencePlaceholders.push(block);
    return `\u0000FENCE_${idx}\u0000`;
  });
  out = out.split('\n').map(sanitizeInlineBackticksLine).join('\n');
  out = out.replace(/\u0000FENCE_(\d+)\u0000/g, (_, idx) => fencePlaceholders[Number(idx)] || '');
  // Chuyển bullet đầu dòng "* " hoặc "- " sang "• " cho thoáng mắt
  out = out.replace(/^[*-]\s+/gm, '• ');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function formatKbSourceLink(src) {
  if (!src) return '';
  if (typeof src === 'string') return `\`${escapeSlackMrkdwn(String(src).replace(/\s+/g, ' ').trim())}\``;
  const cleanTitle = truncateText(String(src.title || 'Tài liệu').replace(/\s+/g, ' ').trim(), 80);
  const title = escapeSlackMrkdwn(cleanTitle);
  const prefix = src.sourceType === 'confluence-attachment' ? '📎 ' : '';
  if (src.url && /^https?:\/\//i.test(src.url)) {
    return `<${src.url}|${prefix}${title} ↗>`;
  }
  return `\`${prefix}${title}\``;
}

/**
 * Slack Card tối giản, KHÔNG duplicate: chỉ dùng `blocks` cấp cao nhất
 * (`text` chỉ là bản dự phòng cho thông báo đẩy, Slack không hiển thị lại khi đã có blocks).
 *
 *  1. Header (plain_text, nổi bật): tiêu đề bài viết Forum, hoặc "Câu hỏi mới trên #help"
 *  2. Nội dung câu hỏi trích từ Discord (+ nút Mở Discord ↗) — không lặp lại tiêu đề
 *  3. Thông tin thêm: 📍 Kênh · 👉 Người phụ trách (nếu chưa có người riêng → chỉ ghi "Đội ngũ hỗ trợ DNSE", KHÔNG ping <!channel>)
 *  4. (Tùy chọn) 💡 Đề xuất trả lời — chỉ khi có tri thức
 */
function formatSlackMemberMention(ref) {
  const clean = String(ref || '').trim();
  if (!clean) return '';
  if (clean.startsWith('@') || clean.startsWith('<!') || clean.startsWith('<@')) return clean;
  if (/^[UW][A-Z0-9_]{2,}$/.test(clean)) return `<@${clean}>`;
  return `@${clean}`;
}

function buildQuotedBodyChunks(rawBody, maxEscapedLen = 2800) {
  const clean = String(rawBody || '').trim();
  if (!clean) return ['> _(Không có nội dung văn bản)_'];

  // Gộp các dòng trống thừa (VD \n\n trên Discord) để khối quote trên Slack gọn mắt, không bị hở khoảng cách lớn
  const lines = clean.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return ['> _(Không có nội dung văn bản)_'];
  const chunks = [];
  let current = '';

  const pushQuotedLine = (rawLine) => {
    const quotedLine = `> ${escapeSlackMrkdwn(rawLine)}`;
    if (!current) {
      current = quotedLine;
      return;
    }
    if (current.length + 1 + quotedLine.length <= maxEscapedLen) {
      current = `${current}\n${quotedLine}`;
    } else {
      chunks.push(current);
      current = quotedLine;
    }
  };

  for (const line of lines) {
    if (escapeSlackMrkdwn(line).length + 2 <= maxEscapedLen) {
      pushQuotedLine(line);
    } else {
      // Dòng đơn quá dài -> cắt theo đoạn nhỏ vẫn giữ nguyên đủ nội dung
      const sliceSize = Math.floor(maxEscapedLen * 0.75);
      for (let i = 0; i < line.length; i += sliceSize) {
        pushQuotedLine(line.slice(i, i + sliceSize));
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 10);
}

export function buildSlackSupportPayload({
  channelType,
  channelName,
  authorName,
  questionTitle,
  questionBody,
  discordUrl,
  assignedSlackUserId,
  assignedSlackUserIds = [],
  suggestedAnswer = '',
  kbSources = []
} = {}) {
  const hasSuggestion = Boolean(suggestedAnswer && String(suggestedAnswer).trim());
  const rawAssignees = Array.isArray(assignedSlackUserIds) && assignedSlackUserIds.length > 0
    ? assignedSlackUserIds
    : (assignedSlackUserId ? [assignedSlackUserId] : []);
  const cleanAssignees = [...new Set(rawAssignees.map((id) => String(id || '').trim()).filter(Boolean))];
  const hasAssignee = cleanAssignees.length > 0;
  const isForumPost = channelType === 'forum';
  const isForumFollowup = channelType === 'forum_reply';
  const channelText = (isForumPost || isForumFollowup)
    ? (channelName && channelName !== 'forum-discussion' ? `Forum (#${channelName})` : 'Forum')
    : `#${channelName || 'help'}`;

  // Header: plain_text (tối đa 150 ký tự, không cần escape)
  const headerTitle = isForumFollowup
    ? (questionTitle ? `Hỏi tiếp trong: ${truncateText(questionTitle, 110)}` : `Câu hỏi nối tiếp trên ${channelText}`)
    : (isForumPost && questionTitle
        ? truncateText(questionTitle, 130)
        : `Câu hỏi mới trên ${channelText}`);

  // Phân công: có người → @tất cả người phụ trách theo đúng thứ tự ưu tiên; không bao giờ ping <!channel>
  const assigneeMention = hasAssignee ? cleanAssignees.map(formatSlackMemberMention).join(', ') : 'Đội ngũ hỗ trợ DNSE';
  const pingMention = hasAssignee ? cleanAssignees.map(formatSlackMemberMention).join(' ') : '';

  // Nội dung: hiển thị ĐẦY ĐỦ câu hỏi (tự tách nhiều section block nếu dài > 2800 ký tự để không chạm giới hạn 3000 ký tự của Slack)
  const bodyText = isForumPost ? questionBody : (questionBody || questionTitle);
  const quotedChunks = buildQuotedBodyChunks(bodyText, 2800);

  const headerEmoji = isForumFollowup ? '💬' : '🆕';
  const channelBadge = (isForumPost || isForumFollowup) ? 'FORUM' : 'HELP';
  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: `${headerEmoji} ${channelBadge}: ${headerTitle}`, emoji: true }
    },
    ...quotedChunks.map((chunkText) => ({
      type: 'section',
      text: { type: 'mrkdwn', text: chunkText }
    })),
    ...(discordUrl
      ? [{
          type: 'actions',
          elements: [
            {
              type: 'button',
              text: { type: 'plain_text', text: 'Mở Discord ↗', emoji: true },
              style: 'primary',
              url: discordUrl
            }
          ]
        }]
      : []),
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `👉 ${assigneeMention}`
      }
    }
  ];

  if (hasSuggestion) {
    const cleanSuggested = formatSlackSuggestionMrkdwn(suggestedAnswer);
    blocks.push(
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `💡 *Đề xuất trả lời:*\n${cleanSuggested}`
        }
      }
    );

    const sourceLinks = Array.isArray(kbSources)
      ? kbSources.slice(0, 3).map(formatKbSourceLink).filter(Boolean)
      : [];
    if (sourceLinks.length > 0) {
      blocks.push({
        type: 'context',
        elements: [{ type: 'mrkdwn', text: `📚 *Tham chiếu:*  ${sourceLinks.join('  ·  ')}` }]
      });
    }
  }

  // `text` = bản dự phòng cho thông báo đẩy/ping (không hiển thị lại khi có blocks)
  const customerName = authorName || 'Khách hàng';
  const fallbackSummary = `${headerEmoji} ${escapeSlackMrkdwn(headerTitle)} — ${escapeSlackMrkdwn(channelText)} · ${escapeSlackMrkdwn(customerName)}`;
  return {
    text: pingMention ? `${pingMention} ${fallbackSummary}` : fallbackSummary,
    blocks
  };
}

/**
 * Slack Card thông báo khi có một kênh Forum mới (`type = 15 | 16`) được tạo trên Discord.
 */
export function buildSlackForumChannelPayload({
  channelName = '',
  topic = '',
  discordUrl = '',
  assignedSlackUserIds = []
} = {}) {
  const safeName = escapeSlackMrkdwn(String(channelName || 'forum-moi').trim());
  const cleanTopic = escapeSlackMrkdwn(truncateText(topic, 400));
  const bodyQuote = cleanTopic
    ? `> ${cleanTopic.replace(/\n+/g, '\n> ')}`
    : '> _(Kênh Forum mới vừa được tạo trên Discord)_';
  const cleanAssignees = [...new Set((Array.isArray(assignedSlackUserIds) ? assignedSlackUserIds : []).map((id) => String(id || '').trim()).filter(Boolean))];
  const pingMention = cleanAssignees.length > 0 ? cleanAssignees.map(formatSlackMemberMention).join(' ') : '';
  const assigneeLine = cleanAssignees.length > 0
    ? `   ·   👉 ${cleanAssignees.map(formatSlackMemberMention).join(', ')}`
    : '';
  const headerLine = `📢 DISCORD: Kênh Forum mới #${safeName}`;

  return {
    text: pingMention ? `${pingMention} ${headerLine}` : headerLine,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: `📢 DISCORD: Kênh Forum mới #${String(channelName || 'forum-moi').slice(0, 110)}`, emoji: true }
      },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: bodyQuote },
        ...(discordUrl
          ? {
              accessory: {
                type: 'button',
                text: { type: 'plain_text', text: 'Mở Forum ↗', emoji: true },
                style: 'primary',
                url: discordUrl
              }
            }
          : {})
      },
      {
        type: 'context',
        elements: [{ type: 'mrkdwn', text: `📍 *Kênh Forum mới*${assigneeLine}   ·   Mọi bài viết mới trong kênh này sẽ tự động được theo dõi.` }]
      }
    ]
  };
}
