/**
 * Host Bridge Browser / Playwright Handlers (`scripts/lib/host-bridge/playwright-handlers.js`)
 *
 * Xử lý các endpoint tương tác trình duyệt trên Host:
 * - `/discover-web-locators`
 * - `/agent-browser`
 * - `/web-vitals`
 */

import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ISSUE_KEY_RE,
  isBlockedSsrfUrl,
  isPathInsideRoots,
  parseDotenvFile,
  resolveHostProjectDir
} from '../projects-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..');

const SESSION_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ALLOWED_AGENT_BROWSER_ACTIONS = new Set([
  'open', 'snapshot', 'click', 'fill', 'type', 'press', 'hover', 'select',
  'screenshot', 'diff', 'get', 'console', 'errors', 'vitals', 'a11y',
  'profiler', 'trace', 'state-save', 'state-load', 'close'
]);

export function resolveAgentBrowserBin(env = process.env) {
  const candidates = [
    env.AGENT_BROWSER_BIN,
    '/opt/homebrew/bin/agent-browser',
    '/usr/local/bin/agent-browser'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const probe = spawnSync('which', ['agent-browser'], { encoding: 'utf8', timeout: 2000, env });
  if (probe.status === 0 && probe.stdout && probe.stdout.trim()) {
    return probe.stdout.trim().split('\n')[0];
  }
  return null;
}

function execAgentBrowser(bin, args, { cwd, env, timeoutMs = 45000 } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, {
      cwd,
      env,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8'
    }, (err, stdout, stderr) => {
      resolve({
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || err?.message || '').trim()
      });
    });
  });
}

function probeUrlHead(targetUrl, timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!targetUrl || isBlockedSsrfUrl(targetUrl)) {
      resolve({ ok: false, status: 0, reason: targetUrl ? 'blocked_ssrf_url' : 'empty_url' });
      return;
    }
    try {
      const parsed = new URL(targetUrl);
      const lib = parsed.protocol === 'https:' ? https : http;
      const allowInsecure = String(process.env.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true' ||
        process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
      const req = lib.request({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: (parsed.pathname || '/') + (parsed.search || ''),
        method: 'HEAD',
        timeout: timeoutMs,
        rejectUnauthorized: !allowInsecure
      }, (res) => {
        res.resume();
        resolve({ ok: (res.statusCode || 500) < 400, status: res.statusCode || 0 });
      });
      req.on('error', () => resolve({ ok: false, status: 0, reason: 'connection_error' }));
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, status: 0, reason: 'timeout' });
      });
      req.end();
    } catch (err) {
      resolve({ ok: false, status: 0, reason: err.message });
    }
  });
}

async function launchHostChromium({ chromium, headless = true, slowMo = 0, env = process.env }) {
  const baseArgs = ['--no-sandbox', '--disable-dev-shm-usage'];
  const customBin = env.CHROME_BIN && fs.existsSync(env.CHROME_BIN) ? env.CHROME_BIN : '';
  if (customBin) {
    return await chromium.launch({ headless, slowMo, executablePath: customBin, args: baseArgs });
  }
  try {
    return await chromium.launch({ headless, slowMo, args: baseArgs });
  } catch (firstErr) {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (fs.existsSync(macChrome)) {
      return await chromium.launch({ headless, slowMo, executablePath: macChrome, args: baseArgs });
    }
    throw firstErr;
  }
}

