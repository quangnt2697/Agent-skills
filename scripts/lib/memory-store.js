#!/usr/bin/env node
/**
 * memory-store.js — Bộ nhớ Liên Phiên Nhẹ (SQLite FTS5, Zero External Dependencies)
 *
 * Kiến trúc truy xuất 3 tầng (Progressive Disclosure, lấy cảm hứng từ claude-mem SQLite-only mode):
 *   1. searchIndex(query)       → mục lục gọn (~50–100 tokens)
 *   2. getTimeline({id|issue})  → ngữ cảnh dòng thời gian + summary
 *   3. getObservations(ids)     → chỉ kéo full detail cho đúng ID cần đọc
 *
 * Lưu mặc định tại: <rootDir>/.checkpoints/memory.db (đã nằm trong .gitignore).
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { redactSensitiveText } from './redact-secrets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

const VALID_TYPES = new Set(['decision', 'bug', 'lesson', 'checkpoint', 'endpoint', 'ruling']);

export function getDbPath(rootDir = DEFAULT_ROOT) {
  return path.join(rootDir, '.checkpoints', 'memory.db');
}

export function openMemoryDb(dbPath = getDbPath()) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      project TEXT NOT NULL DEFAULT '',
      branch TEXT NOT NULL DEFAULT '',
      issue_key TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'lesson',
      tags TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      files_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS observations_fts USING fts5(
      title, summary, detail, tags, issue_key,
      content='observations', content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS obs_ai AFTER INSERT ON observations BEGIN
      INSERT INTO observations_fts(rowid, title, summary, detail, tags, issue_key)
      VALUES (new.id, new.title, new.summary, new.detail, new.tags, new.issue_key);
    END;
    CREATE TRIGGER IF NOT EXISTS obs_ad AFTER DELETE ON observations BEGIN
      INSERT INTO observations_fts(observations_fts, rowid, title, summary, detail, tags, issue_key)
      VALUES ('delete', old.id, old.title, old.summary, old.detail, old.tags, old.issue_key);
    END;
    CREATE TRIGGER IF NOT EXISTS obs_au AFTER UPDATE ON observations BEGIN
      INSERT INTO observations_fts(observations_fts, rowid, title, summary, detail, tags, issue_key)
      VALUES ('delete', old.id, old.title, old.summary, old.detail, old.tags, old.issue_key);
      INSERT INTO observations_fts(rowid, title, summary, detail, tags, issue_key)
      VALUES (new.id, new.title, new.summary, new.detail, new.tags, new.issue_key);
    END;
  `);
  return db;
}

function sanitizeFtsQuery(raw) {
  const tokens = String(raw || '')
    .replace(/["'*^():-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' OR ');
}

export function addObservation(obs = {}, { dbPath = getDbPath() } = {}) {
  const title = redactSensitiveText(String(obs.title || '').trim());
  if (!title) throw new Error('Thiếu title cho observation');
  const type = VALID_TYPES.has(obs.type) ? obs.type : 'lesson';
  const createdAt = obs.createdAt || new Date().toISOString();
  const tags = Array.isArray(obs.tags) ? obs.tags.join(',') : String(obs.tags || '');
  const files = Array.isArray(obs.files) ? obs.files : [];

  const db = openMemoryDb(dbPath);
  try {
    const stmt = db.prepare(`
      INSERT INTO observations (created_at, project, branch, issue_key, type, tags, title, summary, detail, files_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      createdAt,
      String(obs.project || '').trim(),
      String(obs.branch || '').trim(),
      String(obs.issueKey || obs.issue_key || '').trim(),
      type,
      redactSensitiveText(tags),
      title,
      redactSensitiveText(String(obs.summary || '').trim()),
      redactSensitiveText(String(obs.detail || '').trim()),
      JSON.stringify(files)
    );
    return { id: Number(info.lastInsertRowid), createdAt, type, title };
  } finally {
    db.close();
  }
}

/**
 * Tầng 1: Trả về mục lục ngắn gọn (không kéo detail dài) để tiết kiệm token.
 */
