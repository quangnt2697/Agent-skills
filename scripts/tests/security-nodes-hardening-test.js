import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  isAllowedHostHeader,
  isBlockedSsrfUrl,
  isPathInsideRoots
} from '../lib/host-bridge.js';
import { triggerAgentSkill } from '../lib/n8n-client.js';

const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

test('db-client & metabase-prepare-query: luôn khóa cứng môi trường UAT (không dùng Metabase Production)', async () => {
  const { getMetabaseConfig } = await import('../lib/db-client.js');
  const origEnv = process.env.METABASE_ENV;
  try {
    process.env.METABASE_ENV = 'prod';
    const cfg = getMetabaseConfig();
    assert.equal(cfg.isProd, false);
  } finally {
    if (origEnv === undefined) delete process.env.METABASE_ENV;
    else process.env.METABASE_ENV = origEnv;
  }

  const code = fs.readFileSync(path.resolve('scripts/n8n-nodes/db/metabase-prepare-query.js'), 'utf8');
  const fn = new Function('require', '$input', '$', '$env', code);
  const res = fn(
    require,
    { first: () => ({ json: { query: 'SELECT 1', environment: 'prod', database: 'timescale' } }) },
    () => ({ first: () => null }),
    { METABASE_UAT_URL: 'https://mb-uat.example.com', METABASE_UAT_API_TOKEN: 'mb_uat_tok', METABASE_UAT_DB_TIMESCALE_ID: '12' }
  );
  assert.equal(res[0].json.isError, false);
  assert.equal(res[0].json.environment, 'UAT');
  assert.equal(res[0].json.metabaseUrl, 'https://mb-uat.example.com');
  assert.equal(res[0].json.databaseId, 12);
});

test('squash-push-engine: rejects invalid issueKey before invoking bash', async () => {
  const code = fs.readFileSync(path.resolve('scripts/n8n-nodes/qa/squash-push-engine.js'), 'utf8');
  const fn = new AsyncFunction('require', '$input', '$', '$env', code);

  const res = await fn(
    require,
    { first: () => ({ json: { found: true, issueKey: '../BAD' } }) },
    () => ({ first: () => ({ json: { issueKey: 'G3PTP-1"; id #' } }) }),
    { AGENT_WORKSPACE_DIR: process.cwd() }
  );
  assert.equal(res[0].json.isError, true);
  assert.match(res[0].json.reportText, /không hợp lệ/);
});

