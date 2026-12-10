/**
 * Host Bridge Runner Handlers (`scripts/lib/host-bridge/runner-handlers.js`)
 *
 * Xử lý các endpoint chạy tiến trình trên Host:
 * - `/run-pytest`
 * - `/squash-push`
 * - `/repo-sync`
 */

import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ISSUE_KEY_RE,
  isPathInsideRoots,
  resolveHostProjectDir,
  translateContainerPath
} from '../projects-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..');
const CA_BUNDLE_REL = path.join('.n8n-data', 'corporate-ca.pem');

export function resolveHostPytest(cwd, rootDir = DEFAULT_ROOT) {
  const candidates = [
    [path.join(cwd, '.venv', 'bin', 'pytest'), []],
    [path.join(rootDir, '.venv', 'bin', 'pytest'), []],
    ['pytest', []],
    ['python3', ['-m', 'pytest']],
    ['/usr/bin/python3', ['-m', 'pytest']]
  ];
  const userPyDir = path.join(os.homedir(), 'Library', 'Python');
  if (fs.existsSync(userPyDir)) {
    for (const ver of fs.readdirSync(userPyDir)) {
      candidates.push([path.join(userPyDir, ver, 'bin', 'pytest'), []]);
    }
  }
  for (const [bin, prefixArgs] of candidates) {
    if (bin.includes(path.sep) && !fs.existsSync(bin)) continue;
    const probe = spawnSync(bin, [...prefixArgs, '--help'], { cwd, encoding: 'utf8', timeout: 5000 });
    if (probe.status === 0) {
      return {
        bin,
        prefixArgs,
        hasTimeoutPlugin: /--timeout\b/.test(probe.stdout || '')
      };
    }
  }
  return null;
}

export async function handleRunPytest(payload = {}, rootDir = DEFAULT_ROOT) {
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  if (!issueKey || !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { stdout: '', stderr: 'Thiếu hoặc sai định dạng issueKey.', exitCode: 4, error: { message: 'Invalid issueKey' } } };
  }

  const rawProject = String(payload.project || '').trim();
  const reqTestFiles = translateContainerPath(String(payload.testFiles || '').trim(), rootDir);
  const { cwd, project, allowedRoots } = resolveHostProjectDir({ issueKey, project: rawProject, rootDir });

  let ticketDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
  if (!fs.existsSync(ticketDir) && fs.existsSync(path.resolve(cwd, 'workspace', issueKey))) {
    ticketDir = path.resolve(cwd, 'workspace', issueKey);
  }
  const testDir = path.resolve(ticketDir, 'test');
  const stepsDir = path.resolve(testDir, 'steps');
  const resultDir = path.resolve(testDir, 'result');

  let target = '';
  if (reqTestFiles) {
    target = path.isAbsolute(reqTestFiles) ? path.resolve(reqTestFiles) : path.resolve(cwd, reqTestFiles);
    if (!isPathInsideRoots(target, allowedRoots)) {
      return {
        status: 403,
        body: { stdout: '', stderr: `Từ chối truy cập testFiles ngoài phạm vi workspace: ${target}`, exitCode: 4, error: { message: 'Path outside workspace' } }
      };
    }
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

  if (!fs.existsSync(resultDir)) {
    fs.mkdirSync(resultDir, { recursive: true });
  }

  const logFile = path.join(resultDir, 'test-output.log');
  const junitFile = path.join(resultDir, 'junit.xml');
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

  const args = [
    ...runner.prefixArgs,
    target,
    '-v',
    '--tb=short',
    ...(runner.hasTimeoutPlugin ? ['--timeout=60'] : []),
    '-o', 'python_files=test*.py *test.py test-*.py *-test.py test_*.py *_test.py',
    `--junitxml=${junitFile}`
  ];

  const logStream = fs.createWriteStream(logFile);
  const caCertPath = path.join(rootDir, CA_BUNDLE_REL);
  const pytestEnv = {
    ...process.env,
    HEADLESS: process.env.HEADLESS || 'true',
    ...(fs.existsSync(caCertPath) && !process.env.NODE_EXTRA_CA_CERTS ? { NODE_EXTRA_CA_CERTS: caCertPath } : {})
  };

  return await new Promise((resolve) => {
    const child = spawn(runner.bin, args, { cwd, shell: false, env: pytestEnv });
    let stdoutData = '';
    let stderrData = '';
    let isTimeout = false;

    child.stdout.on('data', (d) => {
      stdoutData += d.toString();
      logStream.write(d);
    });
    child.stderr.on('data', (d) => {
      stderrData += d.toString();
      logStream.write(d);
    });

    const timer = setTimeout(() => {
      isTimeout = true;
      child.kill('SIGKILL');
    }, 600000);

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      logStream.end();
      let exitCode = code;
      let message = '';
      if (isTimeout || signal === 'SIGKILL') {
        exitCode = 124;
        message = 'SUITE TIMEOUT: Chạy test quá 10 phút';
      }
      resolve({
        status: 200,
        body: {
          stdout: stdoutData,
          stderr: stderrData,
          exitCode: exitCode !== null ? exitCode : 1,
          message,
          project,
          issueKey,
          hostCwd: cwd,
          logFile,
          junitFile,
          executedVia: 'host-bridge'
        }
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      logStream.end();
      resolve({
        status: 200,
        body: {
          stdout: stdoutData,
          stderr: err.message,
          exitCode: 1,
          error: { message: err.message },
          project,
          issueKey,
          hostCwd: cwd,
          executedVia: 'host-bridge'
        }
      });
    });
  });
}

