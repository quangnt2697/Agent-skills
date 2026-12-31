const crypto = require('crypto');

const input = $input.first();
const rawJson = (input && input.json) || {};

// 1. Nhận diện nguồn gọi
let triggerSource = 'executeWorkflow';
let rawBody = {};
let webhookHeaders = rawJson.headers || {};

try {
  const trigWebhook = $('Webhook Trigger (metabase-query)').first();
  if (trigWebhook && trigWebhook.json) {
    triggerSource = 'webhook';
    rawBody = trigWebhook.json.body || trigWebhook.json;
    if (trigWebhook.json.headers) webhookHeaders = trigWebhook.json.headers;
  }
} catch (e) {}

if (triggerSource !== 'webhook') {
  try {
    const trigExec = $('Execute Workflow Trigger').first();
    if (trigExec && trigExec.json) {
      triggerSource = trigExec.json._triggerSource || 'internal';
      rawBody = trigExec.json.body?.params || trigExec.json.body || trigExec.json.params || trigExec.json;
    }
  } catch (e) {}
}

// 1b. Xác thực x-n8n-webhook-secret khi gọi qua webhook và secret được cấu hình
const webhookSecret = String(($env && $env.N8N_WEBHOOK_SECRET) || '').trim();
const allowUnauth = String(($env && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || '').toLowerCase() === 'true';
if (triggerSource === 'webhook') {
  const headerVal = Object.entries(webhookHeaders || {})
    .find(([k]) => String(k).toLowerCase() === 'x-n8n-webhook-secret')?.[1];
  const provided = String(headerVal || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(webhookSecret, 'utf8');
  const authOk = webhookSecret ? (a.length === b.length && crypto.timingSafeEqual(a, b)) : allowUnauth;
  if (!authOk) {
    return [{
      json: {
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        reportText: '🚨 **[Từ Chối Truy Cập]** Thiếu hoặc sai `x-n8n-webhook-secret`.',
        _triggerSource: triggerSource,
        userName: (rawBody && rawBody.userName) || rawJson.userName || 'User'
      }
    }];
  }
}

const payload = Object.assign({}, rawJson, rawBody);
let rawQuery = (payload.query || payload.sql || '').trim();
const userQuestion = (payload.userQuestion || payload.question || '').trim();
const userName = payload.userName || 'User';
const params = payload.params || {};
let maxRows = parseInt(payload.maxRows || payload.limit || '50', 10);
if (isNaN(maxRows) || maxRows <= 0) maxRows = 50;
if (maxRows > 200) maxRows = 200; // Hard cap trần 200

// A. Bind tham số vào template {{key}} nếu có
if (params && typeof params === 'object') {
  for (const [k, v] of Object.entries(params)) {
    const escapedKey = String(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\{\\{${escapedKey}\\}\\}`, 'g');
    rawQuery = rawQuery.replace(regex, String(v));
  }
}

// B. Kiểm tra câu query rỗng
if (!rawQuery) {
  const errMsg = '🚨 **[Lỗi Truy Vấn Metabase]** Không tìm thấy câu lệnh SQL nào được cung cấp.';
  return [{
    json: {
      isError: true,
      errorType: 'EMPTY_QUERY',
      reportText: errMsg,
      _triggerSource: triggerSource,
      userName
    }
  }];
}

// C. QA Security Gate: Lexer SQL Read-Only đầy đủ ('...', E'...', "...", $tag$...$tag$, comments)
function sanitizeSqlReadOnly(sql) {
  const cleanParts = [];
  const maskedParts = [];
  const identParts = [];
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    const prev = i > 0 ? sql[i - 1] : '';

    const isEscapeString = (ch === 'E' || ch === 'e') && next === "'" && !/[A-Za-z0-9_$]/.test(prev);
    if (ch === "'" || isEscapeString) {
      const start = i;
      if (isEscapeString) i++;
      i++;
      let closed = false;
      while (i < sql.length) {
        if (isEscapeString && sql[i] === '\\' && i + 1 < sql.length) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return { valid: false, errorType: 'SECURITY_VIOLATION', error: 'Chuỗi ký tự SQL chưa đóng.' };
      cleanParts.push(sql.slice(start, i + 1));
      maskedParts.push("''");
      identParts.push("''");
      continue;
    }

    if (ch === '"') {
      const start = i;
      i++;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { i += 2; continue; }
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return { valid: false, errorType: 'SECURITY_VIOLATION', error: 'Định danh ngoặc kép SQL chưa đóng.' };
      cleanParts.push(sql.slice(start, i + 1));
      maskedParts.push('""');
      identParts.push(sql.slice(start, i + 1));
      continue;
    }

    if (ch === '$') {
      const tagMatch = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const start = i;
        const endIdx = sql.indexOf(tag, i + tag.length);
        if (endIdx === -1) return { valid: false, errorType: 'SECURITY_VIOLATION', error: `Chuỗi dollar-quote (${tag}) chưa đóng.` };
        i = endIdx + tag.length - 1;
        cleanParts.push(sql.slice(start, i + 1));
        maskedParts.push("''");
        identParts.push("''");
        continue;
      }
    }

    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i + 2);
      i = nl === -1 ? sql.length - 1 : nl;
      cleanParts.push(' ');
      maskedParts.push(' ');
      identParts.push(' ');
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) return { valid: false, errorType: 'SECURITY_VIOLATION', error: 'Block comment SQL chưa đóng.' };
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
  if (!masked) return { valid: false, errorType: 'EMPTY_QUERY', error: 'Câu lệnh SQL rỗng sau khi loại bỏ comment.' };

  const statements = masked.split(';').map(s => s.trim()).filter(Boolean);
  if (statements.length > 1) {
    return {
      valid: false,
      errorType: 'MULTI_STATEMENT_DETECTED',
      error: 'Phát hiện nhiều câu lệnh phân tách bởi dấu chấm phẩy (`;`). Chỉ cho phép 1 câu lệnh duy nhất.'
    };
  }

  const stmt = statements[0];
  if (!/^(SELECT|WITH|EXPLAIN|SHOW)\b/i.test(stmt)) {
    return {
      valid: false,
      errorType: 'SECURITY_VIOLATION',
      error: 'Chỉ cho phép câu lệnh bắt đầu bằng SELECT / WITH / EXPLAIN / SHOW.'
    };
  }

  const forbiddenPattern = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|CREATE|REPLACE|UPSERT|MERGE|EXECUTE|EXEC|CALL|COPY|DO|VACUUM|LOCK|INTO|REINDEX)\b/i;
  if (forbiddenPattern.test(stmt)) {
    const kw = stmt.match(forbiddenPattern)[0];
    return {
      valid: false,
      errorType: 'SECURITY_VIOLATION',
      error: `Từ khóa bị cấm "${kw.toUpperCase()}". Hệ thống chỉ cho phép truy vấn READ-ONLY.`
    };
  }

  // Kiểm tra tên hàm trên bản đã mask string literal nhưng giữ double-quoted identifier
  // (PostgreSQL cho phép gọi hàm dạng "pg_sleep"(10) / pg_catalog."pg_read_file"(...)).
  const identSql = identParts.join('');
  const dangerousFnPattern = /(?:^|[^A-Za-z0-9_$])"?((?:pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|lo_import|lo_export|dblink|dblink_exec|dblink_connect))"?\s*\(/i;
  if (dangerousFnPattern.test(identSql)) {
    const fnName = identSql.match(dangerousFnPattern)[1];
    return {
      valid: false,
      errorType: 'SECURITY_VIOLATION',
      error: `Hàm hệ thống bị cấm "${fnName}()". Hệ thống chỉ cho phép truy vấn READ-ONLY.`
    };
  }

  const cleanSql = cleanParts.join('').trim().replace(/;\s*$/, '').trim();
  const unicodeEscapeRegex = /(?:^|[^A-Za-z0-9_$])U&["']/i;
  if (unicodeEscapeRegex.test(identSql)) {
    return { valid: false, errorType: 'SECURITY_VIOLATION', error: 'Cú pháp Unicode-escaped identifier/string (U&"..."/U&\'...\') chưa được hỗ trợ trong chế độ READ-ONLY.' };
  }
  const limitCheck = findTopLevelLimit(cleanSql);
  if (limitCheck && limitCheck.error) {
    return { valid: false, errorType: 'SECURITY_VIOLATION', error: limitCheck.error };
  }
  return { valid: true, cleanSql, maskedStmt: stmt };
}

const sqlCheck = sanitizeSqlReadOnly(rawQuery);
if (!sqlCheck.valid) {
  return [{
    json: {
      isError: true,
      errorType: sqlCheck.errorType || 'SECURITY_VIOLATION',
      reportText: `🚨 **[Chặn Bởi QA Security Gate]** ${sqlCheck.error}`,
      _triggerSource: triggerSource,
      userName
    }
  }];
}

const cleanQueryNoComments = sqlCheck.maskedStmt;

// D. Tự động tiêm hoặc cắt trần LIMIT (<= maxRows, hard cap 200), chỉ quét LIMIT ngoài string/comment/identifier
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
let sanitizedQuery = sqlCheck.cleanSql;
if (!/^(EXPLAIN|SHOW)\b/i.test(cleanQueryNoComments)) {
  const limitMatch = findTopLevelLimit(sanitizedQuery);
  if (!limitMatch) {
    sanitizedQuery += ` LIMIT ${maxRows}`;
  } else if (!limitMatch.error) {
    if (limitMatch.kind === 'FETCH') {
      const existing = parseInt(limitMatch.value, 10);
      if (existing > maxRows) {
        sanitizedQuery = sanitizedQuery.slice(0, limitMatch.index) + `FETCH FIRST ${maxRows} ROWS ONLY` + sanitizedQuery.slice(limitMatch.index + limitMatch.length);
      }
    } else {
      const isAll = /^all$/i.test(limitMatch.value);
      const existing = parseInt(limitMatch.value, 10);
      if (isAll || existing > maxRows) {
        sanitizedQuery = sanitizedQuery.slice(0, limitMatch.index) + `LIMIT ${maxRows}` + sanitizedQuery.slice(limitMatch.index + limitMatch.length);
      }
    }
  }
}

// E. Phân giải Database ID (luôn khóa cứng danh sách allowlist Metabase UAT)
const rawDb = (payload.database || payload.db || 'openapi').toString().toLowerCase().trim();

const defaultTimescale = parseInt(($env && $env.METABASE_UAT_DB_TIMESCALE_ID) || '', 10);
const defaultOpenApi = parseInt(($env && $env.METABASE_UAT_DB_OPENAPI_ID) || '', 10);
const defaultSandbox = parseInt(($env && $env.METABASE_UAT_DB_OPENAPI_SANDBOX_ID) || '', 10);
const allowedDbMap = new Map();
if (!isNaN(defaultTimescale) && defaultTimescale > 0) allowedDbMap.set(defaultTimescale, 'timescale');
if (!isNaN(defaultOpenApi) && defaultOpenApi > 0) allowedDbMap.set(defaultOpenApi, 'openapi');
if (!isNaN(defaultSandbox) && defaultSandbox > 0) allowedDbMap.set(defaultSandbox, 'openapi-sandbox');

let dbName = 'openapi';
let databaseId = defaultOpenApi;

const parsedNumericDb = /^\d+$/.test(rawDb) ? parseInt(rawDb, 10) : NaN;
if (!isNaN(parsedNumericDb) && parsedNumericDb > 0) {
  if (!allowedDbMap.has(parsedNumericDb)) {
    return [{
      json: {
        isError: true,
        errorType: 'UNAUTHORIZED_DATABASE',
        reportText: `🚨 **[Chặn Bởi QA Security Gate]** Database ID \`${parsedNumericDb}\` không nằm trong danh sách Metabase UAT được phép.`,
        _triggerSource: triggerSource,
        userName
      }
    }];
  }
  databaseId = parsedNumericDb;
  dbName = allowedDbMap.get(parsedNumericDb);
} else if (rawDb.includes('time') || rawDb.includes('mdds') || rawDb.includes('tick') || rawDb.includes('price')) {
  dbName = 'timescale';
  databaseId = defaultTimescale;
} else if (rawDb.includes('sand') || rawDb.includes('sb')) {
  dbName = 'openapi-sandbox';
  databaseId = defaultSandbox;
} else {
  dbName = 'openapi';
  databaseId = defaultOpenApi;
}

