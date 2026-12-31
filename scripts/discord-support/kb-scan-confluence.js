#!/usr/bin/env node
/**
 * kb-scan-confluence.js — Quét Confluence + file đính kèm trong scope
 * (Thông tin giá / Market Data, toàn bộ OpenAPI / API, Performance) -> làm sạch -> nạp KB FTS5.
 *
 * Chạy: node scripts/discord-support/kb-scan-confluence.js
 */

import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import { isBlockedSsrfUrlAsync } from '../lib/projects-config.js';
import { loadSupportConfig } from './config.js';
import { ingestAllKbSources } from './kb-ingest-docs.js';
import { classifyKbScope, decodeHtmlEntities, sanitizeKbText } from './kb-scope.js';
import { getKbStats } from './kb-store.js';

const CORE_TREE_SEEDS = [
  '3517415450', // OpenAPI v2
  '4259020973', // MVP2 - API Interface
  '4243357716', // [PRD] OPENAPI V2 - MVP1: TradingAPI & Market data API
  '4464771105', // API new version (breaking changes)
  '3126394882'  // Market Data
];

const SEARCH_CQL =
  'type = page AND (' +
  'title ~ "openapi" OR title ~ "open api" OR title ~ "ohlc" OR title ~ "nến" OR ' +
  'title ~ "thông tin giá" OR title ~ "bảng giá" OR title ~ "bước giá" OR ' +
  'title ~ "mdds" OR title ~ "market data" OR title ~ "performance" OR title ~ "rate limit"' +
  ')';

const DOC_ATT_RE = /\.(docx|xlsx|pdf|md|txt|json|ya?ml|csv)$/i;
const IMAGE_OR_TMP_RE = /\.(png|jpe?g|gif|svg|webp|drawio|tmp)$/i;

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function createConfluenceRequester(cfg, { httpsImpl = https, ssrfCheck = isBlockedSsrfUrlAsync } = {}) {
  const caPath = path.join(cfg.rootDir, '.n8n-data', 'corporate-ca.pem');
  const caFile = fs.existsSync(caPath) ? fs.readFileSync(caPath, 'utf8') : '';
  const ca = caFile ? [...tls.rootCertificates, caFile] : undefined;
  const baseUrl = (process.env.ATLASSIAN_BASE_URL || '').replace(/\/+$/, '');
  const email = process.env.ATLASSIAN_EMAIL || '';
  const token = process.env.ATLASSIAN_API_TOKEN || '';

  if (!baseUrl || !email || !token || baseUrl.includes('example.atlassian.net') || /^your_.*_here$/i.test(token)) {
    throw new Error('Thiếu ATLASSIAN_BASE_URL / ATLASSIAN_EMAIL / ATLASSIAN_API_TOKEN hợp lệ trong .env');
  }

  const authHeader = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  let parsedBase;
  try {
    parsedBase = new URL(baseUrl);
  } catch (_) {
    throw new Error(`ATLASSIAN_BASE_URL không hợp lệ trong .env: ${baseUrl}`);
  }
  if (parsedBase.protocol !== 'https:') {
    throw new Error(`ATLASSIAN_BASE_URL phải dùng HTTPS trong .env: ${baseUrl}`);
  }
  const baseOrigin = parsedBase.origin;

  async function requestBuffer(urlStr, redirectCount = 0, visited = null) {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (_) {
      throw new Error(`Confluence URL không hợp lệ: ${urlStr}`);
    }
    if (parsed.protocol !== 'https:') {
      throw new Error(`Confluence chỉ hỗ trợ HTTPS: ${urlStr}`);
    }
    const normalizedCurrentUrl = parsed.toString();
    if (await ssrfCheck(normalizedCurrentUrl, { blockPrivateNetworks: true })) {
      throw new Error(`Confluence URL thuộc địa chỉ nội bộ/bị chặn SSRF: ${urlStr}`);
    }
    const seenUrls = visited instanceof Set ? new Set(visited) : new Set();
    seenUrls.add(normalizedCurrentUrl);

    return await new Promise((resolve, reject) => {
      // Chỉ gửi Basic Auth cho origin Confluence; redirect sang S3/CDN không được nhận credential.
      const headers = { Accept: 'application/json' };
      if (parsed.origin === baseOrigin) headers.Authorization = authHeader;

      const req = httpsImpl.request({
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
        ...(ca ? { ca } : {}),
        timeout: 20000
      }, (res) => {
        if (REDIRECT_STATUSES.has(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirectCount >= MAX_REDIRECTS) {
            reject(new Error(`Confluence quá nhiều redirect (>${MAX_REDIRECTS}): ${urlStr}`));
            return;
          }
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, normalizedCurrentUrl).toString();
          } catch (_) {
            reject(new Error(`Confluence redirect location không hợp lệ từ ${urlStr}`));
            return;
          }
          if (seenUrls.has(nextUrl)) {
            reject(new Error(`Confluence phát hiện redirect loop: ${nextUrl}`));
            return;
          }
          const nextVisited = new Set(seenUrls);
          nextVisited.add(nextUrl);
          requestBuffer(nextUrl, redirectCount + 1, nextVisited).then(resolve, reject);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`Confluence HTTP ${res.statusCode}: ${buf.toString('utf8').slice(0, 200)}`));
            return;
          }
          resolve(buf);
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error(`Confluence request timeout: ${urlStr}`));
      });
      req.end();
    });
  }

  async function getJson(apiPath) {
    const buf = await requestBuffer(`${baseUrl}${apiPath}`);
    return JSON.parse(buf.toString('utf8'));
  }

  return { baseUrl, getJson, downloadBinary: requestBuffer };
}

