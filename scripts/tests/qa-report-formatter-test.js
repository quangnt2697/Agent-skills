import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');
const { parseJunitXml, classifyTestResult, renderTestReport, redactSensitiveText } = require('../lib/qa/report-formatter.cjs');

const SAMPLE_JUNIT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="pytest" errors="0" failures="1" skipped="1" tests="3" time="12.5">
    <testcase classname="steps.test_sample" name="test_ok" time="1.0" />
    <testcase classname="steps.test_sample" name="test_fail" time="2.0">
      <failure message="AssertionError: expected 200 != 500 Bearer secret-token-value">Traceback (most recent call last):
File "steps/test_sample.py", line 18, in test_fail
  assert status == 200
E       AssertionError: expected 200 != 500 Bearer secret-token-value</failure>
    </testcase>
    <testcase classname="steps.test_sample" name="test_skip" time="0.0"><skipped /></testcase>
  </testsuite>
</testsuites>`;

test('report-formatter: parseJunitXml trả summary và failures chính xác', () => {
  const parsed = parseJunitXml(SAMPLE_JUNIT);
  assert.equal(parsed.summary.total, 3);
  assert.equal(parsed.summary.passed, 1);
  assert.equal(parsed.summary.failed, 1);
  assert.equal(parsed.summary.skipped, 1);
  assert.equal(parsed.summary.durationSec, 12.5);
  assert.equal(parsed.failures.length, 1);
  assert.match(parsed.failures[0].nodeId, /test_fail/);
  assert.match(parsed.failures[0].fileLine, /test_sample\.py:18/);
  assert.match(parsed.failures[0].shortMessage, /AssertionError: expected 200 != 500/);
  assert.doesNotMatch(parsed.failures[0].shortMessage, /secret-token-value/);
});

test('report-formatter: classifyTestResult map timeout 300s và các exitCode', () => {
  assert.deepEqual(
    classifyTestResult({ exitCode: undefined, errorMessage: 'Task execution timed out after 300 seconds', errorName: 'TaskRunnerExecutionTimeoutError' }),
    { verdict: 'TIMEOUT', errorCode: 'SUITE_TIMEOUT' }
  );
  assert.deepEqual(classifyTestResult({ exitCode: 124 }), { verdict: 'TIMEOUT', errorCode: 'SUITE_TIMEOUT' });
  assert.deepEqual(classifyTestResult({ exitCode: 0 }), { verdict: 'PASS', errorCode: null });
  assert.deepEqual(classifyTestResult({ exitCode: 1 }), { verdict: 'FAIL', errorCode: 'TEST_FAILED' });
  assert.deepEqual(classifyTestResult({ exitCode: 5 }), { verdict: 'ERROR', errorCode: 'NO_TESTS_COLLECTED' });
  assert.deepEqual(classifyTestResult({ exitCode: undefined, errorMessage: 'bridge failed' }), { verdict: 'ERROR', errorCode: 'RUNNER_ERROR' });
});

test('report-formatter: renderTestReport đầy đủ counts, partial scope và redact secrets', () => {
  const parsed = parseJunitXml(SAMPLE_JUNIT);
  const rendered = renderTestReport({
    issueKey: 'HB-2',
    project: 'demo',
    verdict: 'FAIL',
    errorCode: 'TEST_FAILED',
    exitCode: 1,
    summary: parsed.summary,
    failures: parsed.failures,
    durationSec: parsed.summary.durationSec,
    scope: { partial: true, filters: { keyword: 'test_fail' } },
    runId: 'run-123',
    errorDetail: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789 Authorization: Bearer secret-token-value',
    logFile: '/tmp/test-output.log',
    junitFile: '/tmp/junit.xml'
  });
  assert.match(rendered.reportMd, /Total \/ Passed \/ Failed \/ Errors \/ Skipped.*3 \/ 1 \/ 1 \/ 0 \/ 1/);
  assert.match(rendered.reportMd, /PARTIAL RUN \(filter\)/);
  assert.match(rendered.reportMd, /steps\.test_sample::test_fail/);
  assert.match(rendered.reportMd, /\[REDACTED\]/);
  assert.doesNotMatch(rendered.reportMd, /secret-token-value/);
  assert.equal(rendered.runStatus.summary.total, 3);
  assert.equal(rendered.runStatus.runId, 'run-123');
  assert.match(redactSensitiveText('TOKEN=ATATT3xFfGF0123456789abcdefghij'), /\[REDACTED(_TOKEN)?\]/);
});

test('report-formatter: n8n qa-format-result workflow đã inline formatter dùng chung', () => {
  const wfPath = path.join(projectRoot, 'n8n-workflows', 'qa-squash', 'qa-run-test-workflow.json');
  const wf = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
  const node = wf.nodes.find((n) => n.id === 'code-format-result');
  assert.ok(node, 'Thiếu node code-format-result');
  assert.match(node.parameters.jsCode, /Shared QA Report Formatter/);
  assert.doesNotMatch(node.parameters.jsCode, /@inline-commonjs/);
  assert.match(node.parameters.jsCode, /function renderTestReport/);
  assert.match(node.parameters.jsCode, /function parseJunitXml/);
});
