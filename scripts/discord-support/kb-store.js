/**
 * kb-store.js — Lưu trữ & tìm kiếm Kho Tri Thức (SQLite FTS5 + BM25, Zero External Dependencies).
 * Dùng chung file DB với `ticket-store.js` (`.n8n-data/discord-support.db`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { openSupportDb } from './ticket-store.js';

export function openKbDb(dbPath) {
  const db = openSupportDb(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS kb_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      scope_tag TEXT NOT NULL DEFAULT 'general',
      content_hash TEXT NOT NULL,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(source_type, source_id)
    );

    CREATE TABLE IF NOT EXISTS kb_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id INTEGER NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      scope_tag TEXT NOT NULL DEFAULT 'general',
      source_type TEXT NOT NULL,
      source_ref TEXT NOT NULL DEFAULT ''
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
      title,
      content,
      scope_tag,
      content='kb_chunks',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS kb_chunks_ai AFTER INSERT ON kb_chunks BEGIN
      INSERT INTO kb_chunks_fts(rowid, title, content, scope_tag)
      VALUES (new.id, new.title, new.content, new.scope_tag);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_chunks_ad AFTER DELETE ON kb_chunks BEGIN
      INSERT INTO kb_chunks_fts(kb_chunks_fts, rowid, title, content, scope_tag)
      VALUES ('delete', old.id, old.title, old.content, old.scope_tag);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_chunks_au AFTER UPDATE ON kb_chunks BEGIN
      INSERT INTO kb_chunks_fts(kb_chunks_fts, rowid, title, content, scope_tag)
      VALUES ('delete', old.id, old.title, old.content, old.scope_tag);
      INSERT INTO kb_chunks_fts(rowid, title, content, scope_tag)
      VALUES (new.id, new.title, new.content, new.scope_tag);
    END;

    CREATE TABLE IF NOT EXISTS kb_qa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL UNIQUE,
      channel_type TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      scope_tag TEXT NOT NULL DEFAULT 'general',
      updated_at TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS kb_qa_fts USING fts5(
      question,
      answer,
      content='kb_qa',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS kb_qa_ai AFTER INSERT ON kb_qa BEGIN
      INSERT INTO kb_qa_fts(rowid, question, answer)
      VALUES (new.id, new.question, new.answer);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_qa_ad AFTER DELETE ON kb_qa BEGIN
      INSERT INTO kb_qa_fts(kb_qa_fts, rowid, question, answer)
      VALUES ('delete', old.id, old.question, old.answer);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_qa_au AFTER UPDATE ON kb_qa BEGIN
      INSERT INTO kb_qa_fts(kb_qa_fts, rowid, question, answer)
      VALUES ('delete', old.id, old.question, old.answer);
      INSERT INTO kb_qa_fts(rowid, question, answer)
      VALUES (new.id, new.question, new.answer);
    END;
  `);
  return db;
}

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function upsertKbDocument(dbPath, {
  sourceType,
  sourceId,
  title,
  sourceUrl = '',
  scopeTag = 'general',
  chunks = [],
  contentHash = ''
}) {
  const cleanChunks = chunks.map((c) => String(c || '').trim()).filter(Boolean);
  if (cleanChunks.length === 0) return { skipped: true, reason: 'empty_chunks' };

  const hash = contentHash || sha256(`${title}\n${sourceUrl}\n${cleanChunks.join('\n')}`);
  const db = openKbDb(dbPath);
  try {
    const existing = db.prepare('SELECT id, content_hash FROM kb_documents WHERE source_type = ? AND source_id = ?')
      .get(String(sourceType), String(sourceId));
    if (existing && existing.content_hash === hash) {
      return { skipped: true, docId: existing.id, reason: 'unchanged' };
    }

    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      let docId = existing?.id;
      if (docId) {
        db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(docId);
        db.prepare(`
          UPDATE kb_documents
          SET title = ?, source_url = ?, scope_tag = ?, content_hash = ?, chunk_count = ?, updated_at = ?
          WHERE id = ?
        `).run(String(title), String(sourceUrl), String(scopeTag), hash, cleanChunks.length, now, docId);
      } else {
        const res = db.prepare(`
          INSERT INTO kb_documents (source_type, source_id, title, source_url, scope_tag, content_hash, chunk_count, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(String(sourceType), String(sourceId), String(title), String(sourceUrl), String(scopeTag), hash, cleanChunks.length, now);
        docId = Number(res.lastInsertRowid);
      }

      const insertChunk = db.prepare(`
        INSERT INTO kb_chunks (doc_id, chunk_index, title, content, scope_tag, source_type, source_ref)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (let i = 0; i < cleanChunks.length; i++) {
        insertChunk.run(docId, i, String(title), cleanChunks[i], String(scopeTag), String(sourceType), String(sourceUrl || sourceId));
      }

      db.exec('COMMIT');
      return { skipped: false, docId, chunkCount: cleanChunks.length };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }
}

export function upsertKbQa(dbPath, {
  sourceId,
  channelType = 'forum',
  question,
  answer,
  sourceUrl = '',
  scopeTag = 'general'
}) {
  const q = String(question || '').trim();
  const a = String(answer || '').trim();
  if (!q || !a) return { skipped: true };

  const db = openKbDb(dbPath);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO kb_qa (source_id, channel_type, question, answer, source_url, scope_tag, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        question = excluded.question,
        answer = excluded.answer,
        source_url = excluded.source_url,
        scope_tag = excluded.scope_tag,
        updated_at = excluded.updated_at
    `).run(String(sourceId), String(channelType), q, a, String(sourceUrl), String(scopeTag), now);
    return { skipped: false };
  } finally {
    db.close();
  }
}

const STOPWORDS = new Set([
  'cho', 'minh', 'hoi', 'voi', 'cac', 'nhung', 'cua', 'la', 'gi', 'nhu', 'the', 'nao',
  'duoc', 'khong', 'co', 'tai', 'sao', 'lam', 'cach', 've', 'trong', 'khi', 'nay',
  'mình', 'hỏi', 'với', 'các', 'những', 'của', 'là', 'gì', 'như', 'thế', 'nào',
  'được', 'không', 'có', 'tại', 'làm', 'cách', 'về', 'này', 'the', 'and', 'for', 'how', 'what'
]);

export function buildFtsOrQuery(rawQuery) {
  const tokens = String(rawQuery || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  const unique = [...new Set(tokens)].slice(0, 14);
  if (unique.length === 0) return '';
  return unique.map((t) => `"${t}"`).join(' OR ');
}

export function searchKb(dbPath, query, { limit = 6 } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  const ftsQuery = buildFtsOrQuery(query);
  if (!ftsQuery) return [];

  const db = openKbDb(dbPath);
  try {
    const qaRows = db.prepare(`
      SELECT q.id, q.question, q.answer, q.source_url, q.scope_tag, bm25(kb_qa_fts) AS rank
      FROM kb_qa_fts
      JOIN kb_qa q ON q.id = kb_qa_fts.rowid
      WHERE kb_qa_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `).all(ftsQuery, limit);

    const docRows = db.prepare(`
      SELECT c.id, c.title, c.content, c.scope_tag, c.source_type, c.source_ref, bm25(kb_chunks_fts) AS rank
      FROM kb_chunks_fts
      JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
      WHERE kb_chunks_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `).all(ftsQuery, limit);

    const combined = [
      ...qaRows.map((r) => ({
        kind: 'qa',
        title: `Discord Q&A: ${r.question.slice(0, 80)}`,
        content: `Câu hỏi: ${r.question}\nTrả lời: ${r.answer}`,
        scopeTag: r.scope_tag,
        sourceRef: r.source_url || 'Discord Q&A',
        rank: Number(r.rank)
      })),
      ...docRows.map((r) => ({
        kind: 'doc',
        title: r.title,
        content: r.content,
        scopeTag: r.scope_tag,
        sourceType: r.source_type,
        sourceRef: r.source_ref || r.title,
        rank: Number(r.rank)
      }))
    ];

    combined.sort((a, b) => a.rank - b.rank);
    return combined.slice(0, limit);
  } finally {
    db.close();
  }
}

export function getKbStats(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return { documents: 0, chunks: 0, qa: 0, byScope: [] };
  const db = openKbDb(dbPath);
  try {
    const docs = db.prepare('SELECT COUNT(*) AS n FROM kb_documents').get().n;
    const chunks = db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get().n;
    const qa = db.prepare('SELECT COUNT(*) AS n FROM kb_qa').get().n;
    const byScope = db.prepare('SELECT scope_tag, COUNT(*) AS docs, SUM(chunk_count) AS chunks FROM kb_documents GROUP BY scope_tag').all();
    return { documents: docs, chunks, qa, byScope };
  } finally {
    db.close();
  }
}
