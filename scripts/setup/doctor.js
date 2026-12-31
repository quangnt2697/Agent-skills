#!/usr/bin/env node
/**
 * doctor.js — Kiểm tra sức khỏe toàn diện môi trường cá nhân agent-skills trong 1 lệnh (`npm run doctor`).
 *
 * Kiểm tra:
 *   1. Runtime & CLI: Node >= 22.5, jq, python3, .venv/bin/pytest, docker, colima, agent-browser
 *   2. Cấu hình: .env, .env.n8n (quyền 0600, N8N_WEBHOOK_SECRET), config/projects.json (JSON hợp lệ)
 *   3. Tích hợp Agent & Git: Git pre-commit hook, ~/.gemini/config/plugins, ~/.claude/skills/agent-skills, ~/.codex/skills
 *   4. Dịch vụ sống (trừ khi --offline): Host Runner Bridge (127.0.0.1:5680/health), n8n (127.0.0.1:5678/healthz)
 *
 * Cách dùng:
 *   npm run doctor
 *   npm run doctor -- --offline --json
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

export function checkNodeVersion(versionStr = process.versions.node) {
  const parts = String(versionStr || '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [major, minor] = parts;
  const ok = major > 22 || (major === 22 && minor >= 5);
  return {
    id: 'node-version',
    level: ok ? 'ok' : 'error',
    detail: `v${versionStr} (yêu cầu >= 22.5.0)`
  };
}

function checkBinary(id, bin, args = ['--version'], { required = false, execFn = spawnSync } = {}) {
  let res;
  try {
    res = execFn(bin, args, { encoding: 'utf8', timeout: 3000 });
  } catch {
    res = { status: 1 };
  }
  if (res?.status === 0) {
    const firstLine = String(res.stdout || res.stderr || '').trim().split(/\r?\n/)[0] || 'OK';
    return { id, level: 'ok', detail: firstLine.slice(0, 80) };
  }
  return {
    id,
    level: required ? 'error' : 'warn',
    detail: `Không tìm thấy hoặc lỗi chạy \`${bin}\``
  };
}

function isNonEmptyDir(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

async function probeHttp(url, timeoutMs = 2000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'unreachable' };
  }
}

export async function runDoctor({
  rootDir = DEFAULT_ROOT,
  homeDir = os.homedir(),
  offline = false,
  env = process.env,
  fetchFn = probeHttp,
  execFn = spawnSync
} = {}) {
  const checks = [];

  // 1. Runtime & CLI
  checks.push(checkNodeVersion(process.versions.node));
  checks.push(checkBinary('jq', 'jq', ['--version'], { required: true, execFn }));
  checks.push(checkBinary('python3', 'python3', ['--version'], { required: false, execFn }));

  const venvPytest = path.join(rootDir, '.venv', 'bin', 'pytest');
  checks.push(
    fs.existsSync(venvPytest)
      ? { id: 'python-venv', level: 'ok', detail: '.venv/bin/pytest sẵn sàng' }
      : { id: 'python-venv', level: 'warn', detail: 'Chưa có .venv/bin/pytest (chạy python3 -m venv .venv && pip install -e .)' }
  );

  if (!offline) {
    checks.push(checkBinary('docker', 'docker', ['--version'], { required: false, execFn }));
    checks.push(checkBinary('colima', 'colima', ['version'], { required: false, execFn }));
    checks.push(checkBinary('agent-browser', 'agent-browser', ['--version'], { required: false, execFn }));
  }

  // 2. Config files (.env, .env.n8n, config/projects.json)
  const envFile = path.join(rootDir, '.env');
  const envN8nFile = path.join(rootDir, '.env.n8n');
  if (fs.existsSync(envFile)) {
    const content = fs.readFileSync(envFile, 'utf8');
    const secretLine = content.match(/^[ \t]*N8N_WEBHOOK_SECRET[ \t]*=[ \t]*(.*)$/m);
    const secretVal = secretLine ? secretLine[1].replace(/#.*$/, '').trim() : '';
    checks.push({
      id: 'env-file',
      level: secretVal ? 'ok' : 'warn',
      detail: secretVal ? '.env tồn tại, có N8N_WEBHOOK_SECRET' : '.env tồn tại nhưng N8N_WEBHOOK_SECRET đang trống (chạy npm run env:split-n8n)'
    });
  } else {
    checks.push({ id: 'env-file', level: 'warn', detail: 'Chưa có .env (copy từ .env.example hoặc chạy npm run env:split-n8n)' });
  }

  if (fs.existsSync(envN8nFile)) {
    const mode = fs.statSync(envN8nFile).mode & 0o777;
    const modeOk = (mode & 0o077) === 0;
    checks.push({
      id: 'env-n8n',
      level: modeOk ? 'ok' : 'warn',
      detail: modeOk ? `.env.n8n tồn tại (mode 0${mode.toString(8)})` : `.env.n8n quyền rộng (0${mode.toString(8)}, khuyến nghị 0600 — chạy npm run env:split-n8n)`
    });
  } else {
    checks.push({ id: 'env-n8n', level: 'warn', detail: 'Chưa có .env.n8n (chạy npm run env:split-n8n)' });
  }

  const projectsJson = path.join(rootDir, 'config', 'projects.json');
  if (fs.existsSync(projectsJson)) {
    try {
      JSON.parse(fs.readFileSync(projectsJson, 'utf8'));
      checks.push({ id: 'projects-config', level: 'ok', detail: 'config/projects.json hợp lệ' });
    } catch (err) {
      checks.push({ id: 'projects-config', level: 'error', detail: `config/projects.json lỗi JSON: ${err.message}` });
    }
  } else {
    checks.push({ id: 'projects-config', level: 'warn', detail: 'Chưa có config/projects.json (copy từ config/projects.json.example nếu cần đa repo)' });
  }

  // 3. Git hook & AI agent integrations
  const gitPreCommit = path.join(rootDir, '.git', 'hooks', 'pre-commit');
  checks.push({
    id: 'git-pre-commit-hook',
    level: fs.existsSync(gitPreCommit) ? 'ok' : 'warn',
    detail: fs.existsSync(gitPreCommit) ? '.git/hooks/pre-commit đã cài đặt' : 'Chưa cài Git hook bảo vệ main (chạy npm run setup:hooks)'
  });

  const agyPlugins = path.join(homeDir, '.gemini', 'config', 'plugins');
  const claudeLink = path.join(homeDir, '.claude', 'skills', 'agent-skills');
  const codexSkills = path.join(homeDir, '.codex', 'skills');
  const installedAgents = [
    isNonEmptyDir(agyPlugins) ? 'Antigravity' : null,
    isNonEmptyDir(claudeLink) ? 'Claude Code' : null,
    isNonEmptyDir(codexSkills) ? 'Codex' : null
  ].filter(Boolean);
  checks.push({
    id: 'agent-integrations',
    level: installedAgents.length > 0 ? 'ok' : 'warn',
    detail: installedAgents.length > 0 ? `Đã cài cho: ${installedAgents.join(', ')}` : 'Chưa cài vào AI agent nào (chạy setup:agy / setup:claude / setup:codex)'
  });

  // 4. Live services (Host Bridge + n8n)
  if (!offline) {
    const bridgePort = env.HOST_BRIDGE_PORT || '5680';
    const n8nPort = env.N8N_PORT || '5678';
    const [bridge, n8n] = await Promise.all([
      fetchFn(`http://127.0.0.1:${bridgePort}/health`),
      fetchFn(`http://127.0.0.1:${n8nPort}/healthz`)
    ]);
    checks.push({
      id: 'host-bridge',
      level: bridge.ok ? 'ok' : 'warn',
      detail: bridge.ok ? `Online (127.0.0.1:${bridgePort}, HTTP ${bridge.status})` : `Offline (chạy npm run bridge:start)`
    });
    checks.push({
      id: 'n8n-container',
      level: n8n.ok ? 'ok' : 'warn',
      detail: n8n.ok ? `Online (127.0.0.1:${n8nPort}, HTTP ${n8n.status})` : `Offline (chạy npm run n8n:up)`
    });
  }

  const errors = checks.filter((c) => c.level === 'error').length;
  const warnings = checks.filter((c) => c.level === 'warn').length;
  return {
    ok: errors === 0,
    offline,
    summary: { total: checks.length, ok: checks.length - errors - warnings, warnings, errors },
    checks
  };
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return process.argv[1] === __filename;
  }
}

if (isMain()) {
  const args = process.argv.slice(2);
  const offline = args.includes('--offline');
  const jsonOut = args.includes('--json');
  const report = await runDoctor({ offline });
  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('🩺 Agent-Skills Doctor Report\n');
    for (const c of report.checks) {
      const icon = c.level === 'ok' ? '✅' : c.level === 'warn' ? '⚠️' : '❌';
      console.log(`  ${icon} ${c.id.padEnd(22)} ${c.detail}`);
    }
    console.log(`\nKết quả: ${report.summary.ok} ok, ${report.summary.warnings} warning(s), ${report.summary.errors} error(s)`);
  }
  process.exit(report.ok ? 0 : 1);
}
