#!/usr/bin/env node

/**
 * Cài / gỡ agent-skills cho Claude Code ở phạm vi user (mọi project trên máy).
 *
 * Cách dùng:
 *   node scripts/setup/setup-claude.js                # Cài (idempotent, chạy lại bao nhiêu lần cũng được)
 *   node scripts/setup/setup-claude.js --with-rules   # Cài kèm symlink rules → <claude-config>/rules/agent-skills
 *   node scripts/setup/setup-claude.js --unlink       # Gỡ
 *
 * Cơ chế:
 *   1. Symlink  <claude-config>/skills/agent-skills  ->  thư mục repo này.
 *      Claude Code nạp thư mục này như plugin `agent-skills@skills-dir` theo
 *      .claude-plugin/plugin.json. Vì là symlink nên sửa/thêm skill trong repo
 *      có hiệu lực ngay ở mọi project, không cần lệnh cập nhật.
 *   2. Ghi env.AGENT_SKILLS_HOME vào <claude-config>/settings.json để skill gọi
 *      được script của repo (node scripts/..., bash plugins/...) từ bất kỳ cwd nào.
 *   3. (Tùy chọn --with-rules) Symlink <claude-config>/rules/agent-skills -> .agents/rules
 *      để 8 rule always-on có hiệu lực ở mọi project; không ghi đè rule riêng của user.
 *
 * <claude-config> là $CLAUDE_CONFIG_DIR nếu có, mặc định ~/.claude.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENV_KEY = 'AGENT_SKILLS_HOME';
const PLUGIN_LINK_NAME = 'agent-skills';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = fs.realpathSync(path.resolve(__dirname, '..', '..'));

const isUnlink = process.argv.includes('--unlink');
const withRules = process.argv.includes('--with-rules');
const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const skillsDir = path.join(configDir, 'skills');
const linkPath = path.join(skillsDir, PLUGIN_LINK_NAME);
const settingsPath = path.join(configDir, 'settings.json');
const rulesDir = path.join(configDir, 'rules');
const rulesLinkPath = path.join(rulesDir, PLUGIN_LINK_NAME);
const rulesSource = path.join(projectRoot, '.agents', 'rules');

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function readSettings() {
  if (!fs.existsSync(settingsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  } catch (err) {
    fail(`${settingsPath} không phải JSON hợp lệ (${err.message}). Sửa file rồi chạy lại — script không ghi đè.`);
  }
}

function writeSettings(settings) {
  const backup = `${settingsPath}.agent-skills.bak`;
  if (fs.existsSync(settingsPath) && !fs.existsSync(backup)) {
    fs.copyFileSync(settingsPath, backup);
  }
  const tmp = `${settingsPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  fs.renameSync(tmp, settingsPath);
}

function inspectLink(target) {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return { kind: 'missing' };
  if (!stat.isSymbolicLink()) return { kind: 'not-symlink' };
  const resolved = fs.existsSync(target) ? fs.realpathSync(target) : null;
  return { kind: 'symlink', resolved };
}

function install() {
  fs.mkdirSync(skillsDir, { recursive: true });

  const current = inspectLink(linkPath);
  if (current.kind === 'not-symlink') {
    fail(`${linkPath} đã tồn tại và không phải symlink. Xoá hoặc đổi tên thủ công rồi chạy lại.`);
  }
  if (current.kind === 'symlink' && current.resolved === projectRoot) {
    console.log(`  ✓ Symlink đã đúng: ${linkPath} -> ${projectRoot}`);
  } else {
    if (current.kind === 'symlink') fs.unlinkSync(linkPath);
    fs.symlinkSync(projectRoot, linkPath, 'dir');
    console.log(`  ✅ Đã tạo symlink: ${linkPath} -> ${projectRoot}`);
  }

  const settings = readSettings();
  if (settings.env?.[ENV_KEY] === projectRoot) {
    console.log(`  ✓ ${ENV_KEY} đã đúng trong ${settingsPath}`);
  } else {
    settings.env = { ...settings.env, [ENV_KEY]: projectRoot };
    writeSettings(settings);
    console.log(`  ✅ Đã ghi env.${ENV_KEY}=${projectRoot} vào ${settingsPath}`);
  }

  if (withRules) {
    fs.mkdirSync(rulesDir, { recursive: true });
    const currentRules = inspectLink(rulesLinkPath);
    if (currentRules.kind === 'not-symlink') {
      fail(`${rulesLinkPath} đã tồn tại và không phải symlink. Xoá hoặc đổi tên thủ công rồi chạy lại.`);
    }
    if (currentRules.kind === 'symlink' && currentRules.resolved === rulesSource) {
      console.log(`  ✓ Symlink rules đã đúng: ${rulesLinkPath} -> ${rulesSource}`);
    } else {
      if (currentRules.kind === 'symlink') fs.unlinkSync(rulesLinkPath);
      fs.symlinkSync(rulesSource, rulesLinkPath, 'dir');
      console.log(`  ✅ Đã tạo symlink rules: ${rulesLinkPath} -> ${rulesSource}`);
    }
  }

  console.log('\n🎉 Xong. Mở phiên Claude Code mới (hoặc /reload-plugins) ở bất kỳ project nào.');
  console.log('   Cập nhật skill: sửa trong repo là có hiệu lực ngay; thêm/xoá skill thì /reload-plugins.');
  if (withRules) console.log('   Rules always-on: dùng --with-rules để đồng bộ .agents/rules sang ~/.claude/rules/agent-skills.');
}

function uninstall() {
  const current = inspectLink(linkPath);
  if (current.kind === 'symlink') {
    fs.unlinkSync(linkPath);
    console.log(`  - Đã gỡ symlink: ${linkPath}`);
  } else if (current.kind === 'not-symlink') {
    console.warn(`  ⚠️ ${linkPath} không phải symlink — giữ nguyên.`);
  } else {
    console.log(`  ✓ Không có symlink tại ${linkPath}`);
  }

  const settings = readSettings();
  if (settings.env?.[ENV_KEY] === projectRoot) {
    delete settings.env[ENV_KEY];
    if (Object.keys(settings.env).length === 0) delete settings.env;
    writeSettings(settings);
    console.log(`  - Đã xoá env.${ENV_KEY} khỏi ${settingsPath}`);
  }

  const currentRules = inspectLink(rulesLinkPath);
  if (currentRules.kind === 'symlink' && currentRules.resolved === rulesSource) {
    fs.unlinkSync(rulesLinkPath);
    console.log(`  - Đã gỡ symlink rules: ${rulesLinkPath}`);
  } else if (currentRules.kind === 'not-symlink') {
    console.warn(`  ⚠️ ${rulesLinkPath} không phải symlink — giữ nguyên.`);
  }
}

console.log('='.repeat(65));
console.log(isUnlink ? '  GỠ AGENT-SKILLS KHỎI CLAUDE CODE' : '  CÀI AGENT-SKILLS CHO CLAUDE CODE (TOÀN MÁY)');
console.log('='.repeat(65));

if (isUnlink) uninstall();
else install();
