/**
 * kb-store.js — Lưu trữ & tìm kiếm Kho Tri Thức (SQLite FTS5 + BM25, Zero External Dependencies).
 * Hỗ trợ phân loại đa nhãn (multi-tag), phân tầng nguồn (`doc_layer`), truy xuất đa tầng và diversity cap.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { openSupportDb } from './ticket-store.js';

function ensureColumn(db, tableName, columnName, columnDef) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
  if (!cols.includes(columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
  }
}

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
      doc_layer TEXT NOT NULL DEFAULT 'official_spec',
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
      doc_layer TEXT NOT NULL DEFAULT 'official_spec',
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
      doc_layer TEXT NOT NULL DEFAULT 'discord_qa',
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

    CREATE TABLE IF NOT EXISTS kb_sync_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kb_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      scope_tag TEXT NOT NULL DEFAULT 'general',
      trigger_keywords TEXT NOT NULL DEFAULT '[]',
      required_fields TEXT NOT NULL DEFAULT '[]',
      reply_template TEXT NOT NULL,
      source_qa_count INTEGER NOT NULL DEFAULT 0,
      source_type TEXT NOT NULL DEFAULT 'auto_weekly',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS kb_templates_fts USING fts5(
      title,
      trigger_keywords,
      reply_template,
      scope_tag,
      content='kb_templates',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS kb_templates_ai AFTER INSERT ON kb_templates BEGIN
      INSERT INTO kb_templates_fts(rowid, title, trigger_keywords, reply_template, scope_tag)
      VALUES (new.id, new.title, new.trigger_keywords, new.reply_template, new.scope_tag);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_templates_ad AFTER DELETE ON kb_templates BEGIN
      INSERT INTO kb_templates_fts(kb_templates_fts, rowid, title, trigger_keywords, reply_template, scope_tag)
      VALUES ('delete', old.id, old.title, old.trigger_keywords, old.reply_template, old.scope_tag);
    END;
    CREATE TRIGGER IF NOT EXISTS kb_templates_au AFTER UPDATE ON kb_templates BEGIN
      INSERT INTO kb_templates_fts(kb_templates_fts, rowid, title, trigger_keywords, reply_template, scope_tag)
      VALUES ('delete', old.id, old.title, old.trigger_keywords, old.reply_template, old.scope_tag);
      INSERT INTO kb_templates_fts(rowid, title, trigger_keywords, reply_template, scope_tag)
      VALUES (new.id, new.title, new.trigger_keywords, new.reply_template, new.scope_tag);
    END;
  `);

  // Migrate DB cũ nếu chưa có cột `doc_layer`
  ensureColumn(db, 'kb_documents', 'doc_layer', "TEXT NOT NULL DEFAULT 'official_spec'");
  ensureColumn(db, 'kb_chunks', 'doc_layer', "TEXT NOT NULL DEFAULT 'official_spec'");
  ensureColumn(db, 'kb_qa', 'doc_layer', "TEXT NOT NULL DEFAULT 'discord_qa'");
  return db;
}

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function normalizeScopeTagString(scopeTags, scopeTag) {
  if (Array.isArray(scopeTags) && scopeTags.length > 0) {
    return [...new Set(scopeTags.map((t) => String(t || '').trim()).filter(Boolean))].join(' ');
  }
  return String(scopeTag || 'general').trim() || 'general';
}

export function upsertKbDocument(dbPath, {
  sourceType,
  sourceId,
  title,
  sourceUrl = '',
  scopeTag = 'general',
  scopeTags = [],
  docLayer = 'official_spec',
  chunks = [],
  contentHash = ''
}) {
  const cleanChunks = chunks.map((c) => String(c || '').trim()).filter(Boolean);
  if (cleanChunks.length === 0) return { skipped: true, reason: 'empty_chunks' };

  const scopeValue = normalizeScopeTagString(scopeTags, scopeTag);
  const hash = contentHash || sha256(`${title}\n${sourceUrl}\n${scopeValue}\n${docLayer}\n${cleanChunks.join('\n')}`);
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
          SET title = ?, source_url = ?, scope_tag = ?, doc_layer = ?, content_hash = ?, chunk_count = ?, updated_at = ?
          WHERE id = ?
        `).run(String(title), String(sourceUrl), scopeValue, String(docLayer), hash, cleanChunks.length, now, docId);
      } else {
        const res = db.prepare(`
          INSERT INTO kb_documents (source_type, source_id, title, source_url, scope_tag, doc_layer, content_hash, chunk_count, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(String(sourceType), String(sourceId), String(title), String(sourceUrl), scopeValue, String(docLayer), hash, cleanChunks.length, now);
        docId = Number(res.lastInsertRowid);
      }

      const insertChunk = db.prepare(`
        INSERT INTO kb_chunks (doc_id, chunk_index, title, content, scope_tag, doc_layer, source_type, source_ref)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (let i = 0; i < cleanChunks.length; i++) {
        insertChunk.run(docId, i, String(title), cleanChunks[i], scopeValue, String(docLayer), String(sourceType), String(sourceUrl || sourceId));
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
  scopeTag = 'general',
  scopeTags = [],
  docLayer = 'discord_qa'
}) {
  const q = String(question || '').trim();
  const a = String(answer || '').trim();
  if (!q || !a) return { skipped: true, reason: 'empty' };
  const scopeValue = normalizeScopeTagString(scopeTags, scopeTag);
  const contentHash = sha256(`${q}\n${a}\n${scopeValue}\n${docLayer}\n${sourceUrl}`);

  const db = openKbDb(dbPath);
  try {
    const existing = db.prepare('SELECT question, answer, source_url, scope_tag, doc_layer FROM kb_qa WHERE source_id = ?')
      .get(String(sourceId));
    if (existing) {
      const existingHash = sha256([existing.question, existing.answer, existing.scope_tag, existing.doc_layer, existing.source_url].join('\n'));
      if (existingHash === contentHash) {
        return { skipped: true, reason: 'unchanged' };
      }
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO kb_qa (source_id, channel_type, question, answer, source_url, scope_tag, doc_layer, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        question = excluded.question,
        answer = excluded.answer,
        source_url = excluded.source_url,
        scope_tag = excluded.scope_tag,
        doc_layer = excluded.doc_layer,
        updated_at = excluded.updated_at
    `).run(String(sourceId), String(channelType), q, a, String(sourceUrl), scopeValue, String(docLayer), now);
    return { skipped: false, changed: true };
  } finally {
    db.close();
  }
}

const STOPWORDS = new Set([
  'cho', 'minh', 'hoi', 'voi', 'cac', 'nhung', 'cua', 'la', 'gi', 'nhu', 'the', 'nao',
  'duoc', 'khong', 'co', 'tai', 'sao', 'lam', 'cach', 've', 'trong', 'khi', 'nay',
  'mình', 'hỏi', 'với', 'các', 'những', 'của', 'là', 'gì', 'như', 'thế', 'nào',
  'được', 'không', 'có', 'tại', 'làm', 'cách', 'về', 'này', 'the', 'and', 'for', 'how', 'what',
  'cảm', 'ơn', 'cám', 'cam', 'on', 'thanks', 'thank', 'team', 'đã', 'hỗ', 'trợ', 'hổ',
  'anh', 'em', 'bạn', 'ad', 'admin', 'ạ', 'nhé', 'nha', 'rồi', 'giúp', 'nhờ', 'xin', 'chào',
  'chị', 'tôi', 'bên', 'đang', 'mới', 'tìm', 'hiểu', 'lấy', 'và', 'hoặc', 'nhưng', 'tuy',
  'nhiên', 'vẫn', 'chưa', 'đều', 'cụ', 'thể', 'biết', 'nhóm', 'nào', 'từng', 'gặp', 'cần',
  'chia', 'sẻ', 'đoạn', 'viết', 'nếu', 'theo', 'tài', 'liệu', 'chính', 'thức', 'tham', 'khảo',
  'sáng', 'hôm', 'qua', 'ngày', 'lúc', 'vừa', 'nhắn', 'riêng', 'thêm', 'xem', 'nữa', 'dùng',
  'báo', 'trả', 'hệ', 'thống', 'hiện', 'kiểm', 'tra', 'lại', 'thử', 'sử', 'dụng', 'chạy',
  'khắc', 'phục', 'thành', 'công', 'một', 'hai', 'vì', 'nên', 'để', 'thì', 'mà', 'cũng',
  'with', 'from', 'that', 'this', 'have', 'been', 'when', 'into', 'your', 'about'
]);

const HIGH_SIGNAL_TECH_RE = /^(?:oa-?\d{3}|[45]\d{2}|x-[a-z0-9-]+|[a-z0-9]+_[a-z0-9_]+|064c[a-z0-9]*|authorization|malformed|signature|hmac|sha256|eligibility|config-service|registration|sandbox|whitelist|custody|cloudflare|ohlc|websocket|ratelimit|timeout|endpoint|headers?|token|secret|apikey|python|sdk|ekyc|vneid|otp|investorid|finaltradedate|loan|margin|conditional|close_all|depth|quote|mdds|krx)$/i;

function scoreSearchToken(token) {
  if (HIGH_SIGNAL_TECH_RE.test(token)) return 10;
  if (/[-_]/.test(token) || (/[a-z]/i.test(token) && /\d/.test(token))) return 7;
  if (/^[a-z0-9]{3,}$/i.test(token)) return 4;
  return 1;
}

export function buildFtsOrQuery(rawQuery) {
  const input = String(rawQuery || '');
  // Trích xuất thêm mã lỗi, header, tên hàm/field có dấu gạch ngang/gạch dưới trước khi tách từ đơn
  const compoundMatches = input.match(/\b(?:[A-Za-z]{1,6}-\d{3}|[Xx]-[A-Za-z0-9-]+|[a-zA-Z]+_[a-zA-Z0-9_]+|[a-zA-Z0-9]+-[a-zA-Z0-9-]+)\b/g) || [];
  const baseTokens = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .flatMap((part) => (part.includes('-') || part.includes('_') ? [part, ...part.split(/[-_]+/)] : [part]))
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  const seen = new Map();
  const ordered = [
    ...compoundMatches.map((c) => c.toLowerCase()),
    ...baseTokens
  ];
  for (let i = 0; i < ordered.length; i += 1) {
    const tok = ordered[i];
    if (!tok || tok.length < 2 || STOPWORDS.has(tok)) continue;
    if (!seen.has(tok)) {
      seen.set(tok, { tok, score: scoreSearchToken(tok), idx: i });
    }
  }

  const ranked = [...seen.values()]
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .slice(0, 28)
    .map((x) => x.tok);

  if (ranked.length === 0) return '';
  return ranked.map((t) => `"${t}"`).join(' OR ');
}

function layerWeightOffset(docLayer, sourceType = '') {
  const codebaseBonus = sourceType === 'local-doc' || sourceType === 'agent-skills-repo' ? -1.5 : 0;
  if (docLayer === 'official_spec') return -3.0 + codebaseBonus;
  if (docLayer === 'discord_qa') return -2.0 + codebaseBonus;
  return codebaseBonus;
}

function queryLayerResults(db, ftsQuery, { limit, filterTag = '' }) {
  const tagLike = filterTag ? `%${filterTag}%` : '';

  const qaSql = filterTag
    ? `SELECT q.id, q.question, q.answer, q.source_url, q.scope_tag, q.doc_layer, bm25(kb_qa_fts) AS rank
       FROM kb_qa_fts JOIN kb_qa q ON q.id = kb_qa_fts.rowid
       WHERE kb_qa_fts MATCH ? AND q.scope_tag LIKE ?
       ORDER BY rank LIMIT ?`
    : `SELECT q.id, q.question, q.answer, q.source_url, q.scope_tag, q.doc_layer, bm25(kb_qa_fts) AS rank
       FROM kb_qa_fts JOIN kb_qa q ON q.id = kb_qa_fts.rowid
       WHERE kb_qa_fts MATCH ?
       ORDER BY rank LIMIT ?`;
  const qaRows = filterTag ? db.prepare(qaSql).all(ftsQuery, tagLike, limit) : db.prepare(qaSql).all(ftsQuery, limit);

  const docSql = filterTag
    ? `SELECT c.id, c.doc_id, c.title, c.content, c.scope_tag, c.doc_layer, c.source_type, c.source_ref, bm25(kb_chunks_fts) AS rank
       FROM kb_chunks_fts JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
       WHERE kb_chunks_fts MATCH ? AND c.scope_tag LIKE ?
       ORDER BY rank LIMIT ?`
    : `SELECT c.id, c.doc_id, c.title, c.content, c.scope_tag, c.doc_layer, c.source_type, c.source_ref, bm25(kb_chunks_fts) AS rank
       FROM kb_chunks_fts JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
       WHERE kb_chunks_fts MATCH ?
       ORDER BY rank LIMIT ?`;
  const docRows = filterTag ? db.prepare(docSql).all(ftsQuery, tagLike, limit * 3) : db.prepare(docSql).all(ftsQuery, limit * 3);

  return [
    ...qaRows.map((r) => ({
      uniqueKey: `qa-${r.id}`,
      docId: `qa-${r.id}`,
      kind: 'qa',
      title: `Discord Q&A: ${String(r.question || '').replace(/\s+/g, ' ').trim().slice(0, 80)}`,
      content: `Câu hỏi: ${r.question}\nTrả lời: ${r.answer}`,
      scopeTag: r.scope_tag,
      scopeTags: String(r.scope_tag || '').split(/\s+/).filter(Boolean),
      docLayer: r.doc_layer || 'discord_qa',
      sourceType: 'discord-qa',
      sourceRef: r.source_url || 'Discord Q&A',
      rank: Number(r.rank) + layerWeightOffset(r.doc_layer || 'discord_qa')
    })),
    ...docRows.map((r) => ({
      uniqueKey: `doc-${r.id}`,
      docId: `doc-${r.doc_id}`,
      kind: 'doc',
      title: r.title,
      content: r.content,
      scopeTag: r.scope_tag,
      scopeTags: String(r.scope_tag || '').split(/\s+/).filter(Boolean),
      docLayer: r.doc_layer || 'official_spec',
      sourceType: r.source_type,
      sourceRef: r.source_ref || r.title,
      rank: Number(r.rank) + layerWeightOffset(r.doc_layer || 'official_spec', r.source_type)
    }))
  ];
}

/**
 * Tìm kiếm FTS5 đa tầng:
 * - Nếu truyền `scopeTags` (>= 2 chủ đề), truy vấn riêng từng tầng để câu hỏi nhiều tầng không bị 1 tài liệu lấn át.
 * - Giới hạn tối đa `maxChunksPerDoc = 2` cho cùng 1 tài liệu.
 */
