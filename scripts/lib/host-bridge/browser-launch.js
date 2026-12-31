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
  isBlockedSsrfUrlAsync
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
export const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..');

export const SESSION_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const ALLOWED_AGENT_BROWSER_ACTIONS = new Set([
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

export function execAgentBrowser(bin, args, { cwd, env, timeoutMs = 45000 } = {}) {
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

export function sanitizeHarFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    requireSanitizeHar(filePath);
  } catch (_) {}
}

export async function probeUrlHead(targetUrl, timeoutMs = 5000, ssrfOpts = {}) {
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

export async function launchHostChromium({ chromium, headless = true, slowMo = 0, env = process.env }) {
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
