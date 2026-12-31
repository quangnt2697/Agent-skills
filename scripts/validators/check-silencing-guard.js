#!/usr/bin/env node
/**
 * Anti-Check-Silencing Guard (`scripts/validators/check-silencing-guard.js`)
 *
 * Phát hiện hành vi tắt check / skip test / hạ chuẩn để lấy màu xanh:
 *   1. test-skip: @pytest.mark.skip, @pytest.mark.xfail, it.skip, test.skip, describe.skip, t.Skip
 *   2. linter-disable: eslint-disable, @ts-ignore, @ts-nocheck, # noqa, # type: ignore, //nolint
 *   3. empty-catch: except ...: pass, catch (...) {}
 *   4. assert-deleted (chế độ --diff trên file test): xóa assert/expect trong hunk mà không thay bằng assertion mới
 *
 * Ngoại lệ hợp lệ: dòng có kèm comment lý do / ticket rõ ràng (`TODO(KEY-123)`, `JIRA-123`, `reason:`, `lý do:`).
 *
 * Cách dùng:
 *   node scripts/validators/check-silencing-guard.js --diff <diff-file>
 *   node scripts/validators/check-silencing-guard.js --path <file-or-dir>
 */

import fs from 'node:fs';
import path from 'node:path';

const TEST_FILE_RE = /(?:^|\/)(?:test_[^/]+|[^/]+_test\.[^/]+|[^/]+\.(?:test|spec)\.[^/]+)$/i;
const JUSTIFICATION_REASON_RE = /(?:TODO\([A-Z0-9_-]+\)|reason\s*:|lý\s*do\s*:)/i;
const JUSTIFICATION_KEY_RE = /\b[A-Z]{2,10}-\d+\b/;
function hasJustification(line) {
  return JUSTIFICATION_REASON_RE.test(line) || JUSTIFICATION_KEY_RE.test(line);
}

