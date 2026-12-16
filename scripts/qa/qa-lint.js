#!/usr/bin/env node
/**
 * QA Lint (`scripts/qa/qa-lint.js`) — kiểm tra tất định mã test đã sinh.
 * Dùng: node scripts/qa/qa-lint.js {issueKey}
 * Quy tắc:
 * - Đủ số test so với Scenario; cấm sleep/mock; cấm URL hardcode; assert chỉ ở file test_*.py (không ở POM/Service).
 * - Web UI Locator Gate (khi có pages/*.py hoặc import playwright):
 *   + Bắt buộc tồn tại `test/fixtures/locators.json` hợp lệ (không suy đoán locator).
 *   + Cấm XPath tuyệt đối (`/html/body/...`).
 *   + Cấm selector CSS sai tag chuẩn (VD: `combobox[...]`, `textbox[...]` thay vì `[role="combobox"]`).
 *   + Cảnh báo accessible name dính tên icon AntD (`name="team ..."`, `name="transaction ..."`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function lintQaIssue(issueKey, { rootDir = process.cwd() } = {}) {
  const base = path.join(rootDir, 'workspace/issues', issueKey, 'test');
  const featurePath = path.join(base, `${issueKey}.feature`);
  const stepsDir = path.join(base, 'steps');
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(featurePath)) errors.push(`Thiếu ${path.relative(rootDir, featurePath)}`);
  if (!fs.existsSync(stepsDir)) errors.push(`Thiếu thư mục ${path.relative(rootDir, stepsDir)}`);
  if (errors.length) {
    return { valid: false, errors, warnings, stats: { tests: 0, scenarios: 0, pyFiles: 0, isWebUi: false } };
  }

  const scenarios = (fs.readFileSync(featurePath, 'utf8').match(/^\s*Scenario(?: Outline)?:/gm) || []).length;
  const pyFiles = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '__pycache__') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.py')) pyFiles.push(p);
    }
  })(stepsDir);

  let tests = 0;
  let isWebUi = false;

  for (const f of pyFiles) {
    const rel = path.relative(rootDir, f);
    const text = fs.readFileSync(f, 'utf8');
    const normRel = rel.replace(/\\/g, '/');
    const isTest = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(normRel);
    const isPageObject = normRel.includes('/pages/');

    if (isPageObject || /\bfrom\s+playwright\b|\bimport\s+playwright\b/.test(text)) {
      isWebUi = true;
    }

    if (isTest) tests += (text.match(/^\s*(?:async\s+)?def\s+test_\w+/gm) || []).length;
    if (/\btime\.sleep\(|\bwaitForTimeout\(|\bwait_for_timeout\(/.test(text)) errors.push(`${rel}: cấm sleep/wait_for_timeout`);
    if (/\b(unittest\.mock|MagicMock|monkeypatch\.setattr|@patch)\b/.test(text)) errors.push(`${rel}: cấm mock`);
    if (/https?:\/\/|wss?:\/\//.test(text.replace(/^\s*#.*$/gm, ''))) errors.push(`${rel}: URL hardcode — dùng .env`);
    if (!isTest && !/conftest\.py$/.test(normRel) && /^\s*assert\s/m.test(text)) errors.push(`${rel}: assert ngoài tầng test`);

    // Web UI Locator checks trong pages/*.py và test_*.py
    if (isPageObject || isWebUi) {
      if (/['"](?:xpath=)?\/html\/body\//i.test(text)) {
        errors.push(`${rel}: cấm XPath tuyệt đối (/html/body/...) — dùng semantic locator hoặc data-testid/id`);
      }
      if (/locator\(\s*['"](?:combobox|textbox|menuitem|checkbox|tab)\[/i.test(text)) {
        errors.push(`${rel}: selector CSS sai chuẩn HTML tag (combobox/textbox/menuitem không phải tag HTML — dùng [role="..."] hoặc get_by_role)`);
      }
      if (/get_by_role\([^)]*name\s*=\s*['"](?:team|transaction|setting|search|reload|eye|edit|user|home|dashboard)\s+[A-ZÀ-Ỹ]/i.test(text)) {
        warnings.push(`${rel}: accessible name có dấu hiệu dính tên icon AntD (VD: "team Partners") — nên dùng locator theo href/id/data-testid hoặc regex bỏ prefix icon để tránh gãy.`);
      }
    }
  }

  // Web UI Recon Gate: bắt buộc tồn tại locators.json hợp lệ
  if (isWebUi) {
    const locatorsPath = path.join(base, 'fixtures', 'locators.json');
    if (!fs.existsSync(locatorsPath)) {
      errors.push(`Web UI task thiếu ${path.relative(rootDir, locatorsPath)} — bắt buộc chạy discoverWebUILocators / inspectWebPage trước khi viết POM.`);
    } else {
      try {
        const raw = fs.readFileSync(locatorsPath, 'utf8');
        JSON.parse(raw);
        if (/"(?:combobox|textbox|menuitem)\[/i.test(raw)) {
          errors.push(`${path.relative(rootDir, locatorsPath)}: chứa CSS selector sai chuẩn tag ARIA (VD: combobox[...]). Hãy sửa thành [role="combobox"] hoặc chạy lại discoverWebUILocators.`);
        }
      } catch (e) {
        errors.push(`${path.relative(rootDir, locatorsPath)}: JSON không hợp lệ (${e.message})`);
      }
    }
  }

  if (tests < scenarios) errors.push(`Chỉ có ${tests} test cho ${scenarios} Scenario (cần ≥ số Scenario)`);

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: { tests, scenarios, pyFiles: pyFiles.length, isWebUi }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const issueKey = process.argv[2];
  if (!issueKey || !/^[A-Za-z0-9_-]+$/.test(issueKey)) {
    console.error('Usage: node qa-lint.js {issueKey}');
    process.exit(1);
  }
  const res = lintQaIssue(issueKey);
  if (res.warnings.length) {
    res.warnings.forEach((w) => console.warn(`⚠ ${w}`));
  }
  if (!res.valid) {
    res.errors.forEach((e) => console.error(`✗ ${e}`));
    process.exit(1);
  }
  console.log(`✓ qa-lint OK: ${res.stats.tests} test / ${res.stats.scenarios} Scenario / ${res.stats.pyFiles} file .py${res.stats.isWebUi ? ' (Web UI locators verified)' : ''}`);
}
