/**
 * kb-scope.js — Bộ lọc phạm vi tri thức (Giá / Market Data, OpenAPI / API, Performance)
 * và làm sạch dữ liệu nội bộ trước khi đưa vào Kho Tri Thức (KB) cho Discord Support Bot.
 */

import { redactSensitiveText } from '../lib/redact-secrets.js';

export const ALLOWED_SCOPE_RULES = [
  {
    tag: 'pricing_market_data',
    keywords: [
      'thông tin giá', 'bảng giá', 'bước giá', '10 bước giá', '3 bước giá',
      'market data', 'marketdata', 'mdds', 'intraday', 'ohlc', 'tick',
      'quote', 'depth', 'stocks/price', 'stocks/quote', 'index/quote',
      'dữ liệu thị trường', 'gói dữ liệu', 'giá tham chiếu', 'giá trần', 'giá sàn'
    ]
  },
  {
    tag: 'openapi',
    keywords: [
      'openapi', 'open api', 'lightspeed', 'trading api', 'market data api',
      'api interface', 'connect api', 'sandbox', 'error code', 'rate limit',
      'webhook', 'signature', 'hmac', 'api key', 'api secret', 'websocket',
      'ws_url', 'ws_market_url', 'msgpack', 'đặt lệnh', 'rest api'
    ]
  },
  {
    tag: 'performance',
    keywords: [
      'performance', 'latency', 'throughput', 'benchmark', 'độ trễ',
      'tốc độ', 'rate limit', 'rps', 'tps', 'load test', 'stress test'
    ]
  }
];

// Tuyệt đối không nạp các trang/tệp chứa tài khoản test nội bộ, credentials, test data phái sinh hoặc vận hành nội bộ
const BLOCKED_TITLE_RE = /(?:danh sách tài khoản test|tài khoản test|colocation|credentials|mật khẩu|password|secret|nhân sự|lương|google ad|seo|backlink|tuyển dụng|sacombank|nộp tiền|rút tiền|cắt lỗ|avatar|papertrade|kubernetes|checklist\s*phái\s*sinh|initCash|totalCash|bonus\.csv|Config_mo_ta|TestCase_a_o_ha_n|TCB_Acclink|\.cer\.txt|APPENDIX_A\.9|eUAT_Test_plan)/i;

// Các URL/host nội bộ hoặc UAT cần che trước khi lưu vào KB cho khách hàng
const INTERNAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|[^\s/]*(?:-uat|\.uat\.|mb-uat|mb\.|squash\.|gitlab\.|atlassian\.net|jira\.|confluence\.)[^\s/]*)(?::\d+)?(?:\/[^\s)"'>]*)?/gi;
const INTERNAL_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@(?:dnse\.com\.vn|encapital\.io|example\.com)\b/gi;
const VN_PHONE_RE = /(?:\+84|84|0)(?:3|5|7|8|9)\d{8}\b/g;
const LOCAL_PATH_RE = /(?:\/Users\/[^\s"')\]]+|\/workspace\/[^\s"')\]]+|\/home\/node\/[^\s"')\]]+|\.n8n-data\/[^\s"')\]]+)/g;

/**
 * Kiểm tra tiêu đề/nội dung có nằm trong scope (Thông tin giá, OpenAPI, Performance) và không thuộc blacklist.
 * @param {string} title
 * @param {string} [sampleText='']
 * @returns {{ allowed: boolean, scopeTag: string }}
 */
export function classifyKbScope(title, sampleText = '') {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle || BLOCKED_TITLE_RE.test(cleanTitle)) {
    return { allowed: false, scopeTag: '' };
  }

  const titleLower = cleanTitle.toLowerCase();
  const sampleLower = String(sampleText || '').slice(0, 4000).toLowerCase();

  for (const group of ALLOWED_SCOPE_RULES) {
    if (group.keywords.some((kw) => titleLower.includes(kw))) {
      return { allowed: true, scopeTag: group.tag };
    }
  }

  for (const group of ALLOWED_SCOPE_RULES) {
    if (group.keywords.some((kw) => sampleLower.includes(kw))) {
      return { allowed: true, scopeTag: group.tag };
    }
  }

  return { allowed: false, scopeTag: '' };
}

/**
 * Làm sạch triệt để bí mật, token, URL nội bộ/UAT và PII trước khi lưu vào KB.
 * @param {string} rawText
 * @returns {string}
 */
export function sanitizeKbText(rawText) {
  const input = String(rawText || '');
  if (!input.trim()) return '';

  return redactSensitiveText(input)
    .replace(INTERNAL_URL_RE, '[INTERNAL_URL]')
    .replace(INTERNAL_EMAIL_RE, '[INTERNAL_EMAIL]')
    .replace(VN_PHONE_RE, '[REDACTED_PHONE]')
    .replace(LOCAL_PATH_RE, '[INTERNAL_PATH]');
}
