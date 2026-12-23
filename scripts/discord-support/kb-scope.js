/**
 * kb-scope.js — Hệ thống phân loại tri thức thống nhất (Unified Multi-Label Taxonomy),
 * giải mã HTML entities tiếng Việt, và làm sạch dữ liệu nhạy cảm trước khi lưu vào Kho Tri Thức (KB).
 */

import { redactSensitiveText } from '../lib/redact-secrets.js';

export const ALLOWED_SCOPE_RULES = [
  {
    tag: 'market-data',
    label: 'Dữ liệu thị trường & Bảng giá',
    keywords: [
      'thông tin giá', 'bảng giá', 'bước giá', '10 bước giá', '3 bước giá',
      'market data', 'marketdata', 'mdds', 'mds', 'intraday', 'ohlc', 'ohlc_closed', 'tick',
      'quote', 'depth', 'stocks/price', 'stocks/quote', 'index/quote', 'trường close',
      'dữ liệu thị trường', 'gói dữ liệu', 'giá tham chiếu', 'giá trần', 'giá sàn',
      'sự kiện doanh nghiệp', 'biên độ giá', 'halt', 'random end', 'ato', 'atc', 'websocket', 'stream'
    ]
  },
  {
    tag: 'openapi-trading',
    label: 'OpenAPI & Đặt lệnh',
    keywords: [
      'openapi', 'open api', 'lightspeed', 'trading api', 'market data api',
      'api interface', 'connect api', 'sandbox', 'error code', 'webhook',
      'signature', 'hmac', 'msgpack', 'đặt lệnh', 'lệnh điều kiện', 'conditional',
      'loan', 'loanpackage', 'ký quỹ', 'rest api', 'sdk', 'endpoint',
      'get_accounts', 'oa-400', 'python', 'github',
      'cross orders', 'auto repayment', 'coinvest'
    ]
  },
  {
    tag: 'account-auth',
    label: 'Tài khoản, Token & Phân quyền',
    keywords: [
      'api key', 'api secret', 'token', 'jwt', 'auth', 'authorization', 'x-aux-date', 'x-signature',
      'oa-400', 'eligibility', 'registration', 'ekyc', 'smart otp', 'xác thực', 'phân quyền',
      'whitelist', 'bỏ chặn', 'mở chặn', 'ip nước ngoài', 'ip quốc tế', 'custody', 'số lưu ký', '064c',
      'liên kết tài khoản', 'liên kết tkck', 'security linkage', 'account linkage',
      'đăng ký dịch vụ', 'hợp đồng', 'gói dữ liệu', 'scope management'
    ]
  },
  {
    tag: 'performance-sla',
    label: 'Hiệu năng, Độ trễ & Rate Limit',
    keywords: [
      'performance', 'latency', 'throughput', 'benchmark', 'độ trễ',
      'tốc độ', 'rate limit', '429', 'rps', 'tps', 'load test', 'stress test',
      'irqbalance', 'tuning'
    ]
  }
];

const VALID_CATEGORY_SET = new Set(ALLOWED_SCOPE_RULES.map((r) => r.tag));

// Tuyệt đối không nạp các trang/tệp chứa tài khoản test nội bộ, credentials, test data phái sinh hoặc vận hành nội bộ
const BLOCKED_TITLE_RE = /(?:danh sách tài khoản test|tài khoản test|colocation|credentials|mật khẩu|password|secret|nhân sự|lương|google ad|seo|backlink|tuyển dụng|sacombank|nộp tiền|rút tiền|cắt lỗ|avatar|papertrade|kubernetes|checklist\s*phái\s*sinh|initCash|totalCash|bonus\.csv|Config_mo_ta|TestCase_a_o_ha_n|TCB_Acclink|\.cer\.txt|APPENDIX_A\.9|eUAT_Test_plan|eUAT|Production_Configuration|EUAT_Stock|dnse_cert|phân tích đối thủ|đánh giá về việc sát nhập)/i;

const INTERNAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|[^\s/]*(?:-uat|\.uat\.|mb-uat|mb\.|squash\.|gitlab\.|atlassian\.net|jira\.|confluence\.|\.internal)[^\s/]*)(?::\d+)?(?:\/[^\s)"'>]*)?/gi;
const INTERNAL_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@(?:dnse\.com\.vn|encapital\.io|example\.com)\b/gi;
const VN_PHONE_RE = /(?:\+84|84|0)(?:3|5|7|8|9)\d{8}\b/g;
const LOCAL_PATH_RE = /(?:\/Users\/[^\s"')\]]+|\/workspace\/[^\s"')\]]+|\/home\/node\/[^\s"')\]]+|\.n8n-data\/[^\s"')\]]+)/g;

const NAMED_HTML_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', aring: 'å',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã',
  egrave: 'è', eacute: 'é', ecirc: 'ê',
  Egrave: 'È', Eacute: 'É', Ecirc: 'Ê',
  igrave: 'ì', iacute: 'í', icirc: 'î',
  Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û',
  yacute: 'ý', Yacute: 'Ý',
  rarr: '→', larr: '←', harr: '↔',
  ndash: '–', mdash: '—', hellip: '…',
  ldquo: '"', rdquo: '"', lsquo: "'", rsquo: "'",
  bull: '•', middot: '·', times: '×', divide: '÷',
  plusmn: '±', le: '≤', ge: '≥', ne: '≠', deg: '°',
  minus: '−', lowast: '∗', asymp: '≈', equiv: '≡', infin: '∞',
  ensp: ' ', emsp: ' ', thinsp: ' ', laquo: '«', raquo: '»',
  sup2: '²', sup3: '³', frac12: '½', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', mu: 'μ', Omega: 'Ω'
};

