import test from 'node:test';
import assert from 'node:assert';
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('qa-validate.js', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-validate-test-'));
  const testDir = path.join(tmpDir, 'test');
  fs.mkdirSync(testDir, { recursive: true });
  const fixturesDir = path.join(testDir, 'fixtures');
  fs.mkdirSync(fixturesDir, { recursive: true });

  const scriptPath = path.resolve('scripts/qa/qa-validate.js');

  const runValidate = (checklist, feature, grounding = null) => {
    const checklistPath = path.join(testDir, 'checklist.md');
    const featurePath = path.join(testDir, 'test.feature');
    const groundingPath = path.join(fixturesDir, 'data-grounding.json');
    
    fs.writeFileSync(checklistPath, checklist);
    const featureWithHeader = /^\s*Feature:/m.test(feature) ? feature : `@feature\nFeature: Test feature\n${feature}`;
    fs.writeFileSync(featurePath, featureWithHeader);
    
    if (grounding) {
      fs.writeFileSync(groundingPath, typeof grounding === 'string' ? grounding : JSON.stringify(grounding));
    } else {
      if (fs.existsSync(groundingPath)) fs.unlinkSync(groundingPath);
    }

    try {
      const out = execSync(`node ${scriptPath} --checklist ${checklistPath} ${featurePath}`, { encoding: 'utf8' });
      return JSON.parse(out);
    } catch (err) {
      if (err.stdout) return JSON.parse(err.stdout);
      throw err;
    }
  };

  await t.test('passes when all rules are satisfied', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@happy-path @CL-001\nScenario: test\nGiven "0001170086"\nThen no numbers`;
    const grounding = {
      items: [{ kind: 'precondition', verified: true, value: '0001170086' }]
    };
    const res = runValidate(checklist, feature, grounding);
    assert.strictEqual(res.status, 'pass');
    assert.strictEqual(res.failures.length, 0);
  });

  await t.test('fails traceability when @CL tag missing from checklist', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-002\nScenario: test\nThen no numbers`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'fail');
    assert.strictEqual(res.failures[0].rule, 'traceability');
  });

  await t.test('fails G1 when happy-path missing grounding and [DATA-ASSUMED]', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@happy-path @CL-001\nScenario: test\nGiven "123"`;
    const res = runValidate(checklist, feature, null); // No grounding file
    assert.strictEqual(res.status, 'fail');
    assert.ok(res.failures.some(f => f.rule === 'G1'));
  });

  await t.test('passes G1 when happy-path missing grounding but has [DATA-ASSUMED]', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `# [DATA-ASSUMED]\n@happy-path @CL-001\nScenario: test\nGiven "123"`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'pass');
  });

  await t.test('fails G1 when happy-path has grounding file but no verified data matches and no [DATA-ASSUMED]', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@happy-path @CL-001\nScenario: test\nGiven "123"`;
    const grounding = {
      items: [{ kind: 'precondition', verified: true, value: '0001170086' }] // "123" not here
    };
    const res = runValidate(checklist, feature, grounding);
    assert.strictEqual(res.status, 'fail');
    assert.ok(res.failures.some(f => f.rule === 'G1'));
  });

  await t.test('warnings G2 when Then step has numbers but no expected kind in grounding', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-001\nScenario: test\nThen API returns 200`;
    const res = runValidate(checklist, feature, null);
    // Status is pass because G2 is just a warning
    assert.strictEqual(res.status, 'pass');
    assert.ok(res.warnings.some(w => w.rule === 'G2'));
  });

  await t.test('fails missing-examples when Scenario Outline lacks Examples table', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-001\nScenario Outline: test <param>\nGiven user enters <param>\nThen result ok`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'fail');
    assert.ok(res.failures.some(f => f.rule === 'missing-examples'));
  });

  await t.test('passes when Scenario Outline includes Examples table', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-001\nScenario Outline: test <param>\nGiven user enters <param>\nThen result ok\n\nExamples:\n| param |\n| foo |`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'pass');
  });

  await t.test('fails multi-symbol-parameterization when multi-exchange scenario is not an outline', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-001\nScenario: test trading on HOSE and HNX\nGiven market open on HOSE and HNX\nThen result ok`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'fail');
    assert.ok(res.failures.some(f => f.rule === 'multi-symbol-parameterization'));
  });

  await t.test('fails minimum-coverage when AC lacks 3-tier coverage', () => {
    const checklist = `- [P0] AC-1.1 Đặt lệnh cơ bản`;
    const feature = `@happy-path @AC-1.1\nScenario: happy\nGiven order valid\nThen ok\n\n@negative @AC-1.1\nScenario: negative\nGiven order invalid\nThen reject`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'fail');
    assert.ok(res.failures.some(f => f.rule === 'minimum-coverage' && f.message.includes('@boundary/@bva')));
  });

  await t.test('passes minimum-coverage when AC has happy-path, negative, and boundary scenarios', () => {
    const checklist = `- [P0] AC-1.1 Đặt lệnh cơ bản`;
    const feature = `# [DATA-ASSUMED]\n@happy-path @AC-1.1\nScenario: happy\nGiven order valid\nThen ok\n\n@negative @AC-1.1\nScenario: negative\nGiven order invalid\nThen reject\n\n@boundary @AC-1.1\nScenario: boundary\nGiven order max limit\nThen ok`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'pass');
    assert.strictEqual(res.failures.length, 0);
  });

  const runBackstage = ({ feature, manifest, relPath = 'test/backstage/orderForm.feature', extraArgs = [], extraManifestPath }) => {
    const baseDir = fs.mkdtempSync(path.join(tmpDir, 'bs-'));
    const featurePath = path.join(baseDir, relPath);
    fs.mkdirSync(path.dirname(featurePath), { recursive: true });
    fs.writeFileSync(featurePath, feature);
    if (extraManifestPath && manifest !== undefined) {
      const mp = path.join(baseDir, extraManifestPath);
      fs.mkdirSync(path.dirname(mp), { recursive: true });
      fs.writeFileSync(mp, typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    } else if (manifest !== undefined) {
      fs.writeFileSync(path.join(path.dirname(featurePath), 'backstage-manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    }
    const args = [scriptPath, '--backstage', ...extraArgs, featurePath];
    const res = spawnSync(process.execPath, args, { encoding: 'utf8' });
    return { status: res.status, json: JSON.parse(res.stdout), featurePath, baseDir };
  };

  const backstageManifest = (name = 'Investor places a limit buy order', tcId = null) => ({
    issueKey: 'TEST-1',
    features: [{
      module: 'trading',
      backstageFeature: 'test/backstage/orderForm.feature',
      targetRepoPath: 'features/trading/orderForm.feature',
      specTarget: 'apps/web/playwright/tests/orderForm.spec.ts',
      scenarios: [{ name, tcId, linkedCL: ['CL-001'], linkedAC: ['AC-01'] }]
    }]
  });

  await t.test('passes backstage mode for flat path, @tc-PENDING tag and matching manifest', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed\n    | symbol | side | price | quantity |\n    | SSI    | Mua  | 30.50 | 100      |`;
    const manifest = { issueKey: 'TEST-1', scenarios: [{ name: 'Investor places a limit buy order', tcId: null, linkedCL: ['CL-001'], linkedAC: ['AC-01'] }] };
    const res = runBackstage({ feature, manifest });
    assert.strictEqual(res.json.status, 'pass', JSON.stringify(res.json.failures));
    assert.strictEqual(res.json.failures.length, 0);
  });

  await t.test('fails backstage-tc-tag when scenario has no @tc- tag', () => {
    const feature = `@CL-001\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const manifest = { issueKey: 'TEST-1', scenarios: [{ name: 'Investor places a limit buy order', tcId: null, linkedCL: ['CL-001'] }] };
    const res = runBackstage({ feature, manifest });
    assert.strictEqual(res.json.status, 'fail');
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-tc-tag'));
  });

  await t.test('fails backstage-path when file is nested under features/ or module folder', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const manifest = { issueKey: 'TEST-1', scenarios: [{ name: 'Investor places a limit buy order', tcId: null, linkedCL: ['CL-001'] }] };
    const res = runBackstage({ feature, manifest, relPath: 'test/backstage/features/trading/orderForm.feature' });
    assert.strictEqual(res.json.status, 'fail');
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-path'));
  });

  await t.test('fails backstage-manifest-missing when manifest is absent', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: undefined });
    assert.strictEqual(res.json.status, 'fail');
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-manifest-missing'));
  });

  await t.test('fails backstage-manifest-mapping when manifest lacks scenario entry', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const manifest = { issueKey: 'TEST-1', scenarios: [{ name: 'Another scenario', tcId: null, linkedCL: ['CL-001'] }] };
    const res = runBackstage({ feature, manifest });
    assert.strictEqual(res.json.status, 'fail');
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-manifest-mapping'));
  });

  await t.test('passes backstage-language when data table values contain Vietnamese diacritics (e.g. Bán) and header is English', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed\n    | symbol | side | price | quantity |\n    | SSI    | Bán  | 30.50 | 100      |`;
    const manifest = backstageManifest();
    const res = runBackstage({ feature, manifest });
    assert.strictEqual(res.json.status, 'pass', JSON.stringify(res.json.failures));
    assert.ok(!res.json.warnings.some(w => w.rule === 'backstage-language'));
  });

  await t.test('warns backstage-language when data table header contains Vietnamese', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | mã  | giá   | khối lượng |\n    | SSI | 30.50 | 100        |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: backstageManifest() });
    assert.ok(res.json.warnings.some(w => w.rule === 'backstage-language'));
  });

  await t.test('Passes backstage manifest features[] multi-file schema and fails when feature entry missing', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const ok = runBackstage({ feature, manifest: backstageManifest() });
    assert.strictEqual(ok.json.status, 'pass', JSON.stringify(ok.json.failures));
    const missingManifest = backstageManifest();
    missingManifest.features[0].backstageFeature = 'test/backstage/otherFile.feature';
    const missing = runBackstage({ feature, manifest: missingManifest });
    assert.strictEqual(missing.json.status, 'fail');
    assert.ok(missing.json.failures.some(f => f.rule === 'backstage-manifest-feature-missing'));
  });

  await t.test('fails backstage-filename when basename is not camelCase', () => {
    const feature = `Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: backstageManifest(), relPath: 'test/backstage/OrderForm.feature' });
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-filename'));
  });

  await t.test('fails backstage-comment when feature contains # comment', () => {
    const feature = `Feature: Order placement\n# ghi chú\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: backstageManifest() });
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-comment'));
  });

  await t.test('fails backstage-forbidden-tag when scenario contains @CL/@AC/@JIRA tags', () => {
    const feature = `Feature: Order placement\n@tc-PENDING @CL-001\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: backstageManifest() });
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-forbidden-tag'));
  });

  await t.test('rejects lowercase @tc-pending and multiple @tc tags; warns tcId mismatch with null', () => {
    const feature = `Feature: Order placement\n@tc-pending\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const res = runBackstage({ feature, manifest: backstageManifest() });
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-tc-tag'));

    const featureMultiple = `Feature: Order placement\n@tc-PENDING @tc-123\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const resMulti = runBackstage({ feature: featureMultiple, manifest: backstageManifest() });
    assert.ok(resMulti.json.failures.some(f => f.rule === 'backstage-tc-tag'));

    const featureMismatch = `Feature: Order placement\n@tc-123\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const resMismatch = runBackstage({ feature: featureMismatch, manifest: backstageManifest() });
    assert.ok(resMismatch.json.warnings.some(w => w.rule === 'backstage-tc-mismatch'));
  });

  await t.test('fails backstage-tc-duplicate when two scenarios share a real @tc-<id>', () => {
    const feature = `Feature: Order placement\n@tc-123\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed\n\n@tc-123\nScenario: Investor places a limit sell order\n  When I place a limit sell order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed`;
    const manifest = { issueKey: 'TEST-1', features: [{ module: 'trading', backstageFeature: 'test/backstage/orderForm.feature', scenarios: [{ name: 'Investor places a limit buy order', tcId: '123', linkedCL: ['CL-001'] }, { name: 'Investor places a limit sell order', tcId: '123', linkedCL: ['CL-002'] }] }] };
    const res = runBackstage({ feature, manifest });
    assert.ok(res.json.failures.some(f => f.rule === 'backstage-tc-duplicate'));
  });

  await t.test('directory mode skips backstage/ and explicit backstage path without flag fails clear', () => {
    const base = fs.mkdtempSync(path.join(tmpDir, 'dir-'));
    const testDir = path.join(base, 'test');
    fs.mkdirSync(path.join(testDir, 'backstage'), { recursive: true });
    fs.writeFileSync(path.join(testDir, 'issue.feature'), '@CL-001\nFeature: Vietnamese feature\n  @CL-001\n  Scenario: Happy flow\n    Given market is open\n    Then order accepted');
    fs.writeFileSync(path.join(testDir, 'backstage', 'orderForm.feature'), 'Feature: Order placement\n@tc-PENDING\nScenario: Investor places a limit buy order\n  When I place a limit buy order as followed\n    | symbol | price | quantity |\n    | SSI    | 30.50 | 100      |\n  Then I see the order in the order book as followed');
    fs.writeFileSync(path.join(testDir, 'backstage', 'backstage-manifest.json'), JSON.stringify(backstageManifest()));
    const dirRes = spawnSync(process.execPath, [scriptPath, testDir], { encoding: 'utf8' });
    const dirJson = JSON.parse(dirRes.stdout);
    assert.strictEqual(dirJson.status, 'pass', JSON.stringify(dirJson.failures));
    assert.strictEqual(dirJson.filesChecked, 1);
    const needFlag = spawnSync(process.execPath, [scriptPath, path.join(testDir, 'backstage', 'orderForm.feature')], { encoding: 'utf8' });
    assert.strictEqual(needFlag.status, 1);
    const needFlagJson = JSON.parse(needFlag.stdout);
    assert.ok(needFlagJson.failures.some(f => f.rule === 'backstage-flag-required'));
  });

  await t.test('warns ee-step-length/ee-symbolic-data on legacy feature content', () => {
    const checklist = `- [P0] CL-001 test`;
    const feature = `@CL-001\nScenario: test long flow\nGiven step 1\nAnd step 2\nAnd step 3\nWhen step 4\nAnd step 5\nAnd step 6\nThen step 7\nAnd step 8\nAnd result "VUOT_HAN_MUC"`;
    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'pass');
    assert.ok(res.warnings.some(w => w.rule === 'ee-step-length'));
    assert.ok(res.warnings.some(w => w.rule === 'ee-symbolic-data'));
  });

  await t.test('enforces tracking-coverage and tracking-negative-coverage when spec/tracking-plan.json exists', () => {
    const issueDir = fs.mkdtempSync(path.join(tmpDir, 'trk-issue-'));
    const specDir = path.join(issueDir, 'spec');
    const testDir = path.join(issueDir, 'test');
    fs.mkdirSync(specDir);
    fs.mkdirSync(testDir);
    fs.writeFileSync(
      path.join(specDir, 'tracking-plan.json'),
      JSON.stringify({
        tracker: 'snowplow',
        vendor: 'io.encapital',
        events: [{ id: 'TRK-01', eventName: 'io_encapital_order_submit' }]
      })
    );
    const clPath = path.join(testDir, 'checklist.md');
    const featPath = path.join(testDir, 'TRK-1.feature');
    fs.writeFileSync(clPath, '- [P0] CL-001 @AC-4.1 Tracking\n- [P0] CL-002 @AC-4.1 Non-fire\n- [P0] CL-003 @AC-4.1 Boundary\n');

    // Missing @TRK-01 -> must fail tracking-coverage
    fs.writeFileSync(
      featPath,
      '@tracking @JIRA-TRK-1\nFeature: Tracking\n\n# [DATA-ASSUMED]\n@happy-path @tracking @CL-001 @AC-4.1\nScenario: happy\nGiven ok\nThen sent\n\n@negative @tracking @CL-002 @AC-4.1\nScenario: neg\nGiven invalid\nThen not sent\n\n@boundary @tracking @CL-003 @AC-4.1\nScenario: bva\nGiven double tap\nThen once\n'
    );
    const failRes = spawnSync(process.execPath, [scriptPath, '--checklist', clPath, featPath], { encoding: 'utf8' });
    const failJson = JSON.parse(failRes.stdout);
    assert.strictEqual(failJson.status, 'fail');
    assert.ok(failJson.failures.some(f => f.rule === 'tracking-coverage'));

    // With @TRK-01 and @negative -> must pass
    fs.writeFileSync(
      featPath,
      '@tracking @JIRA-TRK-1\nFeature: Tracking\n\n# [DATA-ASSUMED]\n@happy-path @tracking @CL-001 @AC-4.1 @TRK-01\nScenario: happy\nGiven ok\nThen sent\n\n@negative @tracking @CL-002 @AC-4.1 @TRK-01\nScenario: neg\nGiven invalid\nThen not sent\n\n@boundary @tracking @CL-003 @AC-4.1 @TRK-01\nScenario: bva\nGiven double tap\nThen once\n'
    );
    const passRes = spawnSync(process.execPath, [scriptPath, '--checklist', clPath, featPath], { encoding: 'utf8' });
    const passJson = JSON.parse(passRes.stdout);
    assert.strictEqual(passJson.status, 'pass');
  });

  await t.test('enforces security-coverage, input-field-inventory and input-validation-coverage for API/WS TEST_PROFILE', () => {
    const checklistMissingInventory = [
      '<!-- TEST_PROFILE: QA-PROFILE-API -->',
      '- [P0] CL-001 @AC-01 Happy order',
      '- [P0] CL-002 @AC-01 Negative order',
      '- [P0] CL-003 @AC-01 Boundary order'
    ].join('\n');

    const featureMissingSecAndVal = [
      '@api @JIRA-SEC-1',
      'Feature: Order API',
      '',
      '# [DATA-ASSUMED]',
      '@happy-path @CL-001 @AC-01',
      'Scenario: happy',
      'Given valid payload',
      'When submit',
      'Then returns ok',
      '',
      '@negative @CL-002 @AC-01',
      'Scenario: negative',
      'Given bad payload',
      'When submit',
      'Then returns error',
      '',
      '@boundary @CL-003 @AC-01',
      'Scenario: boundary',
      'Given max qty',
      'When submit',
      'Then returns ok'
    ].join('\n');

    const failRes = runValidate(checklistMissingInventory, featureMissingSecAndVal, null);
    assert.strictEqual(failRes.status, 'fail');
    assert.ok(failRes.failures.some(f => f.rule === 'security-coverage'));
    assert.ok(failRes.failures.some(f => f.rule === 'input-field-inventory'));
    assert.ok(failRes.failures.some(f => f.rule === 'input-validation-coverage'));

    const checklistComplete = [
      '<!-- TEST_PROFILE: QA-PROFILE-API -->',
      '## Input Field Inventory',
      '| # | Field | Type | Required |',
      '| 1 | symbol | Identifier | Yes |',
      '- [P0] CL-001 @AC-01 Happy',
      '- [P0] CL-002 @AC-01 Validation',
      '- [P0] CL-003 @AC-01 Security'
    ].join('\n');

    const featureComplete = [
      '@api @JIRA-SEC-1',
      'Feature: Order API',
      '',
      '# [DATA-ASSUMED]',
      '@happy-path @CL-001 @AC-01',
      'Scenario: happy',
      'Given valid payload',
      'When submit',
      'Then returns ok',
      '',
      '@validation @negative @edge-case @CL-002 @AC-01',
      'Scenario Outline: reject invalid field <case>',
      'Given valid base payload',
      'When mutate field with <case>',
      'Then reject request',
      'Examples:',
      '  | case |',
      '  | OMITTED |',
      '  | NULL |',
      '',
      '@security @negative @CL-003 @AC-01',
      'Scenario: block IDOR',
      'Given user A token',
      'When access user B order',
      'Then reject forbidden'
    ].join('\n');

    const passRes = runValidate(checklistComplete, featureComplete, null);
    assert.strictEqual(passRes.status, 'pass', JSON.stringify(passRes.failures));
    assert.strictEqual(passRes.warnings.filter(w => w.rule === 'validation-examples-depth').length, 0);
  });

  await t.test('warns when @validation Scenario Outline has fewer than 2 Examples rows', () => {
    const checklist = [
      '<!-- TEST_PROFILE: QA-PROFILE-WS -->',
      '## Input Field Inventory',
      '- [P0] CL-001 @AC-01 Validation',
      '- [P0] CL-002 @AC-01 Security',
      '- [P0] CL-003 @AC-01 Happy'
    ].join('\n');

    const feature = [
      '@websocket @JIRA-WS-1',
      'Feature: WS stream',
      '',
      '# [DATA-ASSUMED]',
      '@happy-path @CL-003 @AC-01',
      'Scenario: happy',
      'Given connected',
      'When subscribe',
      'Then ack received',
      '',
      '@validation @negative @edge-case @CL-001 @AC-01',
      'Scenario Outline: invalid frame <kind>',
      'Given connected',
      'When send <kind>',
      'Then error returned',
      'Examples:',
      '  | kind |',
      '  | MALFORMED_JSON |',
      '',
      '@security @negative @CL-002 @AC-01',
      'Scenario: block CSWSH',
      'Given evil origin',
      'When handshake',
      'Then rejected'
    ].join('\n');

    const res = runValidate(checklist, feature, null);
    assert.strictEqual(res.status, 'pass', JSON.stringify(res.failures));
    assert.ok(res.warnings.some(w => w.rule === 'validation-examples-depth'));
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
