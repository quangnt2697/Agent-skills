import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

import { execFileSync } from 'node:child_process';
import {
  parseArgs,
  loadProjectsConfig,
  resolveTargetProjects,
  syncSingleRepo,
  formatReport
} from '../sync/repo-sync.js';

test('repo-sync parseArgs: Bóc tách chính xác cờ -p, --project, project:', () => {
  const t1 = parseArgs('-p openapi-tyk');
  assert.equal(t1.project, 'openapi-tyk');

  const t2 = parseArgs('--project openapi-websocket');
  assert.equal(t2.project, 'openapi-websocket');

  const t3 = parseArgs('project: trading-service');
  assert.equal(t3.project, 'trading-service');

  const t4 = parseArgs(['-p', 'openapi']);
  assert.equal(t4.project, 'openapi');

  const t5 = parseArgs('openapi-tyk');
  assert.equal(t5.project, 'openapi-tyk');
});

test('repo-sync parseArgs: Bóc tách chính xác cờ -b, --branch, branch:', () => {
  const t1 = parseArgs('-p openapi-tyk -b develop');
  assert.equal(t1.project, 'openapi-tyk');
  assert.equal(t1.branch, 'develop');

  const t2 = parseArgs('--project openapi-tyk --branch release/krx');
  assert.equal(t2.branch, 'release/krx');

  const t3 = parseArgs('project: openapi-tyk branch: master');
  assert.equal(t3.branch, 'master');
});

test('repo-sync parseArgs: Nhận diện đúng các cờ boolean (--stash, --dry-run, --all, --list)', () => {
  const t1 = parseArgs('-p openapi-tyk --stash');
  assert.equal(t1.stash, true);
  assert.equal(t1.dryRun, false);

  const t2 = parseArgs('-p openapi-tyk --dry-run');
  assert.equal(t2.dryRun, true);
  assert.equal(t2.stash, false);

  const t3 = parseArgs('--list');
  assert.equal(t3.list, true);

  const t4 = parseArgs('--all');
  assert.equal(t4.all, true);

  const t5 = parseArgs('-p openapi-tyk --no-reset');
  assert.equal(t5.noReset, true);

  const t6 = parseArgs('-p "/Users/me/DNSE Trading/web/dnse-trading" --primary-only --json');
  assert.equal(t6.project, '/Users/me/DNSE Trading/web/dnse-trading');
  assert.equal(t6.primaryOnly, true);
  assert.equal(t6.json, true);

  const t7 = parseArgs(['-p', '/Users/me/DNSE Trading/mobile']);
  assert.equal(t7.project, '/Users/me/DNSE Trading/mobile');
});

test('repo-sync loadProjectsConfig: Đọc và phân giải danh sách alias từ fixture projects.json', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-test-'));
  const tmpConfig = path.join(tmpDir, 'projects.json');
  fs.writeFileSync(tmpConfig, JSON.stringify({
    'openapi-tyk': '/tmp/mock-projects/3.1/openapi-tyk',
    'openapi': '/tmp/mock-projects/3.1',
    'agent-skills': '/tmp/mock-projects/agent-skills'
  }));

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const mapping = loadProjectsConfig(tmpConfig);
  assert.ok(typeof mapping === 'object' && mapping !== null);
  
  // Đảm bảo có các alias quan trọng
  assert.ok(mapping['openapi-tyk'], 'projects.json cần có alias openapi-tyk');
  assert.ok(mapping['openapi'], 'projects.json cần có alias openapi');
  assert.ok(mapping['agent-skills'], 'projects.json cần có alias agent-skills');
});

