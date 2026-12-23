#!/usr/bin/env node
/**
 * kb-scan-dnse-docs.js — Cào tài liệu hướng dẫn chính thức DNSE OpenAPI
 * (https://developers.dnse.com.vn/ — Docusaurus sitemap) và lưu thành Markdown
 * trong `config/kb/docs/dnse-official-docs/` để `kb-ingest-docs.js` nạp vào KB FTS5.
 *
 * Chạy: node scripts/discord-support/kb-scan-dnse-docs.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { decodeHtmlEntities, sanitizeKbText } from './kb-scope.js';
import { ingestAllKbSources } from './kb-ingest-docs.js';
import { getKbStats } from './kb-store.js';

const DOCS_BASE = 'https://developers.dnse.com.vn';
const SITEMAP_URL = `${DOCS_BASE}/sitemap.xml`;
const USER_AGENT = 'DNSE-Discord-Support-Bot/1.0 (+kb-scan)';

function slugFromPath(urlPath) {
  return String(urlPath || '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'index';
}

export function extractArticleHtml(html) {
  const m = String(html || '').match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  return m ? m[1] : '';
}

/**
 * Chuyển HTML bài viết Docusaurus sang Markdown đơn giản, giữ heading / code block / bảng / list.
 */
export function dnseDocsHtmlToMarkdown(articleHtml) {
  let h = String(articleHtml || '');
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  // Giữ code block trước khi strip thẻ
  h = h.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const raw = inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    return `\n\`\`\`\n${decodeHtmlEntities(raw).replace(/\n{3,}/g, '\n\n').trim()}\n\`\`\`\n`;
  });
  // Bảng -> pipe rows
  h = h.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
    const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)]
      .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    return cells.length ? `\n| ${cells.join(' | ')} |\n` : '';
  });
  h = h.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
    const text = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return text ? `\n${'#'.repeat(Number(lvl))} ${text}\n` : '';
  });
  h = h.replace(/<li[^>]*>/gi, '\n- ');
  h = h.replace(/<(?:p|br|div|hr|section|article)[^>]*\/?>/gi, '\n');
  h = h.replace(/<[^>]+>/g, '');
  h = decodeHtmlEntities(h);
  h = h
    .replace(/^Trên trang này[\s\S]*?Copy page\s*/i, '')
    .replace(/^(#\s+.+?)\s+Copy page\s*$/gm, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return h;
}

function cleanTitleText(raw) {
  return decodeHtmlEntities(String(raw || ''))
    .replace(/\s*\|[\s|]*$/g, '')
    .replace(/\s*Copy page\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitle(html, markdown, fallbackSlug) {
  const h1 = markdown.match(/^#\s+(.+)$/m);
  const fromH1 = h1 ? cleanTitleText(h1[1]) : '';
  if (fromH1) return fromH1;
  const titleTag = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleTag) {
    const fromTag = cleanTitleText(titleTag[1].replace(/\s*\|\s*DNSE OpenAPI\s*$/i, ''));
    if (fromTag) return fromTag;
  }
  return fallbackSlug;
}

export function listIndexableDocUrls(sitemapXml) {
  const urls = [...String(sitemapXml || '').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());
  return urls.filter((u) => {
    let p;
    try { p = new URL(u).pathname; } catch { return false; }
    if (p.startsWith('/docs/')) return true;
    if (p === '/changelog/') return true;
    if (/^\/changelog\/\d{4}-\d{2}-\d{2}\/$/.test(p)) return true;
    return false;
  });
}

async function fetchText(url, { timeoutMs = 20000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xml;q=0.9,*/*;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

export async function scanDnseOfficialDocs(cfg, { fetchImpl = null, delayMs = 120 } = {}) {
  const get = fetchImpl || fetchText;
  const outDir = path.join(cfg.kb.docsDir, 'dnse-official-docs');
  fs.mkdirSync(outDir, { recursive: true });

  const stats = { sitemapUrls: 0, savedPages: 0, skippedEmpty: 0, errors: 0 };

  const sitemapXml = await get(SITEMAP_URL);
  const urls = listIndexableDocUrls(sitemapXml);
  stats.sitemapUrls = urls.length;

  for (const url of urls) {
    try {
      const html = await get(url);
      const articleHtml = extractArticleHtml(html);
      if (!articleHtml) {
        stats.skippedEmpty += 1;
        continue;
      }
      const urlPath = new URL(url).pathname;
      const slug = slugFromPath(urlPath);
      const rawMd = dnseDocsHtmlToMarkdown(articleHtml);
      const cleaned = sanitizeKbText(rawMd);
      if (!cleaned || cleaned.length < 80) {
        stats.skippedEmpty += 1;
        continue;
      }
      const title = extractTitle(html, rawMd, slug);
      const fileName = `${slug}.md`;
      const content = `# ${title}\n\n- Source: ${url}\n- Path: ${urlPath}\n\n${cleaned}\n`;
      fs.writeFileSync(path.join(outDir, fileName), content, 'utf8');
      stats.savedPages += 1;
    } catch (err) {
      stats.errors += 1;
      console.warn(`[kb-scan-dnse-docs] Lỗi ${url}:`, err.message);
    }
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  }

  const ingest = await ingestAllKbSources(cfg);
  const kbStats = getKbStats(cfg.dbPath);
  return { dnseDocs: stats, ingest, kbStats };
}

async function main() {
  const cfg = loadSupportConfig();
  const res = await scanDnseOfficialDocs(cfg);
  console.log(JSON.stringify({
    dnseDocs: res.dnseDocs,
    ingest: {
      ingested: res.ingest.ingested,
      skippedUnchanged: res.ingest.skippedUnchanged,
      skippedOutOfScope: res.ingest.skippedOutOfScope,
      prunedDocs: res.ingest.prunedDocs,
      failed: res.ingest.failed
    },
    kbStats: res.kbStats
  }, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi scan DNSE official docs:', err.message);
    process.exit(1);
  });
}