/**
 * Giải mã đầy đủ HTML named entities (tiếng Việt & ký tự kỹ thuật) và numeric entities.
 */
export function decodeHtmlEntities(rawText) {
  return String(rawText || '')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => (name in NAMED_HTML_ENTITIES ? NAMED_HTML_ENTITIES[name] : full));
}

/**
 * Phân tầng nguồn tài liệu để ưu tiên xếp hạng tìm kiếm:
 *  - `official_spec`: Tài liệu đặc tả, PRD, SAD, API Interface, MDDS Spec
 *  - `discord_qa`: Lịch sử Q&A thực chiến từ Discord
 *  - `internal_checklist`: Test case, checklist golive, research
 */
export function inferDocLayer(title, sourceType = '') {
  if (sourceType === 'discord-qa') return 'discord_qa';
  const lower = String(title || '').toLowerCase();
  if (/(?:checklist|testcase|test case|golive|khảo sát|phân tích đối thủ|đánh giá|research)/i.test(lower)) {
    return 'internal_checklist';
  }
  return 'official_spec';
}

/**
 * Phân loại đa nhãn (Multi-label Taxonomy) theo tiêu đề, thư mục Local và nội dung đã giải mã.
 * @returns {{ allowed: boolean, scopeTag: string, scopeTags: string[], docLayer: string }}
 */
export function classifyKbScope(title, sampleText = '', { folderPath = '', sourceType = '' } = {}) {
  const cleanTitle = decodeHtmlEntities(String(title || '').trim());
  const isCustomerQuery = sourceType === 'customer-query';
  const isOfficialDocs = sourceType === 'dnse-official-docs';
  if (!cleanTitle || (!isCustomerQuery && !isOfficialDocs && BLOCKED_TITLE_RE.test(cleanTitle))) {
    return { allowed: false, scopeTag: '', scopeTags: [], docLayer: '' };
  }

  const folderLower = String(folderPath || '').toLowerCase();
  const titleLower = cleanTitle.toLowerCase();
  const sampleLower = decodeHtmlEntities(String(sampleText || '').slice(0, 6000)).toLowerCase();

  const tagScores = new Map();
  const addScore = (tag, pts) => tagScores.set(tag, (tagScores.get(tag) || 0) + pts);

  // 1. Ưu tiên thư mục đặt file local (VD: config/kb/docs/market-data/...)
  for (const seg of folderLower.split(/[/\\]/)) {
    if (VALID_CATEGORY_SET.has(seg)) addScore(seg, 10);
  }

  // 2. Chấm điểm khớp từ khóa trên Tiêu đề (trọng số cao) & Nội dung
  for (const group of ALLOWED_SCOPE_RULES) {
    for (const kw of group.keywords) {
      if (titleLower.includes(kw)) addScore(group.tag, 5);
      else if (sampleLower.includes(kw)) addScore(group.tag, 1);
    }
  }

  if (tagScores.size === 0) {
    if (isOfficialDocs) {
      return { allowed: true, scopeTag: 'openapi-trading', scopeTags: ['openapi-trading'], docLayer: 'official_spec' };
    }
    return { allowed: false, scopeTag: '', scopeTags: [], docLayer: '' };
  }

  // Sắp xếp các tag theo điểm giảm dần (giữ đa nhãn cho tài liệu chạm nhiều mảng)
  const scopeTags = [...tagScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);

  return {
    allowed: true,
    scopeTag: scopeTags[0],
    scopeTags,
    docLayer: isOfficialDocs ? 'official_spec' : inferDocLayer(cleanTitle, sourceType)
  };
}

/**
 * Làm sạch triệt để HTML entities, bí mật, token, URL nội bộ/UAT và PII trước khi lưu vào KB.
 */
export function sanitizeKbText(rawText) {
  const input = decodeHtmlEntities(String(rawText || ''));
  if (!input.trim()) return '';

  return redactSensitiveText(input)
    .replace(/<@[!&]?\d+>/g, '')
    .replace(/<#\d+>/g, '')
    .replace(INTERNAL_URL_RE, '[INTERNAL_URL]')
    .replace(INTERNAL_EMAIL_RE, '[INTERNAL_EMAIL]')
    .replace(VN_PHONE_RE, '[REDACTED_PHONE]')
    .replace(LOCAL_PATH_RE, '[INTERNAL_PATH]')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