export function searchKb(dbPath, query, { limit = 8, scopeTags = [], maxChunksPerDoc = 2 } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  const ftsQuery = buildFtsOrQuery(query);
  if (!ftsQuery) return [];

  const db = openKbDb(dbPath);
  try {
    const cleanTags = Array.isArray(scopeTags) ? [...new Set(scopeTags.filter(Boolean))] : [];
    const candidatePool = [];

    if (cleanTags.length >= 2) {
      const perTagLimit = Math.max(2, Math.ceil(limit / cleanTags.length) + 1);
      for (const tag of cleanTags) {
        candidatePool.push(...queryLayerResults(db, ftsQuery, { limit: perTagLimit, filterTag: tag }));
      }
      // Bổ sung pool chung phòng trường hợp tag mới chưa có tài liệu riêng
      candidatePool.push(...queryLayerResults(db, ftsQuery, { limit }));
    } else {
      candidatePool.push(...queryLayerResults(db, ftsQuery, { limit }));
    }

    candidatePool.sort((a, b) => a.rank - b.rank);

    const seenKeys = new Set();
    const docCounts = new Map();
    const finalResults = [];

    for (const item of candidatePool) {
      if (seenKeys.has(item.uniqueKey)) continue;
      const curDocCount = docCounts.get(item.docId) || 0;
      if (curDocCount >= maxChunksPerDoc) continue;

      seenKeys.add(item.uniqueKey);
      docCounts.set(item.docId, curDocCount + 1);
      finalResults.push(item);
      if (finalResults.length >= limit) break;
    }

    return finalResults;
  } finally {
    db.close();
  }
}

