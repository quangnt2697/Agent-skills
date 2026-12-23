#!/usr/bin/env node
/**
 * kb-synthesize-templates.js — Tự động tổng hợp mẫu đề xuất trả lời định kỳ (mặc định 1 tuần/lần)
 * từ các cặp Q&A mới trong `kb_qa` và nạp thẳng vào bảng `kb_templates` (không cần bước duyệt Slack).
 *
 * Chạy tay:
 *   node scripts/discord-support/kb-synthesize-templates.js
 *   node scripts/discord-support/kb-synthesize-templates.js --days 7
 *   node scripts/discord-support/kb-synthesize-templates.js --all
 */

import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { getKbStats, getSyncState, listKbTemplates, listRecentKbQa, searchKb, setKbTemplateEnabled, setSyncState, upsertKbTemplate } from './kb-store.js';
import { callGeminiFlash } from './knowledge-engine.js';
import { isLocalAiConfigured, isUsableKey } from './llm-client.js';
import { sanitizeCustomerMessage } from './safety-guard.js';

const VALID_SCOPES = new Set(['performance-sla', 'openapi-trading', 'market-data', 'account-auth', 'general']);

function slugifyTemplateKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function extractJsonArrayFromLlm(rawText = '') {
  return extractJsonPayloadFromLlm(rawText).templates;
}

export function extractJsonPayloadFromLlm(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart && (objStart < cleaned.indexOf('[') || cleaned.indexOf('[') === -1)) {
    try {
      const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
      if (parsed && !Array.isArray(parsed)) {
        return {
          templates: Array.isArray(parsed.templates) ? parsed.templates : (Array.isArray(parsed.updates) ? parsed.updates : []),
          disableKeys: Array.isArray(parsed.disable_keys)
            ? parsed.disable_keys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
            : []
        };
      }
    } catch { /* fallback array parse */ }
  }
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return { templates: [], disableKeys: [] };
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return { templates: Array.isArray(parsed) ? parsed : [], disableKeys: [] };
  } catch {
    return { templates: [], disableKeys: [] };
  }
}

const OFFICIAL_DOC_TOPICS = [
  'xác thực X-Signature API key Date nonce',
  'rate limit giới hạn request quota',
  'bảng mã lỗi error code OA-400 OA-401 OA-429',
  'OHLC dữ liệu lịch sử nến',
  'market data websocket quote stream realtime',
  'đặt lệnh sửa lệnh hủy lệnh trading order',
  'sandbox đăng ký tài khoản',
  'trading token OTP Handoff',
  'phái sinh margin vị thế ký quỹ',
  'changelog API thay đổi'
];

export function collectOfficialKnowledgeContext(dbPath, { maxChunks = 16 } = {}) {
  const allowedTypes = new Set(['dnse-official-docs', 'confluence-page', 'local-doc', 'agent-skills-repo', 'confluence-attachment']);
  const seen = new Set();
  const chunks = [];
  for (const topic of OFFICIAL_DOC_TOPICS) {
    const hits = searchKb(dbPath, topic, { limit: 4 });
    let addedForTopic = 0;
    for (const h of hits) {
      if (h.kind !== 'doc' || h.docLayer !== 'official_spec' || !allowedTypes.has(h.sourceType)) continue;
      if (seen.has(h.uniqueKey)) continue;
      seen.add(h.uniqueKey);
      chunks.push({ title: h.title, sourceType: h.sourceType, scopeTag: h.scopeTag, content: String(h.content || '').slice(0, 1100) });
      addedForTopic += 1;
      if (addedForTopic >= 2 || chunks.length >= maxChunks) break;
    }
    if (chunks.length >= maxChunks) break;
  }
  return chunks;
}

