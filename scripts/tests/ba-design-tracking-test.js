import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { exportTestabilityManifest } from '../../plugins/ba-po/skills/ba-refine/assets/jira-push-spec.js';

const VALIDATOR_PATH = path.resolve('plugins/ba-po/skills/ba-design-tracking/assets/validate-tracking-plan.js');
const TEMPLATE_PATH = path.resolve('plugins/ba-po/skills/ba-design-tracking/assets/tracking-plan-template.json');

function runTrackingValidator(planObj) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-tracking-test-'));
  const planPath = path.join(tmpDir, 'tracking-plan.json');
  fs.writeFileSync(planPath, JSON.stringify(planObj, null, 2), 'utf8');
  const res = spawnSync(process.execPath, [VALIDATOR_PATH, planPath], { encoding: 'utf8' });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  return { exitCode: res.status, report: JSON.parse(res.stdout) };
}

test('ba-design-tracking: validate-tracking-plan.js & manifest sync', async (t) => {
  await t.test('passes on shipped tracking-plan-template.json', () => {
    const res = spawnSync(process.execPath, [VALIDATOR_PATH, TEMPLATE_PATH], { encoding: 'utf8' });
    assert.strictEqual(res.status, 0);
    const report = JSON.parse(res.stdout);
    assert.strictEqual(report.status, 'pass');
    assert.strictEqual(report.failures.length, 0);
  });

  await t.test('fails on invalid io_encapital naming and Iglu URI mismatch', () => {
    const badPlan = {
      tracker: 'snowplow',
      vendor: 'io.encapital',
      events: [
        {
          id: 'TRK-01',
          eventName: 'order_submit',
          igluUri: 'iglu:io.encapital/other_event/jsonschema/1-0-0',
          triggerType: 'api_result',
          triggerCondition: 'Sau khi dat lenh thanh cong',
          platforms: ['WEB'],
          params: [{ name: 'symbol', type: 'string', required: true }]
        }
      ]
    };
    const { exitCode, report } = runTrackingValidator(badPlan);
    assert.strictEqual(exitCode, 1);
    assert.ok(report.failures.some((f) => f.rule === 'snowplow-naming'));
  });

  await t.test('fails when eventName and igluUri schema name do not match', () => {
    const badPlan = {
      tracker: 'snowplow',
      vendor: 'io.encapital',
      events: [
        {
          id: 'TRK-01',
          eventName: 'io_encapital_order_submit',
          igluUri: 'iglu:io.encapital/order_cancel/jsonschema/1-0-0',
          triggerType: 'api_result',
          triggerCondition: 'Sau khi dat lenh thanh cong',
          platforms: ['WEB'],
          params: [{ name: 'symbol', type: 'string', required: true }]
        }
      ]
    };
    const { exitCode, report } = runTrackingValidator(badPlan);
    assert.strictEqual(exitCode, 1);
    assert.ok(report.failures.some((f) => f.rule === 'iglu-name-parity'));
  });

  await t.test('blocks plaintext PII in params and commonContexts', () => {
    const badPlan = {
      tracker: 'snowplow',
      vendor: 'io.encapital',
      commonContexts: [
        {
          entityName: 'io_encapital_user_context',
          fields: ['user_id_hashed', 'cccd']
        }
      ],
      events: [
        {
          id: 'TRK-01',
          eventName: 'io_encapital_order_submit',
          igluUri: 'iglu:io.encapital/order_submit/jsonschema/1-0-0',
          triggerType: 'api_result',
          triggerCondition: 'Sau khi dat lenh thanh cong',
          platforms: ['IOS'],
          params: [{ name: 'otp', type: 'string', required: true }]
        }
      ]
    };
    const { exitCode, report } = runTrackingValidator(badPlan);
    assert.strictEqual(exitCode, 1);
    assert.ok(report.failures.some((f) => f.rule === 'pii-leak'));
    assert.ok(report.failures.some((f) => f.rule === 'pii-leak-context'));
  });

  await t.test('warns on duplicate eventName + triggerType combination', () => {
    const dupPlan = {
      tracker: 'snowplow',
      vendor: 'io.encapital',
      events: [
        {
          id: 'TRK-01',
          eventName: 'io_encapital_order_click',
          igluUri: 'iglu:io.encapital/order_click/jsonschema/1-0-0',
          triggerType: 'click',
          triggerCondition: 'Click nut Mua',
          platforms: ['WEB'],
          params: [{ name: 'side', type: 'string', required: true }],
          linkedAC: ['AC-1.1']
        },
        {
          id: 'TRK-02',
          eventName: 'io_encapital_order_click',
          igluUri: 'iglu:io.encapital/order_click/jsonschema/1-0-0',
          triggerType: 'click',
          triggerCondition: 'Click nut Ban',
          platforms: ['WEB'],
          params: [{ name: 'side', type: 'string', required: true }],
          linkedAC: ['AC-1.2']
        }
      ]
    };
    const { exitCode, report } = runTrackingValidator(dupPlan);
    assert.strictEqual(exitCode, 0);
    assert.ok(report.warnings.some((w) => w.rule === 'duplicate-event-trigger'));
  });

  await t.test('exportTestabilityManifest auto-syncs tracking block when spec/tracking-plan.json exists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-trk-test-'));
    const specDir = path.join(tmpDir, 'spec');
    fs.mkdirSync(specDir);
    const mdPath = path.join(specDir, 'refined.md');
    fs.writeFileSync(mdPath, '## ✅ Acceptance Criteria\n```gherkin\nFeature: Demo\n  Scenario: Happy - Tracking\n    Given A\n    When B\n    Then C\n```\n', 'utf8');
    fs.copyFileSync(TEMPLATE_PATH, path.join(specDir, 'tracking-plan.json'));

    const manifest = exportTestabilityManifest('DEMO-999', fs.readFileSync(mdPath, 'utf8'), mdPath);
    assert.ok(manifest.profiles.includes('TRACKING'));
    assert.strictEqual(manifest.tracking.enabled, true);
    assert.strictEqual(manifest.tracking.tracker, 'snowplow');
    assert.deepStrictEqual(manifest.tracking.eventIds, ['TRK-01']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
