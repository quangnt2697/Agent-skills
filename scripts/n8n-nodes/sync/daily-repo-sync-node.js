const { execFile } = require('child_process');
const crypto = require('crypto');
const util = require('util');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const execFileAsync = util.promisify(execFile);

let procEnv = {};
let procCwd = '/workspace';
try {
  const proc = typeof process !== 'undefined' ? process : require('process');
  procEnv = proc.env || {};
  if (typeof proc.cwd === 'function') procCwd = proc.cwd();
} catch (_) {}

const workspaceDir = (typeof $env !== 'undefined' && $env.AGENT_WORKSPACE_DIR)
  || procEnv.AGENT_WORKSPACE_DIR
  || path.resolve(procCwd);

const input = $input.first();
const json = (input && input.json) || {};
const body = json.body || json;
const params = json.params || body.params || {};

const targetProject = String(params.project || body.project || json.project || '').trim();
const targetBranch = String(params.branch || body.branch || json.branch || '').trim();
const rawStash = params.stash ?? body.stash ?? json.stash;
const useStash = rawStash !== undefined ? Boolean(rawStash) : false;
const keepLocal = Boolean(params.keepLocal ?? body.keepLocal ?? json.keepLocal);
const dryRun = Boolean(params.dryRun ?? body.dryRun ?? json.dryRun);
const primaryOnly = Boolean(params.primaryOnly ?? body.primaryOnly ?? json.primaryOnly);

let triggerSource = '';
let webhookHeaders = json.headers || {};
if (json.headers || (json.body && typeof json.body === 'object')) {
  triggerSource = 'webhook';
} else if (json._triggerSource || body._triggerSource) {
  triggerSource = json._triggerSource || body._triggerSource;
}
if (!triggerSource) {
  try {
    const whTrig = $('Webhook Trigger (repo-sync)').first();
    if (whTrig && whTrig.json && Object.keys(whTrig.json).length > 0) {
      triggerSource = 'webhook';
      if (whTrig.json.headers) webhookHeaders = whTrig.json.headers;
    }
  } catch (_) {}
}
if (!triggerSource) {
  try {
    const execTrig = $('Execute Workflow Trigger').first();
    if (execTrig && execTrig.json && Object.keys(execTrig.json).length > 0) {
      triggerSource = 'executeWorkflow';
    }
  } catch (_) {}
}
if (!triggerSource) triggerSource = 'cron';

// Xác thực webhook cho endpoint phá hủy (git reset --hard):
// - Khi N8N_WEBHOOK_SECRET được cấu hình: bắt buộc khớp x-n8n-webhook-secret bằng timingSafeEqual.
// - Khi N8N_WEBHOOK_SECRET trống và gọi qua webhook: fail-closed trừ khi ALLOW_UNAUTHENTICATED_WEBHOOKS=true.
if (triggerSource === 'webhook') {
  const webhookSecret = String((typeof $env !== 'undefined' && $env.N8N_WEBHOOK_SECRET) || procEnv.N8N_WEBHOOK_SECRET || '').trim();
  const allowUnauth = String((typeof $env !== 'undefined' && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || procEnv.ALLOW_UNAUTHENTICATED_WEBHOOKS || '').toLowerCase() === 'true';
  if (webhookSecret) {
    const headerVal = Object.entries(webhookHeaders || {})
      .find(([k]) => String(k).toLowerCase() === 'x-n8n-webhook-secret')?.[1];
    const provided = String(headerVal || '').trim();
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(webhookSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return [{
        json: {
          msg: '🚨 **[Repo Sync - 401]** Từ chối truy cập: thiếu hoặc sai `x-n8n-webhook-secret`.',
          reportText: 'UNAUTHORIZED: Thiếu hoặc sai x-n8n-webhook-secret.',
          isError: true,
          errorType: 'UNAUTHORIZED',
          httpStatus: 401,
          shouldNotifySlack: false,
          _triggerSource: triggerSource
        }
      }];
    }
  } else if (!allowUnauth) {
    return [{
      json: {
        msg: '🚨 **[Repo Sync - 401]** Từ chối truy cập webhook khi chưa cấu hình `N8N_WEBHOOK_SECRET`.',
        reportText: 'UNAUTHORIZED: Cấu hình N8N_WEBHOOK_SECRET trong .env trước khi gọi /webhook/repo-sync.',
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        shouldNotifySlack: false,
        _triggerSource: triggerSource
      }
    }];
  }
}

function readBridgeToken() {
  const candidates = [
    '/home/node/.n8n/host-bridge-token',
    path.join(workspaceDir, '.n8n-data', 'host-bridge-token'),
    '/workspace/.n8n-data/host-bridge-token'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const t = fs.readFileSync(p, 'utf8').trim();
        if (t) return t;
      } catch (_) {}
    }
  }
  return (typeof $env !== 'undefined' && $env.HOST_BRIDGE_TOKEN) || procEnv.HOST_BRIDGE_TOKEN || '';
}

