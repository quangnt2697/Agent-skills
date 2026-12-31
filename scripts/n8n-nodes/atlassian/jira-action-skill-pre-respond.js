/**
 * Node Script: Jira Action Skill Pre-Respond (`scripts/n8n-nodes/atlassian/jira-action-skill-pre-respond.js`)
 *
 * Chạy ngay sau Webhook để trả HTML tự động đóng tab cho trình duyệt siêu tốc (< 5ms):
 * - Browser nhận HTML và đóng tab tức thì, không bị treo chờ xử lý
 * - Truyền toàn bộ thông tin query sang các node thực thi phía sau
 */

const firstInput = (typeof $input !== 'undefined' && typeof $input.first === 'function') ? $input.first() : null;
const rawFirst = (firstInput && firstInput.json) || {};

const query = rawFirst.query || rawFirst;
const skill = String(query.skill || rawFirst.skill || '').trim().replace(/^\//, '');
const issueKey = String(query.issueKey || rawFirst.issueKey || '').toUpperCase().trim();

const SKILL_LABELS = {
  'ba-refine': 'Refine task',
  'ba-spec': 'Phân tích yêu cầu',
  'ba-push-jira': 'Cập nhật lên Jira',
  'qa-test-design': 'Thiết kế test',
  'qa-auto-design': 'Tạo kịch bản tự động',
  'qa-run-test': 'Thực thi test',
  'qa-full-pipeline': 'Kiểm thử toàn trình',
  'qa-squash-push': 'Đồng bộ Squash TM'
};
const skillLabel = SKILL_LABELS[skill] || 'Yêu cầu xử lý';
const escapeHtml = (s) => String(s || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');
const safeSkillLabel = escapeHtml(skillLabel);
const safeIssueKey = escapeHtml(issueKey || 'N/A');

const crypto = (() => { try { return require('crypto'); } catch (_) { return null; } })();
const env = (typeof $env !== 'undefined' && $env) || {};
const webhookSecret = String(env.N8N_WEBHOOK_SECRET || '').trim();
const allowUnauth = String(env.ALLOW_UNAUTHENTICATED_WEBHOOKS || '').toLowerCase() === 'true';
const actionLinkTtlRaw = Number(env.N8N_ACTION_LINK_TTL_SEC || 3600);
const actionLinkTtlSec = Number.isFinite(actionLinkTtlRaw) && actionLinkTtlRaw > 0 ? Math.min(actionLinkTtlRaw, 86400) : 3600;
const isWebhookCall = Boolean(rawFirst.headers);
if (isWebhookCall) {
  const reqHeaders = rawFirst.headers || {};
  const headerSecret = String(
    Object.entries(reqHeaders).find(([k]) => String(k).toLowerCase() === 'x-n8n-webhook-secret')?.[1] || ''
  ).trim();
  // So sánh theo độ dài byte UTF-8 (không dùng .length ký tự) để tránh RangeError với secret có ký tự đa byte
  const headerBuf = Buffer.from(headerSecret, 'utf8');
  const secretBuf = Buffer.from(webhookSecret, 'utf8');
  const headerOk = secretBuf.length > 0
    && headerBuf.length === secretBuf.length
    && Boolean(crypto)
    && crypto.timingSafeEqual(headerBuf, secretBuf);
  let sigOk = false;
  const sig = String(query.sig || rawFirst.sig || '').trim();
  const tsRaw = String(query.ts || rawFirst.ts || '').trim();
  if (webhookSecret && crypto && tsRaw && sig) {
    const tsNum = Number(tsRaw);
    const nowSec = Math.floor(Date.now() / 1000);
    if (Number.isFinite(tsNum) && Math.abs(nowSec - tsNum) <= actionLinkTtlSec) {
      const expected = crypto.createHmac('sha256', webhookSecret).update(`${skill}:${issueKey}:${tsRaw}`).digest('hex').slice(0, 24);
      const sigBuf = Buffer.from(sig, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      sigOk = sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    }
  }
  const authOk = webhookSecret ? (headerOk || sigOk) : allowUnauth;
  if (!authOk) {
    const authErrorHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Yêu cầu đã hết hạn</title></head>
<body style="background:#0d1117;color:#c9d1d9;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;padding:24px;border-radius:8px;border:1px solid #30363d;background:#161b22;max-width:420px;">
    <h3 style="margin:0 0 8px 0;color:#f85149;">Không thể thực hiện yêu cầu</h3>
    <p style="margin:0;font-size:14px;color:#8b949e;">Liên kết đã hết hạn hoặc không hợp lệ cho công việc <strong>${safeIssueKey}</strong>.</p>
  </div>
</body>
</html>`;
    return [{
      json: {
        ...rawFirst,
        skill,
        issueKey,
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        autoCloseHtml: authErrorHtml
      }
    }];
  }
}

const autoCloseHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Đang xử lý</title>
  <script>
    try { window.open('', '_self').close(); } catch (_) {}
    try { window.close(); } catch (_) {}
    setTimeout(() => { try { window.close(); } catch (_) {} }, 50);
  </script>
</head>
<body style="background:#0d1117;color:#c9d1d9;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;padding:24px;border-radius:8px;border:1px solid #30363d;background:#161b22;max-width:420px;box-shadow:0 8px 24px rgba(0,0,0,0.5);">
    <div style="font-size:36px;margin-bottom:12px;">⚡</div>
    <h3 style="margin:0 0 8px 0;color:#58a6ff;">Đang thực hiện: ${safeSkillLabel}</h3>
    <p style="margin:0 0 12px 0;font-size:14px;color:#8b949e;">Công việc: <strong>${safeIssueKey}</strong></p>
    <p style="margin:0;font-size:12px;color:#6e7681;">Cửa sổ này sẽ tự động đóng. Kết quả sẽ được gửi về kênh Slack.</p>
  </div>
</body>
</html>`;

return [{
  json: {
    ...rawFirst,
    skill,
    issueKey,
    autoCloseHtml
  }
}];

