#!/usr/bin/env node

/**
 * Script Import và Kích Hoạt (Active) Toàn Bộ Workflows vào n8n
 * (`scripts/n8n/import-and-activate.js`)
 *
 * Tự động:
 * 1. Nếu Docker container n8n đang chạy, dùng `n8n import:workflow` để nạp toàn bộ thư mục `n8n-workflows/`.
 * 2. Cập nhật SQLite database (.n8n-data/database.sqlite hoặc ~/.n8n/database.sqlite): chỉ đặt `active = 1` cho workflow có `"active": true` trong JSON, các workflow `"active": false` được giữ tắt.
 * 3. Tự động reload để n8n xuất bản các workflows đang active.
 */

import { DatabaseSync } from 'node:sqlite';
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..');
dotenv.config({ path: path.join(projectRoot, '.env') });
const isClean = process.argv.includes('--clean');
const n8nBaseUrl = (process.env.N8N_BASE_URL || `http://${process.env.N8N_HOST || 'localhost'}:${process.env.N8N_PORT || '5678'}`).replace(/\/+$/, '');

const dbCandidates = [
  process.env.N8N_DB_PATH,
  path.join(projectRoot, '.n8n-data', 'database.sqlite'),
  path.join(os.homedir(), '.n8n', 'database.sqlite')
].filter(Boolean);

// 1. Kiểm tra nếu container Docker n8n đang chạy
let isDockerRunning = false;
try {
  const containerCheck = execSync('docker ps --filter "name=agent-skills-n8n" --format "{{.Names}}"', { encoding: 'utf8' }).trim();
  if (containerCheck.includes('agent-skills-n8n')) {
    isDockerRunning = true;
  }
} catch (_) {}

// Nếu Docker đang chạy lần đầu, đợi tối đa 30s để n8n khởi tạo database.sqlite và /healthz
if (isDockerRunning) {
  console.log('⏳ Đang kiểm tra trạng thái sẵn sàng của container agent-skills-n8n...');
  for (let i = 1; i <= 30; i++) {
    const hasDb = dbCandidates.some(p => fs.existsSync(p));
    let isHealthy = false;
    try {
      execSync(`curl -sf ${n8nBaseUrl}/healthz`, { stdio: 'ignore' });
      isHealthy = true;
    } catch (_) {}
    if (hasDb && isHealthy) {
      break;
    }
    execSync('sleep 1');
  }
}

const dbPath = dbCandidates.find(p => fs.existsSync(p)) || null;

if (!dbPath) {
  console.error(`❌ Không tìm thấy database n8n tại: \n - ${dbCandidates.join('\n - ')}`);
  console.error('👉 Vui lòng khởi động n8n trước (npm run n8n:up) để tạo database.');
  process.exit(1);
}

console.log(`📁 Sử dụng n8n database: ${dbPath}`);

// Tuỳ chọn --clean: Xoá sạch các bản ghi workflow cũ (giữ nguyên credentials & project) trước khi import lại
if (isClean) {
  console.log('🧹 Đang dọn dẹp toàn bộ workflows cũ trong SQLite (giữ nguyên Credentials)...');
  if (isDockerRunning) {
    execSync('docker stop agent-skills-n8n', { stdio: 'ignore' });
  }
  const cleanDb = new DatabaseSync(dbPath);
  cleanDb.exec('PRAGMA foreign_keys = OFF;');
  for (const table of [
    'execution_data',
    'execution_entity',
    'webhook_entity',
    'workflow_publish_history',
    'workflow_published_version',
    'insights_metadata',
    'processed_data',
    'workflows_tags',
    'shared_workflow',
    'workflow_history',
    'workflow_statistics',
    'workflow_dependency',
    'workflow_entity'
  ]) {
    try {
      cleanDb.exec(`DELETE FROM ${table};`);
    } catch (_) {}
  }
  const remaining = cleanDb.prepare('SELECT COUNT(*) AS c FROM workflow_entity').get();
  if (remaining.c > 0) {
    cleanDb.close();
    throw new Error(`Không thể xóa sạch workflow_entity (còn ${remaining.c} bản ghi).`);
  }
  cleanDb.exec('PRAGMA foreign_keys = ON;');
  cleanDb.close();
  console.log('✅ Đã xóa sạch các workflow cũ!');
  if (isDockerRunning) {
    execSync('docker start agent-skills-n8n', { stdio: 'ignore' });
    for (let i = 1; i <= 30; i++) {
      try {
        execSync(`curl -sf ${n8nBaseUrl}/healthz`, { stdio: 'ignore' });
        break;
      } catch (_) {
        execSync('sleep 1');
      }
    }
  }
}