export function pruneKbDocuments(dbPath, keepByType = {}, managedTypes = ['agent-skills-repo', 'confluence-page', 'confluence-attachment', 'local-doc', 'dnse-official-docs']) {
  if (!dbPath || !fs.existsSync(dbPath)) return { removed: 0 };
  const db = openKbDb(dbPath);
  try {
    let removed = 0;
    for (const sourceType of managedTypes) {
      const keepSet = new Set([...(keepByType[sourceType] || [])].map(String));
      const rows = db.prepare('SELECT id, source_id FROM kb_documents WHERE source_type = ?').all(sourceType);
      for (const row of rows) {
        if (keepSet.has(String(row.source_id))) continue;
        db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(row.id);
        db.prepare('DELETE FROM kb_documents WHERE id = ?').run(row.id);
        removed += 1;
      }
    }
    return { removed };
  } finally {
    db.close();
  }
}

export function getKbStats(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return { documents: 0, chunks: 0, qa: 0, templates: 0, byScope: [] };
  const db = openKbDb(dbPath);
  try {
    const docs = db.prepare('SELECT COUNT(*) AS n FROM kb_documents').get().n;
    const chunks = db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get().n;
    const qa = db.prepare('SELECT COUNT(*) AS n FROM kb_qa').get().n;
    const templates = db.prepare('SELECT COUNT(*) AS n FROM kb_templates WHERE enabled = 1').get().n;
    const byScope = db.prepare('SELECT scope_tag, doc_layer, COUNT(*) AS docs, SUM(chunk_count) AS chunks FROM kb_documents GROUP BY scope_tag, doc_layer').all();
    return { documents: docs, chunks, qa, templates, byScope };
  } finally {
    db.close();
  }
}

