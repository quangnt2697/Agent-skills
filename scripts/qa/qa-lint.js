#!/usr/bin/env node
/**
 * QA Lint (`scripts/qa/qa-lint.js`) — kiểm tra tất định mã test đã sinh.
 * Dùng: node scripts/qa/qa-lint.js {issueKey}
 * Quy tắc:
 * - Đủ số test so với Scenario; cấm sleep/mock; cấm URL hardcode; assert chỉ ở file test_*.py (không ở POM/Service).
 * - Security & Input Validation Parity:
 *   + Nếu `.feature` có `@security` → bắt buộc `test_*.py` có `@pytest.mark.security`.
 *   + Nếu `.feature` có `@validation` / `Scenario Outline:` với nhiều dòng `Examples:` → cảnh báo nếu thiếu `@pytest.mark.parametrize` hoặc `@pytest.mark.validation`.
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
    return {
      valid: false,
      errors,
      warnings,
      stats: {
        tests: 0,
        scenarios: 0,
        pyFiles: 0,
        isWebUi: false,
        securityScenarios: 0,
        securityTests: 0,
        validationScenarios: 0,
        validationTests: 0,
        parametrizeCount: 0
      }
    };
  }

  const featureContent = fs.readFileSync(featurePath, 'utf8');
  const featureLines = featureContent.split(/\r?\n/);
  let scenarios = 0;
  let securityScenarios = 0;
  let validationScenarios = 0;
  let outlineCount = 0;
  let expandedExamplesCount = 0;

  let inOutlineExamples = false;
  let seenExamplesHeader = false;
  for (let i = 0; i < featureLines.length; i++) {
    const trimmed = featureLines[i].trim();
    if (/^(Scenario|Scenario Outline):/.test(trimmed)) {
      scenarios++;
      inOutlineExamples = false;
      seenExamplesHeader = false;
      const isOutline = /^Scenario Outline:/.test(trimmed);
      if (isOutline) outlineCount++;

      const scTags = [];
      for (let j = i - 1; j >= 0; j--) {
        const prev = featureLines[j].trim();
        if (prev.startsWith('@')) {
          scTags.push(...prev.split(/\s+/).map((t) => t.toLowerCase()));
        } else if (prev !== '' && !prev.startsWith('#')) {
          break;
        }
      }
      if (scTags.includes('@security')) securityScenarios++;
      if (scTags.includes('@validation')) validationScenarios++;
    } else if (/^Examples:/i.test(trimmed)) {
      inOutlineExamples = true;
      seenExamplesHeader = false;
    } else if (inOutlineExamples) {
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        if (!seenExamplesHeader) seenExamplesHeader = true;
        else expandedExamplesCount++;
      } else if (trimmed !== '' && !trimmed.startsWith('#')) {
        inOutlineExamples = false;
      }
    }
  }

  const pyFiles = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '__pycache__') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.py')) pyFiles.push(p);
    }
  })(base);

  let tests = 0;
  let isWebUi = false;
  let securityTests = 0;
  let validationTests = 0;
  let parametrizeCount = 0;

  for (const f of pyFiles) {
    const rel = path.relative(rootDir, f);
    const text = fs.readFileSync(f, 'utf8');
    const normRel = rel.replace(/\\/g, '/');
    const isTest = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(normRel);
    const isPageObject = normRel.includes('/pages/');

    if (isPageObject || /\bfrom\s+playwright\b|\bimport\s+playwright\b/.test(text)) {
      isWebUi = true;
    }

    if (isTest) {
      tests += (text.match(/^\s*(?:async\s+)?def\s+test_\w+/gm) || []).length;
      securityTests += (text.match(/@pytest\.mark\.security\b/g) || []).length;
      validationTests += (text.match(/@pytest\.mark\.validation\b/g) || []).length;
      parametrizeCount += (text.match(/@pytest\.mark\.parametrize\b/g) || []).length;
    }
    if (/\b(?:time|asyncio)\.sleep\(|\bwaitForTimeout\(|\bwait_for_timeout\(/.test(text)) errors.push(`${rel}: cấm sleep/wait_for_timeout`);
    if (/\b(unittest\.mock|MagicMock|monkeypatch\.setattr|@patch)\b/.test(text)) errors.push(`${rel}: cấm mock`);
    if (/https?:\/\/|wss?:\/\//.test(text.replace(/^\s*#.*$/gm, ''))) errors.push(`${rel}: URL hardcode — dùng .env`);
    if (!isTest && !/conftest\.py$/.test(normRel) && /^\s*assert\b/m.test(text)) errors.push(`${rel}: assert ngoài tầng test`);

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
  if (securityScenarios > 0 && securityTests === 0) {
    errors.push(`Feature có ${securityScenarios} kịch bản @security nhưng test_*.py chưa có @pytest.mark.security nào`);
  }
  if (validationScenarios > 0 && validationTests === 0 && parametrizeCount === 0) {
    warnings.push(`Feature có ${validationScenarios} kịch bản @validation nhưng test_*.py chưa có @pytest.mark.validation hoặc @pytest.mark.parametrize`);
  }
  if (outlineCount > 0 && parametrizeCount === 0 && tests < expandedExamplesCount) {
    warnings.push(`Feature có ${outlineCount} Scenario Outline (${expandedExamplesCount} dòng Examples) nhưng test_*.py chưa dùng @pytest.mark.parametrize — nguy cơ bỏ sót ca negative/edge/validation`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      tests,
      scenarios,
      pyFiles: pyFiles.length,
      isWebUi,
      securityScenarios,
      securityTests,
      validationScenarios,
      validationTests,
      parametrizeCount
    }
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
