/**
 * llm-client.js — Bộ gọi LLM thống nhất cho Discord Support Bot.
 *
 * Thứ tự ưu tiên mặc định:
 *   1. AI local của công ty (Anthropic Messages API tương thích: POST {baseUrl}/v1/messages, Bearer token)
 *   2. Gemini (Google Generative Language API) làm FALLBACK khi local lỗi/timeout/không trả text
 *
 * Hỗ trợ text, ảnh (`imageParts`) và tài liệu PDF (`documentParts`) cho cả 2 provider.
 * Không phụ thuộc thư viện ngoài; dùng `https`/`http` với CA nội bộ
 * (`.discord-data/corporate-ca.pem` hoặc `.n8n-data/corporate-ca.pem`) để gọi endpoint nội bộ.
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';

export const DEFAULT_LOCAL_MODEL = 'deepseek-v4.1-flash-uncensored';
export const DEFAULT_GEMINI_FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-flash-latest'];

export function isUsableKey(raw) {
  const s = String(raw || '').trim();
  return Boolean(s && !/^your_.*_here$/i.test(s));
}

export function isLocalAiConfigured(localAi) {
  if (!localAi || localAi.enabled === false) return false;
  return Boolean(String(localAi.baseUrl || '').trim() && isUsableKey(localAi.apiKey));
}

export function resolveGeminiCandidates(primaryModel) {
  const clean = String(primaryModel || '').trim();
  // gemini-2.5-flash đã ngừng phục vụ và gemini-3.8-flash thường trả 503 -> ưu tiên flash-lite-latest ổn định & nhanh nhất
  const isUnstablePrimary = !clean || clean === 'gemini-2.5-flash' || clean === 'gemini-3.8-flash';
  const ordered = isUnstablePrimary
    ? DEFAULT_GEMINI_FALLBACK_MODELS
    : [clean, ...DEFAULT_GEMINI_FALLBACK_MODELS];
  return [...new Set(ordered)];
}

function loadCaBundle(rootDir) {
  if (!rootDir) return undefined;
  const candidates = [
    path.join(rootDir, '.discord-data', 'corporate-ca.pem'),
    path.join(rootDir, '.n8n-data', 'corporate-ca.pem')
  ];
  const extra = [];
  for (const file of candidates) {
    if (fs.existsSync(file)) extra.push(fs.readFileSync(file, 'utf8'));
  }
  if (extra.length === 0) return undefined;
  return [...tls.rootCertificates, ...extra];
}

function requestJsonViaNode(urlStr, { method = 'POST', headers = {}, bodyObj = null, timeoutMs = 10000, rootDir = '' } = {}) {
  const payload = bodyObj === null || bodyObj === undefined ? '' : JSON.stringify(bodyObj);
  const ca = loadCaBundle(rootDir);
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers: {
        ...headers,
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
      },
      ...(ca ? { ca } : {}),
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
          return;
        }
        try {
          resolve(text ? JSON.parse(text) : {});
        } catch (err) {
          reject(new Error(`Phản hồi LLM không phải JSON: ${err.message}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('LLM request timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function requestJson(urlStr, { method = 'POST', headers = {}, bodyObj = null, timeoutMs = 10000, rootDir = '', fetchImpl = null } = {}) {
  if (typeof fetchImpl === 'function') {
    const res = await fetchImpl(urlStr, {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      ...(bodyObj !== null && bodyObj !== undefined ? { body: JSON.stringify(bodyObj) } : {})
    });
    if (!res || res.ok === false) {
      const status = res?.status || 'unknown';
      throw new Error(`HTTP ${status}`);
    }
    return typeof res.json === 'function' ? await res.json() : res;
  }
  return await requestJsonViaNode(urlStr, { method, headers, bodyObj, timeoutMs, rootDir });
}

export function extractTextFromLlmResponse(data) {
  if (!data) return '';
  // Anthropic Messages API: content[] có thể gồm block `thinking` + block `text`
  if (Array.isArray(data.content)) {
    return data.content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim();
  }
  // Gemini Generative Language API
  if (Array.isArray(data.candidates)) {
    return data.candidates[0]?.content?.parts?.map((p) => p?.text || '').join('').trim() || '';
  }
  return '';
}

function buildLocalMessagesEndpoint(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Thiếu LOCAL_AI_BASE_URL');
  return /\/v1$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
}

async function callLocalAnthropic({
  localAi,
  prompt,
  imageParts = [],
  documentParts = [],
  maxOutputTokens = 700,
  temperature = 0.1,
  timeoutMs = 7000,
  rootDir = '',
  fetchImpl = null
} = {}) {
  const endpoint = buildLocalMessagesEndpoint(localAi.baseUrl);
  const blocks = [];
  for (const img of imageParts) {
    if (!img?.data) continue;
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: img.mimeType || 'image/png', data: img.data }
    });
  }
  for (const doc of documentParts) {
    if (!doc?.data) continue;
    blocks.push({
      type: 'document',
      source: { type: 'base64', media_type: doc.mimeType || 'application/pdf', data: doc.data }
    });
  }
  blocks.push({ type: 'text', text: String(prompt || '') });

  // Model local có block `thinking` chiếm token trong max_tokens -> cấp dư ngân sách để chắc chắn có block text
  const askedTokens = Number(maxOutputTokens) || 700;
  const localMaxTokens = Math.min(16384, Math.max(1200, askedTokens * 4));

  const data = await requestJson(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${localAi.apiKey}`,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json'
    },
    bodyObj: {
      model: String(localAi.model || DEFAULT_LOCAL_MODEL).trim() || DEFAULT_LOCAL_MODEL,
      max_tokens: localMaxTokens,
      temperature,
      messages: [{ role: 'user', content: blocks }]
    },
    timeoutMs,
    rootDir,
    fetchImpl
  });

  const text = extractTextFromLlmResponse(data);
  if (!text) {
    throw new Error('Local AI không trả về nội dung text (có thể thinking chiếm hết max_tokens)');
  }
  return text;
}

async function callGeminiModels({
  apiKey,
  models = DEFAULT_GEMINI_FALLBACK_MODELS,
  prompt,
  imageParts = [],
  documentParts = [],
  maxOutputTokens = 700,
  temperature = 0.1,
  timeoutMs = 7000,
  rootDir = '',
  fetchImpl = null,
  responseMimeType = ''
} = {}) {
  const candidates = [...new Set((Array.isArray(models) && models.length > 0 ? models : DEFAULT_GEMINI_FALLBACK_MODELS)
    .map((m) => String(m || '').trim())
    .filter(Boolean))];
  const parts = [];
  for (const img of imageParts) {
    if (!img?.data) continue;
    parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.data } });
  }
  for (const doc of documentParts) {
    if (!doc?.data) continue;
    parts.push({ inlineData: { mimeType: doc.mimeType || 'application/pdf', data: doc.data } });
  }
  parts.push({ text: String(prompt || '') });

  const generationConfig = {
    temperature,
    ...(Number(maxOutputTokens) > 0 ? { maxOutputTokens: Number(maxOutputTokens) } : {}),
    ...(responseMimeType ? { responseMimeType } : {})
  };
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig
  };

  let lastErr = null;
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const data = await requestJson(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        bodyObj: body,
        timeoutMs: Number(timeoutMs) || 15000,
        rootDir,
        fetchImpl
      });
      const text = extractTextFromLlmResponse(data);
      if (text) return { text, model };
      lastErr = new Error(`Gemini model ${model} trả về rỗng`);
    } catch (err) {
      lastErr = err;
      // Chỉ fallback sang model kế tiếp nếu lỗi model/tải/timeout, dừng nếu sai key (401/403)
      if (/HTTP 40[13]/.test(String(err?.message || ''))) throw err;
    }
  }
  if (lastErr) throw lastErr;
  return { text: '', model: candidates[0] || '' };
}

/**
 * Gọi LLM theo thứ tự: AI local (chính) -> Gemini (fallback).
 * @returns {Promise<{text: string, provider: 'local'|'gemini', model: string, attempts: Array<{provider: string, error: string}>}>}
 */
