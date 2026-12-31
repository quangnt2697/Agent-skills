#!/usr/bin/env node
/**
 * Shared Metabase Client (scripts/lib/db-client.js)
 *
 * Module dùng chung cho toàn bộ scripts/db/*.js
 * Chứa: loadEnv, Metabase API fetch, sanitizeQuery, applyLimit,
 *        METABASE_DB_MAP, resolveDatabaseId, getDatabaseName.
 *
 * NGUYÊN TẮC BẤT BIẾN: READ-ONLY & UAT-ONLY. Chỉ kết nối Metabase UAT.
 * Không export bất kỳ hàm ghi dữ liệu nào lên DB.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, '..', '..');

function loadEnv(filePath, { override = false } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return;
  dotenv.config({ path: filePath, quiet: true, override });
}

// Nạp .env gốc dự án (nếu file tồn tại)
loadEnv(path.join(projectRoot, '.env'));

// ─── 2. Tham số hệ thống ─────────────────────────────────────────────────────

const DEFAULT_MAX_ROWS           = 50;
const HARD_CAP_MAX_ROWS          = 200;
const DEFAULT_STATEMENT_TIMEOUT_MS = parseInt(process.env.DB_STATEMENT_TIMEOUT || '30000', 10);

// ─── 3. Metabase Database ID Map ─────────────────────────────────────────────

const METABASE_DB_MAP = {
    'timescale':      parseInt(process.env.METABASE_UAT_DB_TIMESCALE_ID || '', 10) || null,
    'openapi':        parseInt(process.env.METABASE_UAT_DB_OPENAPI_ID || '', 10) || null,
    'openapi-sandbox':parseInt(process.env.METABASE_UAT_DB_OPENAPI_SANDBOX_ID || '', 10) || null,
    'sandbox':        parseInt(process.env.METABASE_UAT_DB_OPENAPI_SANDBOX_ID || '', 10) || null,
};

function isMetabaseMode() {
    return Boolean(
        process.env.METABASE_UAT_URL ||
        process.env.METABASE_UAT_API_TOKEN ||
        process.env.METABASE_UAT_SESSION_TOKEN
    );
}

/**
 * Phân giải cấu hình Metabase UAT (UAT-only, Read-only)
 */
function getMetabaseConfig() {
    const baseUrl = process.env.METABASE_UAT_URL || '';
    const token = process.env.METABASE_UAT_API_TOKEN || process.env.METABASE_UAT_SESSION_TOKEN || '';

    return {
        isProd: false,
        baseUrl: baseUrl.replace(/\/+$/, ''),
        token
    };
}

function resolveDatabaseId(dbIdentifier) {
    const timescaleId = parseInt(process.env.METABASE_UAT_DB_TIMESCALE_ID || '', 10);
    const openapiId = parseInt(process.env.METABASE_UAT_DB_OPENAPI_ID || '', 10);
    const openapiSandboxId = parseInt(process.env.METABASE_UAT_DB_OPENAPI_SANDBOX_ID || '', 10);

    const activeDbMap = {
        'timescale': timescaleId,
        'openapi': openapiId,
        'openapi-sandbox': openapiSandboxId,
        'sandbox': openapiSandboxId,
    };

    if (!dbIdentifier) {
        const defaultDb = (process.env.METABASE_DEFAULT_DATABASE || 'timescale').toLowerCase();
        return activeDbMap[defaultDb] || parseInt(defaultDb, 10) || timescaleId;
    }
    if (typeof dbIdentifier === 'number') return dbIdentifier;
    const key = String(dbIdentifier).trim().toLowerCase();
    if (activeDbMap[key]) return activeDbMap[key];
    const parsed = parseInt(key, 10);
    if (!isNaN(parsed)) return parsed;
    return activeDbMap['timescale'] || timescaleId;
}

function getDatabaseName(dbId) {
    const parsed = parseInt(dbId, 10);
    const uatTimescale = parseInt(process.env.METABASE_UAT_DB_TIMESCALE_ID || '', 10);
    const uatOpenApi = parseInt(process.env.METABASE_UAT_DB_OPENAPI_ID || '', 10);
    const sandboxId = parseInt(process.env.METABASE_UAT_DB_OPENAPI_SANDBOX_ID || '', 10);

    if (uatTimescale && parsed === uatTimescale) return 'timescale';
    if (uatOpenApi && parsed === uatOpenApi) return 'openapi';
    if (sandboxId && parsed === sandboxId) return 'openapi-sandbox';
    return `db-${dbId}`;
}

