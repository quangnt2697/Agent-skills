import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

import {
  withSupportDb,
  closeSupportDb,
  closeAllSupportDbs
} from '../discord-support/ticket-store.js';
import { upsertKbDocument, withKbDb } from '../discord-support/kb-store.js';
import { writeBotHealthFile, isBotHealthFileFresh, bootstrapSupportGateway } from '../discord-support/index.js';
import { DiscordGatewayClient } from '../discord-support/discord-gateway.js';
import { resolveGitTimeouts } from '../sync/repo-sync.js';
import { openMemoryDb } from '../lib/memory-store.js';
import { redactSensitiveText } from '../lib/redact-secrets.js';
import { createHostBridgeServer } from '../lib/host-bridge.js';
import { cleanupActiveRuns, handleRunPytest } from '../lib/host-bridge/runner-handlers.js';
import * as playwrightBarrel from '../lib/host-bridge/playwright-handlers.js';
import { resolveAgentBrowserBin } from '../lib/host-bridge/browser-launch.js';
import { handleDiscoverWebLocators } from '../lib/host-bridge/locator-discovery.js';
import { handleAgentBrowser } from '../lib/host-bridge/agent-browser.js';
import { handleWebVitals } from '../lib/host-bridge/web-vitals.js';
import { handleRenderHtml } from '../lib/host-bridge/html-renderer.js';
import { handleCaptureAsisDom } from '../lib/host-bridge/asis-dom-capture.js';
import {
  collectVersions,
  checkVersionConsistency,
  MANIFEST_PATHS
} from '../validators/validate-versions.js';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve('.');
const reportFormatterCjs = require('../lib/qa/report-formatter.cjs');

function makeTempDir(t, prefix = 'wave3-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  });
  return dir;
}

function runN8nNode(relPath, { inputItems = [{}], nodesMap = {}, env = {}, extraParams = {} } = {}) {
  const code = fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
  const wrappedItems = inputItems.map((j) => (j && typeof j === 'object' && 'json' in j ? j : { json: j }));
  const $input = {
    first: () => wrappedItems[0] || { json: {} },
    all: () => wrappedItems
  };
  const $ = (name) => ({
    first: () => ({ json: nodesMap[name] || {} }),
    all: () => [{ json: nodesMap[name] || {} }]
  });
  const staticStore = {};
  const $getWorkflowStaticData = (scope) => {
    if (!staticStore[scope]) staticStore[scope] = {};
    return staticStore[scope];
  };
  const extraKeys = Object.keys(extraParams);
  const extraVals = extraKeys.map((k) => extraParams[k]);
  const fn = new Function(
    'require',
    '$input',
    '$',
    '$env',
    '$getWorkflowStaticData',
    ...extraKeys,
    code
  );
  return fn(require, $input, $, env, $getWorkflowStaticData, ...extraVals);
}

// 1. qa-format-result.js
test('qa-format-result.js: xử lý UNAUTHORIZED, async RUNNING, sync PASS và sync FAIL + fixAttempts/loopGuard', (t) => {
  const tmp = makeTempDir(t, 'wave3-qa-fmt-');
  const issueKey = 'W3QA-101';
  fs.mkdirSync(path.join(tmp, 'workspace', 'issues', issueKey, 'test'), { recursive: true });

  // 1a. UNAUTHORIZED error branch
  const unauthRes = runN8nNode('scripts/n8n-nodes/qa/qa-format-result.js', {
    inputItems: [{ cwd: tmp }],
    nodesMap: {
      'Extract issueKey': {
        error: 'UNAUTHORIZED: sai secret',
        errorType: 'UNAUTHORIZED',
        httpStatus: 401
      }
    },
    extraParams: { __inline_report_formatter_cjs: reportFormatterCjs }
  });
  assert.equal(unauthRes[0].json.success, false);
  assert.equal(unauthRes[0].json.verdict, 'ERROR');
  assert.equal(unauthRes[0].json.errorCode, 'UNAUTHORIZED');
  assert.equal(unauthRes[0].json.httpStatus, 401);

  // 1b. Async RUNNING relay
  const runningRes = runN8nNode('scripts/n8n-nodes/qa/qa-format-result.js', {
    inputItems: [{ _asyncRunning: true, status: 'RUNNING', runId: 'run-w3-01', issueKey, cwd: tmp }],
    nodesMap: { 'Extract issueKey': { issueKey, project: 'demo' } },
    extraParams: { __inline_report_formatter_cjs: reportFormatterCjs }
  });
  assert.equal(runningRes[0].json.status, 'RUNNING');
  assert.equal(runningRes[0].json.verdict, 'RUNNING');
  assert.equal(runningRes[0].json.runId, 'run-w3-01');

  // 1c. Sync PASS writes report.md, run-status.json, run-history.jsonl
  const passRes = runN8nNode('scripts/n8n-nodes/qa/qa-format-result.js', {
    inputItems: [{
      exitCode: 0,
      cwd: tmp,
      summary: { total: 3, passed: 3, failed: 0, errors: 0, skipped: 0 },
      durationSec: 1.5
    }],
    nodesMap: { 'Extract issueKey': { issueKey, project: 'demo' } },
    extraParams: { __inline_report_formatter_cjs: reportFormatterCjs }
  });
  assert.equal(passRes[0].json.success, true);
  assert.equal(passRes[0].json.verdict, 'PASS');
  const resultDir = path.join(tmp, 'workspace', 'issues', issueKey, 'test', 'result');
  assert.equal(fs.existsSync(path.join(resultDir, 'report.md')), true);
  assert.equal(fs.existsSync(path.join(resultDir, 'run-status.json')), true);
  assert.equal(fs.existsSync(path.join(resultDir, 'run-history.jsonl')), true);

  // 1d. Sync FAIL với fixOnly lặp 2 lần cùng chữ ký lỗi → bật loopGuard (không TDZ)
  const failInput = {
    exitCode: 1,
    cwd: tmp,
    fixOnly: true,
    summary: { total: 1, passed: 0, failed: 1, errors: 0, skipped: 0 },
    failures: [{ name: 'test_order_reject', message: 'AssertionError: expected 400 got 500' }]
  };
  const fail1 = runN8nNode('scripts/n8n-nodes/qa/qa-format-result.js', {
    inputItems: [failInput],
    nodesMap: { 'Extract issueKey': { issueKey, fixOnly: true } },
    extraParams: { __inline_report_formatter_cjs: reportFormatterCjs }
  });
  assert.equal(fail1[0].json.verdict, 'FAIL');

  const fail2 = runN8nNode('scripts/n8n-nodes/qa/qa-format-result.js', {
    inputItems: [failInput],
    nodesMap: { 'Extract issueKey': { issueKey, fixOnly: true } },
    extraParams: { __inline_report_formatter_cjs: reportFormatterCjs }
  });
  assert.equal(fail2[0].json.verdict, 'FAIL');
  const runStatus2 = JSON.parse(fs.readFileSync(path.join(resultDir, 'run-status.json'), 'utf8'));
  assert.equal(runStatus2.fixAttempts, 2);
  assert.equal(runStatus2.loopGuard?.stop, true);
  assert.equal(runStatus2.loopGuard?.reason, 'SAME_ERROR_REPEATED');
});

