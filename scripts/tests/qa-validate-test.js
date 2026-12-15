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
    fs.writeFileSync(featurePath, feature);
    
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

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
