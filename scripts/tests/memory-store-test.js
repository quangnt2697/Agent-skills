import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addObservation,
  formatSessionIndex,
  getObservations,
  getTimeline,
  searchIndex
} from '../lib/memory-store.js';
import { redactSensitiveText } from '../lib/redact-secrets.js';

test('redact-secrets: masks Bearer, JWT, Cookie, API keys, passwords and CCCD', () => {
  const raw = 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig1234567890 password="MySecret123" api_key=ghp_1234567890abcdef123456 Cookie: sid=abc999 cccd="001097012345"';
  const clean = redactSensitiveText(raw);
  assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!clean.includes('MySecret123'));
  assert.ok(!clean.includes('ghp_1234567890'));
  assert.ok(!clean.includes('sid=abc999'));
  assert.ok(!clean.includes('001097012345'));
  assert.ok(clean.includes('[REDACTED]'));
});

test('memory-store: 3-tier FTS5 progressive disclosure (add -> searchIndex -> timeline -> getObservations)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-fts-'));
  const dbPath = path.join(tmp, 'memory.db');
  try {
    const r1 = addObservation({
      type: 'lesson',
      branch: 'feature/order',
      issueKey: 'STK-101',
      tags: ['HOSE', 'MTL'],
      title: 'Cấm lệnh MTL cho mã kiểm soát CR trên HOSE',
      summary: 'Mã trạng thái CR/RES phải lọc bỏ MTL ở màn đặt lệnh',
      detail: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig1234567890 - luôn kiểm tra adminStatus',
      files: ['src/order/validator.ts']
    }, { dbPath });

    const r2 = addObservation({
      type: 'decision',
      branch: 'feature/order',
      issueKey: 'STK-101',
      tags: ['Playwright', 'HostBridge'],
      title: 'Dùng agent-browser daemon qua Host Bridge',
      summary: 'Ưu tiên agent-browser snapshot -i và fallback Playwright'
    }, { dbPath });

    // Tier 1: Compact search index (does not include heavy detail field)
    const hits = searchIndex('HOSE MTL', { dbPath });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, r1.id);
    assert.equal(hits[0].detail, undefined);

    // Tier 2: Timeline by issueKey
    const tl = getTimeline({ issueKey: 'STK-101', dbPath });
    assert.equal(tl.length, 2);
    assert.ok(tl.some((x) => x.id === r2.id && x.summary.includes('agent-browser')));

    // Tier 3: Full detail fetch + verify Evidence Hygiene redaction
    const full = getObservations([r1.id], { dbPath });
    assert.equal(full.length, 1);
    assert.ok(!full[0].detail.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert.ok(full[0].detail.includes('[REDACTED]'));
    assert.deepEqual(full[0].files, ['src/order/validator.ts']);

    // SessionStart compact banner
    const banner = formatSessionIndex({ branch: 'feature/order', limit: 5, dbPath });
    assert.ok(banner.includes('Memory Index'));
    assert.ok(banner.includes(`#${r1.id}`));

    // Nhiều checkpoint liên tiếp không được phép đẩy lesson/decision ra khỏi index
    for (let i = 0; i < 6; i++) {
      addObservation({
        type: 'checkpoint',
        branch: 'feature/order',
        title: `Auto-checkpoint #${i}`
      }, { dbPath });
    }
    const bannerAfterCheckpoints = formatSessionIndex({ branch: 'feature/order', limit: 5, dbPath });
    assert.ok(bannerAfterCheckpoints.includes(`#${r1.id}`), 'lesson phải được giữ lại trong Memory Index');
    assert.ok(bannerAfterCheckpoints.includes(`#${r2.id}`), 'decision phải được giữ lại trong Memory Index');
    assert.equal((bannerAfterCheckpoints.match(/\[checkpoint\]/g) || []).length, 1, 'chỉ giữ tối đa 1 checkpoint gần nhất');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
