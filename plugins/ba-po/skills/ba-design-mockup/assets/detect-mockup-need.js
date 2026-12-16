#!/usr/bin/env node

/**
 * Mockup Need Auto-Detector (`detect-mockup-need.js`)
 *
 * Tự động phân tích ngữ cảnh Jira issue (summary, description, labels, components,
 * attachments, URLs) để quyết định xem task có CẦN thiết kế UI Mockup hay không:
 * - REQUIRED:         Bắt buộc tìm Design System & dựng mockup Prod-Twin
 * - OPTIONAL_CONFIRM: Vùng biên/mơ hồ — trình Gate 1 cho user xác nhận (Mockup hoặc Skip N/A)
 * - NOT_NEEDED:       Thuần Backend/API/Data/Infra/Tracking-only/Refactor — bỏ qua mockup (N/A)
 *
 * Đồng thời nhận diện luôn `targetPlatform`, `targetApp` và các nguồn Design System
 * tiềm năng (`figmaUrls`, `liveUrls`) để truyền thẳng sang `resolve-design-system.js`.
 *
 * Usage:
 *   node detect-mockup-need.js --issue <issueKey> [--output <path>] [--override REQUIRED|NOT_NEEDED]
 *   node detect-mockup-need.js --summary "..." --description "..." [--output <path>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STRONG_UI_PATTERNS = [
  { id: 'ui_explicit', weight: 5, re: /\b(?:mockup|wireframe|prototype|ui\/ux|giao\s+diện|thiết\s+kế\s+màn\s+hình|thiết\s+kế\s+ui)\b/i },
  { id: 'screen_layout', weight: 4, re: /\b(?:màn\s+hình|layout|trang\s+tra\s+cứu|trang\s+quản\s+lý|dashboard|sidebar|navbar|topbar|breadcrumb|header|footer)\b/i },
  { id: 'ui_components', weight: 4, re: /\b(?:modal|popup|pop-up|dialog|drawer|bottom\s*sheet|dropdown|combobox|datepicker|date\s*picker|tab\b|tabs\b|nút\s+bấm|button|checkbox|radio|switch|toggle|badge|tag\s+trạng\s+thái|banner|toast|tooltip|accordion|stepper)\b/i },
  { id: 'table_form', weight: 4, re: /\b(?:cột\s+bảng|bảng\s+danh\s+sách|table|column|bộ\s+lọc|filter|form\s+(?:nhập|tìm\s+kiếm|đăng\s+ký|đặt\s+lệnh)|ô\s+nhập|input\s+field|phân\s+trang|pagination|biểu\s+đồ|chart)\b/i },
  { id: 'visual_action', weight: 3, re: /\b(?:hiển\s+thị\s+(?:thêm|mới|cột|nút|thẻ|cảnh\s+báo|trạng\s+thái|popup|modal|danh\s+sách|biểu\s+đồ)|bổ\s+sung\s+(?:cột|nút|bộ\s+lọc|trường|tab|màn\s+hình)|ẩn\/hiện|chuyển\s+đổi\s+giao\s+diện|dark\s*mode|light\s*mode|responsive)\b/i }
];

const PLATFORM_UI_PATTERNS = [
  { id: 'platform_web', platform: 'WEB', re: /\[(?:WEB|FE|FRONTEND|UI|DADMIN|ADMIN|PORTAL)\]/i },
  { id: 'platform_app', platform: 'APP', re: /\[(?:APP|MOBILE|IOS|ANDROID|FLUTTER)\]/i }
];

const HARD_NON_UI_PATTERNS = [
  { id: 'backend_tag', weight: 6, re: /\[(?:BE|BACKEND|API|DATA|DB|INFRA|DEVOPS|WORKER|JOB|CRON|KAFKA|SDK|GW|GATEWAY)\]/i },
  { id: 'backend_tech', weight: 5, re: /\b(?:rest\s*api|graphql|grpc|websocket|kafka|consumer|producer|cron\s*job|batch\s*job|migration|schema|timescaledb|postgres|postgresql|redis|etl|microservice|openapi\s*spec|webhook|sdk\s+python|rate\s*limit|database\s+index|reconcil)/i },
  { id: 'tracking_only', weight: 6, re: /\b(?:snowplow|iglu|tracking\s+event|gắn\s+tracking|theo\s+dõi\s+thao\s+tác|lấy\s+dữ\s+liệu\s+thao\s+tác|io_encapital_|analytics\s+event|firebase\s+event)\b/i },
  { id: 'non_visual_eng', weight: 4, re: /\b(?:refactor|nâng\s+cấp\s+(?:thư\s+viện|version|dependency)|memory\s+leak|security\s+audit|penetration|logging|monitoring|alerting|ci\/cd|docker|kubernetes|unit\s+test|automation\s+test)\b/i }
];

const LIGHTWEIGHT_TEXT_ONLY_PATTERNS = [
  { id: 'copywriting_only', weight: 2, re: /\b(?:đổi\s+text|sửa\s+câu\s+chữ|sửa\s+chính\s+tả|typo|copywriting|đổi\s+nhãn\s+text|cập\s+nhật\s+nội\s+dung\s+thông\s+báo)\b/i }
];

const APP_DETECTORS = [
  { app: 'dadmin', platform: 'WEB', re: /\b(?:dadmin|dnse\s*admin|backoffice|admin\s+portal|partners\/zalopay|quản\s+trị\s+viên|qlgd)\b/i },
  { app: 'dnse-trading', platform: 'WEB', re: /\b(?:entrade\s*x|dnse-trading|banggia\.dnse|trading\.dnse|đặt\s+lệnh\s+web|bảng\s+giá|sổ\s+lệnh\s+web)\b/i },
  { app: 'arrow-app', platform: 'APP', re: /\b(?:arrow-app|arrow\s+app|entrade\s*x\s+app|mobile\s+app|flutter|ios|android|\[app\]|\[mobile\])\b/i },
  { app: 'openapi-dashboard', platform: 'WEB', re: /\b(?:openapi-dashboard|openapi\s+dashboard|emqx\s+dashboard)\b/i },
  { app: 'dnse-id', platform: 'WEB', re: /\b(?:dnse-id|ekyc\s+web|mở\s+tài\s+khoản\s+web)\b/i }
];

const FIGMA_URL_RE = /https?:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board)\/[^\s)"'<>]+/gi;
const GENERIC_URL_RE = /https?:\/\/[^\s)"'<>]+/gi;
const NON_LIVE_HOST_RE = /(?:atlassian\.net|jira\.|confluence\.|gitlab\.|github\.com|figma\.com|slack\.com|discord\.com|docs\.google\.com|drive\.google\.com|youtube\.com|loom\.com)/i;

function normalizeText(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(normalizeText).join(' ');
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function extractUrls(text) {
  const figmaUrls = [...new Set((text.match(FIGMA_URL_RE) || []).map(u => u.replace(/[.,;]+$/, '')))];
  const allUrls = [...new Set((text.match(GENERIC_URL_RE) || []).map(u => u.replace(/[.,;]+$/, '')))];
  const liveUrls = allUrls.filter(u => !NON_LIVE_HOST_RE.test(u));
  return { figmaUrls, liveUrls };
}

export function detectMockupNeed(input = {}) {
  const summary = normalizeText(input.summary);
  const description = normalizeText(input.description);
  const labels = Array.isArray(input.labels) ? input.labels.map(String) : (input.labels ? String(input.labels).split(',').map(s => s.trim()) : []);
  const components = Array.isArray(input.components) ? input.components.map(c => typeof c === 'string' ? c : (c?.name || '')) : [];
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  const comments = normalizeText(input.comments);
  const extraUrls = Array.isArray(input.urls) ? input.urls.join(' ') : normalizeText(input.urls);

  const combinedText = [summary, description, labels.join(' '), components.join(' '), comments, extraUrls]
    .filter(Boolean)
    .join('\n');

  const { figmaUrls, liveUrls } = extractUrls(combinedText);
  const imageAttachments = attachments
    .map(a => (typeof a === 'string' ? a : (a?.filename || a?.name || '')))
    .filter(name => /\.(png|jpe?g|webp|gif|svg)$/i.test(name));

  // 1. Nhận diện Platform & Target App
  const detectedPlatforms = new Set();
  for (const p of PLATFORM_UI_PATTERNS) {
    if (p.re.test(summary) || p.re.test(labels.join(' ')) || p.re.test(components.join(' '))) {
      detectedPlatforms.add(p.platform);
    }
  }
  let targetApp = 'unknown';
  for (const det of APP_DETECTORS) {
    if (det.re.test(combinedText)) {
      targetApp = det.app;
      detectedPlatforms.add(det.platform);
      break;
    }
  }
  if (liveUrls.some(u => /dadmin/i.test(u))) {
    targetApp = 'dadmin';
    detectedPlatforms.add('WEB');
  } else if (liveUrls.some(u => /banggia|trading|entrade/i.test(u))) {
    targetApp = 'dnse-trading';
    detectedPlatforms.add('WEB');
  }

  let targetPlatform = 'UNKNOWN';
  if (detectedPlatforms.has('WEB') && detectedPlatforms.has('APP')) targetPlatform = 'WEB_AND_APP';
  else if (detectedPlatforms.has('WEB')) targetPlatform = 'WEB';
  else if (detectedPlatforms.has('APP')) targetPlatform = 'APP';

  // 2. Chấm điểm tín hiệu UI vs Non-UI
  let uiScore = 0;
  let nonUiScore = 0;
  const matchedUiSignals = [];
  const matchedNonUiSignals = [];

  for (const rule of STRONG_UI_PATTERNS) {
    const m = combinedText.match(rule.re);
    if (m) {
      uiScore += rule.weight;
      matchedUiSignals.push({ id: rule.id, weight: rule.weight, match: m[0] });
    }
  }

  if (detectedPlatforms.size > 0) {
    uiScore += 2;
    matchedUiSignals.push({ id: 'platform_detected', weight: 2, match: targetPlatform });
  }
  if (figmaUrls.length > 0) {
    uiScore += 5;
    matchedUiSignals.push({ id: 'figma_link', weight: 5, match: figmaUrls[0] });
  }
  if (imageAttachments.length > 0) {
    uiScore += 3;
    matchedUiSignals.push({ id: 'image_attachment', weight: 3, match: imageAttachments[0] });
  }

  for (const rule of HARD_NON_UI_PATTERNS) {
    const m = combinedText.match(rule.re);
    if (m) {
      nonUiScore += rule.weight;
      matchedNonUiSignals.push({ id: rule.id, weight: rule.weight, match: m[0] });
    }
  }

  let isCopywritingOnly = false;
  for (const rule of LIGHTWEIGHT_TEXT_ONLY_PATTERNS) {
    const m = combinedText.match(rule.re);
    if (m) {
      nonUiScore += rule.weight;
      matchedNonUiSignals.push({ id: rule.id, weight: rule.weight, match: m[0] });
      isCopywritingOnly = true;
    }
  }

  const strongUiCount = matchedUiSignals.filter(s => s.weight >= 3).length;
  const hasTrackingOnly = matchedNonUiSignals.some(s => s.id === 'tracking_only') && strongUiCount === 0;
  const hasBackendTag = matchedNonUiSignals.some(s => s.id === 'backend_tag');

  // 3. Kết luận decision + reasons
  let decision = 'NOT_NEEDED';
  const reasons = [];

  const overrideNorm = String(input.userOverride || '').toUpperCase().trim();
  if (overrideNorm === 'REQUIRED' || overrideNorm === 'NOT_NEEDED') {
    decision = overrideNorm;
    reasons.push(`User override trực tiếp tại Gate 1: ${overrideNorm}`);
  } else if (hasTrackingOnly) {
    decision = 'NOT_NEEDED';
    reasons.push('Task thuần Tracking (Snowplow/Iglu) và không có yêu cầu thay đổi giao diện trực quan.');
  } else if (figmaUrls.length > 0) {
    decision = 'REQUIRED';
    reasons.push(`Có link Figma đính kèm (${figmaUrls.length}) cần bám sát thiết kế.`);
  } else if (strongUiCount >= 2 || (uiScore >= 6 && uiScore > nonUiScore)) {
    decision = 'REQUIRED';
    reasons.push(`Phát hiện ${strongUiCount} tín hiệu thay đổi UI rõ ràng (uiScore=${uiScore} > nonUiScore=${nonUiScore}).`);
  } else if (hasBackendTag && strongUiCount === 0) {
    decision = 'NOT_NEEDED';
    targetPlatform = targetPlatform === 'UNKNOWN' ? 'BACKEND' : targetPlatform;
    reasons.push('Task mang tag Backend/API/Data/Infra và không phát hiện thay đổi UI.');
  } else if (nonUiScore >= 5 && strongUiCount === 0) {
    decision = 'NOT_NEEDED';
    targetPlatform = targetPlatform === 'UNKNOWN' ? 'BACKEND' : targetPlatform;
    reasons.push(`Tín hiệu phi-UI áp đảo (nonUiScore=${nonUiScore}, strongUiCount=0).`);
  } else if (isCopywritingOnly && strongUiCount <= 1) {
    decision = 'OPTIONAL_CONFIRM';
    reasons.push('Có vẻ chỉ điều chỉnh nội dung text/nhãn nhẹ — cần xác nhận tại Gate 1 xem có cần dựng mockup không.');
  } else if (uiScore > 0) {
    decision = 'OPTIONAL_CONFIRM';
    reasons.push(`Tín hiệu UI chưa đủ áp đảo (uiScore=${uiScore}, nonUiScore=${nonUiScore}) — cần user xác nhận tại Gate 1.`);
  } else {
    decision = 'NOT_NEEDED';
    targetPlatform = targetPlatform === 'UNKNOWN' ? 'BACKEND' : targetPlatform;
    reasons.push('Không phát hiện tín hiệu thay đổi giao diện người dùng.');
  }

  // 4. Đề xuất thứ tự nguồn Design System phù hợp
  const recommendedDesignSystemChain = [];
  if (figmaUrls.length > 0) recommendedDesignSystemChain.push('figma');
  if (liveUrls.length > 0 || targetApp === 'dadmin') recommendedDesignSystemChain.push('live-dom');
  if (['dnse-trading', 'arrow-app', 'openapi-dashboard', 'dnse-id'].includes(targetApp) || targetPlatform === 'WEB' || targetPlatform === 'APP') {
    recommendedDesignSystemChain.push('local-codebase');
  }
  if (recommendedDesignSystemChain.length === 0 && decision !== 'NOT_NEEDED') {
    recommendedDesignSystemChain.push('figma', 'live-dom', 'local-codebase');
  }

  return {
    issueKey: input.issueKey || '',
    decision,
    requiresMockup: decision === 'REQUIRED',
    needsGate1Confirmation: decision === 'OPTIONAL_CONFIRM',
    userOverride: overrideNorm || null,
    targetPlatform,
    targetApp,
    scores: {
      uiScore,
      nonUiScore,
      strongUiCount
    },
    signals: {
      ui: matchedUiSignals,
      nonUi: matchedNonUiSignals
    },
    detectedSources: {
      figmaUrls,
      liveUrls,
      imageAttachments
    },
    recommendedDesignSystemChain,
    reasons,
    evaluatedAt: new Date().toISOString()
  };
}

function loadIssueContextFromWorkspace(issueKey, cwd = process.cwd()) {
  const issueDir = path.resolve(cwd, 'workspace', 'issues', issueKey);
  const jiraJsonPath = path.join(issueDir, 'source', 'jira-issue.json');
  const metaJsonPath = path.join(issueDir, 'source', 'metadata.json');
  const ctx = { issueKey, summary: '', description: '', labels: [], components: [], attachments: [], comments: '' };

  if (fs.existsSync(jiraJsonPath)) {
    try {
      const j = JSON.parse(fs.readFileSync(jiraJsonPath, 'utf8'));
      const fields = j.fields || j;
      ctx.summary = fields.summary || j.summary || '';
      ctx.description = typeof fields.description === 'string'
        ? fields.description
        : JSON.stringify(fields.description || j.descriptionMarkdown || j.descriptionText || '');
      ctx.labels = fields.labels || j.labels || [];
      ctx.components = fields.components || j.components || [];
      ctx.attachments = fields.attachment || j.attachments || [];
      ctx.comments = j.comments || fields.comment || '';
    } catch (_) {}
  }

  if (fs.existsSync(metaJsonPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(metaJsonPath, 'utf8'));
      if (!ctx.summary && m.summary) ctx.summary = m.summary;
      if (m.task_type && !ctx.summary.includes(`[${m.task_type}]`)) {
        ctx.labels = [...ctx.labels, m.task_type];
      }
      if (Array.isArray(m.references)) {
        for (const r of m.references) {
          if (r.filename) ctx.attachments.push(r.filename);
          if (r.url) ctx.description += `\n${r.url}`;
        }
      }
    } catch (_) {}
  }

  return ctx;
}

// CLI Execution
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let issueKey = '';
  let summary = '';
  let description = '';
  let labels = '';
  let urls = '';
  let outputPath = '';
  let userOverride = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--issue' && args[i + 1]) issueKey = args[++i].toUpperCase().trim();
    else if (args[i] === '--summary' && args[i + 1]) summary = args[++i];
    else if (args[i] === '--description' && args[i + 1]) description = args[++i];
    else if (args[i] === '--labels' && args[i + 1]) labels = args[++i];
    else if (args[i] === '--urls' && args[i + 1]) urls = args[++i];
    else if (args[i] === '--output' && args[i + 1]) outputPath = path.resolve(args[++i]);
    else if (args[i] === '--override' && args[i + 1]) userOverride = args[++i];
  }

  let input = { issueKey, summary, description, labels, urls, userOverride };
  if (issueKey) {
    const wsCtx = loadIssueContextFromWorkspace(issueKey);
    input = {
      ...wsCtx,
      summary: summary || wsCtx.summary,
      description: description ? `${wsCtx.description}\n${description}` : wsCtx.description,
      labels: labels ? [...wsCtx.labels, ...labels.split(',').map(s => s.trim())] : wsCtx.labels,
      urls,
      userOverride
    };
    if (!outputPath) {
      outputPath = path.resolve(process.cwd(), 'workspace', 'issues', issueKey, 'spec', 'mockup-decision.json');
    }
  }

  const result = detectMockupNeed(input);

  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), 'utf8');
  }

  console.log(JSON.stringify({ ...result, outputPath: outputPath || null }, null, 2));
  process.exit(0);
}
