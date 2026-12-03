#!/usr/bin/env node
/**
 * code-outline.js — Structural Code Outline Extractor (Zero-Dependency)
 *
 * Lấy cảm hứng từ `smart-explore` của claude-mem:
 * Thay vì đọc nguyên file 1,000+ dòng gây tràn context, trích xuất cấu trúc symbol
 * kèm lineStart..lineEnd, signature đầy đủ, decorator/fixture và docstring dòng đầu
 * cho Python (.py), TypeScript/JavaScript (.ts/.tsx/.js/.mjs/.cjs) và Go (.go).
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function findIndentBlockEnd(lines, startIdx, baseIndent) {
  let endIdx = startIdx;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= baseIndent) break;
    endIdx = i;
  }
  return endIdx + 1; // 1-based inclusive
}

function findBraceBlockEnd(lines, startIdx) {
  let depth = 0;
  let seenOpen = false;
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    for (let j = 0; j < line.length; j++) {
      if (line[j] === '{') { depth++; seenOpen = true; }
      else if (line[j] === '}') {
        depth--;
        if (seenOpen && depth <= 0) return i + 1;
      }
    }
  }
  return Math.min(lines.length, startIdx + 1);
}

function extractPythonOutline(text) {
  const lines = text.split(/\r?\n/);
  const symbols = [];
  let pendingDecorators = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith('@')) {
      pendingDecorators.push(trimmed);
      continue;
    }

    const m = raw.match(/^(\s*)(async\s+)?(def|class)\s+([A-Za-z_]\w*)(.*)$/);
    if (m) {
      const indent = m[1].length;
      const isAsync = Boolean(m[2]);
      const rawKind = m[3];
      const name = m[4];
      const sigRest = m[5].replace(/:\s*$/, '').trim();
      const isFixture = pendingDecorators.some((d) => d.includes('fixture'));
      const kind = rawKind === 'class' ? 'class' : (isFixture ? 'fixture' : (indent > 0 ? 'method' : 'function'));
      const lineEnd = findIndentBlockEnd(lines, i, indent);

      // Lấy dòng docstring đầu tiên nếu có
      let doc = '';
      for (let k = i + 1; k < Math.min(i + 4, lines.length); k++) {
        const dt = lines[k].trim();
        if (!dt) continue;
        const dm = dt.match(/^(?:"""|''')(.+?)(?:"""|''')?$/);
        if (dm) doc = dm[1].trim().slice(0, 120);
        else if (dt === '"""' || dt === "'''") {
          doc = (lines[k + 1] || '').trim().slice(0, 120);
        }
        break;
      }

      symbols.push({
        kind,
        name,
        signature: `${isAsync ? 'async ' : ''}${rawKind} ${name}${sigRest}`.slice(0, 160),
        decorators: pendingDecorators.slice(0, 5),
        lineStart: i + 1,
        lineEnd,
        doc
      });
      pendingDecorators = [];
      continue;
    }

    if (trimmed && !trimmed.startsWith('#')) {
      pendingDecorators = [];
    }
  }
  return symbols;
}

function extractJsTsOutline(text) {
  const lines = text.split(/\r?\n/);
  const symbols = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    let m;
    let kind = '';
    let name = '';

    if ((m = raw.match(/^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/))) {
      kind = 'class'; name = m[1];
    } else if ((m = raw.match(/^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/))) {
      kind = raw.includes('interface') ? 'interface' : 'type'; name = m[1];
    } else if ((m = raw.match(/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/))) {
      kind = 'function'; name = m[1];
    } else if ((m = raw.match(/^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/))) {
      kind = 'function'; name = m[1];
    }

    if (!kind) continue;
    let doc = '';
    if (i > 0) {
      for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
        const prev = lines[k].trim();
        if (prev.startsWith('* ') && !prev.startsWith('* @')) {
          doc = prev.slice(2).trim().slice(0, 120);
          break;
        }
        if (prev.startsWith('//')) {
          doc = prev.replace(/^\/\/\s*/, '').trim().slice(0, 120);
          break;
        }
        if (prev && !prev.startsWith('/*') && !prev.startsWith('*/') && !prev.startsWith('*')) break;
      }
    }

    symbols.push({
      kind,
      name,
      signature: raw.trim().replace(/\s*\{\s*$/, '').slice(0, 160),
      decorators: [],
      lineStart: i + 1,
      lineEnd: findBraceBlockEnd(lines, i),
      doc
    });
  }
  return symbols;
}

function extractGoOutline(text) {
  const lines = text.split(/\r?\n/);
  const symbols = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    let m;
    if ((m = raw.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(/))) {
      symbols.push({
        kind: raw.startsWith('func (') ? 'method' : 'function',
        name: m[1],
        signature: raw.trim().replace(/\s*\{\s*$/, '').slice(0, 160),
        decorators: [],
        lineStart: i + 1,
        lineEnd: findBraceBlockEnd(lines, i),
        doc: i > 0 && lines[i - 1].trim().startsWith('//') ? lines[i - 1].trim().slice(2).trim().slice(0, 120) : ''
      });
    } else if ((m = raw.match(/^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/))) {
      symbols.push({
        kind: m[2],
        name: m[1],
        signature: raw.trim().replace(/\s*\{\s*$/, '').slice(0, 160),
        decorators: [],
        lineStart: i + 1,
        lineEnd: findBraceBlockEnd(lines, i),
        doc: i > 0 && lines[i - 1].trim().startsWith('//') ? lines[i - 1].trim().slice(2).trim().slice(0, 120) : ''
      });
    }
  }
  return symbols;
}

export function extractCodeOutline(filePath, content = null) {
  const text = content !== null ? content : fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.py') return extractPythonOutline(text);
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) return extractJsTsOutline(text);
  if (ext === '.go') return extractGoOutline(text);
  return [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (!target || !fs.existsSync(target)) {
    console.error('Usage: node code-outline.js <filePath>');
    process.exit(1);
  }
  const outline = extractCodeOutline(target);
  console.log(JSON.stringify({ file: target, count: outline.length, outline }, null, 2));
}
