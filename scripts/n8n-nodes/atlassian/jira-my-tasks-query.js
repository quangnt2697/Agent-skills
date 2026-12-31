/**
 * Node Script: Jira My Tasks Query Preparer (`scripts/n8n-nodes/atlassian/jira-my-tasks-query.js`)
 *
 * Chuẩn bị tham số truy vấn Jira Cloud API:
 * - Lọc tất cả task được assign cho người dùng hiện tại (currentUser() hoặc JIRA_MY_ACCOUNT_ID / JIRA_MY_EMAIL)
 * - Khung thời gian: cập nhật trong vòng 20 phút gần nhất (buffer chống miss giữa chu kỳ 5 phút)
 * - Mở rộng changelog để phát hiện chính xác trường nào thay đổi
 */

const crypto = (() => { try { return require('crypto'); } catch (_) { return null; } })();
let isWebhookCall = false;
let webhookHeaders = {};
try {
  if (typeof $input !== 'undefined' && typeof $input.first === 'function') {
    const first = $input.first();
    const firstJson = (first && first.json) || {};
    if (firstJson.headers) { isWebhookCall = true; webhookHeaders = firstJson.headers; }
  }
} catch (_) {}
if (!isWebhookCall && typeof $ !== 'undefined') {
  try {
    const wh = $('Webhook Trigger (jira-my-tasks-poll)').first();
    if (wh && wh.json && (wh.json.headers || wh.json.body || wh.json.query)) {
      isWebhookCall = true;
      if (wh.json.headers) webhookHeaders = wh.json.headers;
    }
  } catch (_) {}
}
const webhookSecret = String((typeof $env !== 'undefined' && $env && $env.N8N_WEBHOOK_SECRET) || '').trim();
const allowUnauth = String((typeof $env !== 'undefined' && $env && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || '').toLowerCase() === 'true';
if (isWebhookCall) {
  const headerVal = Object.entries(webhookHeaders || {})
    .find(([k]) => String(k).toLowerCase() === 'x-n8n-webhook-secret')?.[1];
  const provided = String(headerVal || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(webhookSecret, 'utf8');
  const authOk = webhookSecret && crypto ? (a.length === b.length && crypto.timingSafeEqual(a, b)) : allowUnauth;
  if (!authOk) {
    return [{
      json: {
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        error: 'UNAUTHORIZED: Thiếu hoặc sai x-n8n-webhook-secret.',
        reportText: 'UNAUTHORIZED: Thiếu hoặc sai x-n8n-webhook-secret.',
        searchUrl: '',
        authHeader: '',
        _triggerSource: 'webhook'
      }
    }];
  }
}

const baseUrl = (($env && $env.ATLASSIAN_BASE_URL) || '').replace(/\/+$/, '');
const email = ($env && $env.ATLASSIAN_EMAIL) || '';
const token = ($env && $env.ATLASSIAN_API_TOKEN) || '';
const authHeader = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');

const rawAccountId = ($env && $env.JIRA_MY_ACCOUNT_ID) ? String($env.JIRA_MY_ACCOUNT_ID).trim() : '';
const myAccountId = rawAccountId.split('?')[0].trim();
const myEmail = ($env && $env.JIRA_MY_EMAIL) ? String($env.JIRA_MY_EMAIL).trim() : email;

// Xây dựng mệnh đề JQL lọc assignee
let assigneeClause = 'assignee = currentUser()';
if (myAccountId && myEmail) {
  assigneeClause = `assignee in (currentUser(), "${myAccountId}", "${myEmail}")`;
} else if (myAccountId) {
  assigneeClause = `assignee in (currentUser(), "${myAccountId}")`;
} else if (myEmail) {
  assigneeClause = `assignee in (currentUser(), "${myEmail}")`;
}

// JQL tìm các task được assign cho tôi có cập nhật trong 20 phút qua
const jql = `${assigneeClause} AND updated >= -20m ORDER BY updated DESC`;
const searchUrl = `${baseUrl}/rest/api/3/search/jql`;

const searchBody = {
  jql,
  fields: [
    'summary',
    'status',
    'assignee',
    'priority',
    'reporter',
    'issuetype',
    'updated',
    'created',
    'comment',
    ($env && $env.JIRA_SPRINT_CUSTOM_FIELD) || 'customfield_10018', // Sprint field (Jira Cloud)
    'customfield_10020',
    'description',
    'project'
  ],
  expand: 'changelog',
  maxResults: 30
};

return [{
  json: {
    baseUrl,
    authHeader,
    searchUrl,
    searchBody,
    myAccountId,
    myEmail,
    _triggerSource: isWebhookCall ? 'webhook' : 'schedule'
  }
}];

