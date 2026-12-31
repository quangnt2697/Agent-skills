import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import {
  isAllowedHostHeader,
  isBlockedSsrfUrl,
  isPathInsideRoots,
  resolveHostProjectDir
} from '../lib/host-bridge.js';
import { isBlockedSsrfUrlAsync } from '../lib/projects-config.js';
import { handleDiscoverWebLocators } from '../lib/host-bridge/playwright-handlers.js';
import { sanitizeQuery, applyLimit } from '../lib/db-client.js';
import { ensureN8nEnvFile } from '../setup/split-n8n-env.js';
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
  assert.equal(isBlockedSsrfUrl('http://0.0.0.1:8080/'), true);
  assert.equal(isBlockedSsrfUrl('http://sub.localhost:8080/'), true);
  assert.equal(isBlockedSsrfUrl('http://127.0.0.1:8080/'), true);
  const savedAllowlist = process.env.SSRF_ALLOWLIST_HOSTS;
  process.env.SSRF_ALLOWLIST_HOSTS = '127.0.0.1,localhost';
  try {
    assert.equal(isBlockedSsrfUrl('http://127.0.0.1:8080/'), false);
    assert.equal(isBlockedSsrfUrl('http://localhost:8080/'), false);
    // Kể cả khi allowlist 127.0.0.1/localhost, cổng control-plane (n8n:5678, bridge:5680) vẫn phải bị chặn
    assert.equal(isBlockedSsrfUrl('http://localhost:5678/webhook/repo-sync'), true);
    assert.equal(isBlockedSsrfUrl('http://127.0.0.1:5680/run-pytest'), true);
    assert.equal(isBlockedSsrfUrl('http://[::ffff:127.0.0.1]:5680/run-pytest'), true);
  } finally {
    if (savedAllowlist === undefined) delete process.env.SSRF_ALLOWLIST_HOSTS;
    else process.env.SSRF_ALLOWLIST_HOSTS = savedAllowlist;
  }
  assert.equal(isBlockedSsrfUrl('http://127.0.0.1:8080/', { allowlistRaw: '127.0.0.1' }), false);
  assert.equal(isBlockedSsrfUrl('http://127.0.0.1:5680/', { allowlistRaw: '127.0.0.1' }), true);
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
    assert.match(captured.url, /\/webhook\/agent-trigger-skill\?skill=ba-spec&issueKey=G3PTP-999&ts=\d+&sig=[0-9a-f]{24}/);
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

