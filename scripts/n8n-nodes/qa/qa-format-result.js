/* @inline-commonjs scripts/lib/qa/report-formatter.cjs */
const { parseJunitXml, classifyTestResult, renderTestReport, buildErrorSignature } = __inline_report_formatter_cjs;
const fs = require('fs');
const path = require('path');

const input = $input.first();
const extractNode = (typeof $('Extract issueKey') !== 'undefined') ? $('Extract issueKey').first().json : {};
const issueKey = extractNode.issueKey || input.json.issueKey || '';
const project = extractNode.project || input.json.project || '';
const procCwd = (() => { try { return require('process').cwd(); } catch (_) { return ''; } })();
const fallbackCwd = ($env && $env.AGENT_WORKSPACE_DIR) || procCwd || '/workspace';
const cwd = (input.json.hostCwd && fs.existsSync(input.json.hostCwd)) ? input.json.hostCwd : ((input.json.cwd && fs.existsSync(input.json.cwd)) ? input.json.cwd : fallbackCwd);
const targetLabel = project ? (project + ' / ' + issueKey) : issueKey;
const triggerSource = extractNode._triggerSource || input.json._triggerSource || 'webhook';

// Chế độ async: bridge đã ghi status RUNNING, chỉ relay runId cho webhook response
if (input.json._asyncRunning || (input.json.status === 'RUNNING' && input.json.runId)) {
  const runId = input.json.runId || '';
  const message = `⏳ **[QA Automation]** Đang chạy kiểm thử cho **${targetLabel}** (runId: \`${runId}\`).`;
  return [{
    json: {
      success: false,
      status: 'RUNNING',
      verdict: 'RUNNING',
      runId,
      issueKey,
      project,
      statusFile: input.json.statusFile || '',
      message,
      reportText: message,
      _triggerSource: triggerSource
    }
  }];
}

if (!issueKey || extractNode.error) {
  const errMsg = extractNode.error || 'Thiếu issueKey hợp lệ.';
  const rendered = renderTestReport({
    issueKey: issueKey || 'UNKNOWN',
    project,
    verdict: 'ERROR',
    errorCode: extractNode.errorType === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : 'MISSING_ISSUEKEY',
    errorDetail: errMsg,
    runId: input.json.runId || null
  });
  return [{
    json: {
      success: false,
      verdict: rendered.runStatus.verdict,
      errorCode: rendered.runStatus.errorCode,
      message: rendered.message,
      reportText: rendered.message,
      issueKey,
      project,
      runId: input.json.runId || null,
      httpStatus: extractNode.httpStatus || (extractNode.errorType === 'UNAUTHORIZED' ? 401 : 400),
      _triggerSource: triggerSource
    }
  }];
}

const execRes = input.json || {};
let verdict = execRes.verdict || null;
let errorCode = execRes.errorCode || null;
let exitCode = typeof execRes.exitCode === 'number' ? execRes.exitCode : null;
let finalMessage = execRes.message || '';
const errorMessage = (execRes.error && (typeof execRes.error === 'string' ? execRes.error : execRes.error.message)) || '';
const errorName = (execRes.error && execRes.error.name) || execRes.errorName || '';

if (verdict === 'CANCELLED' || errorCode === 'RUN_CANCELLED') {
  verdict = 'CANCELLED';
  errorCode = 'RUN_CANCELLED';
  if (exitCode === null) exitCode = 130;
} else if (!verdict) {
  const classified = classifyTestResult({ exitCode, message: finalMessage, errorMessage, errorName });
  verdict = classified.verdict;
  errorCode = classified.errorCode;
  if (exitCode === null) exitCode = verdict === 'TIMEOUT' ? 124 : 1;
}

const success = (verdict === 'PASS');
let resultDir = path.resolve(cwd, 'workspace', 'issues', issueKey, 'test', 'result');
if (!fs.existsSync(path.resolve(cwd, 'workspace', 'issues', issueKey))) {
  resultDir = path.resolve(cwd, 'workspace', issueKey, 'test', 'result');
}
if (!fs.existsSync(resultDir)) {
  fs.mkdirSync(resultDir, { recursive: true });
}

let summary = execRes.summary || null;
let failures = Array.isArray(execRes.failures) ? execRes.failures : null;
let durationSec = execRes.durationSec !== undefined ? execRes.durationSec : null;
let scope = execRes.scope || null;