function callHostBridge(endpoint, bodyObj, timeoutMs = 310000) {
  const bridgePort = (typeof $env !== 'undefined' && $env.HOST_BRIDGE_PORT) || procEnv.HOST_BRIDGE_PORT || '5680';
  const bridgeUrl = ((typeof $env !== 'undefined' && $env.HOST_BRIDGE_URL) || procEnv.HOST_BRIDGE_URL || `http://host.docker.internal:${bridgePort}`).replace(/\/$/, '');
  const token = readBridgeToken();
  return new Promise((resolve, reject) => {
    const parsed = new URL(`${bridgeUrl}${endpoint}`);
    const lib = parsed.protocol === 'https:' ? https : http;
    const payloadStr = JSON.stringify(bodyObj);
    const req = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payloadStr),
        'x-bridge-token': token
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw) });
        } catch (_) {
          reject(new Error(`Host Bridge invalid JSON (HTTP ${res.statusCode}): ${raw.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Host Bridge request timeout')); });
    req.write(payloadStr);
    req.end();
  });
}

let syncData = null;
let bridgeErrMsg = '';
let executedVia = 'host-bridge';

try {
  const bridgeRes = await callHostBridge('/repo-sync', {
    project: targetProject,
    branch: targetBranch,
    all: !targetProject,
    stash: useStash,
    keepLocal,
    dryRun,
    primaryOnly
  });
  if (bridgeRes.status >= 400) {
    bridgeErrMsg = bridgeRes.data?.error || `Host Bridge HTTP ${bridgeRes.status}`;
  } else {
    syncData = bridgeRes.data || {};
  }
} catch (err) {
  bridgeErrMsg = err.message || String(err);
}

// Fallback chạy trực tiếp CHỈ khi đang chạy trên macOS host (không phải Docker /workspace)
if (!syncData && workspaceDir !== '/workspace' && !fs.existsSync('/.dockerenv')) {
  executedVia = 'host-local';
  const repoSyncScript = path.resolve(workspaceDir, 'scripts/sync/repo-sync.js');
  const cliArgs = [repoSyncScript];
  if (targetProject) cliArgs.push('-p', targetProject);
  else cliArgs.push('--all');
  if (targetBranch) cliArgs.push('-b', targetBranch);
  if (useStash) cliArgs.push('--stash');
  if (keepLocal) cliArgs.push('--keep-local');
  if (dryRun) cliArgs.push('--dry-run');
  if (primaryOnly) cliArgs.push('--primary-only');
  cliArgs.push('--json');

  try {
    const envPath = procEnv.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';
    const res = await execFileAsync('node', cliArgs, {
      cwd: workspaceDir,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: Object.assign({}, procEnv, { PATH: envPath, AGENT_WORKSPACE_DIR: workspaceDir }),
      timeout: 300000
    });
    const raw = String(res.stdout || '').trim();
    const idx = raw.indexOf('{');
    if (idx !== -1) {
      const parsed = JSON.parse(raw.slice(idx));
      const results = Array.isArray(parsed.results) ? parsed.results : [];
      syncData = {
        ok: Boolean(parsed.ok) && results.length > 0,
        isError: !parsed.ok || results.length === 0,
        targetsCount: parsed.targetsCount || results.length,
        pulledCount: results.filter((r) => r.status === 'PULLED').length,
        upToDateCount: results.filter((r) => r.status === 'UP_TO_DATE').length,
        skippedCount: results.filter((r) => ['DIRTY_SKIPPED', 'UNBORN', 'LOCAL_ONLY'].includes(r.status)).length,
        resetCount: results.filter((r) => r.wasReset).length,
        errCount: results.filter((r) => ['ERROR', 'DIVERGED', 'BRANCH_CHECKOUT_FAILED', 'STASH_CONFLICT'].includes(r.status)).length,
        results,
        reportText: parsed.report || parsed.error || ''
      };
      bridgeErrMsg = '';
    }
  } catch (localErr) {
    bridgeErrMsg = `${bridgeErrMsg}; local fallback failed: ${localErr.message}`;
  }
}

const runTime = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const targetLabel = targetProject ? `Target: \`${targetProject}\`` : 'Toàn Bộ Repos (Tất cả nhánh)';

let totalCount = 0;
let pulledCount = 0;
let upToDateCount = 0;
let skippedCount = 0;
let resetCount = 0;
let errCount = 0;
let isError = false;
let reportText = '';

if (!syncData) {
  isError = true;
  errCount = 1;
  executedVia = 'failed';
  reportText = `Không thể kết nối Host Runner Bridge để đồng bộ repo trên máy Host (${bridgeErrMsg || 'unknown error'}).\n> Chạy \`npm run bridge:start\` trên máy Host rồi thử lại.`;
} else {
  totalCount = Number(syncData.targetsCount ?? syncData.results?.length ?? 0);
  pulledCount = Number(syncData.pulledCount ?? 0);
  upToDateCount = Number(syncData.upToDateCount ?? 0);
  skippedCount = Number(syncData.skippedCount ?? 0);
  resetCount = Number(syncData.resetCount ?? 0);
  errCount = Number(syncData.errCount ?? 0);
  reportText = String(syncData.reportText || syncData.error || 'Không có kết quả từ repo-sync engine.').trim();
  isError = Boolean(syncData.isError || !syncData.ok || totalCount === 0);
  if (totalCount === 0 && errCount === 0) errCount = 1;
}

let headerEmoji = '✅';
if (isError) headerEmoji = '🚨';
else if (errCount > 0) headerEmoji = '⚠️';
else if (pulledCount > 0) headerEmoji = '🚀';

const finalMessage = `${headerEmoji} **[Repo Sync - ${runTime}]** (${targetLabel})\n\n${reportText}`;
const shouldNotifySlack = Boolean(isError || errCount > 0 || pulledCount > 0 || resetCount > 0);

// Ghi audit log lịch sử chạy sync để dễ kiểm tra
try {
  const logDir = path.resolve(workspaceDir, 'workspace');
  if (fs.existsSync(logDir)) {
    const logLine = JSON.stringify({
      timestamp: new Date().toISOString(),
      triggerSource,
      executedVia,
      targetProject: targetProject || 'ALL',
      targetBranch: targetBranch || 'ALL_LOCAL',
      total: totalCount,
      pulledCount,
      upToDateCount,
      skippedCount,
      errCount,
      isError
    }) + '\n';
    fs.appendFileSync(path.join(logDir, '.n8n-repo-sync.log'), logLine, 'utf8');
  }
} catch (_) {}

return [{
  json: {
    msg: finalMessage,
    reportText: finalMessage,
    targetProject,
    targetBranch,
    total: totalCount,
    pulledCount,
    upToDateCount,
    skippedCount,
    resetCount,
    errCount,
    isError,
    shouldNotifySlack,
    executedVia,
    _triggerSource: triggerSource
  }
}];