test('local-workspace-resolver: blocks path traversal and arbitrary absolute project paths', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lwr-sec-'));
  try {
    fs.mkdirSync(path.join(tmp, 'workspace', 'issues', 'G3PTP-100', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'workspace', 'issues', 'G3PTP-100', 'spec', 'final.md'), '# ok');
    fs.writeFileSync(path.join(tmp, '.env'), 'SECRET=topsecret');

    const code = fs.readFileSync(path.resolve('scripts/n8n-nodes/ops/local-workspace-resolver.js'), 'utf8');
    const fn = new Function('require', '$input', '$', '$env', code);

    const traversal = fn(
      require,
      { first: () => ({ json: { issueKey: 'G3PTP-100', targetPath: '../../../.env', readContent: true } }) },
      () => ({ first: () => ({ json: {} }) }),
      { AGENT_WORKSPACE_DIR: tmp }
    );
    assert.equal(traversal[0].json.found, false);
    assert.equal(traversal[0].json.errorType, 'PATH_TRAVERSAL_BLOCKED');
    assert.equal(traversal[0].json.fileContent || '', '');

    const ok = fn(
      require,
      { first: () => ({ json: { issueKey: 'G3PTP-100', targetPath: 'spec/final.md', readContent: true } }) },
      () => ({ first: () => ({ json: {} }) }),
      { AGENT_WORKSPACE_DIR: tmp }
    );
    assert.equal(ok[0].json.found, true);
    assert.equal(ok[0].json.fileContent, '# ok');

    const unauth = fn(
      require,
      { first: () => ({ json: { issueKey: 'G3PTP-100', targetPath: 'spec/final.md' } }) },
      (name) => ({ first: () => (name.includes('Webhook') ? { json: { body: { issueKey: 'G3PTP-100' }, headers: {} } } : null) }),
      { AGENT_WORKSPACE_DIR: tmp, N8N_WEBHOOK_SECRET: 'secret-xyz' }
    );
    assert.equal(unauth[0].json.found, false);
    assert.equal(unauth[0].json.errorType, 'UNAUTHORIZED');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge security helpers: rejects empty Host, blocks SSRF metadata IPs & symlink escape', () => {
  assert.equal(isAllowedHostHeader('', {}), false);
  assert.equal(isAllowedHostHeader('', { HOST_BRIDGE_ALLOW_EMPTY_HOST: '1' }), true);
  assert.equal(isBlockedSsrfUrl('http://169.254.169.254/latest/meta-data/'), true);
  assert.equal(isBlockedSsrfUrl('http://metadata.google.internal/'), true);
  assert.equal(isBlockedSsrfUrl('http://0.0.0.0:8080/'), true);
  assert.equal(isBlockedSsrfUrl('http://127.0.0.1:8080/'), false);
  assert.equal(isBlockedSsrfUrl('https://example.com/app'), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-sym-'));
  try {
    const inside = path.join(tmp, 'allowed');
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(inside);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    const linkPath = path.join(inside, 'escape');
    fs.symlinkSync(outside, linkPath);
    assert.equal(isPathInsideRoots(path.join(linkPath, 'secret.txt'), [inside]), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('n8n-client triggerAgentSkill: sends GET with query params and HMAC sig when configured', async () => {
  const origFetch = globalThis.fetch;
  const origSecret = process.env.N8N_WEBHOOK_SECRET;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
  };
  try {
    process.env.N8N_WEBHOOK_SECRET = 'test-secret-123';
    const res = await triggerAgentSkill('ba-spec', 'G3PTP-999');
    assert.equal(res.ok, true);
    assert.equal(captured.init.method, 'GET');
    assert.match(captured.url, /\/webhook\/agent-trigger-skill\?skill=ba-spec&issueKey=G3PTP-999&sig=[0-9a-f]{24}/);
    assert.equal(captured.init.headers['x-n8n-webhook-secret'], 'test-secret-123');
  } finally {
    globalThis.fetch = origFetch;
    if (origSecret === undefined) delete process.env.N8N_WEBHOOK_SECRET;
    else process.env.N8N_WEBHOOK_SECRET = origSecret;
  }
});

test('n8n-client <-> n8n-workflows parity: mọi webhook path gọi trong n8n-client.js đều tồn tại trong workflows', () => {
  const clientCode = fs.readFileSync(path.resolve('scripts/lib/n8n-client.js'), 'utf8');
  const calledPaths = new Set();
  for (const m of clientCode.matchAll(/callN8nWebhook\(\s*['"]([^'"]+)['"]/g)) {
    calledPaths.add(m[1].replace(/^\/?webhook\//, ''));
  }
  for (const m of clientCode.matchAll(/\/webhook\/([a-z0-9-]+)(?:[?'"`]|$)/gi)) {
    calledPaths.add(m[1]);
  }
  assert.ok(calledPaths.size >= 15, `Expected >= 15 webhook paths, got ${calledPaths.size}`);

  const workflowPaths = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.json')) {
        const wf = JSON.parse(fs.readFileSync(full, 'utf8'));
        for (const node of wf.nodes || []) {
          if (node.type === 'n8n-nodes-base.webhook' && node.parameters?.path) {
            workflowPaths.add(String(node.parameters.path).replace(/^\/+/, ''));
          }
        }
      }
    }
  };
  walk(path.resolve('n8n-workflows'));

  const missing = [...calledPaths].filter((p) => !workflowPaths.has(p));
  assert.deepEqual(missing, [], `Webhook paths gọi trong n8n-client.js nhưng thiếu trong n8n-workflows/: ${missing.join(', ')}`);
});

test('docker-compose.yml: discord-support-bot cô lập .n8n-data/.workspace nhưng mount đủ package.json & scripts/lib', () => {
  const compose = fs.readFileSync(path.resolve('docker-compose.yml'), 'utf8');
  const discordBlock = compose.slice(compose.indexOf('discord-support-bot:'));
  assert.match(discordBlock, /\.\/package\.json:\/app\/package\.json:ro/);
  assert.match(discordBlock, /\.\/scripts\/lib:\/app\/scripts\/lib:ro/);
  assert.match(discordBlock, /\.\/scripts\/discord-support:\/app\/scripts\/discord-support:ro/);
  assert.match(discordBlock, /\.\/\.discord-data:\/app\/\.discord-data/);
  assert.doesNotMatch(discordBlock, /\.n8n-data/);
  assert.doesNotMatch(discordBlock, /\.\/?:/);
});

