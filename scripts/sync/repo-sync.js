#!/usr/bin/env node
/**
 * scripts/sync/repo-sync.js
 * 
 * Engine đồng bộ mã nguồn (Fetch & Pull Multi-repo Sync)
 * Hỗ trợ các cờ chuẩn:
 *   -p, --project, project: <tên_project_hoặc_thư_mục>
 *   -b, --branch, branch: <nhánh_cần_pull>
 *   -d, --des, des: <mô_tả_hoặc_ghi_chú>
 *   --stash: Tự động stash thay đổi chưa lưu trước khi pull và pop lại
 *   --keep-local: Chế độ bảo toàn local (bỏ qua repo dirty, không reset nhánh diverged/ahead)
 *   --dry-run: Chỉ kiểm tra độ lệch commit với remote mà không pull/reset thật
 *   --primary-only: Chỉ đồng bộ các nhánh chính (main/master/uat/dev/develop) thay vì toàn bộ nhánh local
 *   --all: Đồng bộ tất cả project được cấu hình
 *   --list: Liệt kê danh sách project đã cấu hình và phát hiện được
 *   --json: Xuất kết quả dạng JSON có cấu trúc
 */

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PROJECTS_JSON_CONFIG_PATH = path.resolve(ROOT_DIR, 'config', 'projects.json');
const PROJECTS_JSON_ROOT_PATH = path.resolve(ROOT_DIR, 'projects.json');
const PROJECTS_EXAMPLE_CONFIG_PATH = path.resolve(ROOT_DIR, 'config', 'projects.json.example');
const PROJECTS_EXAMPLE_ROOT_PATH = path.resolve(ROOT_DIR, 'projects.json.example');

// Nạp .env trước khi đọc timeout / cấu hình; override=false nên không ghi đè biến shell đã đặt sẵn
export function loadRepoSyncEnv(rootDir = ROOT_DIR) {
  const envPath = path.resolve(rootDir, '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, quiet: true });
    return true;
  }
  return false;
}

loadRepoSyncEnv(ROOT_DIR);

export function resolveGitTimeouts(env = process.env) {
  const gitTimeoutMs = Math.max(5000, Number.parseInt(env?.REPO_SYNC_GIT_TIMEOUT_MS || '60000', 10) || 60000);
  const netTimeoutMs = Math.max(15000, Number.parseInt(env?.REPO_SYNC_NET_TIMEOUT_MS || '180000', 10) || 180000);
  return { gitTimeoutMs, netTimeoutMs };
}

/**
 * Chạy lệnh git không qua shell (chống command injection), bất đồng bộ.
 * Trả về stdout (đã trim). Ném lỗi kèm stderr khi thất bại.
 */
