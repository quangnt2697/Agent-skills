import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFileLineRefs,
  parseDiffHunks,
  validateReviewDiffLines
} from '../validators/validate-review-diff-lines.js';

const SAMPLE_DIFF = [
  'diff --git a/src/order.ts b/src/order.ts',
  '--- a/src/order.ts',
  '+++ b/src/order.ts',
  '@@ -10,4 +10,6 @@ export function placeOrder() {',
  '   const qty = 100;',
  '+  if (qty <= 0) throw new Error("invalid");',
  '+  return submit(qty);',
  ' }',
  ''
].join('\n');

test('validate-review-diff-lines: parses hunks and passes grounded refs', () => {
  const hunks = parseDiffHunks(SAMPLE_DIFF);
  assert.deepEqual(hunks.get('src/order.ts'), [{ start: 10, end: 15 }]);

  const goodReport = [
    '### Finding 1',
    '- Vị trí: `src/order.ts:12` — Thiếu kiểm tra bước khối lượng lô chẵn HOSE.',
    '- Báo cáo lưu tại `workspace/issues/STK-1/trace/code-review-report.md`.'
  ].join('\n');

  const refs = extractFileLineRefs(goodReport);
  assert.equal(refs.length, 1);

  const res = validateReviewDiffLines(SAMPLE_DIFF, goodReport);
  assert.equal(res.valid, true);
  assert.equal(res.checkedRefs, 1);
});

test('validate-review-diff-lines: flags Ground A hallucinations (file not in diff & line outside hunk)', () => {
  const badReport = [
    '- [Critical] `src/nonexistent.ts:5` — File không có trong diff.',
    '- [Required] `src/order.ts:95` — Dòng nằm ngoài hunk thay đổi.'
  ].join('\n');

  const res = validateReviewDiffLines(SAMPLE_DIFF, badReport, { margin: 2 });
  assert.equal(res.valid, false);
  assert.equal(res.violations.length, 2);
  assert.equal(res.violations[0].ground, 'GROUND_A_FILE_NOT_IN_DIFF');
  assert.equal(res.violations[1].ground, 'GROUND_A_LINE_OUTSIDE_HUNK');
});
