import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const countDirs = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).length;
const countFiles = (dir, predicate) =>
  fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && predicate(e.name)).length;

function actualInventory() {
  const plugins = countDirs(path.join(ROOT, 'plugins'));
  const skills = countDirs(path.join(ROOT, 'plugins', 'ba-po', 'skills')) +
    ['code-reviewer', 'core', 'fintech-data', 'qa', 'scrum-master']
      .reduce((sum, p) => sum + countDirs(path.join(ROOT, 'plugins', p, 'skills')), 0);
  const baSkills = countDirs(path.join(ROOT, 'plugins', 'ba-po', 'skills'));
  const commands = ['ba-po', 'code-reviewer', 'core', 'fintech-data', 'qa', 'scrum-master']
    .reduce((sum, p) => sum + countFiles(path.join(ROOT, 'plugins', p, 'commands'), (n) => n.endsWith('.toml')), 0);
  const rules = countFiles(path.join(ROOT, '.agents', 'rules'), (n) => n.endsWith('.md'));
  const workflows = ['atlassian', 'data-recon', 'ops', 'qa-squash']
    .reduce((sum, d) => sum + countFiles(path.join(ROOT, 'n8n-workflows', d), (n) => n.endsWith('.json')), 0);
  const nodeScripts = ['atlassian', 'ba', 'cr', 'db', 'ops', 'qa', 'security', 'sm', 'sync']
    .reduce((sum, d) => sum + countFiles(path.join(ROOT, 'scripts', 'n8n-nodes', d), (n) => n.endsWith('.js')), 0);
  const tests = countFiles(path.join(ROOT, 'scripts', 'tests'), (n) => n.endsWith('-test.js'));
  const personas = countFiles(path.join(ROOT, 'plugins', 'code-reviewer', 'agents'), (n) => n.endsWith('.md')) +
    ['ba-po', 'qa', 'scrum-master'].reduce((sum, p) => sum + countFiles(path.join(ROOT, 'plugins', p, 'agents'), (n) => n.endsWith('.md')), 0);
  return { plugins, skills, baSkills, commands, rules, workflows, nodeScripts, tests, personas };
}

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('doc-drift: số liệu inventory trong tài liệu khớp filesystem', () => {
  const inv = actualInventory();
  const catalog = read('CATALOG.md');
  assert.match(catalog, new RegExp(`Tổng hợp ${inv.skills} Skills, ${inv.commands} Slash Commands, ${inv.personas} Personas, ${inv.plugins} Plugins, ${inv.rules} Core Rules`));
  assert.match(catalog, new RegExp(`${inv.workflows} workflows / ${inv.nodeScripts} nodes`));
  assert.match(read('README.md'), new RegExp(`\\*\\*${inv.skills} Skills\\*\\*`));
  assert.match(read('README.md'), new RegExp(`\\*\\*${inv.baSkills} skills:\\*\\*`));
  assert.match(read('docs/README.md'), new RegExp(`${inv.baSkills} skills`));
  assert.match(read('plugins/ba-po/agents/ba-po.md'), new RegExp(`### ${inv.baSkills} Kỹ Năng Cốt Lõi`));
  assert.match(read('scripts/n8n-nodes/README.md'), new RegExp(`\\(${inv.nodeScripts} Nodes\\)`));
  assert.match(read('scripts/README.md'), new RegExp(`\\(${inv.tests} file test suites`));
});

test('doc-drift: không còn chuỗi số liệu cũ hoặc tham chiếu file đã xóa', () => {
  const docs = [
    'README.md', 'CLAUDE.md', 'CATALOG.md', 'AGENTS.md', 'CONTRIBUTING.md',
    'LEARNING-ROADMAP.md', 'docs/README.md',
    'docs/architecture/n8n-integration-strategy.md',
    'docs/guides/installation-guide.md',
    'docs/guides/codex-and-chatgpt-guide.md',
    'docs/guides/adoption-guide.md',
    'scripts/README.md', 'scripts/n8n-nodes/README.md',
    '.agents/plugins/marketplace.json',
    'plugins/ba-po/agents/ba-po.md',
  ];
  const stalePatterns = [
    '19 workflows', '36 code nodes', '36 Nodes', '31 skills', '31 symlinks',
    '31 skill symlinks', '10 skills', '10 Skills', '10 kỹ năng',
    '44 file test suites', '337 test', '54 Lệnh', '159 skill evals',
    'qa-worktree', 'metabase-sso-login.js', 'db-recon-core', 'db-recon-prod',
  ];
  const hits = [];
  for (const rel of docs) {
    const content = read(rel);
    for (const pattern of stalePatterns) {
      if (content.includes(pattern)) hits.push(`${rel}: "${pattern}"`);
    }
  }
  assert.deepEqual(hits, []);
});
