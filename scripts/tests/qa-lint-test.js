import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { lintQaIssue } from '../qa/qa-lint.js';

test('qa-lint.js security and validation parity checks', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lint-test-'));

  const setupIssue = (issueKey, featureContent, testPyContent) => {
    const stepsDir = path.join(tmpRoot, 'workspace', 'issues', issueKey, 'test', 'steps');
    fs.mkdirSync(stepsDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'workspace', 'issues', issueKey, 'test', `${issueKey}.feature`),
      featureContent
    );
    fs.writeFileSync(path.join(stepsDir, 'test_api.py'), testPyContent);
  };

  await t.test('fails when feature has @security scenario but test_*.py lacks @pytest.mark.security', () => {
    setupIssue(
      'SEC-101',
      [
        '@api @JIRA-SEC-101',
        'Feature: Order Security',
        '',
        '@security @negative @CL-001',
        'Scenario: Block IDOR',
        '  Given user A',
        '  When access user B',
        '  Then reject'
      ].join('\n'),
      [
        'import pytest',
        '',
        '@pytest.mark.negative',
        'def test_block_idor():',
        '    assert True'
      ].join('\n')
    );

    const res = lintQaIssue('SEC-101', { rootDir: tmpRoot });
    assert.strictEqual(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes('@pytest.mark.security')));
  });

  await t.test('warns when feature has @validation Scenario Outline without @pytest.mark.parametrize', () => {
    setupIssue(
      'VAL-102',
      [
        '@api @JIRA-VAL-102',
        'Feature: Input Validation',
        '',
        '@validation @negative @CL-001',
        'Scenario Outline: Reject invalid <case>',
        '  Given valid base',
        '  When send <case>',
        '  Then reject',
        '  Examples:',
        '    | case |',
        '    | NULL |',
        '    | NEGATIVE |',
        '    | OVERFLOW |',
        '',
        '@security @negative @CL-002',
        'Scenario: Block unauth',
        '  Given no token',
        '  When call api',
        '  Then reject'
      ].join('\n'),
      [
        'import pytest',
        '',
        '@pytest.mark.negative',
        'def test_reject_invalid():',
        '    assert True',
        '',
        '@pytest.mark.security',
        'def test_block_unauth():',
        '    assert True'
      ].join('\n')
    );

    const res = lintQaIssue('VAL-102', { rootDir: tmpRoot });
    assert.strictEqual(res.valid, true);
    assert.ok(res.warnings.some((w) => w.includes('@pytest.mark.validation')));
    assert.ok(res.warnings.some((w) => w.includes('@pytest.mark.parametrize')));
  });

  await t.test('passes cleanly when @security and @validation Scenario Outline are properly mirrored', () => {
    setupIssue(
      'SEC-103',
      [
        '@api @JIRA-SEC-103',
        'Feature: Full Coverage',
        '',
        '@validation @negative @CL-001',
        'Scenario Outline: Reject invalid <case>',
        '  Given valid base',
        '  When send <case>',
        '  Then reject',
        '  Examples:',
        '    | case |',
        '    | NULL |',
        '    | NEGATIVE |',
        '',
        '@security @negative @CL-002',
        'Scenario: Block IDOR',
        '  Given user A',
        '  When access user B',
        '  Then reject'
      ].join('\n'),
      [
        'import pytest',
        '',
        '@pytest.mark.validation',
        '@pytest.mark.negative',
        '@pytest.mark.parametrize("case", ["NULL", "NEGATIVE"])',
        'def test_reject_invalid(case):',
        '    assert case in ("NULL", "NEGATIVE")',
        '',
        '@pytest.mark.security',
        '@pytest.mark.negative',
        'def test_block_idor():',
        '    assert True'
      ].join('\n')
    );

    const res = lintQaIssue('SEC-103', { rootDir: tmpRoot });
    assert.strictEqual(res.valid, true, JSON.stringify(res.errors));
    assert.strictEqual(res.warnings.length, 0, JSON.stringify(res.warnings));
    assert.strictEqual(res.stats.securityScenarios, 1);
    assert.strictEqual(res.stats.securityTests, 1);
    assert.strictEqual(res.stats.validationScenarios, 1);
    assert.strictEqual(res.stats.parametrizeCount, 1);
  });

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});
