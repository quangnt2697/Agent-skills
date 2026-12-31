/**
 * Host Bridge: Web UI Locator Discovery (`scripts/lib/host-bridge/locator-discovery.js`)
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ISSUE_KEY_RE,
  isBlockedSsrfUrlAsync,
  isPathInsideRoots,
  parseDotenvFile,
  resolveHostProjectDir
} from '../projects-config.js';
import { DEFAULT_ROOT, launchHostChromium, probeUrlHead } from './browser-launch.js';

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
