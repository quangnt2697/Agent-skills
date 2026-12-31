const crypto = require('crypto');

const input = $input.first();
const json = (input && input.json) || {};
const body = json.body || json;

let triggerSource = 'internal';
let webhookHeaders = json.headers || {};
try {
  const trigNode = $('Webhook Trigger (sm-standup)').first();
  if (trigNode && trigNode.json && Object.keys(trigNode.json).length > 0) {
    triggerSource = 'webhook';
    if (trigNode.json.headers) webhookHeaders = trigNode.json.headers;
  }
} catch (e) {
  triggerSource = 'internal';
}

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

// Khóa cứng baseUrl từ $env (chống SSRF đánh cắp Atlassian Basic Auth qua body.baseUrl)
const baseUrl = (($env && $env.ATLASSIAN_BASE_URL) || '').replace(/\/+$/, '');
const email = ($env && $env.ATLASSIAN_EMAIL) || '';
const token = ($env && $env.ATLASSIAN_API_TOKEN) || '';
const authHeader = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');

// Board cấu hình từ biến môi trường JIRA_BOARD_ID (ép số nguyên dương)
const rawBoardId = body.boardId ?? json.boardId ?? (($env && $env.JIRA_BOARD_ID) || '');
const parsedBoardId = parseInt(String(rawBoardId), 10);
const boardId = (!isNaN(parsedBoardId) && parsedBoardId > 0) ? parsedBoardId : null;
if (!boardId) {
  return [{
    json: {
      isError: true,
      errorType: 'INVALID_BOARD_ID',
      httpStatus: 400,
      error: 'Thiếu hoặc sai định dạng boardId Jira (phải là số nguyên dương).',
      reportText: '🚨 **[Lỗi Báo Cáo Daily Standup]** Thiếu hoặc sai định dạng `boardId` Jira (phải là số nguyên dương).',
      baseUrl,
      boardId: null,
      authHeader,
      sprintUrl: '',
      _triggerSource: triggerSource
    }
  }];
}

// Bước 1: Lấy Sprint đang hoạt động (active sprint) của Board
const sprintUrl = (baseUrl && boardId) ? `${baseUrl}/rest/agile/1.0/board/${boardId}/sprint?state=active` : '';

return [{
  json: {
    baseUrl,
    boardId,
    authHeader,
    sprintUrl,
    _triggerSource: triggerSource
  }
}];