export function confluenceStorageToMarkdown(html) {
  let text = String(html || '');
  // Giữ code block trong macro của Confluence
  text = text.replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>[\s\S]*?<\/ac:structured-macro>/gi, '\n```\n$1\n```\n');
  text = text.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => `\n${'#'.repeat(Number(lvl))} ${inner}\n`);
  text = text.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
    const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    return cells.length ? `| ${cells.join(' | ')} |\n` : '';
  });
  text = text.replace(/<li[^>]*>/gi, '\n- ');
  text = text.replace(/<(?:p|br|div|hr)[^>]*\/?>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = decodeHtmlEntities(text);
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function resolveNextApiPath(nextLink) {
  const raw = String(nextLink || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    const u = new URL(raw);
    return `${u.pathname}${u.search}`;
  }
  if (raw.startsWith('/wiki')) return raw;
  return `/wiki${raw.startsWith('/') ? '' : '/'}${raw}`;
}

async function fetchAllPaginated(client, initialApiPath, maxPages = 5) {
  const all = [];
  let nextPath = initialApiPath;
  for (let pageIdx = 0; pageIdx < maxPages && nextPath; pageIdx += 1) {
    const data = await client.getJson(nextPath);
    const items = Array.isArray(data?.results) ? data.results : [];
    all.push(...items);
    const nextLink = data?._links?.next;
    if (!nextLink || items.length === 0) break;
    nextPath = resolveNextApiPath(nextLink);
  }
  return all;
}

function slugify(str) {
  return String(str || 'page')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'page';
}

export async function scanConfluenceToKb(cfg, { requester } = {}) {
  const client = requester || createConfluenceRequester(cfg);
  const pagesDir = path.join(cfg.kb.docsDir, 'confluence-pages');
  const attDir = path.join(cfg.kb.docsDir, 'confluence-attachments');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(attDir, { recursive: true });

  const candidateIds = new Set(CORE_TREE_SEEDS);
  const spaceKeyCache = new Map();

  // 1. Lấy toàn bộ cây trang con từ các trang trụ cột OpenAPI & Market Data (Confluence API v2, có phân trang)
  for (const seedId of CORE_TREE_SEEDS) {
    try {
      const results = await fetchAllPaginated(client, `/wiki/api/v2/pages/${seedId}/descendants?limit=250`, 10);
      for (const p of results) {
        if (p?.status && p.status !== 'current') continue;
        if (p?.id) candidateIds.add(String(p.id));
      }
    } catch (err) {
      console.warn(`[kb-scan-confluence] Không đọc được descendant của ${seedId}:`, err.message);
    }
  }

  // 2. Mở rộng theo CQL search đúng scope (Giá, OpenAPI, OHLC, Market Data, Performance — có phân trang)
  try {
    const results = await fetchAllPaginated(client, `/wiki/rest/api/search?cql=${encodeURIComponent(SEARCH_CQL)}&limit=100`, 10);
    for (const item of results) {
      const id = item?.content?.id || item?.id;
      if (id) candidateIds.add(String(id));
    }
  } catch (err) {
    console.warn('[kb-scan-confluence] Lỗi CQL search:', err.message);
  }

  const stats = { checked: candidateIds.size, savedPages: 0, skippedScope: 0, downloadedAttachments: 0, errors: 0 };

  for (const pageId of candidateIds) {
    try {
      // Confluence API v2: v1 /wiki/rest/api/content/{id} đã deprecated (HTTP 410 Gone)
      const page = await client.getJson(`/wiki/api/v2/pages/${pageId}?body-format=storage`);
      if (page?.status && page.status !== 'current') {
        stats.skippedScope += 1;
        continue;
      }
      const title = page.title || `Page-${pageId}`;
      const mdBody = sanitizeKbText(confluenceStorageToMarkdown(page.body?.storage?.value || ''));
      let spaceKey = page.spaceId ? spaceKeyCache.get(String(page.spaceId)) : '';
      if (!spaceKey && page.spaceId) {
        try {
          const space = await client.getJson(`/wiki/api/v2/spaces/${encodeURIComponent(page.spaceId)}`);
          spaceKey = String(space?.key || page.spaceId);
        } catch {
          spaceKey = String(page.spaceId);
        }
        spaceKeyCache.set(String(page.spaceId), spaceKey);
      }

      // Chặn các trang ngoài scope hoặc chứa tài khoản test/nội bộ (nhưng riêng trang 3935436803 chứa DNSE_LIGHTSPEED_API_V1_2.docx vẫn quét attachment)
      const scope = classifyKbScope(title, mdBody);
      if (scope.allowed && mdBody.length >= 40) {
        const fileName = `${pageId}-${slugify(title)}.md`;
        const content = `# ${title}\n\n- Space: ${spaceKey || 'N/A'} | Scope: ${scope.scopeTag} | Page ID: ${pageId}\n\n${mdBody}\n`;
        fs.writeFileSync(path.join(pagesDir, fileName), content, 'utf8');
        stats.savedPages += 1;
      } else {
        stats.skippedScope += 1;
      }

      // Kiểm tra & tải file đính kèm tài liệu (bỏ qua ảnh diagram/tmp). Giữ bản version mới nhất theo title.
      const isAllowedForAttachments = scope.allowed || pageId === '3935436803';
      if (!isAllowedForAttachments) continue;

      const attachmentsRaw = await fetchAllPaginated(client, `/wiki/api/v2/pages/${pageId}/attachments?limit=100`, 5);
      const attachmentsByTitle = new Map();
      for (const att of attachmentsRaw) {
        const key = String(att?.title || '');
        if (!key) continue;
        const prev = attachmentsByTitle.get(key);
        const prevVer = Number(prev?.version?.number || 0);
        const curVer = Number(att?.version?.number || 0);
        if (!prev || curVer >= prevVer) attachmentsByTitle.set(key, att);
      }
      for (const att of attachmentsByTitle.values()) {
        const attTitle = String(att.title || '');
        if (!DOC_ATT_RE.test(attTitle) || IMAGE_OR_TMP_RE.test(attTitle)) continue;
        const attScope = classifyKbScope(attTitle, `${title}\n${mdBody.slice(0, 2000)}`);
        if (!attScope.allowed && !scope.allowed && pageId !== '3935436803') continue;

        const downloadPath = att.downloadLink || att._links?.download;
        if (!downloadPath) continue;
        const fullDownloadUrl = downloadPath.startsWith('http')
          ? downloadPath
          : `${client.baseUrl}/wiki${downloadPath.startsWith('/') ? '' : '/'}${downloadPath}`;
        const safeAttName = `${pageId}-${attTitle.replace(/[^\w.\-()]+/g, '_')}`;
        const targetPath = path.join(attDir, safeAttName);
        const bin = await client.downloadBinary(fullDownloadUrl);
        fs.writeFileSync(targetPath, bin);
        stats.downloadedAttachments += 1;
      }
    } catch (err) {
      stats.errors += 1;
      console.warn(`[kb-scan-confluence] Lỗi xử lý page ${pageId}:`, err.message);
    }
  }

  const ingest = await ingestAllKbSources(cfg);
  const kbStats = getKbStats(cfg.dbPath);
  return { confluence: stats, ingest, kbStats };
}

async function main() {
  const cfg = loadSupportConfig();
  const result = await scanConfluenceToKb(cfg);
  console.log(JSON.stringify(result, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi scan Confluence KB:', err.message);
    process.exit(1);
  });
}