const SKIP_RE = /(?:@pytest\.mark\.(?:skip|skipif|xfail)\b|\b(?:it|test|describe|context)\.skip\s*\(|\bt\.Skip\s*\(|@unittest\.skip)/;
const LINTER_DISABLE_RE = /(?:eslint-disable|@ts-ignore\b|@ts-nocheck\b|#\s*noqa\b|#\s*type:\s*ignore\b|\/\/\s*nolint\b)/;
const EMPTY_CATCH_RE = /(?:except(?:\s+[^:]+)?:\s*(?:pass|\.\.\.)\b|catch\s*(?:\([^)]*\))?\s*\{\s*\})/;
const PY_EXCEPT_HEADER_RE = /^\s*except(?:\s+[^:]+)?:\s*$/;
const PY_PASS_BODY_RE = /^\s*(?:pass|\.\.\.)\s*$/;
const JS_CATCH_HEADER_RE = /catch\s*(?:\([^)]*\))?\s*\{\s*$/;
const JS_CLOSE_BRACE_RE = /^\s*\}\s*$/;
const ASSERT_LINE_RE = /(?:\bassert\b|\bexpect\s*\(|assert\.|\bpytest\.raises\s*\(|\bassertRaises\b|\btoThrow\b|\brejects\b|\bassertThat\s*\()/;

function classifyLine(line) {
  if (hasJustification(line)) return null;
  if (SKIP_RE.test(line)) return 'test-skip';
  if (LINTER_DISABLE_RE.test(line)) return 'linter-disable';
  if (EMPTY_CATCH_RE.test(line)) return 'empty-catch';
  return null;
}

function isMultilineEmptyCatch(lineA, lineB) {
  if (hasJustification(lineA) || hasJustification(lineB)) return false;
  if (PY_EXCEPT_HEADER_RE.test(lineA) && PY_PASS_BODY_RE.test(lineB)) return true;
  if (JS_CATCH_HEADER_RE.test(lineA) && JS_CLOSE_BRACE_RE.test(lineB)) return true;
  return false;
}

export function scanUnifiedDiff(diffText) {
  const findings = [];
  const lines = String(diffText || '').split('\n');
  let currentFile = '';
  let newLineNo = 0;
  let hunkDeletedAsserts = 0;
  let hunkAddedAsserts = 0;
  let hunkStartLine = 0;
  const scannedFiles = new Set();

  let prevAddedLine = null;

  function flushHunk() {
    if (currentFile && TEST_FILE_RE.test(currentFile) && hunkDeletedAsserts > 0 && hunkAddedAsserts === 0) {
      findings.push({
        file: currentFile,
        line: hunkStartLine || 1,
        category: 'assert-deleted',
        snippet: `Removed ${hunkDeletedAsserts} assertion(s) in test hunk without replacement`
      });
    }
    hunkDeletedAsserts = 0;
    hunkAddedAsserts = 0;
    prevAddedLine = null;
  }

  for (const raw of lines) {
    if (raw.startsWith('+++ b/')) {
      flushHunk();
      currentFile = raw.slice(6).trim();
      if (currentFile && currentFile !== '/dev/null') scannedFiles.add(currentFile);
      continue;
    }
    if (raw.startsWith('--- ')) continue;

    const hunkMatch = raw.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunkMatch) {
      flushHunk();
      newLineNo = Number.parseInt(hunkMatch[1], 10);
      hunkStartLine = newLineNo;
      continue;
    }

    if (!currentFile) continue;

    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      const code = raw.slice(1);
      const cat = classifyLine(code);
      if (cat) {
        findings.push({
          file: currentFile,
          line: newLineNo,
          category: cat,
          snippet: code.trim().slice(0, 140)
        });
      } else if (prevAddedLine && isMultilineEmptyCatch(prevAddedLine.code, code)) {
        findings.push({
          file: currentFile,
          line: prevAddedLine.lineNo,
          category: 'empty-catch',
          snippet: `${prevAddedLine.code.trim()} ${code.trim()}`.slice(0, 140)
        });
      }
      if (TEST_FILE_RE.test(currentFile) && ASSERT_LINE_RE.test(code)) {
        hunkAddedAsserts++;
      }
      prevAddedLine = { code, lineNo: newLineNo };
      newLineNo++;
    } else if (raw.startsWith('-') && !raw.startsWith('---')) {
      const code = raw.slice(1);
      if (TEST_FILE_RE.test(currentFile) && ASSERT_LINE_RE.test(code)) {
        hunkDeletedAsserts++;
      }
      prevAddedLine = null;
    } else if (!raw.startsWith('\\')) {
      prevAddedLine = null;
      newLineNo++;
    }
  }
  flushHunk();

  return {
    status: findings.length > 0 ? 'fail' : 'pass',
    mode: 'diff',
    scannedFiles: scannedFiles.size,
    findings
  };
}

function collectFiles(targetPath) {
  if (!fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  const out = [];
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'venv') {
      continue;
    }
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.isFile() && /\.(?:py|js|mjs|cjs|ts|tsx|jsx|go)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

export function scanFilesPath(targetPath) {
  const files = collectFiles(targetPath);
  const findings = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const cat = classifyLine(lines[i]);
      if (cat) {
        findings.push({
          file,
          line: i + 1,
          category: cat,
          snippet: lines[i].trim().slice(0, 140)
        });
      } else if (i + 1 < lines.length && isMultilineEmptyCatch(lines[i], lines[i + 1])) {
        findings.push({
          file,
          line: i + 1,
          category: 'empty-catch',
          snippet: `${lines[i].trim()} ${lines[i + 1].trim()}`.slice(0, 140)
        });
      }
    }
  }
  return {
    status: findings.length > 0 ? 'fail' : 'pass',
    mode: 'path',
    scannedFiles: files.length,
    findings
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  let diffFile = '';
  let pathTarget = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--diff') {
      diffFile = args[i + 1] || '';
      i++;
    } else if (args[i] === '--path') {
      pathTarget = args[i + 1] || '';
      i++;
    } else if (!pathTarget) {
      pathTarget = args[i];
    }
  }

  if (!diffFile && !pathTarget) {
    console.error('Usage: node check-silencing-guard.js (--diff <diffFile> | --path <fileOrDir>)');
    process.exit(1);
  }

  let report;
  if (diffFile) {
    if (!fs.existsSync(diffFile)) {
      console.log(JSON.stringify({ status: 'fail', mode: 'diff', findings: [{ category: 'missing-diff', message: `Diff not found: ${diffFile}` }] }, null, 2));
      process.exit(1);
    }
    report = scanUnifiedDiff(fs.readFileSync(diffFile, 'utf8'));
  } else {
    report = scanFilesPath(pathTarget);
  }

  console.log(JSON.stringify(report, null, 2));
  if (report.status === 'fail') process.exit(1);
}