// 2. web-ui-validate-input.js
test('web-ui-validate-input.js: chặn 401/400 và không rò rỉ TRADING_UAT_PASSWORD ra output JSON', () => {
  const secret = 'test-secret-wave3-0123456789';
  const env = {
    N8N_WEBHOOK_SECRET: secret,
    WEB_BASE_URL: 'https://uat.example.test',
    TRADING_UAT_USERNAME: 'uat_user',
    TRADING_UAT_PASSWORD: 'SuperSecretUatPassword99!'
  };

  // 2a. Missing secret → 401
  const r401 = runN8nNode('scripts/n8n-nodes/qa/web-ui-validate-input.js', {
    inputItems: [{ headers: {}, body: { issueKey: 'WEB-101' } }],
    env
  });
  assert.equal(r401[0].json.httpStatus, 401);
  assert.equal(r401[0].json.errorType, 'UNAUTHORIZED');

  // 2b. Invalid issueKey / urlOverride / loginUrl → 400
  const rBadKey = runN8nNode('scripts/n8n-nodes/qa/web-ui-validate-input.js', {
    inputItems: [{ headers: { 'x-n8n-webhook-secret': secret }, body: { issueKey: '../etc/passwd' } }],
    env
  });
  assert.equal(rBadKey[0].json.httpStatus, 400);
  assert.equal(rBadKey[0].json.errorType, 'VALIDATION_ERROR');

  const rBadUrl = runN8nNode('scripts/n8n-nodes/qa/web-ui-validate-input.js', {
    inputItems: [{ headers: { 'x-n8n-webhook-secret': secret }, body: { issueKey: 'WEB-101', urlOverride: 'javascript:alert(1)' } }],
    env
  });
  assert.equal(rBadUrl[0].json.httpStatus, 400);

  const rBadLogin = runN8nNode('scripts/n8n-nodes/qa/web-ui-validate-input.js', {
    inputItems: [{ headers: { 'x-n8n-webhook-secret': secret }, body: { issueKey: 'WEB-101', loginUrl: 'ftp://bad' } }],
    env
  });
  assert.equal(rBadLogin[0].json.httpStatus, 400);

  // 2c. Valid request → prepared payload without raw password
  const rOk = runN8nNode('scripts/n8n-nodes/qa/web-ui-validate-input.js', {
    inputItems: [{ headers: { 'x-n8n-webhook-secret': secret }, body: { issueKey: 'web-101', targetPage: 'orders' } }],
    env
  });
  assert.equal(rOk[0].json.success, true);
  assert.equal(rOk[0].json.issueKey, 'WEB-101');
  assert.equal(rOk[0].json.targetPage, 'orders');
  const serialized = JSON.stringify(rOk[0].json);
  assert.equal(serialized.includes('SuperSecretUatPassword99!'), false);
  assert.equal('tradingPassword' in rOk[0].json, false);
});

