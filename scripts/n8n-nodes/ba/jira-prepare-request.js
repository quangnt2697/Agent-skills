const crypto = require('crypto');

const input = $input.first();
const json = (input && input.json) || {};
const body = json.body || json;
const params = body.params || json.params || {};

// 1. Nhận diện nguồn gọi
let triggerSource = 'internal';
let webhookHeaders = json.headers || {};
try {
  const trigWebhook = $('Webhook Trigger (jira-prep)').first();
  if (trigWebhook && trigWebhook.json) {
    triggerSource = 'webhook';
    if (trigWebhook.json.headers) webhookHeaders = trigWebhook.json.headers;
  }
} catch (_) {}

// 1b. Xác thực x-n8n-webhook-secret khi gọi qua webhook và secret được cấu hình
const webhookSecret = String(($env && $env.N8N_WEBHOOK_SECRET) || '').trim();
const allowUnauth = String(($env && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || '').toLowerCase() === 'true';
if (triggerSource === 'webhook') {
  const headerVal = Object.entries(webhookHeaders || {})
    .find(([k]) => String(k).toLowerCase() === 'x-n8n-webhook-secret')?.[1];
  const provided = String(headerVal || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(webhookSecret, 'utf8');
  const authOk = webhookSecret ? (a.length === b.length && crypto.timingSafeEqual(a, b)) : allowUnauth;
  if (!authOk) {
    return [{
      json: {
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        error: 'UNAUTHORIZED: Thiếu hoặc sai x-n8n-webhook-secret.',
        _triggerSource: triggerSource
      }
    }];
  }
}

// 2. Trích xuất thông số — khóa cứng baseUrl từ $env (chống SSRF đánh cắp Basic Auth)
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_-]{1,63}$/;
const rawIssueKey = (params.issueKey || body.issueKey || json.issueKey || '').trim().toUpperCase();
const issueKey = ISSUE_KEY_RE.test(rawIssueKey) ? rawIssueKey : '';
const project = (params.project || body.project || json.project || '').trim();
const userName = json.userName || body.userName || json.user_name || body.user_name || 'User';
if (!issueKey) {
  return [{
    json: {
      isError: true,
      errorType: 'INVALID_ISSUE_KEY',
      httpStatus: 400,
      error: 'Thiếu hoặc sai định dạng issueKey Jira.',
      issueKey: rawIssueKey,
      project,
      userName,
      baseUrl: (($env && $env.ATLASSIAN_BASE_URL) || '').replace(/\/+$/, ''),
      jiraApiUrl: '',
      _triggerSource: triggerSource,
      _originalInput: json
    }
  }];
}

const baseUrl = (($env && $env.ATLASSIAN_BASE_URL) || '').replace(/\/+$/, '');
const email = ($env && $env.ATLASSIAN_EMAIL) || '';
const token = ($env && $env.ATLASSIAN_API_TOKEN) || '';
const authHeader = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');

const sprintField = ($env && $env.JIRA_SPRINT_CUSTOM_FIELD) || 'customfield_10018';
const fields = `summary,description,status,assignee,priority,attachment,issuelinks,reporter,labels,sprint,${sprintField},customfield_10020,customfield_10016,issuetype,components,subtasks,parent,comment`;
const jiraApiUrl = (baseUrl && issueKey)
  ? `${baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${fields}`
  : '';

return [{
  json: {
    issueKey,
    project,
    userName,
    baseUrl,
    authHeader,
    jiraApiUrl,
    _triggerSource: triggerSource,
    _originalInput: json
  }
}];