test('repo-sync resolveTargetProjects: Phân giải alias thành đúng thư mục đích', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-resolve-'));
  const clusterDir = path.join(tmpDir, '3.1');
  const tykDir = path.join(clusterDir, 'openapi-tyk');
  fs.mkdirSync(tykDir, { recursive: true });
  fs.mkdirSync(path.join(tykDir, '.git'), { recursive: true });

  const mapping = {
    'openapi-tyk': tykDir,
    'openapi': clusterDir,
  };

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Test với alias đơn: openapi-tyk
  const targetsTyk = resolveTargetProjects('openapi-tyk', mapping);
  assert.ok(targetsTyk.length >= 1, 'Cần tìm thấy ít nhất 1 target cho openapi-tyk');
  assert.equal(targetsTyk[0].name, 'openapi-tyk');

  // Test với alias cụm: openapi (chứa nhiều repos con)
  const targetsOpenApi = resolveTargetProjects('openapi', mapping);
  assert.ok(targetsOpenApi.length >= 1, 'Cần tìm thấy các repos con trong folder 3.1 cho openapi');
  const names = targetsOpenApi.map(t => t.name);
  assert.ok(names.includes('openapi-tyk'), 'Cụm openapi phải chứa openapi-tyk');
});

test('repo-sync formatReport: Render bảng Markdown tổng kết trực quan', () => {
  const dummyResults = [
    {
      name: 'openapi-tyk',
      path: '/path/openapi-tyk',
      currentBranch: 'develop',
      status: 'PULLED',
      behind: 3,
      ahead: 0,
      latestSha: 'a1b2c3d',
      message: 'Đã kéo thành công +3 commit mới.',
      durationMs: 450
    },
    {
      name: 'openapi-websocket',
      path: '/path/openapi-websocket',
      currentBranch: 'main',
      status: 'UP_TO_DATE',
      behind: 0,
      ahead: 0,
      latestSha: 'e5f6g7h',
      message: 'Đã ở phiên bản mới nhất',
      durationMs: 320
    }
  ];

  const md = formatReport(dummyResults);
  assert.ok(md.includes('openapi-tyk'));
  assert.ok(md.includes('openapi-websocket'));
  assert.ok(md.includes('🟢 Pulled'));
  assert.ok(md.includes('⚪ Up-to-date'));
  assert.ok(md.includes('**Tổng kết:** 2 repos'));
});

test('repo-sync formatReport: Hiển thị đầy đủ thông tin đa nhánh và trạng thái reset', () => {
  const multiBranchResults = [
    {
      name: 'openapi-tyk',
      path: '/path/openapi-tyk',
      currentBranch: 'master',
      initialBranch: 'master',
      status: 'PULLED',
      behind: 7,
      ahead: 0,
      latestSha: 'a1b2c3d',
      wasReset: true,
      resetMessage: 'Đã reset 5 file modified/untracked',
      message: '🔄 Đã reset 5 file modified/untracked | Nhánh: master (+3), dev (+4), uat (OK)',
      durationMs: 1200,
      branches: [
        { name: 'master', status: 'PULLED', behind: 3, ahead: 0, latestSha: 'a1b2c3d', message: 'Đã kéo +3 commit' },
        { name: 'dev', status: 'PULLED', behind: 4, ahead: 0, latestSha: 'e4f5g6h', message: 'Đã kéo +4 commit' },
        { name: 'uat', status: 'UP_TO_DATE', behind: 0, ahead: 0, latestSha: 'i7j8k9l', message: 'Đã ở bản mới nhất' }
      ]
    }
  ];

  const md = formatReport(multiBranchResults);
  assert.ok(md.includes('openapi-tyk'));
  assert.ok(md.includes('`master`, `dev`, `uat`'));
  assert.ok(md.includes('🔄 Đã reset 5 file modified/untracked'));
  assert.ok(md.includes('master (+3)'));
  assert.ok(md.includes('dev (+4)'));
  assert.ok(md.includes('🔄 Đã reset: 1'));
});

test('repo-sync loadProjectsConfig: Smart 2-Tier scanning nhận diện đúng repo độc lập và thư mục nhóm, bỏ qua thư mục phi-git', () => {
  const mapping = loadProjectsConfig();
  
  // 1. Phải nhận diện được repo từ group dirs nếu có trong env
  if (process.env.PROJECT_SCAN_DIRS) {
    // Thư mục non-git không bao giờ được đưa vào mapping
    assert.equal(mapping['workspace'], undefined, 'workspace không có .git không được vào mapping');
    assert.equal(mapping['temp_ba_refine_skill'], undefined, 'temp_ba_refine_skill không có .git không được vào mapping');
    assert.equal(mapping['certificates'], undefined, 'certificates không có .git không được vào mapping');
  }
});

