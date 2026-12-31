import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { checkNodeVersion, runDoctor } from '../setup/doctor.js';
import { parseEnvExample, validateEnvExample, stripSourceComments, RESERVED_ENV_KEYS } from '../validators/validate-env.js';
import { shouldSyncAgyPath } from '../setup/setup-agy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');

function makeTempDir(t, prefix = 'wave4-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  });
  return dir;
}

test('doctor.js: checkNodeVersion và runDoctor kiểm tra đầy đủ config, quyền .env.n8n và dịch vụ sống', async (t) => {
  assert.equal(checkNodeVersion('22.5.0').level, 'ok');
  assert.equal(checkNodeVersion('24.1.0').level, 'ok');
  assert.equal(checkNodeVersion('22.4.9').level, 'error');
  assert.equal(checkNodeVersion('20.18.0').level, 'error');

  const tmpRoot = makeTempDir(t, 'wave4-doc-root-');
  const tmpHome = makeTempDir(t, 'wave4-doc-home-');
  fs.mkdirSync(path.join(tmpRoot, 'config'), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, '.env'), 'N8N_WEBHOOK_SECRET=test-secret\n', { mode: 0o600 });
  fs.writeFileSync(path.join(tmpRoot, '.env.n8n'), 'N8N_WEBHOOK_SECRET=test-secret\n', { mode: 0o600 });
  fs.writeFileSync(path.join(tmpRoot, 'config', 'projects.json'), '{bad json');

  // execFn giả lập để test không phụ thuộc jq/docker/python3 của máy host
  const fakeExec = (bin) =>
    bin === 'jq'
      ? { status: 0, stdout: 'jq-1.7.1\n', stderr: '' }
      : { status: 0, stdout: `${bin} 1.0.0\n`, stderr: '' };

  // Invalid projects.json phải trả ok: false (error)
  const badReport = await runDoctor({ rootDir: tmpRoot, homeDir: tmpHome, offline: true, execFn: fakeExec });
  assert.equal(badReport.ok, false);
  assert.equal(badReport.checks.find((c) => c.id === 'projects-config')?.level, 'error');

  // Thiếu jq là lỗi chặn (required), không phụ thuộc môi trường host
  const noJqReport = await runDoctor({
    rootDir: tmpRoot,
    homeDir: tmpHome,
    offline: true,
    execFn: () => ({ status: 1, stdout: '', stderr: 'not found' })
  });
  assert.equal(noJqReport.ok, false);
  assert.equal(noJqReport.checks.find((c) => c.id === 'jq')?.level, 'error');

  // Sửa projects.json hợp lệ; thư mục agent rỗng chưa được coi là đã cài
  fs.writeFileSync(path.join(tmpRoot, 'config', 'projects.json'), JSON.stringify({ projects: {} }));
  fs.mkdirSync(path.join(tmpHome, '.codex', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, '.gemini', 'config', 'plugins'), { recursive: true });
  const emptyAgentReport = await runDoctor({ rootDir: tmpRoot, homeDir: tmpHome, offline: true, execFn: fakeExec });
  assert.equal(emptyAgentReport.checks.find((c) => c.id === 'agent-integrations')?.level, 'warn');

  fs.writeFileSync(path.join(tmpHome, '.codex', 'skills', 'dummy-skill.md'), 'x');
  const goodReport = await runDoctor({
    rootDir: tmpRoot,
    homeDir: tmpHome,
    offline: false,
    fetchFn: async (url) => ({ ok: url.includes('/health'), status: 200 }),
    execFn: fakeExec
  });
  assert.equal(goodReport.ok, true);
  assert.equal(goodReport.checks.find((c) => c.id === 'env-file')?.level, 'ok');
  assert.equal(goodReport.checks.find((c) => c.id === 'env-n8n')?.level, 'ok');
  assert.equal(goodReport.checks.find((c) => c.id === 'host-bridge')?.level, 'ok');
  assert.equal(goodReport.checks.find((c) => c.id === 'n8n-container')?.level, 'ok');
  const agentCheck = goodReport.checks.find((c) => c.id === 'agent-integrations');
  assert.equal(agentCheck?.level, 'ok');
  assert.match(agentCheck?.detail || '', /Codex/);
});

