const fs = require('fs');
const path = require('path');

const input = $input.first();
const extractNode = (typeof $('Extract issueKey') !== 'undefined') ? $('Extract issueKey').first().json : {};
const issueKey = extractNode.issueKey || input.json.issueKey || '';
const project = extractNode.project || input.json.project || '';
const procCwd = (() => { try { return require('process').cwd(); } catch (_) { return ''; } })();
const fallbackCwd = ($env && $env.AGENT_WORKSPACE_DIR) || procCwd || '/workspace';
const cwd = (input.json.cwd && fs.existsSync(input.json.cwd)) ? input.json.cwd : fallbackCwd;
const targetLabel = project ? (project + ' / ' + issueKey) : issueKey;
const triggerSource = extractNode._triggerSource || input.json._triggerSource || 'webhook';

if (!issueKey || extractNode.error) {
  const errMsg = extractNode.error || 'Thiếu issueKey hợp lệ.';
  return [{ json: { success: false, verdict: 'ERROR', errorCode: 'MISSING_ISSUEKEY', message: errMsg, _triggerSource: triggerSource } }];
}

const execRes = input.json;
const exitCode = execRes.exitCode;
const isTimeout = exitCode === 124 || (execRes.message && execRes.message.includes('TIMEOUT'));

let verdict = 'PASS';
let errorCode = null;

if (isTimeout) {
  verdict = 'TIMEOUT';
  errorCode = 'SUITE_TIMEOUT';
} else if (exitCode === 0) {
  verdict = 'PASS';
} else if (exitCode === 1) {
  verdict = 'FAIL';
  errorCode = 'TEST_FAILED';
} else if (exitCode === 2) {
  verdict = 'ERROR';
  errorCode = 'USER_INTERRUPTION';
} else if (exitCode === 3) {
  verdict = 'ERROR';
  errorCode = 'INTERNAL_ERROR';
} else if (exitCode === 4) {
  verdict = 'ERROR';
  errorCode = 'USAGE_ERROR';
} else if (exitCode === 5) {
  verdict = 'ERROR';
  errorCode = 'NO_TESTS_COLLECTED';
} else {
  verdict = 'ERROR';
  errorCode = 'UNKNOWN_ERROR';
}

const success = (verdict === 'PASS');
let resultDir = path.resolve(cwd, 'workspace', 'issues', issueKey, 'test', 'result');
if (!fs.existsSync(path.resolve(cwd, 'workspace', 'issues', issueKey))) {
  resultDir = path.resolve(cwd, 'workspace', issueKey, 'test', 'result');
}
if (!fs.existsSync(resultDir)) {
  fs.mkdirSync(resultDir, { recursive: true });
}

function redactErrorDetail(text) {
  return String(text || '')
    .replace(/(Authorization["']?\s*[:=]\s*["']?(?:Bearer|Basic)\s+)[^\s"',;}\]]+/gi, '$1[REDACTED]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/((?:Set-)?Cookie["']?\s*[:=]\s*["']?)[^\r\n"'\s]+(?:;\s*[^\r\n"'\s]+)*/gi, '$1[REDACTED_COOKIE]')
    .replace(/(["']?(?:password|api[_-]?key|api[_-]?secret|x-bridge-token|otp|tradingPassword)["']?\s*[:=]\s*["']?)([^"',;\s}\]]{3,})(["']?)/gi, '$1[REDACTED]$3');
}

const errorDetail = (!success && (execRes.error?.message || execRes.stderr || execRes.message))
  ? redactErrorDetail(String(execRes.error?.message || execRes.stderr || execRes.message).trim()).slice(0, 400)
  : '';

const reportMd = [
  `# Báo Cáo Kiểm Thử Tự Động: ${issueKey}`,
  '',
  `| Thuộc tính | Giá trị |`,
  `| :--- | :--- |`,
  `| **Issue Key** | \`${issueKey}\` |`,
  `| **Project** | \`${project || 'default'}\` |`,
  `| **Verdict** | **${verdict}** |`,
  `| **Mã lỗi** | \`${errorCode || 'N/A'}\` |`,
  `| **Thời Gian** | \`${new Date().toISOString()}\` |`,
  ...(errorDetail ? ['', '## Chi tiết lỗi', '', '```text', errorDetail, '```'] : [])
].join('\n');

try {
  fs.writeFileSync(path.join(resultDir, 'report.md'), reportMd, 'utf8');
} catch (e) {
  throw new Error('REPORT_WRITE_FAILED: ' + e.message);
}

const runStatus = {
  issueKey, project, verdict, errorCode, exitCode, ...(errorDetail ? { errorDetail } : {}), timestamp: new Date().toISOString()
};
try {
  fs.writeFileSync(path.join(resultDir, 'run-status.json'), JSON.stringify(runStatus, null, 2), 'utf8');
} catch (e) {
  throw new Error('REPORT_WRITE_FAILED: ' + e.message);
}

const statusIcon = success ? '✅' : (verdict === 'FAIL' ? '❌' : (verdict === 'TIMEOUT' ? '⏱️' : '⛔'));
const message = `🚀 **[QA Automation]** Kết quả chạy kiểm thử cho ticket **${targetLabel}**:\n` +
                `- Verdict: ${statusIcon} **${verdict}**\n` +
                (errorCode ? `- Lỗi: \`${errorCode}\`\n` : '') +
                (errorDetail ? `- Chi tiết: \`${errorDetail.split('\n')[0]}\`\n` : '');

return [{
  json: {
    success,
    verdict,
    errorCode,
    message,
    reportText: message,
    issueKey,
    project,
    exitCode,
    _triggerSource: triggerSource
  }
}];
