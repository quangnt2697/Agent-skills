/**
 * Host Bridge: Static HTML Mockup/Diagram Renderer (`scripts/lib/host-bridge/html-renderer.js`)
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  isPathInsideRoots,
  resolveHostProjectDir,
  translateContainerPath
} from '../projects-config.js';
import { DEFAULT_ROOT, launchHostChromium } from './browser-launch.js';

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