test('repo-sync formatReport: Hiển thị đúng trạng thái UNBORN và LOCAL_ONLY', () => {
  const specialResults = [
    {
      name: 'new-repo-init',
      path: '/path/new-repo-init',
      currentBranch: 'unknown',
      status: 'UNBORN',
      behind: 0,
      ahead: 0,
      latestSha: '',
      message: 'Repo mới khởi tạo (git init), chưa có commit nào.',
      durationMs: 50
    },
    {
      name: 'local-repo',
      path: '/path/local-repo',
      currentBranch: 'main',
      status: 'LOCAL_ONLY',
      behind: 0,
      ahead: 0,
      latestSha: '1234567',
      message: 'Repo cục bộ, chưa cấu hình remote origin.',
      durationMs: 80
    }
  ];

  const md = formatReport(specialResults);
  assert.ok(md.includes('⚪ Unborn'));
  assert.ok(md.includes('⚪ Local-only'));
  assert.ok(md.includes('⚠️ Bỏ qua: 2'));
});

function gitCmd(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('repo-sync syncSingleRepo: Pull TOÀN BỘ các nhánh local (kể cả feature/release) và giữ nguyên initialBranch', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-all-branches-'));
  const remoteDir = path.join(tmpDir, 'remote.git');
  const upstreamWork = path.join(tmpDir, 'upstream-work');
  const localDir = path.join(tmpDir, 'local-repo');

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  gitCmd(tmpDir, ['init', '--bare', remoteDir]);
  gitCmd(tmpDir, ['clone', remoteDir, upstreamWork]);
  gitCmd(upstreamWork, ['config', 'user.email', 'test@example.com']);
  gitCmd(upstreamWork, ['config', 'user.name', 'Test User']);
  gitCmd(upstreamWork, ['checkout', '-b', 'main']);
  fs.writeFileSync(path.join(upstreamWork, 'README.md'), 'v1\n');
  gitCmd(upstreamWork, ['add', '.']);
  gitCmd(upstreamWork, ['commit', '-m', 'init main']);
  gitCmd(upstreamWork, ['push', '-u', 'origin', 'main']);

  gitCmd(upstreamWork, ['checkout', '-b', 'feature/krx-sync']);
  fs.writeFileSync(path.join(upstreamWork, 'feature.txt'), 'f1\n');
  gitCmd(upstreamWork, ['add', '.']);
  gitCmd(upstreamWork, ['commit', '-m', 'init feature']);
  gitCmd(upstreamWork, ['push', '-u', 'origin', 'feature/krx-sync']);

  // Clone local repo có cả main và feature/krx-sync
  gitCmd(tmpDir, ['clone', remoteDir, localDir]);
  gitCmd(localDir, ['config', 'user.email', 'test@example.com']);
  gitCmd(localDir, ['config', 'user.name', 'Test User']);
  gitCmd(localDir, ['checkout', 'main']);
  gitCmd(localDir, ['checkout', '-b', 'feature/krx-sync', 'origin/feature/krx-sync']);

  // Push commit mới lên CẢ 2 nhánh ở remote
  gitCmd(upstreamWork, ['checkout', 'main']);
  fs.writeFileSync(path.join(upstreamWork, 'README.md'), 'v2\n');
  gitCmd(upstreamWork, ['commit', '-am', 'update main v2']);
  gitCmd(upstreamWork, ['push', 'origin', 'main']);

  gitCmd(upstreamWork, ['checkout', 'feature/krx-sync']);
  fs.writeFileSync(path.join(upstreamWork, 'feature.txt'), 'f2\n');
  gitCmd(upstreamWork, ['commit', '-am', 'update feature v2']);
  gitCmd(upstreamWork, ['push', 'origin', 'feature/krx-sync']);

  // Local đang đứng ở feature/krx-sync -> sync phải pull cả main lẫn feature/krx-sync rồi quay lại feature/krx-sync
  const res = await syncSingleRepo(localDir, {});
  assert.equal(res.status, 'PULLED');
  assert.equal(res.currentBranch, 'feature/krx-sync');
  assert.equal(res.branches.length, 2);
  const byName = Object.fromEntries(res.branches.map(b => [b.name, b]));
  assert.equal(byName['main'].status, 'PULLED');
  assert.equal(byName['main'].behind, 1);
  assert.equal(byName['feature/krx-sync'].status, 'PULLED');
  assert.equal(byName['feature/krx-sync'].behind, 1);
  assert.equal(fs.readFileSync(path.join(localDir, 'feature.txt'), 'utf8').trim(), 'f2');
});