if (isDockerRunning) {
  console.log('📦 Phát hiện container Docker n8n đang chạy, đang import workflows...');
  const workflowsDir = path.join(projectRoot, 'n8n-workflows');
  const subDirs = fs.readdirSync(workflowsDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);

  for (const sub of subDirs) {
    try {
      execFileSync('docker', ['exec', 'agent-skills-n8n', 'n8n', 'import:workflow', '--separate', `--input=/workspace/n8n-workflows/${sub}`], { stdio: 'inherit' });
    } catch (err) {
      console.warn(`⚠️ Import ${sub} có cảnh báo:`, err.message);
    }
  }
}

// 2. Kích hoạt toàn bộ workflows trong SQLite database
try {
  if (isDockerRunning) {
    console.log('⏸️  Tạm dừng container để flush SQLite WAL trước khi kích hoạt workflows...');
    execSync('docker stop agent-skills-n8n', { stdio: 'ignore' });
  }

  const db = new DatabaseSync(dbPath);
  const activeById = new Map();
  const activeByName = new Map();
  const workflowFiles = [];
  const walkWorkflows = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkWorkflows(full);
      else if (entry.name.endsWith('.json')) workflowFiles.push(full);
    }
  };
  walkWorkflows(path.join(projectRoot, 'n8n-workflows'));
  for (const file of workflowFiles) {
    try {
      const wf = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!wf || !wf.name) continue;
      const isActive = wf.active === true;
      if (wf.id) activeById.set(wf.id, isActive);
      activeByName.set(wf.name, isActive);
    } catch (_) {}
  }
  const rows = db.prepare('SELECT id, name FROM workflow_entity').all();
  const activateStmt = db.prepare('UPDATE workflow_entity SET active = 1, activeVersionId = versionId WHERE id = ?');
  const deactivateStmt = db.prepare('UPDATE workflow_entity SET active = 0, activeVersionId = NULL WHERE id = ?');
  let activated = 0;
  let deactivated = 0;
  for (const row of rows) {
    const isActive = activeById.has(row.id)
      ? activeById.get(row.id)
      : (activeByName.has(row.name) ? activeByName.get(row.name) : false);
    if (isActive) {
      activateStmt.run(row.id);
      activated++;
    } else {
      deactivateStmt.run(row.id);
      deactivated++;
    }
  }
  const res = { changes: activated };
  // Đảm bảo mỗi workflow đều có owner trong shared_workflow (tránh lỗi permission khi import/edit trên UI)
  try {
    const personalProj = db.prepare("SELECT id FROM project WHERE type = 'personal' LIMIT 1").get();
    if (personalProj?.id) {
      db.prepare(`
        INSERT OR IGNORE INTO shared_workflow (workflowId, projectId, role)
        SELECT id, ?, 'workflow:owner' FROM workflow_entity
      `).run(personalProj.id);
    }
  } catch (_) {}
  // Đồng bộ workflow_history với workflow_entity để n8n v2 thực thi đúng code mới nhất của activeVersionId
  db.prepare(`
    UPDATE workflow_history
    SET nodes = (SELECT nodes FROM workflow_entity WHERE workflow_entity.id = workflow_history.workflowId),
        connections = (SELECT connections FROM workflow_entity WHERE workflow_entity.id = workflow_history.workflowId)
    WHERE EXISTS (SELECT 1 FROM workflow_entity WHERE workflow_entity.id = workflow_history.workflowId)
  `).run();
  db.close();
  console.log(`✅ Đã kích hoạt ${activated} workflows và giữ tắt ${deactivated} workflows theo cờ active trong JSON!`);

  if (isDockerRunning) {
    console.log('🔄 Đang khởi động lại container để n8n xuất bản lịch chạy...');
    execSync('docker start agent-skills-n8n', { stdio: 'ignore' });
    for (let i = 1; i <= 30; i++) {
      try {
        execSync(`curl -sf ${n8nBaseUrl}/healthz`, { stdio: 'ignore' });
        break;
      } catch (_) {
        execSync('sleep 1');
      }
    }
    console.log(`🎉 Hoàn tất! n8n đã sẵn sàng tại ${n8nBaseUrl} (${activated} workflows active, ${deactivated} inactive)`);
  }
} catch (err) {
  console.error('❌ Lỗi kích hoạt SQLite workflows:', err.message);
  process.exit(1);
}