// 3. confluence-clean-payload.js
test('confluence-clean-payload.js: không nuốt HTTP 4xx/5xx và chuyển đổi XHTML chuẩn sang Markdown', () => {
  // 3a. Pass-through auth error
  const rAuth = runN8nNode('scripts/n8n-nodes/ba/confluence-clean-payload.js', {
    inputItems: [{ isError: true, errorType: 'UNAUTHORIZED', httpStatus: 401, error: 'Unauthorized' }]
  });
  assert.equal(rAuth[0].json.isError, true);
  assert.equal(rAuth[0].json.httpStatus, 401);

  // 3b. HTTP 404 from Confluence API
  const r404 = runN8nNode('scripts/n8n-nodes/ba/confluence-clean-payload.js', {
    inputItems: [{ statusCode: 404, message: 'No content found with id: 999' }]
  });
  assert.equal(r404[0].json.isError, true);
  assert.equal(r404[0].json.errorType, 'CONFLUENCE_API_ERROR');
  assert.equal(r404[0].json.httpStatus, 404);
  assert.equal(r404[0].json.markdownContent, '');
  assert.equal('markdown' in r404[0].json, false);
  assert.match(r404[0].json.error, /No content found/);

  // 3c. Confluence v2 errors array
  const rErrArr = runN8nNode('scripts/n8n-nodes/ba/confluence-clean-payload.js', {
    inputItems: [{ errors: [{ title: 'Forbidden', detail: 'Access denied' }] }]
  });
  assert.equal(rErrArr[0].json.isError, true);
  assert.equal(rErrArr[0].json.errorType, 'CONFLUENCE_API_ERROR');

  // 3d. Valid Confluence Storage XHTML
  const xhtml = [
    '<h2>Mục tiêu &amp; Phạm vi</h2>',
    '<ac:structured-macro ac:name="warning"><ac:rich-text-body><p>Chỉ áp dụng UAT</p></ac:rich-text-body></ac:structured-macro>',
    '<table><tr><th>Field</th><th>Rule</th></tr><tr><td>price</td><td>&gt; 0</td></tr></table>',
    '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">json</ac:parameter><ac:plain-text-body><![CDATA[{"ok":true}]]></ac:plain-text-body></ac:structured-macro>'
  ].join('');
  const rValid = runN8nNode('scripts/n8n-nodes/ba/confluence-clean-payload.js', {
    inputItems: [{
      id: '12345',
      title: 'Đặc tả KRX',
      space: { key: 'FIN' },
      version: { number: 3, by: { displayName: 'BA Team' } },
      body: { storage: { value: xhtml } }
    }]
  });
  assert.equal(rValid[0].json.isError, false);
  assert.equal(rValid[0].json.title, 'Đặc tả KRX');
  assert.match(rValid[0].json.markdownContent, /## Mục tiêu & Phạm vi/);
  assert.match(rValid[0].json.markdownContent, /> \[!WARNING\]\n> Chỉ áp dụng UAT/);
  assert.match(rValid[0].json.markdownContent, /\| Field \| Rule \|\n\| --- \| --- \|\n\| price \| > 0 \|/);
  assert.match(rValid[0].json.markdownContent, /```json\n\{"ok":true\}\n```/);
});

// 4. jira-my-tasks-delta.js & jira-my-tasks-slack.js
test('jira-my-tasks-delta + slack: 0 delta qua webhook trả _noDelta (không treo), Slack bỏ qua; schedule trả []', (t) => {
  const tmp = makeTempDir(t, 'wave3-mytasks-');

  // 4a. Webhook 0 delta
  const deltaWebhook = runN8nNode('scripts/n8n-nodes/atlassian/jira-my-tasks-delta.js', {
    inputItems: [{ issues: [] }],
    nodesMap: { 'Prepare My Tasks Query': { _triggerSource: 'webhook', myEmail: 'qa@example.com' } },
    env: { AGENT_WORKSPACE_DIR: tmp }
  });
  assert.equal(deltaWebhook.length, 1);
  assert.equal(deltaWebhook[0].json._noDelta, true);
  assert.equal(deltaWebhook[0].json.polled, true);
  assert.equal(deltaWebhook[0].json.count, 0);
  assert.equal(deltaWebhook[0].json.httpStatus, 200);

  // 4b. Slack builder skips _noDelta cleanly
  const slackOut = runN8nNode('scripts/n8n-nodes/atlassian/jira-my-tasks-slack.js', {
    inputItems: deltaWebhook,
    env: { ATLASSIAN_BASE_URL: 'https://example.atlassian.net', N8N_WEBHOOK_SECRET: 'sec' }
  });
  assert.deepEqual(slackOut, []);

  // 4c. Schedule 0 delta returns []
  const deltaSchedule = runN8nNode('scripts/n8n-nodes/atlassian/jira-my-tasks-delta.js', {
    inputItems: [{ issues: [] }],
    nodesMap: { 'Prepare My Tasks Query': { _triggerSource: 'schedule', myEmail: 'qa@example.com' } },
    env: { AGENT_WORKSPACE_DIR: tmp }
  });
  assert.deepEqual(deltaSchedule, []);
});

// 5. sm-prepare-issues.js & n8n workflow topology (short-circuit + 100% httpRequest timeout)
test('sm-prepare-issues.js & n8n workflows: short-circuit no-active-sprint và 100% httpRequest có timeout', () => {
  const noSprint = runN8nNode('scripts/n8n-nodes/sm/sm-prepare-issues.js', {
    inputItems: [{ values: [] }],
    nodesMap: { 'Prepare Standup Request': { baseUrl: 'https://example.atlassian.net', boardId: 61, _triggerSource: 'webhook' } }
  });
  assert.equal(noSprint[0].json.isError, true);
  assert.equal(noSprint[0].json.totalIssues, 0);

  // Kiểm tra topology IF node trong sm-daily-standup-cron.json
  const smWf = JSON.parse(fs.readFileSync(path.join(projectRoot, 'n8n-workflows/ops/sm-daily-standup-cron.json'), 'utf8'));
  const ifNode = smWf.nodes.find((n) => n.name === 'Check Sprint Issues Prep Error');
  assert.ok(ifNode, 'Phải có IF node Check Sprint Issues Prep Error');
  assert.equal(smWf.connections['Prepare Sprint Issues Request']?.main?.[0]?.[0]?.node, 'Check Sprint Issues Prep Error');
  assert.equal(smWf.connections['Check Sprint Issues Prep Error']?.main?.[0]?.[0]?.node, 'Analyze Velocity & Blockers');
  assert.equal(smWf.connections['Check Sprint Issues Prep Error']?.main?.[1]?.[0]?.node, 'Query Board 61 Sprint Issues');

  // Quét toàn bộ workflow JSON: 100% httpRequest phải có options.timeout > 0
  const wfDir = path.join(projectRoot, 'n8n-workflows');
  const wfFiles = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.json')) wfFiles.push(full);
    }
  }
  walk(wfDir);
  assert.ok(wfFiles.length >= 17, `Dự kiến >= 17 workflow JSON, thực tế ${wfFiles.length}`);

  let httpNodeCount = 0;
  for (const wfFile of wfFiles) {
    const wf = JSON.parse(fs.readFileSync(wfFile, 'utf8'));
    for (const node of wf.nodes || []) {
      if (node.type === 'n8n-nodes-base.httpRequest') {
        httpNodeCount++;
        const timeout = node.parameters?.options?.timeout;
        assert.equal(
          typeof timeout === 'number' && timeout > 0,
          true,
          `httpRequest "${node.name}" trong ${path.relative(projectRoot, wfFile)} thiếu options.timeout > 0`
        );
      }
    }
  }
  assert.ok(httpNodeCount >= 12, `Dự kiến >= 12 httpRequest nodes, thực tế ${httpNodeCount}`);
});