/**
 * Tự động phân giải database OpenAPI dựa trên URL hoặc tên môi trường:
 * - Nếu chứa 'sandbox' hoặc 'sb-openapi' -> openapi-sandbox
 * - Mặc định, rỗng, null, hoặc chứa 'openapi-uat' / 'openapi' -> openapi
 */
function resolveOpenApiDatabase(targetEnvOrUrl) {
    if (targetEnvOrUrl === null || targetEnvOrUrl === '') {
        return 'openapi';
    }
    const input = targetEnvOrUrl === undefined ? (process.env.BASE_URL || '') : targetEnvOrUrl;
    const raw = String(input).toLowerCase();
    if (raw.includes('sandbox') || raw.includes('sb-openapi')) {
        return 'openapi-sandbox';
    }
    return 'openapi';
}

// ─── 4. Metabase HTTP Client ──────────────────────────────────────────────────

function getMetabaseHeaders() {
    const { token } = getMetabaseConfig();
    const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    if (token) {
        if (token.startsWith('mb_')) {
            headers['x-api-key'] = token;
        } else {
            headers['X-Metabase-Session'] = token;
            headers['Cookie']             = `metabase.SESSION=${token}`;
        }
    }
    return headers;
}

function formatErrorMessage(err) {
    if (!err) return 'Unknown error';
    if (err.name === 'TimeoutError' || err.code === 'UND_ERR_CONNECT_TIMEOUT') {
        return `Timeout — kết nối vượt quá giới hạn thời gian.`;
    }
    if (err.errors && Array.isArray(err.errors)) {
        const msgs = err.errors.map(e => e.message || String(e)).join('; ');
        return err.code ? `${err.code}: ${msgs}` : msgs;
    }
    return err.message || String(err);
}

