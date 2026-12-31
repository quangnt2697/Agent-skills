import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanUnifiedDiff } from '../validators/check-silencing-guard.js';
import { validateRefinedSpec } from '../validators/validate-ba-refine.js';
import { loadEnv } from '../lib/db-client.js';
import { buildPlistContent, checkAndCatchUpStandup, hasStandupBeenSentToday } from '../setup/n8n-autostart.js';
import { handleAgentBrowser, handleRenderHtml } from '../lib/host-bridge/playwright-handlers.js';
import { handleRunCancel, handleRunStatus } from '../lib/host-bridge/pytest-runner.js';

const require = createRequire(import.meta.url);
const { sanitizeHarObject } = require('../lib/qa/report-formatter.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

function makeTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ---------------------------------------------------------------------------
// Validators & QA scripts
// ---------------------------------------------------------------------------

test('wave2: check-silencing-guard không bị bypass bởi utf-8/sha-256, vẫn nhận issue key thật', () => {
  const bypass = scanUnifiedDiff([
    '+++ b/tests/test_encoding.py',
    '@@ -1,1 +1,2 @@',
    '+@pytest.mark.skip  # kiểm tra utf-8 và sha-256'
  ].join('\n'));
  assert.equal(bypass.status, 'fail');
  assert.equal(bypass.findings[0].category, 'test-skip');

  const justified = scanUnifiedDiff([
    '+++ b/tests/test_encoding.py',
    '@@ -1,1 +1,2 @@',
    '+@pytest.mark.skip  # TODO(G3PTP-123): chờ fix bug môi trường'
  ].join('\n'));
  assert.equal(justified.status, 'pass');
});

test('wave2: validate-ba-refine kiểm tra mọi khối gherkin và SQL INSERT/UPDATE/DELETE', () => {
  const tmp = makeTmp('ba-refine-w2-');
  try {
    const base = `## 🧩 User Story
**As a** Nhà đầu tư
**I want** đặt lệnh nhanh
**So that** không lỡ cơ hội

## 💼 Business Context
- **Vấn đề (Problem):** Luồng đặt lệnh chậm.
- **Mục tiêu (Goal):** Giảm thời gian thao tác.
- **Tính cấp thiết (Urgency):** Mùa cao điểm thanh khoản.
- **Phạm vi (Scope):** Màn hình đặt lệnh.

## ✅ Acceptance Criteria
\`\`\`gherkin
Feature: Đặt lệnh nhanh
  Scenario: Happy - Đặt lệnh thành công
    Given Nhà đầu tư nhập lệnh hợp lệ
    When hệ thống xác nhận lệnh
    Then lệnh được ghi nhận
\`\`\`

## 🎨 UI Design / Mockup
N/A

## ☀️ Success Criteria & Tracking
| Metric | Current | Target |
|---|---|---|
| Time | 3s | 1s |
`;

    const badSecondBlock = path.join(tmp, 'bad-second.md');
    fs.writeFileSync(badSecondBlock, `${base}
## Ghi chú thêm
\`\`\`gherkin
Feature: Luồng khác
  @negative
  Scenario: Lỗi thêm
    Given dữ liệu sai
    When gửi lệnh
    Then báo lỗi
\`\`\`
`, 'utf8');
    const valBlock = validateRefinedSpec(badSecondBlock);
    assert.equal(valBlock.valid, false);
    assert.ok(valBlock.errors.some((e) => e.includes('[GATE-AC-01]')));

    for (const sql of [
      'SELECT id, name FROM users WHERE id = 1;',
      'SELECT * FROM orders;',
      'INSERT INTO users (id, name) VALUES (1, \'a\');',
      'UPDATE orders SET status = \'DONE\' WHERE id = 1;',
      'DELETE FROM orders WHERE id = 1;'
    ]) {
      const p = path.join(tmp, 'sql.md');
      fs.writeFileSync(p, `${base}\n- Ghi chú kỹ thuật: ${sql}\n`, 'utf8');
      const val = validateRefinedSpec(p);
      assert.equal(val.valid, false, `Phải bắt SQL: ${sql}`);
      assert.ok(val.errors.some((e) => e.includes('Câu lệnh SQL')), `Thiếu lỗi SQL cho: ${sql}`);
    }

    const prose = path.join(tmp, 'prose.md');
    fs.writeFileSync(prose, base
      .replace('**I want** đặt lệnh nhanh', '**I want** select order nhanh')
      .replace('Luồng đặt lệnh chậm.', 'Migrate from màn hình cũ sang luồng mới.') + '\n', 'utf8');
    const proseVal = validateRefinedSpec(prose);
    assert.ok(!proseVal.errors.some((e) => e.includes('Câu lệnh SQL')), `False-positive SQL: ${JSON.stringify(proseVal.errors)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: qa-validate báo lỗi khi --checklist/--tracking-plan thiếu file, bắt Feature và cộng gộp coverage toàn thư mục', () => {
  const tmp = makeTmp('qa-validate-w2-');
  const script = path.join(ROOT, 'scripts/qa/qa-validate.js');
  const runJson = (args) => {
    const res = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    const json = JSON.parse(res.stdout);
    return { status: res.status, json };
  };

  try {
    const feature = path.join(tmp, 'a.feature');
    fs.writeFileSync(feature, '@feature\nFeature: A\n  @happy-path @AC-1.1\n  Scenario: happy\n    Given order valid\n    Then ok\n', 'utf8');

    const missingChecklist = runJson(['--checklist', path.join(tmp, 'missing.md'), feature]);
    assert.equal(missingChecklist.status, 1);
    assert.ok(missingChecklist.json.failures.some((f) => f.rule === 'checklist-missing'));

    const missingTracking = runJson(['--tracking-plan', path.join(tmp, 'missing.json'), feature]);
    assert.equal(missingTracking.status, 1);
    assert.ok(missingTracking.json.failures.some((f) => f.rule === 'tracking-plan-missing'));

    const noFeature = path.join(tmp, 'no-feature.feature');
    fs.writeFileSync(noFeature, '@feature\n  @happy-path @CL-001\n  Scenario: missing header\n    Given x\n    Then y\n', 'utf8');
    const checklist = path.join(tmp, 'checklist.md');
    fs.writeFileSync(checklist, '- [P0] AC-1.1 Test\n', 'utf8');
    const noFeatureRes = runJson(['--checklist', checklist, noFeature]);
    assert.equal(noFeatureRes.status, 1);
    assert.ok(noFeatureRes.json.failures.some((f) => f.rule === 'single-feature'));

    const dir = path.join(tmp, 'features');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'one.feature'), [
      '@feature',
      'Feature: One',
      '  # [DATA-ASSUMED]',
      '  @happy-path @AC-1.1',
      '  Scenario: happy',
      '    Given order valid',
      '    Then ok',
      '  @negative @AC-1.1',
      '  Scenario: negative',
      '    Given order invalid',
      '    Then reject'
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(dir, 'two.feature'), [
      '@feature',
      'Feature: Two',
      '  # [DATA-ASSUMED]',
      '  @boundary @AC-1.1',
      '  Scenario: boundary',
      '    Given order at max limit',
      '    Then ok'
    ].join('\n'), 'utf8');
    const agg = runJson(['--checklist', checklist, dir]);
    assert.equal(agg.status, 0, JSON.stringify(agg.json));
    assert.equal(agg.json.failures.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: qa-lint quét cả fixtures/services/pages và bắt asyncio.sleep/assert ngoài test', async () => {
  const { lintQaIssue } = await import('../qa/qa-lint.js');
  const tmp = makeTmp('qa-lint-w2-');
  try {
    const base = path.join(tmp, 'workspace/issues/LINT-9/test');
    fs.mkdirSync(path.join(base, 'steps'), { recursive: true });
    fs.mkdirSync(path.join(base, 'fixtures'), { recursive: true });
    fs.writeFileSync(path.join(base, 'LINT-9.feature'), 'Feature: Lint\n', 'utf8');
    fs.writeFileSync(path.join(base, 'steps/test_ok.py'), 'def test_ok():\n    assert True\n', 'utf8');
    fs.writeFileSync(path.join(base, 'fixtures/fixtures_bad.py'), 'import asyncio\nasync def wait():\n    await asyncio.sleep(1)\n    assert (1 == 1)\n', 'utf8');

    const res = lintQaIssue('LINT-9', { rootDir: tmp });
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes('fixtures_bad.py') && e.includes('cấm sleep')));
    assert.ok(res.errors.some((e) => e.includes('fixtures_bad.py') && e.includes('assert ngoài tầng test')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Shell assets: jira-fetch-pdf & squash-push
// ---------------------------------------------------------------------------

test('wave2: jira-fetch-pdf load_env_file không thực thi nội dung .env và giữ literal', () => {
  const script = fs.readFileSync(path.join(ROOT, 'plugins/ba-po/skills/ba-spec/assets/jira-fetch-pdf.sh'), 'utf8');
  assert.match(script, /OUTPUT_BASE="\$\{2:-\.\/workspace\/issues\}"/);
  assert.doesNotMatch(script, /^\s*source\s+"\$\{/, 'Không dùng source .env trực tiếp');
  const curlLines = script.split('\n').filter((l) => /^\s*curl\s/.test(l));
  for (const line of curlLines) assert.match(line, /--max-time/, `curl thiếu --max-time: ${line.trim()}`);
  const fn = script.match(/^load_env_file\(\) \{[\s\S]*?^\}$/m)[0];

  const tmp = makeTmp('jira-fetch-env-');
  try {
    const pwn = path.join(tmp, 'pwned');
    const envFile = path.join(tmp, '.env');
    fs.writeFileSync(envFile, [
      'SAFE="hello world"',
      "EXPORTED='quoted value'",
      `DANGER=$(touch ${pwn})`,
      'CR_KEY=crlf\r',
      'export EXPORT_KEY=ok'
    ].join('\n'), 'utf8');
    const out = execFileSync('bash', ['-c', `${fn}\nload_env_file "$1"\nprintf 'SAFE=%s\\nEXPORTED=%s\\nDANGER=%s\\nCR_KEY=%s\\nEXPORT_KEY=%s\\n' "$SAFE" "$EXPORTED" "$DANGER" "$CR_KEY" "$EXPORT_KEY"`, '_', envFile], { encoding: 'utf8' });
    assert.match(out, /SAFE=hello world/);
    assert.match(out, /EXPORTED=quoted value/);
    assert.match(out, new RegExp(`DANGER=\\$\\(touch ${pwn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`));
    assert.match(out, /CR_KEY=crlf/);
    assert.match(out, /EXPORT_KEY=ok/);
    assert.equal(fs.existsSync(pwn), false, '.env không được thực thi lệnh touch');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: squash-push kiểm tra HTTP PATCH trước khi purge, dùng jq an toàn và refresh_xsrf không crash', () => {
  const scriptPath = path.join(ROOT, 'plugins/qa/skills/qa-squash-push/assets/squash-push.sh');
  const script = fs.readFileSync(scriptPath, 'utf8');

  assert.match(script, /call_api_status "PATCH" "\/api\/rest\/latest\/test-cases\/\$\{TC_ID\}"/);
  assert.match(script, /Cập nhật script Gherkin thất bại \(HTTP/);
  assert.match(script, /Cập nhật script Gherkin thất bại[\s\S]{0,400}call_api "DELETE" "\/api\/rest\/latest\/test-cases\/\$\{TC_ID\}"/);
  const patchIdx = script.indexOf('call_api_status "PATCH"');
  const purgeIdx = script.indexOf('purge_old_test_cases_anywhere "$ISSUE_KEY" "$SQUASH_PROJECT_ID" "$TC_ID"');
  assert.ok(patchIdx > 0 && purgeIdx > patchIdx, 'Purge phải chạy sau khi PATCH thành công');
  assert.doesNotMatch(script, /cat\s+<<\s*EOF/, 'Không build JSON bằng heredoc');
  const curlLines = script.split('\n').filter((l) => /^\s*curl\s/.test(l));
  for (const line of curlLines) assert.match(line, /--max-time/, `curl thiếu --max-time: ${line.trim()}`);

  const refreshFn = script.match(/^refresh_xsrf\(\) \{[\s\S]*?^\}$/m)[0];
  const tmp = makeTmp('squash-w2-');
  try {
    const emptyJar = path.join(tmp, 'empty.jar');
    fs.writeFileSync(emptyJar, '', 'utf8');
    const res = spawnSync('bash', ['-c', `set -euo pipefail\nCOOKIE_JAR="$1"\n${refreshFn}\nrefresh_xsrf\nprintf 'TOKEN=[%s]\\n' "\${XSRF_TOKEN:-}"`, '_', emptyJar], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /TOKEN=\[\]/);

    const cookieJar = path.join(tmp, 'cookie.jar');
    fs.writeFileSync(cookieJar, '#HttpOnly_localhost\tFALSE\t/\tFALSE\t0\tXSRF-TOKEN\ttok123\n', 'utf8');
    const res2 = spawnSync('bash', ['-c', `COOKIE_JAR="$1"\n${refreshFn}\nrefresh_xsrf\nprintf '%s' "$XSRF_TOKEN"`, '_', cookieJar], { encoding: 'utf8' });
    assert.equal(res2.status, 0);
    assert.equal(res2.stdout, 'tok123');

    const statusFn = script.match(/^call_api_status\(\) \{[\s\S]*?^\}$/m)[0];
    const res3 = spawnSync('bash', ['-c', `set -euo pipefail\n${statusFn}\ncurl() { printf '{"id":42}\\n201'; }\nSQUASH_BASE_URL=http://example.invalid\nSQUASH_API_TOKEN=t\ncall_api_status POST /test-cases '{}'\nprintf 'CODE=%s|BODY=%s' "$CALL_API_CODE" "$CALL_API_BODY"`], { encoding: 'utf8' });
    assert.equal(res3.status, 0, res3.stderr);
    assert.equal(res3.stdout, 'CODE=201|BODY={"id":42}');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: export.py trả exit code 1 khi file HTML không có SVG', () => {
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) return;
  const tmp = makeTmp('export-py-w2-');
  try {
    const html = path.join(tmp, 'no-svg.html');
    fs.writeFileSync(html, '<!doctype html><html><body><div>no svg</div></body></html>', 'utf8');
    const out = path.join(tmp, 'out.svg');
    const res = spawnSync('python3', [path.join(ROOT, 'plugins/ba-po/skills/ba-design-flowchart/assets/export.py'), html, out], { encoding: 'utf8' });
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /Export thất bại/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime / Bridge / n8n
// ---------------------------------------------------------------------------

test('wave2: db-client loadEnv hỗ trợ override khi reload token mới', () => {
  const tmp = makeTmp('db-client-w2-');
  const key = `W2_OVERRIDE_${Date.now()}`;
  try {
    const envPath = path.join(tmp, '.env');
    fs.writeFileSync(envPath, `${key}=fresh\n`, 'utf8');
    process.env[key] = 'stale';
    loadEnv(envPath);
    assert.equal(process.env[key], 'stale');
    loadEnv(envPath, { override: true });
    assert.equal(process.env[key], 'fresh');
  } finally {
    delete process.env[key];
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: security-digest-engine fail-closed khi npm audit trả error hoặc JSON hỏng', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'scripts/n8n-nodes/security/security-digest-engine.js'), 'utf8');
  const fn = new Function('$input', code);
  for (const auditOutput of [
    { error: { code: 'EJSONPARSE', message: 'npm audit failed' } },
    'not-json{'
  ]) {
    const res = fn({ first: () => ({ json: { body: { auditOutput } } }) });
    assert.equal(res[0].json.securityStatus, 'ERROR');
    assert.equal(res[0].json.isError, true);
    assert.match(res[0].json.blockReason, /npm audit/);
  }
});

test('wave2: report-formatter sanitizeHarObject redact url/postData/response content', () => {
  const har = {
    log: {
      entries: [{
        request: {
          url: 'https://example.test/api?token=supersecret&page=1',
          headers: [],
          queryString: [],
          cookies: [],
          postData: {
            text: '{"password":"MySecret123","note":"keep"}',
            params: [
              { name: 'password', value: 'PlainFormSecret' },
              { name: 'symbol', value: 'VNM' }
            ]
          }
        },
        response: {
          headers: [],
          cookies: [],
          content: { text: 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789' }
        }
      }]
    }
  };
  const sanitized = sanitizeHarObject(har);
  const entry = sanitized.log.entries[0];
  assert.doesNotMatch(entry.request.url, /supersecret/);
  assert.match(entry.request.url, /page=1/);
  assert.doesNotMatch(entry.request.postData.text, /MySecret123/);
  assert.match(entry.request.postData.text, /"note":"keep"/);
  assert.equal(entry.request.postData.params[0].value, '[REDACTED]');
  assert.equal(entry.request.postData.params[1].value, 'VNM');
  assert.doesNotMatch(entry.response.content.text, /abcdefghijklmnopqrstuvwxyz0123456789/);
  assert.match(entry.response.content.text, /\[REDACTED\]/);
});

test('wave2: n8n-autostart escape XML plist và không đánh dấu standup đã gửi khi Slack lỗi HTTP', async () => {
  const plist = buildPlistContent({
    label: 'com.test.n8n',
    rootDir: '/tmp/a&b<c>',
    logFile: '/tmp/a&b<c>/log"x".txt'
  });
  assert.match(plist, /\/tmp\/a&amp;b&lt;c&gt;/);
  assert.match(plist, /log&quot;x&quot;\.txt/);

  const tmp = makeTmp('autostart-w2-');
  const originalFetch = globalThis.fetch;
  try {
    fs.writeFileSync(path.join(tmp, '.env'), [
      'SLACK_WEBHOOK_URL=https://hooks.slack.com/services/T01ABCDEF/B02GHIJKL/realWebhook123',
      'ATLASSIAN_BASE_URL=https://acme-corp.atlassian.net',
      'ATLASSIAN_EMAIL=dev@acme-corp.com',
      'ATLASSIAN_API_TOKEN=ATATT3x_real_token',
      'N8N_BASE_URL=http://127.0.0.1:5678'
    ].join('\n'), 'utf8');
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/healthz')) return { ok: true, status: 200 };
      if (u.includes('/webhook/sm-standup')) {
        return { ok: true, status: 200, json: async () => ({ reportText: 'Daily report', slackPayload: { text: 'Daily report' } }) };
      }
      if (u.includes('hooks.slack.com')) {
        return { ok: false, status: 500, text: async () => 'slack down' };
      }
      throw new Error(`unexpected fetch ${u}`);
    };
    const monday915 = new Date('2026-11-09T02:15:00Z');
    const res = await checkAndCatchUpStandup({ rootDir: tmp, now: monday915 });
    assert.equal(res.success, false);
    assert.match(res.error, /Slack webhook trả về HTTP 500/);
    assert.equal(hasStandupBeenSentToday({
      lastSentFilePath: path.join(tmp, '.n8n-data', 'standup-last-sent.txt'),
      todayDateStr: '2026-11-09'
    }), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: pytest-runner validate issueKey ở /run-status và /run-cancel', async () => {
  const st = await handleRunStatus({ issueKey: '../etc' });
  assert.equal(st.status, 400);
  assert.equal(st.body.errorCode, 'INVALID_ISSUE_KEY');
  const cancel = await handleRunCancel({ issueKey: '../etc' });
  assert.equal(cancel.status, 400);
  assert.equal(cancel.body.errorCode, 'INVALID_ISSUE_KEY');
});

test('wave2: playwright-handlers chặn CLI flag injection, truyền "--" đúng chỗ và dịch container path', async () => {
  const tmp = makeTmp('pw-handlers-w2-');
  const oldBin = process.env.AGENT_BROWSER_BIN;
  try {
    const logFile = path.join(tmp, 'args.json');
    const fakeBin = path.join(tmp, 'fake-browser.sh');
    fs.writeFileSync(fakeBin, `#!/bin/sh\nprintf '%s\\n' "$@" > "${logFile}"\n`, { mode: 0o755 });
    process.env.AGENT_BROWSER_BIN = fakeBin;

    const badSel = await handleAgentBrowser({ action: 'snapshot', selector: '--help' }, tmp);
    assert.equal(badSel.status, 400);
    assert.match(badSel.body.error, /selector/);

    const badFilter = await handleAgentBrowser({ action: 'network', subcommand: 'requests', filter: '-x' }, tmp);
    assert.equal(badFilter.status, 400);
    assert.match(badFilter.body.error, /filter/);

    const badOrigin = await handleAgentBrowser({
      action: 'network', subcommand: 'route', url: 'https://example.com/*', allowOrigin: '--exec=evil'
    }, tmp);
    assert.equal(badOrigin.status, 400);
    assert.match(badOrigin.body.error, /allowOrigin/);

    const badResourceType = await handleAgentBrowser({
      action: 'network', subcommand: 'route', url: 'https://example.com/*', resourceType: '--injected'
    }, tmp);
    assert.equal(badResourceType.status, 400);
    assert.match(badResourceType.body.error, /resourceType/);

    const fillRes = await handleAgentBrowser({ action: 'fill', session: 's1', target: '#symbol', value: 'VNM' }, tmp);
    assert.equal(fillRes.status, 200);
    const args = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    assert.deepEqual(args, ['--session', 's1', 'fill', '--', '#symbol', 'VNM']);

    const missingHtml = await handleRenderHtml({
      kind: 'diagram',
      issueKey: 'RENDER-1',
      srcPath: '/workspace/workspace/issues/RENDER-1/spec/diagrams/missing.html',
      outPath: '/workspace/workspace/issues/RENDER-1/spec/diagrams/out.png'
    }, tmp);
    assert.equal(missingHtml.status, 404, JSON.stringify(missingHtml));
    assert.ok(missingHtml.body.error.includes(path.join(tmp, 'workspace/issues/RENDER-1/spec/diagrams/missing.html')));
  } finally {
    if (oldBin === undefined) delete process.env.AGENT_BROWSER_BIN;
    else process.env.AGENT_BROWSER_BIN = oldBin;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: export-plugin ba-po standalone có đủ shared helpers và import path tự resolve', () => {
  const outDir = makeTmp('export-ba-po-w2-');
  try {
    const res = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts/setup/export-plugin.js'),
      '--plugin', 'ba-po',
      '--output', outDir
    ], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stdout + res.stderr);

    const required = [
      'scripts/lib/jira-adf.cjs',
      'scripts/lib/n8n-client.js',
      'scripts/validators/validate-ba-refine.js',
      'scripts/workspace/clean-issue-workspace.js',
      'config/projects.json.example'
    ];
    for (const rel of required) assert.ok(fs.existsSync(path.join(outDir, rel)), `Thiếu ${rel}`);
    assert.equal(fs.existsSync(path.join(outDir, 'config/projects.json')), false, 'Không được đóng gói config/projects.json (file gitignored của máy dev)');
    const standalonePkg = JSON.parse(fs.readFileSync(path.join(outDir, 'package.json'), 'utf8'));
    assert.ok(standalonePkg.dependencies.dotenv, 'Gói standalone phải khai báo dotenv cho n8n-client.js');

    const pushSpec = fs.readFileSync(path.join(outDir, 'skills/ba-refine/assets/jira-push-spec.js'), 'utf8');
    assert.match(pushSpec, /from '\.\.\/\.\.\/\.\.\/scripts\/lib\/jira-adf\.cjs'/);
    assert.doesNotMatch(pushSpec, /\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/scripts/);
    for (const match of pushSpec.matchAll(/from '([^']+)'/g)) {
      const target = match[1];
      if (!target.startsWith('.')) continue;
      assert.ok(fs.existsSync(path.resolve(path.dirname(path.join(outDir, 'skills/ba-refine/assets/jira-push-spec.js')), target)), `Import không resolve: ${target}`);
    }

    const validator = fs.readFileSync(path.join(outDir, 'scripts/validators/validate-ba-refine.js'), 'utf8');
    assert.match(validator, /from '\.\.\/\.\.\/skills\/ba-design-mockup\/assets\/validate-mockup-fidelity\.js'/);
    assert.ok(fs.existsSync(path.join(outDir, 'skills/ba-design-mockup/assets/validate-mockup-fidelity.js')));

    const mapGen = fs.readFileSync(path.join(outDir, 'skills/ba-refine/assets/generate-ui-component-map.js'), 'utf8');
    assert.doesNotMatch(mapGen, /path\.resolve\(__dirname, '\.\.\/\.\.\/\.\.\/\.\.\/\.\.'\)/);
    assert.match(mapGen, /path\.resolve\(__dirname, '\.\.\/\.\.\/\.\.'\)/);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('wave2: export-workflows xuất ra /tmp trong container rồi docker cp thay vì ghi vào volume :ro', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/n8n/export-workflows.js'), 'utf8');
  assert.match(src, /\/tmp\/n8n-export-\$\{process\.pid\}/);
  assert.match(src, /docker cp/);
  assert.doesNotMatch(src, /--output="\/workspace\/n8n-workflows\/\.tmp-export"/);
});

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

test('wave2: auto-format giữ thụt lề @tag/docstring, nhận Examples và không phá JSON trong docstring', () => {
  const tmp = makeTmp('autoformat-w2-');
  try {
    const feature = path.join(tmp, 'sample.feature');
    const input = [
      '@feature',
      'Feature: Giữ định dạng',
      '  Background:',
      '    Given hệ thống sẵn sàng',
      '  @happy-path @CL-001',
      '  Scenario Outline: Kiểm tra <case>',
      '    Given payload',
      '    """',
      '    {',
      '      "nested": {',
      '        "value": 1',
      '      }',
      '    }',
      '    """',
      '    When gửi <case>',
      '    Then thành công',
      '    Examples:',
      '      | case |',
      '      | A |'
    ].join('\n') + '\n';
    fs.writeFileSync(feature, input, 'utf8');
    const script = path.join(ROOT, '.agents/hooks/core/auto-format.sh');
    const res = spawnSync('bash', [script, feature], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const out = fs.readFileSync(feature, 'utf8');
    assert.match(out, /\n  @happy-path @CL-001\n  Scenario Outline:/);
    assert.match(out, /\n  Examples:\n/);
    assert.match(out, /\n    \{\n      "nested": \{\n        "value": 1\n      \}\n    \}\n/);
    assert.match(out, /\n      \| case \|\n/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wave2: codex hook quét secret mọi file trong apply_patch (không bỏ qua file sau file đầu được miễn trừ)', () => {
  const hook = path.join(ROOT, '.agents/hooks/codex/pre-tool-guard.sh');
  const res = spawnSync('bash', [hook], {
    input: JSON.stringify({
      tool_name: 'apply_patch',
      tool_input: {
        patch: [
          '*** Begin Patch',
          '*** Add File: evals/fixtures/clean.json',
          '+{"ok": true}',
          '*** Add File: workspace/issues/W2-1/spec/leak.md',
          '+token = ATATT3xFfGF0123456789abcdefghij',
          '*** End Patch'
        ].join('\n')
      }
    }),
    encoding: 'utf8',
    env: { ...process.env, AGENT_SKILLS_HOME: ROOT }
  });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /LỖI BẢO MẬT/);
});

test('wave2: claude pre-tool-guard hỗ trợ MultiEdit, fallback project root và settings có đủ hook parity', () => {
  const hook = path.join(ROOT, '.agents/hooks/claude/pre-tool-guard.sh');
  const res = spawnSync('bash', [hook], {
    input: JSON.stringify({
      tool_name: 'MultiEdit',
      tool_input: {
        file_path: 'workspace/issues/W2-2/spec/note.md',
        edits: [{ new_string: 'clean' }, { new_string: 'API_KEY=AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890' }]
      }
    }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: '' }
  });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /LỖI BẢO MẬT/);

  const clean = spawnSync('bash', [hook], {
    input: JSON.stringify({
      tool_name: 'MultiEdit',
      tool_input: {
        file_path: 'workspace/issues/W2-2/spec/note.md',
        edits: [{ new_string: 'nội dung sạch' }]
      }
    }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: '' }
  });
  assert.equal(clean.status, 0, clean.stderr);

  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
  const pre = settings.hooks.PreToolUse;
  const post = settings.hooks.PostToolUse;
  assert.ok(pre.some((h) => h.matcher === 'MultiEdit'));
  assert.ok(post.some((h) => h.matcher === 'MultiEdit'));
  const allPreCommands = pre.flatMap((h) => (h.hooks || []).map((x) => x.command));
  assert.ok(allPreCommands.some((c) => c.includes('check-browser-sandbox.sh')));
  assert.ok(allPreCommands.some((c) => c.includes('CLAUDE_PROJECT_DIR:-')));
  assert.ok(!pre.some((h) => h.hooks?.some((x) => x.if && /^Bash\((git commit|pytest)/.test(x.if))));
  const qaLogHooks = allPreCommands.filter((c) => c.includes('qa-log-guard.sh'));
  assert.equal(qaLogHooks.length, 1, 'qa-log-guard.sh phải chỉ đăng ký đúng 1 lần trên Bash');
  const qaLogHook = fs.readFileSync(path.join(ROOT, '.agents/hooks/claude/qa-log-guard.sh'), 'utf8');
  assert.match(qaLogHook, /command -v jq/, 'qa-log-guard phải fail-closed khi thiếu jq');
});

test('wave2: Python assets biên dịch hợp lệ với websockets >= 14 compat', () => {
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) return;
  const files = [
    'plugins/qa/skills/qa-auto-design/assets/conftest_core.py',
    'plugins/qa/skills/qa-auto-design/assets/fixtures_ws.py',
    'plugins/qa/skills/qa-auto-design/assets/test_ws_example.py',
    'plugins/ba-po/skills/ba-design-flowchart/assets/export.py'
  ];
  for (const rel of files) {
    const res = spawnSync('python3', ['-m', 'py_compile', path.join(ROOT, rel)], { encoding: 'utf8' });
    assert.equal(res.status, 0, `${rel}: ${res.stderr}`);
  }
  const ws = fs.readFileSync(path.join(ROOT, 'plugins/qa/skills/qa-auto-design/assets/fixtures_ws.py'), 'utf8');
  assert.match(ws, /additional_headers=headers/);
  assert.doesNotMatch(ws, /get_event_loop\(\)/);
});

test('wave2: conftest_core mask đúng field nhạy cảm, giữ session/mapping và redact URL query', () => {
  const py = spawnSync('python3', ['-c', `
import sys, types, importlib.util, json
p = types.ModuleType('pytest')
p.fixture = lambda *a, **k: (lambda f: f)
p.hookimpl = lambda *a, **k: (lambda f: f)
sys.modules['pytest'] = p
d = types.ModuleType('dotenv')
d.load_dotenv = lambda *a, **k: False
d.find_dotenv = lambda *a, **k: ''
sys.modules['dotenv'] = d
spec = importlib.util.spec_from_file_location('conftest_core', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
masked = mod._mask_sensitive_data({
    'session': 'ATO', 'tradingSession': 'CONTINUOUS', 'mapping': {'code': 'HOSE'},
    'shipping_fee': 1000, 'password': 'pw', 'api_key': 'k', 'user_pin': '123456',
    'sessionId': 'abc', 'otp': '654321'
})
collector = mod.TestLogCollector('t')
collector.record_http('GET', 'https://api.example.com/order?api_key=MY_SECRET_KEY&token=MY_TOK', {}, None, 200, 1, {}, None)
collector.record_ws('message', url='wss://ws.example.com?token=WS_SECRET')
print(json.dumps({'masked': masked, 'http_url': collector.http_records[0]['url'], 'ws_url': collector.ws_records[0]['url']}))
`, path.join(ROOT, 'plugins/qa/skills/qa-auto-design/assets/conftest_core.py')], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const data = JSON.parse(py.stdout);
  assert.equal(data.masked.session, 'ATO');
  assert.equal(data.masked.tradingSession, 'CONTINUOUS');
  assert.deepEqual(data.masked.mapping, { code: 'HOSE' });
  assert.equal(data.masked.shipping_fee, 1000);
  for (const key of ['password', 'api_key', 'user_pin', 'sessionId', 'otp']) {
    assert.equal(data.masked[key], '***masked***', `Phải mask ${key}`);
  }
  assert.doesNotMatch(data.http_url, /MY_SECRET_KEY|MY_TOK/);
  assert.match(data.http_url, /api_key=\*\*\*masked\*\*\*/);
  assert.doesNotMatch(data.ws_url, /WS_SECRET/);
});