// 6. SQLite pooling, PRAGMA busy_timeout/foreign_keys & ON DELETE CASCADE
test('SQLite pooling, PRAGMA busy_timeout=5000, foreign_keys=ON & ON DELETE CASCADE', (t) => {
  const tmp = makeTempDir(t, 'wave3-sqlite-');
  const dbPath = path.join(tmp, 'support.sqlite');
  const memDbPath = path.join(tmp, 'memory.db');
  t.after(() => {
    closeSupportDb(dbPath);
    closeAllSupportDbs();
  });

  // 6a. Support DB pool reuses connection + PRAGMAs set
  const ref1 = withSupportDb(dbPath, (db) => {
    const bt = db.prepare('PRAGMA busy_timeout').get();
    const fk = db.prepare('PRAGMA foreign_keys').get();
    assert.equal(bt.timeout ?? bt.busy_timeout, 5000);
    assert.equal(fk.foreign_keys, 1);
    return db;
  });
  const ref2 = withSupportDb(dbPath, (db) => db);
  assert.equal(ref1, ref2, 'withSupportDb phải tái sử dụng cùng kết nối trong pool');

  // 6b. ON DELETE CASCADE on kb_documents -> kb_chunks
  const ins = upsertKbDocument(dbPath, {
    sourceType: 'manual',
    sourceId: 'doc-cascade-1',
    title: 'Test Cascade',
    chunks: ['Chunk 1 content', 'Chunk 2 content']
  });
  assert.equal(ins.skipped, false);
  assert.equal(ins.chunkCount, 2);

  withKbDb(dbPath, (db) => {
    const before = db.prepare('SELECT COUNT(*) AS c FROM kb_chunks WHERE doc_id = ?').get(ins.docId).c;
    assert.equal(before, 2);
    db.prepare('DELETE FROM kb_documents WHERE id = ?').run(ins.docId);
    const after = db.prepare('SELECT COUNT(*) AS c FROM kb_chunks WHERE doc_id = ?').get(ins.docId).c;
    assert.equal(after, 0, 'Xóa kb_documents phải cascade xóa kb_chunks nhờ PRAGMA foreign_keys = ON');
  });

  // 6c. Inode detection: xóa file DB và tạo lại ở cùng đường dẫn phải tự mở handle mới
  fs.rmSync(dbPath, { force: true });
  fs.rmSync(`${dbPath}-wal`, { force: true });
  fs.rmSync(`${dbPath}-shm`, { force: true });
  const ref3 = withSupportDb(dbPath, (db) => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='support_tickets'").all();
    assert.equal(tables.length, 1);
    return db;
  });
  assert.notEqual(ref3, ref1, 'Sau khi xóa & tạo lại file DB, pool phải phát hiện inode đổi và mở handle mới');

  // 6d. memory-store.js PRAGMAs
  const memDb = openMemoryDb(memDbPath);
  try {
    const bt = memDb.prepare('PRAGMA busy_timeout').get();
    const fk = memDb.prepare('PRAGMA foreign_keys').get();
    assert.equal(bt.timeout ?? bt.busy_timeout, 5000);
    assert.equal(fk.foreign_keys, 1);
  } finally {
    memDb.close();
  }
});

