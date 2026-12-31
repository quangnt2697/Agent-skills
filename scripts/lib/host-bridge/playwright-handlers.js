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
import { createRequire } from 'node:module';
import {
  ISSUE_KEY_RE,
  isBlockedSsrfUrlAsync,
  isPathInsideRoots,
  parseDotenvFile,
  resolveHostProjectDir,
  translateContainerPath
} from '../projects-config.js';

const requireShared = createRequire(import.meta.url);
const { sanitizeHarObject: __sanitizeHarObject } = requireShared('../qa/report-formatter.cjs');
function requireSanitizeHar(filePath) {
  const har = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  __sanitizeHarObject(har);
  fs.writeFileSync(filePath, JSON.stringify(har, null, 2) + '\n', 'utf8');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..');

const SESSION_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ALLOWED_AGENT_BROWSER_ACTIONS = new Set([
  'open', 'snapshot', 'click', 'fill', 'type', 'press', 'hover', 'select',
  'screenshot', 'diff', 'get', 'console', 'errors', 'vitals', 'a11y',
  'profiler', 'trace', 'network', 'set', 'state-save', 'state-load', 'close'
]);

let __agentBrowserCache = { at: 0, key: '', value: null };

export function resolveAgentBrowserBin(env = process.env) {
  const cacheKey = String(env.AGENT_BROWSER_BIN || '');
  if (__agentBrowserCache.key === cacheKey && Date.now() - __agentBrowserCache.at < 5 * 60 * 1000) {
    return __agentBrowserCache.value;
  }
  const candidates = [
    env.AGENT_BROWSER_BIN,
    '/opt/homebrew/bin/agent-browser',
    '/usr/local/bin/agent-browser'
  ].filter(Boolean);
  let found = null;
  for (const c of candidates) {
    if (fs.existsSync(c)) { found = c; break; }
  }
  if (!found) {
    const probe = spawnSync('which', ['agent-browser'], { encoding: 'utf8', timeout: 2000, env });
    if (probe.status === 0 && probe.stdout && probe.stdout.trim()) {
      found = probe.stdout.trim().split('\n')[0];
    }
  }
  __agentBrowserCache = { at: Date.now(), key: cacheKey, value: found };
  return found;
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

function sanitizeHarFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    requireSanitizeHar(filePath);
  } catch (_) {}
}

