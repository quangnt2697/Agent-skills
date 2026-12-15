#!/usr/bin/env node
/**
 * cleanup-hygiene.js — Dọn dẹp định kỳ dữ liệu tạm & cache nặng (An toàn 100%)
 *
 * Nguyên tắc bất khả xâm phạm:
 *   - KHÔNG BAO GIỜ chạm vào workspace/issues/, workspace/adhoc/, workspace/sprints/.
 *   - BẢO TOÀN 100% file phiên đăng nhập (*.state.json) trong .cache/browser-state/.
 *   - BẢO TOÀN 100% bài học/quyết định dài hạn (lesson, decision, bug, endpoint, ruling) trong .checkpoints/memory.db.
 *
 * Phạm vi dọn dẹp:
 *   1. .cache/browser-state/: xóa *-trace.zip, *-trace.json, *.har, *-shot.png cũ hơn browserDays (mặc định: 3 ngày).
 *   2. plugins/: xóa các thư mục __pycache__/ phát sinh khi chạy Python.
 *   3. dist/: xóa file/thư mục build cũ hơn distDays (mặc định: 7 ngày).
 *   4. .checkpoints/memory.db: xóa bản ghi type = 'checkpoint' cũ hơn checkpointDays (mặc định: 30 ngày) và VACUUM nếu có xóa.
 *
 * Cách dùng:
 *   node scripts/workspace/cleanup-hygiene.js [--dry-run] [--browser-days=3] [--dist-days=7] [--checkpoint-days=30]
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const TRACE_ASSET_PATTERN = /(?:-trace\.(?:zip|json)|\.har|-shot\.png)$/i;

function getDirSize(dirPath) {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += getDirSize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function cleanBrowserTraces(rootDir, cutoffMs, dryRun) {
  const dir = path.join(rootDir, '.cache', 'browser-state');
  const removed = [];
  let freedBytes = 0;
  if (!fs.existsSync(dir)) return { removed, freedBytes };

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    // Tuyệt đối bảo toàn *.state.json (session cookies)
    if (entry.name.endsWith('.state.json')) continue;
    if (!TRACE_ASSET_PATTERN.test(entry.name)) continue;

    const full = path.join(dir, entry.name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs <= cutoffMs) {
      freedBytes += stat.size;
      removed.push(path.relative(rootDir, full));
      if (!dryRun) fs.unlinkSync(full);
    }
  }
  return { removed, freedBytes };
}

function cleanPycacheInPlugins(rootDir, dryRun) {
  const pluginsDir = path.join(rootDir, 'plugins');
  const removed = [];
  let freedBytes = 0;
  if (!fs.existsSync(pluginsDir)) return { removed, freedBytes };

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === '__pycache__') {
        freedBytes += getDirSize(full);
        removed.push(path.relative(rootDir, full));
        if (!dryRun) fs.rmSync(full, { recursive: true, force: true });
      } else {
        walk(full);
      }
    }
  }
  walk(pluginsDir);
  return { removed, freedBytes };
}

function cleanOldDist(rootDir, cutoffMs, dryRun) {
  const distDir = path.join(rootDir, 'dist');
  const removed = [];
  let freedBytes = 0;
  if (!fs.existsSync(distDir)) return { removed, freedBytes };

  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    const full = path.join(distDir, entry.name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs <= cutoffMs) {
      freedBytes += entry.isDirectory() ? getDirSize(full) : stat.size;
      removed.push(path.relative(rootDir, full));
      if (!dryRun) fs.rmSync(full, { recursive: true, force: true });
    }
  }
  return { removed, freedBytes };
}

function pruneOldCheckpoints(rootDir, cutoffIso, dryRun) {
  const dbPath = path.join(rootDir, '.checkpoints', 'memory.db');
  if (!fs.existsSync(dbPath)) return { prunedCheckpoints: 0 };

  const db = new DatabaseSync(dbPath);
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='observations'")
      .get();
    if (!tableExists) return { prunedCheckpoints: 0 };

    const countRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM observations WHERE type = 'checkpoint' AND created_at < ?")
      .get(cutoffIso);
    const count = Number(countRow?.cnt || 0);

    if (!dryRun && count > 0) {
      db.prepare("DELETE FROM observations WHERE type = 'checkpoint' AND created_at < ?").run(cutoffIso);
      db.exec('VACUUM;');
    }
    return { prunedCheckpoints: count };
  } finally {
    db.close();
  }
}

export function runHygieneCleanup({
  projectRoot = DEFAULT_ROOT,
  browserDays = 3,
  distDays = 7,
  checkpointDays = 30,
  dryRun = false,
  nowMs = Date.now(),
} = {}) {
  const browserRes = cleanBrowserTraces(projectRoot, nowMs - browserDays * MS_PER_DAY, dryRun);
  const pycacheRes = cleanPycacheInPlugins(projectRoot, dryRun);
  const distRes = cleanOldDist(projectRoot, nowMs - distDays * MS_PER_DAY, dryRun);
  const dbRes = pruneOldCheckpoints(projectRoot, new Date(nowMs - checkpointDays * MS_PER_DAY).toISOString(), dryRun);

  const removed = [...browserRes.removed, ...pycacheRes.removed, ...distRes.removed];
  const freedBytes = browserRes.freedBytes + pycacheRes.freedBytes + distRes.freedBytes;

  return {
    dryRun,
    removed,
    freedBytes,
    freedMB: Number((freedBytes / (1024 * 1024)).toFixed(2)),
    prunedCheckpoints: dbRes.prunedCheckpoints,
  };
}

function parseIntFlag(args, prefix, fallback) {
  const raw = args.find((a) => a.startsWith(prefix));
  if (!raw) return fallback;
  const val = Number.parseInt(raw.slice(prefix.length), 10);
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  const res = runHygieneCleanup({
    dryRun: args.includes('--dry-run'),
    browserDays: parseIntFlag(args, '--browser-days=', 3),
    distDays: parseIntFlag(args, '--dist-days=', 7),
    checkpointDays: parseIntFlag(args, '--checkpoint-days=', 30),
  });
  console.log(JSON.stringify(res, null, 2));
}