test('validate-env.js: phát hiện biến active trùng/không dùng, bỏ qua comment nhưng giữ string literal, báo khóa sai định dạng và pass repo thật', (t) => {
  const parsed = parseEnvExample('export FOO_BAR=1\nTZ=UTC\n# OPTIONAL_KEY=2\nFOO_BAR=3\nlower_key=4\n');
  assert.deepEqual(parsed.active, ['FOO_BAR', 'TZ', 'FOO_BAR']);
  assert.deepEqual(parsed.commented, ['OPTIONAL_KEY']);
  assert.deepEqual(parsed.duplicates, ['FOO_BAR']);
  assert.deepEqual(parsed.invalid, ['lower_key']);

  // Comment bị loại khỏi tham chiếu, string literal và code thật vẫn được tính
  const jsStripped = stripSourceComments(
    'const a = process.env.USED_KEY;\n// COMMENT_ONLY_KEY in comment\n/* BLOCK_COMMENT_KEY in block */\nconst s = "STRING_REF_KEY";\n',
    '.js'
  );
  assert.match(jsStripped, /USED_KEY/);
  assert.doesNotMatch(jsStripped, /COMMENT_ONLY_KEY|BLOCK_COMMENT_KEY/);
  assert.match(jsStripped, /STRING_REF_KEY/);
  const shStripped = stripSourceComments('X=${RAW#prefix}\nY=${SHELL_KEY}\n# SHELL_COMMENT_KEY\n', '.sh');
  assert.match(shStripped, /SHELL_KEY/);
  assert.doesNotMatch(shStripped, /SHELL_COMMENT_KEY/);

  const tmp = makeTempDir(t, 'wave4-env-val-');
  fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'scripts', 'app.js'), [
    'const x = process.env.USED_KEY + process.env.TZ;',
    '// COMMENT_ONLY_KEY chỉ nằm trong comment JS',
    '/* BLOCK_COMMENT_KEY chỉ nằm trong block comment */',
    'const s = "STRING_REF_KEY";'
  ].join('\n'));
  fs.writeFileSync(path.join(tmp, 'scripts', 'worker.py'), [
    '# PY_COMMENT_ONLY_KEY chỉ nằm trong comment Python',
    'import os',
    'os.environ.get("PY_STRING_REF_KEY")'
  ].join('\n'));
  fs.writeFileSync(path.join(tmp, 'scripts', 'README.md'), 'Tài liệu chỉ nhắc DOC_ONLY_KEY nhưng code không đọc.\n');
  fs.writeFileSync(path.join(tmp, '.env.example'), [
    'USED_KEY=1',
    'TZ=Asia/Ho_Chi_Minh',
    'TRADING_PROD_USERNAME=',
    'ORPHAN_ACTIVE_KEY=1',
    'DOC_ONLY_KEY=1',
    'COMMENT_ONLY_KEY=1',
    'BLOCK_COMMENT_KEY=1',
    'STRING_REF_KEY=1',
    'PY_COMMENT_ONLY_KEY=1',
    'PY_STRING_REF_KEY=1',
    'lower_key=1',
    '# COMMENTED_ONLY_KEY=1',
    ''
  ].join('\n'));

  const res = validateEnvExample(tmp);
  assert.equal(res.ok, false);
  assert.deepEqual(res.unusedActive, ['ORPHAN_ACTIVE_KEY', 'DOC_ONLY_KEY', 'COMMENT_ONLY_KEY', 'BLOCK_COMMENT_KEY', 'PY_COMMENT_ONLY_KEY']);
  assert.deepEqual(res.invalid, ['lower_key']);
  assert.ok(res.errors.some((e) => e.includes('lower_key') && e.includes('không hợp lệ')));
  assert.equal(RESERVED_ENV_KEYS.has('TRADING_PROD_USERNAME'), true);

  // Kiểm chứng repo thật pass 100% (chỉ quét mã nguồn/config thực thi, không quét .md)
  const repoRes = validateEnvExample(projectRoot);
  assert.equal(repoRes.ok, true, `validate-env thất bại trên repo thật: ${repoRes.errors.join('; ')}`);
});

test('setup-agy.js filter & db-recon.js fail-fast khi truyền --prod / --env khác uat (kể cả kèm --list)', () => {
  assert.equal(shouldSyncAgyPath('/tmp/plugin/__pycache__'), false);
  assert.equal(shouldSyncAgyPath('/tmp/plugin/mod.pyc'), false);
  assert.equal(shouldSyncAgyPath('/tmp/plugin/.DS_Store'), false);
  assert.equal(shouldSyncAgyPath('/tmp/plugin/SKILL.md'), true);
  assert.equal(shouldSyncAgyPath('/tmp/plugin/conftest_core.py'), true);

  for (const args of [
    ['scripts/db/db-recon.js', '--prod'],
    ['scripts/db/db-recon.js', '--list', '--prod'],
    ['scripts/db/db-recon.js', '--env=production']
  ]) {
    const r = spawnSync(process.execPath, args, { cwd: projectRoot, encoding: 'utf8' });
    assert.equal(r.status, 1, `${args.join(' ')} phải fail-fast exit 1`);
    assert.match(r.stderr, /Từ chối tham số/);
  }
});