export async function handleDiscoverWebLocators(payload = {}, rootDir = DEFAULT_ROOT) {
  const urlOverride = String(payload.urlOverride || payload.url || '').trim();
  const issueKey = String(payload.issueKey || (urlOverride ? 'ADHOC-WEB' : '')).toUpperCase().trim();
  if (!issueKey || !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { success: false, error: 'Thiếu hoặc sai định dạng issueKey.' } };
  }
  if (urlOverride && (!/^https?:\/\//i.test(urlOverride) || isBlockedSsrfUrl(urlOverride))) {
    return { status: 400, body: { success: false, error: 'urlOverride phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
  }

  const rawProject = String(payload.project || '').trim();
  const targetPage = String(payload.targetPage || 'home').toLowerCase().trim().replace(/^\/+/, '');
  const { cwd, project, allowedRoots } = resolveHostProjectDir({ issueKey, project: rawProject, rootDir });

  let ticketDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
  if (!fs.existsSync(ticketDir) && fs.existsSync(path.resolve(cwd, 'workspace', issueKey))) {
    ticketDir = path.resolve(cwd, 'workspace', issueKey);
  }
  if (!isPathInsideRoots(ticketDir, allowedRoots)) {
    return { status: 403, body: { success: false, error: 'Đường dẫn ticket ngoài phạm vi workspace được phép.' } };
  }

  const mergedEnv = {
    ...parseDotenvFile(path.join(rootDir, '.env')),
    ...parseDotenvFile(path.join(cwd, '.env')),
    ...parseDotenvFile(path.join(ticketDir, 'test', '.env')),
    ...process.env
  };

  const issueKeyTemplate = String(payload.issueKeyUrl || mergedEnv.ISSUE_KEY_URL || '').replace(/\/$/, '');
  const webBaseUrl = String(payload.webBaseUrl || mergedEnv.WEB_BASE_URL || '').replace(/\/$/, '');
  const issueKeyUrl = issueKeyTemplate.includes('{issueKey}')
    ? issueKeyTemplate.replace(/\{issueKey\}/gi, issueKey.toLowerCase())
    : issueKeyTemplate;

  let resolvedUrl = '';
  let urlSource = '';
  let probeStatus = null;

  if (urlOverride) {
    resolvedUrl = urlOverride.replace(/\/$/, '');
    urlSource = 'urlOverride';
    probeStatus = { ok: true, status: 'skipped' };
  } else if (issueKeyUrl) {
    probeStatus = await probeUrlHead(issueKeyUrl, 5000);
    if (probeStatus.ok) {
      resolvedUrl = issueKeyUrl;
      urlSource = 'ISSUE_KEY_URL';
    } else {
      resolvedUrl = webBaseUrl;
      urlSource = 'WEB_BASE_URL (fallback)';
    }
  } else {
    resolvedUrl = webBaseUrl;
    urlSource = 'WEB_BASE_URL';
  }

  if (!resolvedUrl) {
    return {
      status: 200,
      body: {
        success: false,
        exitCode: 1,
        issueKey,
        targetPage,
        stderr: 'Chưa cấu hình WEB_BASE_URL / ISSUE_KEY_URL trong .env và không có urlOverride.',
        executedVia: 'host-bridge'
      }
    };
  }

  const tradingUsername = String(payload.tradingUsername || mergedEnv.TRADING_USERNAME || '').trim();
  const tradingPassword = String(payload.tradingPassword || mergedEnv.TRADING_PASSWORD || '').trim();
  const skipLogin = payload.skipLogin !== undefined
    ? Boolean(payload.skipLogin)
    : Boolean(urlOverride && (!tradingUsername || !tradingPassword));

  if (!skipLogin && (!tradingUsername || !tradingPassword)) {
    return {
      status: 200,
      body: {
        success: false,
        exitCode: 1,
        issueKey,
        targetPage,
        resolvedUrl,
        urlSource,
        stderr: 'Thiếu TRADING_USERNAME hoặc TRADING_PASSWORD trong .env (truyền skipLogin: true nếu trang không cần đăng nhập).',
        executedVia: 'host-bridge'
      }
    };
  }

  const headless = payload.headless !== undefined
    ? Boolean(payload.headless)
    : String(mergedEnv.HEADLESS || 'true').toLowerCase() !== 'false';
  const slowMo = Number(payload.slowMo ?? mergedEnv.SLOW_MO_MS ?? 0) || 0;
  const viewportWidth = Number(payload.viewportWidth ?? mergedEnv.VIEWPORT_WIDTH ?? 1920) || 1920;
  const viewportHeight = Number(payload.viewportHeight ?? mergedEnv.VIEWPORT_HEIGHT ?? 1080) || 1080;
  const playwrightTimeout = Number(payload.playwrightTimeout ?? mergedEnv.PLAYWRIGHT_TIMEOUT_MS ?? 30000) || 30000;

  const fixtureDir = path.join(ticketDir, 'test', 'fixtures');
  const screenshotDir = path.join(ticketDir, 'test', 'result', 'screenshots');
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.mkdirSync(screenshotDir, { recursive: true });

  const safeTag = targetPage.replace(/[^a-z0-9_-]/gi, '_') || 'home';
  const outputFile = path.join(fixtureDir, 'locators.json');
  const screenshotBefore = path.join(screenshotDir, `${safeTag}-before-login.png`);
  const screenshotAfter = path.join(screenshotDir, `${safeTag}-after-login.png`);

  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    return {
      status: 200,
      body: {
        success: false,
        exitCode: 1,
        issueKey,
        targetPage,
        stderr: `Không tìm thấy thư viện Playwright trên Host: ${err.message}`,
        executedVia: 'host-bridge'
      }
    };
  }

  const loginUrl = urlOverride ? resolvedUrl : `${resolvedUrl}/login`;
  const targetUrl = urlOverride
    ? resolvedUrl
    : (targetPage === 'home' || !targetPage ? resolvedUrl : `${resolvedUrl}/${targetPage}`);

  const result = {
    issueKey,
    project,
    targetPage,
    resolvedUrl,
    finalUrl: targetUrl,
    pageTitle: '',
    urlSource,
    issueKeyUrl,
    webBaseUrl,
    probeStatus,
    skipLogin,
    loginSuccess: false,
    headings: [],
    visibleTextSample: '',
    consoleErrors: [],
    pageErrors: [],
    locators: {},
    errors: [],
    capturedAt: new Date().toISOString()
  };

  let browser;
  try {
    const allowInsecure = String(mergedEnv.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true' ||
      mergedEnv.NODE_TLS_REJECT_UNAUTHORIZED === '0';
    browser = await launchHostChromium({ chromium, headless, slowMo, env: mergedEnv });
    const ctx = await browser.newContext({
      viewport: { width: viewportWidth, height: viewportHeight },
      ignoreHTTPSErrors: allowInsecure,
      locale: 'vi-VN'
    });
    const page = await ctx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') result.consoleErrors.push(msg.text().slice(0, 300));
    });
    page.on('pageerror', (err) => {
      result.pageErrors.push((err && err.message ? err.message : String(err)).slice(0, 300));
    });

    if (!skipLogin) {
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: playwrightTimeout });
      await page.screenshot({ path: screenshotBefore }).catch(() => {});

      const loginCandidates = [
        { key: 'username_input', tries: ['getByLabel:Tên đăng nhập', 'getByLabel:Username', 'getByPlaceholder:Tên đăng nhập', 'getByPlaceholder:Tài khoản', 'locator:input[name="username"]', 'locator:input[type="text"]'] },
        { key: 'password_input', tries: ['getByLabel:Mật khẩu', 'getByLabel:Password', 'getByPlaceholder:Mật khẩu', 'locator:input[type="password"]'] },
        { key: 'login_button', tries: ['getByRole:button|Đăng nhập', 'getByRole:button|Login', 'locator:button[type="submit"]'] }
      ];
      const loginLoc = {};
      for (const cand of loginCandidates) {
        for (const t of cand.tries) {
          const [method, ...rest] = t.split(':');
          const arg = rest.join(':');
          try {
            let loc;
            if (method === 'getByRole') { const [r, n] = arg.split('|'); loc = page.getByRole(r, { name: n }); }
            else if (method === 'getByLabel') loc = page.getByLabel(arg);
            else if (method === 'getByPlaceholder') loc = page.getByPlaceholder(arg);
            else loc = page.locator(arg);
            if ((await loc.count()) > 0) {
              const el = loc.first();
              const attrs = await el.evaluate((n) => ({
                tag: n.tagName.toLowerCase(),
                role: n.getAttribute('role'),
                ariaLabel: n.getAttribute('aria-label'),
                placeholder: n.getAttribute('placeholder'),
                name: n.getAttribute('name'),
                type: n.getAttribute('type')
              })).catch(() => ({}));
              const playwright_code = method === 'getByRole'
                ? (() => { const [r, n] = arg.split('|'); return `page.get_by_role("${r}", name="${n}")`; })()
                : method === 'getByLabel' ? `page.get_by_label("${arg}")`
                : method === 'getByPlaceholder' ? `page.get_by_placeholder("${arg}")`
                : `page.locator(${JSON.stringify(arg)})`;
              loginLoc[cand.key] = {
                method,
                arg,
                playwright_code,
                ...attrs,
                isVisible: await el.isVisible().catch(() => false),
                isEnabled: await el.isEnabled().catch(() => false)
              };
              break;
            }
          } catch (_) {}
        }
      }
      result.locators.login = loginLoc;

      if (loginLoc.username_input && loginLoc.password_input && loginLoc.login_button) {
        const resolveEl = (info) => {
          if (info.method === 'getByRole') { const [r, n] = info.arg.split('|'); return page.getByRole(r, { name: n }).first(); }
          if (info.method === 'getByLabel') return page.getByLabel(info.arg).first();
          if (info.method === 'getByPlaceholder') return page.getByPlaceholder(info.arg).first();
          return page.locator(info.arg).first();
        };
        await resolveEl(loginLoc.username_input).fill(tradingUsername);
        await resolveEl(loginLoc.password_input).fill(tradingPassword);
        await resolveEl(loginLoc.login_button).click();
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        result.loginSuccess = true;
      } else {
        result.errors.push('Không tìm đủ locator login form (username/password/button)');
      }

      if (result.loginSuccess && targetUrl !== loginUrl) {
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: playwrightTimeout });
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      }
      await page.screenshot({ path: screenshotAfter }).catch(() => {});
    } else {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: playwrightTimeout });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await page.screenshot({ path: screenshotAfter }).catch(() => {});
    }

    result.finalUrl = page.url();
    result.pageTitle = await page.title().catch(() => '');

    const snapshot = await page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))
        .map((h) => (h.innerText || '').trim())
        .filter(Boolean)
        .slice(0, 20);
      const visibleTextSample = (document.body && document.body.innerText ? document.body.innerText : '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1000);
      const elems = [];
      ['button', 'a[href]', 'input', 'select', 'textarea', '[role="tab"]', '[role="dialog"]', '[role="alert"]', '[role="heading"]', '[data-testid]'].forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => {
          const rect = el.getBoundingClientRect();
          const isVisible = rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
          if (!isVisible) return;
          const tag = el.tagName.toLowerCase();
          const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag);
          const ariaLabel = (el.getAttribute('aria-label') || '').trim();
          const placeholder = (el.getAttribute('placeholder') || '').trim();
          const name = (el.getAttribute('name') || '').trim();
          const testId = (el.getAttribute('data-testid') || '').trim();
          const innerText = (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          if (!ariaLabel && !placeholder && !name && !testId && !innerText) return;
          let playwright_code = '';
          if (testId) playwright_code = `page.get_by_test_id(${JSON.stringify(testId)})`;
          else if (['button', 'link', 'tab', 'heading', 'dialog', 'alert'].includes(role) && innerText) {
            playwright_code = `page.get_by_role(${JSON.stringify(role)}, name=${JSON.stringify(innerText.slice(0, 40))})`;
          } else if (ariaLabel) playwright_code = `page.get_by_label(${JSON.stringify(ariaLabel)})`;
          else if (placeholder) playwright_code = `page.get_by_placeholder(${JSON.stringify(placeholder)})`;
          else if (name) playwright_code = `page.locator(${JSON.stringify(`[name="${name}"]`)})`;
          if (playwright_code) {
            elems.push({ tag, role, ariaLabel, placeholder, name, testId, innerText, playwright_code, isVisible: true });
          }
        });
      });
      return { headings, visibleTextSample, elems: elems.slice(0, 80) };
    });

    result.headings = snapshot.headings;
    result.visibleTextSample = snapshot.visibleTextSample;
    result.locators[targetPage] = snapshot.elems;
  } catch (err) {
    result.errors.push(err.message || String(err));
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  fs.writeFileSync(outputFile, JSON.stringify(result, null, 2), 'utf8');
  const pageLocators = result.locators[targetPage] || [];
  const ok = result.errors.length === 0 && (skipLogin || result.loginSuccess);

  return {
    status: 200,
    body: {
      issueKey,
      project,
      targetPage,
      issueKeyUrl,
      webBaseUrl,
      resolvedUrl,
      finalUrl: result.finalUrl,
      pageTitle: result.pageTitle,
      urlSource,
      probeStatus,
      skipLogin,
      loginSuccess: result.loginSuccess,
      locatorCount: pageLocators.length,
      headings: result.headings,
      visibleTextSample: result.visibleTextSample,
      consoleErrors: result.consoleErrors,
      pageErrors: result.pageErrors,
      outputFile,
      screenshotBefore: skipLogin ? '' : screenshotBefore,
      screenshotAfter,
      locatorsData: result,
      login_locators: result.locators.login || {},
      page_locators: pageLocators.slice(0, 50),
      errors: result.errors,
      capturedAt: result.capturedAt,
      exitCode: ok ? 0 : 1,
      stderr: result.errors.join('; '),
      success: ok,
      executedVia: 'host-bridge'
    }
  };
}