// 7. Modular playwright-handlers barrel, host-bridge timeouts, cleanupActiveRuns (idle + active) & n8n-client dedup
test('Kiến trúc Host Bridge: barrel 6 module, HTTP server timeouts, cleanupActiveRuns & dedup callHostBridge', async (t) => {
  // Barrel exports match exact sub-module function references
  assert.equal(playwrightBarrel.resolveAgentBrowserBin, resolveAgentBrowserBin);
  assert.equal(playwrightBarrel.handleDiscoverWebLocators, handleDiscoverWebLocators);
  assert.equal(playwrightBarrel.handleAgentBrowser, handleAgentBrowser);
  assert.equal(playwrightBarrel.handleWebVitals, handleWebVitals);
  assert.equal(playwrightBarrel.handleRenderHtml, handleRenderHtml);
  assert.equal(playwrightBarrel.handleCaptureAsisDom, handleCaptureAsisDom);

  const barrelLines = fs.readFileSync(path.join(projectRoot, 'scripts/lib/host-bridge/playwright-handlers.js'), 'utf8').split('\n').length;
  assert.ok(barrelLines <= 30, `playwright-handlers.js phải là barrel gọn (<=30 dòng), hiện ${barrelLines}`);

  const tmp = makeTempDir(t, 'wave3-bridge-');
  const server = createHostBridgeServer({ rootDir: tmp, token: 'test-token' });
  assert.equal(server.requestTimeout, 15 * 60 * 1000);
  assert.equal(server.headersTimeout, 30 * 1000);
  assert.equal(server.keepAliveTimeout, 65 * 1000);

  // cleanupActiveRuns returns 0 cleanly when idle
  assert.equal(await cleanupActiveRuns(), 0);

  // Real active async run ignoring SIGINT → cleanupActiveRuns kills child, deletes lock, sets CANCELLED
  const fakeBinDir = path.join(tmp, '.venv', 'bin');
  const issueKey = 'W3KILL-1';
  const testDir = path.join(tmp, 'workspace', 'issues', issueKey, 'test');
  fs.mkdirSync(fakeBinDir, { recursive: true });
  fs.mkdirSync(testDir, { recursive: true });
  const fakePytest = path.join(fakeBinDir, 'pytest');
  fs.writeFileSync(fakePytest, [
    `#!${process.execPath}`,
    "if (process.argv.includes('--help')) process.exit(0);",
    "process.on('SIGINT', () => {});",
    'setInterval(() => {}, 1000);',
    ''
  ].join('\n'), { mode: 0o755 });
  fs.writeFileSync(path.join(testDir, 'test_stub.py'), 'def test_stub(): pass\n');

  const startRes = await handleRunPytest({ issueKey, async: true }, tmp);
  assert.equal(startRes.status, 202);
  const lockPath = path.join(tmp, '.n8n-data', 'locks', `pytest-${issueKey}.lock`);
  assert.equal(fs.existsSync(lockPath), true, 'Lock file phải được tạo khi job RUNNING');
  const lockInfo = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.ok(lockInfo.pid > 0);
  assert.doesNotThrow(() => process.kill(lockInfo.pid, 0), 'Child PID phải đang chạy trước shutdown');

  // Trong lúc chạy, gọi lại phải bị 409 RUN_IN_PROGRESS
  const dupRes = await handleRunPytest({ issueKey, async: true }, tmp);
  assert.equal(dupRes.status, 409);

  // cleanupActiveRuns phải leo thang kill được child bỏ qua SIGINT, dọn lock và cập nhật CANCELLED
  const cleaned = await cleanupActiveRuns({ sigtermDelayMs: 150, sigkillDelayMs: 350, waitAfterKillMs: 400 });
  assert.equal(cleaned, 1);
  assert.throws(() => process.kill(lockInfo.pid, 0), /ESRCH/, 'Child PID phải đã chết sau cleanupActiveRuns');
  assert.equal(fs.existsSync(lockPath), false, 'Lock file phải được xóa sạch sau cleanupActiveRuns');
  const statusJson = JSON.parse(fs.readFileSync(path.join(testDir, 'result', 'run-status.json'), 'utf8'));
  assert.equal(statusJson.status, 'CANCELLED');
  assert.equal(statusJson.verdict, 'CANCELLED');

  // n8n-client callHostBridge delegates to callHostBridgeHttp without duplicate http.request
  const n8nClientSrc = fs.readFileSync(path.join(projectRoot, 'scripts/lib/n8n-client.js'), 'utf8');
  assert.match(n8nClientSrc, /export async function callHostBridge[\s\S]{0,220}callHostBridgeHttp\(/);
});

// 8. Pillar B validators (--check, --strict, package.json + top-level & plugins[] drift), redactSensitiveText parity & docker-compose/repo-sync
test('Validators --check/--strict, validate-versions top+plugins[], redactSensitiveText parity & docker-compose/repo-sync', async (t) => {
  for (const scriptArgs of [
    ['scripts/setup/build-commands.js', '--check'],
    ['scripts/setup/build-codex-metadata.js', '--check'],
    ['scripts/validators/validate-skill-tokens.js', '--strict']
  ]) {
    const r = spawnSync(process.execPath, scriptArgs, { cwd: projectRoot, encoding: 'utf8' });
    assert.equal(r.status, 0, `${scriptArgs.join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  }

  // validate-versions checks package.json, plugins[1], và cả manifest có đồng thời top-level version + plugins[]
  assert.equal(MANIFEST_PATHS.includes('package.json'), true);
  const tmp = makeTempDir(t, 'wave3-ver-');
  fs.mkdirSync(path.join(tmp, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '2.0.0' }));
  fs.writeFileSync(path.join(tmp, '.claude-plugin/marketplace.json'), JSON.stringify({
    version: '2.0.0',
    plugins: [
      { name: 'p0', version: '2.0.0' },
      { name: 'p1', version: '1.9.9' }
    ]
  }));
  const found = collectVersions(['package.json', '.claude-plugin/marketplace.json'], tmp);
  assert.equal(found.length, 4);
  assert.equal(found[2].path, '.claude-plugin/marketplace.json#plugins[0]');
  assert.equal(found[3].path, '.claude-plugin/marketplace.json#plugins[1]');
  const driftErr = checkVersionConsistency(found);
  assert.ok(driftErr && driftErr.includes('#plugins[1]'), 'Phải phát hiện lệch version ở plugins[1] kể cả khi có top-level version');

  // redactSensitiveText mở rộng + parity 100% + idempotence 3 lượt (không sinh [REDACTED]])
  const exactCases = [
    ['glpat-AbCdEf1234567890', '[REDACTED_TOKEN]'],
    ['xapp-1-A0123456789012', '[REDACTED_TOKEN]'],
    ['AKIAIOSFODNN7EXAMPLE', '[REDACTED_AWS_KEY]'],
    ['sk-ant-api03-1234567890abcdef', '[REDACTED_TOKEN]'],
    ['sk-proj-1234567890abcdef', '[REDACTED_TOKEN]'],
    ['DASHBOARD_PASSWORD=MyDashSecret123', 'DASHBOARD_PASSWORD=[REDACTED]'],
    ['DASHBOARD_PASSWORD="my secret pass"', 'DASHBOARD_PASSWORD="[REDACTED]"'],
    ["TRADING_UAT_PASSWORD='ab cd ef'", "TRADING_UAT_PASSWORD='[REDACTED]'"],
    ['trading_uat_password = abc def', 'trading_uat_password = [REDACTED]'],
    ['password=abc def', 'password=[REDACTED]'],
    ['secret=abc def', 'secret=[REDACTED]'],
    ['password=abc]def', 'password=[REDACTED]'],
    ['log: password=abc]def ok', 'log: password=[REDACTED]'],
    ['(password=abc)', '(password=[REDACTED])'],
    ['[password=abc]', '[password=[REDACTED]]'],
    ['password=[REDACTED])', 'password=[REDACTED])'],
    ['ATLASSIAN_API_TOKEN=MyAtlassianTok789', 'ATLASSIAN_API_TOKEN=[REDACTED]'],
    ['ATLASSIAN_AUTH_HEADER=Basic dXNlcjpwYXNz', 'ATLASSIAN_AUTH_HEADER=Basic [REDACTED]'],
    ['ATLASSIAN_AUTH_HEADER="Basic dXNlcjI6cGFzczI="', 'ATLASSIAN_AUTH_HEADER="[REDACTED]"'],
    ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: Basic [REDACTED]'],
    ['Authorization: Basic dXNlcjpwYXNz&x=1', 'Authorization: Basic [REDACTED]&x=1'],
    ['Authorization: Basic [REDACTED]&x=1', 'Authorization: Basic [REDACTED]&x=1'],
    ['N8N_WEBHOOK_SECRET=abc def', 'N8N_WEBHOOK_SECRET=[REDACTED]'],
    ['# N8N_WEBHOOK_SECRET=abc def', '# N8N_WEBHOOK_SECRET=[REDACTED]'],
    ['PASSWORD=a', 'PASSWORD=[REDACTED]'],
    ['password=a', 'password=[REDACTED]'],
    ['password=abc', 'password=[REDACTED]'],
    ['token=abc', 'token=[REDACTED]'],
    ['api_key=abc', 'api_key=[REDACTED]'],
    ['METABASE_UAT_API_TOKEN=MyMetaTok345', 'METABASE_UAT_API_TOKEN=[REDACTED]'],
    ['{"password": "my \\"secret\\" pass", "user": "alice"}', '{"password": "[REDACTED]", "user": "alice"}'],
    ['{"password": "my short pwd", "user": "alice"}', '{"password": "[REDACTED]", "user": "alice"}'],
    ['N8N_WEBHOOK_SECRET=\nSAFE_VAR=hello', 'N8N_WEBHOOK_SECRET=\nSAFE_VAR=hello'],
    // Hồi quy: giá trị inline có khoảng trắng + giữ delimiter ngoài cùng + marker đã che không bị nhân đôi
    ['log: password=abc def', 'log: password=[REDACTED]'],
    ['password: abc def', 'password: [REDACTED]'],
    ['// PASSWORD=abc def', '// PASSWORD=[REDACTED]'],
    ['[DEBUG] token=abc def ghi', '[DEBUG] token=[REDACTED]'],
    ['log: password=abc def&x=1', 'log: password=[REDACTED]&x=1'],
    ['log: password=abc def; next=ok', 'log: password=[REDACTED]; next=ok'],
    ['log: password=abc def, next=ok', 'log: password=[REDACTED], next=ok'],
    ['log: password=abc def)', 'log: password=[REDACTED])'],
    ['log: password=abc def]', 'log: password=[REDACTED]]'],
    ['log: password=Bearer abc def', 'log: password=[REDACTED]'],
    ['log: password=[REDACTED])', 'log: password=[REDACTED])'],
    ['log: password=[REDACTED]foo', 'log: password=[REDACTED]'],
    ['password: [REDACTED]', 'password: [REDACTED]'],
    ['password: [REDACTED])', 'password: [REDACTED])'],
    ['log: password= [REDACTED]', 'log: password= [REDACTED]'],
    // Hồi quy: header/Bearer marker có suffix hoặc token chứa ']' không sinh [REDACTED]] hay lộ suffix
    ['Authorization: Basic [REDACTED]foo', 'Authorization: Basic [REDACTED]'],
    ['Authorization: Basic [REDACTED])', 'Authorization: Basic [REDACTED])'],
    ['ATLASSIAN_AUTH_HEADER=Basic [REDACTED]_x', 'ATLASSIAN_AUTH_HEADER=Basic [REDACTED]'],
    ['Authorization: Basic abc]def', 'Authorization: Basic [REDACTED]'],
    ['Authorization: Bearer abc]def', 'Authorization: Bearer [REDACTED]'],
    ['Bearer abcdefghijklmnop]def', 'Bearer [REDACTED]'],
    ['Bearer abcdefghijklmnop)', 'Bearer [REDACTED])']
  ];
  for (const [label, fn] of [
    ['redact-secrets.js', redactSensitiveText],
    ['report-formatter.cjs', reportFormatterCjs.redactSensitiveText]
  ]) {
    for (const [input, expected] of exactCases) {
      const pass1 = fn(input);
      assert.equal(pass1, expected, `[${label}] Pass 1 sai cho "${input}": nhận "${pass1}", kỳ vọng "${expected}"`);
      const pass2 = fn(pass1);
      const pass3 = fn(pass2);
      assert.equal(pass2, pass1, `[${label}] Không idempotent ở pass 2 cho "${input}" (ra "${pass2}")`);
      assert.equal(pass3, pass1, `[${label}] Không idempotent ở pass 3 cho "${input}" (ra "${pass3}")`);
    }
  }

  // docker-compose.yml healthchecks thật + runtime kiểm chứng bootstrapSupportGateway reset health.json sau crash
  const compose = fs.readFileSync(path.join(projectRoot, 'docker-compose.yml'), 'utf8');
  assert.equal(compose.includes('./.n8n-errors.log:/workspace/.n8n-errors.log'), false);
  const hcMatches = compose.match(/^\s{4}healthcheck:/gm) || [];
  assert.equal(hcMatches.length, 2, 'Cả 2 service (n8n và discord-support-bot) phải có healthcheck');
  assert.equal(compose.includes("node -e 'process.exit(0)'"), false, 'Healthcheck Discord bot không được là no-op');
  assert.match(compose, /\/app\/\.discord-data\/health\.json/);
  assert.match(compose, /127\.0\.0\.1:\$\$\{N8N_PORT:-5678\}\/healthz/);

  const healthFile = path.join(tmp, 'health.json');
  // Giả lập crash để lại health.json cũ ok:true → bootstrapSupportGateway phải reset false TRƯỚC gateway.start()
  writeBotHealthFile(healthFile, true, 1234);
  assert.equal(isBotHealthFileFresh(healthFile, 120000), true);
  let freshDuringStart = null;
  let capturedOnReady = null;
  const silentLogger = { log() {}, warn() {} };
  const boot = bootstrapSupportGateway({
    cfg: {
      dbPath: path.join(tmp, 'support.db'),
      discord: { botToken: 'tok', forumChannelId: '1', helpChannelId: '2', staffRoleIds: new Set(['r']), staffUserIds: new Set() },
      catchup: { enabled: false }
    },
    handler: { setBotUserId() {}, handleDispatch: async () => {} },
    scheduler: { start() {}, stop() {} },
    healthPath: healthFile,
    logger: silentLogger,
    createGateway: ({ onReady }) => {
      capturedOnReady = onReady;
      return {
        isHealthy: () => true,
        start: () => { freshDuringStart = isBotHealthFileFresh(healthFile, 120000); },
        stop: () => {}
      };
    }
  });
  assert.equal(freshDuringStart, false, 'bootstrapSupportGateway phải reset health.json sang false trước khi gateway.start()');
  capturedOnReady({ user: { id: 'bot1', username: 'Bot' } });
  assert.equal(isBotHealthFileFresh(healthFile, 120000), true, 'Sau onReady health.json phải chuyển sang healthy');
  await boot.shutdown({ exit: false });
  assert.equal(isBotHealthFileFresh(healthFile, 120000), false, 'Sau shutdown health.json phải chuyển sang unhealthy');

  // Expired timestamp > 120s
  fs.writeFileSync(healthFile, JSON.stringify({ ok: true, connected: true, ts: Date.now() - 180000 }), 'utf8');
  assert.equal(isBotHealthFileFresh(healthFile, 120000), false);
  // Kiểm tra runtime DiscordGatewayClient.isHealthy()
  const fakeWs = { readyState: 1 };
  const gw = new DiscordGatewayClient({ botToken: 'tok', WebSocketImpl: { OPEN: 1 } });
  assert.equal(gw.isHealthy(), false);
  gw.ws = fakeWs;
  gw.heartbeatAcked = true;
  assert.equal(gw.isHealthy(), true);
  gw.heartbeatAcked = false;
  assert.equal(gw.isHealthy(), false);
  gw.heartbeatAcked = true;
  gw.stopped = true;
  assert.equal(gw.isHealthy(), false);

  // repo-sync.js runtime: kiểm chứng resolveGitTimeouts + thứ tự nạp .env thật (kể cả khi PROJECT_SCAN_DIRS đã đặt sẵn)
  assert.deepEqual(resolveGitTimeouts({}), { gitTimeoutMs: 60000, netTimeoutMs: 180000 });
  assert.deepEqual(
    resolveGitTimeouts({ REPO_SYNC_GIT_TIMEOUT_MS: '45000', REPO_SYNC_NET_TIMEOUT_MS: '240000' }),
    { gitTimeoutMs: 45000, netTimeoutMs: 240000 }
  );
  assert.deepEqual(
    resolveGitTimeouts({ REPO_SYNC_GIT_TIMEOUT_MS: '100', REPO_SYNC_NET_TIMEOUT_MS: '500' }),
    { gitTimeoutMs: 5000, netTimeoutMs: 15000 }
  );
  const syncSandbox = path.join(tmp, 'repo-sync-env-sandbox');
  fs.mkdirSync(path.join(syncSandbox, 'scripts', 'sync'), { recursive: true });
  fs.writeFileSync(path.join(syncSandbox, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.symlinkSync(path.join(projectRoot, 'node_modules'), path.join(syncSandbox, 'node_modules'));
  fs.copyFileSync(path.join(projectRoot, 'scripts', 'sync', 'repo-sync.js'), path.join(syncSandbox, 'scripts', 'sync', 'repo-sync.js'));
  fs.writeFileSync(path.join(syncSandbox, '.env'), 'REPO_SYNC_GIT_TIMEOUT_MS=12345\nREPO_SYNC_NET_TIMEOUT_MS=234567\n');
  const envProbe = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import { resolveGitTimeouts } from './scripts/sync/repo-sync.js'; console.log(JSON.stringify(resolveGitTimeouts(process.env)));"],
    {
      cwd: syncSandbox,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, PROJECT_SCAN_DIRS: '/already-set' }
    }
  );
  assert.equal(envProbe.status, 0, `Probe .env repo-sync lỗi:\n${envProbe.stderr}`);
  assert.deepEqual(JSON.parse(envProbe.stdout.trim()), { gitTimeoutMs: 12345, netTimeoutMs: 234567 });
});

// 9. Python QA assets runtime smoke check via .venv/bin/pytest (hoặc fallback pytest trên PATH)
test('Python QA assets runtime: session scope fixtures_api, _w3c_swipe W3C actions & mobile_app_pom connectivity', (t) => {
  const venvPytest = path.join(projectRoot, '.venv', 'bin', 'pytest');
  let pyRunner = null;
  if (fs.existsSync(venvPytest)) {
    pyRunner = { bin: venvPytest, prefix: [] };
  } else {
    const probe = spawnSync('pytest', ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) pyRunner = { bin: 'pytest', prefix: [] };
  }
  if (!pyRunner) {
    t.skip('Chưa có .venv/bin/pytest hoặc pytest trên PATH');
    return;
  }

  const tmpPy = makeTempDir(t, 'wave3-py-');
  const testDir = path.join(tmpPy, 'test');
  fs.mkdirSync(testDir, { recursive: true });
  for (const [src, dst] of [
    ['plugins/qa/skills/qa-auto-design/assets/conftest_core.py', 'conftest.py'],
    ['plugins/qa/skills/qa-auto-design/assets/fixtures_api.py', 'fixtures_api.py'],
    ['plugins/qa/skills/qa-auto-design/assets/fixtures_mobile.py', 'fixtures_mobile.py'],
    ['plugins/qa/skills/qa-auto-design/assets/mobile_app_pom.py', 'mobile_app_pom.py']
  ]) {
    fs.copyFileSync(path.join(projectRoot, src), path.join(testDir, dst));
  }

  // Append pytest_plugins in conftest.py to load fixtures_api & fixtures_mobile without ScopeMismatch
  fs.appendFileSync(path.join(testDir, 'conftest.py'), '\npytest_plugins = ["fixtures_api", "fixtures_mobile"]\n', 'utf8');

  fs.writeFileSync(path.join(testDir, 'test_wave3_runtime.py'), [
    'import sys',
    'import types',
    'import fixtures_mobile',
    '',
    'def test_ors_admin_client_session_scope(ors_admin_client, session_log_collector):',
    '    assert ors_admin_client.collector is session_log_collector',
    '',
    'def test_w3c_swipe_actions_no_pause():',
    '    recorded = []',
    '    class FakeInteraction:',
    '        POINTER_TOUCH = "touch"',
    '    class FakePointerInput:',
    '        def __init__(self, kind, name):',
    '            recorded.append(("init_pointer", kind, name))',
    '        def create_pointer_move(self, **kw):',
    '            recorded.append(("move_start", kw))',
    '    class FakePointerAction:',
    '        def pointer_down(self): recorded.append(("down",))',
    '        def move_to_location(self, x, y): recorded.append(("move_to", x, y))',
    '        def release(self): recorded.append(("release",))',
    '        def pause(self, *a, **kw): raise AssertionError("pause must not be called")',
    '    class FakeActionBuilder:',
    '        def __init__(self, driver, mouse=None, duration=None):',
    '            recorded.append(("builder", duration))',
    '            self.pointer_action = FakePointerAction()',
    '        def perform(self): recorded.append(("perform",))',
    '    mod_inter = types.ModuleType("selenium.webdriver.common.actions.interaction")',
    '    mod_inter.POINTER_TOUCH = "touch"',
    '    mod_actions = types.ModuleType("selenium.webdriver.common.actions")',
    '    mod_actions.interaction = mod_inter',
    '    mod_ab = types.ModuleType("selenium.webdriver.common.actions.action_builder")',
    '    mod_ab.ActionBuilder = FakeActionBuilder',
    '    mod_pi = types.ModuleType("selenium.webdriver.common.actions.pointer_input")',
    '    mod_pi.PointerInput = FakePointerInput',
    '    stubs = {',
    '        "selenium": types.ModuleType("selenium"),',
    '        "selenium.webdriver": types.ModuleType("selenium.webdriver"),',
    '        "selenium.webdriver.common": types.ModuleType("selenium.webdriver.common"),',
    '        "selenium.webdriver.common.actions": mod_actions,',
    '        "selenium.webdriver.common.actions.interaction": mod_inter,',
    '        "selenium.webdriver.common.actions.action_builder": mod_ab,',
    '        "selenium.webdriver.common.actions.pointer_input": mod_pi,',
    '    }',
    '    prev = {k: sys.modules.get(k) for k in stubs}',
    '    sys.modules.update(stubs)',
    '    try:',
    '        fixtures_mobile._w3c_swipe(object(), 100, 200, 100, 600, duration_ms=750)',
    '    finally:',
    '        for k, v in prev.items():',
    '            if v is None: sys.modules.pop(k, None)',
    '            else: sys.modules[k] = v',
    '    assert ("builder", 750) in recorded',
    '    assert ("move_start", {"duration": 0, "x": 100, "y": 200, "origin": "viewport"}) in recorded',
    '    assert ("down",) in recorded and ("move_to", 100, 600) in recorded and ("release",) in recorded and ("perform",) in recorded',
    '',
    'def test_mobile_pom_connectivity_helpers():',
    '    if "playwright.sync_api" not in sys.modules:',
    '        try:',
    '            import playwright.sync_api',
    '        except Exception:',
    '            pw = types.ModuleType("playwright")',
    '            pw_sync = types.ModuleType("playwright.sync_api")',
    '            pw_sync.Page = object; pw_sync.Browser = object; pw_sync.expect = lambda x: x',
    '            sys.modules["playwright"] = pw',
    '            sys.modules["playwright.sync_api"] = pw_sync',
    '    import mobile_app_pom',
    '    class GoodDriver:',
    '        def execute_script(self, cmd, *a): return {"wifi": True, "data": False, "airplaneMode": False}',
    '    class PartialDriver:',
    '        def execute_script(self, cmd, *a): return {"wifi": True}',
    '    assert mobile_app_pom._snapshot_device_connectivity(GoodDriver()) == {"wifi": True, "data": False, "airplaneMode": False}',
    '    assert mobile_app_pom._snapshot_device_connectivity(PartialDriver()) is None',
    '    assert mobile_app_pom._is_unsupported_connectivity_error(RuntimeError("Unknown command: mobile: setConnectivity")) is True',
    '    assert mobile_app_pom._is_unsupported_connectivity_error(RuntimeError("socket reset mid-call")) is False',
    ''
  ].join('\n'));

  const run = spawnSync(pyRunner.bin, [...pyRunner.prefix, path.join(testDir, 'test_wave3_runtime.py'), '-q', '--tb=short'], {
    cwd: tmpPy,
    encoding: 'utf8'
  });
  assert.equal(run.status, 0, `Python runtime check failed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /3 passed/);
});