async function git(cmd, { cwd, timeout } = {}) {
  const effectiveTimeout = timeout ?? resolveGitTimeouts(process.env).gitTimeoutMs;
  const argv = Array.isArray(cmd)
    ? cmd.map(String)
    : [...cmd.replace(/^git\s+/, '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)]
        .map(m => m[1] ?? m[2] ?? m[3]);
  try {
    const { stdout } = await execFileAsync('git', argv, {
      cwd,
      timeout: effectiveTimeout,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    });
    return stdout.trim();
  } catch (err) {
    const stderr = (err.stderr || '').toString().trim();
    err.message = stderr ? `${err.message.split('\n')[0]}\n${stderr}` : err.message;
    throw err;
  }
}

async function isValidBranchName(name) {
  if (!name || name.startsWith('-')) return false;
  try {
    await execFileAsync('git', ['check-ref-format', '--branch', name], {
      timeout: 5000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    });
    return true;
  } catch {
    return false;
  }
}


// ─── PARSE ARGUMENTS ─────────────────────────────────────────────────────────

function tokenizeArgsString(rawText) {
  return [...String(rawText || '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)]
    .map(m => m[1] ?? m[2] ?? m[3]);
}

export function parseArgs(rawArgs) {
  const tokens = Array.isArray(rawArgs)
    ? rawArgs.map(String).filter(Boolean)
    : tokenizeArgsString(rawArgs);
  const options = {
    project: null,
    branch: null,
    des: '',
    stash: false,
    keepLocal: false,
    noReset: false,
    force: false,
    dryRun: false,
    primaryOnly: false,
    all: false,
    list: false,
    json: false,
    rawText: Array.isArray(rawArgs) ? rawArgs.join(' ') : (rawArgs || '')
  };

  const positional = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const lower = tok.toLowerCase();

    if (lower === '--stash') { options.stash = true; continue; }
    if (lower === '--keep-local') { options.keepLocal = true; continue; }
    if (lower === '--no-reset') { options.noReset = true; continue; }
    if (lower === '--force') { options.force = true; continue; }
    if (lower === '--dry-run') { options.dryRun = true; continue; }
    if (lower === '--primary-only') { options.primaryOnly = true; continue; }
    if (lower === '--all') { options.all = true; continue; }
    if (lower === '--list') { options.list = true; continue; }
    if (lower === '--json') { options.json = true; continue; }

    if (lower === '-p' || lower === '--project' || lower === 'project:') {
      if (i + 1 < tokens.length) options.project = tokens[++i].trim();
      continue;
    }
    if (lower.startsWith('--project=')) {
      options.project = tok.slice('--project='.length).trim();
      continue;
    }
    if (lower.startsWith('project:') && tok.length > 'project:'.length) {
      options.project = tok.slice('project:'.length).trim();
      continue;
    }

    if (lower === '-b' || lower === '--branch' || lower === 'branch:') {
      if (i + 1 < tokens.length) options.branch = tokens[++i].trim();
      continue;
    }
    if (lower.startsWith('--branch=')) {
      options.branch = tok.slice('--branch='.length).trim();
      continue;
    }
    if (lower.startsWith('branch:') && tok.length > 'branch:'.length) {
      options.branch = tok.slice('branch:'.length).trim();
      continue;
    }

    if (lower === '-d' || lower === '--des' || lower === 'des:') {
      options.des = tokens.slice(i + 1).join(' ').trim();
      break;
    }

    if (!tok.startsWith('-') && !tok.includes(':')) {
      positional.push(tok);
    }
  }

  // Fallback nếu không dùng flag mà truyền tham số positional
  if (!options.project && !options.list && !options.all && positional.length > 0) {
    if (!['sync', '/sync', 'repo-sync', '/repo-sync'].includes(positional[0].toLowerCase())) {
      options.project = positional[0];
    } else if (positional.length > 1) {
      options.project = positional[1];
    }
  }

  return options;
}

// ─── LOAD PROJECTS MAPPING ───────────────────────────────────────────────────

const SKIP_SCAN_DIRS = new Set(['node_modules', '.venv', 'venv', 'dist', 'build', 'workspace', 'coverage']);

function canonicalRepoPath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

/**
 * Quét đệ quy có giới hạn độ sâu để tìm mọi git repository dưới thư mục gốc.
 * Dừng đi sâu ngay khi gặp thư mục có `.git`.
 */
export function scanGitReposRecursively(rootDir, { maxDepth = 3 } = {}) {
  const found = [];
  const walk = (dir, depth) => {
    if (!fs.existsSync(dir)) return;
    if (fs.existsSync(path.join(dir, '.git'))) {
      found.push({ name: path.basename(dir), path: dir });
      return;
    }
    if (depth >= maxDepth) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || SKIP_SCAN_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(rootDir, 0);
  return found;
}

export function loadProjectsConfig(customConfigPath = null) {
  const effectiveCustomPath = customConfigPath || process.env.REPO_SYNC_CONFIG_PATH || null;
  const mapping = {};
  const candidates = effectiveCustomPath
    ? [path.resolve(effectiveCustomPath)]
    : [
        PROJECTS_JSON_CONFIG_PATH,
        PROJECTS_JSON_ROOT_PATH,
        PROJECTS_EXAMPLE_CONFIG_PATH,
        PROJECTS_EXAMPLE_ROOT_PATH,
      ];
  const configPath = candidates.find(p => fs.existsSync(p)) || null;

  if (configPath) {
    try {
      const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      for (const [key, val] of Object.entries(data)) {
        mapping[key.toLowerCase().trim()] = path.resolve(val);
      }
    } catch (err) {
      console.error(`⚠️ Lỗi khi đọc ${configPath}: ${err.message}`);
    }
  }

  // Nếu truyền customConfigPath (hoặc REPO_SYNC_CONFIG_PATH) thì không quét PROJECT_SCAN_DIRS để cô lập
  if (effectiveCustomPath) {
    return mapping;
  }

  // Tự động bổ sung các thư mục nhóm/repos từ PROJECT_SCAN_DIRS (quét đệ quy đến độ sâu 3, dừng tại .git)
  const scanDirsRaw = process.env.PROJECT_SCAN_DIRS || '';
  if (scanDirsRaw) {
    const scanDirs = scanDirsRaw.split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    for (const sDir of scanDirs) {
      const resolved = path.resolve(sDir);
      if (!fs.existsSync(resolved)) continue;

      const baseName = path.basename(resolved).toLowerCase();
      if (!mapping[baseName]) {
        mapping[baseName] = resolved;
      }

      if (fs.existsSync(path.join(resolved, '.git'))) {
        continue;
      }

      const discoveredRepos = scanGitReposRecursively(resolved, { maxDepth: 3 });
      for (const repo of discoveredRepos) {
        const subName = repo.name.toLowerCase();
        if (!mapping[subName]) {
          mapping[subName] = repo.path;
        }
      }
    }
  }

  return mapping;
}

// ─── RESOLVE TARGET REPOSITORIES ─────────────────────────────────────────────

export function resolveTargetProjects(query, configMapping) {
  const targets = [];
  const cleanQuery = query ? query.toLowerCase().trim() : '';

  // Case 1: Không có query và không có flag all -> Kiểm tra CWD hiện tại
  if (!cleanQuery) {
    const cwd = process.cwd();
    if (fs.existsSync(path.join(cwd, '.git'))) {
      targets.push({ name: path.basename(cwd), path: cwd });
    }
    return targets;
  }

  // Case 2: Kiểm tra xem query có khớp chính xác hoặc khớp tiền tố cụm alias không (VD: "openapi" khớp cả "openapi" lẫn "openapi-tyk", "openapi-service"...)
  const prefixMatches = [];
  for (const [alias, targetPath] of Object.entries(configMapping)) {
    if (alias === cleanQuery || alias.startsWith(cleanQuery + '-') || alias.startsWith(cleanQuery + '_')) {
      prefixMatches.push({ alias, targetPath });
    }
  }

  if (prefixMatches.length > 0) {
    for (const item of prefixMatches) {
      inspectPathAndCollect(item.alias, item.targetPath, targets);
    }
    return targets;
  }

  // Case 3: Query khớp prefix/substring rộng hơn với alias trong projects.json
  for (const [alias, targetPath] of Object.entries(configMapping)) {
    if (alias.startsWith(cleanQuery) || alias.includes(cleanQuery)) {
      inspectPathAndCollect(alias, targetPath, targets);
    }
  }

  if (targets.length > 0) return targets;

  // Case 4: Query là một đường dẫn thực tế trên máy
  const resolvedPath = path.resolve(query);
  if (fs.existsSync(resolvedPath)) {
    inspectPathAndCollect(path.basename(resolvedPath), resolvedPath, targets);
  }

  return targets;
}

function inspectPathAndCollect(name, targetPath, targetList) {
  if (!fs.existsSync(targetPath)) return;

  const pushUnique = (repoName, repoPath) => {
    const canon = canonicalRepoPath(repoPath);
    if (!targetList.some(t => canonicalRepoPath(t.path) === canon)) {
      targetList.push({ name: repoName, path: repoPath });
    }
  };

  if (fs.existsSync(path.join(targetPath, '.git'))) {
    pushUnique(name, targetPath);
    return;
  }

  const discovered = scanGitReposRecursively(targetPath, { maxDepth: 3 });
  for (const repo of discovered) {
    pushUnique(repo.name, repo.path);
  }
}

// ─── GIT SYNC ENGINE ─────────────────────────────────────────────────────────

export async function syncSingleRepo(repoPath, options = {}) {
  const result = {
    name: path.basename(repoPath),
    path: repoPath,
    currentBranch: 'unknown',
    initialBranch: 'unknown',
    status: 'UNKNOWN',
    behind: 0,
    ahead: 0,
    latestSha: '',
    message: '',
    durationMs: 0,
    wasReset: false,
    resetMessage: '',
    didStash: false,
    stashMessage: '',
    branches: []
  };

  const startTime = Date.now();
  const isSelfRepo = canonicalRepoPath(repoPath) === canonicalRepoPath(ROOT_DIR);
  const effectiveKeepLocal = Boolean(options.keepLocal || options.noReset || (isSelfRepo && !options.force));
  let initialSha = '';
  let isDetached = false;

  try {
    // 0. Kiểm tra repo có commit nào chưa (Unborn branch do mới git init)
    try {
      await git('git rev-parse --verify HEAD', { cwd: repoPath });
    } catch {
      result.status = 'UNBORN';
      result.message = 'Repo mới khởi tạo (git init), chưa có commit nào.';
      result.durationMs = Date.now() - startTime;
      return result;
    }

    // 0.1. Kiểm tra remote origin
    let remote = '';
    try {
      remote = await git('git remote get-url origin', { cwd: repoPath });
    } catch {
      // Không có remote origin
    }

    if (!remote) {
      result.status = 'LOCAL_ONLY';
      result.message = 'Repo cục bộ, chưa cấu hình remote origin.';
      result.durationMs = Date.now() - startTime;
      return result;
    }

    // 1. Lấy tên branch và commit SHA ban đầu (hỗ trợ cả detached HEAD)
    initialSha = await git(['rev-parse', 'HEAD'], { cwd: repoPath });
    result.initialBranch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoPath });
    isDetached = result.initialBranch === 'HEAD';
    result.currentBranch = isDetached ? `detached@${initialSha.slice(0, 7)}` : result.initialBranch;

    // 2. Kiểm tra trạng thái Working Tree (Dirty check)
    // Mặc định cho repo dự án: KHÔNG giữ thay đổi local, ưu tiên làm sạch theo remote (trừ khi có --keep-local/--stash hoặc là chính repo agent-skills)
    const statusOut = await git(['status', '--porcelain'], { cwd: repoPath });

    const isDirty = statusOut.length > 0;

    if (isDirty) {
      if (options.stash && !options.dryRun) {
        try {
          await git(['stash', 'push', '-u', '-m', 'auto-stash-before-repo-sync'], { cwd: repoPath });
          result.didStash = true;
          result.stashMessage = 'Đã tự động stash thay đổi chưa commit';
        } catch (sErr) {
          result.status = 'DIRTY_SKIPPED';
          result.message = `Lỗi stash: ${sErr.message.split('\n')[0]}`;
          result.durationMs = Date.now() - startTime;
          return result;
        }
      } else if (options.dryRun) {
        const dirtyFilesCount = statusOut.split('\n').filter(Boolean).length;
        result.resetMessage = `[Dry-run] Có ${dirtyFilesCount} thay đổi local sẽ bị reset`;
      } else if (effectiveKeepLocal) {
        result.status = 'DIRTY_SKIPPED';
        result.message = isSelfRepo
          ? 'Repo công cụ agent-skills có thay đổi chưa commit (dùng -p agent-skills --force nếu thực sự muốn reset).'
          : `Có thay đổi chưa commit. Đã bỏ qua do chế độ ${options.noReset ? '--no-reset' : '--keep-local'}.`;
        result.durationMs = Date.now() - startTime;
        return result;
      } else {
        const dirtyFilesCount = statusOut.split('\n').filter(Boolean).length;
        await git(['reset', '--hard', 'HEAD'], { cwd: repoPath });
        await git(['clean', '-fd'], { cwd: repoPath });
        result.wasReset = true;
        result.resetMessage = `Đã bỏ ${dirtyFilesCount} thay đổi local chưa commit`;
      }
    }

    // 3. Fetch toàn bộ các nhánh từ remote
    const { netTimeoutMs } = resolveGitTimeouts(process.env);
    await git(['fetch', '--all', '--prune'], { cwd: repoPath, timeout: netTimeoutMs });

    // 4. Lấy danh sách toàn bộ các nhánh local
    const branchListOut = await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], { cwd: repoPath });

    const localBranches = branchListOut.split('\n').map(b => b.trim()).filter(Boolean);
    const PRIMARY_BRANCHES = ['main', 'master', 'uat', 'dev', 'develop'];

    let targetBranches = [];
    let missingTargetBranch = '';
    if (options.branch) {
      // Nếu có cờ -b <branch> chỉ định nhánh cụ thể
      if (!(await isValidBranchName(options.branch))) {
        throw new Error(`Tên nhánh không hợp lệ: ${options.branch}`);
      }
      if (!localBranches.includes(options.branch)) {
        try {
          await git(['checkout', options.branch], { cwd: repoPath });
          targetBranches.push(options.branch);
        } catch {
          missingTargetBranch = options.branch;
        }
      } else {
        targetBranches.push(options.branch);
      }
    } else if (options.primaryOnly) {
      // Tùy chọn opt-in: chỉ lọc các nhánh chính
      targetBranches = localBranches.filter(b => PRIMARY_BRANCHES.includes(b.toLowerCase()));
      if (targetBranches.length === 0) {
        targetBranches = localBranches.length > 0 ? localBranches : (isDetached ? [] : [result.initialBranch]);
      }
    } else {
      // Mặc định: kéo code cho TOÀN BỘ các nhánh local của repo
      targetBranches = localBranches.length > 0 ? localBranches : (isDetached ? [] : [result.initialBranch]);
    }

    let totalBehind = 0;
    let totalAhead = 0;
    let hasPulled = false;
    let hasResetToRemote = false;
    let hasDiverged = false;
    let hasError = false;
    let hasStashConflict = false;

    if (missingTargetBranch) {
      hasError = true;
      result.branches.push({
        name: missingTargetBranch,
        status: 'ERROR',
        behind: 0,
        ahead: 0,
        latestSha: '',
        message: 'Không tìm thấy nhánh trên local hoặc origin'
      });
    }

    // 5. Duyệt và kéo code (Pull) cho toàn bộ nhánh mục tiêu
    for (const branch of targetBranches) {
      const bRes = {
        name: branch,
        status: 'UNKNOWN',
        behind: 0,
        ahead: 0,
        latestSha: '',
        message: ''
      };

      try {
        // Chuyển sang nhánh cần pull
        await git(['checkout', branch], { cwd: repoPath });

        // Kiểm tra upstream tracking
        let upstream = '';
        try {
          upstream = await git(['rev-parse', '--abbrev-ref', '@{u}'], { cwd: repoPath });
        } catch {
          // Chưa có tracking
        }

        if (!upstream) {
          // Thử tìm origin/<branch> để set-upstream
          try {
            await git(['rev-parse', '--verify', `origin/${branch}`], { cwd: repoPath });
            await git(['branch', `--set-upstream-to=origin/${branch}`, branch], { cwd: repoPath });
            upstream = `origin/${branch}`;
          } catch {
            // Nhánh chỉ có ở local
          }
        }

        if (!upstream) {
          bRes.status = 'NO_UPSTREAM';
          bRes.message = 'Chưa có remote tracking';
          bRes.latestSha = await git(['rev-parse', '--short', 'HEAD'], { cwd: repoPath });
          result.branches.push(bRes);
          continue;
        }

        // So sánh commit delta: HEAD vs @{u}
        const deltaStr = await git(['rev-list', '--left-right', '--count', 'HEAD...@{u}'], { cwd: repoPath });

        const [aheadCount, behindCount] = deltaStr.split(/\s+/).map(n => parseInt(n, 10) || 0);
        bRes.ahead = aheadCount;
        bRes.behind = behindCount;
        totalBehind += behindCount;
        totalAhead += aheadCount;

        if (behindCount === 0 && aheadCount === 0) {
          bRes.status = 'UP_TO_DATE';
          bRes.message = 'Đã ở bản mới nhất';
        } else if (aheadCount > 0) {
          if (options.dryRun) {
            if (behindCount > 0) {
              bRes.status = 'DIVERGED';
              bRes.message = `[Dry-run] Phân kỳ (Ahead ${aheadCount}, Behind ${behindCount})`;
              hasDiverged = true;
            } else {
              bRes.status = 'AHEAD';
              bRes.message = `[Dry-run] Đi trước remote ${aheadCount} commit`;
            }
          } else if (effectiveKeepLocal || options.stash) {
            if (behindCount > 0) {
              bRes.status = 'DIVERGED';
              bRes.message = `Phân kỳ (Ahead ${aheadCount}, Behind ${behindCount})`;
              hasDiverged = true;
            } else {
              bRes.status = 'AHEAD';
              bRes.message = `Đi trước remote ${aheadCount} commit`;
            }
          } else {
            // Mặc định đồng bộ chuẩn remote (NGHIÊM CẤM commit/merge): reset cứng theo @{u} để lấy bản mới nhất
            await git(['reset', '--hard', '@{u}'], { cwd: repoPath });
            await git(['clean', '-fd'], { cwd: repoPath });
            result.wasReset = true;
            if (behindCount > 0) {
              bRes.status = 'PULLED';
              bRes.message = `Đã đồng bộ theo remote (+${behindCount}, bỏ ${aheadCount} commit local)`;
              hasPulled = true;
            } else {
              bRes.status = 'RESET_TO_REMOTE';
              bRes.message = `Đã reset theo remote (bỏ ${aheadCount} commit local)`;
              hasResetToRemote = true;
            }
          }
        } else if (behindCount > 0) {
          if (options.dryRun) {
            bRes.status = 'BEHIND';
            bRes.message = `[Dry-run] Có ${behindCount} commit mới`;
          } else {
            await git(['pull', '--ff-only'], { cwd: repoPath, timeout: netTimeoutMs });
            bRes.status = 'PULLED';
            bRes.message = `Đã kéo +${behindCount} commit`;
            hasPulled = true;
          }
        }

        bRes.latestSha = await git(['rev-parse', '--short', 'HEAD'], { cwd: repoPath });

      } catch (err) {
        bRes.status = 'ERROR';
        bRes.message = err.message.split('\n')[0];
        hasError = true;
      }

      result.branches.push(bRes);
    }

    // 6. Trở lại nhánh (hoặc detached commit) ban đầu
    try {
      if (isDetached) {
        await git(['checkout', '--detach', initialSha], { cwd: repoPath });
      } else {
        await git(['checkout', result.initialBranch], { cwd: repoPath });
        result.currentBranch = result.initialBranch;
      }
    } catch {
      // Bỏ qua nếu có lỗi checkout quay lại
    }

    // 7. Khôi phục stash nếu có (nếu conflict thì khôi phục cây sạch và giữ nguyên stash)
    if (result.didStash) {
      try {
        await git(['stash', 'pop'], { cwd: repoPath });
        result.stashMessage = 'Đã khôi phục stash';
      } catch {
        try {
          await git(['reset', '--merge'], { cwd: repoPath });
        } catch {}
        hasStashConflict = true;
        result.stashMessage = '⚠️ Xung đột stash (đã giữ nguyên thay đổi trong git stash list)';
      }
    }

    // Lấy SHA mới nhất của nhánh hiện tại
    try {
      result.latestSha = await git(['rev-parse', '--short', 'HEAD'], { cwd: repoPath });
    } catch {
      result.latestSha = '-';
    }

    // 8. Đánh giá trạng thái tổng thể của repo
    result.behind = totalBehind;
    result.ahead = totalAhead;

    if (hasStashConflict) {
      result.status = 'STASH_CONFLICT';
    } else if (hasError) {
      result.status = 'ERROR';
    } else if (hasDiverged) {
      result.status = 'DIVERGED';
    } else if (hasPulled) {
      result.status = 'PULLED';
    } else if (hasResetToRemote) {
      result.status = 'RESET_TO_REMOTE';
    } else if (options.dryRun && totalBehind > 0) {
      result.status = 'BEHIND';
    } else if (totalAhead > 0) {
      result.status = 'AHEAD';
    } else {
      result.status = 'UP_TO_DATE';
    }

    // Xây dựng message tổng hợp
    const branchSummaries = result.branches.map(b => {
      if (b.status === 'PULLED') return `${b.name} (+${b.behind})`;
      if (b.status === 'RESET_TO_REMOTE') return `${b.name} (reset)`;
      if (b.status === 'UP_TO_DATE') return `${b.name} (OK)`;
      if (b.status === 'BEHIND') return `${b.name} (-${b.behind})`;
      if (b.status === 'DIVERGED') return `${b.name} (div)`;
      return `${b.name} (${b.status})`;
    });

    const parts = [];
    if (result.resetMessage) parts.push(`🔄 ${result.resetMessage}`);
    parts.push(`Nhánh: ${branchSummaries.join(', ')}`);
    if (result.stashMessage) parts.push(result.stashMessage);

    result.message = parts.join(' | ');

  } catch (err) {
    // Khôi phục nhánh ban đầu trước khi pop stash để tránh áp stash nhầm nhánh
    if (result.initialBranch) {
      try {
        if (isDetached && initialSha) {
          await git(['checkout', '--detach', initialSha], { cwd: repoPath });
        } else if (!isDetached) {
          await git(['checkout', result.initialBranch], { cwd: repoPath });
          result.currentBranch = result.initialBranch;
        }
      } catch {}
    }
    if (result.didStash) {
      try {
        await git(['stash', 'pop'], { cwd: repoPath });
        result.stashMessage = 'Đã khôi phục stash sau lỗi';
      } catch {}
    }
    result.status = 'ERROR';
    result.message = err.message.split('\n')[0];
  }

  result.durationMs = Date.now() - startTime;
  return result;
}

