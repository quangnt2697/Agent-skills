/**
 * intent-classifier.js — Bộ phân loại ý định 2 tầng (Rule-based Tiếng Việt + Gemini Vision Multimodal):
 *  - Phân biệt chuẩn: `question` (câu hỏi / báo lỗi cần hỗ trợ) vs `statement` (câu kể / báo cáo đã xong)
 *    vs `exclamation` (cảm thán / khen ngợi) vs `chitchat` (chào hỏi / cảm ơn / emoji).
 *  - Bắt trọn câu hỏi ngắn không có dấu `?` (VD: "@HYHY ratelimit mới bị hạ à a", "api lỗi 429 rồi").
 *  - Khi tin nhắn có ảnh đính kèm (`image/*`), dùng Gemini Flash-Lite Vision đọc nội dung ảnh
 *    để xác định có phải ảnh lỗi cần hỗ trợ không và trích xuất thông tin kỹ thuật cho KB search.
 */

import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { isBlockedSsrfUrlAsync } from '../lib/projects-config.js';
import { redactSensitiveText } from '../lib/redact-secrets.js';
import { ALLOWED_SCOPE_RULES } from './kb-scope.js';
import { callLlm, isLocalAiConfigured, isUsableKey, resolveGeminiCandidates } from './llm-client.js';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

// ── TẦNG 1: RULE-BASED TIẾNG VIỆT & TIẾNG ANH (0 ms, 0 token) ────────────────