test('Wave 1 C1: 4 webhook bỏ qua body.baseUrl attacker và enforce x-n8n-webhook-secret', () => {
  const env = {
    ATLASSIAN_BASE_URL: 'https://trusted.atlassian.net',
    ATLASSIAN_EMAIL: 'bot@example.com',
    ATLASSIAN_API_TOKEN: 'secret-tok',
    SQUASH_BASE_URL: 'https://squash.example.com',
    SQUASH_API_TOKEN: 'squash-tok',
    JIRA_BOARD_ID: '61',
    N8N_WEBHOOK_SECRET: 'wh-secret-999'
  };

  // 1. jira-prepare-request.js
  const jiraCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/ba/jira-prepare-request.js'), 'utf8');
  const jiraFn = new Function('require', '$input', '$', '$env', jiraCode);
  const jiraUnauth = jiraFn(
    require,
    { first: () => ({ json: { body: { issueKey: 'STK-1', baseUrl: 'https://evil.attacker' }, headers: {} } }) },
    (name) => ({ first: () => (name.includes('Webhook') ? { json: { headers: {} } } : null) }),
    env
  );
  assert.equal(jiraUnauth[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(jiraUnauth[0].json.httpStatus, 401);

  const jiraOk = jiraFn(
    require,
    { first: () => ({ json: { body: { issueKey: 'STK-1', baseUrl: 'https://evil.attacker' }, headers: { 'x-n8n-webhook-secret': 'wh-secret-999' } } }) },
    (name) => ({ first: () => (name.includes('Webhook') ? { json: { headers: { 'x-n8n-webhook-secret': 'wh-secret-999' } } } : null) }),
    env
  );
  assert.equal(jiraOk[0].json.baseUrl, 'https://trusted.atlassian.net');
  assert.ok(jiraOk[0].json.jiraApiUrl.startsWith('https://trusted.atlassian.net/rest/api/3/issue/STK-1'));

  // 2. sm-prepare-standup.js
  const smCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/sm/sm-prepare-standup.js'), 'utf8');
  const smFn = new Function('require', '$input', '$', '$env', smCode);
  const smRes = smFn(
    require,
    { first: () => ({ json: { body: { baseUrl: 'https://evil.attacker', boardId: '99' } } }) },
    () => ({ first: () => null }),
    env
  );
  assert.equal(smRes[0].json.baseUrl, 'https://trusted.atlassian.net');
  assert.equal(smRes[0].json.sprintUrl, 'https://trusted.atlassian.net/rest/agile/1.0/board/99/sprint?state=active');

  // 3. confluence-doc-fetcher.json prep-confluence
  const confWf = JSON.parse(fs.readFileSync(path.resolve('n8n-workflows/atlassian/confluence-doc-fetcher.json'), 'utf8'));
  const prepConfNode = confWf.nodes.find((n) => n.id === 'prep-confluence');
  const confFn = new Function('require', '$input', '$', '$env', prepConfNode.parameters.jsCode);
  const confRes = confFn(
    require,
    { first: () => ({ json: { body: { pageId: '12345', baseUrl: 'https://evil.attacker' } } }) },
    () => ({ first: () => null }),
    env
  );
  assert.ok(confRes[0].json.confluenceApiUrl.startsWith('https://trusted.atlassian.net/wiki/api/v2/pages/12345'));

  // 4. squash-batch-pusher.json Legacy Prepare Batch
  const sqWf = JSON.parse(fs.readFileSync(path.resolve('n8n-workflows/qa-squash/squash-batch-pusher.json'), 'utf8'));
  const legNode = sqWf.nodes.find((n) => n.name === 'Legacy Prepare Batch');
  const legFn = new Function('$input', '$env', legNode.parameters.jsCode);
  const legRes = legFn(
    { first: () => ({ json: { baseUrl: 'https://evil.attacker', testCases: [{ name: 'TC1' }] } }) },
    env
  );
  assert.equal(legRes[0].json.baseUrl, 'https://squash.example.com');
});

test('Wave 1 C2: sanitizeQuery & metabase-prepare-query chặn double-quote desync, dollar-quote, pg_sleep, DB ID lạ và ép LIMIT', () => {
  // Double-quote identifier desync bypass (trước đây trả valid: true!)
  assert.equal(sanitizeQuery(`SELECT "x'"; DROP TABLE users; -- 'y"`).valid, false);
  // Dollar-quote bypass
  assert.equal(sanitizeQuery('SELECT $$hello$$; DROP TABLE users').valid, false);
  assert.equal(sanitizeQuery('SELECT $tag$unclosed').valid, false);
  // Dangerous PostgreSQL functions
  assert.equal(sanitizeQuery('SELECT pg_sleep(10)').valid, false);
  assert.equal(sanitizeQuery("SELECT pg_read_file('/etc/passwd')").valid, false);
  // Legitimate double-quoted identifier with single quote inside still valid
  assert.equal(sanitizeQuery(`SELECT "col'name" FROM security_definition_v3 LIMIT 5`).valid, true);

  const mbCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/db/metabase-prepare-query.js'), 'utf8');
  const mbFn = new Function('require', '$input', '$', '$env', mbCode);
  const mbEnv = {
    METABASE_UAT_URL: 'https://mb-uat.example.com',
    METABASE_UAT_API_TOKEN: 'tok',
    METABASE_UAT_DB_TIMESCALE_ID: '644',
    METABASE_UAT_DB_OPENAPI_ID: '12'
  };

  // Bypass SQL double-quote trên n8n node
  const sqBypass = mbFn(
    require,
    { first: () => ({ json: { query: `SELECT "x'"; DROP TABLE users; -- 'y"`, database: 'openapi' } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(sqBypass[0].json.isError, true);

  // Chặn DB ID lạ không nằm trong allowlist UAT
  const badDb = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT 1', database: '9999' } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(badDb[0].json.isError, true);
  assert.equal(badDb[0].json.errorType, 'UNAUTHORIZED_DATABASE');

  // Truyền numeric timescale ID 644 vẫn bị áp Partition Guard
  const numTs = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM krx_mdds_v3_ticks', database: '644' } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(numTs[0].json.isError, true);
  assert.equal(numTs[0].json.errorType, 'MISSING_PARTITION_FILTER');

  // Cắt trần LIMIT 999999 xuống maxRows
  const limCap = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT 1 LIMIT 999999', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(limCap[0].json.isError, false);
  assert.match(limCap[0].json.sanitizedQuery, /\bLIMIT 30\b/);

  // Wave 1 follow-up: function identifier trong ngoặc kép không được bypass
  assert.equal(sanitizeQuery('SELECT "pg_sleep"(10)').valid, false);
  assert.equal(sanitizeQuery('SELECT pg_catalog."pg_read_file"(\'/etc/passwd\')').valid, false);
  assert.equal(sanitizeQuery('SELECT "col" FROM t').valid, true);

  // Wave 1 follow-up: LIMIT trong string literal không được tính là LIMIT thật và không bị sửa nội dung
  assert.equal(applyLimit("SELECT 'LIMIT 5000' AS note", 30), "SELECT 'LIMIT 5000' AS note LIMIT 30");
  assert.equal(applyLimit("SELECT 'LIMIT 5000' AS note FROM t", 30), "SELECT 'LIMIT 5000' AS note FROM t LIMIT 30");
  assert.equal(applyLimit('SELECT * FROM (SELECT 1 LIMIT 5000) s', 30), 'SELECT * FROM (SELECT 1 LIMIT 5000) s LIMIT 30');
  const limLiteral = mbFn(
    require,
    { first: () => ({ json: { query: "SELECT 'LIMIT 5000' AS note FROM t", database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(limLiteral[0].json.isError, false);
  assert.match(limLiteral[0].json.sanitizedQuery, /'LIMIT 5000' AS note/);
  assert.match(limLiteral[0].json.sanitizedQuery, /\bLIMIT 30\b$/);
  const limSub = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM (SELECT 1 LIMIT 5000) s', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(limSub[0].json.isError, false);
  assert.match(limSub[0].json.sanitizedQuery, /LIMIT 30$/);

  // Wave 1c: LIMIT biểu thức số học và Unicode-escaped identifier
  assert.equal(sanitizeQuery('SELECT * FROM t LIMIT 1 + 999999').valid, false);
  assert.equal(sanitizeQuery('SELECT * FROM t LIMIT 10*10000').valid, false);
  assert.equal(sanitizeQuery('SELECT U&"\\0070g_sleep"(10)').valid, false);
  assert.equal(sanitizeQuery("SELECT U&'\\0070g_sleep'(10)").valid, false);
  assert.equal(sanitizeQuery('SELECT * FROM t LIMIT 5 OFFSET 2').valid, true);
  assert.equal(sanitizeQuery('SELECT * FROM t FETCH FIRST 5 ROWS ONLY').valid, true);
  assert.equal(applyLimit('SELECT * FROM t FETCH FIRST 5000 ROWS ONLY', 30), 'SELECT * FROM t FETCH FIRST 200 ROWS ONLY');
  const limExpr = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM t LIMIT 1 + 999999', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(limExpr[0].json.isError, true);
  assert.equal(limExpr[0].json.errorType, 'SECURITY_VIOLATION');
  const unicodeSleep = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT U&"\\0070g_sleep"(10)', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(unicodeSleep[0].json.isError, true);
  const fetchCap = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM t FETCH FIRST 5000 ROWS ONLY', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(fetchCap[0].json.isError, false);
  assert.match(fetchCap[0].json.sanitizedQuery, /FETCH FIRST 30 ROWS ONLY$/);
  assert.doesNotMatch(fetchCap[0].json.sanitizedQuery, /\bLIMIT\s+30\b/);
  // FETCH không kèm số (mặc định 1) và WITH TIES phải giữ cú pháp hợp lệ PostgreSQL
  assert.equal(applyLimit('SELECT * FROM t FETCH FIRST ROW ONLY', 30), 'SELECT * FROM t FETCH FIRST ROW ONLY');
  assert.equal(applyLimit('SELECT * FROM t FETCH FIRST 5000 ROWS WITH TIES', 30), 'SELECT * FROM t FETCH FIRST 200 ROWS ONLY');
  const fetchRow = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM t FETCH FIRST ROW ONLY', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(fetchRow[0].json.isError, false);
  assert.equal(fetchRow[0].json.sanitizedQuery, 'SELECT * FROM t FETCH FIRST ROW ONLY');
  const fetchTies = mbFn(
    require,
    { first: () => ({ json: { query: 'SELECT * FROM t FETCH FIRST 5000 ROWS WITH TIES', database: 'openapi', limit: 30 } }) },
    () => ({ first: () => null }),
    mbEnv
  );
  assert.equal(fetchTies[0].json.isError, false);
  assert.equal(fetchTies[0].json.sanitizedQuery, 'SELECT * FROM t FETCH FIRST 30 ROWS ONLY');

  // Wave 1 follow-up: webhook secret rỗng => fail-closed (không fail-open)
  const mbUnauth = mbFn(
    require,
    { first: () => ({ json: { body: { query: 'SELECT 1' }, headers: {} } }) },
    (name) => ({ first: () => (name.includes('Webhook') ? { json: { body: { query: 'SELECT 1' }, headers: {} } } : null) }),
    { ...mbEnv, N8N_WEBHOOK_SECRET: '' }
  );
  assert.equal(mbUnauth[0].json.isError, true);
  assert.equal(mbUnauth[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(mbUnauth[0].json.httpStatus, 401);
});

test('Wave 1 C3: securities-fixture không lộ raw secret; SSRF IPv4-mapped IPv6/loopback/DNS; path traversal & loginUrl origin guard', async () => {
  // 1. securities-fixture-engine.js không trả apiKey / apiSecret
  const sfCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/qa/securities-fixture-engine.js'), 'utf8');
  const sfFn = new Function('require', '$input', '$', '$env', sfCode);
  const sfRes = sfFn(
    require,
    { first: () => ({ json: { rows: [] } }) },
    () => ({ first: () => null }),
    { BASE_URL: 'https://openapi-uat.example.com', API_KEY: 'live_key_123', API_SECRET: 'live_secret_456' }
  );
  assert.equal(sfRes[0].json.auth.apiKey, undefined);
  assert.equal(sfRes[0].json.auth.apiSecret, undefined);
  assert.equal(sfRes[0].json.auth.hasApiKey, true);
  assert.equal(sfRes[0].json.auth.hasApiSecret, true);

  // 2. SSRF IPv4-mapped IPv6 hex + control-plane loopback + fail-closed DNS
  assert.equal(isBlockedSsrfUrl('http://[::ffff:169.254.169.254]/latest/meta-data/'), true);
  assert.equal(isBlockedSsrfUrl('http://[::ffff:0.0.0.0]/'), true);
  assert.equal(isBlockedSsrfUrl('http://127.0.0.1:5678/webhook/repo-sync'), true);
  assert.equal(isBlockedSsrfUrl('http://localhost:5680/run-pytest'), true);
  assert.equal(await isBlockedSsrfUrlAsync('http://nonexistent-ssrf-test-host.invalid/'), true);

  // 3. resolveHostProjectDir chặn path traversal
  const resolved = resolveHostProjectDir({ issueKey: 'STK-1', project: '../../../../../../tmp', rootDir: process.cwd() });
  assert.equal(resolved.cwd, process.cwd());
  assert.equal(resolved.pathBlocked, true);

  // 4. handleDiscoverWebLocators chặn file:// loginUrl và từ chối gửi .env creds sang origin lạ
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-c3-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env'), 'WEB_BASE_URL=https://web-uat.example.com\nTRADING_UAT_USERNAME=u\nTRADING_UAT_PASSWORD=p\n');
    const badLogin = await handleDiscoverWebLocators({
      issueKey: 'WEB-1',
      urlOverride: 'http://8.8.8.8:8080',
      loginUrl: 'file:///etc/passwd',
      skipLogin: false
    }, tmp);
    assert.equal(badLogin.status, 400);

    const untrustedOrigin = await handleDiscoverWebLocators({
      issueKey: 'WEB-1',
      urlOverride: 'http://8.8.8.8:8080',
      skipLogin: false
    }, tmp);
    assert.equal(untrustedOrigin.status, 403);

    // Partial explicit credentials: chỉ username hoặc chỉ password, trường còn lại lấy từ .env
    // => vẫn phải qua trusted-origin guard, không được rò mật khẩu .env ra origin lạ
    for (const partialCreds of [{ username: 'attacker_dummy' }, { password: 'attacker_dummy' }]) {
      const partial = await handleDiscoverWebLocators({
        issueKey: 'WEB-1',
        urlOverride: 'http://8.8.8.8:8080',
        skipLogin: false,
        ...partialCreds
      }, tmp);
      assert.equal(partial.status, 403, `Partial creds ${JSON.stringify(partialCreds)} phải bị 403`);
      assert.equal(partial.body.success, false);
    }

    // Thiếu hoàn toàn cấu hình trusted origins => fail-closed (không cho auto-login ra origin tùy ý)
    const tmpNoTrusted = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-c3-notrusted-'));
    const savedEnv = {};
    for (const k of ['WEB_BASE_URL', 'DASHBOARD_URL', 'ISSUE_KEY_URL', 'SSRF_ALLOWLIST_HOSTS']) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    try {
      fs.writeFileSync(path.join(tmpNoTrusted, '.env'), 'TRADING_UAT_USERNAME=u\nTRADING_UAT_PASSWORD=p\n');
      const noTrusted = await handleDiscoverWebLocators({
        issueKey: 'WEB-2',
        urlOverride: 'http://8.8.8.8:8080',
        skipLogin: false
      }, tmpNoTrusted);
      assert.equal(noTrusted.status, 403);
      assert.match(noTrusted.body.error, /Chưa cấu hình/);
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(tmpNoTrusted, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Wave 1 C4: qa-format-result không crash ReferenceError trên cả nhánh lỗi lẫn nhánh sync', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-fmt-'));
  try {
    const rawCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/qa/qa-format-result.js'), 'utf8');
    const formatterMod = require('../lib/qa/report-formatter.cjs');
    const fn = new Function('require', '__inline_report_formatter_cjs', '$input', '$', '$env', rawCode);

    // Nhánh lỗi / UNAUTHORIZED (trước đây crash TDZ ReferenceError: execRes)
    const errRes = fn(
      require,
      formatterMod,
      { first: () => ({ json: {} }) },
      () => ({ first: () => ({ json: { error: 'UNAUTHORIZED', errorType: 'UNAUTHORIZED', httpStatus: 401 } }) }),
      { AGENT_WORKSPACE_DIR: tmp }
    );
    assert.equal(errRes[0].json.success, false);
    assert.equal(errRes[0].json.httpStatus, 401);
    assert.equal(errRes[0].json.errorCode, 'UNAUTHORIZED');

    // Nhánh chạy sync FAIL (trước đây crash ReferenceError: fixAttempts is not defined)
    fs.mkdirSync(path.join(tmp, 'workspace', 'issues', 'STK-99', 'test', 'result'), { recursive: true });
    const syncRes = fn(
      require,
      formatterMod,
      { first: () => ({ json: { issueKey: 'STK-99', verdict: 'FAIL', exitCode: 1, fixOnly: true, cwd: tmp } }) },
      () => ({ first: () => ({ json: { issueKey: 'STK-99', _triggerSource: 'webhook' } }) }),
      { AGENT_WORKSPACE_DIR: tmp }
    );
    assert.equal(syncRes[0].json.verdict, 'FAIL');
    assert.equal(syncRes[0].json.issueKey, 'STK-99');
    assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'issues', 'STK-99', 'test', 'result', 'report.md')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Wave 1 C5: repo-sync webhook chặn unauthenticated reset; pre-respond chống XSS; dispatcher kiểm timestamp expiry', async () => {
  // 1. daily-repo-sync-node.js fail-closed khi webhook không có secret với keepLocal=false
  const syncCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/sync/daily-repo-sync-node.js'), 'utf8');
  const syncFn = new AsyncFunction('require', '$input', '$', '$env', syncCode);
  const unauthNoSecret = await syncFn(
    require,
    { first: () => ({ json: { headers: {}, body: { project: 'demo' } } }) },
    () => ({ first: () => null }),
    { AGENT_WORKSPACE_DIR: process.cwd() }
  );
  assert.equal(unauthNoSecret[0].json.httpStatus, 401);
  assert.equal(unauthNoSecret[0].json.errorType, 'UNAUTHORIZED');

  const wrongSecret = await syncFn(
    require,
    { first: () => ({ json: { headers: { 'x-n8n-webhook-secret': 'wrong' }, body: { project: 'demo', keepLocal: true } } }) },
    () => ({ first: () => null }),
    { AGENT_WORKSPACE_DIR: process.cwd(), N8N_WEBHOOK_SECRET: 'real-secret' }
  );
  assert.equal(wrongSecret[0].json.httpStatus, 401);

  // 2. jira-action-skill-pre-respond.js escape HTML chống Reflected XSS
  const preCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-action-skill-pre-respond.js'), 'utf8');
  const preFn = new Function('$input', preCode);
  const xssRes = preFn({ first: () => ({ json: { query: { skill: 'ba-spec', issueKey: '<img src=x onerror=alert(1)>' } } }) });
  assert.ok(!xssRes[0].json.autoCloseHtml.includes('<img src=x'));
  assert.ok(xssRes[0].json.autoCloseHtml.includes('&lt;IMG SRC=X ONERROR=ALERT(1)&gt;'));

  // 3. jira-action-skill-dispatcher.js từ chối timestamp hết hạn (> TTL mặc định 1 giờ)
  const dispCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-action-skill-dispatcher.js'), 'utf8');
  const dispFn = new AsyncFunction('require', '$input', '$env', dispCode);
  const expiredTs = String(Math.floor(Date.now() / 1000) - 7200);
  const expiredSig = crypto.createHmac('sha256', 'sec-123').update(`ba-spec:STK-1:${expiredTs}`).digest('hex').slice(0, 24);
  const expRes = await dispFn(
    require,
    { first: () => ({ json: { query: { skill: 'ba-spec', issueKey: 'STK-1', ts: expiredTs, sig: expiredSig } } }) },
    { N8N_WEBHOOK_SECRET: 'sec-123' }
  );
  assert.equal(expRes[0].json.isError, true);
  assert.equal(expRes[0].json.httpStatus, 401);
});

test('Wave 1 C7: ensureN8nEnvFile tự sinh .env.n8n từ .env/.env.example, lọc 4 nhóm biến và package.json engines.node >= 22.5.0', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.match(pkg.engines.node, /^>=22\.5/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'split-env-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env.example'), [
      'ATLASSIAN_BASE_URL=https://example.atlassian.net',
      'DISCORD_BOT_TOKEN=secret',
      'GEMINI_API_KEY=secret',
      'TRADING_UAT_USERNAME=uat_user',
      'TRADING_PROD_USERNAME=prod_user',
      'MO_ADMIN_URL=https://mo.example.com'
    ].join('\n'));
    const summary = ensureN8nEnvFile(tmp);
    assert.equal(summary.keptKeys, 3);
    assert.equal(summary.excludedKeys, 4);
    assert.equal(summary.generatedWebhookSecret, true);
    const out = fs.readFileSync(path.join(tmp, '.env.n8n'), 'utf8');
    const envOut = fs.readFileSync(path.join(tmp, '.env'), 'utf8');
    assert.match(out, /ATLASSIAN_BASE_URL=/);
    assert.match(out, /TRADING_UAT_USERNAME=/);
    assert.doesNotMatch(out, /DISCORD_BOT_TOKEN|GEMINI_API_KEY|TRADING_PROD_USERNAME|MO_ADMIN_URL/);
    assert.match(out, /TRADING_PROD_\*, MO_ADMIN_\*/);
    assert.match(out, /^N8N_WEBHOOK_SECRET=[0-9a-f]{64}$/m);
    assert.match(envOut, /^N8N_WEBHOOK_SECRET=[0-9a-f]{64}$/m);
    assert.equal(fs.statSync(path.join(tmp, '.env.n8n')).mode & 0o777, 0o600, '.env.n8n phải có mode 600');

    // File .env.n8n đã tồn tại với quyền rộng cũng phải được chmod lại 600
    fs.chmodSync(path.join(tmp, '.env.n8n'), 0o644);
    const summary2 = ensureN8nEnvFile(tmp);
    assert.equal(summary2.generatedWebhookSecret, false);
    assert.equal(fs.statSync(path.join(tmp, '.env.n8n')).mode & 0o777, 0o600, '.env.n8n phải được chmod 600 kể cả file đã tồn tại');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Wave 1 C8: conftest_core nạp đúng root .env với layout tiered workspace/issues/{key}/test và không lỗi ScopeMismatch', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const venvPytest = path.resolve('.venv/bin/pytest');
  if (!fs.existsSync(venvPytest)) {
    t.skip('.venv/bin/pytest chưa được cài trên máy');
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-c8-'));
  try {
    const testDir = path.join(tmp, 'workspace', 'issues', 'STK-808', 'test');
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(path.join(tmp, '.env'), 'WAVE1_ROOT_MARKER=loaded_from_repo_root\n');
    const assetsDir = path.resolve('plugins/qa/skills/qa-auto-design/assets');
    fs.copyFileSync(path.join(assetsDir, 'conftest_core.py'), path.join(testDir, 'conftest.py'));
    fs.copyFileSync(path.join(assetsDir, 'fixtures_api.py'), path.join(testDir, 'fixtures_api.py'));
    fs.copyFileSync(path.join(assetsDir, 'fixtures_ws.py'), path.join(testDir, 'fixtures_ws.py'));
    fs.appendFileSync(path.join(testDir, 'conftest.py'), '\npytest_plugins = ["fixtures_api", "fixtures_ws"]\n');
    fs.writeFileSync(path.join(testDir, 'test_c8_smoke.py'), [
      'import os',
      'def test_root_env_and_session_fixtures(ors_admin_client, ws_admin_client):',
      '    assert os.getenv("WAVE1_ROOT_MARKER") == "loaded_from_repo_root"',
      '    assert ors_admin_client is not None',
      '    assert ws_admin_client is not None',
      ''
    ].join('\n'));

    const res = spawnSync(venvPytest, ['-q', path.join(testDir, 'test_c8_smoke.py')], {
      cwd: testDir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME }
    });
    assert.equal(res.status, 0, `pytest C8 failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});


test('Wave 1 follow-up: toàn bộ webhook entry còn lại fail-closed khi N8N_WEBHOOK_SECRET rỗng và có httpStatus 401', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const loadNode = (file) => fs.readFileSync(path.resolve(file), 'utf8');
  const loadWorkflowNode = (wf, name) => {
    const data = JSON.parse(fs.readFileSync(path.resolve(wf), 'utf8'));
    const node = data.nodes.find((n) => n.name === name);
    assert.ok(node && node.parameters && node.parameters.jsCode, `Thiếu node ${name} trong ${wf}`);
    return node.parameters.jsCode;
  };
  const entries = [
    ['jira-prepare-request.js', loadNode('scripts/n8n-nodes/ba/jira-prepare-request.js')],
    ['sm-prepare-standup.js', loadNode('scripts/n8n-nodes/sm/sm-prepare-standup.js')],
    ['metabase-prepare-query.js', loadNode('scripts/n8n-nodes/db/metabase-prepare-query.js')],
    ['securities-fixture-engine.js', loadNode('scripts/n8n-nodes/qa/securities-fixture-engine.js')],
    ['web-ui-validate-input.js', loadNode('scripts/n8n-nodes/qa/web-ui-validate-input.js')],
    ['qa-extract-issuekey.js', loadNode('scripts/n8n-nodes/qa/qa-extract-issuekey.js')],
    ['daily-repo-sync-node.js', loadNode('scripts/n8n-nodes/sync/daily-repo-sync-node.js')],
    ['local-workspace-resolver.js', loadNode('scripts/n8n-nodes/ops/local-workspace-resolver.js')],
    ['jira-my-tasks-query.js', loadNode('scripts/n8n-nodes/atlassian/jira-my-tasks-query.js')],
    ['jira-ready-to-test-filter.js', loadNode('scripts/n8n-nodes/qa/jira-ready-to-test-filter.js')],
    ['securities-domain-engine.js', loadNode('scripts/n8n-nodes/qa/securities-domain-engine.js')],
    ['cr-filter-diff.js', loadNode('scripts/n8n-nodes/cr/cr-filter-diff.js')],
    ['run-security-scanner.js', loadNode('scripts/n8n-nodes/security/run-security-scanner.js')],
    ['jira-action-skill-dispatcher.js', loadNode('scripts/n8n-nodes/atlassian/jira-action-skill-dispatcher.js')],
    ['jira-action-skill-pre-respond.js', loadNode('scripts/n8n-nodes/atlassian/jira-action-skill-pre-respond.js')],
    ['confluence Prepare Confluence Request', loadWorkflowNode('n8n-workflows/atlassian/confluence-doc-fetcher.json', 'Prepare Confluence Request')],
    ['squash Extract & Prepare Input', loadWorkflowNode('n8n-workflows/qa-squash/squash-batch-pusher.json', 'Extract & Prepare Input')],
    ['jira-spec-pusher Prepare Resolver Input', loadWorkflowNode('n8n-workflows/atlassian/jira-spec-pusher.json', 'Prepare Resolver Input')],
    ['securities-fixture Prepare Security Definition Query', loadWorkflowNode('n8n-workflows/data-recon/securities-fixture-generator.json', 'Prepare Security Definition Query')]
  ];

  for (const [label, code] of entries) {
    const fn = new AsyncFunction('require', '$input', '$', '$env', code);
    const webhookFirst = { json: { headers: {}, body: {}, query: {} } };
    const result = await fn(
      require,
      { first: () => ({ json: { headers: {}, body: {}, query: {} } }) },
      (name) => ({ first: () => (String(name).includes('Webhook') ? webhookFirst : null) }),
      { AGENT_WORKSPACE_DIR: process.cwd() }
    );
    assert.equal(result[0].json.errorType, 'UNAUTHORIZED', `${label} phải fail-closed khi thiếu secret`);
    assert.equal(result[0].json.httpStatus, 401, `${label} phải trả httpStatus 401`);
  }
});

test('Wave 1 follow-up: Slack action links có ts + HMAC mới; dispatcher từ chối link thiếu ts', async () => {
  const slackCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-my-tasks-slack.js'), 'utf8');
  const slackFn = new Function('require', '$input', '$env', slackCode);
  const events = [{
    issueKey: 'G3PTP-901',
    changeType: 'status_changed',
    summary: 'Test signed link',
    status: 'Open',
    priority: 'High',
    issue: { fields: {} }
  }];
  const signed = slackFn(
    require,
    { all: () => events.map((e) => ({ json: e })) },
    {
      ATLASSIAN_BASE_URL: 'https://example.atlassian.net',
      N8N_PORT: '5678',
      N8N_HOST: 'localhost',
      N8N_WEBHOOK_SECRET: 'slack-sign-secret'
    }
  );
  const actionBlock = signed[0].json.slackPayload.blocks.find((b) => b.text && /Kích hoạt/.test(b.text.text));
  assert.ok(actionBlock);
  assert.match(actionBlock.text.text, /skill=ba-refine&issueKey=G3PTP-901&ts=\d+&sig=[0-9a-f]{24}/);

  const dispCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-action-skill-dispatcher.js'), 'utf8');
  const dispFn = new AsyncFunction('require', '$input', '$env', dispCode);
  const staticSig = crypto.createHmac('sha256', 'disp-secret').update('ba-spec:G3PTP-901').digest('hex').slice(0, 24);
  const res = await dispFn(
    require,
    { first: () => ({ json: { headers: {}, query: { skill: 'ba-spec', issueKey: 'G3PTP-901', sig: staticSig } } }) },
    { N8N_WEBHOOK_SECRET: 'disp-secret' }
  );
  assert.equal(res[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(res[0].json.httpStatus, 401);
});

test('Wave 1c: downstream nodes pass-through lỗi UNAUTHORIZED và workflow short-circuit đúng nhánh', async () => {
  // 1. Các engine downstream không được biến UNAUTHORIZED thành PASSED / tài liệu rỗng / JIRA-ALERT
  const errJson = { isError: true, errorType: 'UNAUTHORIZED', httpStatus: 401, reportText: 'UNAUTHORIZED' };
  const secDigest = fs.readFileSync(path.resolve('scripts/n8n-nodes/security/security-digest-engine.js'), 'utf8');
  const secFn = new Function('$input', secDigest);
  const secRes = secFn({ first: () => ({ json: errJson }) });
  assert.equal(secRes[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(secRes[0].json.httpStatus, 401);

  const confClean = fs.readFileSync(path.resolve('scripts/n8n-nodes/ba/confluence-clean-payload.js'), 'utf8');
  const confFn = new Function('$input', confClean);
  const confRes = confFn({ first: () => ({ json: errJson }) });
  assert.equal(confRes[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(confRes[0].json.isError, true);

  const deltaCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-my-tasks-delta.js'), 'utf8');
  const deltaFn = new Function('require', '$input', '$', '$env', deltaCode);
  const deltaRes = deltaFn(require, { first: () => ({ json: errJson }) }, () => ({ first: () => null }), {});
  assert.equal(deltaRes[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(deltaRes[0].json.issueKey, undefined);

  const normCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/db/metabase-normalize-response.js'), 'utf8');
  const normFn = new Function('require', '$input', '$', '$env', normCode);
  const normRes = normFn(require, { first: () => ({ json: errJson }) }, () => ({ first: () => ({ json: errJson }) }), {});
  assert.equal(normRes[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(normRes[0].json.httpStatus, 401);

  // 2. Workflow có IF short-circuit cho entry auth error
  const expectedIf = [
    ['n8n-workflows/ops/security-vulnerability-digest.json', 'Check Scanner Error'],
    ['n8n-workflows/atlassian/confluence-doc-fetcher.json', 'Check Confluence Auth'],
    ['n8n-workflows/atlassian/jira-fast-ingestor.json', 'Check Jira Prep Error'],
    ['n8n-workflows/ops/sm-daily-standup-cron.json', 'Check Standup Prep Error'],
    ['n8n-workflows/qa-squash/squash-batch-pusher.json', 'Check Squash Input Error'],
    ['n8n-workflows/data-recon/securities-fixture-generator.json', 'Check Fixture Auth'],
    ['n8n-workflows/atlassian/jira-my-tasks-notifier.json', 'Check My Tasks Auth'],
    ['n8n-workflows/atlassian/jira-my-tasks-notifier.json', 'Check Pre-respond Auth']
  ];
  for (const [file, ifName] of expectedIf) {
    const wf = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    const node = wf.nodes.find((n) => n.name === ifName);
    assert.ok(node && node.type === 'n8n-nodes-base.if', `Thiếu IF short-circuit ${ifName} trong ${file}`);
    assert.ok(wf.connections[ifName] && wf.connections[ifName].main.length === 2, `${ifName} phải có 2 nhánh`);
  }
  // Pre-respond error branch: chỉ Respond Auto-Close HTML; success branch: Respond + Dispatch
  {
    const wf = JSON.parse(fs.readFileSync(path.resolve('n8n-workflows/atlassian/jira-my-tasks-notifier.json'), 'utf8'));
    const branches = wf.connections['Check Pre-respond Auth'].main;
    assert.deepEqual(branches[0].map(c => c.node), ['Respond Auto-Close HTML']);
    assert.deepEqual(branches[1].map(c => c.node).sort(), ['Dispatch Action Skill', 'Respond Auto-Close HTML'].sort());
  }

  // 3. Mọi Respond to Webhook có responseCode động theo httpStatus
  const dirs = ['n8n-workflows/atlassian', 'n8n-workflows/data-recon', 'n8n-workflows/ops', 'n8n-workflows/qa-squash'];
  let respondCount = 0;
  for (const d of dirs) {
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json'))) {
      const wf = JSON.parse(fs.readFileSync(path.resolve(d, f), 'utf8'));
      for (const n of wf.nodes || []) {
        if (n.type !== 'n8n-nodes-base.respondToWebhook') continue;
        respondCount++;
        const opts = n.parameters?.options || {};
        assert.equal(opts.responseCode, '={{ $json.httpStatus || 200 }}', `${f} :: ${n.name} thiếu responseCode động`);
      }
    }
  }
  assert.ok(respondCount >= 15, `Expected >=15 respond nodes, got ${respondCount}`);

  // 4. Dispatcher UNAUTHORIZED không gắn slackNotifyPayload (chặn spam Slack)
  const dispCode = fs.readFileSync(path.resolve('scripts/n8n-nodes/atlassian/jira-action-skill-dispatcher.js'), 'utf8');
  const dispFn = new AsyncFunction('require', '$input', '$env', dispCode);
  const dispRes = await dispFn(
    require,
    { first: () => ({ json: { headers: {}, query: { skill: 'ba-spec', issueKey: 'G3PTP-1' } } }) },
    { N8N_WEBHOOK_SECRET: '' }
  );
  assert.equal(dispRes[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(dispRes[0].json.slackNotifyPayload, null);

  // 5. Web-UI Handle Input Error giữ errorType/httpStatus và import-and-activate respect cờ active
  const webWf = JSON.parse(fs.readFileSync(path.resolve('n8n-workflows/qa-squash/web-ui-locator-discovery.json'), 'utf8'));
  const handleErr = webWf.nodes.find((n) => n.name === 'Handle Input Error');
  const handleFn = new Function('$input', handleErr.parameters.jsCode);
  const handleRes = handleFn({ first: () => ({ json: { errorType: 'UNAUTHORIZED', httpStatus: 401, error: 'no' } }) });
  assert.equal(handleRes[0].json.httpStatus, 401);
  assert.equal(handleRes[0].json.errorType, 'UNAUTHORIZED');

  const importCode = fs.readFileSync(path.resolve('scripts/n8n/import-and-activate.js'), 'utf8');
  assert.match(importCode, /activeById/);
  assert.match(importCode, /UPDATE workflow_entity SET active = 0, activeVersionId = NULL WHERE id = \?/);
});