export function searchIndex(query = '', { issueKey = '', type = '', limit = 10, dbPath = getDbPath() } = {}) {
  if (!fs.existsSync(dbPath)) return [];
  const db = openMemoryDb(dbPath);
  try {
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
    const fts = sanitizeFtsQuery(query);
    const clauses = [];
    const params = [];

    if (issueKey) { clauses.push('o.issue_key = ?'); params.push(issueKey); }
    if (type) { clauses.push('o.type = ?'); params.push(type); }

    let sql;
    if (fts) {
      clauses.unshift('observations_fts MATCH ?');
      params.unshift(fts);
      sql = `
        SELECT o.id, o.created_at, o.type, o.issue_key, o.tags, o.title
        FROM observations_fts
        JOIN observations o ON o.id = observations_fts.rowid
        WHERE ${clauses.join(' AND ')}
        ORDER BY bm25(observations_fts), o.id DESC
        LIMIT ?
      `;
    } else {
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      sql = `
        SELECT o.id, o.created_at, o.type, o.issue_key, o.tags, o.title
        FROM observations o
        ${where}
        ORDER BY o.id DESC
        LIMIT ?
      `;
    }
    params.push(safeLimit);
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

/**
 * Tầng 2: Xem dòng thời gian kèm summary quanh 1 ID hoặc 1 issueKey.
 */
export function getTimeline({ id = null, issueKey = '', window = 5, limit = 10, dbPath = getDbPath() } = {}) {
  if (!fs.existsSync(dbPath)) return [];
  const db = openMemoryDb(dbPath);
  try {
    if (Number.isInteger(Number(id)) && Number(id) > 0) {
      const center = Number(id);
      const w = Math.min(Math.max(Number(window) || 5, 1), 20);
      return db.prepare(`
        SELECT id, created_at, type, branch, issue_key, tags, title, summary
        FROM observations
        WHERE id BETWEEN ? AND ?
        ORDER BY id ASC
      `).all(Math.max(1, center - w), center + w);
    }
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
    if (issueKey) {
      return db.prepare(`
        SELECT id, created_at, type, branch, issue_key, tags, title, summary
        FROM observations
        WHERE issue_key = ?
        ORDER BY id DESC
        LIMIT ?
      `).all(issueKey, safeLimit);
    }
    return db.prepare(`
      SELECT id, created_at, type, branch, issue_key, tags, title, summary
      FROM observations
      ORDER BY id DESC
      LIMIT ?
    `).all(safeLimit);
  } finally {
    db.close();
  }
}

/**
 * Tầng 3: Chỉ tải full detail + files cho đúng các ID đã lọc.
 */
export function getObservations(ids = [], { dbPath = getDbPath() } = {}) {
  const cleanIds = ids.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
  if (!cleanIds.length || !fs.existsSync(dbPath)) return [];
  const db = openMemoryDb(dbPath);
  try {
    const placeholders = cleanIds.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT id, created_at, project, branch, issue_key, type, tags, title, summary, detail, files_json
      FROM observations
      WHERE id IN (${placeholders})
      ORDER BY id ASC
    `).all(...cleanIds);
    return rows.map((r) => ({
      ...r,
      files: (() => { try { return JSON.parse(r.files_json || '[]'); } catch { return []; } })()
    }));
  } finally {
    db.close();
  }
}

/**
 * Tạo bảng mục lục siêu gọn (<= 8 dòng) để inject vào SessionStart hook.
 */
export function formatSessionIndex({ branch = '', limit = 6, dbPath = getDbPath() } = {}) {
  if (!fs.existsSync(dbPath)) return '';
  const db = openMemoryDb(dbPath);
  try {
    const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 15);
    // Ưu tiên observation giá trị cao (lesson, decision, bug, endpoint, ruling), giữ tối đa 1 checkpoint gần nhất
    const knowledgeRows = branch
      ? db.prepare(`
          SELECT id, created_at, type, issue_key, title
          FROM observations
          WHERE type != 'checkpoint' AND (branch = ? OR type IN ('lesson', 'decision'))
          ORDER BY id DESC
          LIMIT ?
        `).all(branch, safeLimit)
      : db.prepare(`
          SELECT id, created_at, type, issue_key, title
          FROM observations
          WHERE type != 'checkpoint'
          ORDER BY id DESC
          LIMIT ?
        `).all(safeLimit);

    const latestCheckpoint = branch
      ? db.prepare(`
          SELECT id, created_at, type, issue_key, title
          FROM observations
          WHERE type = 'checkpoint' AND branch = ?
          ORDER BY id DESC
          LIMIT 1
        `).all(branch)
      : db.prepare(`
          SELECT id, created_at, type, issue_key, title
          FROM observations
          WHERE type = 'checkpoint'
          ORDER BY id DESC
          LIMIT 1
        `).all();

    const rows = [...knowledgeRows.slice(0, Math.max(1, safeLimit - latestCheckpoint.length)), ...latestCheckpoint]
      .sort((a, b) => b.id - a.id)
      .slice(0, safeLimit);

    if (!rows.length) return '';
    const lines = [
      '🧠 [Memory Index — 3-Tier Progressive Disclosure]',
      ...rows.map((r) => {
        const tag = r.issue_key ? `${r.type}/${r.issue_key}` : r.type;
        const date = String(r.created_at || '').slice(0, 10);
        return `  #${r.id} [${tag}] (${date}) ${r.title}`;
      }),
      '👉 Tra chi tiết: node scripts/lib/memory-store.js search "<từ khóa>" | get <id>'
    ];
    return lines.join('\n');
  } finally {
    db.close();
  }
}