// Gỡ Discord mentions (<@123>, <@!123>, <@&123>, <#123>) để phân tích đúng nội dung thực
export function stripDiscordMentions(rawText) {
  return String(rawText || '')
    .replace(/<@[!&]?\d+>/g, ' ')
    .replace(/<#\d+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Chào hỏi / cảm ơn / xác nhận ngắn / emoji-only -> KHÔNG phải câu hỏi
const CHITCHAT_ONLY_RE = /^(?:hi|hello|hey|chào|xin chào|alo|thanks|thank you|tks|ty|cảm ơn|cam on|cám ơn|ok|oke|okay|okela|noted|rõ rồi|vâng|dạ|dạ vâng|yes|yep|done|good|nice|haha|hihi|hehe|kkk+|👍|🙏|❤️|🔥|🎉|\s|[!.,~])+$/iu;

// Câu cảm thán / khen ngợi / báo đã xử lý xong (statement/exclamation) -> KHÔNG spam khách
const EXCLAMATION_OR_RESOLVED_RE = /(?:^(?:ngon|tuyệt|tuyệt vời|đỉnh|xịn|hay|ổn|quá tuyệt|cảm ơn|cam on|cám ơn|thanks|thank you)\b|\b(?:chạy được rồi|được rồi|xong rồi|tích hợp xong|làm xong|cài xong|test xong|đã xong|chạy ổn|ok rồi|ổn rồi|nhận được rồi|fix được rồi|resolved|solved|worked|works now)\b)/iu;

// Câu hỏi ngược lại hoặc hướng dẫn từ nhân viên hỗ trợ / member DNSE gửi tới khách hàng -> BỎ QUA
const STAFF_FOLLOWUP_RE = /(?:^(?:bạn|b|anh|a|chị)\s+(?:thử|vui\s*lòng|gửi\s+(?:giúp|cho)\s*(?:mình|em|e)|cho\s+(?:mình|em|e|bên\s+(?:mình|em))\s+(?:xin|biết)|qua\s+(?:channel|kênh)|vào\s+(?:channel|kênh)|tạo\s+(?:1\s+)?ticket|đang\s+(?:gọi|dùng|call|test)|có\s+(?:gặp|gọi)|xem\s+(?:các\s+)?api|thấy\s+api\s+nào)|bên\s+(?:mình|em)\s+(?:chưa\s+hỗ\s+trợ|hiện\s+chưa\s+hỗ\s+trợ|đang\s+(?:ktra|kiểm\s+tra)|để\s+(?:bên\s+(?:e|em)|mình)\s+(?:ktra|kiểm\s+tra|check)))/iu;

// Dấu hiệu câu hỏi rõ ràng (kể cả câu rất ngắn KHÔNG có dấu ?)
const EXPLICIT_QUESTION_RE = new RegExp(
  [
    // Từ để hỏi tiếng Việt & tiếng Anh
    '(?<![\\p{L}\\p{N}_])(?:như\\s*nào|thế\\s*nào|ra\\s*sao|tại\\s*sao|vì\\s*sao|bao\\s*nhiêu|ở\\s*đâu|khi\\s*nào|lúc\\s*nào|làm\\s*sao|cách\\s*nào|loại\\s*nào|gói\\s*nào|link\\s*nào|hỏi\\s*chút|cho\\s*(?:mình|em|e|tôi|mk)\\s*hỏi|xin\\s*hỏi|hướng\\s*dẫn|how\\s+to|what\\s+is|why\\s+is|where\\s+is)(?![\\p{L}\\p{N}_])',
    // Trợ từ nghi vấn cuối câu không cần dấu ? (VD: "ratelimit mới bị hạ à a", "có hỗ trợ k", "dc k", "thì phải", "đk nhỉ")
    '(?:\\s|^)(?:à|hả|hử|nhỉ|nhể|chưa|không|ko|k|khum|vậy|v|sao|gì|đâu|thì\\s*phải|(?:được|dc|đc)\\s*(?:k|ko|không|khum)|(?:đúng|đk|dk)\\s*(?:k|ko|không|nhỉ|nhể))(?:\\s+(?:a|anh|chị|c|em|e|ad|admin|shop|team|b|bạn|mn|mọi người|ơi|ạ|nhỉ|nhé))?\\s*[.!?]*$'
  ].join('|'),
  'iu'
);

// Câu yêu cầu hỗ trợ / xin kiểm tra / liên hệ từ khách hàng không viết dạng nghi vấn
const SUPPORT_REQUEST_RE = /(?<![\p{L}\p{N}_])(?:(?<!đã\s)(?:hỗ|hổ)\s*trợ\s+(?:mình|em|e|anh|a|với|giúp|được|dc|đc|k|ko|không)|(?:giúp|check|kiểm\s*tra|xem|tư\s*vấn)\s+(?:mình|em|e|giúp|với|nhé|ạ)|(?:nhờ|xin|cần|muốn|yêu\s*cầu|add|thêm|mở)\s+(?:ad|admin|team|bên\s*(?:bạn|em|mình|dnse)|hỗ\s*trợ|mở\s*quyền|whitelist|bỏ\s*chặn|mở\s*chặn|đăng\s*ký)|(?:whitelist|bỏ\s*chặn|mở\s*chặn)\s+(?:ip|vps|server|giúp)|cho\s+(?:mình|em|e|anh|tôi)\s+(?:xin|đăng\s*ký|hỏi)|có\s*ai\s+(?:hỗ|hổ)\s*trợ)(?![\p{L}\p{N}_])/iu;

// Câu báo lỗi / sự cố / phản hồi bất thường từ KH (dù viết dạng câu trần thuật không có dấu ?)
const ISSUE_REPORT_RE = /(?<![\p{L}\p{N}_])(?:bị\s*lỗi|gặp\s*lỗi|báo\s*lỗi|lỗi\s*(?:4\d\d|5\d\d|kết\s*nối|đặt\s*lệnh|token|api|ws|socket)|không\s*(?:kết\s*nối|đặt|lấy|gọi|nhận|đăng\s*nhập|thấy)\s*được|ko\s*(?:kết\s*nối|đặt|lấy|gọi|nhận|thấy)|(?:báo|trả(?:\s*về)?|hiển\s*thị)(?:\s+[\p{L}\p{N}_."'`-]+){0,3}\s+(?:là\s+)?(?:null|rỗng|empty|sai|thiếu|lỗi|timeout)|mất\s*kết\s*nối|ngắt\s*kết\s*nối|chưa\s*nhận\s*được|không\s*khớp|lệch\s*dữ\s*liệu|bị\s*(?:429|401|403|500|502|503|chặn|hạ|giới\s*hạn|disconnect|ngắt|timeout|reject|treo|chậm|miss|delay)|die\s*rồi|sập\s*rồi|không\s*chạy\s*được)(?![\p{L}\p{N}_])/iu;

const DOMAIN_KEYWORDS = ALLOWED_SCOPE_RULES.flatMap((r) => r.keywords);

function hasDomainKeyword(textLower) {
  return DOMAIN_KEYWORDS.some((kw) => kw && textLower.includes(kw));
}

export function extractImageAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];
  return attachments
    .filter((att) => {
      if (!att?.url) return false;
      const ct = String(att.content_type || att.contentType || '').toLowerCase();
      const name = String(att.filename || att.name || '');
      const size = Number(att.size || 0);
      if (size > MAX_IMAGE_BYTES) return false;
      return ct.startsWith('image/') || IMAGE_EXT_RE.test(name);
    })
    .slice(0, 2); // Tối đa 2 ảnh/tin nhắn để đảm bảo tốc độ
}

/**
 * Phân loại nhanh Tầng 1 (Rule-based, 0ms, 0 token).
 * Trả về `decision`: `'question' | 'ignore' | 'ambiguous'`
 */
export function classifyIntentRuleBased({
  text = '',
  channelType = 'help',
  filters = {},
  imageAttachments = []
} = {}) {
  const rawTrimmed = String(text || '').trim();
  const ignorePrefixes = Array.isArray(filters.ignorePrefixes) ? filters.ignorePrefixes : ['!', '/'];
  if (rawTrimmed && ignorePrefixes.some((p) => rawTrimmed.startsWith(p))) {
    return { decision: 'ignore', intent: 'command', shouldRespond: false, reason: 'ignore_prefix' };
  }

  const clean = stripDiscordMentions(rawTrimmed);
  const hasImages = Array.isArray(imageAttachments) && imageAttachments.length > 0;

  // Bài đăng mới trong Forum luôn có chủ đích hỏi/thảo luận (trừ khi rỗng và không có ảnh)
  if (channelType === 'forum') {
    if (!clean && !hasImages) return { decision: 'ignore', intent: 'empty', shouldRespond: false, reason: 'empty_forum' };
    if (hasImages) return { decision: 'ambiguous', intent: 'forum_with_image', shouldRespond: true, reason: 'need_vision_extract' };
    return { decision: 'question', intent: 'question', shouldRespond: true, reason: 'forum_post' };
  }

  // Kênh #help:
  if (!clean && !hasImages) {
    return { decision: 'ignore', intent: 'empty', shouldRespond: false, reason: 'empty' };
  }

  // Nếu có ảnh -> chuyển Tầng 2 (Vision) đọc nội dung ảnh & xác định intent chính xác
  if (hasImages) {
    return { decision: 'ambiguous', intent: 'image_message', shouldRespond: true, reason: 'has_image_attachment' };
  }

  // Lọc xã giao / cảm ơn / emoji thuần
  if (CHITCHAT_ONLY_RE.test(clean)) {
    return { decision: 'ignore', intent: 'chitchat', shouldRespond: false, reason: 'chitchat_only' };
  }
  if (filters.greetingOnlyRegex) {
    const greetRe = new RegExp(filters.greetingOnlyRegex, 'i');
    if (greetRe.test(clean)) {
      return { decision: 'ignore', intent: 'chitchat', shouldRespond: false, reason: 'greeting_regex' };
    }
  }

  // Câu hỏi ngược lại hoặc hướng dẫn từ nhân viên hỗ trợ / member DNSE gửi tới khách -> KHÔNG tạo ticket spam
  if (STAFF_FOLLOWUP_RE.test(clean)) {
    return { decision: 'ignore', intent: 'staff_followup', shouldRespond: false, reason: 'staff_followup_question' };
  }

  // Câu hỏi rõ ràng (có `?` thực sự, hoặc có từ để hỏi / trợ từ nghi vấn cuối câu như "à a", "ko ạ", "chưa ad")
  const hasRealQuestionMark = /\?/.test(clean) && clean.replace(/[?!.\s]+/g, '').length >= 3;
  if (hasRealQuestionMark || EXPLICIT_QUESTION_RE.test(clean)) {
    return { decision: 'question', intent: 'question', shouldRespond: true, reason: 'explicit_question' };
  }

  // Câu yêu cầu hỗ trợ / nhờ kiểm tra / đăng ký không viết theo dạng câu hỏi
  if (SUPPORT_REQUEST_RE.test(clean)) {
    return { decision: 'question', intent: 'question', shouldRespond: true, reason: 'support_request' };
  }

  // Câu báo lỗi kỹ thuật / dữ liệu bất thường rõ ràng (VD: "bị lỗi 429", "không đặt lệnh được", "báo finalTradeDate là null")
  if (ISSUE_REPORT_RE.test(clean)) {
    return { decision: 'question', intent: 'question', shouldRespond: true, reason: 'issue_report' };
  }

  // Câu cảm thán / báo đã chạy được rồi -> KHÔNG spam (đặt sau các luật hỏi/lỗi để không nuốt câu kiểu "Cảm ơn ad, cho mình hỏi...")
  if (EXCLAMATION_OR_RESOLVED_RE.test(clean)) {
    return { decision: 'ignore', intent: 'exclamation', shouldRespond: false, reason: 'exclamation_or_resolved' };
  }

  // Câu quá ngắn (< 6 ký tự) không có dấu hỏi, không có từ khóa lỗi -> bỏ qua
  if (clean.length < 6) {
    return { decision: 'ignore', intent: 'chitchat', shouldRespond: false, reason: 'too_short' };
  }

  // Vùng xám (câu trần thuật/kể có thể là hỏi ngầm hoặc chia sẻ bình thường) -> chuyển Tầng 2 AI phân loại
  return {
    decision: 'ambiguous',
    intent: 'ambiguous',
    shouldRespond: hasDomainKeyword(clean.toLowerCase()),
    reason: 'ambiguous_statement_or_question'
  };
}

// ── TẦNG 2: GEMINI FLASH-LITE MULTIMODAL CLASSIFIER (TEXT + ẢNH) ────────────

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
  'api-key',
  'x-goog-api-key'
]);

function stripHeadersForRedirect(headers, sameOrigin) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) {
    const lower = String(key).toLowerCase();
    if (!sameOrigin && SENSITIVE_REDIRECT_HEADERS.has(lower)) continue;
    out[key] = value;
  }
  return out;
}