// G. Partition Pruning Check cho TimescaleDB Hypertables
if (dbName === 'timescale') {
  const timescaleHypertables = [
    'krx_mdds_v3_ticks', 'krx_mdds_v3_ticks_extra', 'krx_mdds_v3_top_prices',
    'krx_mdds_v3_market_indices', 'krx_mdds_v3_board_events', 'krx_mdds_v3_symbol_board_events',
    'krx_mdds_v3_trading_foreign_investors', 'expected_price_v3', 'expected_price_v3_snapshots',
    'krx_mdds_v2_ticks', 'krx_mdds_v2_top_prices', 'krx_mdds_v2_market_indices',
    'krx_mdds_v2_board_events', 'krx_mdds_v2_symbol_board_events', 'krx_mdds_v2_stock_ohlc',
    'prices', 'stock_ohlc', 'trading_result_of_foreign_investors'
  ];

  const matchedHypertable = timescaleHypertables.find(t => new RegExp(`\\b${t}\\b`, 'i').test(cleanQueryNoComments));
  if (matchedHypertable) {
    const hasTimeFilter = /(sending_time|transact_time|\btime\b|created_at|\bdate\b)\s*(=|!=|<>|<|>|<=|>=|\bBETWEEN\b|\bIN\b|\bLIKE\b|\bIS\s+NOT\s+NULL\b)/i.test(cleanQueryNoComments)
      || /time_bucket\s*\(/i.test(cleanQueryNoComments)
      || /\b(CURRENT_DATE|CURRENT_TIMESTAMP|now\(\))\b/i.test(cleanQueryNoComments);
    if (!hasTimeFilter) {
      const errMsg = `🚨 **[Chặn Bởi TimescaleDB Partition Guard]** Truy vấn vào hypertable (\`${matchedHypertable}\`) thiếu điều kiện lọc thời gian (\`sending_time\`, \`transact_time\`, hoặc \`time\`). Bắt buộc phải có điều kiện lọc thời gian để tránh quét toàn bảng (Full Table Scan).`;
      return [{
        json: {
          isError: true,
          errorType: 'MISSING_PARTITION_FILTER',
          reportText: errMsg,
          _triggerSource: triggerSource,
          userName
        }
      }];
    }
  }
}

// F. Phân giải URL và API/Session Token (Metabase UAT)
let metabaseUrl = (($env && $env.METABASE_UAT_URL) || '').replace(/\/+$/, '');
let sessionToken = ($env && $env.METABASE_UAT_API_TOKEN) || ($env && $env.METABASE_UAT_SESSION_TOKEN) || '';

// Fallback nạp API token từ .env trực tiếp nếu $env chưa cập nhật
if (!sessionToken && typeof require !== 'undefined') {
  try {
    const fs = require('fs');
    const path = require('path');
    let baseDir = ($env && $env.AGENT_WORKSPACE_DIR) || '';
    if (!baseDir) {
      try {
        const p = typeof process !== 'undefined' ? process : require('process');
        if (p && typeof p.cwd === 'function') baseDir = p.cwd();
      } catch (_) {}
    }
    if (!baseDir) baseDir = '/workspace';
    const envFile = path.resolve(baseDir, '.env');
    if (fs.existsSync(envFile)) {
      const envContent = fs.readFileSync(envFile, 'utf8');
      const m = envContent.match(/^METABASE_UAT_API_TOKEN=(.*)$/m);
      if (m && m[1]) sessionToken = m[1].trim().replace(/^["']|["']$/g, '');
    }
  } catch (_) {}
}

return [{
  json: {
    isError: false,
    sanitizedQuery,
    originalQuery: rawQuery,
    userQuestion,
    dbName,
    databaseId,
    environment: 'UAT',
    metabaseUrl,
    sessionToken,
    maxRows,
    userName,
    _triggerSource: triggerSource
  }
}];
