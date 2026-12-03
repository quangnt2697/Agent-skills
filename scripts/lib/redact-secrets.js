#!/usr/bin/env node
/**
 * redact-secrets.js — Evidence Hygiene Helper
 *
 * Tự động che (mask) token, JWT, API key, Cookie, OTP, mật khẩu và PII nhạy cảm
 * trước khi lưu vào memory-store, báo cáo QA hoặc báo cáo Security Audit.
 */

const PATTERNS = [
  // Private key PEM blocks
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, rep: '[REDACTED_PRIVATE_KEY]' },
  // Bearer / Basic Authorization headers
  { re: /(Authorization["']?\s*[:=]\s*["']?(?:Bearer|Basic)\s+)[^\s"',;}\]]+/gi, rep: '$1[REDACTED]' },
  { re: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g, rep: '$1[REDACTED]' },
  // Raw JWT tokens (3 base64url segments starting with eyJ)
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, rep: '[REDACTED_JWT]' },
  // Cookie / Set-Cookie values (dừng trước khóa tiếp theo hoặc xuống dòng)
  { re: /((?:Set-)?Cookie["']?\s*[:=]\s*["']?)[^\r\n"'\s]+(?:;\s*[^\r\n"'\s]+)*/gi, rep: '$1[REDACTED_COOKIE]' },
  // Known token prefixes (GitHub, Slack, Stripe, Google, Atlassian, Firecrawl)
  { re: /\b(?:ghp|gho|ghu|ghs|ghr|xoxb|xoxp|xoxa|sk_live|sk_test|AIza|ATATT3x)[A-Za-z0-9_-]{12,}\b/g, rep: '[REDACTED_TOKEN]' },
  // Sensitive key-value pairs in JSON / query / env
  {
    re: /(["']?(?:password|passwd|pwd|api[_-]?key|api[_-]?secret|client[_-]?secret|access[_-]?token|refresh[_-]?token|x-bridge-token|otp|pin|tradingPassword|cccd|cmnd|idCard)["']?\s*[:=]\s*["']?)([^"',;\s}\]]{3,})(["']?)/gi,
    rep: '$1[REDACTED]$3'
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