export async function synthesizeWeeklyTemplates(cfg, deps = {}) {
  const dbPath = cfg.dbPath;
  const apiKey = deps.apiKey ?? cfg.gemini?.apiKey ?? '';
  const model = deps.model ?? cfg.gemini?.flashModel ?? 'gemini-flash-lite-latest';
  const localAi = deps.localAi ?? cfg.localAi ?? null;
  const rebuild = Boolean(deps.rebuild);
  const includeDocs = deps.includeDocs !== false;
  const timeoutMs = Number(deps.timeoutMs ?? (rebuild ? 60000 : Math.max(cfg.kb?.timeoutMs || 7000, 15000)));
  const minQaCount = Number(deps.minQaCount ?? 2);
  const maxQaInput = Number(deps.maxQaInput ?? (rebuild ? 40 : 30));
  const useAll = Boolean(deps.all);
  const daysBack = Number(deps.days ?? (rebuild ? 30 : 7));
  const llmCall = deps.callGeminiFlash || callGeminiFlash;

  const validLocal = isLocalAiConfigured(localAi);
  const validApiKey = isUsableKey(apiKey);
  if (!validLocal && !validApiKey && !deps.callGeminiFlash) {
    return { skipped: true, reason: 'missing_llm_config', savedTemplates: 0, rejectedTemplates: 0 };
  }

  let sinceIso = '';
  if (!useAll) {
    const prevRun = getSyncState(dbPath, 'weekly_template_last_run_at');
    if (deps.days !== undefined || rebuild) {
      sinceIso = new Date(Date.now() - daysBack * 24 * 3600 * 1000).toISOString();
    } else if (prevRun) {
      sinceIso = prevRun;
    } else {
      sinceIso = new Date(Date.now() - daysBack * 24 * 3600 * 1000).toISOString();
    }
  }

  const recentQa = listRecentKbQa(dbPath, { sinceIso, limit: maxQaInput });
  if (recentQa.length < minQaCount) {
    return {
      skipped: true,
      reason: 'insufficient_new_qa',
      scannedQa: recentQa.length,
      savedTemplates: 0,
      rejectedTemplates: 0
    };
  }

  const existingTemplates = listKbTemplates(dbPath, { onlyEnabled: true });
  const existingSummary = existingTemplates.length > 0
    ? existingTemplates.map((t) => `- ${t.templateKey} (${t.scopeTag}): ${t.title}`).join('\n')
    : '(Chưa có mẫu nào)';

  const qaBlock = recentQa
    .map((q, idx) => [
      `[Q&A #${idx + 1} | scope=${q.scopeTag}]`,
      `Khách hỏi: ${String(q.question || '').slice(0, 400)}`,
      `Staff DNSE trả lời: ${String(q.answer || '').slice(0, 600)}`
    ].join('\n'))
    .join('\n\n---\n\n');

  const docChunks = includeDocs ? collectOfficialKnowledgeContext(dbPath) : [];
  const docsBlock = docChunks
    .map((c, idx) => `[Tài liệu ${idx + 1}: ${c.title} | nguồn=${c.sourceType} | scope=${c.scopeTag}]\n${c.content}`)
    .join('\n\n---\n\n');

  const prompt = [
    'Bạn là kỹ sư tri thức của hệ thống hỗ trợ khách hàng DNSE Developers (OpenAPI, Market Data, Account/Auth, Performance).',
    'NHIỆM VỤ: Phân tích danh sách Q&A thực tế và TÀI LIỆU CHÍNH THỨC bên dưới, tổng hợp thành các MẪU ĐỀ XUẤT TRẢ LỜI CHUẨN (Reply Templates) có thể tái sử dụng cho các câu hỏi tương tự trong tương lai.',
    'QUY TẮC BẮT BUỘC:',
    '1. TÀI LIỆU CHÍNH THỨC (developers.dnse.com.vn, đặc tả Confluence) là chuẩn ưu tiên; Q&A chỉ bổ sung ngữ cảnh thực tế. Nếu Q&A mâu thuẫn tài liệu chính thức, theo tài liệu chính thức. KHÔNG tự bịa thông số, URL hay chính sách.',
    '2. Nếu trùng chủ đề với mẫu đã có trong danh sách MẪU HIỆN CÓ, dùng lại đúng `template_key` đó để cập nhật tốt hơn thay vì tạo trùng.',
    '3. Bỏ qua các câu hỏi quá riêng lẻ (chỉ gắn với 1 tài khoản cụ thể) hoặc thiếu câu trả lời rõ ràng.',
    '4. Tuyệt đối KHÔNG đưa thông tin nhạy cảm, URL nội bộ/UAT, token, số tài khoản cụ thể của khách, hay tên cá nhân vào mẫu trả lời.',
    '5. Mỗi `reply_template` viết bằng tiếng Việt tự nhiên, lịch sự (mở đầu "Chào bạn,"), ngắn gọn 3-8 dòng, giữ nguyên tên mã lỗi/endpoint tiếng Anh.',
    rebuild
      ? '6. Chế độ REBUILD: tổng hợp lại bộ mẫu (tối đa 10 mẫu, mỗi reply 3-6 dòng thật ngắn gọn) phủ các chủ đề chính OpenAPI/Market Data/Auth/Performance. Gộp các mẫu trùng/chồng chéo thành 1 mẫu canonical, liệt kê các key cũ thừa vào `disable_keys`. Trả về DUY NHẤT 1 JSON object hợp lệ dạng: {"disable_keys":["key-cu"],"templates":[...]} (không markdown), mỗi template theo schema:'
      : '6. Chỉ trả về DUY NHẤT một JSON array hợp lệ (tối đa 8 mẫu, hoặc `[]` nếu không có mẫu mới đáng lưu), đúng schema:',
    '[{"template_key":"slug-khong-dau","title":"Tên ngắn gọn","scope_tag":"openapi-trading|market-data|account-auth|performance-sla|general","trigger_keywords":["tu khoa 1","tu khoa 2","tu khoa 3"],"required_fields":["thông tin cần hỏi lại KH nếu có"],"reply_template":"Chào bạn, ..."}]',
    '',
    `MẪU HIỆN CÓ:\n${existingSummary}`,
    ...(docsBlock ? ['', `TÀI LIỆU CHÍNH THỨC THAM KHẢO (${docChunks.length} đoạn):\n${docsBlock}`] : []),
    '',
    `DANH SÁCH Q&A MỚI (${recentQa.length} mục):\n${qaBlock}`
  ].join('\n');

  const rawResponse = await llmCall({
    apiKey,
    model,
    prompt,
    timeoutMs,
    rootDir: cfg.rootDir,
    fetchImpl: deps.fetchImpl,
    localAi,
    maxOutputTokens: rebuild ? 4096 : 2048,
    temperature: 0.1
  });

  const payload = extractJsonPayloadFromLlm(rawResponse);
  const candidates = payload.templates;
  let savedTemplates = 0;
  let rejectedTemplates = 0;
  const savedKeys = [];
  const disabledKeys = [];

  for (const item of candidates) {
    if (!item || typeof item !== 'object') {
      rejectedTemplates += 1;
      continue;
    }
    const templateKey = slugifyTemplateKey(item.template_key || item.templateKey || item.title);
    const title = String(item.title || '').trim();
    const rawScope = String(item.scope_tag || item.scopeTag || 'general').trim();
    const scopeTag = VALID_SCOPES.has(rawScope) ? rawScope : 'general';
    const triggerKeywords = Array.isArray(item.trigger_keywords || item.triggerKeywords)
      ? (item.trigger_keywords || item.triggerKeywords).map((k) => String(k || '').trim()).filter((k) => k.length >= 2)
      : [];
    const requiredFields = Array.isArray(item.required_fields || item.requiredFields)
      ? (item.required_fields || item.requiredFields).map((f) => String(f || '').trim()).filter(Boolean)
      : [];
    const rawReply = String(item.reply_template || item.replyTemplate || '').trim();

    if (!templateKey || !title || triggerKeywords.length < 2 || rawReply.length < 25) {
      rejectedTemplates += 1;
      continue;
    }

    const safe = sanitizeCustomerMessage(rawReply, { fallbackOnTechnicalError: true });
    if (safe.hadBlockedContent || safe.redactedCount > 0 || safe.safeText.includes('Đội ngũ kỹ thuật DNSE sẽ kiểm tra')) {
      rejectedTemplates += 1;
      continue;
    }

    const res = upsertKbTemplate(dbPath, {
      templateKey,
      title,
      scopeTag,
      triggerKeywords,
      requiredFields,
      replyTemplate: safe.safeText,
      sourceQaCount: recentQa.length,
      sourceType: 'auto_weekly',
      enabled: true
    });
    if (!res.skipped) {
      savedTemplates += 1;
      savedKeys.push(templateKey);
    }
  }

  for (const key of payload.disableKeys) {
    if (savedKeys.includes(key)) continue;
    const dis = setKbTemplateEnabled(dbPath, key, false);
    if (dis.changed > 0) disabledKeys.push(key);
  }

  setSyncState(dbPath, 'weekly_template_last_run_at', new Date().toISOString());

  return {
    skipped: false,
    scannedQa: recentQa.length,
    scannedDocs: docChunks.length,
    savedTemplates,
    rejectedTemplates,
    savedKeys,
    disabledKeys,
    ...(candidates.length === 0 ? { rawPreview: String(rawResponse || '').slice(0, 1500) } : {}),
    kbStats: getKbStats(dbPath)
  };
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const rebuild = args.includes('--rebuild');
  const includeDocs = args.includes('--include-docs') || !args.includes('--no-docs');
  const daysIdx = args.indexOf('--days');
  const days = daysIdx >= 0 && args[daysIdx + 1] ? Number(args[daysIdx + 1]) : undefined;

  const cfg = loadSupportConfig();
  const res = await synthesizeWeeklyTemplates(cfg, { all, rebuild, includeDocs, days });
  console.log(JSON.stringify(res, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi tổng hợp mẫu đề xuất trả lời:', err.message);
    process.exit(1);
  });
}
