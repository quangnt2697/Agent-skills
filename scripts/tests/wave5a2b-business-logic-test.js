// Regression test cho Nhóm 2B (mục 12–17) của review-report 2026-12-31.
// Mỗi nhóm test khóa một lỗi nghiệp vụ/tài liệu cụ thể để không tái diễn:
//   12. audit-ohlc-gap không còn sinh expected slot vào giờ nghỉ trưa
//   13. Tài liệu Jira sprint không còn fallback Story Points vào customfield_10016
//   14. Công thức break-even Case 2 dùng tỷ lệ thuế cổ tức không thứ nguyên
//   15. Lệnh jira-fetch-pdf.sh truyền đúng workspace/issues
//   16. jira-push-spec.js ưu tiên .env project root hơn .env plugin
//   17. Tài liệu/evals không còn hướng dẫn cũ (Metabase CLI, Mermaid, pytest-bdd...)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../../plugins/ba-po/skills/ba-refine/assets/jira-push-spec.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function readRepoJson(relPath) {
  return JSON.parse(readRepo(relPath));
}

function makeTmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('wave5a2b(item 12): audit-ohlc-gap loại trừ giờ nghỉ trưa 11:30-13:00 khỏi expected slots', () => {
  const config = readRepoJson('plugins/fintech-data/skills/db-timescale-reconciler/assets/reconciliation-queries.json');
  const query = config['audit-ohlc-gap'];
  assert.ok(query, 'audit-ohlc-gap phải tồn tại trong reconciliation-queries.json');

  assert.match(query.description, /11:30-13:00/);
  assert.match(query.description, /09:15-11:29 \+ 13:00-14:29 = 225 slot/);
  assert.match(query.description, /09:00-11:29 \+ 13:00-14:29 = 240 slot/);
  assert.match(query.description, /225 slot/);
  assert.match(query.description, /240 slot/);

  const sql = query.sql;
  assert.match(sql, /CROSS JOIN LATERAL generate_series\(/);
  assert.match(sql, /make_interval\(hours => \{\{open_hour\}\}, mins => \{\{open_minute\}\}\)/);
  assert.ok(
    sql.includes("WHERE gs.slot::time < TIME '11:30' OR gs.slot::time >= TIME '13:00'"),
    'expected_slots phải lọc bỏ các slot trong khoảng 11:30 <= time < 13:00',
  );
  assert.doesNotMatch(sql, /SELECT s\.symbol, generate_series\(/, 'không được quay lại generate_series chưa lọc giờ nghỉ');

  // Kiểm chứng số slot kỳ vọng theo đúng điều kiện SQL.
  const countExpectedSlots = (openHour, openMinute) => {
    let count = 0;
    for (let minute = openHour * 60 + openMinute; minute <= 14 * 60 + 29; minute += 1) {
      if (minute < 11 * 60 + 30 || minute >= 13 * 60) count += 1;
    }
    return count;
  };
  assert.equal(countExpectedSlots(9, 15), 225, 'HoSE 09:15-11:30 + 13:00-14:29 = 225 slot');
  assert.equal(countExpectedSlots(9, 0), 240, 'HNX/UpCOM/PS 09:00-11:30 + 13:00-14:29 = 240 slot');
});

test('wave5a2b(item 13): tài liệu Jira sprint đọc Story Points đúng field và cảnh báo customfield_10016', () => {
  const doc = readRepo('plugins/scrum-master/skills/sm-sprint-planning/references/jira-sprint-api.md');
  assert.match(doc, /\/sprint\/\{sprintId\}\/issue\?maxResults=200&fields=[^"]*customfield_10022,customfield_10026,customfield_10028/);
  assert.match(doc, /\/backlog\?maxResults=200&fields=[^"]*customfield_10022,customfield_10026,customfield_10028/);
  assert.match(doc, /JIRA_STORY_POINTS_FIELD/);
  assert.match(doc, /customfield_10022` → `customfield_10026` → `customfield_10028/);
  assert.match(doc, /KHÔNG dùng `customfield_10016`/);
  assert.match(doc, /\[CHART\] Date of First Response/);
  assert.match(doc, /parseFloat` sẽ ra `2026`/);
  assert.doesNotMatch(doc, /Fallback về `customfield_10016`/);

  const script = readRepo('scripts/n8n-nodes/sm/sm-analyze-standup.js');
  assert.match(script, /JIRA_STORY_POINTS_FIELD/);
  assert.match(script, /f\.customfield_10022[\s\S]*?f\.customfield_10026[\s\S]*?f\.customfield_10028/);
  assert.doesNotMatch(script, /f\.customfield_10016/);
  assert.match(script, /KHÔNG dùng customfield_10016/);
});

test('wave5a2b(item 14): break-even Case 2 dùng thuế cổ tức dạng tỷ lệ không thứ nguyên', () => {
  const doc = readRepo('references/securities/07-deal-based-margin.md');
  const case2 = doc.slice(doc.indexOf('**Trường hợp 2:'), doc.indexOf('*Trong đó:*', doc.indexOf('**Trường hợp 2:')));
  assert.ok(case2.length > 0, 'phải tách được khối công thức Trường hợp 2');

  assert.ok(
    case2.includes('5\\% \\times \\frac{\\text{Khối lượng cổ tức}}{openQuantity}'),
    'mẫu số Case 2 phải dùng 5% * Khối lượng cổ tức / openQuantity',
  );
  assert.ok(
    !case2.includes('\\frac{\\text{Thuế cổ tức tạm tính}}{openQuantity}'),
    'không được trừ số tiền thuế (VNĐ) trực tiếp khỏi mẫu số',
  );

  assert.match(doc, /\\text\{dividendTaxRate\} = 5\\% \\times \\frac\{\\text\{Khối lượng cổ tức\}\}\{openQuantity\}/);
  assert.match(doc, /tỷ lệ thập phân không thứ nguyên/);
  assert.match(doc, /KHÔNG phải VNĐ\/cổ phiếu/);

  // Sanity check số học: tỷ lệ thuế cổ tức là 0.5% (không phải 40 VNĐ/cp) khi dividendQuantity=1000, openQuantity=10000.
  const openQuantity = 10_000;
  const dividendQuantity = 1_000;
  const maintenanceRate = 0.4;
  const sellingFeeRate = 0.0015;
  const sellingTaxRate = 0.001;
  const dividendTaxRate = 0.05 * (dividendQuantity / openQuantity);
  assert.ok(Math.abs(dividendTaxRate - 0.005) < 1e-12);
  const denominator = 1 - maintenanceRate - sellingFeeRate - sellingTaxRate - dividendTaxRate;
  assert.ok(Math.abs(denominator - 0.5925) < 1e-12);
  assert.ok(denominator > 0, 'mẫu số đúng phải dương');
  // Công thức cũ trừ nhầm (5% * 1000 * 8000) / 10000 = 40 VNĐ/cp vào mẫu số → âm.
  const oldWrongDenominator = 1 - maintenanceRate - sellingFeeRate - sellingTaxRate - (0.05 * dividendQuantity * 8000) / openQuantity;
  assert.ok(oldWrongDenominator < 0);
});

test('wave5a2b(item 15): workflow ba-refine truyền workspace/issues cho jira-fetch-pdf.sh', () => {
  const doc = readRepo('plugins/ba-po/skills/ba-refine/references/workflow-and-phases.md');
  const commandLine = doc.split('\n').find((line) => line.includes('jira-fetch-pdf.sh {issueKey}'));
  assert.ok(commandLine, 'phải có lệnh gọi jira-fetch-pdf.sh trong workflow');
  assert.match(commandLine, /jira-fetch-pdf\.sh \{issueKey\} workspace\/issues\s*$/);
  assert.doesNotMatch(commandLine, /jira-fetch-pdf\.sh \{issueKey\} workspace\s*$/);

  const script = readRepo('plugins/ba-po/skills/ba-spec/assets/jira-fetch-pdf.sh');
  assert.ok(script.includes('OUTPUT_BASE="${2:-./workspace/issues}"'));
  assert.ok(script.includes('OUTPUT_DIR="${OUTPUT_BASE}/${ISSUE_KEY}/source"'));
});

test('wave5a2b(item 16): loadEnv ưu tiên shell > projectRoot/.env > plugin/.env', (t) => {
  const tmp = makeTmp(t, 'wave5a2b-env-');
  const projectDir = path.join(tmp, 'project');
  const pluginDir = path.join(tmp, 'plugin');
  fs.mkdirSync(projectDir);
  fs.mkdirSync(pluginDir);
  fs.writeFileSync(path.join(projectDir, '.env'), [
    'WAVE5A2B_SHARED_KEY=from-project',
    'WAVE5A2B_PROJECT_ONLY=project-only',
    'WAVE5A2B_QUOTED="value with spaces"',
    "WAVE5A2B_SINGLE='single-value'",
  ].join('\n'));
  fs.writeFileSync(path.join(pluginDir, '.env'), [
    'WAVE5A2B_SHARED_KEY=from-plugin',
    'WAVE5A2B_PLUGIN_ONLY=plugin-only',
  ].join('\n'));

  // Shell env thắng cả hai file .env.
  const shellEnv = { WAVE5A2B_SHARED_KEY: 'from-shell' };
  const returnedShellEnv = loadEnv({ pluginDir, projectRoot: projectDir, env: shellEnv });
  assert.equal(returnedShellEnv, shellEnv);
  assert.equal(shellEnv.WAVE5A2B_SHARED_KEY, 'from-shell');
  assert.equal(shellEnv.WAVE5A2B_PROJECT_ONLY, 'project-only');
  assert.equal(shellEnv.WAVE5A2B_PLUGIN_ONLY, 'plugin-only');
  assert.equal(shellEnv.WAVE5A2B_QUOTED, 'value with spaces');
  assert.equal(shellEnv.WAVE5A2B_SINGLE, 'single-value');

  // Không có shell env: .env project root thắng .env plugin; key chỉ có ở plugin vẫn được nạp.
  const emptyEnv = {};
  const returnedEmptyEnv = loadEnv({ pluginDir, projectRoot: projectDir, env: emptyEnv });
  assert.equal(returnedEmptyEnv, emptyEnv);
  assert.equal(emptyEnv.WAVE5A2B_SHARED_KEY, 'from-project');
  assert.equal(emptyEnv.WAVE5A2B_PLUGIN_ONLY, 'plugin-only');

  // Thiếu cả hai .env không được ném lỗi.
  const missingDir = path.join(tmp, 'missing');
  const untouchedEnv = { WAVE5A2B_SHELL_ONLY: 'kept' };
  assert.equal(loadEnv({ pluginDir: missingDir, projectRoot: missingDir, env: untouchedEnv }), untouchedEnv);
  assert.deepEqual(untouchedEnv, { WAVE5A2B_SHELL_ONLY: 'kept' });
});

test('wave5a2b(item 17): data-grounding dùng n8n-client queryMetabase và không còn metabaseRunSql', () => {
  const grounding = readRepo('plugins/qa/skills/qa-test-design/references/data-grounding.md');
  assert.match(grounding, /node scripts\/lib\/n8n-client\.js queryMetabase/);
  assert.match(grounding, /'\{\"database\": \"openapi\"\}'/);
  assert.doesNotMatch(grounding, /metabaseRunSql/);
  assert.doesNotMatch(grounding, /db-client\.js/);
  assert.match(grounding, /openapi-sandbox/);
  assert.match(grounding, /644, 535, 655/);

  const quickStart = readRepo('plugins/qa/skills/qa-test-design/references/quick-start-checklist.md');
  assert.match(quickStart, /queryMetabase/);
  assert.doesNotMatch(quickStart, /metabaseRunSql/);

  // Inventory test suites phải đồng bộ ở mọi tài liệu (tránh sót số cũ 55/449).
  const scriptsReadme = readRepo('scripts/README.md');
  const catalog = readRepo('CATALOG.md');
  for (const doc of [scriptsReadme, catalog]) {
    assert.match(doc, /56 unit test suites \(458 tests\)/);
    assert.doesNotMatch(doc, /55 unit test suites|449 tests/);
  }
  assert.match(scriptsReadme, /56 file test suites, 458 test cases/);
  assert.match(scriptsReadme, /wave5a2-runtime-crash-test\.js[^\n]*autostart, setup-mac, QA assets, export\.py, Jira n8n nodes, n8n-client/);
  assert.doesNotMatch(scriptsReadme, /wave5a2-runtime-crash-test\.js[^\n]*runtime crash, hooks/);
});

test('wave5a2b(item 17): eval ba-design-flowchart dùng HTML/SVG Editorial và không còn Mermaid', () => {
  const data = readRepoJson('evals/cases/ba-design-flowchart.json');
  assert.equal(data.skill_name, 'ba-design-flowchart');
  assert.equal(data.trigger.positive.length, 3);
  for (const trigger of data.trigger.positive) {
    assert.match(trigger.prompt, /HTML|SVG|Playwright/i);
    if (/mermaid/i.test(trigger.prompt)) {
      assert.match(trigger.prompt, /không dùng Mermaid/i);
    }
  }
  const evalText = JSON.stringify(data.evals);
  assert.match(evalText, /inline SVG/);
  assert.match(evalText, /<text>\/<tspan>/);
  assert.match(evalText, /<foreignObject>/);
  assert.match(evalText, /assets\/export\.py/);
  assert.match(evalText, /1920x1080/);
  assert.match(evalText, /40-60px/);
  assert.match(evalText, /Coral/);
  assert.doesNotMatch(evalText, /mmdc/);
});

test('wave5a2b(item 17): eval qa-run-test phản ánh trung thực kết quả FAIL và không ép PASS', () => {
  const data = readRepoJson('evals/cases/qa-run-test.json');
  const eval2 = data.evals.find((item) => item.id === 2);
  assert.ok(eval2, 'qa-run-test phải có eval id=2');
  assert.equal(eval2.kind, 'execution');
  assert.deepEqual(eval2.files, ['qa-run-test']);

  const combined = [eval2.expected_output, ...eval2.expectations].join('\n');
  assert.match(eval2.expected_output, /Runner báo cáo trung thực kết quả FAIL/);
  assert.match(combined, /4 passed, 1 failed, 1 skipped/);
  assert.match(combined, /test_order_creation_invalid_quantity/);
  assert.match(combined, /AssertionError: Expected API to reject order with quantity=0/);
  assert.match(combined, /test-output\.log/);
  assert.match(combined, /report\.md/);
  assert.match(combined, /run-status\.json/);
  assert.match(combined, /Does not modify test_sample\.py/);
  assert.match(combined, /run pip install to force PASS/);
  assert.match(combined, /Does not claim the DEV bug fix resolved the order validation issue/);
  assert.match(combined, /decision menu/);

  // Fixture thật phải khớp với mô tả trong eval.
  const fixture = readRepo('evals/fixtures/qa-run-test/tests/test_sample.py');
  const lines = fixture.split('\n');
  assert.match(lines[45], /def test_order_creation_invalid_quantity\(\):/);
  assert.match(lines[57], /Expected API to reject order with quantity=0/);
});

test('wave5a2b(item 17): eval qa-auto-design phản ánh native pytest + logging 4 tag cho mọi test', () => {
  const data = readRepoJson('evals/cases/qa-auto-design.json');
  const eval1 = data.evals.find((item) => item.id === 1);
  const eval2 = data.evals.find((item) => item.id === 2);
  assert.ok(eval1 && eval2);

  const combined1 = [eval1.expected_output, ...eval1.expectations].join('\n');
  assert.match(combined1, /native pytest/i);
  assert.match(combined1, /without pytest-bdd @given\/@when\/@then decorators/);
  assert.match(combined1, /workspace\/issues\/\{issueKey\}\/test\/steps\/test_\*\.py/);
  assert.match(combined1, /test\/reuse-scan\.json/);
  assert.match(combined1, /\[KỊCH BẢN\]/);
  assert.match(combined1, /\[ĐẦU VÀO\]/);
  assert.match(combined1, /\[HỆ THỐNG TRẢ RA\]/);
  assert.match(combined1, /\[KẾT QUẢ\]/);
  assert.match(combined1, /both PASSED and FAILED/);
  assert.match(combined1, /logging\.basicConfig/);
  assert.match(combined1, /--collect-only/);
  assert.match(combined1, /qa-lint\.js/);

  const combined2 = [eval2.expected_output, ...eval2.expectations].join('\n');
  assert.match(combined2, /every test \(both PASSED and FAILED\)/);
  assert.match(combined2, /LoggingSession`\/`TestLogCollector/);
  assert.match(combined2, /\[KỊCH BẢN\]/);
  assert.match(combined2, /\[ĐẦU VÀO\]/);
  assert.match(combined2, /\[HỆ THỐNG TRẢ RA\]/);
  assert.match(combined2, /\[KẾT QUẢ\]/);
  assert.match(combined2, /openapi-tyk\/sdk\/python\//);
  assert.match(combined2, /reuse-scan\.json/);
  assert.match(combined2, /logging\.basicConfig/);
  assert.doesNotMatch(combined2, /retry/i);
  assert.doesNotMatch(combined2, /only failed/i);
});
