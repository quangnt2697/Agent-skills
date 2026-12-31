const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const input = $input.first();
const payload = input.json || {};
const issueKey = (payload.issueKey || '').toUpperCase();
let project = (payload.project || '').trim();
const reqTestFiles = (payload.testFiles || '').trim();
const envGet = (k) => {
  if (typeof $env !== 'undefined' && $env && $env[k] !== undefined) return $env[k];
  try { return require('process').env[k]; } catch (_) { return undefined; }
};

const requestParams = {
  lastFailed: payload.lastFailed === true || payload.lastFailed === 'true',
  ...(payload.keyword ? { keyword: String(payload.keyword) } : {}),
  maxfail: payload.maxfail !== undefined ? payload.maxfail : 0,
  workers: payload.workers !== undefined ? payload.workers : 1,
  timeoutPerTest: payload.timeoutPerTest !== undefined ? payload.timeoutPerTest : 60,
  suiteTimeoutMs: payload.suiteTimeoutMs !== undefined ? payload.suiteTimeoutMs : undefined,
  forceRestart: payload.forceRestart === true || payload.forceRestart === 'true',
  fixOnly: payload.fixOnly === true || payload.fixOnly === 'true'
};
const isAsync = payload.async === true || payload.async === 'true';
const FORCE_HOST_BRIDGE = String(envGet('FORCE_HOST_BRIDGE') || '').toLowerCase() === 'true';

let procEnv = {};
let procCwd = '';
try {
  const proc = require('process');
  if (proc) {
    procEnv = proc.env || {};
    if (typeof proc.cwd === 'function') procCwd = proc.cwd();
  }
} catch (_) {}

if (payload.error || !issueKey) {
  return [{ json: { stdout: '', stderr: payload.error || 'Thiếu tham số issueKey.', exitCode: 4, error: { message: payload.error || 'Thiếu tham số issueKey.' }, errorType: payload.errorType || null, isError: true, project, issueKey, cwd: procCwd } }];
}

let cwd = envGet('AGENT_WORKSPACE_DIR') || procCwd || '';

let projects = {};
try {
  const projectsFile = [
    path.resolve(cwd, 'config', 'projects.json'),
    path.resolve(cwd, 'projects.json')
  ].find(p => fs.existsSync(p));
  if (projectsFile) {
    projects = JSON.parse(fs.readFileSync(projectsFile, 'utf8'));
  }
} catch (e) {}

if (project) {
  if (projects[project]) {
    cwd = projects[project];
  } else {
    const scanDirsRaw = envGet('PROJECT_SCAN_DIRS') || '';
    const scanDirs = scanDirsRaw.split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    let foundDir = '';
    for (const sDir of scanDirs) {
      const candidate = path.resolve(sDir, project);
      if (fs.existsSync(candidate)) { foundDir = candidate; break; }
    }
    if (foundDir) cwd = foundDir;
    else if (fs.existsSync(path.resolve(cwd, project))) cwd = path.resolve(cwd, project);
  }
} else {
  const projectKeys = Object.keys(projects);
  if (projectKeys.length === 1) {
    cwd = projects[projectKeys[0]];
    project = projectKeys[0];
  } else {
    const candidateDirs = [
      path.resolve(cwd, 'workspace', 'issues', issueKey, 'test'),
      path.resolve(cwd, 'workspace', issueKey, 'test')
    ];
    let currentTestDir = candidateDirs.find(d => fs.existsSync(d));
    if (!currentTestDir) {
      for (const [pName, pPath] of Object.entries(projects)) {
        const pCandidates = [
          path.resolve(pPath, 'workspace', 'issues', issueKey, 'test'),
          path.resolve(pPath, 'workspace', issueKey, 'test')
        ];
        const found = pCandidates.find(d => fs.existsSync(d));
        if (found) {
          cwd = pPath;
          project = pName;
          currentTestDir = found;
          break;
        }
      }
    }
  }
}

function readBridgeToken() {
  const candidates = [
    '/home/node/.n8n/host-bridge-token',
    path.join(cwd, '.n8n-data', 'host-bridge-token'),
    '/workspace/.n8n-data/host-bridge-token'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const t = fs.readFileSync(p, 'utf8').trim();
        if (t) return t;
      } catch (_) {}
    }
  }
  return envGet('HOST_BRIDGE_TOKEN') || procEnv.HOST_BRIDGE_TOKEN || '';
}

