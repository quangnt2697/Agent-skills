/**
 * Node Script: Execute Core Recon Engine
 * (`scripts/n8n-nodes/db/db-recon-core-runner.js`)
 *
 * Thực thi bộ runner `scripts/db/db-recon-core.js` qua child_process.execFile (không shell interpolation)
 * để lấy kết quả đối chiếu của 4 câu query.
 */

const { execFile } = require('child_process');
const util = require('util');
const path = require('path');
const crypto = require('crypto');
const execFileAsync = util.promisify(execFile);

const input = $input.first();
const raw = (input && input.json) || {};
const body = raw.body || raw;
const headers = raw.headers || {};

let triggerSource = raw._triggerSource || body._triggerSource || 'cron';
try {
  const trigWebhook = $('Webhook Trigger (db-recon-core)').first();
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

// Optional shared secret verification khi gọi từ webhook
const webhookSecret = ($env && $env.N8N_WEBHOOK_SECRET) || '';
if (triggerSource === 'webhook' && webhookSecret) {
  const provided = String(headers['x-n8n-webhook-secret'] || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(String(webhookSecret).trim(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return [{
      json: {
        targetDate: '',
        outcome: { error: 'Unauthorized: invalid x-n8n-webhook-secret', results: {} },
        _triggerSource: triggerSource
      }
    }];
  }
}

const now = new Date();
const targetDate = String(body.date || raw.date || now.toISOString().slice(0, 10)).trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
  return [{
    json: {
      targetDate,
      outcome: { date: targetDate, error: 'Định dạng date không hợp lệ (bắt buộc YYYY-MM-DD).', results: {} },
      _triggerSource: triggerSource
    }
  }];
}

const safeProc = (() => {
  try { return typeof process !== 'undefined' ? process : require('process'); } catch (_) { return null; }
})();
const safeEnv = (safeProc && safeProc.env) || {};
const safeCwd = (() => {
  try { return safeProc && typeof safeProc.cwd === 'function' ? safeProc.cwd() : '/workspace'; } catch (_) { return '/workspace'; }
})();
const workspaceDir = (typeof $env !== 'undefined' && $env.AGENT_WORKSPACE_DIR)
  || safeEnv.AGENT_WORKSPACE_DIR
  || path.resolve(safeCwd);

const scriptPath = path.resolve(workspaceDir, 'scripts/db/db-recon-core.js');

let stdout = '';
try {
  const envPath = safeEnv.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';
  const result = await execFileAsync('node', [scriptPath, '--date', targetDate, '--json'], {
    cwd: workspaceDir,
    encoding: 'utf-8',
    env: Object.assign({}, safeEnv, { PATH: envPath, AGENT_WORKSPACE_DIR: workspaceDir, METABASE_ENV: 'prod' }),
    timeout: 120000
  });
  stdout = result.stdout || '';
} catch (err) {
  stdout = (err.stdout ? err.stdout.toString('utf-8') : '') || (err.message || '');
}

let outcome = null;
try {
  const jsonMatch = stdout.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    outcome = JSON.parse(jsonMatch[0]);
  }
} catch (e) {
  outcome = {
    date: targetDate,
    error: `Không thể parse output từ db-recon-core.js: ${stdout.slice(0, 200)}`,
    results: {}
  };
}

if (!outcome) {
  outcome = {
    date: targetDate,
    error: `Không nhận được dữ liệu từ db-recon-core.js (${stdout.slice(0, 200)})`,
    results: {}
  };
}

return [{
  json: {
    targetDate,
    outcome,
    _triggerSource: triggerSource
  }
}];