// ─── FORMAT MARKDOWN TABLE REPORT ────────────────────────────────────────────

export function formatReport(results) {
  if (!results || results.length === 0) {
    return '⚠️ Không tìm thấy repository nào phù hợp để đồng bộ.';
  }

  const statusIcons = {
    PULLED: '🟢 Pulled',
    RESET_TO_REMOTE: '🔄 Synced (Reset)',
    UP_TO_DATE: '⚪ Up-to-date',
    BEHIND: '🟡 Behind',
    AHEAD: '⚪ Ahead',
    DIRTY_SKIPPED: '⚠️ Dirty Skipped',
    STASH_CONFLICT: '⚠️ Stash Conflict',
    DIVERGED: '🔴 Diverged',
    BRANCH_CHECKOUT_FAILED: '❌ Branch Error',
    NO_UPSTREAM: 'ℹ️ No Upstream',
    UNBORN: '⚪ Unborn',
    LOCAL_ONLY: '⚪ Local-only',
    ERROR: '❌ Error'
  };

  let md = '### 📊 Báo Cáo Đồng Bộ Mã Nguồn (Repo Sync Report)\n\n';
  md += '| Repository | Nhánh Đồng Bộ | Trạng Thái | Delta | Commit SHA | Thời Gian | Chi Tiết / Ghi Chú |\n';
  md += '|:---|:---|:---:|:---:|:---:|:---:|:---|\n';

  let totalBranchesSynced = 0;
  let totalBranchesPulled = 0;

  for (const r of results) {
    if (r.branches) {
      totalBranchesSynced += r.branches.length;
      totalBranchesPulled += r.branches.filter(b => b.status === 'PULLED').length;
    }
  }

  const pulledCount = results.filter(r => r.status === 'PULLED').length;
  const upToDateCount = results.filter(r => r.status === 'UP_TO_DATE').length;
  const skippedCount = results.filter(r => ['DIRTY_SKIPPED', 'UNBORN', 'LOCAL_ONLY'].includes(r.status)).length;
  const resetCount = results.filter(r => r.wasReset).length;
  const errCount = results.filter(r => ['ERROR', 'DIVERGED', 'BRANCH_CHECKOUT_FAILED', 'STASH_CONFLICT'].includes(r.status)).length;

  // Khi danh sách > 15 repos và có nhiều repo UP_TO_DATE: tách bảng repo có thay đổi / lỗi và tóm tắt repo up-to-date
  const activeOrIssueRepos = results.filter(r => r.status !== 'UP_TO_DATE');
  const upToDateRepos = results.filter(r => r.status === 'UP_TO_DATE');

  const shouldCollapseUpToDate = results.length > 15 && upToDateRepos.length > 5;
  const tableRepos = shouldCollapseUpToDate ? activeOrIssueRepos : results;

  if (tableRepos.length > 0) {
    for (const r of tableRepos) {
      const iconLabel = statusIcons[r.status] || r.status;
      const deltaStr = r.behind > 0 ? `+${r.behind}` : (r.ahead > 0 ? `^${r.ahead}` : '0');
      const sha = r.latestSha || '-';
      const dur = `${(r.durationMs / 1000).toFixed(1)}s`;

      let branchDisplay = `\`${r.currentBranch}\``;
      if (r.branches && r.branches.length >= 1) {
        branchDisplay = r.branches.map(b => `\`${b.name}\``).join(', ');
      }

      md += `| **${r.name}** | ${branchDisplay} | ${iconLabel} | \`${deltaStr}\` | \`${sha}\` | ${dur} | ${r.message} |\n`;
    }
  }

  if (shouldCollapseUpToDate && upToDateRepos.length > 0) {
    const names = upToDateRepos.map(r => `\`${r.name}\``).join(', ');
    md += `\n> ⚪ **Repos đã mới nhất (${upToDateRepos.length}):** ${names}\n`;
  }

  md += `\n**Tổng kết:** ${results.length} repos (${totalBranchesSynced || results.length} nhánh) | 🟢 Cập nhật: ${pulledCount} (${totalBranchesPulled} nhánh pulled) | ⚪ Mới nhất: ${upToDateCount} | 🔄 Đã reset: ${resetCount} | ⚠️ Bỏ qua: ${skippedCount} | ❌ Cảnh báo/Lỗi: ${errCount}\n`;

  return md;
}

