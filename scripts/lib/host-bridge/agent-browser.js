/**
 * Host Bridge: agent-browser CDP Daemon Handler (`scripts/lib/host-bridge/agent-browser.js`)
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  isBlockedSsrfUrlAsync,
  isPathInsideRoots,
  parseDotenvFile,
  translateContainerPath
} from '../projects-config.js';
import {
  ALLOWED_AGENT_BROWSER_ACTIONS,
  DEFAULT_ROOT,
  SESSION_NAME_RE,
  execAgentBrowser,
  resolveAgentBrowserBin,
  sanitizeHarFile
} from './browser-launch.js';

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
