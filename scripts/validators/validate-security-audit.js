#!/usr/bin/env node
/**
 * validate-security-audit.js
 *
 * Validator zero-dependency (lấy cảm hứng từ Cloudflare security-audit-skill)
 * kiểm định cấu trúc & tính toàn vẹn bằng chứng của:
 *   - coverage-ledger.json (trạng thái độ phủ theo trust boundary)
 *   - findings.json (phân loại cứng confirmed / needs_validation / rejected + Verifier gate)
 *
 * Cách dùng:
 *   node scripts/validators/validate-security-audit.js --ledger <file> --findings <file> [--root <projectRoot>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VALID_UNIT_STATUSES = new Set(['planned', 'in_progress', 'covered', 'candidate', 'blocked', 'deferred']);
const VALID_VERDICTS = new Set(['confirmed', 'needs_validation', 'rejected']);
const VALID_TRIAGE = new Set(['PASS', 'KILL', 'CHAIN-REQUIRED', 'DOWNGRADE']);
const VALID_SEVERITIES = new Set(['Critical', 'High', 'Medium', 'Low']);
const SECRET_LEAK_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._-]{20,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:sk_live|ghp|xoxb|xoxp|AIza)[A-Za-z0-9_-]{12,}\b/
];

export function validateCoverageLedger(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== 'object') {
    return { valid: false, errors: ['coverage-ledger phải là JSON object'] };
  }
  if (!ledger.target || typeof ledger.target !== 'string') errors.push('Thiếu trường target');
  if (!Array.isArray(ledger.units) || ledger.units.length === 0) {
    errors.push('Trường units phải là mảng khác rỗng');
    return { valid: false, errors };
  }

  const seenIds = new Set();
  ledger.units.forEach((u, idx) => {
    const prefix = `units[${idx}]`;
    if (!u || typeof u !== 'object') {
      errors.push(`${prefix} phải là object`);
      return;
    }
    if (!u.id || typeof u.id !== 'string') errors.push(`${prefix}.id bắt buộc`);
    else if (seenIds.has(u.id)) errors.push(`Trùng unit id: ${u.id}`);
    else seenIds.add(u.id);

    if (!u.trustBoundary || typeof u.trustBoundary !== 'string') errors.push(`${prefix}.trustBoundary bắt buộc`);
    if (!u.attackClass || typeof u.attackClass !== 'string') errors.push(`${prefix}.attackClass bắt buộc`);
    if (!Array.isArray(u.paths) || u.paths.length === 0) errors.push(`${prefix}.paths phải có ít nhất 1 đường dẫn`);
    if (!VALID_UNIT_STATUSES.has(u.status)) {
      errors.push(`${prefix}.status không hợp lệ: ${u.status}`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      total: ledger.units.length,
      covered: ledger.units.filter((u) => u.status === 'covered').length,
      candidate: ledger.units.filter((u) => u.status === 'candidate').length,
      remaining: ledger.units.filter((u) => ['planned', 'in_progress', 'deferred'].includes(u.status)).length
    }
  };
}

export function validateFindingsDocument(doc, { rootDir = '' } = {}) {
  const errors = [];
  if (!doc || typeof doc !== 'object') {
    return { valid: false, errors: ['findings phải là JSON object'] };
  }
  if (!doc.target || typeof doc.target !== 'string') errors.push('Thiếu trường target');
  if (!Array.isArray(doc.findings)) {
    errors.push('Trường findings phải là mảng');
    return { valid: false, errors };
  }

  const seenIds = new Set();
  doc.findings.forEach((f, idx) => {
    const prefix = `findings[${idx}] (${f?.id || 'no-id'})`;
    if (!f || typeof f !== 'object') {
      errors.push(`${prefix} phải là object`);
      return;
    }
    if (!f.id || typeof f.id !== 'string') errors.push(`${prefix}: thiếu id`);
    else if (seenIds.has(f.id)) errors.push(`${prefix}: trùng id ${f.id}`);
    else seenIds.add(f.id);

    if (!f.title || typeof f.title !== 'string') errors.push(`${prefix}: thiếu title`);
    if (!VALID_VERDICTS.has(f.verdict)) errors.push(`${prefix}: verdict không hợp lệ (${f.verdict})`);
    if (!VALID_TRIAGE.has(f.triageVerdict)) errors.push(`${prefix}: triageVerdict không hợp lệ (${f.triageVerdict})`);

    if (!f.location || typeof f.location.file !== 'string' || !Number.isInteger(f.location.line) || f.location.line < 1) {
      errors.push(`${prefix}: location.file (string) và location.line (integer >= 1) là bắt buộc`);
    }

    // Kiểm tra Evidence Hygiene chống lộ secrets trong findings
    const serialized = JSON.stringify(f);
    for (const re of SECRET_LEAK_PATTERNS) {
      if (re.test(serialized)) {
        errors.push(`${prefix}: vi phạm Evidence Hygiene (phát hiện token/secret chưa redaction)`);
        break;
      }
    }

    if (f.verdict === 'confirmed') {
      if (!VALID_SEVERITIES.has(f.severity)) {
        errors.push(`${prefix}: confirmed bắt buộc có severity hợp lệ (Critical|High|Medium|Low)`);
      }
      if (!f.sourceToSink || typeof f.sourceToSink !== 'string') {
        errors.push(`${prefix}: confirmed bắt buộc có sourceToSink`);
      }
      if (!f.remediation || typeof f.remediation !== 'string') {
        errors.push(`${prefix}: confirmed bắt buộc có remediation`);
      }
      if (['Critical', 'High'].includes(f.severity)) {
        if (f.verifierChecked !== true) {
          errors.push(`${prefix}: finding ${f.severity} bắt buộc verifierChecked=true (đã qua Verifier độc lập)`);
        }
        if (f.triageGatePassed !== true || f.triageVerdict !== 'PASS') {
          errors.push(`${prefix}: finding ${f.severity} bắt buộc triageGatePassed=true và triageVerdict=PASS`);
        }
      }
      if (rootDir && f.location?.file) {
        const abs = path.isAbsolute(f.location.file) ? f.location.file : path.resolve(rootDir, f.location.file);
        if (!fs.existsSync(abs)) {
          errors.push(`${prefix}: file không tồn tại tại ${f.location.file}`);
        } else {
          const lineCount = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
          if (f.location.line > lineCount) {
            errors.push(`${prefix}: dòng ${f.location.line} vượt quá số dòng thực (${lineCount}) của ${f.location.file}`);
          }
        }
      }
    } else if (f.verdict === 'needs_validation') {
      if (f.severity !== null && f.severity !== undefined) {
        errors.push(`${prefix}: needs_validation KHÔNG được gán severity (hiện là ${f.severity})`);
      }
      if (!f.unresolvedFact || typeof f.unresolvedFact !== 'string') {
        errors.push(`${prefix}: needs_validation bắt buộc nêu rõ unresolvedFact`);
      }
    } else if (f.verdict === 'rejected') {
      if (!f.rejectionReason || typeof f.rejectionReason !== 'string') {
        errors.push(`${prefix}: rejected bắt buộc nêu rõ rejectionReason`);
      }
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      total: doc.findings.length,
      confirmed: doc.findings.filter((f) => f.verdict === 'confirmed').length,
      needs_validation: doc.findings.filter((f) => f.verdict === 'needs_validation').length,
      rejected: doc.findings.filter((f) => f.verdict === 'rejected').length
    }
  };
}

function parseArgs(argv) {
  const opts = { ledger: '', findings: '', root: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ledger' && argv[i + 1]) opts.ledger = argv[++i];
    else if (argv[i] === '--findings' && argv[i + 1]) opts.findings = argv[++i];
    else if (argv[i] === '--root' && argv[i + 1]) opts.root = argv[++i];
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.ledger && !opts.findings) {
    console.error('Usage: node validate-security-audit.js [--ledger <path>] [--findings <path>] [--root <projectRoot>]');
    process.exit(1);
  }

  const allErrors = [];
  const summary = {};

  if (opts.ledger) {
    if (!fs.existsSync(opts.ledger)) {
      allErrors.push(`Không tìm thấy file ledger: ${opts.ledger}`);
    } else {
      const ledger = JSON.parse(fs.readFileSync(opts.ledger, 'utf8'));
      const r = validateCoverageLedger(ledger);
      summary.ledger = r.stats;
      if (!r.valid) allErrors.push(...r.errors.map((e) => `[ledger] ${e}`));
    }
  }

  if (opts.findings) {
    if (!fs.existsSync(opts.findings)) {
      allErrors.push(`Không tìm thấy file findings: ${opts.findings}`);
    } else {
      const doc = JSON.parse(fs.readFileSync(opts.findings, 'utf8'));
      const r = validateFindingsDocument(doc, { rootDir: opts.root });
      summary.findings = r.stats;
      if (!r.valid) allErrors.push(...r.errors.map((e) => `[findings] ${e}`));
    }
  }

  if (allErrors.length > 0) {
    console.error(JSON.stringify({ valid: false, errors: allErrors, summary }, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({ valid: true, summary }, null, 2));
}