function callHostBridge(endpoint, bodyObj, timeoutMs = 610000) {
  const http = require('http');
  const https = require('https');
  const { URL } = require('url');
  const { Buffer } = require('buffer');
  const bridgePort = envGet('HOST_BRIDGE_PORT') || '5680';
  const bridgeUrl = (envGet('HOST_BRIDGE_URL') || `http://host.docker.internal:${bridgePort}`).replace(/\/$/, '');
  const token = readBridgeToken();
  return new Promise((resolve, reject) => {
    const parsed = new URL(`${bridgeUrl}${endpoint}`);
    const lib = parsed.protocol === 'https:' ? https : http;
    const payloadStr = JSON.stringify(bodyObj);
    const req = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payloadStr),
        'x-bridge-token': token
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw) });
        } catch (e) {
          reject(new Error(`Host Bridge invalid JSON (HTTP ${res.statusCode}): ${raw.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Host Bridge request timeout')); });
    req.write(payloadStr);
    req.end();
  });
}

function resolvePytestRunner() {
  const candidates = [
    [path.join(cwd, '.venv', 'bin', 'pytest'), []],
    ['/workspace/.venv/bin/pytest', []],
    ['pytest', []],
    ['python3', ['-m', 'pytest']]
  ];
  for (const [bin, prefixArgs] of candidates) {
    if (bin.includes('/') && !fs.existsSync(bin)) continue;
    const probe = spawnSync(bin, [...prefixArgs, '--help'], { cwd, encoding: 'utf8', timeout: 5000 });
    if (probe.status === 0) {
      const hasTimeoutPlugin = /--timeout\b/.test(probe.stdout || '');
      const hasXdist = /--numprocesses\b/.test(probe.stdout || '');
      return { bin, prefixArgs, hasTimeoutPlugin, hasXdist };
    }
  }
  return null;
}

const runner = FORCE_HOST_BRIDGE ? null : resolvePytestRunner();

// Nếu container không có pytest (Alpine) hoặc FORCE_HOST_BRIDGE=true, ủy quyền sang Host Runner Bridge
if (!runner) {
  const bridgeTimeoutMs = isAsync
    ? 15000
    : Number.parseInt(envGet('QA_BRIDGE_TIMEOUT_MS') || '840000', 10);
  try {
    const bridgeRes = await callHostBridge('/run-pytest', {
      issueKey,
      project,
      testFiles: reqTestFiles,
      ...requestParams,
      async: isAsync
    }, bridgeTimeoutMs);
    const b = bridgeRes.data || {};
    if (bridgeRes.status >= 400) {
      return [{ json: { stdout: '', stderr: b.error?.message || b.error || b.stderr || `Host Bridge HTTP ${bridgeRes.status}`, exitCode: 4, errorCode: b.errorCode || null, error: { message: b.error?.message || b.error || 'Host Bridge error', errorCode: b.errorCode || null }, project, issueKey, cwd } }];
    }
    if (b.status === 'RUNNING' && b.runId) {
      return [{
        json: {
          _asyncRunning: true,
          status: 'RUNNING',
          verdict: 'RUNNING',
          runId: b.runId,
          issueKey,
          project: project || b.project || '',
          cwd,
          hostCwd: b.hostCwd || cwd,
          statusFile: b.statusFile || '',
          executedVia: 'host-bridge',
          success: false
        }
      }];
    }
    return [{
      json: {
        stdout: b.stdout || '',
        stderr: b.stderr || '',
        exitCode: typeof b.exitCode === 'number' ? b.exitCode : 1,
        message: b.message || '',
        verdict: b.verdict || null,
        errorCode: b.errorCode || null,
        summary: b.summary || null,
        failures: b.failures || null,
        durationSec: b.durationSec !== undefined ? b.durationSec : null,
        scope: b.scope || null,
        reportPath: b.reportPath || '',
        runStatusPath: b.runStatusPath || '',
        runId: b.runId || null,
        project: b.project || project,
        issueKey,
        cwd,
        hostCwd: b.hostCwd || cwd,
        logFile: b.logFile || '',
        junitFile: b.junitFile || '',
        executedVia: b.executedVia || 'host-bridge'
      }
    }];
  } catch (bridgeErr) {
    return [{
      json: {
        stdout: '',
        stderr: `RUNNER_MISSING: Không tìm thấy pytest trong container và không kết nối được Host Bridge (${bridgeErr.message}). Chạy "npm run bridge:start" trên máy host.`,
        exitCode: 4,
        error: { message: `Host Bridge unreachable: ${bridgeErr.message}` },
        project,
        issueKey,
        cwd
      }
    }];
  }
}

let ticketDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
if (!fs.existsSync(ticketDir)) {
  ticketDir = path.resolve(cwd, 'workspace', issueKey);
}
const testDir = path.resolve(ticketDir, 'test');
const stepsDir = path.resolve(testDir, 'steps');
const resultDir = path.resolve(testDir, 'result');

if (!fs.existsSync(resultDir)) {
  fs.mkdirSync(resultDir, { recursive: true });
}

let target = '';
if (reqTestFiles) {
  target = path.resolve(cwd, reqTestFiles);
  if (!path.resolve(target).startsWith(path.resolve(testDir) + path.sep) && path.resolve(target) !== path.resolve(testDir)) {
    return [{ json: { stdout: '', stderr: 'Từ chối truy cập testFiles ngoài thư mục test của ticket.', exitCode: 4, errorCode: 'TESTPATH_OUTSIDE_TICKET', error: { message: 'TESTPATH_OUTSIDE_TICKET' }, project, issueKey, cwd } }];
  }
} else if (fs.existsSync(stepsDir)) {
  target = stepsDir;
} else if (fs.existsSync(testDir)) {
  target = testDir;
} else {
  return [{ json: { stdout: '', stderr: 'Không tìm thấy thư mục test', exitCode: 4, error: { message: 'Không tìm thấy thư mục test' }, project, issueKey, cwd } }];
}

const logFile = path.join(resultDir, 'test-output.log');
const junitFile = path.join(resultDir, 'junit.xml');

const logStream = fs.createWriteStream(logFile);

const perTestTimeout = Math.min(180, Math.max(10, Number.parseInt(requestParams.timeoutPerTest, 10) || 60));
const args = [
  ...runner.prefixArgs,
  target,
  '-v',
  '--tb=short',
  ...(runner.hasTimeoutPlugin ? [`--timeout=${perTestTimeout}`] : []),
  '--durations=10',
  '-o', 'python_files=test*.py *test.py test-*.py *-test.py test_*.py *_test.py',
  `--junitxml=${junitFile}`
];
if (requestParams.lastFailed) args.push('--lf');
if (requestParams.keyword) args.push('-k', String(requestParams.keyword));
const maxfailNum = Number.parseInt(requestParams.maxfail, 10) || 0;
if (maxfailNum > 0) args.push(`--maxfail=${maxfailNum}`);
const workersNum = Number.parseInt(requestParams.workers, 10) || 1;
if (workersNum > 1 && runner.hasXdist) args.push('-n', String(workersNum), '--dist', 'loadscope');

return new Promise((resolve) => {
  const child = spawn(runner.bin, args, { cwd: cwd, shell: false });
  const MAX_MEM_BUF = 256 * 1024;
  let stdoutData = '';
  let stderrData = '';

  child.stdout.on('data', (data) => {
    stdoutData += data.toString();
    if (stdoutData.length > MAX_MEM_BUF) stdoutData = stdoutData.slice(-MAX_MEM_BUF);
    logStream.write(data);
  });

  child.stderr.on('data', (data) => {
    stderrData += data.toString();
    if (stderrData.length > MAX_MEM_BUF) stderrData = stderrData.slice(-MAX_MEM_BUF);
    logStream.write(data);
  });

  let isTimeout = false;
  const suiteTimeoutMs = Number.parseInt(envGet('QA_SUITE_TIMEOUT_MS') || '780000', 10);
  const timer = setTimeout(() => {
    isTimeout = true;
    try { child.kill('SIGINT'); } catch (_) {}
    setTimeout(() => { try { child.kill('SIGTERM'); } catch (_) {} }, 2500);
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 5500);
  }, suiteTimeoutMs);

  child.on('close', (code, signal) => {
    clearTimeout(timer);
    logStream.end();

    let exitCode = code;
    let message = '';

    if (isTimeout || signal === 'SIGKILL') {
      exitCode = 124;
      message = 'SUITE TIMEOUT: Chạy test quá thời gian cho phép';
    }

    resolve([{
      json: {
        stdout: stdoutData.slice(-65536),
        stderr: stderrData.slice(-65536),
        exitCode: exitCode !== null ? exitCode : 1,
        message: message,
        project: project,
        issueKey: issueKey,
        cwd: cwd,
        logFile: logFile,
        junitFile: junitFile
      }
    }]);
  });

  child.on('error', (err) => {
    clearTimeout(timer);
    logStream.end();
    resolve([{
      json: {
        stdout: stdoutData,
        stderr: err.message,
        exitCode: 1,
        error: { message: err.message },
        project: project,
        issueKey: issueKey,
        cwd: cwd
      }
    }]);
  });
});