function parseFlags(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { flags[k] = next; i++; }
      else flags[k] = true;
    } else {
      pos.push(argv[i]);
    }
  }
  return { flags, pos };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const { flags, pos } = parseFlags(rest);
  const dbPath = flags.db ? path.resolve(String(flags.db)) : getDbPath();

  try {
    if (cmd === 'add') {
      const res = addObservation({
        type: flags.type || 'lesson',
        project: flags.project || '',
        branch: flags.branch || '',
        issueKey: flags.issue || '',
        tags: flags.tags || '',
        title: flags.title || pos[0] || '',
        summary: flags.summary || '',
        detail: flags.detail || '',
        files: flags.files ? String(flags.files).split(',').filter(Boolean) : []
      }, { dbPath });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === 'search') {
      const rows = searchIndex(pos.join(' '), {
        issueKey: flags.issue || '',
        type: flags.type || '',
        limit: Number(flags.limit) || 10,
        dbPath
      });
      console.log(JSON.stringify(rows, null, 2));
    } else if (cmd === 'timeline') {
      const rows = getTimeline({
        id: flags.id ? Number(flags.id) : null,
        issueKey: flags.issue || '',
        window: Number(flags.window) || 5,
        limit: Number(flags.limit) || 10,
        dbPath
      });
      console.log(JSON.stringify(rows, null, 2));
    } else if (cmd === 'get') {
      const ids = pos.join(',').split(',').filter(Boolean);
      const rows = getObservations(ids, { dbPath });
      console.log(JSON.stringify(rows, null, 2));
    } else if (cmd === 'index') {
      const text = formatSessionIndex({
        branch: flags.branch || '',
        limit: Number(flags.limit) || 6,
        dbPath
      });
      if (text) console.log(text);
    } else {
      console.error('Usage: node memory-store.js <add|search|timeline|get|index> [args...]');
      process.exit(1);
    }
  } catch (err) {
    console.error(JSON.stringify({ error: err.message }));
    process.exit(1);
  }
}
