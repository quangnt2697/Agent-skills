import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanUnifiedDiff, scanFilesPath } from '../validators/check-silencing-guard.js';

test('check-silencing-guard: bắt skip test, tắt linter, empty catch và xóa assertion', async (t) => {
  await t.test('detects test-skip, linter-disable, empty-catch, and assert-deleted in diff', () => {
    const diff = [
      '+++ b/tests/test_order_submit.py',
      '@@ -10,4 +10,6 @@',
      '+@pytest.mark.skip',
      '+def test_flaky():',
      '+    try:',
      '+        do_work()',
      '+    except Exception: pass',
      '-    assert resp.status_code == 200',
      '+++ b/src/order.ts',
      '@@ -20,1 +20,2 @@',
      '+// @ts-ignore',
      '+const x: any = payload;'
    ].join('\n');

    const res = scanUnifiedDiff(diff);
    assert.strictEqual(res.status, 'fail');
    const cats = new Set(res.findings.map((f) => f.category));
    assert.ok(cats.has('test-skip'));
    assert.ok(cats.has('empty-catch'));
    assert.ok(cats.has('assert-deleted'));
    assert.ok(cats.has('linter-disable'));
  });

  await t.test('allows justified skip/ignore with ticket ID or reason and passes clean assertion replacement', () => {
    const diff = [
      '+++ b/tests/order.test.js',
      '@@ -5,2 +5,2 @@',
      '-expect(res.ok).toBe(true);',
      '+expect(res.status).toBe(200);',
      '+// eslint-disable-next-line no-console -- TODO(G3PTP-101): debug log'
    ].join('\n');

    const res = scanUnifiedDiff(diff);
    assert.strictEqual(res.status, 'pass');
    assert.strictEqual(res.findings.length, 0);
  });

  await t.test('scanFilesPath detects skipped tests and multi-line empty catches in directory', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silence-guard-'));
    try {
      fs.writeFileSync(path.join(tmp, 'test_sample.py'), '@pytest.mark.xfail\ndef test_a():\n    try:\n        work()\n    except Exception:\n        pass\n');
      const res = scanFilesPath(tmp);
      assert.strictEqual(res.status, 'fail');
      const cats = new Set(res.findings.map((f) => f.category));
      assert.ok(cats.has('test-skip'));
      assert.ok(cats.has('empty-catch'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('detects multi-line empty catch in Python/JS diffs and avoids false positive on pytest.raises', () => {
    const diff = [
      '+++ b/tests/test_multiline.py',
      '@@ -1,3 +1,5 @@',
      '-    assert res == 1',
      '+    with pytest.raises(ValueError):',
      '+        call_invalid()',
      '+    except Exception:',
      '+        pass',
      '+++ b/tests/multiline.test.js',
      '@@ -1,2 +1,4 @@',
      '+  } catch (e) {',
      '+  }'
    ].join('\n');

    const res = scanUnifiedDiff(diff);
    assert.strictEqual(res.status, 'fail');
    assert.strictEqual(res.findings.filter((f) => f.category === 'empty-catch').length, 2);
    assert.strictEqual(res.findings.some((f) => f.category === 'assert-deleted'), false);
  });
});