export async function handleSquashPush(payload = {}, rootDir = DEFAULT_ROOT) {
  const issueKey = String(payload.issueKey || '').toUpperCase().trim();
  if (!issueKey || !ISSUE_KEY_RE.test(issueKey)) {
    return { status: 400, body: { success: false, isError: true, error: 'Thiếu hoặc sai định dạng issueKey.' } };
  }

  const namejira = String(payload.namejira || issueKey).trim();
  const rawProjectRoot = translateContainerPath(String(payload.projectRoot || ''), rootDir);
  const { cwd, allowedRoots } = resolveHostProjectDir({
    issueKey,
    project: String(payload.project || '').trim(),
    rootDir
  });
  const effectiveRoot = rawProjectRoot && fs.existsSync(rawProjectRoot) && isPathInsideRoots(rawProjectRoot, allowedRoots)
    ? path.resolve(rawProjectRoot)
    : cwd;

  const featureCandidates = [
    payload.featureFile ? translateContainerPath(String(payload.featureFile), rootDir) : '',
    path.join(effectiveRoot, 'workspace', 'issues', issueKey, 'test', `${issueKey}.feature`),
    path.join(effectiveRoot, 'workspace', issueKey, 'test', `${issueKey}.feature`)
  ].filter(Boolean);

  const absFeatureFile = featureCandidates.find((p) => fs.existsSync(p));
  if (!absFeatureFile || !isPathInsideRoots(absFeatureFile, allowedRoots)) {
    return {
      status: 200,
      body: {
        success: false,
        isError: true,
        errorOutput: `Không tìm thấy file .feature hợp lệ cho ${issueKey}`
      }
    };
  }

  const scriptPath = path.join(rootDir, 'plugins/qa/skills/qa-squash-push/assets/squash-push.sh');
  if (!fs.existsSync(scriptPath)) {
    return {
      status: 200,
      body: { success: false, isError: true, errorOutput: `Không tìm thấy ${scriptPath}` }
    };
  }

  return await new Promise((resolve) => {
    execFile('bash', [scriptPath, issueKey, namejira || issueKey, absFeatureFile], {
      cwd: effectiveRoot,
      timeout: 180000,
      encoding: 'utf8',
      env: { ...process.env }
    }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          status: 200,
          body: {
            success: false,
            isError: true,
            issueKey,
            featureFile: absFeatureFile,
            errorOutput: `${stdout || ''}\n${stderr || err.message || ''}`.trim()
          }
        });
        return;
      }

      let syncMeta = null;
      const syncPath = [
        path.join(effectiveRoot, 'workspace', 'issues', issueKey, 'test', 'squash_sync.json'),
        path.join(effectiveRoot, 'workspace', issueKey, 'test', 'squash_sync.json')
      ].find((p) => fs.existsSync(p));
      if (syncPath) {
        try { syncMeta = JSON.parse(fs.readFileSync(syncPath, 'utf8')); } catch (_) {}
      }

      resolve({
        status: 200,
        body: {
          success: true,
          isError: false,
          issueKey,
          featureFile: absFeatureFile,
          namejira,
          stdout: stdout || '',
          syncMeta,
          executedVia: 'host-bridge'
        }
      });
    });
  });
}