// ─── PARALLEL EXECUTION HELPER ───────────────────────────────────────────────────

/**
 * Chạy mảng các Promise-factory với giới hạn concurrency (Semaphore pattern)
 * @param {Array<Function>} tasks Mảng các hàm () => Promise<T>
 * @param {number} concurrency Số task tối đa chạy song song
 * @returns {Promise<Array<T>>} Kết quả theo đúng thứ tự đầu vào
 */
async function runWithConcurrency(tasks, concurrency = 5) {
  const results = new Array(tasks.length);
  let index = 0;

  async function worker() {
    while (index < tasks.length) {
      const i = index++;
      results[i] = await tasks[i]();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, worker);
  await Promise.all(workers);
  return results;
}

// ─── MAIN EXECUTION ──────────────────────────────────────────────────────────

export async function run(rawArgs = process.argv.slice(2)) {
  const options = parseArgs(rawArgs);
  const configMapping = loadProjectsConfig();

  if (options.list) {
    console.log('\n📂 Danh Sách Projects Đã Cấu Hình (từ projects.json):');
    console.log('--------------------------------------------------');
    for (const [alias, p] of Object.entries(configMapping)) {
      const exists = fs.existsSync(p) ? '✓' : '✗';
      console.log(`  [${exists}] ${alias.padEnd(20)} -> ${p}`);
    }
    console.log('\nCách dùng: node scripts/sync/repo-sync.js -p <tên_project> [--stash] [--dry-run]\n');
    return;
  }

  let targets = [];
  if (options.all) {
    for (const [alias, p] of Object.entries(configMapping)) {
      inspectPathAndCollect(alias, p, targets);
    }
  } else {
    targets = resolveTargetProjects(options.project, configMapping);
  }

  if (targets.length === 0) {
    const msg = `⚠️ Không tìm thấy project nào khớp với: "${options.project || (options.all ? '--all' : 'CWD')}".`;
    if (options.json) {
      console.log(JSON.stringify({ ok: false, error: msg, targetsCount: 0, results: [], report: msg }, null, 2));
    } else {
      console.log(msg);
      console.log('Dùng --list để xem danh sách các project alias có sẵn.');
    }
    if (process.argv[1] === fileURLToPath(import.meta.url)) {
      process.exitCode = 1;
    }
    return [];
  }

  const logProgress = options.json ? () => {} : console.log;
  logProgress(`🚀 Bắt đầu đồng bộ ${targets.length} repository${targets.length > 1 ? ' (song song thực sự, concurrency=5)' : ''}...`);
  const results = [];

  if (targets.length <= 1) {
    // Độc lập: chạy tuần tự cho 1 repo
    for (const target of targets) {
      if (!options.json) process.stdout.write(`  ⏳ Đang kiểm tra ${target.name}... `);
      const res = await syncSingleRepo(target.path, options);
      results.push(res);
      logProgress(`[${res.status}]`);
    }
  } else {
    // Nhiều repo: chạy song song với giới hạn concurrency=5
    const tasks = targets.map(target => async () => {
      const res = await syncSingleRepo(target.path, options);
      logProgress(`  [${res.status}] ${target.name}`);
      return res;
    });
    const parallelResults = await runWithConcurrency(tasks, 5);
    results.push(...parallelResults);
  }

  const report = formatReport(results);
  const hasFailure = results.some((r) => ['ERROR', 'DIVERGED', 'BRANCH_CHECKOUT_FAILED', 'STASH_CONFLICT'].includes(r.status));
  if (options.json) {
    console.log(JSON.stringify({ ok: !hasFailure, targetsCount: targets.length, results, report }, null, 2));
  } else {
    console.log('\n' + report);
  }
  return results;
}

// Chạy trực tiếp nếu là entrypoint
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch(err => {
    console.error(`\n❌ Lỗi thực thi repo-sync: ${err.message}`);
    process.exit(1);
  });
}
