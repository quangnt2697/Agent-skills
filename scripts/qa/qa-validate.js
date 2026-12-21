#!/usr/bin/env node
/**
 * Unified QA Validator (`scripts/qa/qa-validate.js`)
 *
 * Hợp nhất toàn diện các bộ kiểm tra của QA:
 *   1. Gherkin Syntactic & Structural Rules (từ qa-validate.sh)
 *   2. Traceability giữa Checklist và Feature (@CL-*, @CHK-*, @AC-*)
 *   3. Data Grounding Policy (G1 & G2 rules, data-grounding.json)
 *   4. Client Tracking Coverage (tự động bật nếu tồn tại spec/tracking-plan.json)
 *   5. Security Surface Coverage Gate (API / WS / Web / Mobile)
 *   6. Input Field Validation Coverage & Examples Depth (API / WS)
 *
 * Sử dụng:
 *   node scripts/qa/qa-validate.js <feature-file-hoặc-thư-mục>
 *   node scripts/qa/qa-validate.js --checklist <checklist.md> [--tracking-plan <tracking-plan.json>] [--require-security] [--require-validation] <feature-file>
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let checklistPath = '';
let trackingPlanArg = '';
let requireSecurityArg = false;
let requireValidationArg = false;
let targetPath = '';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--checklist') {
    checklistPath = args[i + 1] || '';
    i++;
  } else if (args[i] === '--tracking-plan') {
    trackingPlanArg = args[i + 1] || '';
    i++;
  } else if (args[i] === '--require-security') {
    requireSecurityArg = true;
  } else if (args[i] === '--require-validation') {
    requireValidationArg = true;
  } else if (!targetPath) {
    targetPath = args[i];
  }
}

if (!targetPath) {
  console.error('Usage: node qa-validate.js [--checklist <checklist.md>] <feature-file-or-dir>');
  process.exit(1);
}

// Thu thập danh sách file .feature
function collectFeatureFiles(src) {
  if (!fs.existsSync(src)) return [];
  const stat = fs.statSync(src);
  if (stat.isFile()) {
    return src.endsWith('.feature') ? [src] : [];
  }
  const results = [];
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(src, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
      results.push(...collectFeatureFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.feature')) {
      results.push(full);
    }
  }
  return results.sort();
}

const featureFiles = collectFeatureFiles(targetPath);
if (featureFiles.length === 0) {
  console.error(`No .feature files found at: ${targetPath}`);
  console.log(JSON.stringify({ status: 'error', message: 'No .feature files found', path: targetPath }));
  process.exit(1);
}

const report = {
  status: 'pass',
  filesChecked: featureFiles.length,
  failures: [],
  warnings: []
};

// 1. Kiểm tra Traceability & Test Profile nếu có checklist
let checklistSet = null;
let acSet = new Set();
let checklistProfiles = [];
let hasInputFieldInventory = false;
if (checklistPath && fs.existsSync(checklistPath)) {
  try {
    const clContent = fs.readFileSync(checklistPath, 'utf8');
    const matches = clContent.match(/\b(CL|CHK|AC)-\d+(?:\.\d+)?\b/g) || [];
    checklistSet = new Set(matches);
    const acMatches = clContent.match(/\bAC-\d+(?:\.\d+)?\b/g) || [];
    acSet = new Set(acMatches);

    const profileMatch = clContent.match(/<!--\s*TEST_PROFILE:\s*([^>]+?)-->/i);
    if (profileMatch) {
      checklistProfiles = profileMatch[1]
        .split(/[,|/;+\s]+/)
        .map((p) => p.trim().toUpperCase())
        .filter(Boolean);
    }
    hasInputFieldInventory = /^##\s+Input Field Inventory\b/im.test(clContent);
  } catch (err) {
    report.failures.push({ rule: 'checklist-read', message: `Cannot read checklist: ${err.message}` });
  }
}

// 2. Validate từng file .feature
for (const file of featureFiles) {
  let content = '';
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (e) {
    report.failures.push({ file, rule: 'file-read', message: e.message });
    continue;
  }

  const lines = content.split('\n');

  // Rule 1: Exactly one Feature: block (enforced on full feature files)
  const featureLines = lines.filter((l) => /^\s*Feature:/.test(l));
  if (featureLines.length > 1) {
    report.failures.push({ file, rule: 'single-feature', message: `Multiple Feature: blocks found (${featureLines.length})` });
  } else if (featureLines.length === 0 && !checklistPath) {
    report.failures.push({ file, rule: 'single-feature', message: 'No Feature: block found' });
  }

  // Rule 2: Feature block has at least one tag
  let featureHasTag = false;
  const featureTags = [];
  if (featureLines.length > 0) {
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*Feature:/.test(lines[i])) {
        for (let j = i - 1; j >= 0; j--) {
          const prev = lines[j].trim();
          if (prev.startsWith('@')) {
            featureHasTag = true;
            featureTags.push(...prev.split(/\s+/).filter((t) => t.startsWith('@')));
          } else if (prev !== '' && !prev.startsWith('#')) {
            break;
          }
        }
        break;
      }
    }
    if (!featureHasTag) {
      report.failures.push({ file, rule: 'feature-tag', message: 'Feature block has no tags' });
    }
  }

  // Phân tích Scenarios
  let currentScenario = null;
  const scenarios = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (/^\s*(Scenario|Scenario Outline):/.test(line)) {
      let j = i - 1;
      const tags = [];
      let hasDataAssumed = false;

      while (j >= 0) {
        const prevLine = lines[j].trim();
        if (prevLine.startsWith('@')) {
          tags.push(...prevLine.split(/\s+/).filter((t) => t.startsWith('@')));
        } else if (prevLine.startsWith('#')) {
          if (prevLine.includes('[DATA-ASSUMED]')) hasDataAssumed = true;
        } else if (prevLine !== '') {
          break;
        }
        j--;
      }

      currentScenario = {
        name: line,
        lineNum: i + 1,
        tags,
        hasDataAssumed,
        steps: [],
        stepOrder: [],
        rawText: line + '\n'
      };
      scenarios.push(currentScenario);
    } else if (currentScenario) {
      if (line.startsWith('#') && line.includes('[DATA-ASSUMED]')) {
        currentScenario.hasDataAssumed = true;
      }
      currentScenario.rawText += line + '\n';

      const stepMatch = line.match(/^(Given|When|Then|And|But)\s+(.*)/);
      if (stepMatch) {
        const kw = stepMatch[1];
        const stepText = stepMatch[2];
        currentScenario.steps.push({ kw, text: stepText, lineNum: i + 1 });
        currentScenario.stepOrder.push(kw === 'And' || kw === 'But' ? (currentScenario.stepOrder[currentScenario.stepOrder.length - 1] || kw) : kw);

        // Rule 6: No automation mechanics
        if (/[.#][a-zA-Z0-9_-]+\[.*?\]|\[data-testid=|\/\/[a-zA-Z0-9]+|\b(SELECT|INSERT INTO|UPDATE\s+\w+\s+SET)\b/i.test(stepText)) {
          report.failures.push({
            file,
            rule: 'no-automation-mechanics',
            message: `Line ${i + 1}: Step contains automation mechanics (CSS/XPath/SQL): '${stepText}'`
          });
        }
      }
    }
  }

  for (const sc of scenarios) {
    // Rule 3: Every Scenario has at least one tag
    if (sc.tags.length === 0) {
      report.failures.push({ file, rule: 'scenario-tag', message: `Scenario at line ${sc.lineNum} has no tags: '${sc.name}'` });
    }

    // Rule 4: Step count <= 10
    if (sc.steps.length > 10) {
      report.failures.push({
        file,
        rule: 'step-count',
        message: `Scenario '${sc.name}' exceeds 10 steps (${sc.steps.length} steps)`
      });
    }

    // Rule 5: Given -> When -> Then order (no Given after Then)
    let seenThen = false;
    for (const kw of sc.stepOrder) {
      if (kw === 'Then') seenThen = true;
      if (seenThen && kw === 'Given') {
        report.failures.push({
          file,
          rule: 'step-order',
          message: `Scenario '${sc.name}' has 'Given' step after 'Then'`
        });
        break;
      }
    }

    // Multi-symbol Parameterization & Examples table check
    const isOutline = /^\s*Scenario Outline:/.test(sc.name);
    if (isOutline) {
      if (!sc.rawText.includes('Examples:')) {
        report.failures.push({
          file,
          rule: 'missing-examples',
          message: `Scenario Outline '${sc.name}' is missing an Examples: table`
        });
      } else {
        const lowerTags = sc.tags.map((t) => t.toLowerCase());
        if (lowerTags.includes('@validation') || lowerTags.includes('@security')) {
          const examplesSection = sc.rawText.split(/Examples:/i).slice(1).join('\n');
          const tableRows = examplesSection
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.startsWith('|') && l.endsWith('|'));
          const dataRowCount = Math.max(0, tableRows.length - 1);
          if (dataRowCount < 2) {
            report.warnings.push({
              file,
              rule: 'validation-examples-depth',
              message: `Scenario Outline '${sc.name}' (@validation/@security) only has ${dataRowCount} data row(s) in Examples — should cover ≥ 2 concrete invalid/security cases`
            });
          }
        }
      }
    } else {
      const exchangeMatches = sc.rawText.match(/\b(HOSE|HNX|UPCoM|Phái\s*sinh)\b/gi) || [];
      const uniqueExchanges = new Set(exchangeMatches.map((e) => e.toUpperCase()));
      if (uniqueExchanges.size >= 2 || sc.tags.some((t) => t.toLowerCase().includes('multi-symbol') || t.toLowerCase().includes('multi-board'))) {
        report.failures.push({
          file,
          rule: 'multi-symbol-parameterization',
          message: `Scenario '${sc.name}' tests multiple exchanges/symbols (${[...uniqueExchanges].join(', ')}) but is not a Scenario Outline. Per AGENTS.md rule, must use Scenario Outline with an Examples table.`
        });
      }
    }

    // Traceability to checklist if provided
    if (checklistSet) {
      for (const t of sc.tags) {
        const cleanTag = t.replace(/^@/, '');
        if (/^(CL|CHK|AC)-\d+(?:\.\d+)?$/.test(cleanTag) && !checklistSet.has(cleanTag)) {
          report.failures.push({
            file,
            rule: 'traceability',
            message: `Tag @${cleanTag} in '${sc.name}' not found in checklist`
          });
        }
      }
    }
  }

  // Minimum Coverage Rule (Hard Gate):
  // Mỗi mục Acceptance Criteria (AC) trong checklist/spec bắt buộc phải ánh xạ tới tối thiểu 3 kịch bản:
  // ít nhất 1 @happy-path, 1 @negative, và 1 @boundary (hoặc @bva / @edge-case / @edge).
  if (acSet.size > 0) {
    for (const acId of acSet) {
      const mappedScenarios = scenarios.filter((sc) =>
        sc.tags.some((t) => t.replace(/^@/, '') === acId) ||
        sc.name.includes(acId)
      );

      if (mappedScenarios.length === 0) {
        report.failures.push({
          file,
          rule: 'minimum-coverage',
          message: `Acceptance Criteria '${acId}' has no mapped scenarios in feature file (missing @${acId} tag)`
        });
        continue;
      }

      const allTags = mappedScenarios.flatMap((sc) => sc.tags.map((t) => t.toLowerCase()));
      const hasHappy = allTags.some((t) => t.includes('happy-path') || t.includes('happy_path') || t.includes('happy'));
      const hasNegative = allTags.some((t) => t.includes('negative'));
      const hasBoundary = allTags.some((t) => t.includes('boundary') || t.includes('bva') || t.includes('edge'));

      const missing = [];
      if (!hasHappy) missing.push('@happy-path');
      if (!hasNegative) missing.push('@negative');
      if (!hasBoundary) missing.push('@boundary/@bva');

      if (missing.length > 0) {
        report.failures.push({
          file,
          rule: 'minimum-coverage',
          message: `Acceptance Criteria '${acId}' lacks 3-tier coverage: missing ${missing.join(', ')} (requires ≥1 @happy-path, ≥1 @negative, ≥1 @boundary/@bva)`
        });
      }
    }
  }

  // Data Grounding Check (G1 & G2)
  const featureDir = path.dirname(file);
  const groundingPath = path.join(featureDir, 'fixtures', 'data-grounding.json');
  let groundingData = null;
  if (fs.existsSync(groundingPath)) {
    try {
      groundingData = JSON.parse(fs.readFileSync(groundingPath, 'utf8'));
    } catch {
      report.failures.push({ file, rule: 'G1', message: `Invalid JSON in ${groundingPath}` });
    }
  }

  for (const sc of scenarios) {
    const isHappyPath = sc.tags.includes('@happy-path');
    if (isHappyPath && !sc.hasDataAssumed) {
      if (!groundingData) {
        report.failures.push({
          file,
          rule: 'G1',
          message: `Missing data-grounding.json and no [DATA-ASSUMED] comment for happy-path scenario: '${sc.name}'`
        });
      } else {
        const preconditions = groundingData.items?.filter((it) => it.kind === 'precondition' && it.verified === true) || [];
        const hasVerified = preconditions.some((it) => sc.rawText.includes(it.value));
        if (!hasVerified && preconditions.length > 0) {
          report.failures.push({
            file,
            rule: 'G1',
            message: `Scenario '${sc.name}' lacks verified precondition from data-grounding.json and missing [DATA-ASSUMED]`
          });
        }
      }
    }
  }

  // G2 Warning
  const thenStepsWithNumbers = content.match(/^\s*Then.*?\d+.*?$/gm) || [];
  if (thenStepsWithNumbers.length > 0) {
    if (!groundingData) {
      report.warnings.push({ file, rule: 'G2', message: 'Then steps contain numbers but data-grounding.json is missing.' });
    } else {
      const expected = groundingData.items?.filter((it) => it.kind === 'expected') || [];
      if (expected.length === 0) {
        report.warnings.push({ file, rule: 'G2', message: "Then steps contain numbers but data-grounding.json has no 'expected' items." });
      }
    }
  }

  // 4. Client Tracking Coverage Check (chỉ chạy khi tồn tại spec/tracking-plan.json hoặc --tracking-plan)
  const resolvedTrackingPath = trackingPlanArg || path.resolve(featureDir, '..', 'spec', 'tracking-plan.json');
  if (fs.existsSync(resolvedTrackingPath)) {
    try {
      const trackingPlan = JSON.parse(fs.readFileSync(resolvedTrackingPath, 'utf8'));
      const eventIds = Array.isArray(trackingPlan.events)
        ? trackingPlan.events.map((e) => e?.id).filter(Boolean)
        : [];

      const trackingScenarios = scenarios.filter((sc) =>
        sc.tags.some((t) => t.toLowerCase() === '@tracking' || /^@TRK-\d+$/i.test(t))
      );

      for (const trkId of eventIds) {
        const covered = scenarios.some((sc) =>
          sc.tags.some((t) => t.replace(/^@/, '').toUpperCase() === trkId.toUpperCase())
        );
        if (!covered) {
          report.failures.push({
            file,
            rule: 'tracking-coverage',
            message: `Tracking event '${trkId}' in ${resolvedTrackingPath} has no mapped @${trkId} scenario in feature file`
          });
        }
      }

      if (eventIds.length > 0) {
        const hasNegativeTracking = trackingScenarios.some((sc) =>
          sc.tags.some((t) => t.toLowerCase().includes('negative'))
        );
        if (!hasNegativeTracking) {
          report.failures.push({
            file,
            rule: 'tracking-negative-coverage',
            message: `Tracking plan exists (${resolvedTrackingPath}) but feature file lacks a @negative @tracking scenario (non-fire / error / dedupe guard)`
          });
        }
      }
    } catch (err) {
      report.failures.push({
        file,
        rule: 'tracking-plan-parse',
        message: `Cannot parse tracking plan ${resolvedTrackingPath}: ${err.message}`
      });
    }
  }

  // 5. Security Surface Coverage Gate (API / WS / Web / Mobile)
  const allFileTagsLower = new Set([
    ...featureTags.map((t) => t.toLowerCase()),
    ...scenarios.flatMap((sc) => sc.tags.map((t) => t.toLowerCase()))
  ]);

  const hasProfileSecuritySurface = checklistProfiles.some((p) =>
    /(API|WS|WEBSOCKET|UI|WEB|MOBILE|APP|STATE)/.test(p)
  );
  const hasTagSecuritySurface = [
    '@api', '@rest', '@graphql', '@ws', '@websocket', '@web-ui', '@ui', '@mobile', '@app'
  ].some((t) => allFileTagsLower.has(t));

  const hasSecurityScenario = scenarios.some((sc) =>
    sc.tags.some((t) => t.toLowerCase() === '@security')
  );

  if ((requireSecurityArg || hasProfileSecuritySurface) && !hasSecurityScenario) {
    report.failures.push({
      file,
      rule: 'security-coverage',
      message: 'Active surface (API/WS/Web/Mobile) requires at least 1 @security scenario per security-testing-scenarios.md'
    });
  } else if (hasTagSecuritySurface && !hasSecurityScenario) {
    report.warnings.push({
      file,
      rule: 'security-coverage',
      message: 'Feature targets API/WS/Web/Mobile surface but has no @security scenario — review security-testing-scenarios.md'
    });
  }

  // 6. Input Field Validation Coverage Gate (API / WS)
  const hasApiWsProfile = checklistProfiles.some((p) => /(API|WS|WEBSOCKET)/.test(p));
  const hasApiWsTag = ['@api', '@rest', '@graphql', '@ws', '@websocket'].some((t) => allFileTagsLower.has(t));
  const hasValidationScenario = scenarios.some((sc) =>
    sc.tags.some((t) => t.toLowerCase() === '@validation')
  );
  const hasNegativeScenario = scenarios.some((sc) =>
    sc.tags.some((t) => t.toLowerCase() === '@negative')
  );
  const hasEdgeOrBoundaryScenario = scenarios.some((sc) =>
    sc.tags.some((t) => ['@edge-case', '@edge', '@boundary', '@bva'].includes(t.toLowerCase()))
  );

  if (requireValidationArg || hasApiWsProfile) {
    if (checklistPath && fs.existsSync(checklistPath) && !hasInputFieldInventory) {
      report.failures.push({
        file,
        rule: 'input-field-inventory',
        message: 'API/WS checklist with TEST_PROFILE requires a "## Input Field Inventory" table per input-validation-matrix.md'
      });
    }
    if (!hasValidationScenario || !hasNegativeScenario || !hasEdgeOrBoundaryScenario) {
      const missingVal = [];
      if (!hasValidationScenario) missingVal.push('@validation');
      if (!hasNegativeScenario) missingVal.push('@negative');
      if (!hasEdgeOrBoundaryScenario) missingVal.push('@edge-case/@boundary');
      report.failures.push({
        file,
        rule: 'input-validation-coverage',
        message: `API/WS feature lacks full input validation coverage: missing ${missingVal.join(', ')} (see input-validation-matrix.md)`
      });
    }
  } else if (hasApiWsTag && !hasValidationScenario) {
    report.warnings.push({
      file,
      rule: 'input-validation-coverage',
      message: 'API/WS feature has no @validation scenario — review 14 input field types in input-validation-matrix.md'
    });
  }
}

if (report.failures.length > 0) {
  report.status = 'fail';
}

console.log(JSON.stringify(report, null, 2));

if (report.status === 'fail') {
  process.exit(1);
}