test('Wave 4 hygiene: gỡ dead hooks/fixtures/conftest_template, dọn secret legacy và đồng bộ Docs SSoT', () => {
  // Dead files removed
  assert.equal(fs.existsSync(path.join(projectRoot, '.agents/hooks/antigravity/sdd-cache-pre.sh')), false);
  assert.equal(fs.existsSync(path.join(projectRoot, '.agents/hooks/antigravity/sdd-cache-post.sh')), false);
  assert.equal(fs.existsSync(path.join(projectRoot, 'evals/fixtures/git-workflow-and-versioning')), false);
  assert.equal(fs.existsSync(path.join(projectRoot, 'plugins/qa/skills/qa-auto-design/assets/conftest_template.py')), false);

  // Claude sdd-cache hooks vẫn giữ nguyên (hoạt động thật trên Claude Code)
  assert.equal(fs.existsSync(path.join(projectRoot, '.agents/hooks/claude/sdd-cache-pre.sh')), true);

  // test_api_example.py không còn import conftest_template
  const apiEx = fs.readFileSync(path.join(projectRoot, 'plugins/qa/skills/qa-auto-design/assets/test_api_example.py'), 'utf8');
  assert.equal(apiEx.includes('conftest_template'), false);
  assert.match(apiEx, /from fixtures\.fixtures_api import LoggingSession/);

  // squash-batch-pusher.json không còn truyền $json.apiToken
  const squashWf = fs.readFileSync(path.join(projectRoot, 'n8n-workflows/qa-squash/squash-batch-pusher.json'), 'utf8');
  assert.equal(squashWf.includes('$json.apiToken'), false);
  assert.match(squashWf, /\$env\.SQUASH_API_TOKEN/);

  // .gitignore chặn .claude/settings.local.json
  const gitignore = fs.readFileSync(path.join(projectRoot, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.claude\/settings\.local\.json$/m);

  // Docs SSoT & token optimization checks
  const n8nNodesReadme = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/README.md'), 'utf8');
  assert.doesNotMatch(n8nNodesReadme, /Normalize & Format Response \|\n\n\| \*\*SM\*\*/);

  const installGuide = fs.readFileSync(path.join(projectRoot, 'docs/guides/installation-guide.md'), 'utf8');
  assert.equal(installGuide.includes('19 Workflows'), false);
  assert.equal(installGuide.includes('.tgz'), false);
  assert.match(installGuide, /"pluginDirs"/);

  const n8nDoc = fs.readFileSync(path.join(projectRoot, 'docs/architecture/n8n-integration-strategy.md'), 'utf8');
  assert.match(n8nDoc, /`POST \/render-html`/);
  assert.match(n8nDoc, /`POST \/capture-asis-dom`/);
  assert.match(n8nDoc, /`GET \/run-status`/);
  assert.match(n8nDoc, /`POST \/run-cancel`/);
  assert.equal(n8nDoc.includes('{"databaseId": 2'), false);
  assert.equal(n8nDoc.includes('{"baseUrl", "apiToken"'), false);
  assert.equal(n8nDoc.includes('{"rows": [...], "rowCount": 10}'), false);
  assert.match(n8nDoc, /"data": \[\.\.\.\], "columns": \[\.\.\.\]/);

  // AGENTS.md bảo toàn đủ 2 bất biến Decimal + Progressive Disclosure khi rút gọn CLAUDE.md
  const agentsMd = fs.readFileSync(path.join(projectRoot, 'AGENTS.md'), 'utf8');
  assert.match(agentsMd, /`Decimal`.*tick size/);
  assert.match(agentsMd, /Progressive Disclosure 3 tầng.*120 dòng.*180 dòng/);

  // Các doc chính đã đồng bộ 11 cổng & .tar.gz
  const catalog = fs.readFileSync(path.join(projectRoot, 'CATALOG.md'), 'utf8');
  assert.equal(catalog.includes('.tgz'), false);
  assert.match(catalog, /11 cổng validators/);
  assert.match(catalog, /validate:env/);

  const roadmap = fs.readFileSync(path.join(projectRoot, 'LEARNING-ROADMAP.md'), 'utf8');
  assert.equal(roadmap.includes('/qa-full-pipeline PROJ-101 --help'), false);

  const claudeMdLines = fs.readFileSync(path.join(projectRoot, 'CLAUDE.md'), 'utf8').trim().split('\n').length;
  assert.ok(claudeMdLines <= 30, `CLAUDE.md phải tinh gọn <= 30 dòng, hiện ${claudeMdLines}`);

  const tsSchemaLines = fs.readFileSync(path.join(projectRoot, 'references/timescale-schema.md'), 'utf8').trim().split('\n').length;
  assert.ok(tsSchemaLines <= 360, `references/timescale-schema.md phải tinh gọn <= 360 dòng, hiện ${tsSchemaLines}`);
});
