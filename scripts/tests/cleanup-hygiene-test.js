import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runHygieneCleanup } from '../workspace/cleanup-hygiene.js';
import { addObservation, openMemoryDb } from '../lib/memory-store.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('cleanup-hygiene: xóa trace/cache cũ nhưng bảo toàn state.json, lesson và workspace/issues', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hygiene-test-'));
  const now = Date.now();

  try {
    // 1. Setup .cache/browser-state/
    const browserDir = path.join(tmpRoot, '.cache', 'browser-state');
    fs.mkdirSync(browserDir, { recursive: true });
    const oldTrace = path.join(browserDir, 'ISSUE-1-trace.zip');
    const oldHar = path.join(browserDir, 'ISSUE-1.har');
    const oldState = path.join(browserDir, 'uat.state.json');
    const freshTrace = path.join(browserDir, 'ISSUE-2-trace.json');
    fs.writeFileSync(oldTrace, 'x'.repeat(2048));
    fs.writeFileSync(oldHar, 'h'.repeat(1024));
    fs.writeFileSync(oldState, '{"cookies":[]}');
    fs.writeFileSync(freshTrace, '{}');

    const fiveDaysAgo = new Date(now - 5 * DAY_MS);
    fs.utimesSync(oldTrace, fiveDaysAgo, fiveDaysAgo);
    fs.utimesSync(oldHar, fiveDaysAgo, fiveDaysAgo);
    fs.utimesSync(oldState, fiveDaysAgo, fiveDaysAgo);

    // 2. Setup __pycache__ in plugins/ & old dist/
    const pycache = path.join(tmpRoot, 'plugins', 'ba-po', 'assets', '__pycache__');
    fs.mkdirSync(pycache, { recursive: true });
    fs.writeFileSync(path.join(pycache, 'export.cpython-312.pyc'), 'pyc');

    const oldDist = path.join(tmpRoot, 'dist', 'chatgpt');
    fs.mkdirSync(oldDist, { recursive: true });
    fs.writeFileSync(path.join(oldDist, 'bundle.md'), 'old');
    const tenDaysAgo = new Date(now - 10 * DAY_MS);
    fs.utimesSync(oldDist, tenDaysAgo, tenDaysAgo);

    // 3. Setup workspace/issues & workspace/adhoc (bất khả xâm phạm)
    const issueFile = path.join(tmpRoot, 'workspace', 'issues', 'G3PTP-1', 'spec', 'final.md');
    const adhocFile = path.join(tmpRoot, 'workspace', 'adhoc', 'notes', 'ref.md');
    fs.mkdirSync(path.dirname(issueFile), { recursive: true });
    fs.mkdirSync(path.dirname(adhocFile), { recursive: true });
    fs.writeFileSync(issueFile, '# Spec');
    fs.writeFileSync(adhocFile, '# Ref');
    fs.utimesSync(issueFile, tenDaysAgo, tenDaysAgo);
    fs.utimesSync(adhocFile, tenDaysAgo, tenDaysAgo);

    // 4. Setup memory.db with old checkpoint + old lesson
    const dbPath = path.join(tmpRoot, '.checkpoints', 'memory.db');
    const fortyDaysAgoIso = new Date(now - 40 * DAY_MS).toISOString();
    addObservation({ type: 'checkpoint', title: 'Old cp', createdAt: fortyDaysAgoIso }, { dbPath });
    addObservation({ type: 'lesson', title: 'Important lesson', createdAt: fortyDaysAgoIso }, { dbPath });
    addObservation({ type: 'checkpoint', title: 'Fresh cp', createdAt: new Date(now).toISOString() }, { dbPath });

    // Dry-run không xóa gì cả
    const dryRes = runHygieneCleanup({ projectRoot: tmpRoot, nowMs: now, dryRun: true });
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.prunedCheckpoints, 1);
    assert.ok(fs.existsSync(oldTrace));

    // Chạy thật
    const res = runHygieneCleanup({ projectRoot: tmpRoot, nowMs: now, dryRun: false });
    assert.strictEqual(res.dryRun, false);
    assert.strictEqual(res.prunedCheckpoints, 1);
    assert.strictEqual(fs.existsSync(oldTrace), false);
    assert.strictEqual(fs.existsSync(oldHar), false);
    assert.strictEqual(fs.existsSync(pycache), false);
    assert.strictEqual(fs.existsSync(oldDist), false);

    // Kiểm tra bảo toàn
    assert.strictEqual(fs.existsSync(oldState), true, 'uat.state.json phải được giữ nguyên');
    assert.strictEqual(fs.existsSync(freshTrace), true, 'trace mới < 3 ngày phải được giữ nguyên');
    assert.strictEqual(fs.existsSync(issueFile), true, 'workspace/issues phải được giữ nguyên');
    assert.strictEqual(fs.existsSync(adhocFile), true, 'workspace/adhoc phải được giữ nguyên');

    const db = openMemoryDb(dbPath);
    const rows = db.prepare('SELECT type, title FROM observations ORDER BY id').all();
    db.close();
    assert.deepStrictEqual(
      rows.map((r) => `${r.type}:${r.title}`),
      ['lesson:Important lesson', 'checkpoint:Fresh cp']
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
