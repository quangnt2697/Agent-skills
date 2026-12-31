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
 *   node scripts/qa/qa-validate.js --backstage [--manifest <backstage-manifest.json>] <test/backstage/file.feature>
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let checklistPath = '';
let trackingPlanArg = '';
let requireSecurityArg = false;
let requireValidationArg = false;
let backstageMode = false;
let manifestArg = '';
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
  } else if (args[i] === '--backstage') {
    backstageMode = true;
  } else if (args[i] === '--manifest') {
    manifestArg = args[i + 1] || '';
    i++;
  } else if (!targetPath) {
    targetPath = args[i];
  }
}

if (!targetPath) {
  console.error('Usage: node qa-validate.js [--checklist <checklist.md>] <feature-file-or-dir>');
  process.exit(1);
}

// Thu thập danh sách file .feature
const pathHasBackstage = (p) => path.normalize(p).split(path.sep).includes('backstage');

function collectFeatureFiles(src) {
  if (!fs.existsSync(src)) return [];
  const stat = fs.statSync(src);
  if (stat.isFile()) {
    if (!src.endsWith('.feature')) return [];
    if (backstageMode && !pathHasBackstage(src)) return [];
    return [src];
  }
  const results = [];
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(src, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
      // Default mode scanning test/ must not treat test/backstage/ as Vietnamese feature files.
      if (!backstageMode && entry.name === 'backstage') continue;
      results.push(...collectFeatureFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.feature')) {
      if (backstageMode && !pathHasBackstage(full)) continue;
      results.push(full);
    }
  }
  return results.sort();
}

