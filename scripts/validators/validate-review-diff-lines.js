#!/usr/bin/env node
/**
 * validate-review-diff-lines.js
 *
 * Bộ kiểm định tất định cho Ground A của `cr-review-code-and-quality` (lấy cảm hứng từ
 * Alibaba Open Code Review): đối chiếu mọi trích dẫn `file:line` trong báo cáo review
 * với các file và hunk `@@ -oldStart,oldCount +newStart,newCount @@` thực sự có trong unified git diff.
 *
 * Cách dùng:
 *   node scripts/validators/validate-review-diff-lines.js --diff <diffFile> --report <reportMd> [--margin 3]
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Parse unified git diff thành Map<filePath, Array<{start, end}>> cho các dòng thuộc bản mới (+).
 */
export function parseDiffHunks(diffText) {
  const fileMap = new Map();
  let currentFile = null;
  const lines = String(diffText || '').split(/\r?\n/);

  for (const line of lines) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      if (!fileMap.has(currentFile)) fileMap.set(currentFile, []);
      continue;
    }
    if (line.startsWith('+++ /dev/null')) {
      currentFile = null;
      continue;
    }
    if (currentFile && line.startsWith('@@')) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      if (m) {
        const start = Number(m[1]);
        const count = m[2] !== undefined ? Number(m[2]) : 1;
        const end = count === 0 ? start : start + count - 1;
        fileMap.get(currentFile).push({ start, end });
      }
    }
  }
  return fileMap;
}

/**
 * Trích xuất các tham chiếu dạng `path/to/file.ext:123` (hoặc `file.ext:123-130`) từ Markdown báo cáo review.
 */
export function extractFileLineRefs(reportMd) {
  const refs = [];
  const re = /(?<![A-Za-z0-9_/:])([A-Za-z0-9_./-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|java|kt|rs|rb|php|sql|yaml|yml|json|sh|html|css|scss|vue)):(\d+)(?:-(\d+))?/g;
  const lines = String(reportMd || '').split(/\r?\n/);
  lines.forEach((text, idx) => {
    for (const m of text.matchAll(re)) {
      const file = m[1].replace(/^\.\//, '');
      const line = Number(m[2]);
      if (file.startsWith('workspace/')) continue; // bỏ qua đường dẫn báo cáo artifact
      refs.push({ file, line, reportLine: idx + 1 });
    }
  });
  return refs;
}

/**
 * Xác minh mọi trích dẫn `file:line` trong báo cáo review có nằm trong các hunk của diff hay không.
 */
export function validateReviewDiffLines(diffText, reportMd, { margin = 3 } = {}) {
  const hunksByFile = parseDiffHunks(diffText);
  const refs = extractFileLineRefs(reportMd);
  const violations = [];

  for (const ref of refs) {
    // Khớp chính xác hoặc khớp theo hậu tố đường dẫn (VD: `order.ts` khớp `src/order.ts`)
    let matchedKey = hunksByFile.has(ref.file) ? ref.file : null;
    if (!matchedKey) {
      for (const k of hunksByFile.keys()) {
        if (k.endsWith('/' + ref.file)) {
          matchedKey = k;
          break;
        }
      }
    }

    if (!matchedKey) {
      violations.push({
        ground: 'GROUND_A_FILE_NOT_IN_DIFF',
        ...ref,
        message: `File "${ref.file}" không xuất hiện trong git diff`
      });
      continue;
    }

    const ranges = hunksByFile.get(matchedKey);
    const inRange = ranges.some((r) => ref.line >= Math.max(1, r.start - margin) && ref.line <= r.end + margin);
    if (!inRange) {
      violations.push({
        ground: 'GROUND_A_LINE_OUTSIDE_HUNK',
        ...ref,
        hunks: ranges,
        message: `Dòng ${ref.line} của "${matchedKey}" không nằm trong các hunk thay đổi (±${margin} dòng)`
      });
    }
  }

  return {
    valid: violations.length === 0,
    checkedFilesInDiff: hunksByFile.size,
    checkedRefs: refs.length,
    violations
  };
}

function parseArgs(argv) {
  const opts = { diff: '', report: '', margin: 3 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--diff' && argv[i + 1]) opts.diff = argv[++i];
    else if (argv[i] === '--report' && argv[i + 1]) opts.report = argv[++i];
    else if (argv[i] === '--margin' && argv[i + 1]) opts.margin = Number(argv[++i]) || 3;
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.diff || !opts.report) {
    console.error('Usage: node validate-review-diff-lines.js --diff <diffFile> --report <reportMd> [--margin 3]');
    process.exit(1);
  }
  const diffText = fs.readFileSync(opts.diff, 'utf8');
  const reportMd = fs.readFileSync(opts.report, 'utf8');
  const res = validateReviewDiffLines(diffText, reportMd, { margin: opts.margin });
  if (!res.valid) {
    console.error(JSON.stringify(res, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(res, null, 2));
}