async function probeUrlHead(targetUrl, timeoutMs = 5000, ssrfOpts = {}) {
  if (!targetUrl || await isBlockedSsrfUrlAsync(targetUrl, ssrfOpts)) {
    return { ok: false, status: 0, reason: targetUrl ? 'blocked_ssrf_url' : 'empty_url' };
  }
  return await new Promise((resolve) => {
    try {
      const parsed = new URL(targetUrl);
      const lib = parsed.protocol === 'https:' ? https : http;
      const allowInsecure = String(process.env.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true';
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
  const ssrfOpts = { allowlistRaw: mergedEnv.SSRF_ALLOWLIST_HOSTS };

  if (urlOverride && (!/^https?:\/\//i.test(urlOverride) || await isBlockedSsrfUrlAsync(urlOverride, ssrfOpts))) {
    return { status: 400, body: { success: false, error: 'urlOverride phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
  }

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
    probeStatus = await probeUrlHead(issueKeyUrl, 5000, ssrfOpts);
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

  const rawLoginUrl = payload.loginUrl ? String(payload.loginUrl).trim() : '';
  if (rawLoginUrl && (!/^https?:\/\//i.test(rawLoginUrl) || await isBlockedSsrfUrlAsync(rawLoginUrl, ssrfOpts))) {
    return { status: 400, body: { success: false, error: 'loginUrl phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
  }

  const resolvedAuthType = String(
    payload.authType || (/dadmin|admin|dashboard/i.test(resolvedUrl) ? 'dashboard' : 'trading')
  ).toLowerCase().trim();

  const explicitUser = String(payload.username || payload.tradingUsername || '').trim();
  const explicitPass = String(payload.password || payload.tradingPassword || '').trim();
  // Chỉ coi là credentials caller tự cung cấp khi có ĐỦ cả username lẫn password;
  // nếu thiếu 1 trường thì trường còn lại sẽ lấy từ .env nên vẫn phải qua trusted-origin guard.
  const usesEnvCreds = !explicitUser || !explicitPass;
  const tradingUsername = explicitUser || (resolvedAuthType === 'dashboard'
    ? String(mergedEnv.DASHBOARD_USERNAME || mergedEnv.TRADING_UAT_USERNAME || '').trim()
    : String(mergedEnv.TRADING_UAT_USERNAME || mergedEnv.DASHBOARD_USERNAME || '').trim());
  const tradingPassword = explicitPass || (resolvedAuthType === 'dashboard'
    ? String(mergedEnv.DASHBOARD_PASSWORD || mergedEnv.TRADING_UAT_PASSWORD || '').trim()
    : String(mergedEnv.TRADING_UAT_PASSWORD || mergedEnv.DASHBOARD_PASSWORD || '').trim());
  const skipLogin = payload.skipLogin !== undefined
    ? Boolean(payload.skipLogin)
    : Boolean(urlOverride && (!tradingUsername || !tradingPassword));

  const loginUrl = rawLoginUrl || (urlOverride ? resolvedUrl : `${resolvedUrl}/login`);
  const targetUrl = urlOverride
    ? resolvedUrl
    : (targetPage === 'home' || !targetPage ? resolvedUrl : `${resolvedUrl}/${targetPage}`);

  if (await isBlockedSsrfUrlAsync(targetUrl, ssrfOpts) || (!skipLogin && await isBlockedSsrfUrlAsync(loginUrl, ssrfOpts))) {
    return { status: 400, body: { success: false, error: 'URL đích hoặc loginUrl thuộc địa chỉ bị chặn SSRF.' } };
  }

  // Khi dùng credentials từ .env, chỉ cho phép auto-login vào origin thuộc cấu hình UAT/Dashboard tin cậy
  if (!skipLogin && usesEnvCreds) {
    const trustedOrigins = new Set();
    for (const rawTrusted of [mergedEnv.WEB_BASE_URL, mergedEnv.DASHBOARD_URL, issueKeyUrl]) {
      if (!rawTrusted) continue;
      try { trustedOrigins.add(new URL(rawTrusted).origin); } catch (_) {}
    }
    let loginOrigin = '';
    let loginHost = '';
    try {
      const parsedLogin = new URL(loginUrl);
      loginOrigin = parsedLogin.origin;
      loginHost = parsedLogin.hostname.toLowerCase();
    } catch (_) {}
    const allowlistHosts = String(mergedEnv.SSRF_ALLOWLIST_HOSTS || process.env.SSRF_ALLOWLIST_HOSTS || '')
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const inAllowlist = allowlistHosts.some((a) => (a.startsWith('*.') ? loginHost.endsWith(a.slice(1)) : loginHost === a));
    if (!trustedOrigins.has(loginOrigin) && !inAllowlist) {
      return {
        status: 403,
        body: {
          success: false,
          error: trustedOrigins.size === 0 && allowlistHosts.length === 0
            ? `Chưa cấu hình WEB_BASE_URL / DASHBOARD_URL / ISSUE_KEY_URL hoặc SSRF_ALLOWLIST_HOSTS để xác thực origin auto-login (${loginOrigin || loginUrl}). Truyền skipLogin: true nếu chỉ muốn quét trang công khai.`
            : `Từ chối tự động điền credentials .env vào origin không tin cậy (${loginOrigin || loginUrl}). Truyền skipLogin: true nếu chỉ muốn quét trang công khai.`
        }
      };
    }
  }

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
        authType: resolvedAuthType,
        stderr: `Thiếu credentials cho authType="${resolvedAuthType}" (TRADING_UAT_USERNAME/TRADING_UAT_PASSWORD hoặc DASHBOARD_USERNAME/PASSWORD trong .env; truyền skipLogin: true nếu trang không cần đăng nhập).`,
        executedVia: 'host-bridge'
      }
    };
  }

  const scopeSelector = String(payload.scopeSelector || '').trim();
  const maxLocators = Math.min(Math.max(Number(payload.maxLocators) || 250, 20), 500);
  const verifyUniqueness = payload.verifyUniqueness !== false;
  const steps = Array.isArray(payload.steps) ? payload.steps.slice(0, 15) : [];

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

  const result = {
    issueKey,
    project,
    targetPage,
    authType: resolvedAuthType,
    scopeSelector: scopeSelector || null,
    resolvedUrl,
    finalUrl: targetUrl,
    pageTitle: '',
    urlSource,
    issueKeyUrl,
    webBaseUrl,
    probeStatus,
    skipLogin,
    loginSuccess: false,
    stepsExecuted: [],
    headings: [],
    visibleTextSample: '',
    consoleErrors: [],
    pageErrors: [],
    locators: {},
    locatorsByRegion: { modal: [], form: [], table: [], nav: [], main: [] },
    strictModeWarnings: [],
    errors: [],
    capturedAt: new Date().toISOString()
  };

  let browser;
  try {
    const allowInsecure = String(mergedEnv.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true';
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
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.screenshot({ path: screenshotBefore }).catch(() => {});

      const loginCandidates = [
        {
          key: 'username_input',
          tries: [
            'getByPlaceholder:Tên đăng nhập',
            'getByLabel:Tên đăng nhập',
            'getByLabel:Username',
            'getByPlaceholder:Tài khoản',
            'locator:input[placeholder*="Tên đăng nhập"]',
            'locator:input[name="username"]',
            'locator:input[type="text"]'
          ]
        },
        {
          key: 'password_input',
          tries: [
            'getByPlaceholder:Mật khẩu',
            'getByLabel:Mật khẩu',
            'getByLabel:Password',
            'locator:input[placeholder*="Mật khẩu"]',
            'locator:input[type="password"]'
          ]
        },
        {
          key: 'login_button',
          tries: [
            'getByRole:button|Đăng nhập',
            'getByRole:button|Login',
            'locator:button[type="submit"]'
          ]
        }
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
        const preLoginUrl = page.url();
        await resolveEl(loginLoc.username_input).fill(tradingUsername);
        await resolveEl(loginLoc.password_input).fill(tradingPassword);
        await resolveEl(loginLoc.login_button).click();
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(800);

        // Xác minh đăng nhập thật (Fail-Fast — chống pass ảo khi vẫn đứng ở form login hoặc hiện lỗi)
        const postLoginUrl = page.url();
        const stillHasPasswordInput = (await page.locator('input[type="password"]:visible').count().catch(() => 0)) > 0;
        const loginAlertText = await page.locator('.ant-alert-error:visible, .ant-message-error:visible, [role="alert"]:visible').first().innerText().catch(() => '');
        const stayedOnLoginPage = stillHasPasswordInput && (/\/login\b/i.test(postLoginUrl) || postLoginUrl === preLoginUrl);

        if (stayedOnLoginPage) {
          result.loginSuccess = false;
          result.errors.push(`Đăng nhập thất bại (vẫn ở trang login: ${postLoginUrl}${loginAlertText ? ` | lỗi: ${loginAlertText.trim().slice(0, 120)}` : ''})`);
        } else {
          result.loginSuccess = true;
        }
      } else {
        result.errors.push('Không tìm đủ locator login form (username/password/button)');
      }

      if (result.loginSuccess && targetUrl.replace(/\/$/, '') !== page.url().replace(/\/$/, '')) {
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: playwrightTimeout });
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      }
    } else {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: playwrightTimeout });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    }

    // Thực thi các bước tương tác bổ sung (mở menu, tab, modal, dropdown...) trước khi dump
    for (const step of steps) {
      const act = String(step?.action || '').toLowerCase().trim();
      const stepTimeout = Math.min(Math.max(Number(step?.timeoutMs) || 8000, 1000), 30000);
      try {
        const resolveStepLoc = () => {
          if (step.role) return page.getByRole(String(step.role), step.name ? { name: String(step.name) } : undefined).first();
          if (step.label) return page.getByLabel(String(step.label)).first();
          if (step.placeholder) return page.getByPlaceholder(String(step.placeholder)).first();
          if (step.text) return page.getByText(String(step.text)).first();
          return page.locator(String(step.selector || '')).first();
        };
        if (act === 'goto' && step.url) {
          if (!/^https?:\/\//i.test(step.url) || await isBlockedSsrfUrlAsync(step.url, ssrfOpts)) {
            throw new Error(`URL không hợp lệ trong step goto: ${step.url}`);
          }
          await page.goto(step.url, { waitUntil: 'domcontentloaded', timeout: stepTimeout });
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        } else if (act === 'click') {
          await resolveStepLoc().click({ timeout: stepTimeout });
          await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        } else if (act === 'fill') {
          await resolveStepLoc().fill(String(step.value ?? ''), { timeout: stepTimeout });
        } else if (act === 'press') {
          await page.keyboard.press(String(step.key || 'Enter'));
        } else if (act === 'waitforselector' && step.selector) {
          await page.waitForSelector(String(step.selector), { state: 'visible', timeout: stepTimeout });
        }
        result.stepsExecuted.push({ action: act, ok: true });
      } catch (stepErr) {
        result.stepsExecuted.push({ action: act, ok: false, error: stepErr.message || String(stepErr) });
      }
    }

    await page.screenshot({ path: screenshotAfter }).catch(() => {});

    result.finalUrl = page.url();
    result.pageTitle = await page.title().catch(() => '');

    const snapshot = await page.evaluate(({ scopeSel, maxItems }) => {
      const root = (scopeSel && document.querySelector(scopeSel)) || document;
      const headings = Array.from(root.querySelectorAll('h1, h2, h3, [role="heading"]'))
        .map((h) => (h.innerText || '').trim())
        .filter(Boolean)
        .slice(0, 25);
      const visibleTextSample = (document.body && document.body.innerText ? document.body.innerText : '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);

      const getCleanText = (el) => {
        const clone = el.cloneNode(true);
        clone.querySelectorAll('svg, [role="img"], .anticon, [aria-hidden="true"]').forEach((n) => n.remove());
        return (clone.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      };

      const getAssociatedLabel = (el) => {
        const ariaLabel = (el.getAttribute('aria-label') || '').trim();
        if (ariaLabel) return ariaLabel;
        const labelledBy = (el.getAttribute('aria-labelledby') || '').trim();
        if (labelledBy) {
          const refEl = document.getElementById(labelledBy.split(/\s+/)[0]);
          if (refEl) return (refEl.innerText || refEl.textContent || '').replace(/\s*:\s*$/, '').trim();
        }
        const id = (el.getAttribute('id') || '').trim();
        if (id) {
          const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
          if (lbl) return (lbl.innerText || lbl.textContent || '').replace(/\s*:\s*$/, '').trim();
        }
        const wrapLabel = el.closest('label');
        if (wrapLabel) return getCleanText(wrapLabel).replace(/\s*:\s*$/, '').trim();
        const antFormItem = el.closest('.ant-form-item');
        if (antFormItem) {
          const antLabel = antFormItem.querySelector('.ant-form-item-label label');
          if (antLabel) return (antLabel.innerText || antLabel.textContent || '').replace(/\s*:\s*$/, '').trim();
        }
        return '';
      };

      const detectRegion = (el) => {
        if (el.closest('[role="dialog"], .ant-modal-content, .MuiDialog-root, .ant-drawer-content')) return 'modal';
        if (el.closest('table, .ant-table, [role="table"], [role="grid"]')) return 'table';
        if (el.closest('form, .ant-form')) return 'form';
        if (el.closest('nav, aside, header, .ant-layout-sider, .ant-layout-header')) return 'nav';
        return 'main';
      };

      const selectorList = [
        '[data-testid]',
        'button',
        'a[href]',
        'input:not([type="hidden"])',
        'select',
        'textarea',
        '[role="button"]',
        '[role="link"]',
        '[role="tab"]',
        '[role="menuitem"]',
        '[role="combobox"]',
        '[role="checkbox"]',
        '[role="radio"]',
        '[role="switch"]',
        '[role="option"]',
        '[role="dialog"]',
        '[role="alert"]',
        '[role="heading"]',
        'th',
        '.ant-select',
        '.ant-picker'
      ];

      const seenNodes = new Set();
      const elems = [];

      for (const sel of selectorList) {
        for (const el of root.querySelectorAll(sel)) {
          if (seenNodes.has(el)) continue;
          seenNodes.add(el);
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          const isVisible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
          if (!isVisible) continue;

          const tag = el.tagName.toLowerCase();
          const id = (el.getAttribute('id') || '').trim();
          const roleAttr = (el.getAttribute('role') || '').trim();
          const role = roleAttr || (tag === 'a' ? 'link' : (tag === 'th' ? 'columnheader' : tag));
          const ariaLabel = (el.getAttribute('aria-label') || '').trim();
          const associatedLabel = getAssociatedLabel(el);
          const placeholder = (el.getAttribute('placeholder') || '').trim();
          const name = (el.getAttribute('name') || '').trim();
          const testId = (el.getAttribute('data-testid') || '').trim();
          const href = tag === 'a' ? (el.getAttribute('href') || '').trim() : '';
          const cleanText = getCleanText(el);
          const innerText = (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          const displayText = cleanText || innerText;

          if (!associatedLabel && !ariaLabel && !placeholder && !name && !testId && !id && !displayText) continue;

          const candidates = [];
          if (testId) {
            candidates.push({ strategy: 'testId', arg: testId, code: `page.get_by_test_id(${JSON.stringify(testId)})` });
          }
          if (['button', 'link', 'tab', 'menuitem', 'heading', 'columnheader', 'dialog', 'alert', 'checkbox', 'radio', 'switch', 'option'].includes(role) && displayText) {
            candidates.push({
              strategy: 'role',
              role,
              name: displayText.slice(0, 50),
              code: `page.get_by_role(${JSON.stringify(role)}, name=${JSON.stringify(displayText.slice(0, 50))})`
            });
          }
          if (['input', 'textarea', 'select'].includes(tag) || role === 'combobox') {
            if (associatedLabel) {
              candidates.push({ strategy: 'label', arg: associatedLabel, code: `page.get_by_label(${JSON.stringify(associatedLabel)})` });
            }
            if (placeholder) {
              candidates.push({ strategy: 'placeholder', arg: placeholder, code: `page.get_by_placeholder(${JSON.stringify(placeholder)})` });
            }
          } else if (ariaLabel && !displayText) {
            candidates.push({ strategy: 'label', arg: ariaLabel, code: `page.get_by_label(${JSON.stringify(ariaLabel)})` });
          }
          if (id && !/^\d|:r[0-9a-z]+:/i.test(id)) {
            candidates.push({ strategy: 'css', selector: `#${CSS.escape(id)}`, code: `page.locator(${JSON.stringify(`#${id}`)})` });
          }
          if (name) {
            candidates.push({ strategy: 'css', selector: `[name="${name}"]`, code: `page.locator(${JSON.stringify(`[name="${name}"]`)})` });
          }
          if (href && href !== '#' && !href.startsWith('javascript:')) {
            const safeHref = href.slice(0, 80);
            candidates.push({ strategy: 'css', selector: `a[href="${safeHref}"]`, code: `page.locator(${JSON.stringify(`a[href="${safeHref}"]`)})` });
          }

          if (candidates.length === 0) continue;
          const region = detectRegion(el);
          elems.push({
            tag,
            role,
            region,
            id,
            ariaLabel,
            associatedLabel,
            placeholder,
            name,
            testId,
            innerText: displayText,
            playwright_code: candidates[0].code,
            candidates,
            isVisible: true
          });
          if (elems.length >= maxItems) break;
        }
        if (elems.length >= maxItems) break;
      }
      return { headings, visibleTextSample, elems };
    }, { scopeSel: scopeSelector, maxItems: maxLocators });

    // Kiểm chứng tính duy nhất (Strict-Mode Uniqueness Verification) bằng Playwright thật
    const resolveCandidateLocator = (cand) => {
      if (cand.strategy === 'testId') return page.getByTestId(cand.arg);
      if (cand.strategy === 'role') return page.getByRole(cand.role, { name: cand.name });
      if (cand.strategy === 'label') return page.getByLabel(cand.arg);
      if (cand.strategy === 'placeholder') return page.getByPlaceholder(cand.arg);
      if (cand.strategy === 'css') return page.locator(cand.selector);
      return null;
    };

    const verifiedElems = [];
    for (let i = 0; i < snapshot.elems.length; i++) {
      const item = snapshot.elems[i];
      let chosenCode = item.playwright_code;
      let matchCount = null;
      let verified = false;
      let unique = false;

      if (verifyUniqueness && i < 120) {
        let bestFallback = null;
        for (const cand of item.candidates || []) {
          try {
            const loc = resolveCandidateLocator(cand);
            if (!loc) continue;
            const cnt = await loc.count();
            if (cnt === 1) {
              chosenCode = cand.code;
              matchCount = 1;
              verified = true;
              unique = true;
              break;
            }
            if (cnt > 0 && (!bestFallback || cnt < bestFallback.cnt)) {
              bestFallback = { code: cand.code, cnt };
            }
          } catch (_) {}
        }
        if (!unique && bestFallback) {
          chosenCode = bestFallback.code;
          matchCount = bestFallback.cnt;
          verified = true;
          result.strictModeWarnings.push(
            `[${item.region}] Locator trùng lặp (${bestFallback.cnt} matches): ${chosenCode} — nên thu hẹp scope hoặc dùng .filter()/.nth()`
          );
        }
      }

      const { candidates: _dropCandidates, ...cleanItem } = item;
      const finalItem = {
        ...cleanItem,
        playwright_code: chosenCode,
        verified,
        unique,
        matchCount
      };
      verifiedElems.push(finalItem);
      if (result.locatorsByRegion[finalItem.region]) {
        result.locatorsByRegion[finalItem.region].push(finalItem);
      }
    }

    result.headings = snapshot.headings;
    result.visibleTextSample = snapshot.visibleTextSample;
    result.locators[targetPage] = verifiedElems;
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
      authType: resolvedAuthType,
      scopeSelector: scopeSelector || null,
      issueKeyUrl,
      webBaseUrl,
      resolvedUrl,
      finalUrl: result.finalUrl,
      pageTitle: result.pageTitle,
      urlSource,
      probeStatus,
      skipLogin,
      loginSuccess: result.loginSuccess,
      stepsExecuted: result.stepsExecuted,
      locatorCount: pageLocators.length,
      uniqueLocatorCount: pageLocators.filter(l => l.unique).length,
      strictModeWarnings: result.strictModeWarnings.slice(0, 30),
      regionCounts: Object.fromEntries(Object.entries(result.locatorsByRegion).map(([k, v]) => [k, v.length])),
      headings: result.headings,
      visibleTextSample: result.visibleTextSample,
      consoleErrors: result.consoleErrors,
      pageErrors: result.pageErrors,
      outputFile,
      screenshotBefore: skipLogin ? '' : screenshotBefore,
      screenshotAfter,
      locatorsData: result,
      login_locators: result.locators.login || {},
      page_locators: pageLocators.slice(0, 150),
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
    const translatedTarget = rawTarget ? translateContainerPath(String(rawTarget), rootDir) : '';
    const target = translatedTarget
      ? (path.isAbsolute(translatedTarget) ? path.resolve(translatedTarget) : path.resolve(rootDir, translatedTarget))
      : path.resolve(rootDir, defaultRel);
    if (!isPathInsideRoots(target, allowedWriteRoots)) return null;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  };

  const cliArgs = ['--session', session];
  let harOutputPath = '';
  const safeFlagValue = (val, label) => {
    const str = String(val);
    if (str.startsWith('-')) return { error: `${label} không được bắt đầu bằng '-' (chống CLI flag injection)` };
    return { value: str };
  };
  const rootEnv = parseDotenvFile(path.join(rootDir, '.env'));
  const ssrfOpts = { allowlistRaw: rootEnv.SSRF_ALLOWLIST_HOSTS };
  const rawUrl = String(payload.url || '').trim();
  if (action === 'open') {
    if (!/^https?:\/\//i.test(rawUrl) || await isBlockedSsrfUrlAsync(rawUrl, ssrfOpts)) {
      return { status: 400, body: { ok: false, error: 'URL phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
    }
    cliArgs.push('open', '--', rawUrl);
  } else if (action === 'snapshot') {
    cliArgs.push('snapshot');
    if (payload.interactive !== false) cliArgs.push('-i');
    if (payload.selector) {
      const sel = safeFlagValue(payload.selector, 'selector');
      if (sel.error) return { status: 400, body: { ok: false, error: sel.error } };
      cliArgs.push('--selector', sel.value);
    }
  } else if (action === 'click' || action === 'hover') {
    if (!payload.target) return { status: 400, body: { ok: false, error: `Thiếu target cho action ${action}` } };
    cliArgs.push(action, '--', String(payload.target));
  } else if (action === 'fill' || action === 'type') {
    if (!payload.target || payload.value === undefined) {
      return { status: 400, body: { ok: false, error: `Thiếu target/value cho action ${action}` } };
    }
    cliArgs.push(action, '--', String(payload.target), String(payload.value));
  } else if (action === 'select') {
    if (!payload.target || payload.value === undefined) {
      return { status: 400, body: { ok: false, error: `Thiếu target/value cho action ${action}` } };
    }
    cliArgs.push('select', '--', String(payload.target), String(payload.value));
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
    if (payload.selector) {
      const sel = safeFlagValue(payload.selector, 'selector');
      if (sel.error) return { status: 400, body: { ok: false, error: sel.error } };
      cliArgs.push('--selector', sel.value);
    }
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
    if (sub === 'stop') {
      const ext = action === 'trace' ? 'zip' : 'json';
      const outPath = resolveSafeOutput(payload.outputPath, path.join('.cache', 'browser-state', `${session}-${action}.${ext}`));
      if (!outPath) return { status: 403, body: { ok: false, error: 'outputPath nằm ngoài workspace/ hoặc .cache/browser-state/' } };
      cliArgs.push('--', outPath);
    }
  } else if (action === 'network') {
    const sub = String(payload.subcommand || 'requests').trim().toLowerCase();
    if (!['requests', 'request', 'har', 'route', 'unroute'].includes(sub)) {
      return { status: 400, body: { ok: false, error: `network subcommand không hợp lệ: ${sub}` } };
    }
    if (sub === 'requests') {
      cliArgs.push('network', 'requests');
      if (payload.clear) cliArgs.push('--clear');
      if (payload.filter) {
        const flt = safeFlagValue(payload.filter, 'filter');
        if (flt.error) return { status: 400, body: { ok: false, error: flt.error } };
        cliArgs.push('--filter', flt.value);
      }
    } else if (sub === 'request') {
      if (!payload.requestId) return { status: 400, body: { ok: false, error: 'Thiếu requestId cho network request' } };
      cliArgs.push('network', 'request', '--', String(payload.requestId));
    } else if (sub === 'har') {
      const harSub = String(payload.harAction || payload.mode || 'stop').trim().toLowerCase();
      if (!['start', 'stop'].includes(harSub)) {
        return { status: 400, body: { ok: false, error: 'harAction phải là start hoặc stop' } };
      }
      cliArgs.push('network', 'har', harSub);
      if (harSub === 'start') {
        if (payload.content && ['all', 'none'].includes(String(payload.content))) {
          cliArgs.push('--content', String(payload.content));
        }
      } else {
        const harPath = resolveSafeOutput(payload.outputPath, path.join('.cache', 'browser-state', `${session}.har`));
        if (!harPath) return { status: 403, body: { ok: false, error: 'outputPath nằm ngoài workspace/ hoặc .cache/browser-state/' } };
        harOutputPath = harPath;
        cliArgs.push('--', harPath);
      }
    } else if (sub === 'route') {
      if (!payload.url) return { status: 400, body: { ok: false, error: 'Thiếu url pattern cho network route' } };
      cliArgs.push('network', 'route');
      if (payload.abort) cliArgs.push('--abort');
      if (payload.body !== undefined) {
        const bodyStr = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
        const bodyArg = safeFlagValue(bodyStr, 'body');
        if (bodyArg.error) return { status: 400, body: { ok: false, error: bodyArg.error } };
        cliArgs.push('--body', bodyArg.value);
      }
      if (payload.allowOrigin) {
        const origin = safeFlagValue(payload.allowOrigin, 'allowOrigin');
        if (origin.error) return { status: 400, body: { ok: false, error: origin.error } };
        cliArgs.push('--allow-origin', origin.value);
      }
      if (payload.resourceType) {
        const rtype = safeFlagValue(payload.resourceType, 'resourceType');
        if (rtype.error) return { status: 400, body: { ok: false, error: rtype.error } };
        cliArgs.push('--resource-type', rtype.value);
      }
      cliArgs.push('--', String(payload.url));
    } else if (sub === 'unroute') {
      cliArgs.push('network', 'unroute');
      if (payload.url) cliArgs.push('--', String(payload.url));
    }
  } else if (action === 'set') {
    const setting = String(payload.setting || '').trim().toLowerCase();
    if (!['offline', 'viewport', 'media', 'headers'].includes(setting)) {
      return { status: 400, body: { ok: false, error: `set setting không hợp lệ: ${setting || '(trống)'}` } };
    }
    cliArgs.push('set', setting);
    if (setting === 'offline') {
      const val = payload.value === true || String(payload.value).toLowerCase() === 'on' ? 'on'
        : (payload.value === false || String(payload.value).toLowerCase() === 'off' ? 'off' : '');
      if (!val) return { status: 400, body: { ok: false, error: 'set offline yêu cầu value là on|off' } };
      cliArgs.push('--', val);
    } else if (setting === 'viewport') {
      const w = Number(payload.width);
      const h = Number(payload.height);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        return { status: 400, body: { ok: false, error: 'set viewport yêu cầu width/height dương hợp lệ' } };
      }
      cliArgs.push('--', String(Math.round(w)), String(Math.round(h)));
      if (payload.scale !== undefined) {
        const sc = Number(payload.scale);
        if (!Number.isFinite(sc) || sc <= 0) return { status: 400, body: { ok: false, error: 'scale không hợp lệ' } };
        cliArgs.push(String(sc));
      }
    } else if (setting === 'media') {
      const mode = String(payload.value || '').trim().toLowerCase();
      if (!['dark', 'light'].includes(mode)) {
        return { status: 400, body: { ok: false, error: 'set media yêu cầu value là dark|light' } };
      }
      cliArgs.push('--', mode);
      if (payload.reducedMotion) cliArgs.push('reduced-motion');
    } else if (setting === 'headers') {
      if (!payload.headers) return { status: 400, body: { ok: false, error: 'Thiếu headers cho set headers' } };
      const jsonHeaders = typeof payload.headers === 'string' ? payload.headers : JSON.stringify(payload.headers);
      cliArgs.push('--', jsonHeaders);
    }
  } else {
    cliArgs.push(action);
  }

  const timeoutMs = Math.min(Math.max(Number(payload.timeoutMs) || 45000, 3000), 180000);
  const res = await execAgentBrowser(bin, cliArgs, { cwd: rootDir, env: process.env, timeoutMs });
  if (harOutputPath) sanitizeHarFile(harOutputPath);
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
  const ssrfOpts = { allowlistRaw: parseDotenvFile(path.join(rootDir, '.env')).SSRF_ALLOWLIST_HOSTS };
  if (!/^https?:\/\//i.test(url) || await isBlockedSsrfUrlAsync(url, ssrfOpts)) {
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
    const allowInsecure = String(process.env.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true';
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

export async function handleRenderHtml(payload = {}, rootDir = DEFAULT_ROOT) {
  const rawSrc = translateContainerPath(String(payload.srcPath || '').trim(), rootDir);
  const rawOut = translateContainerPath(String(payload.outPath || '').trim(), rootDir);
  if (!rawSrc || !rawOut) {
    return { status: 400, body: { success: false, error: 'Thiếu srcPath hoặc outPath.' } };
  }

  const kind = String(payload.kind || 'mockup').trim().toLowerCase();
  if (!['mockup', 'diagram'].includes(kind)) {
    return { status: 400, body: { success: false, error: `kind không hợp lệ: ${kind} (chỉ hỗ trợ mockup | diagram)` } };
  }

  const rawProject = String(payload.project || '').trim();
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  const { cwd, allowedRoots } = resolveHostProjectDir({ issueKey: issueKey || 'RENDER', project: rawProject, rootDir });
  const resolvedSrc = path.isAbsolute(rawSrc) ? path.resolve(rawSrc) : path.resolve(cwd, rawSrc);
  const resolvedOut = path.isAbsolute(rawOut) ? path.resolve(rawOut) : path.resolve(cwd, rawOut);

  if (!isPathInsideRoots(resolvedSrc, allowedRoots) || !isPathInsideRoots(resolvedOut, allowedRoots)) {
    return { status: 403, body: { success: false, error: 'srcPath hoặc outPath nằm ngoài phạm vi workspace được phép.' } };
  }
  if (!fs.existsSync(resolvedSrc)) {
    return { status: 404, body: { success: false, error: `Không tìm thấy file nguồn HTML: ${resolvedSrc}` } };
  }

  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    return { status: 200, body: { success: false, error: `Không tìm thấy Playwright trên Host: ${err.message}`, executedVia: 'host-bridge' } };
  }

  const scale = Math.min(Math.max(parseFloat(payload.scale) || 2.0, 1.0), 4.0);
  const mode = String(payload.mode || 'fit').trim().toLowerCase();
  const stateArg = String(payload.state || 'all').trim().toLowerCase();
  const transparent = payload.transparent !== undefined ? Boolean(payload.transparent) : (kind === 'diagram');
  const outDir = path.dirname(resolvedOut);
  fs.mkdirSync(outDir, { recursive: true });

  let viewport;
  if (kind === 'diagram') {
    const vpW = Math.max(1920, Number(payload.viewportWidth) || 1920);
    const vpH = Math.max(1080, Number(payload.viewportHeight) || 1080);
    viewport = { width: vpW, height: vpH };
  } else {
    viewport = mode === 'mobile'
      ? { width: 440, height: 950 }
      : { width: Math.max(1920, Number(payload.viewportWidth) || 1920), height: Math.max(1080, Number(payload.viewportHeight) || 1080) };
  }

  let browser;
  try {
    browser = await launchHostChromium({ chromium, headless: true, slowMo: 0, env: process.env });
    const context = await browser.newContext({ viewport, deviceScaleFactor: scale });
    const page = await context.newPage();

    await page.goto(`file://${resolvedSrc}`, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForFunction(() => document.fonts ? document.fonts.ready : true, { timeout: 5000 }).catch(() => {});

    if (kind === 'diagram') {
      const svg = page.locator('svg').first();
      if ((await svg.count()) > 0) {
        await svg.screenshot({ path: resolvedOut, omitBackground: transparent });
      } else {
        await page.screenshot({ path: resolvedOut, fullPage: true, omitBackground: transparent });
      }
      const stat = fs.existsSync(resolvedOut) ? fs.statSync(resolvedOut) : null;
      return {
        status: 200,
        body: {
          success: true,
          kind: 'diagram',
          source: resolvedSrc,
          output: resolvedOut,
          viewport,
          scale,
          transparent,
          bytes: stat ? stat.size : 0,
          executedVia: 'host-bridge:playwright'
        }
      };
    }

    await page.waitForFunction(() => {
      return window.__MOCKUP_READY__ === undefined || window.__MOCKUP_READY__ === true;
    }, { timeout: 3000 }).catch(() => {});

    await page.evaluate(() => {
      const selectorsToHide = [
        '.preview-toolbar',
        '.delta-legend-card',
        '.delta-table',
        '.delta-pin',
        '.delta-badge'
      ];
      selectorsToHide.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => {
          el.style.display = 'none';
        });
      });
    });

    const isMobileDom = await page.evaluate(() => {
      return Boolean(document.querySelector('.mobile-frame, .device-frame.mobile-mode'));
    });

    const layoutReport = await page.evaluate((expectedIsMobile) => {
      const issues = [];
      const docWidth = document.documentElement.scrollWidth;
      const winWidth = window.innerWidth;

      if (docWidth > winWidth + 8) {
        issues.push(`Tràn chiều ngang (Horizontal Overflow): scrollWidth (${docWidth}px) > viewport (${winWidth}px).`);
      }

      if (!expectedIsMobile) {
        const mainFrame = document.querySelector('.device-frame, #mockup-canvas, .workspace-layout, #root, .ant-layout') || document.body;
        const rect = mainFrame.getBoundingClientRect();
        if (rect.width < 1900) {
          issues.push(`Chiều rộng khung giao diện chính (${Math.round(rect.width)}px) nhỏ hơn chuẩn Full HD (1920px).`);
        }
      }

      document.querySelectorAll('table').forEach((tbl, idx) => {
        if (tbl.offsetParent === null) return;
        const parent = tbl.parentElement;
        if (parent) {
          const tblRect = tbl.getBoundingClientRect();
          const parentRect = parent.getBoundingClientRect();
          if (tblRect.width > parentRect.width + 8 && getComputedStyle(parent).overflowX === 'visible') {
            issues.push(`Bảng #${idx + 1} rộng (${Math.round(tblRect.width)}px) tràn khỏi khung chứa (${Math.round(parentRect.width)}px).`);
          }
        }
      });

      return {
        viewportWidth: winWidth,
        viewportHeight: window.innerHeight,
        scrollWidth: docWidth,
        scrollHeight: document.documentElement.scrollHeight,
        layoutValid: issues.length === 0,
        issues
      };
    }, mode === 'mobile' || isMobileDom);

    const frameLocator = page.locator('.device-frame, #mockup-canvas, .mockup-viewport, .workspace-layout, .mobile-frame').first();
    const count = await frameLocator.count();

    const captureToPath = async (targetFilePath) => {
      if (count > 0 && (mode === 'mobile' || isMobileDom)) {
        await frameLocator.screenshot({ path: targetFilePath, omitBackground: false });
      } else {
        await page.screenshot({ path: targetFilePath, fullPage: mode !== 'mobile' });
      }
    };

    const applyState = async (stateName) => {
      await page.evaluate((st) => {
        if (typeof window.switchState === 'function') {
          window.switchState(st);
        }
      }, stateName);
      await page.waitForTimeout(100);
    };

    const results = [];
    if (stateArg === 'all') {
      await applyState('default');
      const case1Path = path.join(outDir, 'mockup-case-1.png');
      await captureToPath(case1Path);
      results.push(case1Path);

      await captureToPath(resolvedOut);
      results.push(resolvedOut);

      await applyState('error');
      const case2Path = path.join(outDir, 'mockup-case-2.png');
      await captureToPath(case2Path);
      results.push(case2Path);

      await applyState('locked');
      const case3Path = path.join(outDir, 'mockup-case-3.png');
      await captureToPath(case3Path);
      results.push(case3Path);
    } else {
      await applyState(stateArg);
      await captureToPath(resolvedOut);
      results.push(resolvedOut);
    }

    return {
      status: 200,
      body: {
        success: true,
        kind: 'mockup',
        source: resolvedSrc,
        output: resolvedOut,
        state: stateArg,
        scale,
        mode,
        viewport,
        layout_check: layoutReport,
        generated_files: results,
        executedVia: 'host-bridge:playwright'
      }
    };
  } catch (err) {
    return {
      status: 200,
      body: { success: false, error: err.message || String(err), executedVia: 'host-bridge:playwright' }
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export async function handleCaptureAsisDom(payload = {}, rootDir = DEFAULT_ROOT) {
  const targetUrl = String(payload.url || '').trim();
  const rawOutDir = translateContainerPath(String(payload.outputDir || '').trim(), rootDir);
  if (!rawOutDir) {
    return { status: 400, body: { success: false, error: 'Thiếu outputDir.' } };
  }

  const rawProject = String(payload.project || '').trim();
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  const { cwd, allowedRoots } = resolveHostProjectDir({ issueKey: issueKey || 'ASIS', project: rawProject, rootDir });
  const resolvedOutDir = path.isAbsolute(rawOutDir) ? path.resolve(rawOutDir) : path.resolve(cwd, rawOutDir);

  if (!isPathInsideRoots(resolvedOutDir, allowedRoots)) {
    return { status: 403, body: { success: false, error: 'outputDir nằm ngoài phạm vi workspace được phép.' } };
  }

  const mergedEnv = {
    ...parseDotenvFile(path.join(rootDir, '.env')),
    ...parseDotenvFile(path.join(cwd, '.env')),
    ...process.env
  };
  const ssrfOpts = { allowlistRaw: mergedEnv.SSRF_ALLOWLIST_HOSTS };
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl) || await isBlockedSsrfUrlAsync(targetUrl, ssrfOpts)) {
    return { status: 400, body: { success: false, error: 'URL phải là http(s):// hợp lệ và không thuộc địa chỉ bị chặn.' } };
  }

  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    return { status: 200, body: { success: false, error: `Không tìm thấy Playwright trên Host: ${err.message}`, executedVia: 'host-bridge' } };
  }

  fs.mkdirSync(resolvedOutDir, { recursive: true });
  const baselinePng = path.join(resolvedOutDir, 'asis-baseline.png');
  const snapshotHtml = path.join(resolvedOutDir, 'asis-snapshot.html');
  const shouldLogin = Boolean(payload.login);

  let browser;
  try {
    const allowInsecure = String(mergedEnv.ALLOW_INSECURE_TLS || '').toLowerCase() === 'true';
    browser = await launchHostChromium({ chromium, headless: true, slowMo: 0, env: mergedEnv });
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 2.0,
      ignoreHTTPSErrors: allowInsecure
    });
    const page = await context.newPage();

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1500);

    let loginAttempted = false;
    if (shouldLogin) {
      const resolvedAuthType = String(
        payload.authType || (/dadmin|admin|dashboard/i.test(targetUrl) ? 'dashboard' : 'trading')
      ).toLowerCase().trim();
      const username = resolvedAuthType === 'dashboard'
        ? String(payload.username || mergedEnv.DASHBOARD_USERNAME || mergedEnv.TRADING_UAT_USERNAME || '').trim()
        : String(payload.username || mergedEnv.TRADING_UAT_USERNAME || mergedEnv.DASHBOARD_USERNAME || '').trim();
      const password = resolvedAuthType === 'dashboard'
        ? String(payload.password || mergedEnv.DASHBOARD_PASSWORD || mergedEnv.TRADING_UAT_PASSWORD || '').trim()
        : String(payload.password || mergedEnv.TRADING_UAT_PASSWORD || mergedEnv.DASHBOARD_PASSWORD || '').trim();
      if (username && password) {
        const userSelector = 'input[placeholder*="Tên đăng nhập"], input[name="username"], input[placeholder*="tài khoản"], input[placeholder*="username"], input[type="text"]';
        const passSelector = 'input[placeholder*="Mật khẩu"], input[name="password"], input[type="password"]';
        const submitSelector = 'button[type="submit"], button:has-text("Đăng nhập"), button:has-text("Login")';
        if (await page.$(userSelector) && await page.$(passSelector)) {
          loginAttempted = true;
          await page.fill(userSelector, username);
          await page.fill(passSelector, password);
          if (await page.$(submitSelector)) {
            await Promise.all([
              page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}),
              page.click(submitSelector)
            ]);
            await page.waitForTimeout(1500);
            // Điều hướng quay lại đúng URL đích nếu sau login bị redirect về home/dashboard
            if (page.url().replace(/\/$/, '') !== targetUrl.replace(/\/$/, '')) {
              await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
              await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
              await page.waitForTimeout(1000);
            }
          }
        }
      }
    }

    await page.screenshot({ path: baselinePng, fullPage: true });

    // Trích xuất Computed Design System & AS-IS UI Inventory từ Live DOM thật
    const computedDs = await page.evaluate((currentUrl) => {
      const rgbToHex = (rgb) => {
        if (!rgb) return '';
        const m = String(rgb).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
        if (!m) return '';
        const toHex = (n) => Number(n).toString(16).padStart(2, '0');
        return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`.toLowerCase();
      };

      const isAntd = Boolean(document.querySelector('.ant-layout, .ant-btn, .ant-table, .ant-form'));
      const isMui = Boolean(document.querySelector('.MuiBox-root, .MuiButton-root, .MuiPaper-root'));
      const isElPlus = Boolean(document.querySelector('.el-button, .el-table, .el-menu'));
      const uiLibrary = isAntd ? 'antd' : (isMui ? '@mui/material' : (isElPlus ? 'element-plus' : 'custom'));
      const framework = isElPlus ? 'vue' : 'react';

      const bodyStyle = getComputedStyle(document.body);
      const bodyBgHex = rgbToHex(bodyStyle.backgroundColor) || '#ffffff';
      const r = parseInt(bodyBgHex.slice(1, 3), 16) || 255;
      const g = parseInt(bodyBgHex.slice(3, 5), 16) || 255;
      const b = parseInt(bodyBgHex.slice(5, 7), 16) || 255;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const themeMode = luminance < 0.5 ? 'dark' : 'light';

      const colors = {
        bodyBg: bodyBgHex,
        bodyText: rgbToHex(bodyStyle.color) || (themeMode === 'dark' ? '#f0f3f6' : '#262626')
      };

      const sampleMap = [
        ['headerBg', 'header, .ant-layout-header, .topbar', 'backgroundColor'],
        ['sidebarBg', 'aside, .ant-layout-sider, nav', 'backgroundColor'],
        ['cardBg', '.ant-card, .MuiPaper-root, .card', 'backgroundColor'],
        ['primaryButtonBg', '.ant-btn-primary, .MuiButton-containedPrimary, button[type="submit"]', 'backgroundColor'],
        ['primaryButtonText', '.ant-btn-primary, .MuiButton-containedPrimary, button[type="submit"]', 'color'],
        ['tableHeaderBg', 'th, .ant-table-thead > tr > th', 'backgroundColor'],
        ['inputBorder', 'input, .ant-input, .MuiOutlinedInput-notchedOutline', 'borderColor']
      ];
      for (const [key, sel, prop] of sampleMap) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const hex = rgbToHex(getComputedStyle(el)[prop]);
        if (hex) colors[key] = hex;
      }

      const headerEl = document.querySelector('header, .ant-layout-header');
      const siderEl = document.querySelector('aside, .ant-layout-sider');
      const layoutMetrics = {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        headerHeight: headerEl ? Math.round(headerEl.getBoundingClientRect().height) : 0,
        sidebarWidth: siderEl ? Math.round(siderEl.getBoundingClientRect().width) : 0
      };

      const labels = new Set();
      const buttons = new Set();
      document.querySelectorAll('h1, h2, h3, label, th, .ant-card-head-title, .ant-tabs-tab').forEach((el) => {
        const t = (el.innerText || '').replace(/\s+/g, ' ').replace(/\s*:\s*$/, '').trim();
        if (t && t.length >= 2 && t.length <= 60) labels.add(t);
      });
      document.querySelectorAll('button, .ant-btn').forEach((el) => {
        const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (t && t.length >= 2 && t.length <= 35) buttons.add(t);
      });

      return {
        url: currentUrl,
        pageTitle: document.title || '',
        framework,
        uiLibrary,
        themeMode,
        layoutMetrics,
        tokens: {
          colors,
          paletteHexList: [...new Set(Object.values(colors))],
          typography: {
            fontFamily: bodyStyle.fontFamily || 'Roboto, -apple-system, sans-serif',
            fontSize: bodyStyle.fontSize || '14px'
          },
          borderRadius: { sm: '4px', md: '6px', lg: '8px' }
        },
        labels: Array.from(labels).slice(0, 60),
        buttons: Array.from(buttons).slice(0, 25),
        capturedAt: new Date().toISOString()
      };
    }, page.url());

    const computedDsPath = path.join(resolvedOutDir, 'asis-computed-design-system.json');
    fs.writeFileSync(computedDsPath, JSON.stringify(computedDs, null, 2), 'utf8');

    const asisInvJsonPath = path.join(resolvedOutDir, 'asis-inventory.json');
    const asisInvData = {
      sourceType: 'live-dom',
      url: computedDs.url,
      pageTitle: computedDs.pageTitle,
      framework: computedDs.framework,
      uiLibrary: computedDs.uiLibrary,
      themeMode: computedDs.themeMode,
      extractedAt: computedDs.capturedAt,
      filesRead: [{ file: computedDs.url, lines: 0 }],
      labels: computedDs.labels,
      buttons: computedDs.buttons,
      tokens: computedDs.tokens
    };
    fs.writeFileSync(asisInvJsonPath, JSON.stringify(asisInvData, null, 2), 'utf8');

    const asisInvMdPath = path.join(resolvedOutDir, 'asis-inventory.md');
    const asisMd = `# AS-IS UI Inventory (Live DOM) — ${computedDs.pageTitle || computedDs.url}\n\n` +
      `- **URL thực tế:** \`${computedDs.url}\`\n` +
      `- **Design System:** \`${computedDs.uiLibrary}\` (${computedDs.themeMode} mode) · Font: \`${computedDs.tokens.typography.fontFamily}\`\n` +
      `- **Layout Metrics:** Header ${computedDs.layoutMetrics.headerHeight}px · Sidebar ${computedDs.layoutMetrics.sidebarWidth}px\n\n` +
      `## Nhãn & Trường Dữ Liệu Thực Tế (${computedDs.labels.length})\n` +
      computedDs.labels.map(l => `- **${l}**`).join('\n') + '\n\n' +
      `## Nút Thao Tác Thực Tế (${computedDs.buttons.length})\n` +
      computedDs.buttons.map(b => `- **${b}**`).join('\n') + '\n';
    fs.writeFileSync(asisInvMdPath, asisMd, 'utf8');

    const renderedHtml = await page.evaluate((baseUrl) => {
      let baseTag = document.querySelector('base');
      if (!baseTag) {
        baseTag = document.createElement('base');
        baseTag.href = baseUrl;
        document.head.prepend(baseTag);
      } else {
        baseTag.href = baseUrl;
      }

      let combinedCss = '';
      try {
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            if (sheet.cssRules) {
              for (const rule of Array.from(sheet.cssRules)) {
                combinedCss += rule.cssText + '\n';
              }
            }
          } catch (_) {}
        }
      } catch (_) {}

      if (combinedCss) {
        const inlinedStyle = document.createElement('style');
        inlinedStyle.id = '__inlined_computed_styles__';
        inlinedStyle.textContent = combinedCss;
        document.head.appendChild(inlinedStyle);
      }
      return document.documentElement.outerHTML;
    }, targetUrl);

    fs.writeFileSync(snapshotHtml, renderedHtml, 'utf8');
    return {
      status: 200,
      body: {
        success: true,
        url: targetUrl,
        finalUrl: page.url(),
        baselinePng,
        snapshotHtml,
        computedDesignSystem: computedDsPath,
        asisInventoryJson: asisInvJsonPath,
        asisInventoryMd: asisInvMdPath,
        loginAttempted,
        executedVia: 'host-bridge:playwright'
      }
    };
  } catch (err) {
    return {
      status: 200,
      body: { success: false, url: targetUrl, error: err.message || String(err), executedVia: 'host-bridge:playwright' }
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
