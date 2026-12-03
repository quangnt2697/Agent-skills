import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  validateCoverageLedger,
  validateFindingsDocument
} from '../validators/validate-security-audit.js';

test('validate-security-audit: valid coverage ledger passes and invalid statuses fail', () => {
  const ok = validateCoverageLedger({
    version: '1.0',
    target: 'trading-api',
    updatedAt: '2026-12-03T10:00:00Z',
    units: [
      { id: 'UNIT-AUTH-1', trustBoundary: 'public->auth', attackClass: 'IDOR', paths: ['src/auth.ts'], status: 'covered' },
      { id: 'UNIT-ORD-2', trustBoundary: 'auth->order', attackClass: 'TOCTOU', paths: ['src/order.ts'], status: 'planned' }
    ]
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.stats.covered, 1);
  assert.equal(ok.stats.remaining, 1);

  const bad = validateCoverageLedger({
    version: '1.0',
    target: 'trading-api',
    units: [
      { id: 'UNIT-1', trustBoundary: 'pub', attackClass: 'XSS', paths: [], status: 'done-wrong' }
    ]
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);
});

test('validate-security-audit: enforces Verifier gate, no severity on needs_validation, file:line grounding, and Evidence Hygiene', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-val-'));
  try {
    fs.writeFileSync(path.join(tmp, 'order.ts'), 'line1\nline2\nline3\n', 'utf8');

    const validDoc = validateFindingsDocument({
      version: '1.0',
      target: 'trading-api',
      updatedAt: '2026-12-03T10:00:00Z',
      findings: [
        {
          id: 'SEC-001',
          title: 'TOCTOU race condition on order margin check',
          verdict: 'confirmed',
          triageVerdict: 'PASS',
          severity: 'High',
          location: { file: 'order.ts', line: 2 },
          sourceToSink: 'POST /orders -> checkBalance -> debit',
          verifierChecked: true,
          triageGatePassed: true,
          remediation: 'Use SELECT FOR UPDATE or atomic ledger lock'
        },
        {
          id: 'SEC-002',
          title: 'Possible missing rate limit at API gateway',
          verdict: 'needs_validation',
          triageVerdict: 'CHAIN-REQUIRED',
          severity: null,
          location: { file: 'order.ts', line: 1 },
          unresolvedFact: 'Kong rate-limit config lives outside this repo'
        },
        {
          id: 'SEC-003',
          title: 'False positive XSS in JSON endpoint',
          verdict: 'rejected',
          triageVerdict: 'KILL',
          location: { file: 'order.ts', line: 3 },
          rejectionReason: 'Content-Type is application/json with X-Content-Type-Options: nosniff'
        }
      ]
    }, { rootDir: tmp });
    assert.equal(validDoc.valid, true, JSON.stringify(validDoc.errors));
    assert.equal(validDoc.stats.confirmed, 1);

    // Reject High finding missing Verifier check + needs_validation with severity + secret leak + out-of-bounds line
    const invalidDoc = validateFindingsDocument({
      version: '1.0',
      target: 'trading-api',
      findings: [
        {
          id: 'SEC-010',
          title: 'Unverified critical',
          verdict: 'confirmed',
          triageVerdict: 'PASS',
          severity: 'Critical',
          location: { file: 'order.ts', line: 99 },
          sourceToSink: 'req -> Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
          verifierChecked: false,
          triageGatePassed: false,
          remediation: 'fix'
        },
        {
          id: 'SEC-011',
          title: 'Ambiguous with severity',
          verdict: 'needs_validation',
          triageVerdict: 'CHAIN-REQUIRED',
          severity: 'Medium',
          location: { file: 'order.ts', line: 1 }
        }
      ]
    }, { rootDir: tmp });
    assert.equal(invalidDoc.valid, false);
    assert.ok(invalidDoc.errors.some((e) => e.includes('verifierChecked=true')));
    assert.ok(invalidDoc.errors.some((e) => e.includes('Evidence Hygiene')));
    assert.ok(invalidDoc.errors.some((e) => e.includes('vượt quá số dòng thực')));
    assert.ok(invalidDoc.errors.some((e) => e.includes('KHÔNG được gán severity')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