if (!summary && execRes.junitFile && fs.existsSync(execRes.junitFile)) {
  try {
    const parsed = parseJunitXml(fs.readFileSync(execRes.junitFile, 'utf8'));
    summary = parsed.summary;
    failures = parsed.failures;
    durationSec = parsed.summary.durationSec;
  } catch (_) {}
}

const scopeFromExtract = (() => {
  const filters = {};
  if (extractNode.lastFailed === true || extractNode.lastFailed === 'true') filters.lastFailed = true;
  if (extractNode.keyword) filters.keyword = extractNode.keyword;
  const mf = Number.parseInt(extractNode.maxfail, 10);
  if (mf > 0) filters.maxfail = mf;
  if (extractNode.fixOnly === true || extractNode.fixOnly === 'true') filters.fixOnly = true;
  if (Object.keys(filters).length > 0) return { partial: true, filters };
  return null;
})();

let fixAttempts = execRes.fixAttempts || 0;
let errorSignature = execRes.errorSignature || '';
let loopGuard = execRes.loopGuard || null;
if (!errorSignature) {
  errorSignature = buildErrorSignature({ failures: failures || [], verdict, errorCode });
}
if (!fixAttempts && (execRes.fixOnly === true || (scopeFromExtract && scopeFromExtract.filters && scopeFromExtract.filters.fixOnly))) {
  try {
    const histPath = path.join(resultDir, 'run-history.jsonl');
    if (fs.existsSync(histPath)) {
      const lines = fs.readFileSync(histPath, 'utf8').split(/\r?\n/).filter(Boolean);
      let same = 0;
      for (let i = lines.length - 1; i >= 0; i--) {
        const h = JSON.parse(lines[i]);
        if (h.errorSignature !== errorSignature || h.verdict === 'PASS' || h.fixOnly !== true) break;
        same++;
      }
      fixAttempts = same + 1;
      if (fixAttempts >= 2) loopGuard = { stop: true, reason: 'SAME_ERROR_REPEATED', fixAttempts, errorSignature };
    } else {
      fixAttempts = 1;
    }
  } catch (_) { fixAttempts = 1; }
}

const rendered = renderTestReport({
  issueKey,
  project,
  verdict,
  errorCode,
  exitCode,
  summary,
  failures: failures || [],
  durationSec,
  errorDetail: execRes.errorDetail || errorMessage || finalMessage || execRes.stderr,
  runId: execRes.runId || input.json.runId || null,
  scope: scope || scopeFromExtract,
  logFile: execRes.logFile || path.join(resultDir, 'test-output.log'),
  junitFile: execRes.junitFile || path.join(resultDir, 'junit.xml'),
  executedVia: execRes.executedVia || null,
  triggerSource,
  fixAttempts: fixAttempts || undefined,
  errorSignature,
  loopGuard
});

try {
  fs.writeFileSync(path.join(resultDir, 'report.md'), rendered.reportMd, 'utf8');
} catch (e) {
  throw new Error('REPORT_WRITE_FAILED: ' + e.message);
}
try {
  fs.writeFileSync(path.join(resultDir, 'run-status.json'), JSON.stringify({
    ...rendered.runStatus,
    status: verdict === 'CANCELLED' ? 'CANCELLED' : 'DONE'
  }, null, 2), 'utf8');
} catch (e) {
  throw new Error('REPORT_WRITE_FAILED: ' + e.message);
}
if (execRes.executedVia !== 'host-bridge') {
  try {
    fs.appendFileSync(path.join(resultDir, 'run-history.jsonl'), `${JSON.stringify({
      runId: rendered.runStatus.runId || null,
      timestamp: new Date().toISOString(),
      params: scopeFromExtract?.filters || {},
      verdict,
      errorCode,
      exitCode,
      durationSec: rendered.runStatus.durationSec ?? null,
      summary: rendered.runStatus.summary || null,
      executedVia: execRes.executedVia || null,
      fixOnly: execRes.fixOnly === true,
      fixAttempts,
      errorSignature,
      loopGuard
    })}\n`, 'utf8');
  } catch (_) {}
}

return [{
  json: {
    success,
    verdict,
    errorCode,
    message: rendered.message,
    reportText: rendered.message,
    issueKey,
    project,
    exitCode,
    runId: rendered.runStatus.runId || null,
    summary: rendered.runStatus.summary || null,
    failures: rendered.runStatus.failures || [],
    durationSec: rendered.runStatus.durationSec ?? null,
    scope: rendered.runStatus.scope || null,
    _triggerSource: triggerSource
  }
}];