export async function httpsRequestBuffer(
  urlStr,
  {
    method = 'GET',
    headers = {},
    body = null,
    rootDir = '',
    timeoutMs = 6000,
    httpsImpl = https,
    ssrfCheck = isBlockedSsrfUrlAsync,
    redirectCount = 0,
    visited = null
  } = {}
) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch (_) {
    throw new Error(`URL không hợp lệ: ${urlStr}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Chỉ hỗ trợ HTTPS: ${urlStr}`);
  }
  const normalizedCurrentUrl = parsed.toString();
  if (await ssrfCheck(normalizedCurrentUrl, { blockPrivateNetworks: true })) {
    throw new Error(`URL thuộc địa chỉ nội bộ/bị chặn SSRF: ${urlStr}`);
  }
  const seenUrls = visited instanceof Set ? new Set(visited) : new Set();
  seenUrls.add(normalizedCurrentUrl);

  const caCandidates = rootDir
    ? [path.join(rootDir, '.discord-data', 'corporate-ca.pem'), path.join(rootDir, '.n8n-data', 'corporate-ca.pem')]
    : [];
  const caExtra = caCandidates.filter((p) => fs.existsSync(p)).map((p) => fs.readFileSync(p, 'utf8'));
  const ca = caExtra.length > 0 ? [...tls.rootCertificates, ...caExtra] : undefined;

  return await new Promise((resolve, reject) => {
    const req = httpsImpl.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers,
      ...(ca ? { ca } : {}),
      timeout: timeoutMs
    }, (res) => {
      if (REDIRECT_STATUSES.has(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectCount >= MAX_REDIRECTS) {
          reject(new Error(`Quá nhiều redirect (>${MAX_REDIRECTS}): ${urlStr}`));
          return;
        }
        let nextUrl;
        try {
          nextUrl = new URL(res.headers.location, normalizedCurrentUrl).toString();
        } catch (_) {
          reject(new Error(`Redirect location không hợp lệ từ ${urlStr}`));
          return;
        }
        if (seenUrls.has(nextUrl)) {
          reject(new Error(`Phát hiện redirect loop: ${nextUrl}`));
          return;
        }
        let nextMethod = method;
        let nextBody = body;
        let nextHeaders = { ...headers };
        if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303) {
          nextMethod = 'GET';
          nextBody = null;
          nextHeaders = Object.fromEntries(
            Object.entries(nextHeaders).filter(([k]) => !['content-length', 'content-type'].includes(String(k).toLowerCase()))
          );
        }
        const sameOrigin = new URL(nextUrl).origin === parsed.origin;
        nextHeaders = stripHeadersForRedirect(nextHeaders, sameOrigin);
        const nextVisited = new Set(seenUrls);
        nextVisited.add(nextUrl);
        httpsRequestBuffer(nextUrl, {
          method: nextMethod,
          headers: nextHeaders,
          body: nextBody,
          rootDir,
          timeoutMs,
          httpsImpl,
          ssrfCheck,
          redirectCount: redirectCount + 1,
          visited: nextVisited
        }).then(resolve, reject);
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      res.on('data', (c) => {
        totalBytes += c.length;
        if (totalBytes <= MAX_IMAGE_BYTES + 65536) chunks.push(c);
      });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode}: ${buf.toString('utf8').slice(0, 160)}`));
          return;
        }
        resolve(buf);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    if (body) req.write(body);
    req.end();
  });
}

async function downloadImageInlinePart(att, { rootDir = '', timeoutMs = 4500, fetchImageImpl = null, ssrfCheck = isBlockedSsrfUrlAsync } = {}) {
  const mimeType = String(att.content_type || att.contentType || '').startsWith('image/')
    ? String(att.content_type || att.contentType).split(';')[0].trim()
    : (/\.png$/i.test(att.filename || '') ? 'image/png' : 'image/jpeg');

  const checkFn = typeof ssrfCheck === 'function' ? ssrfCheck : isBlockedSsrfUrlAsync;
  let buf;
  if (typeof fetchImageImpl === 'function') {
    const parsedAtt = new URL(att.url);
    if (parsedAtt.protocol !== 'https:') {
      throw new Error(`Chỉ hỗ trợ HTTPS: ${att.url}`);
    }
    // Luôn kiểm tra SSRF bất đồng bộ (gồm DNS resolution) kể cả khi caller inject fetchImageImpl
    if (await checkFn(parsedAtt.toString(), { blockPrivateNetworks: true })) {
      throw new Error(`URL thuộc địa chỉ nội bộ/bị chặn SSRF: ${att.url}`);
    }
    buf = await fetchImageImpl(att.url);
  } else {
    buf = await httpsRequestBuffer(att.url, {
      rootDir,
      timeoutMs,
      ssrfCheck: checkFn
    });
  }
  if (!buf || buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;
  return { mimeType, data: Buffer.from(buf).toString('base64') };
}

/**
 * Phân loại ý định hoàn chỉnh (Tầng 1 Rule-based -> Tầng 2 AI Vision/Text khi vùng xám hoặc có ảnh).
 * Thứ tự AI: local AI (DeepSeek) trước -> Gemini fallback.
 * @returns {Promise<{ intent: string, shouldRespond: boolean, imageSummary: string, reason: string }>}
 */
export async function classifyCustomerIntent({
  text = '',
  channelType = 'help',
  filters = {},
  attachments = [],
  geminiCfg = {},
  localAiCfg = null,
  rootDir = '',
  fetchImpl = null,
  fetchImageImpl = null,
  ssrfCheck = null,
  timeoutMs = 5500
} = {}) {
  const imageAttachments = extractImageAttachments(attachments);
  const ruleRes = classifyIntentRuleBased({ text, channelType, filters, imageAttachments });

  if (ruleRes.decision === 'ignore') {
    return { intent: ruleRes.intent, shouldRespond: false, imageSummary: '', reason: ruleRes.reason };
  }
  if (ruleRes.decision === 'question') {
    return { intent: 'question', shouldRespond: true, imageSummary: '', reason: ruleRes.reason };
  }

  // Vùng xám hoặc có ảnh -> gọi AI đa phương thức (local trước, Gemini fallback)
  const apiKey = String(geminiCfg?.apiKey || '').trim();
  const hasGemini = isUsableKey(apiKey);
  const hasLocal = isLocalAiConfigured(localAiCfg);
  if (!hasLocal && !hasGemini) {
    // Fallback bảo thủ khi không cấu hình AI: chỉ cho qua nếu là Forum, có ảnh, hoặc câu có từ khóa domain
    return {
      intent: ruleRes.shouldRespond ? 'question' : 'statement',
      shouldRespond: Boolean(ruleRes.shouldRespond),
      imageSummary: '',
      reason: 'no_llm_config_fallback'
    };
  }

  const cleanText = stripDiscordMentions(text);
  const imageParts = [];

  for (const imgAtt of imageAttachments) {
    try {
      const part = await downloadImageInlinePart(imgAtt, { rootDir, timeoutMs: 4000, fetchImageImpl, ssrfCheck });
      if (part) imageParts.push(part);
    } catch (err) {
      console.warn('[intent-classifier] Không tải được ảnh Discord:', err.message);
    }
  }

  const prompt = [
    'Bạn là bộ phân loại tin nhắn trên kênh Discord hỗ trợ kỹ thuật DNSE Developers (OpenAPI, Market Data, Bảng giá, Chứng khoán).',
    'Phân loại tin nhắn (kèm ảnh nếu có) vào đúng 1 trong 5 nhãn:',
    '- "question": Câu hỏi, thắc mắc, yêu cầu hỗ trợ từ KHÁCH HÀNG, hoặc câu trần thuật mô tả sự cố/trở ngại kỹ thuật cần người trả lời (kể cả câu ngắn không dấu ?, câu chia sẻ "em mới đăng ký...", "gọi API báo null...", "chỉ thấy tài liệu cũ...", hoặc ảnh chụp lỗi API/code/Postman).',
    '- "staff_followup": Câu hỏi ngược lại hoặc hướng dẫn từ nhân viên hỗ trợ/member DNSE hỏi lại khách hàng (VD: "bạn gửi payload đi", "anh đang gọi endpoint nào", "nhờ bạn qua forum tạo ticket", "bạn thử check lại xem"). KHÔNG trả lời nhãn này.',
    '- "statement": Câu kể của khách báo đã làm được rồi, chia sẻ kinh nghiệm thuần túy, bình luận thị trường không cần hỗ trợ.',
    '- "exclamation": Câu cảm thán, khen ngợi, meme, ăn mừng.',
    '- "chitchat": Chào hỏi, cảm ơn, xác nhận xã giao.',
    'Trả về DUY NHẤT 1 JSON hợp lệ (không markdown):',
    '{"intent":"question|staff_followup|statement|exclamation|chitchat","shouldRespond":true|false,"imageSummary":"Nếu có ảnh kỹ thuật/lỗi, tóm tắt ngắn gọn mã lỗi, endpoint, nội dung trong ảnh (tối đa 200 ký tự, TUYỆT ĐỐI bỏ qua API key/token/mật khẩu nếu thấy); không có ảnh thì để rỗng"}',
    '',
    `Kênh: ${channelType}`,
    `Nội dung văn bản: ${cleanText || '(Chỉ gửi ảnh, không có chữ)'}`
  ].join('\n');

  const candidateModels = resolveGeminiCandidates(geminiCfg?.flashModel);

  try {
    const llmRes = await callLlm({
      prompt,
      imageParts,
      localAi: hasLocal ? localAiCfg : null,
      gemini: hasGemini ? { apiKey, models: candidateModels, responseMimeType: 'application/json' } : null,
      maxOutputTokens: 250,
      temperature: 0,
      timeoutMs,
      rootDir,
      fetchImpl,
      responseMimeType: 'application/json'
    });

    const rawOut = String(llmRes.text || '').trim();
    const jsonMatch = rawOut.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Invalid JSON response');
    const parsed = JSON.parse(jsonMatch[0]);

    const intent = ['question', 'staff_followup', 'statement', 'exclamation', 'chitchat'].includes(parsed.intent)
      ? parsed.intent
      : (parsed.shouldRespond ? 'question' : 'statement');
    const shouldRespond = channelType === 'forum'
      ? (intent !== 'staff_followup')
      : (intent === 'question' || (intent !== 'staff_followup' && parsed.shouldRespond === true));
    const imageSummary = redactSensitiveText(String(parsed.imageSummary || '').trim()).slice(0, 260);

    return {
      intent,
      shouldRespond,
      imageSummary,
      reason: llmRes.provider === 'local' ? 'local_multimodal_classifier' : 'gemini_multimodal_classifier'
    };
  } catch (err) {
    console.warn('[intent-classifier] Fallback rule-based do lỗi AI classifier:', err.message);
    return {
      intent: ruleRes.shouldRespond ? 'question' : 'statement',
      shouldRespond: Boolean(ruleRes.shouldRespond),
      imageSummary: '',
      reason: 'ai_error_fallback'
    };
  }
}