export async function handleAgentBrowser(payload = {}, rootDir = DEFAULT_ROOT) {
  const action = String(payload.action || '').trim().toLowerCase();
  if (!ALLOWED_AGENT_BROWSER_ACTIONS.has(action)) {
    return { status: 400, body: { ok: false, error: `Action không được phép: ${action || '(trống)'}` } };
  }

  const session = String(payload.session || 'default').trim();
  if (!SESSION_NAME_RE.test(session)) {
    return { status: 400, body: { ok: false, error: `Session name không hợp lệ: ${session}` } };
  }

  const bin = resolveAgentBrowserBin(process.env);
  if (!bin) {
    return {
      status: 200,
      body: {
        ok: false,
        exitCode: 4,
        stderr: 'AGENT_BROWSER_MISSING: Chưa cài đặt agent-browser trên Host. Chạy: brew install agent-browser (hoặc npm i -g agent-browser).',
        executedVia: 'host-bridge'
      }
    };
  }

  const allowedWriteRoots = [
    path.join(rootDir, 'workspace'),
    path.join(rootDir, '.cache', 'browser-state')
  ];
  const resolveSafeOutput = (rawTarget, defaultRel) => {
    const target = rawTarget
      ? (path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(rootDir, rawTarget))
      : path.resolve(rootDir, defaultRel);
    if (!isPathInsideRoots(target, allowedWriteRoots)) return null;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  };

  const cliArgs = ['--session', session];
  const rawUrl = String(payload.url || '').trim();
  if (action === 'open') {
    if (!/^https?:\/\//i.test(rawUrl) || isBlockedSsrfUrl(rawUrl)) {
      return { status: 400, body: { ok: false, error: 'URL phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
    }
    cliArgs.push('open', '--', rawUrl);
  } else if (action === 'snapshot') {
    cliArgs.push('snapshot');
    if (payload.interactive !== false) cliArgs.push('-i');
    if (payload.selector) cliArgs.push('--selector', String(payload.selector));
  } else if (action === 'click' || action === 'hover') {
    if (!payload.target) return { status: 400, body: { ok: false, error: `Thiếu target cho action ${action}` } };
    cliArgs.push(action, '--', String(payload.target));
  } else if (action === 'fill' || action === 'type' || action === 'select') {
    if (!payload.target || payload.value === undefined) {
      return { status: 400, body: { ok: false, error: `Thiếu target/value cho action ${action}` } };
    }
    cliArgs.push(action, '--', String(payload.target), String(payload.value));
  } else if (action === 'press') {
    if (!payload.key) return { status: 400, body: { ok: false, error: 'Thiếu key cho action press' } };
    cliArgs.push('press', '--', String(payload.key));
  } else if (action === 'screenshot') {
    const outPath = resolveSafeOutput(payload.outputPath, path.join('.cache', 'browser-state', `${session}-shot.png`));
    if (!outPath) return { status: 403, body: { ok: false, error: 'outputPath nằm ngoài workspace/ hoặc .cache/browser-state/' } };
    cliArgs.push('screenshot', '--', outPath);
  } else if (action === 'diff') {
    cliArgs.push('diff', 'snapshot');
    if (payload.baseline) {
      const basePath = resolveSafeOutput(payload.baseline, '');
      if (!basePath) return { status: 403, body: { ok: false, error: 'baseline nằm ngoài vùng cho phép' } };
      cliArgs.push('--baseline', basePath);
    }
    if (payload.selector) cliArgs.push('--selector', String(payload.selector));
  } else if (action === 'get') {
    const prop = String(payload.property || 'url').trim();
    if (!['url', 'title', 'text', 'html'].includes(prop)) {
      return { status: 400, body: { ok: false, error: `get property không hợp lệ: ${prop}` } };
    }
    cliArgs.push('get', prop);
    if (payload.target) cliArgs.push('--', String(payload.target));
  } else if (action === 'state-save' || action === 'state-load') {
    const statePath = resolveSafeOutput(payload.stateFile, path.join('.cache', 'browser-state', `${session}.state.json`));
    if (!statePath) return { status: 403, body: { ok: false, error: 'stateFile nằm ngoài vùng cho phép' } };
    cliArgs.push('state', action === 'state-save' ? 'save' : 'load', '--', statePath);
  } else if (action === 'trace' || action === 'profiler') {
    const sub = String(payload.subcommand || 'stop').trim();
    if (!['start', 'stop'].includes(sub)) {
      return { status: 400, body: { ok: false, error: `subcommand cho ${action} phải là start hoặc stop` } };
    }
    cliArgs.push(action, sub);
  } else {
    cliArgs.push(action);
  }

  const timeoutMs = Math.min(Math.max(Number(payload.timeoutMs) || 45000, 3000), 180000);
  const res = await execAgentBrowser(bin, cliArgs, { cwd: rootDir, env: process.env, timeoutMs });
  return {
    status: 200,
    body: {
      ok: res.exitCode === 0,
      exitCode: res.exitCode,
      action,
      session,
      stdout: res.stdout,
      stderr: res.stderr,
      executedVia: 'host-bridge:agent-browser'
    }
  };
}

export async function handleWebVitals(payload = {}, rootDir = DEFAULT_ROOT) {
  const url = String(payload.url || '').trim();
  if (!/^https?:\/\//i.test(url) || isBlockedSsrfUrl(url)) {
    return { status: 400, body: { ok: false, error: 'URL phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
  }
  const issueKey = String(payload.issueKey || '').trim();
  if (issueKey && !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { ok: false, error: `issueKey không hợp lệ: ${issueKey}` } };
  }
  const enginePref = String(payload.engine || 'auto').trim().toLowerCase();
  const traceDir = issueKey
    ? path.join(rootDir, 'workspace', 'issues', issueKey, 'trace')
    : path.join(rootDir, 'workspace', 'adhoc', 'webperf', 'trace');
  fs.mkdirSync(traceDir, { recursive: true });
  const outputFile = path.join(traceDir, 'webperf-metrics.json');

  const abBin = enginePref !== 'playwright' ? resolveAgentBrowserBin(process.env) : null;
  if (abBin) {
    const sess = `webperf-${(issueKey || 'adhoc').toLowerCase()}-${Date.now().toString(36)}`;
    try {
      const opened = await execAgentBrowser(abBin, ['--session', sess, 'open', '--', url], { cwd: rootDir, env: process.env, timeoutMs: 45000 });
      if (opened.exitCode === 0) {
        const vitalsRes = await execAgentBrowser(abBin, ['--session', sess, 'vitals'], { cwd: rootDir, env: process.env, timeoutMs: 30000 });
        const errorsRes = await execAgentBrowser(abBin, ['--session', sess, 'errors'], { cwd: rootDir, env: process.env, timeoutMs: 15000 });
        await execAgentBrowser(abBin, ['--session', sess, 'close'], { cwd: rootDir, env: process.env, timeoutMs: 10000 });
        if (vitalsRes.exitCode === 0 && vitalsRes.stdout) {
          let parsedVitals = vitalsRes.stdout;
          try { parsedVitals = JSON.parse(vitalsRes.stdout); } catch (_) {}
          const report = {
            ok: true,
            url,
            issueKey: issueKey || null,
            engine: 'agent-browser',
            vitals: parsedVitals,
            errorsRaw: errorsRes.stdout || '',
            capturedAt: new Date().toISOString(),
            outputFile
          };
          fs.writeFileSync(outputFile, JSON.stringify(report, null, 2), 'utf8');
          return { status: 200, body: { ...report, exitCode: 0, executedVia: 'host-bridge:agent-browser' } };
        }
      }
      await execAgentBrowser(abBin, ['--session', sess, 'close'], { cwd: rootDir, env: process.env, timeoutMs: 10000 });
    } catch (_) {}
  }

  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    return {
      status: 200,
      body: { ok: false, exitCode: 1, url, stderr: `Không tìm thấy Playwright/agent-browser trên Host: ${err.message}`, executedVia: 'host-bridge' }
    };
  }

  const consoleErrors = [];
  const pageErrors = [];
  let browser;
  try {
    const allowInsecure = String(process.env.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true' ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
    browser = await launchHostChromium({ chromium, headless: true, slowMo: 0, env: process.env });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: allowInsecure });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => { pageErrors.push(String(e?.message || e).slice(0, 300)); });
    await page.addInitScript(() => {
      window.__cwv = { lcpMs: null, cls: 0 };
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) window.__cwv.lcpMs = Math.round(last.startTime);
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      } catch (_) {}
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (!e.hadRecentInput) window.__cwv.cls += e.value || 0;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch (_) {}
    });
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      const res = performance.getEntriesByType('resource');
      const totalBytes = res.reduce((acc, r) => acc + (r.transferSize || 0), 0);
      return {
        title: document.title || '',
        ttfbMs: nav ? Math.round(nav.responseStart) : null,
        fcpMs: fcp ? Math.round(fcp.startTime) : null,
        lcpMs: window.__cwv?.lcpMs ?? null,
        cls: Number((window.__cwv?.cls || 0).toFixed(4)),
        domLoadMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadMs: nav ? Math.round(nav.loadEventEnd) : null,
        resourceCount: res.length,
        totalTransferKB: Math.round(totalBytes / 1024)
      };
    });
    const report = {
      ok: true,
      url,
      issueKey: issueKey || null,
      engine: 'playwright',
      vitals: metrics,
      consoleErrors,
      pageErrors,
      capturedAt: new Date().toISOString(),
      outputFile
    };
    fs.writeFileSync(outputFile, JSON.stringify(report, null, 2), 'utf8');
    return { status: 200, body: { ...report, exitCode: 0, executedVia: 'host-bridge:playwright' } };
  } catch (err) {
    return {
      status: 200,
      body: { ok: false, exitCode: 1, url, stderr: err.message || String(err), consoleErrors, pageErrors, executedVia: 'host-bridge:playwright' }
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
