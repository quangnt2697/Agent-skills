import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkAndCatchUpStandup } from '../setup/n8n-autostart.js';
import { parseWaitTimeoutMs } from '../lib/n8n-client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function makeTmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function resolvePython() {
  const venvPython = path.join(projectRoot, '.venv', 'bin', 'python');
  return fs.existsSync(venvPython) ? venvPython : 'python3';
}

function resolvePytest() {
  const venvPytest = path.join(projectRoot, '.venv', 'bin', 'pytest');
  if (fs.existsSync(venvPytest)) return venvPytest;
  const probe = spawnSync('pytest', ['--version'], { encoding: 'utf8' });
  return probe.status === 0 ? 'pytest' : null;
}

function runPytest(pytestBin, args, options = {}) {
  return spawnSync(pytestBin, args, {
    encoding: 'utf8',
    timeout: 60000,
    ...options
  });
}

test('wave5a2: n8n-autostart gửi secret webhook, có timeout và lưu report theo rootDir', async (t) => {
  const tmp = makeTmp(t, 'wave5a2-autostart-');
  const captured = { healthz: 0, secret: null, body: null };
  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') {
      captured.healthz += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (req.url === '/webhook/sm-standup') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        captured.secret = req.headers['x-n8n-webhook-secret'] || null;
        captured.body = body;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          reportText: '# Daily Standup\nSmoke regression',
          slackPayload: { text: 'Smoke regression' }
        }));
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    fs.writeFileSync(path.join(tmp, '.env'), [
      `N8N_BASE_URL=http://127.0.0.1:${port}`,
      'N8N_WEBHOOK_SECRET=super-secret-xyz'
    ].join('\n'), 'utf8');

    const res = await checkAndCatchUpStandup({
      rootDir: tmp,
      force: true,
      now: new Date('2026-11-09T02:15:00Z')
    });

    assert.equal(res.success, true, `checkAndCatchUpStandup phải thành công: ${JSON.stringify(res)}`);
    assert.equal(captured.healthz, 1);
    assert.equal(captured.secret, 'super-secret-xyz');
    assert.equal(captured.body, '{}');
    assert.equal(
      res.reportPath,
      path.join(tmp, 'workspace', 'sprints', 'sprint', 'trace', 'daily-standup-report.md')
    );
    assert.ok(fs.existsSync(res.reportPath));
    assert.match(fs.readFileSync(res.reportPath, 'utf8'), /Smoke regression/);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  const source = fs.readFileSync(path.join(projectRoot, 'scripts', 'setup', 'n8n-autostart.js'), 'utf8');
  assert.match(source, /AbortSignal\.timeout\(15000\)/);
  assert.match(source, /AbortSignal\.timeout\(30000\)/);
  assert.match(source, /x-n8n-webhook-secret/);
  assert.match(source, /body: JSON\.stringify\(slackBody\),\s*\n\s*signal: AbortSignal\.timeout\(15000\)/);
});