export function getSyncState(dbPath, key) {
  if (!dbPath || !key || !fs.existsSync(dbPath)) return '';
  const db = openKbDb(dbPath);
  try {
    const row = db.prepare('SELECT value FROM kb_sync_state WHERE key = ?').get(String(key));
    return row ? String(row.value || '') : '';
  } finally {
    db.close();
  }
}

export function setSyncState(dbPath, key, value) {
  if (!dbPath || !key) return;
  const db = openKbDb(dbPath);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO kb_sync_state (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(String(key), String(value ?? ''), now);
  } finally {
    db.close();
  }
}

function parseJsonArraySafe(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x || '').trim()).filter(Boolean);
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map((x) => String(x || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function upsertKbTemplate(dbPath, {
  templateKey,
  title,
  scopeTag = 'general',
  triggerKeywords = [],
  requiredFields = [],
  replyTemplate,
  sourceQaCount = 0,
  sourceType = 'auto_weekly',
  enabled = true
}) {
  const key = String(templateKey || '').trim().toLowerCase();
  const cleanTitle = String(title || '').trim();
  const cleanReply = String(replyTemplate || '').trim();
  if (!key || !cleanTitle || !cleanReply) return { skipped: true, reason: 'invalid_template' };

  const keywordsJson = JSON.stringify(parseJsonArraySafe(triggerKeywords));
  const fieldsJson = JSON.stringify(parseJsonArraySafe(requiredFields));
  const now = new Date().toISOString();
  const db = openKbDb(dbPath);
  try {
    db.prepare(`
      INSERT INTO kb_templates (
        template_key, title, scope_tag, trigger_keywords, required_fields,
        reply_template, source_qa_count, source_type, enabled, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(template_key) DO UPDATE SET
        title = excluded.title,
        scope_tag = excluded.scope_tag,
        trigger_keywords = excluded.trigger_keywords,
        required_fields = excluded.required_fields,
        reply_template = excluded.reply_template,
        source_qa_count = excluded.source_qa_count,
        source_type = excluded.source_type,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `).run(
      key,
      cleanTitle,
      String(scopeTag || 'general').trim() || 'general',
      keywordsJson,
      fieldsJson,
      cleanReply,
      Number(sourceQaCount || 0),
      String(sourceType || 'auto_weekly'),
      enabled ? 1 : 0,
      now
    );
    return { skipped: false, templateKey: key };
  } finally {
    db.close();
  }
}

export function setKbTemplateEnabled(dbPath, templateKey, enabled) {
  const key = String(templateKey || '').trim().toLowerCase();
  if (!dbPath || !key || !fs.existsSync(dbPath)) return { changed: 0 };
  const db = openKbDb(dbPath);
  try {
    const now = new Date().toISOString();
    const res = db.prepare('UPDATE kb_templates SET enabled = ?, updated_at = ? WHERE template_key = ?')
      .run(enabled ? 1 : 0, now, key);
    return { changed: Number(res.changes || 0) };
  } finally {
    db.close();
  }
}

export function listKbTemplates(dbPath, { onlyEnabled = true } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  const db = openKbDb(dbPath);
  try {
    const sql = onlyEnabled
      ? 'SELECT * FROM kb_templates WHERE enabled = 1 ORDER BY updated_at DESC'
      : 'SELECT * FROM kb_templates ORDER BY updated_at DESC';
    return db.prepare(sql).all().map((r) => ({
      id: r.id,
      templateKey: r.template_key,
      title: r.title,
      scopeTag: r.scope_tag,
      triggerKeywords: parseJsonArraySafe(r.trigger_keywords),
      requiredFields: parseJsonArraySafe(r.required_fields),
      replyTemplate: r.reply_template,
      sourceQaCount: Number(r.source_qa_count || 0),
      sourceType: r.source_type,
      enabled: Boolean(r.enabled),
      updatedAt: r.updated_at
    }));
  } finally {
    db.close();
  }
}

export function searchKbTemplates(dbPath, query, { limit = 3, scopeTags = [] } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  const rawLower = String(query || '').toLowerCase();
  const ftsQuery = buildFtsOrQuery(query);
  if (!rawLower.trim()) return [];

  const db = openKbDb(dbPath);
  try {
    const ftsScores = new Map();
    if (ftsQuery) {
      const rows = db.prepare(`
        SELECT t.id, bm25(kb_templates_fts) AS rank
        FROM kb_templates_fts JOIN kb_templates t ON t.id = kb_templates_fts.rowid
        WHERE kb_templates_fts MATCH ? AND t.enabled = 1
        ORDER BY rank LIMIT ?
      `).all(ftsQuery, Math.max(limit * 3, 10));
      for (const r of rows) ftsScores.set(r.id, Number(r.rank));
    }

    const allEnabled = db.prepare('SELECT * FROM kb_templates WHERE enabled = 1').all();
    const cleanScopeSet = new Set(Array.isArray(scopeTags) ? scopeTags.filter(Boolean) : []);
    const scored = [];

    for (const r of allEnabled) {
      const keywords = parseJsonArraySafe(r.trigger_keywords);
      const matchedKeywords = keywords.filter((kw) => kw.length >= 2 && rawLower.includes(kw.toLowerCase()));
      const hasFts = ftsScores.has(r.id);
      if (matchedKeywords.length === 0 && !hasFts) continue;

      const scopeBonus = cleanScopeSet.size > 0 && cleanScopeSet.has(r.scope_tag) ? 2 : 0;
      const ftsBonus = hasFts ? Math.min(4, Math.max(0.5, -ftsScores.get(r.id) / 2)) : 0;
      const score = matchedKeywords.length * 3 + scopeBonus + ftsBonus;
      const isStrongMatch = matchedKeywords.length >= 2 || (matchedKeywords.length >= 1 && (scopeBonus > 0 || ftsBonus >= 1.5));

      scored.push({
        id: r.id,
        templateKey: r.template_key,
        title: r.title,
        scopeTag: r.scope_tag,
        triggerKeywords: keywords,
        matchedKeywords,
        requiredFields: parseJsonArraySafe(r.required_fields),
        replyTemplate: r.reply_template,
        sourceQaCount: Number(r.source_qa_count || 0),
        sourceType: r.source_type,
        score,
        isStrongMatch
      });
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } finally {
    db.close();
  }
}

export function listRecentKbQa(dbPath, { sinceIso = '', limit = 200 } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  const db = openKbDb(dbPath);
  try {
    const sql = sinceIso
      ? 'SELECT * FROM kb_qa WHERE updated_at >= ? ORDER BY updated_at DESC LIMIT ?'
      : 'SELECT * FROM kb_qa ORDER BY updated_at DESC LIMIT ?';
    const rows = sinceIso
      ? db.prepare(sql).all(String(sinceIso), Number(limit))
      : db.prepare(sql).all(Number(limit));
    return rows.map((r) => ({
      id: r.id,
      sourceId: r.source_id,
      channelType: r.channel_type,
      question: r.question,
      answer: r.answer,
      sourceUrl: r.source_url,
      scopeTag: r.scope_tag,
      updatedAt: r.updated_at
    }));
  } finally {
    db.close();
  }
}
