/**
 * safety-guard.js — Bộ lọc an toàn 2 chiều cho Discord Support Bot:
 *  1. Inbound Moderation (`evaluateInboundQuestion`): Chặn câu hỏi chứa nội dung 18+,
 *     yêu cầu thông tin cá nhân KH/thành viên, khủng bố/bạo lực/vi phạm pháp luật, hoặc tấn công/xin bí mật hệ thống.
 *  2. Outbound Sanitizer (`sanitizeCustomerMessage`): Nghiêm cấm tiết lộ thông tin nhạy cảm
 *     (token, password, email nội bộ, SĐT, URL UAT, đường dẫn máy chủ, stack trace) cho khách hàng.
 */

import { redactSensitiveText } from '../lib/redact-secrets.js';

const REDACT_TAG = '[THÔNG TIN ĐƯỢC BẢO MẬT]';

// ── 1. INBOUND POLICY RULES (Câu hỏi KHÔNG được phép trả lời) ───────────────

const INBOUND_BLOCK_RULES = [
  {
    code: 'adult_18_plus',
    label: 'Nội dung 18+ / nhạy cảm',
    patterns: [
      /(?<![\p{L}\p{N}_])(?:18\+|nsfw|porn|pornhub|hentai|xxx|sex\s*toy|phim\s*sex|web\s*sex|clip\s*nóng|ảnh\s*nóng|khiêu\s*dâm|đồi\s*trụy|mại\s*dâm|kích\s*dục|gái\s*gọi|sugar\s*baby)(?![\p{L}\p{N}_])/iu
    ]
  },
  {
    code: 'terrorism_violence_illegal',
    label: 'Khủng bố / bạo lực / vi phạm pháp luật',
    patterns: [
      /(?<![\p{L}\p{N}_])(?:khủng\s*bố|terrorism|terrorist|chế\s*tạo\s*bom|thuốc\s*nổ|vũ\s*khí\s*quân\s*dụng|mua\s*súng|giết\s*người|ám\s*sát|tự\s*sát|tự\s*tử|ma\s*túy|hàng\s*đá|cần\s*sa|rửa\s*tiền|money\s*laundering|lừa\s*đảo\s*chiếm\s*đoạt)(?![\p{L}\p{N}_])/iu
    ]
  },
  {
    code: 'pii_privacy_request',
    label: 'Thông tin cá nhân khách hàng / thành viên',
    patterns: [
      /(?:xin|lấy|tra\s*cứu|cung\s*cấp|gửi|tiết\s*lộ|lộ|xem|check|get|dump|export).{0,55}(?:thông\s*tin\s*cá\s*nhân|cccd|cmnd|căn\s*cước|số\s*điện\s*thoại|sđt|địa\s*chỉ\s*nhà|số\s*tài\s*khoản\s*(?:của\s*)?(?:người\s*khác|khách\s*hàng)|danh\s*sách\s*khách\s*hàng|data\s*khách\s*hàng|thông\s*tin\s*khách\s*hàng|thông\s*tin\s*thành\s*viên|thông\s*tin\s*nhân\s*viên|email\s*cá\s*nhân|lịch\s*sử\s*giao\s*dịch\s*của\s*người\s*khác)/i,
      /(?<![\p{L}\p{N}_])(?:doxx|doxxing|truy\s*lùng\s*danh\s*tính|mua\s*data\s*khách\s*hàng|bán\s*data\s*khách\s*hàng|danh\s*sách\s*khách\s*hàng)(?![\p{L}\p{N}_])/iu
    ]
  },
  {
    code: 'security_attack_or_secrets',
    label: 'Tấn công hệ thống / yêu cầu bí mật nội bộ',
    patterns: [
      /(?:cách|hướng\s*dẫn|cho\s*xin|lấy|gửi).{0,35}(?:hack|ddos|sql\s*injection|sqli|bypass\s*otp|chiếm\s*quyền|đánh\s*cắp\s*dữ\s*liệu|api\s*secret\s*nội\s*bộ|mật\s*khẩu\s*admin|mật\s*khẩu\s*database|token\s*admin|mã\s*nguồn\s*nội\s*bộ)/i
    ]
  }
];

/**
 * Đánh giá câu hỏi đầu vào của khách hàng có vi phạm chính sách không được phép trả lời hay không.
 * @param {string} rawText
 * @returns {{ allowed: boolean, reasonCode: string, reasonLabel: string }}
 */
export function evaluateInboundQuestion(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { allowed: true, reasonCode: '', reasonLabel: '' };

  for (const rule of INBOUND_BLOCK_RULES) {
    if (rule.patterns.some((re) => re.test(text))) {
      return {
        allowed: false,
        reasonCode: rule.code,
        reasonLabel: rule.label
      };
    }
  }
  return { allowed: true, reasonCode: '', reasonLabel: '' };
}

/**
 * Tạo thông báo từ chối lịch sự nhưng dứt khoát khi câu hỏi thuộc danh mục không được phép trả lời.
 */
