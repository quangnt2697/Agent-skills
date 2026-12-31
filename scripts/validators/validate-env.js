#!/usr/bin/env node
/**
 * validate-env.js — Kiểm định tính toàn vẹn biến môi trường trong `.env.example`.
 *
 * Quy tắc:
 *   - Mọi biến active (không comment) trong `.env.example` phải có ít nhất 1 tham chiếu
 *     trong codebase (scripts/, plugins/, docker-compose.yml, .agents/hooks/, n8n-workflows/)
 *     HOẶC nằm trong danh sách RESERVED_ENV_KEYS (`TRADING_PROD_*`, `MO_ADMIN_*`).
 *     Chỉ tính tham chiếu thật: comment trong mã nguồn (JS/PY/SH/YAML #...) bị loại bỏ trước khi quét.
 *   - Không có khóa active bị khai báo trùng tên trong `.env.example`.
 *   - Khóa active phải match `^[A-Z][A-Z0-9_]*$`; khóa sai định dạng (VD: chữ thường) bị báo lỗi,
 *     không bị bỏ qua âm thầm.
 *
 * Cách dùng:
 *   npm run validate:env
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

export const RESERVED_ENV_KEYS = new Set([
  'TRADING_PROD_USERNAME',
  'TRADING_PROD_PASSWORD',
  'MO_ADMIN_URL',
  'MO_ADMIN_USERNAME'
]);

const SCAN_DIRS = ['scripts', 'plugins', '.agents/hooks', 'n8n-workflows'];
const SCAN_FILES = ['docker-compose.yml'];
// Chỉ quét mã nguồn & file cấu hình thực thi (KHÔNG quét .md để tránh pass giả từ tài liệu)
const SCAN_EXTS = new Set(['.js', '.cjs', '.mjs', '.sh', '.py', '.json', '.yml', '.yaml']);

const VALID_KEY_RE = /^[A-Z][A-Z0-9_]*$/;

export function parseEnvExample(content) {
  const active = [];
  const commented = [];
  const duplicates = [];
  const invalid = [];
  const seenActive = new Set();
  const seenInvalid = new Set();

  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const trimmed = rawLine.replace(/^[ \t]+/, '');
    if (trimmed === '' || trimmed.startsWith('#')) {
      const commentMatch = rawLine.match(/^[ \t]*#[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]+)[ \t]*=/);
      if (commentMatch) commented.push(commentMatch[1]);
      continue;
    }
    const assignMatch = rawLine.match(/^[ \t]*(?:export[ \t]+)?([^=\s]+)[ \t]*=/);
    if (!assignMatch) continue;
    const key = assignMatch[1];
    if (!VALID_KEY_RE.test(key)) {
      if (!seenInvalid.has(key)) {
        seenInvalid.add(key);
        invalid.push(key);
      }
      continue;
    }
    if (seenActive.has(key)) duplicates.push(key);
    seenActive.add(key);
    active.push(key);
  }
  return { active, commented, duplicates, invalid };
}

function collectFilesToScan(rootDir) {
  const files = [];
  for (const rel of SCAN_FILES) {
    const full = path.join(rootDir, rel);
    if (fs.existsSync(full)) files.push(full);
  }
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name === '.git') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (relIsTests(rootDir, full)) continue;
        walk(full);
      } else if (SCAN_EXTS.has(path.extname(ent.name))) {
        files.push(full);
      }
    }
  }
  for (const d of SCAN_DIRS) walk(path.join(rootDir, d));
  return files;
}

function relIsTests(rootDir, absDir) {
  const rel = path.relative(rootDir, absDir).replace(/\\/g, '/');
  return rel === 'scripts/tests';
}

function stripCComments(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  let quote = null;
  while (i < n) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        out += ch + (text[i + 1] || '');
        i += 2;
        continue;
      }
      out += ch;
      i++;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function stripHashComments(text, { tripleQuotes = false, requireWordStart = true } = {}) {
  let out = '';
  let i = 0;
  const n = text.length;
  let quote = null;
  while (i < n) {
    const ch = text[i];
    if (quote) {
      if (quote.length === 3) {
        if (text.startsWith(quote, i)) {
          out += quote;
          i += 3;
          quote = null;
          continue;
        }
        out += ch;
        i++;
        continue;
      }
      if (ch === '\\' && i + 1 < n) {
        out += ch + text[i + 1];
        i += 2;
        continue;
      }
      out += ch;
      i++;
      if (ch === quote) quote = null;
      continue;
    }
    if (tripleQuotes && (text.startsWith("'''", i) || text.startsWith('"""', i))) {
      quote = text.slice(i, i + 3);
      out += quote;
      i += 3;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '#') {
      const prev = i === 0 ? '\n' : text[i - 1];
      const isCommentStart = !requireWordStart || prev === '\n' || /[\s;|&(]/.test(prev);
      if (isCommentStart) {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function stripSourceComments(content, ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.js' || e === '.cjs' || e === '.mjs') return stripCComments(content);
  if (e === '.py') return stripHashComments(content, { tripleQuotes: true, requireWordStart: false });
  if (e === '.sh' || e === '.yml' || e === '.yaml') return stripHashComments(content, { requireWordStart: true });
  return content;
}

export function scanReferencedEnvKeys(rootDir = DEFAULT_ROOT, candidateKeys = []) {
  const candidateSet = new Set(candidateKeys);
  const found = new Set();
  if (candidateSet.size === 0) return found;

  const files = collectFilesToScan(rootDir);
  const tokenRe = /\b[A-Z][A-Z0-9_]+\b/g;
  for (const f of files) {
    let text = '';
    try { text = stripSourceComments(fs.readFileSync(f, 'utf8'), path.extname(f)); } catch (_) { continue; }
    for (const m of text.matchAll(tokenRe)) {
      const k = m[0];
      if (candidateSet.has(k)) found.add(k);
    }
    if (found.size === candidateSet.size) break;
  }
  return found;
}

export function validateEnvExample(rootDir = DEFAULT_ROOT) {
  const envExamplePath = path.join(rootDir, '.env.example');
  if (!fs.existsSync(envExamplePath)) {
    return { ok: false, errors: ['Không tìm thấy .env.example'], activeCount: 0, commentedCount: 0, unusedActive: [], duplicates: [], invalid: [] };
  }
  const content = fs.readFileSync(envExamplePath, 'utf8');
  const { active, commented, duplicates, invalid } = parseEnvExample(content);
  const referenced = scanReferencedEnvKeys(rootDir, active);

  const unusedActive = active.filter((k) => !referenced.has(k) && !RESERVED_ENV_KEYS.has(k));
  const errors = [];
  for (const key of invalid) {
    errors.push(`Khóa biến môi trường không hợp lệ trong .env.example (phải là chữ HOA, số, dấu gạch dưới): ${key}`);
  }
  for (const dup of duplicates) {
    errors.push(`Biến active bị khai báo trùng trong .env.example: ${dup}`);
  }
  for (const key of unusedActive) {
    errors.push(`Biến active không có tham chiếu trong codebase (và không thuộc RESERVED_ENV_KEYS): ${key}`);
  }
  return {
    ok: errors.length === 0,
    activeCount: active.length,
    commentedCount: commented.length,
    reservedCount: active.filter((k) => RESERVED_ENV_KEYS.has(k)).length,
    unusedActive,
    duplicates,
    invalid,
    errors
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
  const result = validateEnvExample(DEFAULT_ROOT);
  if (!result.ok) {
    console.error('❌ validate-env FAILED:');
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(`✓ .env.example OK (${result.activeCount} active, ${result.commentedCount} commented, ${result.reservedCount} reserved) — PASSED`);
}