test('wave5a2: setup-mac.sh kiểm tra Node >=22.5.0, cài jq và chạy split-n8n-env sau npm install', () => {
  const scriptPath = path.join(projectRoot, 'scripts', 'setup', 'setup-mac.sh');
  const syntax = spawnSync('bash', ['-n', scriptPath], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, `setup-mac.sh lỗi cú pháp: ${syntax.stderr}`);

  const source = fs.readFileSync(scriptPath, 'utf8');
  assert.match(source, /NODE_MAJOR/);
  assert.match(source, /NODE_MINOR/);
  assert.match(source, /22\.5\.0/);
  assert.match(source, /brew upgrade node/);
  assert.match(source, /brew upgrade node \|\| brew install node\s*\n\s*hash -r/);
  assert.match(source, /brew install jq/);
  assert.match(source, /jq --version/);
  assert.equal((source.match(/^# 5a\./gm) || []).length, 1, 'setup-mac.sh chỉ được có 1 nhãn # 5a.');
  assert.match(source, /^# 5b\./m);
  assert.match(source, /^# 5c\./m);
  const npmInstallIndex = source.indexOf('npm install');
  const splitEnvIndex = source.indexOf('node scripts/setup/split-n8n-env.js');
  assert.ok(npmInstallIndex >= 0, 'setup-mac.sh phải chạy npm install');
  assert.ok(splitEnvIndex > npmInstallIndex, 'split-n8n-env.js phải chạy SAU npm install');
  assert.match(source, /if \[ -f \.env \]; then\s*\n\s*node scripts\/setup\/split-n8n-env\.js/);
});

test('wave5a2: mobile assets/docs dùng playwright.devices.get thay import devices không tồn tại', () => {
  const assets = [
    'plugins/qa/skills/qa-auto-design/assets/fixtures_mobile.py',
    'plugins/qa/skills/qa-auto-design/assets/mobile_app_pom.py'
  ];
  for (const rel of assets) {
    const source = fs.readFileSync(path.join(projectRoot, rel), 'utf8');
    assert.match(source, /playwright\.devices\.get\("Pixel 7"\)/, `${rel} phải dùng playwright.devices.get("Pixel 7")`);
    assert.equal(source.includes('from playwright.sync_api import devices'), false, `${rel} không được import devices`);
    assert.equal(/devices\[/.test(source), false, `${rel} không được index devices[...]`);
  }
  const docs = [
    ['plugins/qa/skills/qa-auto-design/references/automation_rules.md', /playwright\.devices\.get\("Pixel 7"\)[\s\S]*playwright\.devices\.get\("iPhone 14"\)/],
    ['plugins/qa/skills/qa-auto-design/references/recon_guide.md', /playwright\.devices\.get\("Pixel 7"\)/]
  ];
  for (const [rel, pattern] of docs) {
    const source = fs.readFileSync(path.join(projectRoot, rel), 'utf8');
    assert.match(source, pattern, `${rel} phải hướng dẫn dùng playwright.devices.get`);
    assert.equal(/devices\[/.test(source), false, `${rel} không được hướng dẫn index devices[...]`);
  }
});

test('wave5a2: mobile fixtures/POM chạy runtime với fake playwright.devices.get (fallback + device map)', (t) => {
  const pytestBin = resolvePytest();
  if (!pytestBin) {
    t.skip('Chưa có .venv/bin/pytest hoặc pytest trên PATH');
    return;
  }

  const conftestFor = (pluginName) => [
    'import sys',
    'import types',
    'try:',
    '    import playwright.sync_api  # noqa: F401',
    'except Exception:',
    '    pw = types.ModuleType("playwright")',
    '    pw_sync = types.ModuleType("playwright.sync_api")',
    '    pw_sync.Page = object',
    '    pw_sync.Browser = object',
    '    pw_sync.expect = lambda x: x',
    '    sys.modules["playwright"] = pw',
    '    sys.modules["playwright.sync_api"] = pw_sync',
    'import pytest',
    `pytest_plugins = ["${pluginName}"]`,
    '',
    'class FakeDevices:',
    '    def __init__(self, mapping): self.mapping = mapping',
    '    def get(self, name):',
    '        assert name == "Pixel 7"',
    '        return self.mapping',
    '',
    'class FakePlaywright:',
    '    def __init__(self, mapping):',
    '        self.device_map = mapping',
    '        self.devices = FakeDevices(mapping)',
    '',
    'class FakePage:',
    '    def __init__(self): self.closed = False',
    '    def close(self): self.closed = True',
    '',
    'class FakeContext:',
    '    def __init__(self, browser):',
    '        self.browser = browser',
    '        self.pages = []',
    '        self.closed = False',
    '    def new_page(self):',
    '        page = FakePage()',
    '        self.pages.append(page)',
    '        self.browser.pages.append(page)',
    '        return page',
    '    def close(self): self.closed = True',
    '',
    'class FakeBrowser:',
    '    def __init__(self):',
    '        self.last_kwargs = None',
    '        self.contexts = []',
    '        self.pages = []',
    '    def new_context(self, **kwargs):',
    '        self.last_kwargs = kwargs',
    '        ctx = FakeContext(self)',
    '        self.contexts.append(ctx)',
    '        return ctx',
    '',
    '@pytest.fixture(params=[None, {"viewport": {"width": 430, "height": 932}, "is_mobile": True, "has_touch": True, "user_agent": "ua"}])',
    'def playwright(request): return FakePlaywright(request.param)',
    '',
    '@pytest.fixture',
    'def browser(): return FakeBrowser()',
    ''
  ].join('\n');

  const assertExpectedContext = [
    'expected = (playwright.device_map or {"viewport": {"width": 412, "height": 915}})["viewport"]',
    'assert browser.last_kwargs["viewport"] == expected',
    'assert browser.last_kwargs["is_mobile"] is True',
    'assert browser.last_kwargs["has_touch"] is True',
    'assert browser.last_kwargs["locale"] == "vi-VN"',
  ];

  const cases = [
    {
      plugin: 'fixtures_mobile',
      asset: 'fixtures_mobile.py',
      testCode: [
        'def test_mobile_context_uses_devices_get(browser, mobile_context, playwright):',
        ...assertExpectedContext.map((line) => `    ${line}`),
        '    assert mobile_context in browser.contexts',
        '',
        'def test_mobile_page_fixture(browser, mobile_page):',
        '    assert mobile_page in browser.pages',
        ''
      ].join('\n'),
      expectedPassed: 4
    },
    {
      plugin: 'mobile_app_pom',
      asset: 'mobile_app_pom.py',
      testCode: [
        'def test_mobile_page_pom_uses_devices_get(browser, mobile_page, playwright):',
        ...assertExpectedContext.map((line) => `    ${line}`),
        '    assert mobile_page in browser.pages',
        ''
      ].join('\n'),
      expectedPassed: 2
    }
  ];

  for (const entry of cases) {
    const tmp = makeTmp(t, `wave5a2-mobile-${entry.plugin}-`);
    fs.copyFileSync(
      path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'assets', entry.asset),
      path.join(tmp, `${entry.plugin}.py`)
    );
    fs.writeFileSync(path.join(tmp, 'conftest.py'), conftestFor(entry.plugin), 'utf8');
    const testFilePath = path.join(tmp, 'test_mobile_runtime.py');
    fs.writeFileSync(testFilePath, entry.testCode, 'utf8');

    const run = runPytest(
      pytestBin,
      [testFilePath, '-q', '--tb=short', '-p', 'no:cacheprovider'],
      { cwd: tmp, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }
    );
    assert.equal(run.status, 0, `Mobile runtime ${entry.plugin} fail:\n${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, new RegExp(`${entry.expectedPassed} passed`));
  }
});

test('wave5a2: qa-init tạo canonical test/conftest.py và pytest chạy cả thư mục test/', (t) => {
  const pytestBin = resolvePytest();
  if (!pytestBin) {
    t.skip('Chưa có .venv/bin/pytest hoặc pytest trên PATH');
    return;
  }
  const tmp = makeTmp(t, 'wave5a2-canonical-');
  const workspaceRoot = path.join(tmp, 'workspace', 'issues');
  const scriptPath = path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-test-design', 'assets', 'qa-init.sh');
  const init = spawnSync('bash', [scriptPath, 'STK-CANON', workspaceRoot, '--type=api'], {
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(init.status, 0, `qa-init.sh fail:\n${init.stdout}\n${init.stderr}`);
  assert.match(init.stderr, /conftest\.py \(from conftest_core\.py\)/);
  assert.match(init.stderr, /fixtures\/fixtures_api\.py/);

  const testDir = path.join(workspaceRoot, 'STK-CANON', 'test');
  assert.ok(fs.existsSync(path.join(testDir, 'conftest.py')), 'Phải có top-level test/conftest.py');
  assert.equal(fs.existsSync(path.join(testDir, 'steps', 'conftest.py')), false, 'Không được đặt conftest trong steps/');
  assert.ok(fs.existsSync(path.join(testDir, 'fixtures', 'fixtures_api.py')));
  assert.ok(fs.existsSync(path.join(testDir, 'result')));

  fs.writeFileSync(path.join(testDir, 'pytest.ini'), [
    '[pytest]',
    'testpaths = steps',
    'pythonpath = .',
    'asyncio_default_fixture_loop_scope = function',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(testDir, 'steps', 'test_smoke.py'), [
    'from fixtures.fixtures_api import LoggingSession',
    '',
    'def test_canonical_layout(unique_id, step):',
    '    with step("kiểm tra canonical layout"):',
    '        assert unique_id',
    '        assert LoggingSession is not None',
    ''
  ].join('\n'), 'utf8');

  // Chạy trên CẢ thư mục test/ (không chỉ file) để bắt lỗi pytest_plugins ở conftest non-top-level
  const run = runPytest(
    pytestBin,
    [testDir, '-q', '--tb=short', '-p', 'no:cacheprovider'],
    { cwd: tmp, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }
  );
  assert.equal(run.status, 0, `Canonical pytest fail:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /1 passed/);
  assert.ok(fs.existsSync(path.join(testDir, 'result', 'test-output.log')), 'Hook phải ghi test/result/test-output.log');
});

test('wave5a2: test_api_example dùng fixture unique_id và import LoggingSession từ fixtures.fixtures_api', () => {
  const example = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'assets', 'test_api_example.py'),
    'utf8'
  );
  assert.match(example, /def test_create_order_success\(self, step, api_service, unique_id, valid_order_symbol, target_environment\):/);
  assert.equal(example.includes('unique_prefix'), false);
  assert.match(example, /from fixtures\.fixtures_api import LoggingSession/);
  const conftest = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'assets', 'conftest_core.py'),
    'utf8'
  );
  assert.match(conftest, /def unique_id\(\):/);
});

test('wave5a2: api_ws_service ws_client dùng pytest_asyncio.fixture và pass runtime', (t) => {
  const pytestBin = resolvePytest();
  if (!pytestBin) {
    t.skip('Chưa có .venv/bin/pytest hoặc pytest trên PATH');
    return;
  }
  const asset = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'assets', 'api_ws_service.py'),
    'utf8'
  );
  assert.match(asset, /import pytest_asyncio/);
  assert.match(asset, /@pytest_asyncio\.fixture\s*\nasync def ws_client\(auth_token\):/);

  const tmp = makeTmp(t, 'wave5a2-ws-');
  fs.mkdirSync(path.join(tmp, 'src', 'services'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', '__init__.py'), '');
  fs.writeFileSync(path.join(tmp, 'src', 'services', '__init__.py'), '');
  fs.writeFileSync(path.join(tmp, 'src', 'services', 'ws_client.py'), [
    'class WSClient:',
    '    def __init__(self, token=None):',
    '        self.token = token',
    '        self._seq = 0',
    '        self.connected = False',
    '    async def connect(self):',
    '        self.connected = True',
    '    async def disconnect(self):',
    '        self.connected = False',
    '    async def receive_event(self):',
    '        self._seq += 1',
    '        return {"eventType": "ORDER_UPDATE", "timestamp": 1000 + self._seq}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(tmp, 'test_api_ws_service.py'), asset, 'utf8');

  const run = runPytest(
    pytestBin,
    [
      path.join(tmp, 'test_api_ws_service.py'),
      '-q',
      '--tb=short',
      '-k',
      'ws_event_schema_and_timestamp_sequence',
      '-p',
      'no:cacheprovider'
    ],
    {
      cwd: tmp,
      env: {
        ...process.env,
        PYTHONPATH: tmp,
        API_TOKEN: 'fake-runtime-token',
        PYTHONDONTWRITEBYTECODE: '1'
      }
    }
  );
  assert.equal(run.status, 0, `WS pytest fail:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /1 passed/);
});

test('wave5a2: shared_fixtures_and_env doc + .env.example + WSAdminClient chuẩn hóa URL', (t) => {
  const doc = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'references', 'shared_fixtures_and_env.md'),
    'utf8'
  );
  assert.match(doc, /_TEST_DIR/);
  assert.match(doc, /def ors_admin_client\(ors_admin_url, ors_admin_username, ors_admin_password, session_log_collector\):/);
  assert.match(doc, /collector=session_log_collector/);
  assert.equal(doc.includes('test_log_collector'), false);

  const knownErrors = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'references', 'known-errors-and-fixes.md'),
    'utf8'
  );
  assert.match(knownErrors, /@pytest_asyncio\.fixture/);

  const envExample = fs.readFileSync(path.join(projectRoot, '.env.example'), 'utf8');
  assert.match(envExample, /^WS_ADMIN_URL=https:\/\//m);

  const python = resolvePython();
  const probe = spawnSync(python, ['-c', [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-auto-design', 'assets'))})`,
    'from fixtures_ws import WSAdminClient',
    'assert WSAdminClient("wss://ws-admin-uat.example.com/")._url == "https://ws-admin-uat.example.com"',
    'assert WSAdminClient("ws://ws-admin-uat.example.com/")._url == "http://ws-admin-uat.example.com"',
    'assert WSAdminClient("https://ws-admin-uat.example.com/")._url == "https://ws-admin-uat.example.com"',
    'assert WSAdminClient("  WSS://ws-admin-uat.example.com  ")._url == "https://ws-admin-uat.example.com"',
    'print("WS_URL_OK")'
  ].join('\n')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(probe.status, 0, `WSAdminClient probe fail:\n${probe.stderr}`);
  assert.match(probe.stdout, /WS_URL_OK/);
});

test('wave5a2: export.py tạo thư mục cha cho SVG/PNG và parse target/scale/flags mọi vị trí', (t) => {
  const python = resolvePython();
  const tmp = makeTmp(t, 'wave5a2-export-');
  const scriptPath = path.join(projectRoot, 'plugins', 'ba-po', 'skills', 'ba-design-flowchart', 'assets', 'export.py');
  const probeScript = path.join(tmp, 'probe_export.py');
  fs.writeFileSync(probeScript, [
    'import importlib.util',
    'import pathlib',
    'import sys',
    '',
    'asset = pathlib.Path(sys.argv[1])',
    'work = pathlib.Path(sys.argv[2]).resolve()',
    'spec = importlib.util.spec_from_file_location("export_asset", asset)',
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    '',
    'src = work / "diagram.html"',
    'src.write_text(\'<html><body><svg viewBox="0 0 100 100"><rect width="10" height="10"/></svg></body></html>\', encoding="utf-8")',
    '',
    'nested_svg = work / "nested" / "real.svg"',
    'assert mod.export_svg(src, nested_svg) is True',
    'assert nested_svg.exists()',
    'assert "<?xml" in nested_svg.read_text(encoding="utf-8")',
    '',
    'calls = []',
    'def fake_bridge(s, o, vp_w, vp_h, scale, transparent):',
    '    calls.append((o.parent.exists(), str(o), vp_w, vp_h, scale, transparent))',
    '    return True',
    'mod._export_png_via_host_bridge = fake_bridge',
    'png_path = work / "deep" / "nested" / "p.png"',
    'assert mod.export_png(src, png_path, scale=2.0, transparent=True) is True',
    'assert calls == [(True, str(png_path), 1920, 1080, 2.0, True)], calls',
    '',
    'svg_calls = []',
    'png_calls = []',
    'def fake_svg(s, o):',
    '    svg_calls.append(o)',
    '    return True',
    'def fake_png(s, o, scale=2.0, transparent=True):',
    '    png_calls.append((o, scale, transparent))',
    '    return True',
    'mod.export_svg = fake_svg',
    'mod.export_png = fake_png',
    'import os',
    'os.chdir(work)',
    '',
    'def run_main(argv):',
    '    sys.argv = [str(asset)] + argv',
    '    try:',
    '        mod.main()',
    '    except SystemExit as exc:',
    '        assert exc.code == 0, exc.code',
    '    else:',
    '        raise AssertionError("main() phải gọi sys.exit")',
    '',
    'src2 = work / "src2.html"',
    'src2.write_text(\'<svg viewBox="0 0 10 10"></svg>\', encoding="utf-8")',
    '',
    'run_main([str(src2), "2.5", "--both"])',
    'assert svg_calls == [work / "src2.svg"], svg_calls',
    'assert png_calls == [(work / "src2.png", 2.5, True)], png_calls',
    '',
    'svg_calls.clear(); png_calls.clear()',
    'run_main([str(src2), "nested/custom.png", "--both"])',
    'assert svg_calls == [work / "nested" / "custom.svg"], svg_calls',
    'assert png_calls == [(work / "nested" / "custom.png", 2.0, True)], png_calls',
    '',
    'svg_calls.clear(); png_calls.clear()',
    'run_main([str(src2), "nested/custom.svg", "1.5", "--both"])',
    'assert svg_calls == [work / "nested" / "custom.svg"], svg_calls',
    'assert png_calls == [(work / "nested" / "custom.png", 1.5, True)], png_calls',
    '',
    'svg_calls.clear(); png_calls.clear()',
    '(work / "outdir").mkdir(exist_ok=True)',
    'run_main([str(src2), "outdir", "--both"])',
    'assert svg_calls == [work / "outdir" / "src2.svg"], svg_calls',
    'assert png_calls == [(work / "outdir" / "src2.png", 2.0, True)], png_calls',
    '',
    'svg_calls.clear(); png_calls.clear()',
    'run_main([str(src2), "nested/out.svg"])',
    'assert svg_calls == [work / "nested" / "out.svg"], svg_calls',
    'assert png_calls == [], png_calls',
    '',
    'svg_calls.clear(); png_calls.clear()',
    'run_main([str(src2), "--opaque", "3", "out_base"])',
    'assert svg_calls == [work / "out_base.svg"], svg_calls',
    'assert png_calls == [(work / "out_base.png", 3.0, False)], png_calls',
    '',
    'def run_main_expect(argv, expected_code):',
    '    sys.argv = [str(asset)] + argv',
    '    try:',
    '        mod.main()',
    '    except SystemExit as exc:',
    '        assert exc.code == expected_code, (argv, exc.code)',
    '    else:',
    '        raise AssertionError("main() phải gọi sys.exit")',
    '',
    'for bad_scale in ("-2", "0", "0.0", "nan", "inf", "-inf"):',
    '    svg_calls.clear(); png_calls.clear()',
    '    run_main_expect([str(src2), bad_scale, "--both"], 1)',
    '    assert svg_calls == [] and png_calls == [], (bad_scale, svg_calls, png_calls)',
    'print("EXPORT_OK")',
    ''
  ].join('\n'), 'utf8');

  const probe = spawnSync(python, [probeScript, scriptPath, tmp], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
  });
  assert.equal(probe.status, 0, `export.py probe fail:\n${probe.stdout}\n${probe.stderr}`);
  assert.match(probe.stdout, /EXPORT_OK/);
});

test('wave5a2: Jira nodes so khớp secret theo byte UTF-8 an toàn và chặn input không hợp lệ', async () => {
  const preCode = fs.readFileSync(
    path.join(projectRoot, 'scripts', 'n8n-nodes', 'atlassian', 'jira-action-skill-pre-respond.js'),
    'utf8'
  );
  const preFn = new Function('require', '$input', '$', '$env', preCode);

  const preMismatch = preFn(
    require,
    {
      first: () => ({
        json: {
          headers: { 'x-n8n-webhook-secret': 'ábc' },
          query: { skill: 'ba-refine', issueKey: 'STK-1' }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: 'abc' }
  );
  assert.equal(preMismatch[0].json.isError, true);
  assert.equal(preMismatch[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(preMismatch[0].json.httpStatus, 401);

  const multiByteSecret = 'mật-khẩu-🔐';
  const preMatch = preFn(
    require,
    {
      first: () => ({
        json: {
          headers: { 'x-n8n-webhook-secret': multiByteSecret },
          query: { skill: 'ba-refine', issueKey: 'STK-1' }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: multiByteSecret }
  );
  assert.equal(preMatch[0].json.errorType, undefined);
  assert.match(preMatch[0].json.autoCloseHtml, /Đang xử lý/);

  const dispCode = fs.readFileSync(
    path.join(projectRoot, 'scripts', 'n8n-nodes', 'atlassian', 'jira-action-skill-dispatcher.js'),
    'utf8'
  );
  const dispFn = new AsyncFunction('require', '$input', '$', '$env', dispCode);

  const dispMismatch = await dispFn(
    require,
    {
      first: () => ({
        json: {
          headers: { 'x-n8n-webhook-secret': 'ábc' },
          query: { skill: 'ba-refine', issueKey: 'STK-1' }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: 'abc', AGENT_WORKSPACE_DIR: projectRoot }
  );
  assert.equal(dispMismatch[0].json.success, false);
  assert.equal(dispMismatch[0].json.errorType, 'UNAUTHORIZED');
  assert.equal(dispMismatch[0].json.httpStatus, 401);

  const dispInvalidInput = await dispFn(
    require,
    {
      first: () => ({
        json: {
          headers: { 'x-n8n-webhook-secret': multiByteSecret },
          query: { skill: 'not-a-skill', issueKey: 'STK-1' }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: multiByteSecret, AGENT_WORKSPACE_DIR: projectRoot }
  );
  assert.equal(dispInvalidInput[0].json.success, false);
  assert.equal(dispInvalidInput[0].json.isError, true);
  assert.equal(dispInvalidInput[0].json.errorType, undefined);
  assert.match(dispInvalidInput[0].json.error, /không hợp lệ/);

  // query.sig đa byte (24 ký tự UTF-8 = 48 byte) không được gây RangeError trong timingSafeEqual
  const ts = String(Math.floor(Date.now() / 1000));
  const multiByteSig = 'á'.repeat(24);
  const preSigMismatch = preFn(
    require,
    {
      first: () => ({
        json: {
          headers: {},
          query: { skill: 'ba-refine', issueKey: 'STK-1', ts, sig: multiByteSig }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: multiByteSecret }
  );
  assert.equal(preSigMismatch[0].json.httpStatus, 401);
  assert.equal(preSigMismatch[0].json.errorType, 'UNAUTHORIZED');

  const dispSigMismatch = await dispFn(
    require,
    {
      first: () => ({
        json: {
          headers: {},
          query: { skill: 'ba-refine', issueKey: 'STK-1', ts, sig: multiByteSig }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: multiByteSecret, AGENT_WORKSPACE_DIR: projectRoot }
  );
  assert.equal(dispSigMismatch[0].json.httpStatus, 401);
  assert.equal(dispSigMismatch[0].json.errorType, 'UNAUTHORIZED');

  const validSig = crypto.createHmac('sha256', multiByteSecret)
    .update(`ba-refine:STK-1:${ts}`)
    .digest('hex')
    .slice(0, 24);
  const preSigMatch = preFn(
    require,
    {
      first: () => ({
        json: {
          headers: {},
          query: { skill: 'ba-refine', issueKey: 'STK-1', ts, sig: validSig }
        }
      })
    },
    () => ({ first: () => null }),
    { N8N_WEBHOOK_SECRET: multiByteSecret }
  );
  assert.equal(preSigMatch[0].json.errorType, undefined);
  assert.match(preSigMatch[0].json.autoCloseHtml, /Đang xử lý/);
});

test('wave5a2: parseWaitTimeoutMs hỗ trợ giây/ms và SKILL.md ghi đúng đơn vị', () => {
  assert.equal(parseWaitTimeoutMs([]), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=300']), 300000);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=1']), 1000);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=3600']), 3600000);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=900000']), 900000);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=0']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=abc']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=300ms']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=10abc']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=-300']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=1.5']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=300']), 300);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=900000']), 900000);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=0']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=300ms']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=10abc']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout-ms=-300']), undefined);
  assert.equal(parseWaitTimeoutMs(['--wait-timeout=120', '--wait-timeout-ms=450']), 450);

  const skill = fs.readFileSync(
    path.join(projectRoot, 'plugins', 'qa', 'skills', 'qa-run-test', 'SKILL.md'),
    'utf8'
  );
  assert.match(skill, /--wait-timeout=<giây>/);
  assert.match(skill, /--wait-timeout-ms=<ms>/);
});