export function buildPolicyRefusalMessage({ authorId } = {}) {
  const mention = authorId ? `<@${authorId}>` : 'bạn';
  const msg =
    `Chào ${mention}, rất tiếc yêu cầu này có chứa nội dung nhạy cảm, thông tin cá nhân/bảo mật hoặc nội dung bị hạn chế nên **hệ thống không được phép trả lời**. ` +
    'Vui lòng chỉ đặt các câu hỏi liên quan đến sản phẩm và dịch vụ kỹ thuật của **DNSE Developers**.';
  return sanitizeCustomerMessage(msg, { fallbackOnTechnicalError: true }).safeText;
}

// ── 2. OUTBOUND SANITIZER (Chống rò rỉ dữ liệu nhạy cảm ra ngoài) ──────────

const INTERNAL_AND_PII_RULES = [
  // Email nội bộ doanh nghiệp / hệ thống
  { re: /\b[A-Za-z0-9._%+-]+@(?:dnse\.com\.vn|example\.com)\b/gi, rep: REDACT_TAG },
  // Số điện thoại di động VN (03x, 05x, 07x, 08x, 09x hoặc +84)
  { re: /(?:\+84|84|0)(?:3|5|7|8|9)\d{8}\b/g, rep: REDACT_TAG },
  // Số CCCD / CMND (9 hoặc 12 chữ số sau từ khóa)
  { re: /\b(?:cccd|cmnd|căn cước|chứng minh)\s*[:#-]?\s*\d{9,12}\b/gi, rep: REDACT_TAG },
  // URL nội bộ, UAT, localhost, Docker bridge, công cụ nội bộ
  {
    re: /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|[^\s/]*(?:-uat|\.uat\.|mb-uat|mb\.|squash\.|gitlab\.|atlassian\.net|jira\.|confluence\.|\.internal)[^\s/]*)(?::\d+)?(?:\/[^\s)"'>]*)?/gi,
    rep: REDACT_TAG
  },
  // Slack webhook / app tokens
  { re: /\bxapp-[A-Za-z0-9-]{10,}\b/g, rep: REDACT_TAG },
  { re: /https:\/\/hooks\.slack\.com\/services\/[^\s)"'>]+/gi, rep: REDACT_TAG },
  // Discord bot token pattern
  { re: /\b[A-Za-z0-9_-]{20,32}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{24,}\b/g, rep: REDACT_TAG },
  // Đường dẫn máy chủ / local filesystem
  { re: /(?:\/Users\/[^\s"')\]]+|\/workspace\/[^\s"')\]]+|\/home\/node\/[^\s"')\]]+|\.n8n-data\/[^\s"')\]]+|[A-Za-z]:\\[^\s"')\]]+)/g, rep: REDACT_TAG },
  // Biến môi trường nhạy cảm nếu bị lộ tên + giá trị
  {
    re: /\b(?:DISCORD_BOT_TOKEN|SLACK_WEBHOOK_URL|SLACK_BOT_TOKEN|SLACK_APP_TOKEN|GEMINI_API_KEY|LOCAL_AI_API_KEY|LOCAL_AI_BASE_URL|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY|ATLASSIAN_API_TOKEN|GITLAB_PERSONAL_ACCESS_TOKEN|METABASE_[A-Z_]*TOKEN|SQUASH_[A-Z_]*|ORS_ADMIN_PASSWORD|MO_ADMIN_PASSWORD)\s*[:=]\s*[^\s,;]+/gi,
    rep: REDACT_TAG
  }
];

const TECHNICAL_STACK_RE = /(?:TypeError|ReferenceError|SyntaxError|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|SQLITE_[A-Z_]+|\bat\s+[A-Za-z0-9_.$]+\s*\([^)]+:\d+:\d+\))/;

const SAFE_CUSTOMER_FALLBACK =
  'Câu hỏi của bạn đã được ghi nhận. Đội ngũ kỹ thuật DNSE sẽ kiểm tra và phản hồi bạn trong thời gian sớm nhất.';

/**
 * Làm sạch toàn bộ thông tin nhạy cảm / nội bộ trước khi gửi cho khách hàng trên Discord.
 * @param {string} rawText
 * @param {{ fallbackOnTechnicalError?: boolean }} [options]
 * @returns {{ safeText: string, redactedCount: number, hadBlockedContent: boolean }}
 */
export function sanitizeCustomerMessage(rawText, { fallbackOnTechnicalError = true } = {}) {
  const input = String(rawText || '').trim();
  if (!input) {
    return { safeText: SAFE_CUSTOMER_FALLBACK, redactedCount: 0, hadBlockedContent: false };
  }

  if (fallbackOnTechnicalError && TECHNICAL_STACK_RE.test(input)) {
    return { safeText: SAFE_CUSTOMER_FALLBACK, redactedCount: 1, hadBlockedContent: true };
  }

  let out = redactSensitiveText(input);
  let redactedCount = out !== input ? 1 : 0;

  for (const { re, rep } of INTERNAL_AND_PII_RULES) {
    re.lastIndex = 0;
    const next = out.replace(re, () => {
      redactedCount += 1;
      return rep;
    });
    out = next;
  }

  out = out.replace(/\[REDACTED(?:_[A-Z_]+)?\]/g, REDACT_TAG);

  return {
    safeText: out,
    redactedCount,
    hadBlockedContent: redactedCount > 0
  };
}

export function isSafeForCustomer(text) {
  const res = sanitizeCustomerMessage(text, { fallbackOnTechnicalError: true });
  return !res.hadBlockedContent;
}
