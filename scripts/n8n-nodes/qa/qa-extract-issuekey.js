const crypto = require('crypto');

const input = $input.first();
const json = (input && input.json) || {};

let issueKey = '';
let project = '';
let skill = '';
let testFiles = '';
let testCommand = '';
const extraParams = {};

// Ưu tiên trích xuất từ body -> params -> query -> root json
const candidates = [json.body, json.params, json.query, json].filter(c => c && typeof c === 'object');

function pickFirst(key) {
  for (const c of candidates) {
    if (c[key] !== undefined && c[key] !== null && c[key] !== '') return c[key];
  }
  return undefined;
}

for (const c of candidates) {
  if (!issueKey && c.issueKey) issueKey = String(c.issueKey).trim();
  if (!project && c.project) project = String(c.project).trim();
  if (!skill && c.skill) skill = String(c.skill).trim();
  if (!testFiles && c.testFiles) testFiles = String(c.testFiles).trim();
  if (!testCommand && c.testCommand) testCommand = String(c.testCommand).trim();
}

for (const key of ['lastFailed', 'keyword', 'maxfail', 'async', 'timeoutPerTest', 'workers', 'forceRestart', 'suiteTimeoutMs', 'wait', 'fixOnly']) {
  const v = pickFirst(key);
  if (v !== undefined) extraParams[key] = v;
}

// Fallback regex nếu issueKey nằm trong câu lệnh hoặc text
if (!issueKey) {
  const textSource = json.originalCommand || json.text || (json.body && json.body.text) || '';
  const match = String(textSource).match(/\b([A-Za-z0-9]+-[0-9]+)\b/);
  if (match) {
    issueKey = match[1];
  }
}

// 1. Nhận diện nguồn gọi
let triggerSource = json._triggerSource || (json.body && json.body._triggerSource) || 'webhook';
try {
  const trigWebhook = $('Webhook').first();
  if (trigWebhook && trigWebhook.json) {
    triggerSource = 'webhook';
  }
} catch (_) {}
try {
  const trigExec = $('Execute Workflow Trigger').first();
  if (trigExec && trigExec.json && Object.keys(trigExec.json).length > 0) {
    triggerSource = 'executeWorkflow';
  }
} catch (_) {}

// 2. Xác thực x-n8n-webhook-secret khi gọi qua webhook
const webhookSecret = String((typeof $env !== 'undefined' && $env && $env.N8N_WEBHOOK_SECRET) || '').trim();
const allowUnauth = String((typeof $env !== 'undefined' && $env && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || '').toLowerCase() === 'true';
if (triggerSource === 'webhook') {
  const headers = json.headers || (json.body && json.body.headers) || {};
  const getHeader = (name) => {
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers || {})) {
      if (String(k).toLowerCase() === target) return v;
    }
    return '';
  };
  const provided = String(getHeader('x-n8n-webhook-secret') || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(webhookSecret, 'utf8');
  const authOk = webhookSecret ? (a.length === b.length && crypto.timingSafeEqual(a, b)) : allowUnauth;
  if (!authOk) {
    return [{
      json: {
        error: 'UNAUTHORIZED: Thiếu hoặc sai x-n8n-webhook-secret.',
        errorType: 'UNAUTHORIZED',
        isError: true,
        httpStatus: 401,
        issueKey: issueKey ? issueKey.toUpperCase() : '',
        project: (project || '').trim(),
        skill: (skill || 'run-test').trim(),
        testFiles,
        testCommand,
        _triggerSource: triggerSource
      }
    }];
  }
}

if (!issueKey) {
  return [{
    json: {
      error: 'Thiếu tham số issueKey.',
      httpStatus: 400,
      issueKey: '',
      project: project,
      skill: skill,
      testFiles: testFiles,
      testCommand: testCommand,
      ...extraParams,
      _triggerSource: triggerSource
    }
  }];
}

return [{
  json: {
    issueKey: issueKey.toUpperCase(),
    project: (project || '').trim(),
    skill: (skill || 'run-test').trim(),
    testFiles: testFiles,
    testCommand: testCommand,
    ...extraParams,
    _triggerSource: triggerSource
  }
}];
