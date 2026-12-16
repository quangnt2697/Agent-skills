#!/usr/bin/env node

/**
 * Live DOM & Baseline Snapshot Capturer (`capture-asis-dom.js`)
 *
 * Tầng 2 (Live DOM Snapshot & Computed Design System):
 * Ủy quyền qua Host Runner Bridge (`/capture-asis-dom`) để mở trang web thật ở Full HD (1920x1080),
 * tự đăng nhập (hỗ trợ cả `TRADING_*` và `DASHBOARD_*` cho Dadmin), điều hướng lại đúng URL đích,
 * chụp `asis-baseline.png`, dump `asis-snapshot.html` (kèm inline CSS), và tự động xuất
 * `asis-computed-design-system.json`, `design-system.json`, `design-tokens.css`, `asis-inventory.{json,md}`.
 *
 * FAIL-FAST: Trả exit code 1 khi không chụp được Live DOM (KHÔNG nuốt lỗi exit 0 rồi để Agent tự bịa).
 *
 * Usage:
 *   node capture-asis-dom.js --url <pageUrl> --output <dir> [--login] [--auth-type trading|dashboard] [--issue <issueKey>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDesignTokensCss, resolveDesignSystem } from './resolve-design-system.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..', '..');

const args = process.argv.slice(2);
let targetUrl = process.env.WEB_BASE_URL || '';
let outputDir = process.cwd();
let issueKey = '';
let authType = '';
const shouldLogin = args.includes('--login');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url' && args[i + 1]) targetUrl = args[++i];
  if (args[i] === '--output' && args[i + 1]) outputDir = path.resolve(args[++i]);
  if (args[i] === '--issue' && args[i + 1]) issueKey = args[++i].toUpperCase().trim();
  if (args[i] === '--auth-type' && args[i + 1]) authType = args[++i].toLowerCase().trim();
}

if (!targetUrl) {
  console.error('❌ [FAIL-FAST] Thiếu --url cho capture-asis-dom.js (và chưa set WEB_BASE_URL).');
  process.exit(1);
}

(async () => {
  // Ưu tiên ủy quyền qua Host Runner Bridge (chạy Playwright ngoài OS Sandbox, không cần Full Access)
  if (process.env.FORCE_LOCAL_PLAYWRIGHT !== '1') {
    try {
      const { captureAsisDomViaBridge } = await import(path.join(repoRoot, 'scripts', 'lib', 'n8n-client.js'));
      const bridgeRes = await captureAsisDomViaBridge({
        url: targetUrl,
        outputDir,
        login: shouldLogin,
        authType: authType || (/dadmin|admin|dashboard/i.test(targetUrl) ? 'dashboard' : 'trading'),
        issueKey
      });
      if (bridgeRes && bridgeRes.success) {
        // Đồng bộ luôn design-system.json & design-tokens.css từ computed snapshot
        const ds = resolveDesignSystem({ issueKey, liveUrl: targetUrl, outputDir });
        if (ds && ds.resolved) {
          fs.writeFileSync(path.join(outputDir, 'design-system.json'), JSON.stringify(ds, null, 2), 'utf8');
          fs.writeFileSync(path.join(outputDir, 'design-tokens.css'), generateDesignTokensCss(ds), 'utf8');
        }
        console.log(`✅ Đã chụp Live DOM Snapshot & Design System (via Host Runner Bridge):`);
        console.log(`   - URL đích:     ${bridgeRes.finalUrl || targetUrl}`);
        console.log(`   - Ảnh gốc:      ${bridgeRes.baselinePng}`);
        console.log(`   - HTML Snapshot:${bridgeRes.snapshotHtml}`);
        if (bridgeRes.computedDesignSystem) console.log(`   - Live DS JSON: ${bridgeRes.computedDesignSystem}`);
        if (bridgeRes.asisInventoryJson) console.log(`   - AS-IS Inv:    ${bridgeRes.asisInventoryJson}`);
        process.exit(0);
      }
      console.error(`❌ [FAIL-FAST] Không thể chụp Live DOM qua Host Runner Bridge: ${bridgeRes?.error || 'Unknown error'}`);
      console.error(`👉 Kiểm tra URL, credentials (.env: TRADING_* / DASHBOARD_*) hoặc chạy "npm run bridge:start" trên host.`);
      process.exit(1);
    } catch (bridgeErr) {
      const msg = String(bridgeErr?.message || '');
      const isBridgeUnreachable = /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|aborted/i.test(msg);
      if (!isBridgeUnreachable) {
        console.error(`❌ [FAIL-FAST] Lỗi Host Runner Bridge: ${msg}`);
        process.exit(1);
      }
      console.error(`❌ [FAIL-FAST] Host Runner Bridge không khả dụng (${msg}). Chạy "npm run bridge:start" trên host hoặc thiết lập FORCE_LOCAL_PLAYWRIGHT=1.`);
      process.exit(1);
    }
  }

  // Chỉ chạy local Playwright khi caller chủ động bật FORCE_LOCAL_PLAYWRIGHT=1 (ví dụ trên host CI)
  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    console.error(`❌ [FAIL-FAST] Không tìm thấy thư viện Playwright: ${err.message}`);
    process.exit(1);
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const baselinePng = path.join(outputDir, 'asis-baseline.png');
  const snapshotHtml = path.join(outputDir, 'asis-snapshot.html');

  const chromePath = process.env.CHROME_BIN || (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  const browser = await chromium.launch({
    headless: true,
    executablePath: chromePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2.0 });
  const page = await context.newPage();

  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

    if (shouldLogin) {
      const isDash = authType === 'dashboard' || /dadmin|admin|dashboard/i.test(targetUrl);
      const username = isDash
        ? (process.env.DASHBOARD_USERNAME || process.env.TRADING_USERNAME || process.env.UAT_USERNAME || '')
        : (process.env.TRADING_USERNAME || process.env.DASHBOARD_USERNAME || process.env.UAT_USERNAME || '');
      const password = isDash
        ? (process.env.DASHBOARD_PASSWORD || process.env.TRADING_PASSWORD || process.env.UAT_PASSWORD || '')
        : (process.env.TRADING_PASSWORD || process.env.DASHBOARD_PASSWORD || process.env.UAT_PASSWORD || '');

      if (username && password) {
        const userSel = 'input[placeholder*="Tên đăng nhập"], input[name="username"], input[placeholder*="tài khoản"], input[placeholder*="username"], input[type="text"]';
        const passSel = 'input[placeholder*="Mật khẩu"], input[name="password"], input[type="password"]';
        const submitSel = 'button[type="submit"], button:has-text("Đăng nhập"), button:has-text("Login")';
        if (await page.$(userSel) && await page.$(passSel)) {
          await page.fill(userSel, username);
          await page.fill(passSel, password);
          if (await page.$(submitSel)) {
            await Promise.all([
              page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}),
              page.click(submitSel)
            ]);
          }
          // Quay lại đúng URL đích sau khi login nếu bị redirect về dashboard/home
          if (page.url().replace(/\/$/, '') !== targetUrl.replace(/\/$/, '')) {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
          }
        }
      }
    }

    await page.screenshot({ path: baselinePng, fullPage: true });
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
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          if (sheet.cssRules) {
            for (const rule of Array.from(sheet.cssRules)) combinedCss += rule.cssText + '\n';
          }
        } catch (_) {}
      }
      if (combinedCss) {
        const inlinedStyle = document.createElement('style');
        inlinedStyle.id = '__inlined_computed_styles__';
        inlinedStyle.textContent = combinedCss;
        document.head.appendChild(inlinedStyle);
      }
      return document.documentElement.outerHTML;
    }, targetUrl);

    fs.writeFileSync(snapshotHtml, renderedHtml, 'utf8');
    console.log(`✅ Đã chụp Live DOM Snapshot: ${baselinePng} & ${snapshotHtml}`);
  } catch (err) {
    console.error(`❌ [FAIL-FAST] Lỗi chụp Live DOM: ${err.message}`);
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