export async function handleRepoSync(payload = {}, rootDir = DEFAULT_ROOT) {
  if (payload.force) {
    return {
      status: 400,
      body: { ok: false, isError: true, error: 'Không cho phép cờ --force qua Host Bridge API.' }
    };
  }

  const project = String(payload.project || '').trim();
  const branch = String(payload.branch || '').trim();
  const useAll = payload.all !== undefined ? Boolean(payload.all) : !project;
  const stash = payload.stash !== undefined ? Boolean(payload.stash) : false;
  const keepLocal = Boolean(payload.keepLocal);
  const dryRun = Boolean(payload.dryRun);
  const primaryOnly = Boolean(payload.primaryOnly);

  if (branch && (branch.startsWith('-') || /[\s\0]/.test(branch))) {
    return {
      status: 400,
      body: { ok: false, isError: true, error: `Tên nhánh không hợp lệ: ${branch}` }
    };
  }

  const { allowedRoots } = resolveHostProjectDir({ issueKey: 'SYNC', project: '', rootDir });
  if (project && (project.startsWith('/') || project.startsWith('.') || project.includes('/') || project.includes('\\'))) {
    const resolvedProject = path.isAbsolute(project) ? path.resolve(project) : path.resolve(rootDir, project);
    if (!isPathInsideRoots(resolvedProject, allowedRoots)) {
      return {
        status: 403,
        body: { ok: false, isError: true, error: `Từ chối đồng bộ đường dẫn ngoài phạm vi cấu hình: ${resolvedProject}` }
      };
    }
  }

  const scriptPath = fs.existsSync(path.join(rootDir, 'scripts', 'sync', 'repo-sync.js'))
    ? path.join(rootDir, 'scripts', 'sync', 'repo-sync.js')
    : path.join(DEFAULT_ROOT, 'scripts', 'sync', 'repo-sync.js');

  if (!fs.existsSync(scriptPath)) {
    return {
      status: 200,
      body: { ok: false, isError: true, error: `Không tìm thấy ${scriptPath}` }
    };
  }

  const env = { ...process.env };
  const localProjects = [
    path.join(rootDir, 'config', 'projects.json'),
    path.join(rootDir, 'projects.json')
  ].find((p) => fs.existsSync(p));
  if (rootDir !== DEFAULT_ROOT) {
    if (localProjects) env.REPO_SYNC_CONFIG_PATH = localProjects;
    else delete env.PROJECT_SCAN_DIRS;
  }

  const cliArgs = [scriptPath];
  if (project) cliArgs.push('-p', project);
  else if (useAll) cliArgs.push('--all');
  if (branch) cliArgs.push('-b', branch);
  if (stash) cliArgs.push('--stash');
  if (keepLocal) cliArgs.push('--keep-local');
  if (dryRun) cliArgs.push('--dry-run');
  if (primaryOnly) cliArgs.push('--primary-only');
  cliArgs.push('--json');

  return await new Promise((resolve) => {
    execFile(process.execPath, cliArgs, {
      cwd: rootDir,
      timeout: 300000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      env
    }, (err, stdout, stderr) => {
      const rawOut = String(stdout || '').trim();
      let parsed = null;
      const jsonStart = rawOut.indexOf('{');
      if (jsonStart !== -1) {
        try {
          parsed = JSON.parse(rawOut.slice(jsonStart));
        } catch (_) {}
      }

      if (parsed) {
        const results = Array.isArray(parsed.results) ? parsed.results : [];
        const targetsCount = typeof parsed.targetsCount === 'number' ? parsed.targetsCount : results.length;
        const pulledCount = results.filter((r) => r.status === 'PULLED').length;
        const upToDateCount = results.filter((r) => r.status === 'UP_TO_DATE').length;
        const skippedCount = results.filter((r) => ['DIRTY_SKIPPED', 'UNBORN', 'LOCAL_ONLY'].includes(r.status)).length;
        const resetCount = results.filter((r) => r.wasReset).length;
        const errCount = results.filter((r) => ['ERROR', 'DIVERGED', 'BRANCH_CHECKOUT_FAILED', 'STASH_CONFLICT'].includes(r.status)).length;
        const ok = Boolean(parsed.ok) && targetsCount > 0;
        resolve({
          status: 200,
          body: {
            ok,
            isError: !ok,
            exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : (ok ? 0 : 1),
            targetsCount,
            pulledCount,
            upToDateCount,
            skippedCount,
            resetCount,
            errCount,
            results,
            reportText: parsed.report || parsed.error || '',
            error: parsed.error || '',
            stderr: String(stderr || '').trim(),
            executedVia: 'host-bridge'
          }
        });
        return;
      }

      resolve({
        status: 200,
        body: {
          ok: false,
          isError: true,
          exitCode: typeof err?.code === 'number' ? err.code : 1,
          targetsCount: 0,
          pulledCount: 0,
          upToDateCount: 0,
          skippedCount: 0,
          resetCount: 0,
          errCount: 1,
          results: [],
          reportText: rawOut || String(stderr || err?.message || 'Lỗi thực thi repo-sync.js').trim(),
          error: String(stderr || err?.message || 'Không parse được kết quả repo-sync').trim(),
          stderr: String(stderr || '').trim(),
          executedVia: 'host-bridge'
        }
      });
    });
  });
}
