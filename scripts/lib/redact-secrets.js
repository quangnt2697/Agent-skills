#!/usr/bin/env node
/**
 * redact-secrets.js — Evidence Hygiene Helper
 *
 * Tự động che (mask) token, JWT, API key, Cookie, OTP, mật khẩu và PII nhạy cảm
 * trước khi lưu vào memory-store, báo cáo QA hoặc báo cáo Security Audit.
 */

const SENSITIVE_KEY_PART =
  '(?:password|passwd|pwd|secret|api[_-]?key|api[_-]?secret|client[_-]?secret|(?:(?:access|refresh|x-bridge|auth|bot|api)[_-]?)?token|x-bridge-token|x-n8n-webhook-secret|n8n_webhook_secret|dashboard_password|trading_[a-z_]*password|atlassian_api_token|atlassian_auth_header|metabase_uat_api_token|otp|pin|tradingPassword|cccd|cmnd|idCard)';

const PATTERNS = [
  // Private key PEM blocks
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, rep: '[REDACTED_PRIVATE_KEY]' },
  // Bearer / Basic Authorization & Auth-Header values (kể cả ATLASSIAN_AUTH_HEADER=Basic <base64>; idempotent với mọi dấu câu theo sau)
  { re: /(["']?(?:(?:Proxy-)?Authorization|ATLASSIAN_AUTH_HEADER|auth[_-]?header)["']?[ \t]*[:=][ \t]*["']?(?:Bearer|Basic)[ \t]+)(?!\[REDACTED(?:_[A-Z_]+)?\](?![A-Za-z0-9._~+/=-]))(?:[^\s"',;&}\])]|\](?=[A-Za-z0-9._~+/=-]))+/gi, rep: '$1[REDACTED]' },
  { re: /\b(Bearer[ \t]+)(?!\[REDACTED(?:_[A-Z_]+)?\](?![A-Za-z0-9._~+/=-]))(?:[A-Za-z0-9._~+/=-]|\](?=[A-Za-z0-9._~+/=-])){16,}/g, rep: '$1[REDACTED]' },
  // Raw JWT tokens (3 base64url segments starting with eyJ)
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, rep: '[REDACTED_JWT]' },
  // Cookie / Set-Cookie values (dừng trước khóa tiếp theo hoặc xuống dòng; idempotent)
  { re: /((?:Set-)?Cookie["']?[ \t]*[:=][ \t]*["']?)(?!\[REDACTED_COOKIE\](?![A-Za-z0-9_+/=-]))[^\r\n"'\s]+(?:;[ \t]*[^\r\n"'\s]+)*/gi, rep: '$1[REDACTED_COOKIE]' },
  // Known token prefixes (GitHub, GitLab, Slack, Stripe, AWS, OpenAI/Anthropic, Google, Atlassian)
  { re: /\b(?:ghp|gho|ghu|ghs|ghr|glpat|xoxb|xoxp|xoxa|xapp|sk_live|sk_test|sk-ant|sk-proj|AIza|ATATT3x)[A-Za-z0-9_-]{12,}\b/g, rep: '[REDACTED_TOKEN]' },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, rep: '[REDACTED_AWS_KEY]' },
  // 1) Giá trị trong ngoặc kép/đơn (hỗ trợ khoảng trắng, escape quote \" và giá trị 1+ ký tự; idempotent)
  { re: new RegExp(`(["']?${SENSITIVE_KEY_PART}["']?[ \\t]*[:=][ \\t]*)(["'])(?!\\[REDACTED(?:_[A-Z_]+)?\\]\\2)((?:\\\\.|(?!\\2)[^\\\\\\r\\n])+)\\2`, 'gi'), rep: '$1$2[REDACTED]$2' },
  // 2) Dòng biến môi trường/config đầu dòng dạng KEY = value không ngoặc (hỗ trợ hoa/thường, dòng comment # KEY=..., export KEY=..., khoảng trắng; idempotent)
  {
    re: new RegExp(`^([ \\t]*(?:#[ \\t]*)?(?:export[ \\t]+)?(?:${SENSITIVE_KEY_PART}|[a-z][a-z0-9_]*(?:_password|_passwd|_secret|_token|_api_key|_auth_header))[ \\t]*=[ \\t]*)(?!(?:(?:Basic|Bearer)[ \\t]+)?\\[REDACTED(?:_[A-Z_]+)?\\](?:[ \\t]*(?:[#;&)\\]},]|$)))([^\\s"'\\r\\n#;&](?:[^"'\\r\\n#;&]*[^\\s"'\\r\\n#;&])?)`, 'gim'),
    rep: '$1[REDACTED]'
  },
  // 3) Cặp key-value inline không ngoặc (query string, log; hỗ trợ khoảng trắng trong giá trị, ']' giữa giá trị, không ăn dấu đóng cuối; idempotent)
  {
    re: new RegExp(`(["']?${SENSITIVE_KEY_PART}["']?[ \\t]*[:=][ \\t]*)(?![ \\t]*(?:(?:Basic|Bearer)[ \\t]+)?\\[REDACTED(?:_[A-Z_]+)?\\](?![A-Za-z0-9._~+/=-]))((?:Basic|Bearer)[ \\t]+(?:[^\\s"',;&}\\])]|\\](?=[A-Za-z0-9._~+/=-])|[ \\t]+(?=[^\\s"',;&}\\])]))+|(?:[^\\s"',;&}\\])]|\\](?=[A-Za-z0-9._~+/=-])|[ \\t]+(?=[^\\s"',;&}\\])]))+)`, 'gi'),
    rep: '$1[REDACTED]'
  }
];

/**
 * Che toàn bộ bí mật/PII trong chuỗi văn bản.
 * @param {string} text
 * @returns {string}
 */
export function redactSensitiveText(text) {
  if (typeof text !== 'string' || !text) return text || '';
  let out = text;
  for (const { re, rep } of PATTERNS) {
    out = out.replace(re, rep);
  }
  return out;
}
