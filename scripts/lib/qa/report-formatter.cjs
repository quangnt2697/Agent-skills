'use strict';

/**
 * Shared QA Report Formatter (`scripts/lib/qa/report-formatter.cjs`)
 *
 * Pure CommonJS module dùng chung cho:
 *  - Host Bridge (async/sync runner)
 *  - n8n node `qa-format-result.js` (inline qua sync-n8n-nodes.js)
 *
 * Không require module local khác để có thể inline vào n8n Code node.
 */

const ANSI_RE = /\x1b\[[0-9;]*m/g;

function redactSensitiveText(text) {
  return String(text || '')
    .replace(/(Authorization["']?\s*[:=]\s*["']?(?:Bearer|Basic)\s+)[^\s"',;}\]]+/gi, '$1[REDACTED]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/((?:Set-)?Cookie["']?\s*[:=]\s*["']?)[^\r\n"'\s]+(?:;\s*[^\r\n"'\s]+)*/gi, '$1[REDACTED_COOKIE]')
    .replace(/(["']?(?:password|passwd|api[_-]?key|api[_-]?secret|client[_-]?secret|(?:(?:access|refresh|x-bridge)[_-]?)?token|x-bridge-token|otp|pin|tradingPassword)["']?\s*[:=]\s*["']?)([^"',;\s&}\]]{3,})(["']?)/gi, '$1[REDACTED]$3')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr|xoxb|xoxp|xoxa|xapp|sk_live|sk_test|AIza|ATATT3x)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_TOKEN]');
}

function cleanText(text) {
  return String(text || '').replace(ANSI_RE, '').trim();
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseAttrs(attrText) {
  const attrs = {};
  const re = /([A-Za-z_][\w:-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(String(attrText || '')))) {
    attrs[m[1]] = decodeXmlEntities(m[2]);
  }
  return attrs;
}

function stripWarningNoise(text) {
  const lines = cleanText(text).split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (/PytestDeprecationWarning|PytestRemovedIn\d+Warning|warnings summary|^-- Docs:/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

function extractFirstErrorLine(blockText) {
  const cleaned = stripWarningNoise(blockText);
  if (!cleaned) return '';
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const preferred = lines.find((l) => /^(E\s+|AssertionError|TimeoutError|Error:|FAILED\s|.*Error:)/.test(l)) || lines[0] || '';
  return redactSensitiveText(preferred).slice(0, 250);
}

function extractFileLine(attrs, text) {
  if (attrs.file) {
    const line = attrs.line ? `${attrs.file}:${attrs.line}` : attrs.file;
    return redactSensitiveText(line).slice(0, 200);
  }
  const m = cleanText(text).match(/File "([^"]+)", line (\d+)/);
  if (m) {
    const shortFile = m[1].split(/[\\/]/).slice(-2).join('/');
    return `${shortFile}:${m[2]}`;
  }
  return '';
}

/**
 * Parse pytest junit xml (tolerant regex-based, no XML dependency).
 * @param {string} xml
 * @returns {{summary:{total:number,passed:number,failed:number,errors:number,skipped:number,durationSec:number}, failures:Array<object>}}
 */
function parseJunitXml(xml) {
  const raw = String(xml || '');
  const failures = [];
  let suiteTests = 0;
  let suiteFailures = 0;
  let suiteErrors = 0;
  let suiteSkipped = 0;
  let suiteDuration = 0;
  let sawSuite = false;

  const suiteRe = /<testsuite\b([^>]*)>/g;
  let sm;
  while ((sm = suiteRe.exec(raw))) {
    const attrs = parseAttrs(sm[1]);
    sawSuite = true;
    suiteTests += Number(attrs.tests || 0) || 0;
    suiteFailures += Number(attrs.failures || 0) || 0;
    suiteErrors += Number(attrs.errors || 0) || 0;
    suiteSkipped += Number(attrs.skipped || 0) || 0;
    suiteDuration += Number(attrs.time || 0) || 0;
  }

  const tcRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let tm;
  let caseCount = 0;
  let caseFailed = 0;
  let caseErrors = 0;
  let caseSkipped = 0;
  while ((tm = tcRe.exec(raw))) {
    const attrs = parseAttrs(tm[1]);
    const body = tm[2] || '';
    caseCount++;
    if (/<skipped\b/.test(body)) caseSkipped++;
    const failureMatch = body.match(/<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>/);
    if (failureMatch) {
      const kind = failureMatch[1];
      if (kind === 'failure') caseFailed++; else caseErrors++;
      const fAttrs = parseAttrs(failureMatch[2]);
      const inner = failureMatch[3] || '';
      const msg = extractFirstErrorLine(fAttrs.message || inner);
      const classname = attrs.classname || '';
      const name = attrs.name || '';
      failures.push({
        nodeId: classname ? (name ? `${classname}::${name}` : classname) : name,
        name,
        classname,
        fileLine: extractFileLine(attrs, inner || fAttrs.message || ''),
        errorType: kind === 'failure' ? 'failure' : 'error',
        shortMessage: msg
      });
    }
  }

  const total = sawSuite && suiteTests > 0 ? suiteTests : caseCount;
  const failed = sawSuite && suiteTests > 0 ? suiteFailures : caseFailed;
  const errors = sawSuite && suiteTests > 0 ? suiteErrors : caseErrors;
  const skipped = sawSuite && suiteTests > 0 ? suiteSkipped : caseSkipped;
  const durationSec = sawSuite ? suiteDuration : 0;
  const passed = Math.max(0, total - failed - errors - skipped);

  return {
    summary: { total, passed, failed, errors, skipped, durationSec: Math.round(durationSec * 100) / 100 },
    failures: failures.slice(0, 20)
  };
}

function classifyTestResult({ exitCode, message, errorMessage, errorName } = {}) {
  const allText = `${errorName || ''} ${message || ''} ${errorMessage || ''}`;
  const timeoutLike = /TaskRunnerExecutionTimeoutError|timed out|timeout|SUITE TIMEOUT|ETIMEDOUT/i.test(allText);

  if (exitCode === 124 || timeoutLike) {
    return { verdict: 'TIMEOUT', errorCode: 'SUITE_TIMEOUT' };
  }
  if (exitCode === 0) return { verdict: 'PASS', errorCode: null };
  if (exitCode === 1) return { verdict: 'FAIL', errorCode: 'TEST_FAILED' };
  if (exitCode === 2) return { verdict: 'ERROR', errorCode: 'USER_INTERRUPTION' };
  if (exitCode === 3) return { verdict: 'ERROR', errorCode: 'INTERNAL_ERROR' };
  if (exitCode === 4) return { verdict: 'ERROR', errorCode: 'USAGE_ERROR' };
  if (exitCode === 5) return { verdict: 'ERROR', errorCode: 'NO_TESTS_COLLECTED' };
  if (errorMessage) return { verdict: 'ERROR', errorCode: 'RUNNER_ERROR' };
  return { verdict: 'ERROR', errorCode: 'UNKNOWN_ERROR' };
}

function buildErrorSignature({ failures, verdict, errorCode } = {}) {
  const first = Array.isArray(failures) && failures.length > 0 ? failures[0] : null;
  if (first) {
    return [first.nodeId || first.name || '', first.errorType || 'failure', String(first.shortMessage || '').slice(0, 160)].join('::');
  }
  return [verdict || '', errorCode || ''].join('::');
}

function sanitizeHarObject(har) {
  if (!har || typeof har !== 'object') return har;
  const sensitiveQuery = /^(access_token|refresh_token|token|api_key|apikey|api_secret|secret|password|otp|passcode)$/i;
  const sensitiveHeader = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)$/i;
  const cleanHeaders = (headers) => {
    if (!Array.isArray(headers)) return headers;
    return headers.map((h) => {
      if (h && sensitiveHeader.test(String(h.name || ''))) return { ...h, value: '[REDACTED]' };
      return h;
    });
  };
  for (const entry of (har.log?.entries || [])) {
    if (entry.request) {
      if (typeof entry.request.url === 'string') entry.request.url = redactSensitiveText(entry.request.url);
      entry.request.headers = cleanHeaders(entry.request.headers);
      if (Array.isArray(entry.request.queryString)) {
        entry.request.queryString = entry.request.queryString.map((q) => sensitiveQuery.test(String(q.name || '')) ? { ...q, value: '[REDACTED]' } : q);
      }
      if (Array.isArray(entry.request.cookies)) entry.request.cookies = entry.request.cookies.map((c) => ({ ...c, value: '[REDACTED]' }));
      if (entry.request.postData && typeof entry.request.postData.text === 'string') {
        entry.request.postData.text = redactSensitiveText(entry.request.postData.text);
      }
      if (entry.request.postData && Array.isArray(entry.request.postData.params)) {
        entry.request.postData.params = entry.request.postData.params.map((p) => {
          if (!p || typeof p !== 'object') return p;
          if (sensitiveQuery.test(String(p.name || ''))) return { ...p, value: '[REDACTED]' };
          return typeof p.value === 'string' ? { ...p, value: redactSensitiveText(p.value) } : p;
        });
      }
    }
    if (entry.response) {
      entry.response.headers = cleanHeaders(entry.response.headers);
      if (Array.isArray(entry.response.cookies)) entry.response.cookies = entry.response.cookies.map((c) => ({ ...c, value: '[REDACTED]' }));
      if (entry.response.content && typeof entry.response.content.text === 'string') {
        entry.response.content.text = redactSensitiveText(entry.response.content.text);
      }
    }
  }
  return har;
}

function renderTestReport(input = {}) {
  const issueKey = input.issueKey || '';
  const project = input.project || '';
  const verdict = input.verdict || 'ERROR';
  const errorCode = input.errorCode || null;
  const exitCode = typeof input.exitCode === 'number' ? input.exitCode : null;
  const summary = input.summary || null;
  const rawFailures = Array.isArray(input.failures) ? input.failures : [];
  const failures = rawFailures.slice(0, 20);
  const durationSec = input.durationSec != null
    ? Number(input.durationSec)
    : (summary && summary.durationSec != null ? Number(summary.durationSec) : null);
  const timestamp = input.timestamp || new Date().toISOString();
  const scope = input.scope && typeof input.scope === 'object' ? input.scope : null;
  const success = verdict === 'PASS';
  let errorDetail = '';
  if (failures.length > 0) errorDetail = failures[0].shortMessage || '';
  if (!errorDetail && input.errorDetail) {
    errorDetail = redactSensitiveText(stripWarningNoise(String(input.errorDetail))).slice(0, 500);
  }
  if (!errorDetail && !success && input.message) {
    errorDetail = redactSensitiveText(stripWarningNoise(String(input.message))).slice(0, 500);
  }

  const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const statusIcon = success ? '✅' : (verdict === 'FAIL' ? '❌' : (verdict === 'TIMEOUT' ? '⏱️' : (verdict === 'RUNNING' ? '⏳' : '⛔')));

  const rows = [
    `# Báo Cáo Kiểm Thử Tự Động: ${issueKey}`,
    '',
    '| Thuộc tính | Giá trị |',
    '| :--- | :--- |',
    `| **Issue Key** | \`${issueKey}\` |`,
    `| **Project** | \`${esc(project) || 'default'}\` |`,
    `| **Verdict** | **${verdict}** |`,
    `| **Mã lỗi** | \`${errorCode || 'N/A'}\` |`,
    `| **Thời Gian** | \`${timestamp}\` |`
  ];
  if (summary) {
    rows.push(
      `| **Total / Passed / Failed / Errors / Skipped** | ${summary.total} / ${summary.passed} / ${summary.failed} / ${summary.errors} / ${summary.skipped} |`,
      `| **Duration** | ${summary.durationSec != null ? summary.durationSec : (durationSec != null ? durationSec : 'N/A')}s |`
    );
  } else if (durationSec != null) {
    rows.push(`| **Duration** | ${durationSec}s |`);
  }
  if (input.runId) rows.push(`| **Run ID** | \`${input.runId}\` |`);
  if (input.fixAttempts) rows.push(`| **Fix Attempts** | ${input.fixAttempts} |`);
  if (input.loopGuard && input.loopGuard.stop) rows.push('| **Loop Guard** | **STOP — cùng lỗi lặp lại, cần User quyết định** |');
  if (scope && scope.partial) rows.push('| **Scope** | **PARTIAL RUN (filter)** |');
  if (scope && scope.filters) rows.push(`| **Filters** | \`${esc(JSON.stringify(scope.filters))}\` |`);
  if (input.logFile) rows.push(`| **Log** | \`${esc(input.logFile)}\` |`);
  if (input.junitFile) rows.push(`| **JUnit** | \`${esc(input.junitFile)}\` |`);

  if (failures.length > 0) {
    rows.push('', '## Failed Tests', '', '| Test Case | File:Line | Loại | Nguyên nhân (1 dòng) |', '| :--- | :--- | :--- | :--- |');
    for (const f of failures) {
      rows.push(`| \`${esc(f.nodeId || f.name || '')}\` | \`${esc(f.fileLine || '')}\` | ${esc(f.errorType || 'failure')} | ${esc(f.shortMessage || '')} |`);
    }
    if (rawFailures.length > failures.length) {
      rows.push('', `_... và ${rawFailures.length - failures.length} failure khác — xem \`test-output.log\`._`);
    }
  }
  if (errorDetail) {
    rows.push('', '## Chi tiết lỗi', '', '```text', errorDetail, '```');
  }
  const reportMd = `${rows.join('\n')}\n`;

  const runStatus = {
    issueKey,
    project,
    verdict,
    errorCode,
    exitCode,
    success,
    ...(summary ? { summary } : {}),
    ...(failures.length ? { failures } : {}),
    ...(durationSec != null ? { durationSec } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.fixAttempts ? { fixAttempts: input.fixAttempts } : {}),
    ...(input.errorSignature ? { errorSignature: input.errorSignature } : {}),
    ...(input.loopGuard ? { loopGuard: input.loopGuard } : {}),
    ...(scope ? { scope } : {}),
    ...(errorDetail ? { errorDetail } : {}),
    ...(input.logFile ? { logFile: input.logFile } : {}),
    ...(input.junitFile ? { junitFile: input.junitFile } : {}),
    ...(input.executedVia ? { executedVia: input.executedVia } : {}),
    timestamp
  };

  const countLine = summary
    ? `- Kết quả: ${summary.passed} passed / ${summary.failed} failed / ${summary.errors} errors / ${summary.skipped} skipped (${summary.durationSec}s)\n`
    : '';
  const failLine = failures.length
    ? `- Test fail: ${failures.slice(0, 5).map((f) => `\`${f.name || f.nodeId || ''}\``).join(', ')}${failures.length > 5 ? ` (+${failures.length - 5})` : ''}\n`
    : '';
  const message = `🚀 **[QA Automation]** Kết quả chạy kiểm thử cho ticket **${project ? `${project} / ` : ''}${issueKey}**:\n` +
    `- Verdict: ${statusIcon} **${verdict}**\n` +
    (errorCode ? `- Lỗi: \`${errorCode}\`\n` : '') +
    countLine +
    failLine +
    (errorDetail ? `- Chi tiết: \`${errorDetail.split('\n')[0]}\`\n` : '') +
    (input.loopGuard && input.loopGuard.stop ? `- Loop guard: đã sửa ${input.fixAttempts} vòng vẫn lỗi giống nhau — DỪNG và chờ User quyết định.\n` : '');

  return { reportMd, runStatus, message };
}

module.exports = {
  redactSensitiveText,
  cleanText,
  stripWarningNoise,
  parseJunitXml,
  classifyTestResult,
  renderTestReport,
  buildErrorSignature,
  sanitizeHarObject
};