if (!backstageMode && pathHasBackstage(targetPath)) {
  console.log(JSON.stringify({
    status: 'fail',
    filesChecked: 0,
    failures: [{
      file: targetPath,
      rule: 'backstage-flag-required',
      message: 'Path is under backstage/ — pass --backstage to validate Backstage feature files'
    }],
    warnings: []
  }, null, 2));
  process.exit(1);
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
if (checklistPath && !fs.existsSync(checklistPath)) {
  report.failures.push({ rule: 'checklist-missing', message: `Checklist file not found: ${checklistPath}` });
}
if (trackingPlanArg && !fs.existsSync(trackingPlanArg)) {
  report.failures.push({ rule: 'tracking-plan-missing', message: `Tracking plan file not found: ${trackingPlanArg}` });
}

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
const allScenarios = [];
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
  } else if (featureLines.length === 0) {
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
    if (!featureHasTag && !backstageMode) {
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

    // EE content style warnings (áp dụng cả bản tiếng Việt và Backstage)
    if (sc.steps.length > 5 && sc.steps.length <= 10) {
      report.warnings.push({
        file,
        rule: 'ee-step-length',
        message: `Scenario '${sc.name}' has ${sc.steps.length} steps — EE recommends 3-5 steps (use data table/Scenario Outline)`
      });
    }
    if (sc.steps.filter((st) => st.kw === 'When').length > 1) {
      report.warnings.push({
        file,
        rule: 'ee-multiple-when',
        message: `Scenario '${sc.name}' has multiple When steps — allowed only for same-flow exception (e.g., confirm + OTP)`
      });
    }
    if (/\b(TAI_HAN_MUC|VUOT_HAN_MUC|DUOI_HAN_MUC|TRONG_NGUONG|VUOT_NGUONG)\b/.test(sc.rawText)) {
      report.warnings.push({
        file,
        rule: 'ee-symbolic-data',
        message: `Scenario '${sc.name}' uses symbolic boundary token — use concrete grounded values in feature file`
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
    if (checklistSet && !backstageMode) {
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

  allScenarios.push(...scenarios.map((sc) => ({ ...sc, file })));

  // Backstage mode checks (path, filename, @tc- tag, manifest, comments, language)
  if (backstageMode) {
    const parentName = path.basename(path.dirname(file));
    if (parentName !== 'backstage') {
      report.failures.push({
        file,
        rule: 'backstage-path',
        message: `Backstage feature must be directly under test/backstage/<camelCase>.feature (no features/ or module subfolder); got parent '${parentName}'`
      });
    }
    const baseName = path.basename(file, '.feature');
    if (!/^[a-z][a-zA-Z0-9]*$/.test(baseName)) {
      report.failures.push({
        file,
        rule: 'backstage-filename',
        message: `Backstage feature filename must be camelCase (<camelCase>.feature); got '${path.basename(file)}'`
      });
    }
    lines.forEach((line, idx) => {
      if (/^\s*#/.test(line)) {
        report.failures.push({
          file,
          rule: 'backstage-comment',
          message: `Line ${idx + 1}: Backstage does not persist # comments; use Notes/dataAssumption in backstage-manifest.json`
        });
      }
    });

    const backstageManifestPath = manifestArg || path.join(path.dirname(file), 'backstage-manifest.json');
    let manifest = null;
    let manifestScenarios = null;
    let manifestFeatureEntry = null;
    if (!fs.existsSync(backstageManifestPath)) {
      report.failures.push({
        file,
        rule: 'backstage-manifest-missing',
        message: `Missing backstage manifest: ${backstageManifestPath}`
      });
    } else {
      try {
        manifest = JSON.parse(fs.readFileSync(backstageManifestPath, 'utf8'));
        if (Array.isArray(manifest.features)) {
          const seenFeatures = new Set();
          for (const f of manifest.features) {
            if (!f || typeof f !== 'object') continue;
            const rel = typeof f.backstageFeature === 'string' ? f.backstageFeature : '';
            if (rel && seenFeatures.has(rel)) {
              report.failures.push({ file, rule: 'backstage-manifest-duplicate-feature', message: `Duplicate backstageFeature in manifest: '${rel}'` });
            }
            if (rel) seenFeatures.add(rel);
            if (!Array.isArray(f.scenarios)) {
              report.failures.push({ file, rule: 'backstage-manifest-invalid', message: `Feature entry '${rel}' must contain scenarios[]` });
            }
          }
          const fileBase = path.basename(file);
          const matches = manifest.features.filter((f) => path.basename(String(f?.backstageFeature || '')) === fileBase);
          if (matches.length === 0) {
            report.failures.push({ file, rule: 'backstage-manifest-feature-missing', message: `No manifest features[] entry matches '${fileBase}'` });
          } else if (matches.length > 1) {
            report.failures.push({ file, rule: 'backstage-manifest-duplicate-feature', message: `Multiple manifest features[] entries match '${fileBase}'` });
          } else {
            manifestFeatureEntry = matches[0];
            manifestScenarios = Array.isArray(matches[0].scenarios) ? matches[0].scenarios : null;
          }
          // Duplicate real tcId globally across all manifest feature entries
          const seenTc = new Map();
          for (const f of manifest.features) {
            for (const scEntry of (Array.isArray(f?.scenarios) ? f.scenarios : [])) {
              const id = scEntry?.tcId;
              if (id === null || id === undefined || id === '') continue;
              const key = String(id);
              if (seenTc.has(key)) {
                report.failures.push({ file, rule: 'backstage-tc-duplicate', message: `Duplicate manifest tcId '${key}' across features` });
              } else {
                seenTc.set(key, true);
              }
            }
          }
        } else if (Array.isArray(manifest.scenarios)) {
          // Backward-compatible single-file shorthand schema
          manifestScenarios = manifest.scenarios;
          manifestFeatureEntry = manifest;
        } else {
          report.failures.push({ file, rule: 'backstage-manifest-invalid', message: 'Manifest must contain features[] (or legacy scenarios[])' });
          manifest = null;
        }
      } catch (err) {
        report.failures.push({ file, rule: 'backstage-manifest-invalid', message: `Invalid JSON manifest: ${err.message}` });
      }
    }

    const manifestScenariosList = Array.isArray(manifestScenarios) ? manifestScenarios : [];
    if (manifest && manifestScenarios && manifestScenariosList.length === 0) {
      report.failures.push({ file, rule: 'backstage-manifest-invalid', message: 'Manifest scenarios[] is empty' });
    }
    const manifestByName = new Map();
    for (const entry of manifestScenariosList) {
      const name = String(entry?.name || '').trim();
      if (!name) continue;
      if (manifestByName.has(name)) {
        report.failures.push({ file, rule: 'backstage-manifest-duplicate-scenario', message: `Duplicate scenario name in manifest: '${name}'` });
        continue;
      }
      manifestByName.set(name, entry);
    }

    const seenScenarioNames = new Set();
    const seenRealTc = new Set();
    for (const sc of scenarios) {
      const rawScenarioName = sc.name.replace(/^Scenario(?: Outline)?:\s*/, '').trim();
      if (seenScenarioNames.has(rawScenarioName)) {
        report.failures.push({ file, rule: 'backstage-duplicate-scenario', message: `Duplicate Scenario name in feature: '${rawScenarioName}'` });
      }
      seenScenarioNames.add(rawScenarioName);

      const tcTags = sc.tags.filter((t) => /^@tc-/i.test(t));
      const validTcTags = tcTags.filter((t) => t === '@tc-PENDING' || (t.toLowerCase() !== '@tc-pending' && /^@tc-[A-Za-z0-9_-]+$/.test(t)));
      const tcTag = validTcTags[0];
      if (tcTags.length !== 1 || validTcTags.length !== 1) {
        report.failures.push({
          file,
          rule: 'backstage-tc-tag',
          message: `Scenario '${sc.name}' must have exactly one @tc-<id> or @tc-PENDING tag (uppercase PENDING)`
        });
      }
      if (tcTag && tcTag !== '@tc-PENDING') {
        const realId = tcTag.replace(/^@tc-/, '');
        if (seenRealTc.has(realId)) {
          report.failures.push({ file, rule: 'backstage-tc-duplicate', message: `Duplicate real tag ${tcTag} in feature` });
        }
        seenRealTc.add(realId);
      }
      const forbiddenTags = sc.tags.filter((t) => /^@(CL|CHK|AC|JIRA)-/i.test(t));
      if (forbiddenTags.length > 0) {
        report.failures.push({
          file,
          rule: 'backstage-forbidden-tag',
          message: `Backstage scenario '${sc.name}' must not contain workspace tags: ${forbiddenTags.join(', ')}`
        });
      }
      const entry = manifestByName.get(rawScenarioName);
      if (manifest && manifestScenarios && !entry) {
        report.failures.push({
          file,
          rule: 'backstage-manifest-mapping',
          message: `Scenario '${rawScenarioName}' has no matching entry in backstage-manifest.json`
        });
      }
      if (entry) {
        if (!Array.isArray(entry.linkedCL) || entry.linkedCL.length === 0) {
          report.failures.push({
            file,
            rule: 'backstage-manifest-traceability',
            message: `Manifest entry for '${rawScenarioName}' must have non-empty linkedCL[]`
          });
        }
        if (tcTag === '@tc-PENDING' && entry.tcId !== null && entry.tcId !== undefined) {
          report.warnings.push({
            file,
            rule: 'backstage-tc-pending',
            message: `Scenario '${rawScenarioName}' uses @tc-PENDING but manifest tcId is '${entry.tcId}'`
          });
        }
        if (tcTag && tcTag !== '@tc-PENDING' && String(entry.tcId ?? '') !== tcTag.replace(/^@tc-/, '')) {
          report.warnings.push({
            file,
            rule: 'backstage-tc-mismatch',
            message: `Tag ${tcTag} does not match manifest tcId '${entry.tcId ?? 'null'}'`
          });
        }
      }
      // Global duplicate real tcId with manifest selected entry (and other active file tags)
      if (tcTag && tcTag !== '@tc-PENDING') {
        const realId = tcTag.replace(/^@tc-/, '');
        const manifestDuplicate = manifestScenariosList.some((e) => e?.tcId !== null && e?.tcId !== undefined && String(e.tcId) === realId && String(e.name || '').trim() !== rawScenarioName);
        if (manifestDuplicate) {
          report.warnings.push({ file, rule: 'backstage-tc-duplicate', message: `Tag ${tcTag} matches another manifest scenario tcId` });
        }
      }
    }

    if (scenarios.length === 0) {
      report.failures.push({ file, rule: 'backstage-scenario', message: 'Backstage feature has no Scenario' });
    }

    // Language warning: Vietnamese diacritics outside quoted UI text; table header checked, data rows exempt
    const languageLines = [];
    let inTable = false;
    for (const line of lines) {
      const isTableRow = /^\s*\|.*\|\s*$/.test(line);
      if (isTableRow) {
        if (!inTable) languageLines.push(line); // header row
        inTable = true;
      } else {
        inTable = false;
        languageLines.push(line);
      }
    }
    const unquoted = languageLines.join('\n').replace(/"[^"]*"/g, '');
    if (/[\u00C0-\u1EF9]/.test(unquoted)) {
      report.warnings.push({
        file,
        rule: 'backstage-language',
        message: 'Backstage Gherkin should be English; Vietnamese text is only allowed inside quoted UI text, data table values, or Notes/manifest'
      });
    }
  }

  if (!backstageMode) {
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
}

// Minimum Coverage Rule (Hard Gate) — cộng gộp scenarios trên toàn bộ file feature trong thư mục
if (acSet.size > 0 && !backstageMode) {
  for (const acId of acSet) {
    const mappedScenarios = allScenarios.filter((sc) =>
      sc.tags.some((t) => t.replace(/^@/, '') === acId) ||
      sc.name.includes(acId)
    );

    if (mappedScenarios.length === 0) {
      report.failures.push({
        rule: 'minimum-coverage',
        message: `Acceptance Criteria '${acId}' has no mapped scenarios in feature files (missing @${acId} tag)`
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
        file: mappedScenarios[0].file,
        rule: 'minimum-coverage',
        message: `Acceptance Criteria '${acId}' lacks 3-tier coverage: missing ${missing.join(', ')} (requires ≥1 @happy-path, ≥1 @negative, ≥1 @boundary/@bva)`
      });
    }
  }
}

if (report.failures.length > 0) {
  report.status = 'fail';
}

console.log(JSON.stringify(report, null, 2));

if (report.status === 'fail') {
  process.exit(1);
}
