/**
 * ticket-store.js — Lưu trữ bền vững câu hỏi KH & chống xử lý trùng bằng SQLite (node:sqlite).
 * Không cần thư viện ngoài (zero external dependencies, Node >= 20).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openSupportDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_code TEXT NOT NULL UNIQUE,
      channel_type TEXT NOT NULL,
      guild_id TEXT NOT NULL DEFAULT '',
      channel_id TEXT NOT NULL,
      thread_id TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      question_title TEXT NOT NULL DEFAULT '',
      question_body TEXT NOT NULL DEFAULT '',
      discord_url TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      assigned_slack_user_id TEXT NOT NULL DEFAULT '',
      ack_sent INTEGER NOT NULL DEFAULT 0,
      slack_sent INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_message_id ON support_tickets(message_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_thread_id ON support_tickets(thread_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_channel_msg ON support_tickets(channel_type, message_id) WHERE message_id != '';

    CREATE TABLE IF NOT EXISTS bot_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // Migration: thêm cột question_norm (nội dung đã chuẩn hoá để chống bắn trùng Slack)
  const cols = db.prepare('PRAGMA table_info(support_tickets)').all().map((c) => c.name);
  if (!cols.includes('question_norm')) {
    db.exec("ALTER TABLE support_tickets ADD COLUMN question_norm TEXT NOT NULL DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_tickets_dedup ON support_tickets(author_id, question_norm, created_at)');
  return db;
}

/**
 * Chuẩn hoá nội dung câu hỏi để so trùng: bỏ mention Discord (<@id>, <#id>), bỏ token @Tên,
 * gộp khoảng trắng, lowercase.
 */
export function normalizeQuestionForDedup(text) {
  return String(text || '')
    .replace(/<@[!&]?\d+>/g, ' ')
    .replace(/<#\d+>/g, ' ')
    .replace(/(^|\s)@[\w.\-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function findRecentDuplicateTicket(dbPath, { authorId, channelType, channelId, threadId = '', questionNorm, windowMs = 120000, nowMs = Date.now() } = {}) {
  const norm = String(questionNorm || '').trim();
  if (!norm || !authorId || !fs.existsSync(dbPath)) return null;
  const sinceIso = new Date(nowMs - Math.max(1, Number(windowMs))).toISOString();
  const db = openSupportDb(dbPath);
  try {
    const row = db.prepare(`
      SELECT ticket_code, status, created_at FROM support_tickets
      WHERE author_id = ? AND channel_type = ? AND channel_id = ? AND thread_id = ?
        AND question_norm = ? AND created_at >= ? AND status != 'duplicate_content'
      ORDER BY id DESC LIMIT 1
    `).get(String(authorId), String(channelType || 'help'), String(channelId || ''), String(threadId || ''), norm, sinceIso);
    return row || null;
  } finally {
    db.close();
  }
}

export function hasProcessedMessage(dbPath, messageId) {
  if (!messageId || !fs.existsSync(dbPath)) return false;
  const db = openSupportDb(dbPath);
  try {
    const row = db.prepare('SELECT 1 AS ok FROM support_tickets WHERE message_id = ? LIMIT 1').get(String(messageId));
    return Boolean(row);
  } finally {
    db.close();
  }
}

export function hasProcessedThread(dbPath, threadId) {
  if (!threadId || !fs.existsSync(dbPath)) return false;
  const db = openSupportDb(dbPath);
  try {
    const row = db.prepare('SELECT 1 AS ok FROM support_tickets WHERE thread_id = ? LIMIT 1').get(String(threadId));
    return Boolean(row);
  } finally {
    db.close();
  }
}

export function saveTicket(dbPath, ticket) {
  const db = openSupportDb(dbPath);
  try {
    const createdAt = ticket.createdAt || new Date().toISOString();
    const randSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = ticket.ticketCode || `SUP-${Date.now().toString(36).toUpperCase()}-${randSuffix}`;
    db.prepare(`
      INSERT INTO support_tickets (
        ticket_code, channel_type, guild_id, channel_id, thread_id, message_id,
        author_id, author_name, question_title, question_body, discord_url,
        category, assigned_slack_user_id, ack_sent, slack_sent, status, created_at, question_norm
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      code,
      String(ticket.channelType || 'help'),
      String(ticket.guildId || ''),
      String(ticket.channelId || ''),
      String(ticket.threadId || ''),
      String(ticket.messageId || ''),
      String(ticket.authorId || ''),
      String(ticket.authorName || ''),
      String(ticket.questionTitle || ''),
      String(ticket.questionBody || ''),
      String(ticket.discordUrl || ''),
      String(ticket.category || 'general'),
      String(ticket.assignedSlackUserId || ''),
      ticket.ackSent ? 1 : 0,
      ticket.slackSent ? 1 : 0,
      String(ticket.status || 'open'),
      createdAt,
      String(ticket.questionNorm || '')
    );
    return { ticketCode: code, createdAt };
  } finally {
    db.close();
  }
}

export function updateTicketFlags(dbPath, ticketCode, { ackSent, slackSent, status } = {}) {
  const db = openSupportDb(dbPath);
  try {
    const fields = [];
    const params = [];
    if (ackSent !== undefined) { fields.push('ack_sent = ?'); params.push(ackSent ? 1 : 0); }
    if (slackSent !== undefined) { fields.push('slack_sent = ?'); params.push(slackSent ? 1 : 0); }
    if (status !== undefined) { fields.push('status = ?'); params.push(String(status)); }
    if (!fields.length) return;
    params.push(String(ticketCode));
    db.prepare(`UPDATE support_tickets SET ${fields.join(', ')} WHERE ticket_code = ?`).run(...params);
  } finally {
    db.close();
  }
}

export function nextRoundRobinAssignee(dbPath, candidates = []) {
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  if (candidates.length === 1) return candidates[0];
  const db = openSupportDb(dbPath);
  try {
    const row = db.prepare('SELECT value FROM bot_meta WHERE key = ?').get('rr_index');
    const idx = row ? (parseInt(row.value, 10) || 0) : 0;
    const chosen = candidates[idx % candidates.length];
    const nextIdx = (idx + 1) % candidates.length;
    db.prepare(`
      INSERT INTO bot_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run('rr_index', String(nextIdx));
    return chosen;
  } finally {
    db.close();
  }
}