test('repo-sync syncSingleRepo: Báo lỗi khi -b không tồn tại và xử lý STASH_CONFLICT an toàn', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-edge-'));
  const remoteDir = path.join(tmpDir, 'remote.git');
  const upstreamWork = path.join(tmpDir, 'upstream-work');
  const localDir = path.join(tmpDir, 'local-repo');

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  gitCmd(tmpDir, ['init', '--bare', remoteDir]);
  gitCmd(tmpDir, ['clone', remoteDir, upstreamWork]);
  gitCmd(upstreamWork, ['config', 'user.email', 'test@example.com']);
  gitCmd(upstreamWork, ['config', 'user.name', 'Test User']);
  gitCmd(upstreamWork, ['checkout', '-b', 'main']);
  fs.writeFileSync(path.join(upstreamWork, 'shared.txt'), 'base\n');
  gitCmd(upstreamWork, ['add', '.']);
  gitCmd(upstreamWork, ['commit', '-m', 'init']);
  gitCmd(upstreamWork, ['push', '-u', 'origin', 'main']);

  gitCmd(tmpDir, ['clone', remoteDir, localDir]);
  gitCmd(localDir, ['config', 'user.email', 'test@example.com']);
  gitCmd(localDir, ['config', 'user.name', 'Test User']);
  gitCmd(localDir, ['checkout', 'main']);

  // 1. Nhánh không tồn tại -> ERROR thay vì UP_TO_DATE
  const missingRes = await syncSingleRepo(localDir, { branch: 'nonexistent-branch-xyz' });
  assert.equal(missingRes.status, 'ERROR');
  assert.equal(missingRes.branches[0].status, 'ERROR');

  // 2. Stash conflict khi cùng sửa shared.txt
  fs.writeFileSync(path.join(upstreamWork, 'shared.txt'), 'remote change\n');
  gitCmd(upstreamWork, ['commit', '-am', 'remote change']);
  gitCmd(upstreamWork, ['push', 'origin', 'main']);

  fs.writeFileSync(path.join(localDir, 'shared.txt'), 'local change\n');
  const conflictRes = await syncSingleRepo(localDir, { stash: true });
  assert.equal(conflictRes.status, 'STASH_CONFLICT');
  // Working tree được dọn sạch conflict marker và stash vẫn còn nguyên trong stash list
  assert.equal(gitCmd(localDir, ['status', '--porcelain']), '');
  assert.ok(gitCmd(localDir, ['stash', 'list']).includes('auto-stash-before-repo-sync'));
});

test('repo-sync resolveTargetProjects: Hỗ trợ tìm repo lồng nhiều tầng trong nhóm', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-nested-'));
  const nestedRepo = path.join(tmpDir, 'group', 'sub', 'deep-repo');
  fs.mkdirSync(path.join(nestedRepo, '.git'), { recursive: true });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const targets = resolveTargetProjects('group', { group: path.join(tmpDir, 'group') });
  assert.equal(targets.length, 1);
  assert.equal(targets[0].name, 'deep-repo');
});

