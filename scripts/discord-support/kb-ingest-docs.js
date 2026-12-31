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
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSupportConfig } from './config.js';
import { classifyKbScope, sanitizeKbText } from './kb-scope.js';
import { getKbStats, pruneKbDocuments, upsertKbDocument } from './kb-store.js';
import { callLlm, isLocalAiConfigured, isUsableKey, resolveGeminiCandidates } from './llm-client.js';

const REPO_KNOWLEDGE_FILES = [
  { relPath: 'references/securities/05-market-data-mdds.md', title: 'Dữ liệu thị trường Real-time (MDDS / KRX)' },
  { relPath: 'references/securities/01-market-structure.md', title: 'Cấu trúc thị trường & Sàn HOSE/HNX/UPCOM' },
  { relPath: 'references/securities/02-sessions-and-orders.md', title: 'Phiên Giao Dịch, Cờ Phiên & Lệnh Đặt' },
  { relPath: 'references/securities/03-order-lifecycle-and-ors.md', title: 'Vòng Đời Lệnh, Trạng Thái & Lệnh Điều Kiện' },
  { relPath: 'references/securities/04-volatility-and-halts.md', title: 'Biên độ giá & Tạm ngừng giao dịch (Halt)' },
  { relPath: 'references/securities/06-traditional-margin.md', title: 'Sức Mua & Ký Quỹ Truyền Thống Theo Tiểu Khoản' },
  { relPath: 'references/securities/07-deal-based-margin.md', title: 'Hệ Thống Quản Trị Vị Thế Ký Quỹ Theo Deal' },
  { relPath: 'references/securities-domain-rules.md', title: 'Quy tắc nghiệp vụ Chứng khoán & Giá' },
  { relPath: 'references/timescale-schema.md', title: 'TimescaleDB Schema Hub (MDDS KRX — 118 bảng, lineage 73 bảng)' },
  { relPath: 'references/timescale/01-client-models-v2-v3.md', title: 'MDDS Client Models V2/V3 (TimescaleDB)' },
  { relPath: 'references/timescale/02-exchange-raw-mdds-fix.md', title: 'MDDS Exchange Raw — FIX Realtime (30 MsgType)' },
  { relPath: 'references/timescale/03-exchange-raw-sftp-eod.md', title: 'MDDS Exchange Raw — SFTP EOD (spec v1.6)' },
  { relPath: 'plugins/qa/skills/qa-auto-design/references/sdk-map.json', title: 'OpenAPI & MarketData Python SDK Map' },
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
  return execFileSync('python3', ['-c', pyScript, filePath], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
}

async function extractPdfViaLlm(filePath, geminiCfg, rootDir, localAi = null) {
  const cachePath = `${filePath}.extracted.txt`;
  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath, 'utf8');
  }
  const hasLocal = isLocalAiConfigured(localAi);
  const hasGemini = isUsableKey(geminiCfg?.apiKey);
  if (!hasLocal && !hasGemini) return '';
  const stat = fs.statSync(filePath);
  if (stat.size > 12 * 1024 * 1024) return '';

  const base64 = fs.readFileSync(filePath).toString('base64');
  try {
    const res = await callLlm({
      prompt: 'Trích xuất toàn bộ nội dung chữ, bảng biểu, API endpoints, thông số performance từ file PDF này sang Markdown tiếng Việt/Anh nguyên gốc. Không tóm tắt mất thông số.',
      documentParts: [{ mimeType: 'application/pdf', data: base64 }],
      localAi,
      gemini: hasGemini
        ? { apiKey: geminiCfg.apiKey, models: resolveGeminiCandidates(geminiCfg.flashModel) }
        : null,
      maxOutputTokens: 4096,
      temperature: 0,
      timeoutMs: 45000,
      rootDir
    });
    const extracted = String(res?.text || '');
    if (extracted.trim()) {
      fs.writeFileSync(cachePath, extracted, 'utf8');
    }
    return extracted;
  } catch (err) {
    console.warn(`[kb-ingest] Không trích xuất được PDF ${path.basename(filePath)}:`, err.message);
    return '';
  }
}

