#!/usr/bin/env node
/**
 * knowledge-engine.js — Tìm kiếm tri thức FTS5 + Tổng hợp câu trả lời đề xuất qua Gemini Flash.
 * Luôn grounding 100% theo tài liệu đã nạp; thiếu dữ liệu hoặc lỗi -> trả về rỗng (không bịa, không chặn luồng Slack).
 *
 * Test nhanh qua CLI: node scripts/discord-support/knowledge-engine.js "OpenAPI rate limit bao nhiêu?"
 */

import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { classifyKbScope } from './kb-scope.js';
import { searchKb } from './kb-store.js';
import { sanitizeCustomerMessage } from './safety-guard.js';

function postJsonWithOptionalCa(urlStr, bodyObj, { rootDir, timeoutMs = 7000 } = {}) {
  const caPath = rootDir ? path.join(rootDir, '.n8n-data', 'corporate-ca.pem') : '';
  const ca = caPath && fs.existsSync(caPath)
    ? [...tls.rootCertificates, fs.readFileSync(caPath, 'utf8')]
    : undefined;
  const payload = JSON.stringify(bodyObj);

  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: `${parsed.pathname}${parsed.search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      },
      ...(ca ? { ca } : {}),
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`Gemini HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Gemini request timeout')));
    req.write(payload);
    req.end();
  });
}

const DEFAULT_FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-flash-latest'];

function resolveModelCandidates(primaryModel) {
  const clean = String(primaryModel || '').trim();
  // gemini-2.5-flash đã ngừng phục vụ và gemini-3.8-flash thường trả 503 -> ưu tiên flash-lite-latest ổn định & nhanh nhất
  const isUnstablePrimary = !clean || clean === 'gemini-2.5-flash' || clean === 'gemini-3.8-flash';
  const ordered = isUnstablePrimary
    ? DEFAULT_FALLBACK_MODELS
    : [clean, ...DEFAULT_FALLBACK_MODELS];
  return [...new Set(ordered)];
}

async function callGeminiFlash({ apiKey, model, prompt, timeoutMs, rootDir, fetchImpl }) {
  const candidates = resolveModelCandidates(model);
  const perAttemptTimeout = Math.min(timeoutMs, 6500);
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 700
    }
  };

  let lastErr = null;
  for (const candidate of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      let data;
      if (typeof fetchImpl === 'function') {
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(perAttemptTimeout),
          body: JSON.stringify(body)
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
        data = await res.json();
      } else {
        data = await postJsonWithOptionalCa(endpoint, body, { rootDir, timeoutMs: perAttemptTimeout });
      }
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim() || '';
      if (text) return text;
    } catch (err) {
      lastErr = err;
      // Chỉ fallback sang model kế tiếp nếu lỗi model/tải/timeout, dừng nếu sai key (401/403)
      if (/HTTP 40[13]/.test(err.message)) throw err;
    }
  }
  if (lastErr) throw lastErr;
  return '';
}

