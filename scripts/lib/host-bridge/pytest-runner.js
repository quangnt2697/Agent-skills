/**
 * Pytest Runner Handlers (`scripts/lib/host-bridge/pytest-runner.js`)
 *
 * Quản lý:
 *  - Resolve pytest binary (cached probe)
 *  - Lock theo issueKey, process-group kill leo thang SIGINT -> SIGTERM -> SIGKILL
 *  - True async job manager (/run-pytest async, /run-status, /run-cancel)
 *  - Whitelist tham số pytest (--lf, -k, --maxfail, workers, timeoutPerTest)
 *  - Redact log theo dòng, parse junit.xml, report/run-status dùng chung formatter
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  ISSUE_KEY_RE,
  isPathInsideRoots,
  parseDotenvFile,
  resolveHostProjectDir,
  translateContainerPath
} from '../projects-config.js';

const require = createRequire(import.meta.url);
const {
  parseJunitXml,
  classifyTestResult,
  renderTestReport,
  redactSensitiveText,
  stripWarningNoise,
  buildErrorSignature,
  sanitizeHarObject
} = require('../qa/report-formatter.cjs');

const __dirname = path.dirname(new URL(import.meta.url).pathname);
export const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..');
const CA_BUNDLE_REL = path.join('.n8n-data', 'corporate-ca.pem');

const MIN_SUITE_TIMEOUT_MS = 30000;
const MAX_SUITE_TIMEOUT_MS = 780000;
const DEFAULT_SUITE_TIMEOUT_MS = clampInt(process.env.QA_SUITE_TIMEOUT_MS, MIN_SUITE_TIMEOUT_MS, MAX_SUITE_TIMEOUT_MS, 780000);
const DEFAULT_PER_TEST_TIMEOUT = 60;
const TAIL_LIMIT = 64 * 1024;
const KEYWORD_RE = /^[A-Za-z0-9_.\-\s()\[\]]{1,120}$/;

const activeRuns = new Map(); // key `${cwd}::${issueKey}` -> job
const jobs = new Map(); // runId -> job (keep last 100)
const runnerCache = new Map(); // `${cwd}::${rootDir}` -> { at, value }

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clearRunnerCache() {
  runnerCache.clear();
}

export function resolveHostPytest(cwd, rootDir = DEFAULT_ROOT) {
  const cacheKey = `${path.resolve(cwd)}::${path.resolve(rootDir)}`;
  const cached = runnerCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.value;

  const candidates = [
    [path.join(cwd, '.venv', 'bin', 'pytest'), []],
    [path.join(rootDir, '.venv', 'bin', 'pytest'), []],
    ['pytest', []],
    ['python3', ['-m', 'pytest']],
    ['/usr/bin/python3', ['-m', 'pytest']]
  ];
  const pyDir = path.join(process.env.HOME || '', 'Library', 'Python');
  if (pyDir && fs.existsSync(pyDir)) {
    try {
      for (const ver of fs.readdirSync(pyDir)) {
        candidates.push([path.join(pyDir, ver, 'bin', 'pytest'), []]);
      }
    } catch (_) {}
  }

  let found = null;
  for (const [bin, prefixArgs] of candidates) {
    if (bin.includes(path.sep) && !fs.existsSync(bin)) continue;
    const probe = spawnSync(bin, [...prefixArgs, '--help'], { cwd, encoding: 'utf8', timeout: 5000 });
    if (probe.status === 0) {
      found = {
        bin,
        prefixArgs,
        hasTimeoutPlugin: /--timeout\b/.test(probe.stdout || ''),
        hasXdist: /--numprocesses\b/.test(probe.stdout || '')
      };
      break;
    }
  }
  runnerCache.set(cacheKey, { at: Date.now(), value: found });
  return found;
}

function tailAppend(state, chunk) {
  state.tail += chunk;
  if (state.tail.length > TAIL_LIMIT) {
    state.tail = state.tail.slice(state.tail.length - TAIL_LIMIT);
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function lockDir(rootDir) {
  return path.join(rootDir, '.n8n-data', 'locks');
}

function lockFile(rootDir, issueKey) {
  return path.join(lockDir(rootDir), `pytest-${issueKey}.lock`);
}

function isPidAlive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLock(rootDir, issueKey) {
  const p = lockFile(rootDir, issueKey);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
}

function writeLock(rootDir, issueKey, info) {
  const p = lockFile(rootDir, issueKey);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(info), { encoding: 'utf8', mode: 0o600 });
}

function acquireLock(rootDir, issueKey, info) {
  const p = lockFile(rootDir, issueKey);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  try {
    const fd = fs.openSync(p, 'wx', 0o600);
    fs.writeSync(fd, JSON.stringify(info));
    fs.closeSync(fd);
    return { ok: true };
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const existing = readLock(rootDir, issueKey);
  const isLive = existing && (
    (existing.runId && activeRuns.has(`${existing.cwd || ''}::${issueKey}`)) ||
    (existing.pid && isPidAlive(existing.pid)) ||
    (!existing.pid && existing.startedAt && Date.now() - existing.startedAt < 30000)
  );
  if (isLive) return { ok: false, existing };
  try { fs.rmSync(p, { force: true }); } catch (_) {}
  try {
    const fd = fs.openSync(p, 'wx', 0o600);
    fs.writeSync(fd, JSON.stringify(info));
    fs.closeSync(fd);
    return { ok: true };
  } catch (err) {
    return { ok: false, existing: readLock(rootDir, issueKey) };
  }
}

function releaseLock(rootDir, issueKey, runId) {
  const p = lockFile(rootDir, issueKey);
  try {
    if (!fs.existsSync(p)) return;
    const existing = readLock(rootDir, issueKey);
    if (existing && existing.runId && runId && existing.runId !== runId) return;
    fs.rmSync(p, { force: true });
  } catch (_) {}
}

function signalProcessGroup(child, sig) {
  if (!child || !child.pid) return;
  try {
    process.kill(-child.pid, sig);
  } catch (_) {
    try { child.kill(sig); } catch (_) {}
  }
}

function startEscalatingKill(child, { sigtermDelayMs = 2500, sigkillDelayMs = 5500 } = {}) {
  signalProcessGroup(child, 'SIGINT');
  const t1 = setTimeout(() => signalProcessGroup(child, 'SIGTERM'), sigtermDelayMs);
  const t2 = setTimeout(() => signalProcessGroup(child, 'SIGKILL'), sigkillDelayMs);
  t1.unref?.();
  t2.unref?.();
  return () => { clearTimeout(t1); clearTimeout(t2); };
}

const SAFE_ENV_KEYS = new Set([
  'PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TMP', 'TEMP', 'USER', 'LOGNAME',
  'PYTHONPATH', 'VIRTUAL_ENV', 'NODE_EXTRA_CA_CERTS', 'PLAYWRIGHT_BROWSERS_PATH',
  'HEADLESS', 'CHROME_BIN', 'TARGET_BROWSER', 'DISPLAY'
]);
const SAFE_ENV_PREFIXES = [
  'TEST_', 'TRADING_UAT_', 'DASHBOARD_', 'MOBILE_', 'API_', 'WS_', 'GRAPHQL_', 'UAT_', 'BASE_',
  'WEB_', 'ISSUE_', 'OPENAPI_', 'COCCOC_', 'METABASE_UAT_', 'PLAYWRIGHT_'
];
const SAFE_ENV_EXACT = new Set(['BASE_URL', 'WEB_BASE_URL', 'API_BASE_URL', 'HEADLESS', 'CHROME_BIN', 'TARGET_BROWSER', 'TRADING_INVESTOR_ID']);

function isSafeEnvKey(key) {
  if (SAFE_ENV_KEYS.has(key) || SAFE_ENV_EXACT.has(key)) return true;
  if (SAFE_ENV_PREFIXES.some((p) => key.startsWith(p))) return true;
  const extra = String(process.env.PYTEST_ENV_EXTRA_KEYS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(key);
}

export function buildSafePytestEnv(cwd, testDir, rootDir = DEFAULT_ROOT) {
  const testEnv = parseDotenvFile(path.join(testDir, '.env'));
  if (String(process.env.PYTEST_ENV_LEGACY_FULL || '') === '1') {
    return { ...process.env, ...testEnv, HEADLESS: process.env.HEADLESS || 'true' };
  }
  const merged = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (isSafeEnvKey(k)) merged[k] = v;
  }
  const cwdEnv = parseDotenvFile(path.join(cwd, '.env'));
  for (const [k, v] of Object.entries(cwdEnv)) {
    if (isSafeEnvKey(k)) merged[k] = v;
  }
  for (const [k, v] of Object.entries(testEnv)) {
    if (k && v != null) merged[k] = String(v);
  }
  merged.HEADLESS = merged.HEADLESS || 'true';
  const caCertPath = path.join(rootDir, CA_BUNDLE_REL);
  if (fs.existsSync(caCertPath) && !merged.NODE_EXTRA_CA_CERTS) {
    merged.NODE_EXTRA_CA_CERTS = caCertPath;
  }
  return merged;
}

function parseRunParams(payload = {}) {
  const errors = [];
  const lastFailed = payload.lastFailed === true || payload.lastFailed === 'true';
  const maxfail = payload.maxfail === undefined || payload.maxfail === null || payload.maxfail === ''
    ? 0
    : Number.parseInt(payload.maxfail, 10);
  if (!Number.isInteger(maxfail) || maxfail < 0 || maxfail > 100) errors.push('maxfail phải trong khoảng 0..100');
  const workers = payload.workers === undefined || payload.workers === null || payload.workers === ''
    ? 1
    : Number.parseInt(payload.workers, 10);
  if (!Number.isInteger(workers) || workers < 1 || workers > 4) errors.push('workers phải trong khoảng 1..4');
  const timeoutPerTest = payload.timeoutPerTest === undefined || payload.timeoutPerTest === null || payload.timeoutPerTest === ''
    ? DEFAULT_PER_TEST_TIMEOUT
    : Number.parseInt(payload.timeoutPerTest, 10);
  if (!Number.isInteger(timeoutPerTest) || timeoutPerTest < 10 || timeoutPerTest > 180) errors.push('timeoutPerTest phải trong khoảng 10..180');
  const keyword = payload.keyword === undefined || payload.keyword === null ? '' : String(payload.keyword);
  if (keyword && !KEYWORD_RE.test(keyword)) errors.push('keyword chứa ký tự không hợp lệ');
  const suiteTimeoutMs = payload.suiteTimeoutMs === undefined ? DEFAULT_SUITE_TIMEOUT_MS : clampInt(payload.suiteTimeoutMs, MIN_SUITE_TIMEOUT_MS, MAX_SUITE_TIMEOUT_MS, DEFAULT_SUITE_TIMEOUT_MS);
  const scopeFilters = {
    ...(lastFailed ? { lastFailed: true } : {}),
    ...(keyword ? { keyword } : {}),
    ...(maxfail > 0 ? { maxfail } : {})
  };
  const partial = Boolean(lastFailed || keyword || maxfail > 0);
  const fixOnly = payload.fixOnly === true || payload.fixOnly === 'true';
  return { errors, lastFailed, maxfail, workers, timeoutPerTest, keyword, suiteTimeoutMs, partial, scopeFilters, forceRestart: payload.forceRestart === true, fixOnly };
}

function buildPytestArgs(runner, target, junitFile, params) {
  const args = [...runner.prefixArgs, target, '-v', '--tb=short'];
  if (runner.hasTimeoutPlugin) args.push(`--timeout=${params.timeoutPerTest}`);
  args.push(
    '--durations=10',
    '-o', 'python_files=test*.py *test.py test-*.py *-test.py test_*.py *_test.py',
    `--junitxml=${junitFile}`
  );
  if (params.lastFailed) args.push('--lf');
  if (params.keyword) args.push('-k', params.keyword);
  if (params.maxfail > 0) args.push(`--maxfail=${params.maxfail}`);
  if (params.workers > 1 && runner.hasXdist) {
    args.push('-n', String(params.workers), '--dist', 'loadscope');
  }
  return args;
}

function resolveTicketPaths(cwd) {
  let ticketDir = path.resolve(cwd, 'workspace', 'issues', '');
  return ticketDir;
}

function locateResultDir(cwd, issueKey) {
  const issueDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
  const altDir = path.resolve(cwd, 'workspace', issueKey);
  if (!fs.existsSync(issueDir) && fs.existsSync(altDir)) {
    return path.join(altDir, 'test', 'result');
  }
  return path.join(issueDir, 'test', 'result');
}

function appendRunHistory(resultDir, entry) {
  try {
    fs.mkdirSync(resultDir, { recursive: true });
    fs.appendFileSync(path.join(resultDir, 'run-history.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (_) {}
}

function resolveStatusPath(cwd, issueKey) {
  return path.join(locateResultDir(cwd, issueKey), 'run-status.json');
}

function buildResponseBody({ resultDir, issueKey, project, cwd, runId, logFile, junitFile, stdoutTail, stderrTail, exitCode, message, verdict, errorCode, summary, failures, durationSec, reportPath, runStatusPath, executedVia, scope, fixAttempts, errorSignature, loopGuard }) {
  return {
    stdout: stdoutTail,
    stderr: stderrTail,
    exitCode,
    message,
    project,
    issueKey,
    runId,
    cwd,
    hostCwd: cwd,
    logFile,
    junitFile,
    reportPath,
    runStatusPath,
    executedVia: executedVia || 'host-bridge',
    verdict,
    errorCode: errorCode || null,
    ...(summary ? { summary } : {}),
    ...(failures ? { failures } : {}),
    ...(durationSec != null ? { durationSec } : {}),
    ...(scope ? { scope } : {}),
    ...(fixAttempts ? { fixAttempts } : {}),
    ...(errorSignature ? { errorSignature } : {}),
    ...(loopGuard ? { loopGuard } : {})
  };
}

function sanitizeResultHarFiles(resultDir) {
  try {
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'artifacts' || e.name === 'screenshots') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        if (!e.name.toLowerCase().endsWith('.har')) continue;
        try {
          const har = JSON.parse(fs.readFileSync(full, 'utf8'));
          sanitizeHarObject(har);
          fs.writeFileSync(full, JSON.stringify(har), 'utf8');
          if (fs.statSync(full).size > 10 * 1024 * 1024) {
            const artifactsDir = path.join(dir, 'artifacts');
            fs.mkdirSync(artifactsDir, { recursive: true });
            const dest = path.join(artifactsDir, e.name);
            if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
            fs.renameSync(full, dest);
          }
        } catch (_) {}
      }
    };
    if (resultDir && fs.existsSync(resultDir)) walk(resultDir);
  } catch (_) {}
}

function readRunHistory(resultDir) {
  try {
    const p = path.join(resultDir, 'run-history.jsonl');
    if (!fs.existsSync(p)) return [];
    return fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function finalizeJob(job, { code, signal, isTimeout, cancelRequested, sp }) {
  if (job.finished) return;
  job.finished = true;
  if (job.timer) clearTimeout(job.timer);
  if (job.clearKill) job.clearKill();

  // flush line buffer (kể cả dòng cuối chưa có newline) with redaction
  if (job.stdoutBuffer) {
    const redacted = redactSensitiveText(job.stdoutBuffer);
    job.logStream.write(`${redacted}\n`);
    job.stdoutStream.write(redacted);
    job.stdoutBuffer = '';
  }
  if (job.stderrBuffer) {
    const redacted = redactSensitiveText(job.stderrBuffer);
    job.logStream.write(`${redacted}\n`);
    job.stderrStream.write(redacted);
    job.stderrBuffer = '';
  }
  job.logStream.end();

  let junitParsed = { summary: null, failures: [] };
  try {
    if (fs.existsSync(job.junitFile)) {
      junitParsed = parseJunitXml(fs.readFileSync(job.junitFile, 'utf8'));
    }
  } catch (_) {}

  sanitizeResultHarFiles(job.resultDir);

  let verdict;
  let errorCode;
  let finalExitCode = code !== null && code !== undefined ? code : 1;
  let message = '';
  if (cancelRequested) {
    verdict = 'CANCELLED';
    errorCode = 'RUN_CANCELLED';
    finalExitCode = 130;
    message = 'RUN CANCELLED';
  } else if (isTimeout) {
    verdict = 'TIMEOUT';
    errorCode = 'SUITE_TIMEOUT';
    finalExitCode = 124;
    message = `SUITE TIMEOUT: Chạy test quá ${Math.round(job.params.suiteTimeoutMs / 1000)} giây`;
  } else {
    const cls = classifyTestResult({
      exitCode: finalExitCode,
      message: job.childErrorMessage || '',
      errorMessage: job.childErrorMessage || ''
    });
    verdict = cls.verdict;
    errorCode = cls.errorCode;
    if (signal && code === null) finalExitCode = 1;
  }

  const errorSignature = buildErrorSignature({ failures: junitParsed.failures, verdict, errorCode });
  const priorHistory = readRunHistory(job.resultDir);
  let trailingSame = 0;
  for (let i = priorHistory.length - 1; i >= 0; i--) {
    if (priorHistory[i].errorSignature !== errorSignature) break;
    if (priorHistory[i].verdict === 'PASS' || priorHistory[i].fixOnly !== true) break;
    trailingSame++;
  }
  const fixAttempts = job.params.fixOnly ? trailingSame + 1 : 0;
  const loopGuard = (job.params.fixOnly && fixAttempts >= 2)
    ? { stop: true, reason: 'SAME_ERROR_REPEATED', fixAttempts, errorSignature }
    : null;

  const rendered = renderTestReport({
    issueKey: job.issueKey,
    project: job.project,
    verdict,
    errorCode,
    exitCode: finalExitCode,
    summary: junitParsed.summary,
    failures: junitParsed.failures,
    durationSec: junitParsed.summary ? junitParsed.summary.durationSec : null,
    message,
    runId: job.runId,
    scope: job.params.partial ? { partial: true, filters: job.params.scopeFilters } : null,
    logFile: job.logFile,
    junitFile: job.junitFile,
    executedVia: 'host-bridge',
    fixAttempts: fixAttempts || undefined,
    errorSignature,
    loopGuard
  });

  const reportPath = path.join(job.resultDir, 'report.md');
  const runStatusPath = path.join(job.resultDir, 'run-status.json');
  try {
    fs.writeFileSync(reportPath, rendered.reportMd, 'utf8');
  } catch (_) {}
  const statusObj = { ...rendered.runStatus, status: verdict === 'CANCELLED' ? 'CANCELLED' : 'DONE', startedAt: job.startedAt, finishedAt: Date.now() };
  try {
    writeJsonAtomic(runStatusPath, statusObj);
  } catch (_) {}

  appendRunHistory(job.resultDir, {
    runId: job.runId,
    timestamp: new Date().toISOString(),
    params: {
      lastFailed: job.params.lastFailed,
      keyword: job.params.keyword || null,
      maxfail: job.params.maxfail,
      workers: job.params.workers,
      timeoutPerTest: job.params.timeoutPerTest
    },
    verdict,
    errorCode,
    exitCode: finalExitCode,
    durationSec: rendered.runStatus.durationSec ?? null,
    summary: rendered.runStatus.summary || null,
    scope: rendered.runStatus.scope || null,
    executedVia: 'host-bridge',
    fixOnly: job.params.fixOnly,
    fixAttempts,
    errorSignature,
    loopGuard
  });

  job.status = verdict === 'CANCELLED' ? 'CANCELLED' : 'DONE';
  job.verdict = verdict;
  job.result = {
    body: buildResponseBody({
      resultDir: job.resultDir,
      issueKey: job.issueKey,
      project: job.project,
      cwd: job.cwd,
      runId: job.runId,
      logFile: job.logFile,
      junitFile: job.junitFile,
      stdoutTail: job.stdoutState.tail,
      stderrTail: job.stderrState.tail,
      exitCode: finalExitCode,
      message,
      verdict,
      errorCode,
      summary: junitParsed.summary,
      failures: junitParsed.failures,
      durationSec: rendered.runStatus.durationSec ?? null,
      reportPath,
      runStatusPath,
      executedVia: 'host-bridge',
      scope: rendered.runStatus.scope || (job.params.partial ? { partial: true, filters: job.params.scopeFilters } : null),
      fixAttempts: fixAttempts || undefined,
      errorSignature,
      loopGuard
    }),
    rendered
  };

  releaseLock(job.rootDir, job.issueKey, job.runId);
  activeRuns.delete(job.activeKey);
  job.resolve(job.result);
  sp?.resolve?.(job.result);
  if (job.deferredResolve) job.deferredResolve(job.result);
  job._resolveDone?.();
}

function startPytestJob({ cwd, rootDir, issueKey, project, testDir, resultDir, target, runner, params, runId, activeKey }) {
  const logFile = path.join(resultDir, 'test-output.log');
  const junitFile = path.join(resultDir, 'junit.xml');
  const args = buildPytestArgs(runner, target, junitFile, params);
  const env = buildSafePytestEnv(cwd, testDir, rootDir);

  const job = {
    runId,
    issueKey,
    project,
    cwd,
    rootDir,
    activeKey,
    resultDir,
    logFile,
    junitFile,
    lockFilePath: lockFile(rootDir, issueKey),
    params,
    status: 'RUNNING',
    verdict: 'RUNNING',
    startedAt: Date.now(),
    finished: false,
    stdoutState: { tail: '' },
    stderrState: { tail: '' },
    stdoutBuffer: '',
    stderrBuffer: '',
    childErrorMessage: '',
    stdoutStream: null,
    stderrStream: null,
    logStream: fs.createWriteStream(logFile),
    resolve: null,
    deferredResolve: null,
    donePromise: null,
    _resolveDone: null
  };
  job.donePromise = new Promise((r) => { job._resolveDone = r; });
  job.logStream.on('error', () => {});
  job.stdoutStream = { write: (s) => { tailAppend(job.stdoutState, s); } };
  job.stderrStream = { write: (s) => { tailAppend(job.stderrState, s); } };

  // line-buffered redaction to disk
  const writeRedactedLines = (chunk, isErr) => {
    let buf = isErr ? job.stderrBuffer : job.stdoutBuffer;
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    if (isErr) job.stderrBuffer = buf; else job.stdoutBuffer = buf;
    if (lines.length > 0) {
      const redacted = redactSensitiveText(lines.join('\n'));
      const out = `${redacted}\n`;
      job.logStream.write(out);
      if (isErr) job.stderrStream.write(out);
      else job.stdoutStream.write(out);
    }
  };

  return new Promise((resolve) => {
    job.resolve = resolve;
    let child;
    try {
      child = spawn(runner.bin, args, { cwd, shell: false, detached: true, env });
    } catch (err) {
      job.childErrorMessage = err.message;
      job.logStream.end();
      job.finished = true;
      releaseLock(rootDir, issueKey, runId);
      activeRuns.delete(activeKey);
      const result = { body: { stdout: '', stderr: err.message, exitCode: 1, error: { message: err.message }, project, issueKey, hostCwd: cwd, runId, executedVia: 'host-bridge' } };
      job.result = result;
      resolve(result);
      job._resolveDone?.();
      return;
    }
    job.child = child;
    activeRuns.set(activeKey, job);
    writeLock(rootDir, issueKey, {
      runId,
      pid: child.pid,
      pgid: child.pid,
      startedAt: job.startedAt,
      issueKey,
      cwd
    });

    child.stdout.on('data', (d) => writeRedactedLines(d, false));
    child.stderr.on('data', (d) => writeRedactedLines(d, true));

    let isTimeout = false;
    let cancelRequested = false;
    job.cancelRequested = false;
    job.requestCancel = (killOpts) => {
      if (job.finished) return;
      if (cancelRequested) {
        // Nếu đang shutdown và caller truyền lịch kill nhanh hơn, đặt lại timer leo thang
        if (killOpts) {
          if (job.clearKill) job.clearKill();
          job.clearKill = startEscalatingKill(child, killOpts);
        }
        return;
      }
      cancelRequested = true;
      job.cancelRequested = true;
      job.clearKill = startEscalatingKill(child, killOpts);
    };

    job.timer = setTimeout(() => {
      if (job.finished) return;
      isTimeout = true;
      job.clearKill = startEscalatingKill(child);
    }, params.suiteTimeoutMs);
    if (job.timer.unref) job.timer.unref();

    child.on('error', (err) => {
      job.childErrorMessage = err.message;
      finalizeJob(job, { code: 1, signal: null, isTimeout: false, cancelRequested: false });
    });
    child.on('close', (code, signal) => {
      finalizeJob(job, { code, signal, isTimeout, cancelRequested });
    });
  });
}

function locateActiveJob(issueKey, project, rootDir) {
  for (const job of activeRuns.values()) {
    if (job.issueKey === issueKey && (!project || job.project === project) && job.rootDir === rootDir) return job;
  }
  return null;
}

function createJobRecord(fields) {
  const job = { ...fields };
  jobs.set(job.runId, job);
  if (jobs.size > 100) {
    const firstKey = jobs.keys().next().value;
    jobs.delete(firstKey);
  }
  return job;
}

export async function handleRunPytest(payload = {}, rootDir = DEFAULT_ROOT) {
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  if (!issueKey || !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { stdout: '', stderr: 'Thiếu hoặc sai định dạng issueKey.', exitCode: 4, error: { message: 'Invalid issueKey' } } };
  }

  const rawProject = String(payload.project || '').trim();
  const { cwd, project, allowedRoots } = resolveHostProjectDir({ issueKey, project: rawProject, rootDir });

  let ticketDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
  if (!fs.existsSync(ticketDir) && fs.existsSync(path.resolve(cwd, 'workspace', issueKey))) {
    ticketDir = path.resolve(cwd, 'workspace', issueKey);
  }
  if (!isPathInsideRoots(ticketDir, allowedRoots)) {
    return { status: 403, body: { stdout: '', stderr: 'Đường dẫn ticket ngoài phạm vi workspace được phép.', exitCode: 4, error: { message: 'Path outside workspace' } } };
  }
  const testDir = path.resolve(ticketDir, 'test');
  const stepsDir = path.resolve(testDir, 'steps');
  const resultDir = path.resolve(testDir, 'result');

  const reqTestFiles = String(payload.testFiles || '').trim();
  let target = '';
  if (reqTestFiles) {
    const translated = translateContainerPath(reqTestFiles, rootDir);
    const candidate = path.isAbsolute(translated) ? path.resolve(translated) : path.resolve(cwd, translated);
    if (!isPathInsideRoots(candidate, [testDir]) || !isPathInsideRoots(candidate, allowedRoots)) {
      return {
        status: 403,
        body: {
          stdout: '',
          stderr: `Từ chối truy cập testFiles ngoài thư mục test của ticket: ${candidate}`,
          exitCode: 4,
          error: { message: 'TESTPATH_OUTSIDE_TICKET' }
        }
      };
    }
    target = candidate;
  } else if (fs.existsSync(stepsDir)) {
    target = stepsDir;
  } else if (fs.existsSync(testDir)) {
    target = testDir;
  } else {
    return {
      status: 200,
      body: { stdout: '', stderr: `Không tìm thấy thư mục test cho ${issueKey}`, exitCode: 4, error: { message: 'Không tìm thấy thư mục test' }, project, issueKey, hostCwd: cwd }
    };
  }
  if (!fs.existsSync(target)) {
    return {
      status: 200,
      body: { stdout: '', stderr: `Không tìm thấy mục tiêu kiểm thử: ${target}`, exitCode: 4, error: { message: 'Test target not found' }, project, issueKey, hostCwd: cwd }
    };
  }

  const params = parseRunParams(payload);
  if (params.errors.length > 0) {
    return { status: 400, body: { stdout: '', stderr: params.errors.join('; '), exitCode: 4, error: { message: params.errors.join('; ') } } };
  }

  fs.mkdirSync(resultDir, { recursive: true });
  const runner = resolveHostPytest(cwd, rootDir);
  if (!runner) {
    return {
      status: 200,
      body: {
        stdout: '',
        stderr: 'RUNNER_MISSING: Không tìm thấy pytest trên máy host (.venv/bin/pytest hoặc PATH).',
        exitCode: 4,
        error: { message: 'Không tìm thấy pytest trên host' },
        project,
        issueKey,
        hostCwd: cwd
      }
    };
  }

  const activeKey = `${cwd}::${issueKey}`;
  const existingActive = activeRuns.get(activeKey);
  if (existingActive && !existingActive.finished) {
    if (!params.forceRestart) {
      return {
        status: 409,
        body: {
          errorCode: 'RUN_IN_PROGRESS',
          error: { message: 'Đang có run khác cho ticket này' },
          activeRunId: existingActive.runId,
          issueKey,
          status: existingActive.status
        }
      };
    }
    existingActive.requestCancel?.();
    await new Promise((resolve) => {
      const deadline = Date.now() + 10000;
      const check = () => {
        if (existingActive.finished || Date.now() >= deadline) return resolve();
        setTimeout(check, 100);
      };
      check();
    });
  }

  const runId = crypto.randomUUID();
  const lockRes = acquireLock(rootDir, issueKey, { runId, startedAt: Date.now(), cwd, issueKey });
  if (!lockRes.ok) {
    const existing = lockRes.existing || {};
    if (params.forceRestart) {
      const oldPid = Number(existing.pgid || existing.pid);
      // Tránh kill nhầm PID bị tái sử dụng: chỉ kill khi command line vẫn là pytest
      const cmdRes = Number.isFinite(oldPid) && oldPid > 0
        ? spawnSync('ps', ['-p', String(oldPid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 })
        : null;
      const oldCmd = (cmdRes && cmdRes.status === 0) ? String(cmdRes.stdout || '') : '';
      if (isPidAlive(oldPid) && /pytest/i.test(oldCmd)) {
        try { process.kill(-oldPid, 'SIGINT'); } catch (_) {}
        await new Promise((r) => setTimeout(r, 500));
        try { process.kill(-oldPid, 'SIGKILL'); } catch (_) {}
      }
      try { fs.rmSync(lockFile(rootDir, issueKey), { force: true }); } catch (_) {}
    } else {
      return {
        status: 409,
        body: { errorCode: 'RUN_IN_PROGRESS', error: { message: 'Đang có run khác cho ticket này' }, activeRunId: existing.runId || null, issueKey }
      };
    }
  }

  const statusPath = resolveStatusPath(cwd, issueKey);
  const initialStatus = {
    issueKey,
    project,
    runId,
    status: 'RUNNING',
    verdict: 'RUNNING',
    startedAt: new Date().toISOString(),
    timestamp: new Date().toISOString(),
    ...(params.partial ? { scope: { partial: true, filters: params.scopeFilters } } : {})
  };

  const isAsync = payload.async === true || payload.async === 'true';
  if (isAsync) {
    try { writeJsonAtomic(statusPath, initialStatus); } catch (_) {}
  }
  const jobPromise = startPytestJob({
    cwd,
    rootDir,
    issueKey,
    project,
    testDir,
    resultDir,
    target,
    runner,
    params,
    runId,
    activeKey
  });
  const job = activeRuns.get(activeKey);
  if (job) {
    createJobRecord({ runId, issueKey, project, cwd, rootDir, status: 'RUNNING', startedAt: Date.now(), job });
    if (isAsync) {
      jobPromise.catch(() => {});
      return {
        status: 202,
        body: {
          runId,
          issueKey,
          project,
          status: 'RUNNING',
          verdict: 'RUNNING',
          statusFile: path.join(resultDir, 'run-status.json'),
          startedAt: initialStatus.startedAt,
          executedVia: 'host-bridge'
        }
      };
    }
  }

  const result = await jobPromise;
  return { status: 200, body: result.body };
}

export async function handleRunStatus(payload = {}, rootDir = DEFAULT_ROOT) {
  const runId = String(payload.runId || '').trim();
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  const project = String(payload.project || '').trim();
  if (issueKey && !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { error: 'INVALID_ISSUE_KEY', errorCode: 'INVALID_ISSUE_KEY', issueKey } };
  }

  const record = runId ? jobs.get(runId) : null;
  const activeJob = record ? (record.job || null) : null;
  if (activeJob) {
    if (activeJob.finished && activeJob.result) {
      const body = activeJob.result.body || {};
      const rs = activeJob.result.rendered?.runStatus || {};
      return {
        status: 200,
        body: {
          runId: activeJob.runId,
          issueKey: activeJob.issueKey,
          project: activeJob.project,
          status: activeJob.status,
          finished: true,
          verdict: body.verdict || rs.verdict,
          errorCode: body.errorCode || rs.errorCode || null,
          summary: body.summary || null,
          failures: body.failures || [],
          durationSec: body.durationSec ?? null,
          reportPath: body.reportPath || '',
          runStatusPath: body.runStatusPath || '',
          message: activeJob.result.rendered?.message || '',
          success: rs.success === true,
          fixAttempts: body.fixAttempts || rs.fixAttempts || 0,
          errorSignature: body.errorSignature || rs.errorSignature || '',
          loopGuard: body.loopGuard || rs.loopGuard || null,
          elapsedSec: Math.round(((Date.now() - activeJob.startedAt)) / 100) / 10
        }
      };
    }
    return {
      status: 200,
      body: {
        runId: activeJob.runId,
        issueKey: activeJob.issueKey,
        project: activeJob.project,
        status: activeJob.status || 'RUNNING',
        verdict: 'RUNNING',
        finished: false,
        success: false,
        elapsedSec: Math.round((Date.now() - activeJob.startedAt) / 100) / 10
      }
    };
  }

  if (issueKey) {
    const { cwd } = resolveHostProjectDir({ issueKey, project, rootDir });
    const active = activeRuns.get(`${cwd}::${issueKey}`);
    if (active) {
      if (active.finished && active.result) {
        const body = active.result.body || {};
        const rs = active.result.rendered?.runStatus || {};
        return {
          status: 200,
          body: {
            runId: active.runId,
            issueKey: active.issueKey,
            project: active.project,
            status: active.status,
            finished: true,
            verdict: body.verdict || rs.verdict,
            errorCode: body.errorCode || rs.errorCode || null,
            summary: body.summary || null,
            failures: body.failures || [],
            durationSec: body.durationSec ?? null,
            reportPath: body.reportPath || '',
            runStatusPath: body.runStatusPath || '',
            message: active.result.rendered?.message || '',
            success: rs.success === true,
            fixAttempts: body.fixAttempts || rs.fixAttempts || 0,
            errorSignature: body.errorSignature || rs.errorSignature || '',
            loopGuard: body.loopGuard || rs.loopGuard || null,
            elapsedSec: Math.round((Date.now() - active.startedAt) / 100) / 10
          }
        };
      }
      return {
        status: 200,
        body: { runId: active.runId, issueKey: active.issueKey, project: active.project, status: active.status || 'RUNNING', verdict: 'RUNNING', finished: false, success: false, elapsedSec: Math.round((Date.now() - active.startedAt) / 100) / 10 }
      };
    }
    const p = resolveStatusPath(cwd, issueKey);
    if (fs.existsSync(p)) {
      try {
        const rs = JSON.parse(fs.readFileSync(p, 'utf8'));
        return { status: 200, body: { ...rs, finished: rs.status !== 'RUNNING' && rs.verdict !== 'RUNNING' } };
      } catch (_) {}
    }
  }
  return { status: 404, body: { error: 'RUN_NOT_FOUND', errorCode: 'RUN_NOT_FOUND', runId: runId || null } };
}

export async function handleRunCancel(payload = {}, rootDir = DEFAULT_ROOT) {
  const runId = String(payload.runId || '').trim();
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  const project = String(payload.project || '').trim();
  if (issueKey && !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { ok: false, error: 'INVALID_ISSUE_KEY', errorCode: 'INVALID_ISSUE_KEY', issueKey } };
  }
  let job = runId ? jobs.get(runId) : null;
  let active = null;
  if (job && job.job) active = job.job;
  if (!active && issueKey) {
    const { cwd } = resolveHostProjectDir({ issueKey, project, rootDir });
    active = activeRuns.get(`${cwd}::${issueKey}`) || null;
  }
  if (!active) {
    return { status: 404, body: { ok: false, errorCode: 'RUN_NOT_FOUND', error: { message: 'Không tìm thấy run đang chạy' } } };
  }
  active.requestCancel?.();
  return { status: 200, body: { ok: true, runId: active.runId, issueKey: active.issueKey, status: 'CANCELLING' } };
}

export function getActiveRunKeys() {
  return [...activeRuns.keys()];
}

export async function cleanupActiveRuns({ sigtermDelayMs = 1500, sigkillDelayMs = 3000, waitAfterKillMs = 800 } = {}) {
  const snapshot = [...activeRuns.values()];
  if (snapshot.length === 0) return 0;

  const totalWaitMs = Math.max(200, sigkillDelayMs + waitAfterKillMs);
  const waits = snapshot.map((job) => new Promise((resolve) => {
    if (job.finished) {
      releaseLock(job.rootDir, job.issueKey, job.runId);
      activeRuns.delete(job.activeKey);
      resolve();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve();
    };

    if (job.donePromise) {
      job.donePromise.then(done, done);
    }

    try {
      job.requestCancel?.({ sigtermDelayMs, sigkillDelayMs });
    } catch (_) {}

    const child = job.child;
    const guardTimer = setTimeout(() => {
      if (!job.finished && child) {
        signalProcessGroup(child, 'SIGKILL');
      }
      if (!job.finished) {
        if (!child || !isPidAlive(child.pid)) {
          finalizeJob(job, { code: 130, signal: 'SIGKILL', isTimeout: false, cancelRequested: true });
        }
      }
      done();
    }, totalWaitMs);
    guardTimer.unref?.();
  }));

  await Promise.allSettled(waits);
  for (const job of snapshot) {
    if (job.finished || !job.child || !isPidAlive(job.child.pid)) {
      releaseLock(job.rootDir, job.issueKey, job.runId);
      activeRuns.delete(job.activeKey);
    }
  }
  return snapshot.length;
}
