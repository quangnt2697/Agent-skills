/**
 * Host Bridge: Core Web Vitals Measurement Handler (`scripts/lib/host-bridge/web-vitals.js`)
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ISSUE_KEY_RE,
  isBlockedSsrfUrlAsync,
  parseDotenvFile
} from '../projects-config.js';
import {
  DEFAULT_ROOT,
  execAgentBrowser,
  launchHostChromium,
  resolveAgentBrowserBin
} from './browser-launch.js';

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