async function metabaseFetch(endpoint, options = {}) {
    const { baseUrl } = getMetabaseConfig();
    const url     = `${baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
    const headers = { ...getMetabaseHeaders(), ...(options.headers || {}) };
    const timeoutMs = options.timeout || (endpoint.includes('/metadata') ? 35000 : DEFAULT_STATEMENT_TIMEOUT_MS);

    let res;
    try {
        res = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (netErr) {
        throw new Error(`Không thể kết nối tới Metabase (${baseUrl}): ${formatErrorMessage(netErr)}`);
    }

    if (!res.ok) {
        const errText = await res.text();
        let errMsg = errText;
        try { const p = JSON.parse(errText); errMsg = p.message || p.error || errText; } catch (_) {}
        if ((res.status === 401 || res.status === 403) && !options._retried) {
            // Tự động nạp lại .env để lấy token mới nhất (Zero-Downtime Session Refresh)
            loadEnv(path.join(projectRoot, '.env'), { override: true });
            const freshConfig = getMetabaseConfig();
            if (freshConfig.token && freshConfig.token !== headers['X-Metabase-Session'] && freshConfig.token !== headers['x-api-key']) {
                return await metabaseFetch(endpoint, { ...options, _retried: true });
            }
            throw new Error(`Xác thực Metabase thất bại (${res.status}): Kiểm tra và cập nhật METABASE_UAT_API_TOKEN hoặc METABASE_UAT_SESSION_TOKEN trong .env rồi thử lại (${baseUrl}). Chi tiết: ${errMsg}`);
        }
        throw new Error(`Lỗi Metabase API (${res.status}): ${errMsg}`);
    }
    return await res.json();
}

// ─── 5. Thực thi Native SQL qua Metabase Dataset API ─────────────────────────

/**
 * Gửi câu lệnh SQL đến Metabase /api/dataset và trả về Array<Object>.
 * Luôn quét qua sanitizeQuery để đảm bảo 100% tuân thủ quy tắc Read-Only.
 */
async function metabaseRunSql(sql, dbIdentifier) {
    const check = sanitizeQuery(sql);
    if (!check.valid) {
        throw new Error(check.error);
    }
    const cleanSql = check.cleanSql;
    const dbId  = resolveDatabaseId(dbIdentifier);
    const start = Date.now();

    const result = await metabaseFetch('/api/dataset', {
        method: 'POST',
        body: JSON.stringify({ database: dbId, type: 'native', native: { query: cleanSql } }),
    });
    const durationMs = Date.now() - start;

    if (result.status === 'failed' || result.error) {
        throw new Error(`Lỗi thực thi truy vấn Metabase: ${result.error || 'Truy vấn thất bại'}`);
    }

    const data = result.data || {};
    const cols = data.cols ? data.cols.map(c => c.name) : (data.columns || []);
    const rows = (data.rows || []).map(r => {
        const obj = {};
        cols.forEach((col, idx) => { obj[col] = r[idx]; });
        return obj;
    });

    return { rows, durationMs, dbId, dbName: getDatabaseName(dbId) };
}

// ─── 6. SQL Sanitizer & Auto-Limit (Read-Only guard) ─────────────────────────

function sanitizeQuery(sql) {
    if (!sql || typeof sql !== 'string') {
        return { valid: false, error: 'Câu lệnh SQL không hợp lệ hoặc bị rỗng.' };
    }

    const cleanParts = [];
    const maskedParts = [];
    const identParts = [];
    for (let i = 0; i < sql.length; i++) {
        const ch = sql[i];
        const next = sql[i + 1];
        const prev = i > 0 ? sql[i - 1] : '';

        // Giữ nguyên string literal '...' (và E'...') ở cleanParts, chỉ mask thành '' khi kiểm tra an toàn
        const isEscapeString = (ch === 'E' || ch === 'e') && next === "'" && !/[A-Za-z0-9_$]/.test(prev);
        if (ch === "'" || isEscapeString) {
            const start = i;
            if (isEscapeString) i++;
            i++; // skip opening quote
            let closed = false;
            while (i < sql.length) {
                if (isEscapeString && sql[i] === '\\' && i + 1 < sql.length) {
                    i += 2;
                    continue;
                }
                if (sql[i] === "'") {
                    if (sql[i + 1] === "'") {
                        i += 2;
                        continue;
                    }
                    closed = true;
                    break;
                }
                i++;
            }
            if (!closed) {
                return { valid: false, error: 'Câu lệnh SQL có chuỗi ký tự chưa đóng.' };
            }
            cleanParts.push(sql.slice(start, i + 1));
            maskedParts.push("''");
            identParts.push("''");
            continue;
        }

        // Giữ nguyên double-quoted identifier ("...") ở cleanParts, mask thành "" để tránh desync dấu ' bên trong "..."
        if (ch === '"') {
            const start = i;
            i++; // skip opening double quote
            let closed = false;
            while (i < sql.length) {
                if (sql[i] === '"') {
                    if (sql[i + 1] === '"') {
                        i += 2;
                        continue;
                    }
                    closed = true;
                    break;
                }
                i++;
            }
            if (!closed) {
                return { valid: false, error: 'Câu lệnh SQL có định danh ngoặc kép (") chưa đóng.' };
            }
            cleanParts.push(sql.slice(start, i + 1));
            maskedParts.push('""');
            identParts.push(sql.slice(start, i + 1));
            continue;
        }

        // Giữ nguyên PostgreSQL dollar-quoted string ($tag$...$tag$ hoặc $$...$$) ở cleanParts, mask thành ''
        if (ch === '$') {
            const tagMatch = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
            if (tagMatch) {
                const tag = tagMatch[0];
                const start = i;
                const endIdx = sql.indexOf(tag, i + tag.length);
                if (endIdx === -1) {
                    return { valid: false, error: `Câu lệnh SQL có chuỗi dollar-quote (${tag}) chưa đóng.` };
                }
                i = endIdx + tag.length - 1;
                cleanParts.push(sql.slice(start, i + 1));
                maskedParts.push("''");
                identParts.push("''");
                continue;
            }
        }

        // Loại bỏ line comment (-- ...) ở cả clean và masked
        if (ch === '-' && next === '-') {
            const nl = sql.indexOf('\n', i + 2);
            i = nl === -1 ? sql.length - 1 : nl;
            cleanParts.push(' ');
            maskedParts.push(' ');
            identParts.push(' ');
            continue;
        }

        // Loại bỏ block comment (/* ... */)
        if (ch === '/' && next === '*') {
            const end = sql.indexOf('*/', i + 2);
            if (end === -1) {
                return { valid: false, error: 'Câu lệnh SQL có block comment chưa đóng.' };
            }
            i = end + 1;
            cleanParts.push(' ');
            maskedParts.push(' ');
            identParts.push(' ');
            continue;
        }

        cleanParts.push(ch);
        maskedParts.push(ch);
        identParts.push(ch);
    }

    const masked = maskedParts.join('').trim();
    if (!masked) return { valid: false, error: 'Câu lệnh SQL rỗng sau khi loại bỏ comment.' };

    const statements = masked.split(';').map(s => s.trim()).filter(Boolean);
    if (statements.length > 1) {
        return { valid: false, error: 'BẢO VỆ AN TOÀN: không cho phép chạy nhiều câu lệnh cùng lúc (phân tách bằng dấu chấm phẩy).' };
    }
    const stmt = statements[0];
    if (!/^(SELECT|WITH|EXPLAIN|SHOW)\b/i.test(stmt)) {
        return { valid: false, error: `TRUY VẤN BỊ CHẶN: Chỉ chấp nhận SELECT/WITH/EXPLAIN/SHOW. Nhận: "${stmt.slice(0, 40)}..."` };
    }

    const forbiddenRegex = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|REINDEX|VACUUM|COPY|EXECUTE|EXEC|MERGE|CALL|DO|LOCK|INTO)\b/i;
    if (forbiddenRegex.test(stmt)) {
        const kw = stmt.match(forbiddenRegex)[0];
        return { valid: false, error: `TRUY VẤN BỊ CHẶN: Phát hiện từ khóa nguy hiểm "${kw.toUpperCase()}". Chế độ READ-ONLY.` };
    }
    // Kiểm tra tên hàm trên bản đã mask string literal nhưng giữ double-quoted identifier
    // (PostgreSQL cho phép gọi hàm dạng "pg_sleep"(10) / pg_catalog."pg_read_file"(...)).
    const identSql = identParts.join('');
    const dangerousFnRegex = /(?:^|[^A-Za-z0-9_$])"?((?:pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|lo_import|lo_export|dblink|dblink_exec|dblink_connect))"?\s*\(/i;
    if (dangerousFnRegex.test(identSql)) {
        const fnName = identSql.match(dangerousFnRegex)[1];
        return { valid: false, error: `TRUY VẤN BỊ CHẶN: Phát hiện hàm hệ thống nguy hiểm "${fnName}()". Chế độ READ-ONLY.` };
    }
    const cleanSql = cleanParts.join('').trim().replace(/;\s*$/, '').trim();
    const unicodeEscapeRegex = /(?:^|[^A-Za-z0-9_$])U&["']/i;
    if (unicodeEscapeRegex.test(identSql)) {
        return { valid: false, error: 'TRUY VẤN BỊ CHẶN: Cú pháp Unicode-escaped identifier/string (U&"..."/U&\'...\') chưa được hỗ trợ trong chế độ READ-ONLY.' };
    }
    const limitCheck = findTopLevelLimit(cleanSql);
    if (limitCheck && limitCheck.error) {
        return { valid: false, error: `TRUY VẤN BỊ CHẶN: ${limitCheck.error}` };
    }
    return { valid: true, cleanSql };
}

function findTopLevelLimit(sql) {
    let depth = 0;
    for (let i = 0; i < sql.length;) {
        const ch = sql[i];
        const next = sql[i + 1];
        const prev = i > 0 ? sql[i - 1] : '';
        const isEscapeString = (ch === 'E' || ch === 'e') && next === "'" && !/[A-Za-z0-9_$]/.test(prev);
        if (ch === "'" || isEscapeString) {
            if (isEscapeString) i++;
            i++;
            while (i < sql.length) {
                if (isEscapeString && sql[i] === '\\' && i + 1 < sql.length) { i += 2; continue; }
                if (sql[i] === "'") {
                    if (sql[i + 1] === "'") { i += 2; continue; }
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }
        if (ch === '"') {
            i++;
            while (i < sql.length) {
                if (sql[i] === '"') {
                    if (sql[i + 1] === '"') { i += 2; continue; }
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }
        if (ch === '$') {
            const tagMatch = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
            if (tagMatch) {
                const tag = tagMatch[0];
                const endIdx = sql.indexOf(tag, i + tag.length);
                i = endIdx === -1 ? sql.length : endIdx + tag.length;
                continue;
            }
        }
        if (ch === '-' && next === '-') {
            const nl = sql.indexOf('\n', i + 2);
            i = nl === -1 ? sql.length : nl + 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            const end = sql.indexOf('*/', i + 2);
            i = end === -1 ? sql.length : end + 2;
            continue;
        }
        if (ch === '(') { depth++; i++; continue; }
        if (ch === ')') { depth = Math.max(0, depth - 1); i++; continue; }
        if (depth === 0 && !/[A-Za-z0-9_$]/.test(prev)) {
            const fetchMatch = sql.slice(i).match(/^FETCH\s+(?:FIRST|NEXT)\s+(?:(\d+)\s+)?ROWS?\s+(?:ONLY|WITH\s+TIES)\b/i);
            if (fetchMatch) return { kind: 'FETCH', index: i, length: fetchMatch[0].length, value: fetchMatch[1] || '1' };
            if (/^LIMIT\b/i.test(sql.slice(i))) {
                const limitMatch = sql.slice(i).match(/^LIMIT\s+(ALL|\d+)(?=\s*(?:$|OFFSET\b|FOR\b|FETCH\b|;|\)))/i);
                if (!limitMatch) return { error: 'Mệnh đề LIMIT phải là số nguyên dương hoặc ALL (không hỗ trợ biểu thức).' };
                return { kind: 'LIMIT', index: i, length: limitMatch[0].length, value: limitMatch[1] };
            }
        }
        i++;
    }
    return null;
}
function applyLimit(cleanSql, requestedLimit) {
    let limit = (typeof requestedLimit === 'number' && requestedLimit > 0) ? requestedLimit : DEFAULT_MAX_ROWS;
    if (limit > HARD_CAP_MAX_ROWS) limit = HARD_CAP_MAX_ROWS;
    if (/^(EXPLAIN|SHOW)\b/i.test(cleanSql)) return cleanSql;
    const m = findTopLevelLimit(cleanSql);
    if (m && m.error) return cleanSql;
    if (m) {
        if (m.kind === 'FETCH') {
            const existing = parseInt(m.value, 10);
            return existing > HARD_CAP_MAX_ROWS
                ? cleanSql.slice(0, m.index) + `FETCH FIRST ${HARD_CAP_MAX_ROWS} ROWS ONLY` + cleanSql.slice(m.index + m.length)
                : cleanSql;
        }
        const isAll = /^all$/i.test(m.value);
        const existing = parseInt(m.value, 10);
        if (isAll || existing > HARD_CAP_MAX_ROWS) {
            return cleanSql.slice(0, m.index) + `LIMIT ${HARD_CAP_MAX_ROWS}` + cleanSql.slice(m.index + m.length);
        }
        return cleanSql;
    }
    return `${cleanSql} LIMIT ${limit}`;
}

// ─── 7. Cache Disk ───────────────────────────────────────────────────────────

const CACHE_DIR = path.join(projectRoot, '.agents', 'cache');

function ensureCacheDir() {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function getDiskCachePath(dbId) {
    const { isProd } = getMetabaseConfig();
    const envPrefix = isProd ? 'prod' : 'uat';
    return path.join(CACHE_DIR, `schema-${envPrefix}-${dbId}.json`);
}

// ─── Exports ─────────────────────────────────────────────────────────────────

export {
    // env
    loadEnv,
    projectRoot,
    // constants
    DEFAULT_MAX_ROWS,
    HARD_CAP_MAX_ROWS,
    DEFAULT_STATEMENT_TIMEOUT_MS,
    // db mapping
    METABASE_DB_MAP,
    isMetabaseMode,
    getMetabaseConfig,
    resolveDatabaseId,
    getDatabaseName,
    resolveOpenApiDatabase,
    // http
    getMetabaseHeaders,
    formatErrorMessage,
    metabaseFetch,
    metabaseRunSql,
    // sql safety
    sanitizeQuery,
    applyLimit,
    // cache
    CACHE_DIR,
    ensureCacheDir,
    getDiskCachePath,
};