export async function callLlm({
  prompt = '',
  imageParts = [],
  documentParts = [],
  localAi = null,
  gemini = null,
  maxOutputTokens = 700,
  temperature = 0.1,
  timeoutMs = 7000,
  rootDir = '',
  fetchImpl = null,
  responseMimeType = ''
} = {}) {
  const attempts = [];

  if (isLocalAiConfigured(localAi)) {
    try {
      const text = await callLocalAnthropic({
        localAi,
        prompt,
        imageParts,
        documentParts,
        maxOutputTokens,
        temperature,
        timeoutMs,
        rootDir,
        fetchImpl
      });
      return { text, provider: 'local', model: String(localAi.model || DEFAULT_LOCAL_MODEL), attempts };
    } catch (err) {
      attempts.push({ provider: 'local', error: err.message });
    }
  }

  if (gemini && isUsableKey(gemini.apiKey)) {
    const models = Array.isArray(gemini.models) && gemini.models.length > 0
      ? gemini.models
      : resolveGeminiCandidates(gemini.model);
    try {
      const res = await callGeminiModels({
        apiKey: gemini.apiKey,
        models,
        prompt,
        imageParts,
        documentParts,
        maxOutputTokens,
        temperature,
        timeoutMs,
        rootDir,
        fetchImpl,
        responseMimeType
      });
      if (res.text) {
        return { text: res.text, provider: 'gemini', model: res.model, attempts };
      }
      attempts.push({ provider: 'gemini', error: 'Gemini trả về rỗng' });
    } catch (err) {
      attempts.push({ provider: 'gemini', error: err.message });
    }
  }

  if (attempts.length > 0) {
    const err = new Error(`Tất cả LLM thất bại: ${attempts.map((a) => `${a.provider}: ${a.error}`).join('; ')}`);
    err.attempts = attempts;
    throw err;
  }
  throw new Error('Chưa cấu hình AI local hoặc Gemini API key');
}

export async function callLocalForTest(args) {
  return await callLocalAnthropic(args);
}
