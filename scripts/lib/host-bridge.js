#!/usr/bin/env node
/**
 * Host Runner Bridge (`scripts/lib/host-bridge.js`)
 *
 * Cầu nối HTTP nhẹ chạy trên máy macOS Host để Docker container `agent-skills-n8n`
 * có thể ủy quyền chạy `pytest`, `squash-push.sh`, Playwright/agent-browser và `repo-sync`.
 * Các endpoint handler được tách gọn sang `scripts/lib/host-bridge/`.
 */

import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  isBlockedSsrfUrl,
  isPathInsideRoots,
  resolveHostProjectDir,
  translateContainerPath
} from './projects-config.js';
import {
  handleRepoSync,
  handleRunPytest,
  handleSquashPush,
  resolveHostPytest
} from './host-bridge/runner-handlers.js';
import {
  handleAgentBrowser,
  handleCaptureAsisDom,
  handleDiscoverWebLocators,
  handleRenderHtml,
  handleWebVitals,
  resolveAgentBrowserBin
} from './host-bridge/playwright-handlers.js';

export {
  isBlockedSsrfUrl,
  isPathInsideRoots,
  resolveHostProjectDir,
  translateContainerPath,
  resolveHostPytest,
  handleRunPytest,
  handleSquashPush,
  handleRepoSync,
  resolveAgentBrowserBin,
  handleDiscoverWebLocators,
  handleAgentBrowser,
  handleWebVitals,
  handleRenderHtml,
  handleCaptureAsisDom
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const projectRoot = path.resolve(__dirname, '..', '..');

const envPath = path.join(projectRoot, '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

export const DEFAULT_BRIDGE_PORT = parseInt(process.env.HOST_BRIDGE_PORT || '5680', 10);
export const TOKEN_FILE_REL = path.join('.n8n-data', 'host-bridge-token');
export const PID_FILE_REL = path.join('.n8n-data', 'host-bridge.pid');
export const CA_BUNDLE_REL = path.join('.n8n-data', 'corporate-ca.pem');

export function isAllowedHostHeader(hostHeader, env = process.env) {
  if (!hostHeader || typeof hostHeader !== 'string') {
    return env.HOST_BRIDGE_ALLOW_EMPTY_HOST === '1';
  }
  const raw = hostHeader.trim().toLowerCase();
  const hostname = raw.startsWith('[')
    ? raw.slice(0, raw.indexOf(']') + 1)
    : raw.split(':')[0];
  const defaults = ['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal'];
  const extra = String(env.HOST_BRIDGE_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...defaults, ...extra]).has(hostname);
}

export function syncCorporateCaBundle(rootDir = projectRoot) {
  const caPath = path.join(rootDir, CA_BUNDLE_REL);
  const dir = path.dirname(caPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (process.platform !== 'darwin') return false;
  try {
    const chunks = [];
    for (const keychain of [
      '/Library/Keychains/System.keychain',
      path.join(os.homedir(), 'Library/Keychains/login.keychain-db')
    ]) {
      if (!fs.existsSync(keychain)) continue;
      const r = spawnSync('security', ['find-certificate', '-a', '-p', keychain], { encoding: 'utf8', timeout: 5000 });
      if (r.status === 0 && r.stdout && r.stdout.includes('BEGIN CERTIFICATE')) {
        chunks.push(r.stdout.trim());
      }
    }
    if (chunks.length > 0) {
      fs.writeFileSync(caPath, `${chunks.join('\n')}\n`, { encoding: 'utf8', mode: 0o644 });
      return true;
    }
  } catch (_) {}
  return false;
}

export function ensureBridgeToken(rootDir = projectRoot) {
  const tokenFile = path.join(rootDir, TOKEN_FILE_REL);
  const dir = path.dirname(tokenFile);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(tokenFile)) {
    const existing = fs.readFileSync(tokenFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenFile, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
  return token;
}

export function verifyToken(provided, expected) {
  if (!provided || !expected || typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export function createHostBridgeServer({ rootDir = projectRoot, token = ensureBridgeToken(rootDir) } = {}) {
  let cachedHealthProbe = null;
  let cachedHealthAt = 0;

  return http.createServer(async (req, res) => {
    const send = (statusCode, data) => {
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    try {
      if (!isAllowedHostHeader(req.headers.host, process.env)) {
        send(403, { error: 'Forbidden: invalid Host header' });
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        const now = Date.now();
        if (!cachedHealthProbe || now - cachedHealthAt > 30000) {
          const pytestInfo = resolveHostPytest(rootDir, rootDir);
          const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
          cachedHealthProbe = {
            pytest: pytestInfo ? pytestInfo.bin : null,
            hasTimeoutPlugin: Boolean(pytestInfo?.hasTimeoutPlugin),
            chromeBin: process.env.CHROME_BIN || (fs.existsSync(macChrome) ? macChrome : null),
            agentBrowserBin: resolveAgentBrowserBin(process.env)
          };
          cachedHealthAt = now;
        }
        send(200, {
          ok: true,
          pid: process.pid,
          rootDir,
          ...cachedHealthProbe,
          endpoints: ['/health', '/run-pytest', '/squash-push', '/discover-web-locators', '/agent-browser', '/web-vitals', '/render-html', '/capture-asis-dom', '/repo-sync']
        });
        return;
      }

      if (req.method !== 'POST') {
        send(405, { error: 'Method Not Allowed' });
        return;
      }

      const provided = req.headers['x-bridge-token'];
      if (!verifyToken(provided, token)) {
        send(401, { error: 'Unauthorized: invalid x-bridge-token' });
        return;
      }

      const body = await readJsonBody(req);
      const routes = {
        '/run-pytest': handleRunPytest,
        '/squash-push': handleSquashPush,
        '/discover-web-locators': handleDiscoverWebLocators,
        '/agent-browser': handleAgentBrowser,
        '/web-vitals': handleWebVitals,
        '/render-html': handleRenderHtml,
        '/capture-asis-dom': handleCaptureAsisDom,
        '/repo-sync': handleRepoSync
      };
      const handler = routes[req.url];
      if (handler) {
        const result = await handler(body, rootDir);
        send(result.status, result.body);
        return;
      }

      send(404, { error: 'Not Found' });
    } catch (err) {
      send(500, { error: err.message });
    }
  });
}

export async function isBridgeHealthy(port = DEFAULT_BRIDGE_PORT) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal });
      if (!r.ok) return null;
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export async function ensureBridgeBackground({ rootDir = projectRoot, port = DEFAULT_BRIDGE_PORT } = {}) {
  ensureBridgeToken(rootDir);
  syncCorporateCaBundle(rootDir);
  const alive = await isBridgeHealthy(port);
  if (alive && alive.ok) return { running: true, started: false, health: alive };

  const logDir = path.join(rootDir, '.n8n-data');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const logFd = fs.openSync(path.join(logDir, 'host-bridge.log'), 'a');
  const child = spawn(process.execPath, [__filename], {
    cwd: rootDir,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, HOST_BRIDGE_PORT: String(port) }
  });
  child.unref();
  fs.closeSync(logFd);

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const check = await isBridgeHealthy(port);
    if (check && check.ok) {
      return { running: true, started: true, health: check };
    }
  }
  return { running: false, started: false };
}

export function stopBridgeBackground(rootDir = projectRoot) {
  const pidFile = path.join(rootDir, PID_FILE_REL);
  if (!fs.existsSync(pidFile)) return { stopped: false, reason: 'no_pid_file' };
  const pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
  if (!Number.isFinite(pid)) return { stopped: false, reason: 'invalid_pid' };
  try {
    const probe = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 });
    if (probe.status === 0 && probe.stdout && !probe.stdout.includes('host-bridge')) {
      fs.rmSync(pidFile, { force: true });
      return { stopped: false, reason: 'pid_reused_not_host_bridge' };
    }
    process.kill(pid, 'SIGTERM');
    fs.rmSync(pidFile, { force: true });
    return { stopped: true, pid };
  } catch (err) {
    fs.rmSync(pidFile, { force: true });
    return { stopped: false, reason: err.message };
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const port = DEFAULT_BRIDGE_PORT;
  const host = process.env.HOST_BRIDGE_HOST || '0.0.0.0';

  if (args.includes('--status')) {
    const h = await isBridgeHealthy(port);
    console.log(JSON.stringify({ running: Boolean(h?.ok), port, health: h }, null, 2));
    process.exit(h?.ok ? 0 : 1);
  } else if (args.includes('--stop')) {
    const res = stopBridgeBackground(projectRoot);
    console.log(JSON.stringify(res));
    process.exit(0);
  } else if (args.includes('--ensure-bg')) {
    const res = await ensureBridgeBackground({ rootDir: projectRoot, port });
    if (res.running) {
      console.log(`✅ Host Bridge sẵn sàng tại http://127.0.0.1:${port} (pytest: ${res.health?.pytest || 'N/A'})`);
      process.exit(0);
    }
    console.error(`❌ Không thể khởi động Host Bridge trên port ${port}`);
    process.exit(1);
  } else {
    const token = ensureBridgeToken(projectRoot);
    const pidFile = path.join(projectRoot, PID_FILE_REL);
    const server = createHostBridgeServer({ rootDir: projectRoot, token });
    server.listen(port, host, () => {
      fs.writeFileSync(pidFile, `${process.pid}\n`, 'utf8');
      console.log(`🌉 Host Runner Bridge listening on http://${host}:${port} (root: ${projectRoot})`);
    });
    const cleanup = () => {
      try { fs.rmSync(pidFile, { force: true }); } catch (_) {}
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
  }
}
