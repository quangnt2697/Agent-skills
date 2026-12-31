import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createHostBridgeServer,
  ensureBridgeToken,
  isAllowedHostHeader,
  isPathInsideRoots,
  translateContainerPath,
  verifyToken
} from '../lib/host-bridge.js';

process.env.SSRF_ALLOWLIST_HOSTS = process.env.SSRF_ALLOWLIST_HOSTS || '127.0.0.1';

function listenEphemeral(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(server.address().port);
    });
  });
}

test('host-bridge: token generation and constant-time verification', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-tok-'));
  try {
    const t1 = ensureBridgeToken(tmp);
    const t2 = ensureBridgeToken(tmp);
    assert.equal(t1.length, 64);
    assert.equal(t1, t2);
    assert.equal(verifyToken(t1, t2), true);
    assert.equal(verifyToken('wrong', t2), false);
    assert.equal(verifyToken('', t2), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge: translateContainerPath & isPathInsideRoots', () => {
  assert.equal(translateContainerPath('/workspace/workspace/issues/STK-1/test', '/Users/me/repo'), '/Users/me/repo/workspace/issues/STK-1/test');
  assert.equal(translateContainerPath('/workspace', '/Users/me/repo'), '/Users/me/repo');
  assert.equal(isPathInsideRoots('/Users/me/repo/workspace/issues/STK-1', ['/Users/me/repo']), true);
  assert.equal(isPathInsideRoots('/etc/passwd', ['/Users/me/repo']), false);
});

test('host-bridge: HTTP /health, auth guard, validation, and real pytest execution', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-srv-'));
  const testStepsDir = path.join(tmp, 'workspace', 'issues', 'HB-1', 'test', 'steps');
  fs.mkdirSync(testStepsDir, { recursive: true });
  fs.writeFileSync(
    path.join(testStepsDir, 'test_sample.py'),
    'def test_bridge_smoke():\n    assert 1 + 1 == 2\n',
    'utf8'
  );

  const token = ensureBridgeToken(tmp);
  const server = createHostBridgeServer({ rootDir: tmp, token });
  const port = await listenEphemeral(server);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    const hJson = await health.json();
    assert.equal(hJson.ok, true);

    const unauth = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueKey: 'HB-1' })
    });
    assert.equal(unauth.status, 401);

    const badKey = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ issueKey: '../etc' })
    });
    assert.equal(badKey.status, 400);

    const traversal = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ issueKey: 'HB-1', testFiles: '/etc/passwd' })
    });
    assert.equal(traversal.status, 403);

    const runRes = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ issueKey: 'HB-1', testFiles: '/workspace/workspace/issues/HB-1/test/steps/' })
    });
    assert.equal(runRes.status, 200);
    const runJson = await runRes.json();
    assert.equal(runJson.exitCode, 0);
    assert.equal(runJson.executedVia, 'host-bridge');
    assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'issues', 'HB-1', 'test', 'result', 'test-output.log')));
    assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'issues', 'HB-1', 'test', 'result', 'junit.xml')));
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge: /discover-web-locators mở trang web bằng Playwright headless tự động không cần quyền GUI', async () => {
  const http = await import('node:http');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-web-'));
  const token = ensureBridgeToken(tmp);
  const bridgeServer = createHostBridgeServer({ rootDir: tmp, token });
  const bridgePort = await listenEphemeral(bridgeServer);

  const webApp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html>
        <head><title>Cổng Đặt Lệnh UAT</title></head>
        <body>
          <h1>Đặt lệnh cổ phiếu</h1>
          <label for="sym">Mã chứng khoán</label>
          <input id="sym" name="symbol" placeholder="Nhập mã CK" />
          <button type="button">Xác nhận mua</button>
        </body>
      </html>`);
  });
  const webPort = await listenEphemeral(webApp);

  try {
    const res = await fetch(`http://127.0.0.1:${bridgePort}/discover-web-locators`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-bridge-token': token
      },
      body: JSON.stringify({
        issueKey: 'WEB-101',
        targetPage: 'order',
        urlOverride: `http://127.0.0.1:${webPort}`,
        skipLogin: true,
        headless: true
      })
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true, data.stderr);
    assert.equal(data.executedVia, 'host-bridge');
    assert.equal(data.pageTitle, 'Cổng Đặt Lệnh UAT');
    assert.ok(data.headings.includes('Đặt lệnh cổ phiếu'));
    assert.ok(data.locatorCount >= 2);
    assert.ok(data.page_locators.some((l) => l.playwright_code.includes('Xác nhận mua')));
    assert.ok(fs.existsSync(data.outputFile));
    assert.ok(fs.existsSync(data.screenshotAfter));
  } finally {
    await new Promise((r) => webApp.close(r));
    await new Promise((r) => bridgeServer.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge: /repo-sync đồng bộ toàn bộ nhánh qua HTTP Bridge và chặn --force', async () => {
  const { execFileSync } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-sync-'));
  const remoteDir = path.join(tmp, 'remote.git');
  const workDir = path.join(tmp, 'work');
  const localRepo = path.join(tmp, 'my-repo');

  const g = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g(tmp, ['init', '--bare', remoteDir]);
  g(tmp, ['clone', remoteDir, workDir]);
  g(workDir, ['config', 'user.email', 'hb@example.com']);
  g(workDir, ['config', 'user.name', 'HB']);
  g(workDir, ['checkout', '-b', 'main']);
  fs.writeFileSync(path.join(workDir, 'a.txt'), '1\n');
  g(workDir, ['add', '.']);
  g(workDir, ['commit', '-m', 'c1']);
  g(workDir, ['push', '-u', 'origin', 'main']);

  g(tmp, ['clone', remoteDir, localRepo]);
  g(localRepo, ['checkout', 'main']);

  fs.writeFileSync(path.join(workDir, 'a.txt'), '2\n');
  g(workDir, ['commit', '-am', 'c2']);
  g(workDir, ['push', 'origin', 'main']);

  fs.mkdirSync(path.join(tmp, 'config'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'config', 'projects.json'), JSON.stringify({ 'my-repo': localRepo }), 'utf8');

  const token = ensureBridgeToken(tmp);
  const server = createHostBridgeServer({ rootDir: tmp, token });
  const port = await listenEphemeral(server);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const forceRes = await fetch(`${baseUrl}/repo-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ project: 'my-repo', force: true })
    });
    assert.equal(forceRes.status, 400);

    const syncRes = await fetch(`${baseUrl}/repo-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ all: true, stash: true })
    });
    assert.equal(syncRes.status, 200);
    const data = await syncRes.json();
    assert.equal(data.ok, true, data.error || data.stderr);
    assert.equal(data.executedVia, 'host-bridge');
    assert.equal(data.targetsCount, 1);
    assert.equal(data.pulledCount, 1);
    assert.equal(fs.readFileSync(path.join(localRepo, 'a.txt'), 'utf8').trim(), '2');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge: Host-header DNS rebinding guard, /agent-browser validation, and /web-vitals', async () => {
  assert.equal(isAllowedHostHeader('127.0.0.1:5680'), true);
  assert.equal(isAllowedHostHeader('localhost:5680'), true);
  assert.equal(isAllowedHostHeader('host.docker.internal:5680'), true);
  assert.equal(isAllowedHostHeader('evil.attacker.com:5680'), false);

  const http = await import('node:http');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-vitals-'));
  const token = ensureBridgeToken(tmp);
  const bridgeServer = createHostBridgeServer({ rootDir: tmp, token });
  const bridgePort = await listenEphemeral(bridgeServer);
  const baseUrl = `http://127.0.0.1:${bridgePort}`;

  const webApp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>WebPerf Smoke</title></head><body><h1>Hello CWV</h1></body></html>');
  });
  const webPort = await listenEphemeral(webApp);

  try {
    // /agent-browser: reject invalid action and path traversal
    const badAct = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'exec-shell', session: 'STK-1' })
    });
    assert.equal(badAct.status, 400);

    const badSess = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'snapshot', session: '../bad' })
    });
    assert.equal(badSess.status, 400);

    const badNet = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'network', session: 'STK-1', subcommand: 'exec' })
    });
    assert.equal(badNet.status, 400);

    const badHarPath = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'network', session: 'STK-1', subcommand: 'har', harAction: 'stop', outputPath: '/etc/evil.har' })
    });
    assert.equal(badHarPath.status, 403);

    const badTracePath = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'trace', session: 'STK-1', subcommand: 'stop', outputPath: '/etc/evil.zip' })
    });
    assert.equal(badTracePath.status, 403);

    const badSet = await fetch(`${baseUrl}/agent-browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ action: 'set', session: 'STK-1', setting: 'offline', value: 'maybe' })
    });
    assert.equal(badSet.status, 400);

    // /web-vitals: reject non-http URL
    const badUrl = await fetch(`${baseUrl}/web-vitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ url: 'file:///etc/passwd' })
    });
    assert.equal(badUrl.status, 400);

    // /web-vitals: real execution (Playwright fallback guaranteed in test env)
    const vitalsRes = await fetch(`${baseUrl}/web-vitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ url: `http://127.0.0.1:${webPort}`, issueKey: 'WP-1', engine: 'playwright' })
    });
    assert.equal(vitalsRes.status, 200);
    const vitals = await vitalsRes.json();
    assert.equal(vitals.ok, true, vitals.stderr);
    assert.equal(vitals.vitals.title, 'WebPerf Smoke');
    assert.equal(typeof vitals.vitals.cls, 'number');
    assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'issues', 'WP-1', 'trace', 'webperf-metrics.json')));

    // /render-html: reject invalid kind and path traversal
    const badKind = await fetch(`${baseUrl}/render-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ srcPath: 'a.html', outPath: 'a.png', kind: 'shell' })
    });
    assert.equal(badKind.status, 400);

    const badRenderPath = await fetch(`${baseUrl}/render-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ srcPath: '/etc/passwd', outPath: '/tmp/out.png', kind: 'diagram' })
    });
    assert.equal(badRenderPath.status, 403);

    // /render-html: real diagram render
    const diagDir = path.join(tmp, 'workspace', 'issues', 'WP-1', 'spec', 'diagrams');
    fs.mkdirSync(diagDir, { recursive: true });
    const diagHtml = path.join(diagDir, 'smoke.html');
    const diagPng = path.join(diagDir, 'smoke.png');
    fs.writeFileSync(diagHtml, '<!doctype html><html><body><svg viewBox="0 0 400 200" width="400" height="200"><rect width="400" height="200" fill="#eee"/><text x="20" y="100">OK</text></svg></body></html>', 'utf8');
    const renderRes = await fetch(`${baseUrl}/render-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ srcPath: diagHtml, outPath: diagPng, kind: 'diagram', scale: 1 })
    });
    assert.equal(renderRes.status, 200);
    const rendered = await renderRes.json();
    assert.equal(rendered.success, true, rendered.error);
    assert.ok(fs.existsSync(diagPng));

    // /capture-asis-dom: reject SSRF/non-http and path traversal
    const badAsisUrl = await fetch(`${baseUrl}/capture-asis-dom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ url: 'file:///etc/passwd', outputDir: diagDir })
    });
    assert.equal(badAsisUrl.status, 400);

    const badAsisOut = await fetch(`${baseUrl}/capture-asis-dom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ url: `http://127.0.0.1:${webPort}`, outputDir: '/etc/evil-asis' })
    });
    assert.equal(badAsisOut.status, 403);

    // /capture-asis-dom: real capture against local smoke server
    const asisRes = await fetch(`${baseUrl}/capture-asis-dom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({ url: `http://127.0.0.1:${webPort}`, outputDir: diagDir, login: false })
    });
    assert.equal(asisRes.status, 200);
    const asis = await asisRes.json();
    assert.equal(asis.success, true, asis.error);
    assert.ok(fs.existsSync(path.join(diagDir, 'asis-baseline.png')));
    assert.ok(fs.existsSync(path.join(diagDir, 'asis-snapshot.html')));
  } finally {
    await new Promise((r) => webApp.close(r));
    await new Promise((r) => bridgeServer.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('host-bridge: async run, lock theo issueKey, /run-status, /run-cancel, selective flags, health minimal', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-async-'));
  const stepsDir = path.join(tmp, 'workspace', 'issues', 'HB-2', 'test', 'steps');
  const otherSteps = path.join(tmp, 'workspace', 'issues', 'OTHER-1', 'test', 'steps');
  fs.mkdirSync(stepsDir, { recursive: true });
  fs.mkdirSync(otherSteps, { recursive: true });
  fs.writeFileSync(path.join(otherSteps, 'test_other.py'), 'def test_other():\n    assert True\n', 'utf8');
  fs.writeFileSync(
    path.join(stepsDir, 'test_async_case.py'),
    'import time\n\ndef test_slow():\n    time.sleep(2)\n    assert True\n\ndef test_fail_case():\n    assert 1 == 2\n',
    'utf8'
  );
  const token = ensureBridgeToken(tmp);
  const server = createHostBridgeServer({ rootDir: tmp, token });
  const port = await listenEphemeral(server);
  const baseUrl = `http://127.0.0.1:${port}`;
  const auth = { 'Content-Type': 'application/json', 'x-bridge-token': token };

  try {
    const healthNoTok = await fetch(`${baseUrl}/health?verbose=1`);
    const hMin = await healthNoTok.json();
    assert.equal(hMin.ok, true);
    assert.equal(hMin.rootDir, undefined);

    const healthVerbose = await fetch(`${baseUrl}/health?verbose=1`, { headers: { 'x-bridge-token': token } });
    const hFull = await healthVerbose.json();
    assert.equal(hFull.ok, true);
    assert.ok(hFull.rootDir);

    const unauthorizedStatus = await fetch(`${baseUrl}/run-status?issueKey=HB-2`);
    assert.equal(unauthorizedStatus.status, 401);

    const outsideTicket = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', testFiles: path.join(otherSteps, 'test_other.py') })
    });
    assert.equal(outsideTicket.status, 403);

    const badKeyword = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', keyword: 'test;rm -rf /' })
    });
    assert.equal(badKeyword.status, 400);

    const start1 = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', async: true, keyword: 'test_fail_case' })
    });
    assert.equal(start1.status, 202);
    const run1 = await start1.json();
    assert.ok(run1.runId);

    const conflict = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', async: true })
    });
    assert.equal(conflict.status, 409);

    let statusJson = null;
    for (let i = 0; i < 80; i++) {
      const st = await fetch(`${baseUrl}/run-status?runId=${encodeURIComponent(run1.runId)}&issueKey=HB-2`, { headers: { 'x-bridge-token': token } });
      statusJson = await st.json();
      if (statusJson.finished) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(statusJson.finished, true);
    assert.equal(statusJson.verdict, 'FAIL');
    assert.ok(statusJson.summary && statusJson.summary.failed === 1);
    const reportPath = path.join(tmp, 'workspace', 'issues', 'HB-2', 'test', 'result', 'report.md');
    assert.ok(fs.existsSync(reportPath));
    const reportText = fs.readFileSync(reportPath, 'utf8');
    assert.match(reportText, /Failed Tests/);
    assert.match(reportText, /PARTIAL RUN \(filter\)/);
    assert.ok(fs.existsSync(path.join(tmp, 'workspace', 'issues', 'HB-2', 'test', 'result', 'run-history.jsonl')));

    // Cancel run mới
    const start2 = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', async: true, keyword: 'test_slow' })
    });
    assert.equal(start2.status, 202);
    const run2 = await start2.json();
    await new Promise((r) => setTimeout(r, 250));
    const cancelRes = await fetch(`${baseUrl}/run-cancel`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ runId: run2.runId })
    });
    assert.equal(cancelRes.status, 200);
    let cancelStatus = null;
    for (let i = 0; i < 60; i++) {
      const st = await fetch(`${baseUrl}/run-status?runId=${encodeURIComponent(run2.runId)}`, { headers: { 'x-bridge-token': token } });
      cancelStatus = await st.json();
      if (cancelStatus.finished) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(cancelStatus.finished, true);
    assert.equal(cancelStatus.verdict, 'CANCELLED');
    assert.equal(fs.existsSync(path.join(tmp, '.n8n-data', 'locks', 'pytest-HB-2.lock')), false);

    // Loop guard: fixOnly lần 1 = fixAttempts 1, lần 2 cùng lỗi = stop
    const fix1 = await fetch(`${baseUrl}/run-pytest`, { method: 'POST', headers: auth, body: JSON.stringify({ issueKey: 'HB-2', keyword: 'test_fail_case', fixOnly: true }) });
    const fix1Json = await fix1.json();
    assert.equal(fix1Json.fixAttempts, 1);
    assert.equal(fix1Json.loopGuard || null, null);
    const fix2 = await fetch(`${baseUrl}/run-pytest`, { method: 'POST', headers: auth, body: JSON.stringify({ issueKey: 'HB-2', keyword: 'test_fail_case', fixOnly: true }) });
    const fix2Json = await fix2.json();
    assert.equal(fix2Json.fixAttempts, 2);
    assert.equal(fix2Json.loopGuard.stop, true);
    assert.equal(fix2Json.loopGuard.reason, 'SAME_ERROR_REPEATED');

    // Retro-compat: sync run vẫn trả 200
    const syncRes = await fetch(`${baseUrl}/run-pytest`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ issueKey: 'HB-2', keyword: 'test_fail_case' })
    });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.exitCode, 1);
    assert.equal(syncJson.verdict, 'FAIL');
    assert.ok(syncJson.summary && syncJson.summary.failed === 1);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