export async function suggestAnswerForQuestion({
  questionText,
  dbPath,
  apiKey = '',
  model = 'gemini-flash-lite-latest',
  timeoutMs = 7000,
  rootDir = '',
  fetchImpl = null,
  limit = 8
} = {}) {
  const cleanQuestion = String(questionText || '').trim();
  if (!cleanQuestion) return { suggestedAnswer: '', kbSources: [], matchedScopeTags: [], hits: 0 };

  const questionScope = classifyKbScope(cleanQuestion, cleanQuestion, { sourceType: 'customer-query' });
  const hits = searchKb(dbPath, cleanQuestion, { limit, scopeTags: questionScope.scopeTags });
  if (!hits || hits.length === 0) {
    return { suggestedAnswer: '', kbSources: [], matchedScopeTags: questionScope.scopeTags, hits: 0 };
  }

  // Giữ scopeTags theo chính câu hỏi (tránh gom dư tất cả tag phụ từ các tài liệu tổng hợp)
  const matchedScopeTags = questionScope.scopeTags.length > 0
    ? questionScope.scopeTags
    : [...new Set(hits.slice(0, 2).map((h) => h.scopeTags?.[0] || h.scopeTag).filter(Boolean))];

  const seenSources = new Set();
  const kbSources = [];
  for (const h of hits) {
    const title = String(h.title || '').trim();
    if (!title) continue;
    const url = /^https?:\/\//i.test(String(h.sourceRef || '')) ? String(h.sourceRef) : '';
    const key = `${title}|${url}`;
    if (seenSources.has(key)) continue;
    seenSources.add(key);
    kbSources.push({ title, url, sourceType: h.sourceType || h.kind || 'doc' });
    if (kbSources.length >= 3) break;
  }
  const validApiKey = apiKey && !/^your_.*_here$/i.test(apiKey);
  if (!validApiKey) {
    return { suggestedAnswer: '', kbSources: [], matchedScopeTags, hits: hits.length };
  }

  const contextBlock = hits
    .map((h, i) => `[Tài liệu ${i + 1}: ${h.title} | layer=${h.docLayer || 'official_spec'} | scope=${h.scopeTag}]\n${h.content.slice(0, 1500)}`)
    .join('\n\n---\n\n');

  const prompt = [
    'Bạn là trợ lý kỹ thuật hỗ trợ khách hàng của DNSE Developers (kênh Discord hỗ trợ OpenAPI, dữ liệu giá, Market Data, Performance).',
    'NHIỆM VỤ: Với tin nhắn dài có nhiều mô tả và câu hỏi, hãy tách các ý hỏi/mã lỗi cốt lõi và soạn 1 câu trả lời nháp ngắn gọn, lịch sự bằng tiếng Việt để nhân viên kỹ thuật copy-paste phản hồi khách hàng (mở đầu tự nhiên như "Chào bạn,").',
    'QUY TẮC BẮT BUỘC:',
    '1. BẮT BUỘC viết toàn bộ câu trả lời bằng tiếng Việt tự nhiên (giữ nguyên tên field, mã lỗi, endpoint tiếng Anh). CHỈ sử dụng thông tin có thật trong phần TÀI LIỆU THAM KHẢO; tuyệt đối KHÔNG tự suy diễn.',
    '2. Nếu TÀI LIỆU THAM KHẢO trả lời được nguyên nhân lỗi hoặc hướng xử lý cho phần chính (dù thiếu 1 vế phụ như code mẫu theo ngôn ngữ cụ thể), HÃY trả lời rõ phần đã biết trong tài liệu và ghi chú ngắn phần còn lại sẽ được team hỗ trợ thêm. Chỉ trả về ĐÚNG 1 từ NO_MATCH khi tài liệu hoàn toàn không liên quan tới bất kỳ ý kỹ thuật nào của câu hỏi.',
    '3. Tuyệt đối KHÔNG tiết lộ URL nội bộ, UAT, token, password, email cá nhân hay thông tin vận hành nội bộ.',
    '4. Độ dài tối đa ~10 dòng, ưu tiên gạch đầu dòng rõ ràng hoặc code snippet ngắn nếu có trong tài liệu (không đặt backtick ` sát dấu ngoặc `(` hoặc `)`).',
    '',
    `CÂU HỎI KHÁCH HÀNG:\n${cleanQuestion}`,
    '',
    `TÀI LIỆU THAM KHẢO:\n${contextBlock}`
  ].join('\n');

  try {
    const rawDraft = await callGeminiFlash({ apiKey, model, prompt, timeoutMs, rootDir, fetchImpl });
    if (!rawDraft || /^NO_MATCH\b/i.test(rawDraft.trim())) {
      return { suggestedAnswer: '', kbSources: [], matchedScopeTags, hits: hits.length };
    }

    const sanitized = sanitizeCustomerMessage(rawDraft, { fallbackOnTechnicalError: true });
    // Nếu dính stack trace hoặc lỗi kỹ thuật bị fallback toàn văn -> hủy đề xuất thay vì gửi câu chung chung
    if (sanitized.safeText.includes('Đội ngũ kỹ thuật DNSE sẽ kiểm tra')) {
      return { suggestedAnswer: '', kbSources: [], matchedScopeTags, hits: hits.length };
    }

    return {
      suggestedAnswer: sanitized.safeText,
      kbSources,
      matchedScopeTags,
      hits: hits.length
    };
  } catch (err) {
    console.warn('[knowledge-engine] Không thể tổng hợp đề xuất Gemini Flash:', err.message);
    return { suggestedAnswer: '', kbSources: [], matchedScopeTags, hits: hits.length };
  }
}

async function main() {
  const query = process.argv.slice(2).join(' ').trim();
  if (!query) {
    console.error('Cách dùng: node scripts/discord-support/knowledge-engine.js "<câu hỏi>"');
    process.exit(1);
  }
  const cfg = loadSupportConfig();
  const res = await suggestAnswerForQuestion({
    questionText: query,
    dbPath: cfg.dbPath,
    apiKey: cfg.gemini.apiKey,
    model: cfg.gemini.flashModel,
    timeoutMs: cfg.kb.timeoutMs,
    rootDir: cfg.rootDir
  });
  console.log(JSON.stringify(res, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi knowledge-engine:', err.message);
    process.exit(1);
  });
}