export async function extractDocumentText(filePath, { geminiCfg, rootDir, localAi = null } = {}) {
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
      const txt = execFileSync('pdftotext', [filePath, '-'], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
      if (txt.trim()) fs.writeFileSync(cachePath, txt, 'utf8');
      return txt;
    } catch {
      if (process.platform === 'darwin') {
        try {
          const swiftCode = 'import Foundation\nimport PDFKit\nlet u = URL(fileURLWithPath: CommandLine.arguments[1])\nif let d = PDFDocument(url: u), let s = d.string { print(s) }';
          const txt = execFileSync('swift', ['-e', swiftCode, filePath], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
          if (txt.trim()) fs.writeFileSync(cachePath, txt, 'utf8');
          return txt;
        } catch (err) {
          console.warn(`[kb-ingest] PDFKit lỗi ${path.basename(filePath)}:`, err.message);
        }
      }
      if (String(process.env.DISCORD_KB_ALLOW_GEMINI_PDF || '').toLowerCase() !== 'true') {
        console.warn(`[kb-ingest] Bỏ qua PDF chưa trích xuất cục bộ (đặt DISCORD_KB_ALLOW_GEMINI_PDF=true nếu cho phép gửi PDF lên AI local/Gemini): ${path.basename(filePath)}`);
        return '';
      }
      try {
        return await extractPdfViaLlm(filePath, geminiCfg, rootDir, localAi);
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
  const summary = { ingested: 0, skippedUnchanged: 0, skippedOutOfScope: 0, failed: 0, prunedDocs: 0, details: [] };
  const keepByType = new Map();
  const markKept = (sourceType, sourceId) => {
    if (!keepByType.has(sourceType)) keepByType.set(sourceType, new Set());
    keepByType.get(sourceType).add(String(sourceId));
  };

  async function processFile({ absPath, sourceType, sourceId, title, sourceUrl = '', folderPath = '' }) {
    if (!fs.existsSync(absPath)) return;
    if (absPath.endsWith('.extracted.txt')) return;
    if (/(?:initCash|totalCash|bonus\.csv|Config_mo_ta|TestCase_a_o_ha_n|TCB_Acclink|\.cer\.txt|APPENDIX_A\.9|eUAT_Test_plan|tài khoản test)/i.test(title)) {
      summary.skippedOutOfScope += 1;
      return;
    }

    const raw = await extractDocumentText(absPath, { geminiCfg: cfg.gemini, rootDir: cfg.rootDir, localAi: cfg.localAi });
    const cleaned = sanitizeKbText(raw);
    if (!cleaned.trim()) {
      summary.skippedOutOfScope += 1;
      return;
    }

    const scope = classifyKbScope(title, cleaned, { folderPath, sourceType });

    if (!scope.allowed) {
      summary.skippedOutOfScope += 1;
      return;
    }

    markKept(sourceType, sourceId);
    const chunks = chunkText(cleaned, 1000, 150);
    const res = upsertKbDocument(cfg.dbPath, {
      sourceType,
      sourceId,
      title,
      sourceUrl,
      scopeTag: scope.scopeTag,
      scopeTags: scope.scopeTags,
      docLayer: scope.docLayer,
      chunks
    });

    if (res.skipped) {
      summary.skippedUnchanged += 1;
    } else {
      summary.ingested += 1;
      summary.details.push({
        sourceType,
        sourceId,
        title,
        scopeTags: scope.scopeTags,
        docLayer: scope.docLayer,
        chunks: res.chunkCount
      });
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

  // 2. Scan config/kb/docs/ (bao gồm tài liệu Confluence, attachments & thư mục local theo loại tri thức)
  const atlassianBase = (process.env.ATLASSIAN_BASE_URL || '').replace(/\/+$/, '');
  const hasConfluenceBase = Boolean(atlassianBase && !atlassianBase.includes('example.atlassian.net'));
  const kbFiles = listFilesRecursive(cfg.kb.docsDir);
  for (const absPath of kbFiles) {
    if (absPath.endsWith('.extracted.txt')) continue;
    const rel = path.relative(cfg.kb.docsDir, absPath);
    const isConfluencePage = rel.startsWith(`confluence-pages${path.sep}`);
    const isConfluenceAtt = rel.startsWith(`confluence-attachments${path.sep}`);
    const isDnseOfficial = rel.startsWith(`dnse-official-docs${path.sep}`);
    const sourceType = isConfluencePage
      ? 'confluence-page'
      : isConfluenceAtt
        ? 'confluence-attachment'
        : isDnseOfficial
          ? 'dnse-official-docs'
          : 'local-doc';

    const fileNameWithExt = path.basename(absPath);
    const baseName = path.basename(absPath, path.extname(absPath));
    const pageIdMatch = fileNameWithExt.match(/^(\d+)-(.+)$/);
    const confluencePageId = (isConfluencePage || isConfluenceAtt) && pageIdMatch ? pageIdMatch[1] : '';

    let title = isConfluenceAtt && pageIdMatch ? pageIdMatch[2] : baseName;
    let officialSourceUrl = '';
    if (path.extname(absPath).toLowerCase() === '.md') {
      const headLines = fs.readFileSync(absPath, 'utf8').split('\n').slice(0, 8);
      const firstLine = headLines[0] || '';
      if (firstLine.startsWith('# ')) title = firstLine.slice(2).trim();
      if (isDnseOfficial) {
        const sourceMatch = headLines.join('\n').match(/^- Source:\s*(https?:\/\/\S+)/m);
        if (sourceMatch) officialSourceUrl = sourceMatch[1];
      }
    }

    const sourceUrl = confluencePageId && hasConfluenceBase
      ? `${atlassianBase}/wiki/pages/viewpage.action?pageId=${confluencePageId}`
      : (officialSourceUrl || rel);

    await processFile({
      absPath,
      sourceType,
      sourceId: rel,
      title,
      sourceUrl,
      folderPath: path.dirname(rel)
    });
  }

  const keepObj = Object.fromEntries([...keepByType.entries()].map(([type, set]) => [type, [...set]]));
  const pruneRes = pruneKbDocuments(cfg.dbPath, keepObj);
  summary.prunedDocs = pruneRes.removed;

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
