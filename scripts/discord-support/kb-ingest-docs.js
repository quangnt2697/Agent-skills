#!/usr/bin/env node
/**
 * kb-ingest-docs.js — Quét tri thức trong dự án `agent-skills` và `config/kb/docs/`
 * (hỗ trợ .md, .txt, .json, .yaml, .csv, .docx, .xlsx, .pdf), lọc scope Giá/OpenAPI/Performance,
 * làm sạch thông tin nhạy cảm và đánh chỉ mục vào SQLite FTS5.
 *
 * Chạy: node scripts/discord-support/kb-ingest-docs.js
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { classifyKbScope, sanitizeKbText } from './kb-scope.js';
import { getKbStats, upsertKbDocument } from './kb-store.js';

const REPO_KNOWLEDGE_FILES = [
  { relPath: 'references/securities/05-market-data-mdds.md', title: 'Dữ liệu thị trường Real-time (MDDS / KRX)' },
  { relPath: 'references/securities/01-market-structure.md', title: 'Cấu trúc thị trường & Sàn HOSE/HNX/UPCOM' },
  { relPath: 'references/securities/04-volatility-and-halts.md', title: 'Biên độ giá & Tạm ngừng giao dịch (Halt)' },
  { relPath: 'references/securities-domain-rules.md', title: 'Quy tắc nghiệp vụ Chứng khoán & Giá' },
  { relPath: 'plugins/qa/skills/qa-auto-design/references/sdk-map.json', title: 'OpenAPI & MarketData Python SDK Map' },
  { relPath: 'workspace/issues/G3PTP-15771/spec/final.md', title: 'Hướng dẫn OpenAPI Sandbox (G3PTP-15771)' },
  { relPath: 'workspace/issues/G3PTP-17734/spec/final.md', title: 'Rà soát dữ liệu giá OHLC Cơ sở / Index / Phái sinh (G3PTP-17734)' }
];

const SUPPORTED_EXTS = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.csv', '.docx', '.xlsx', '.pdf']);

export function chunkText(text, maxLen = 1000, overlap = 150) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxLen);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > start + Math.floor(maxLen * 0.5)) end = nl;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function extractOfficeXmlText(filePath) {
  const pyScript = `
import sys, zipfile, xml.etree.ElementTree as ET
p = sys.argv[1]
ext = p.lower().rsplit('.', 1)[-1]
with zipfile.ZipFile(p, 'r') as z:
    if ext == 'docx':
        xml_data = z.read('word/document.xml')
        root = ET.fromstring(xml_data)
        lines = []
        for para in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p'):
            texts = [t.text for t in para.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t') if t.text]
            if texts:
                lines.append(''.join(texts))
        print('\\n'.join(lines))
    elif ext == 'xlsx':
        shared = []
        if 'xl/sharedStrings.xml' in z.namelist():
            sroot = ET.fromstring(z.read('xl/sharedStrings.xml'))
            for si in sroot.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si'):
                shared.append(''.join(t.text or '' for t in si.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t')))
        sheets = sorted([n for n in z.namelist() if n.startswith('xl/worksheets/sheet') and n.endswith('.xml')])
        out = []
        for sname in sheets:
            out.append(f'=== {sname} ===')
            sroot = ET.fromstring(z.read(sname))
            for row in sroot.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}row'):
                vals = []
                for c in row.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}c'):
                    t = c.attrib.get('t')
                    v_el = c.find('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}v')
                    if v_el is None or v_el.text is None:
                        continue
                    val = shared[int(v_el.text)] if t == 's' and v_el.text.isdigit() and int(v_el.text) < len(shared) else v_el.text
                    vals.append(str(val).strip())
                if any(vals):
                    out.append(' | '.join(vals))
        print('\\n'.join(out))
`;
  return execFileSync('python3', ['-c', pyScript, filePath], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024 });
}

async function extractPdfViaGemini(filePath, geminiCfg, rootDir) {
  const cachePath = `${filePath}.extracted.txt`;
  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath, 'utf8');
  }
  if (!geminiCfg?.apiKey || /^your_.*_here$/i.test(geminiCfg.apiKey)) return '';
  const stat = fs.statSync(filePath);
  if (stat.size > 12 * 1024 * 1024) return '';

  const base64 = fs.readFileSync(filePath).toString('base64');
  const model = geminiCfg.flashModel || 'gemini-2.5-flash';
  const urlStr = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiCfg.apiKey)}`;
  const caPath = rootDir ? path.join(rootDir, '.n8n-data', 'corporate-ca.pem') : '';
  const ca = caPath && fs.existsSync(caPath)
    ? [...tls.rootCertificates, fs.readFileSync(caPath, 'utf8')]
    : undefined;
  const payload = JSON.stringify({
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'application/pdf', data: base64 } },
        { text: 'Trích xuất toàn bộ nội dung chữ, bảng biểu, API endpoints, thông số performance từ file PDF này sang Markdown tiếng Việt/Anh nguyên gốc. Không tóm tắt mất thông số.' }
      ]
    }],
    generationConfig: { temperature: 0 }
  });

  const data = await new Promise((resolve, reject) => {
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
      timeout: 45000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`Gemini PDF HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
          return;
        }
        try { resolve(JSON.parse(text)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Gemini PDF timeout')));
    req.write(payload);
    req.end();
  });

  const extracted = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
  if (extracted.trim()) {
    fs.writeFileSync(cachePath, extracted, 'utf8');
  }
  return extracted;
}

export async function extractDocumentText(filePath, { geminiCfg, rootDir } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) return '';
  if (filePath.endsWith('.extracted.txt')) return '';

  if (ext === '.docx' || ext === '.xlsx') {
    try {
      return extractOfficeXmlText(filePath);
    } catch (err) {
      console.warn(`[kb-ingest] Không đọc được file Office ${path.basename(filePath)}:`, err.message);
      return '';
    }
  }

  if (ext === '.pdf') {
    const cachePath = `${filePath}.extracted.txt`;
    if (fs.existsSync(cachePath)) {
      return fs.readFileSync(cachePath, 'utf8');
    }
    try {
      const txt = execFileSync('pdftotext', [filePath, '-'], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024 });
      if (txt.trim()) fs.writeFileSync(cachePath, txt, 'utf8');
      return txt;
    } catch {
      if (process.platform === 'darwin') {
        try {
          const swiftCode = 'import Foundation\nimport PDFKit\nlet u = URL(fileURLWithPath: CommandLine.arguments[1])\nif let d = PDFDocument(url: u), let s = d.string { print(s) }';
          const txt = execFileSync('swift', ['-e', swiftCode, filePath], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024 });
          if (txt.trim()) fs.writeFileSync(cachePath, txt, 'utf8');
          return txt;
        } catch (err) {
          console.warn(`[kb-ingest] PDFKit lỗi ${path.basename(filePath)}:`, err.message);
        }
      }
      try {
        return await extractPdfViaGemini(filePath, geminiCfg, rootDir);
      } catch (err) {
        console.warn(`[kb-ingest] Bỏ qua PDF ${path.basename(filePath)}:`, err.message);
        return '';
      }
    }
  }

  return fs.readFileSync(filePath, 'utf8');
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else if (entry.isFile() && SUPPORTED_EXTS.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

export async function ingestAllKbSources(cfg) {
  const summary = { ingested: 0, skippedUnchanged: 0, skippedOutOfScope: 0, failed: 0, details: [] };

  async function processFile({ absPath, sourceType, sourceId, title, sourceUrl = '', forceScopeTag = '' }) {
    if (!fs.existsSync(absPath)) return;
    if (absPath.endsWith('.extracted.txt')) return;
    const preScope = classifyKbScope(title);
    if (!preScope.allowed && forceScopeTag === '') {
      // Nếu file bị blacklist theo tên/tiêu đề thì bỏ qua ngay trước khi parse PDF/Office nặng
      if (/(?:initCash|totalCash|bonus\.csv|Config_mo_ta|TestCase_a_o_ha_n|TCB_Acclink|\.cer\.txt|APPENDIX_A\.9|eUAT_Test_plan|tài khoản test)/i.test(title)) {
        summary.skippedOutOfScope += 1;
        return;
      }
    }
    const raw = await extractDocumentText(absPath, { geminiCfg: cfg.gemini, rootDir: cfg.rootDir });
    const cleaned = sanitizeKbText(raw);
    if (!cleaned.trim()) {
      summary.skippedOutOfScope += 1;
      return;
    }

    const scope = forceScopeTag
      ? { allowed: true, scopeTag: forceScopeTag }
      : classifyKbScope(title, cleaned);

    if (!scope.allowed) {
      summary.skippedOutOfScope += 1;
      return;
    }

    const chunks = chunkText(cleaned, 1000, 150);
    const res = upsertKbDocument(cfg.dbPath, {
      sourceType,
      sourceId,
      title,
      sourceUrl,
      scopeTag: scope.scopeTag,
      chunks
    });

    if (res.skipped) {
      summary.skippedUnchanged += 1;
    } else {
      summary.ingested += 1;
      summary.details.push({ sourceType, sourceId, title, scopeTag: scope.scopeTag, chunks: res.chunkCount });
    }
  }

  // 1. Scan tri thức trong dự án agent-skills trước
  for (const item of REPO_KNOWLEDGE_FILES) {
    const absPath = path.join(cfg.rootDir, item.relPath);
    await processFile({
      absPath,
      sourceType: 'agent-skills-repo',
      sourceId: item.relPath,
      title: item.title,
      sourceUrl: item.relPath
    });
  }

  // 2. Scan config/kb/docs/ (bao gồm tài liệu Confluence & attachments đã tải về)
  const atlassianBase = (process.env.ATLASSIAN_BASE_URL || '').replace(/\/+$/, '');
  const hasConfluenceBase = Boolean(atlassianBase && !atlassianBase.includes('example.atlassian.net'));
  const kbFiles = listFilesRecursive(cfg.kb.docsDir);
  for (const absPath of kbFiles) {
    if (absPath.endsWith('.extracted.txt')) continue;
    const rel = path.relative(cfg.kb.docsDir, absPath);
    const isConfluencePage = rel.startsWith(`confluence-pages${path.sep}`);
    const isConfluenceAtt = rel.startsWith(`confluence-attachments${path.sep}`);
    const sourceType = isConfluencePage
      ? 'confluence-page'
      : isConfluenceAtt
        ? 'confluence-attachment'
        : 'local-doc';

    const fileNameWithExt = path.basename(absPath);
    const baseName = path.basename(absPath, path.extname(absPath));
    const pageIdMatch = fileNameWithExt.match(/^(\d+)-(.+)$/);
    const confluencePageId = (isConfluencePage || isConfluenceAtt) && pageIdMatch ? pageIdMatch[1] : '';

    let title = isConfluenceAtt && pageIdMatch ? pageIdMatch[2] : baseName;
    if (isConfluencePage && path.extname(absPath).toLowerCase() === '.md') {
      const firstLine = fs.readFileSync(absPath, 'utf8').split('\n')[0] || '';
      if (firstLine.startsWith('# ')) title = firstLine.slice(2).trim();
    }

    const sourceUrl = confluencePageId && hasConfluenceBase
      ? `${atlassianBase}/wiki/pages/viewpage.action?pageId=${confluencePageId}`
      : rel;

    await processFile({
      absPath,
      sourceType,
      sourceId: rel,
      title,
      sourceUrl,
      forceScopeTag: (isConfluencePage || isConfluenceAtt) ? classifyKbScope(title).scopeTag || 'openapi' : ''
    });
  }

  return summary;
}

async function main() {
  const cfg = loadSupportConfig();
  const res = await ingestAllKbSources(cfg);
  const stats = getKbStats(cfg.dbPath);
  console.log(JSON.stringify({ ingest: res, kbStats: stats }, null, 2));
}

const isCli = process.argv[1] && new URL(import.meta.url).pathname === pathToFileURL(process.argv[1]).pathname;
if (isCli) {
  main().catch((err) => {
    console.error('❌ Lỗi ingest KB:', err.message);
    process.exit(1);
  });
}