test('repo-sync syncSingleRepo: Mặc định ưu tiên remote (xóa thay đổi local & reset nhánh diverged, KHÔNG commit/merge) và hỗ trợ --keep-local', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-sync-mirror-'));
  const remoteDir = path.join(tmpDir, 'remote.git');
  const upstreamWork = path.join(tmpDir, 'upstream-work');
  const localDir = path.join(tmpDir, 'local-repo');

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  gitCmd(tmpDir, ['init', '--bare', remoteDir]);
  gitCmd(tmpDir, ['clone', remoteDir, upstreamWork]);
  gitCmd(upstreamWork, ['config', 'user.email', 'test@example.com']);
  gitCmd(upstreamWork, ['config', 'user.name', 'Test User']);
  gitCmd(upstreamWork, ['checkout', '-b', 'main']);
  fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'base\n');
  gitCmd(upstreamWork, ['add', '.']);
  gitCmd(upstreamWork, ['commit', '-m', 'base']);
  gitCmd(upstreamWork, ['push', '-u', 'origin', 'main']);

  gitCmd(tmpDir, ['clone', remoteDir, localDir]);
  gitCmd(localDir, ['config', 'user.email', 'test@example.com']);
  gitCmd(localDir, ['config', 'user.name', 'Test User']);
  gitCmd(localDir, ['checkout', 'main']);

  // Tạo commit riêng ở local + thay đổi dirty + file untracked -> tạo diverged
  fs.writeFileSync(path.join(localDir, 'local-only.txt'), 'junk commit\n');
  gitCmd(localDir, ['add', '.']);
  gitCmd(localDir, ['commit', '-m', 'local diverged commit']);
  fs.writeFileSync(path.join(localDir, 'app.txt'), 'dirty edit\n');
  fs.writeFileSync(path.join(localDir, 'untracked.txt'), 'untracked\n');

  // Remote cũng có commit mới
  fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'remote latest\n');
  gitCmd(upstreamWork, ['commit', '-am', 'remote latest']);
  gitCmd(upstreamWork, ['push', 'origin', 'main']);
  const remoteSha = gitCmd(upstreamWork, ['rev-parse', 'HEAD']);

  // 1. Với --keep-local: phải giữ nguyên dirty -> DIRTY_SKIPPED
  const kept = await syncSingleRepo(localDir, { keepLocal: true });
  assert.equal(kept.status, 'DIRTY_SKIPPED');
  assert.equal(fs.readFileSync(path.join(localDir, 'app.txt'), 'utf8').trim(), 'dirty edit');

  // 1b. Wave 1 C6: Với --no-reset: phải giữ nguyên dirty & KHÔNG reset commit local
  const noResetDirty = await syncSingleRepo(localDir, { noReset: true });
  assert.equal(noResetDirty.status, 'DIRTY_SKIPPED');
  assert.equal(fs.readFileSync(path.join(localDir, 'app.txt'), 'utf8').trim(), 'dirty edit');
  assert.equal(fs.existsSync(path.join(localDir, 'untracked.txt')), true);

  // Dọn dirty file tạm để kiểm tra --no-reset với commit local diverged (ahead > 0)
  fs.writeFileSync(path.join(localDir, 'app.txt'), 'base\n');
  fs.rmSync(path.join(localDir, 'untracked.txt'));
  const localAheadSha = gitCmd(localDir, ['rev-parse', 'HEAD']);
  const noResetDiverged = await syncSingleRepo(localDir, { noReset: true });
  assert.equal(noResetDiverged.status, 'DIVERGED');
  assert.equal(noResetDiverged.wasReset, false);
  assert.equal(gitCmd(localDir, ['rev-parse', 'HEAD']), localAheadSha);
  assert.equal(fs.existsSync(path.join(localDir, 'local-only.txt')), true);

  // Khôi phục lại dirty/untracked cho bước kiểm tra mặc định bên dưới
  fs.writeFileSync(path.join(localDir, 'app.txt'), 'dirty edit\n');
  fs.writeFileSync(path.join(localDir, 'untracked.txt'), 'untracked\n');

  // 2. Mặc định (không --keep-local): bỏ thay đổi local, reset cứng theo remote, KHÔNG merge commit
  const synced = await syncSingleRepo(localDir, {});
  assert.equal(synced.status, 'PULLED');
  assert.equal(synced.wasReset, true);
  assert.equal(gitCmd(localDir, ['rev-parse', 'HEAD']), remoteSha);
  assert.equal(gitCmd(localDir, ['status', '--porcelain']), '');
  assert.equal(fs.readFileSync(path.join(localDir, 'app.txt'), 'utf8').trim(), 'remote latest');
  assert.equal(fs.existsSync(path.join(localDir, 'local-only.txt')), false);
  assert.equal(fs.existsSync(path.join(localDir, 'untracked.txt')), false);
});

