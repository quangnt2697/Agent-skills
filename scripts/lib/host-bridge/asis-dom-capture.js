/**
 * Host Bridge: Live AS-IS DOM Snapshot Capture (`scripts/lib/host-bridge/asis-dom-capture.js`)
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  isBlockedSsrfUrlAsync,
  isPathInsideRoots,
  parseDotenvFile,
  resolveHostProjectDir,
  translateContainerPath
} from '../projects-config.js';
import { DEFAULT_ROOT, launchHostChromium } from './browser-launch.js';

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
