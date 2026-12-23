#!/usr/bin/env node
/**
 * Tests cho làm sạch KB: hash-skip Q&A không đổi, prune tài liệu hết phạm vi,
 * decode HTML entity & strip Discord mention.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { decodeHtmlEntities, sanitizeKbText } from '../discord-support/kb-scope.js';
import { dnseDocsHtmlToMarkdown, listIndexableDocUrls } from '../discord-support/kb-scan-dnse-docs.js';
import { listRecentKbQa, openKbDb, pruneKbDocuments, upsertKbDocument, upsertKbQa } from '../discord-support/kb-store.js';

const tmpDirs = [];
function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-hygiene-test-'));
  tmpDirs.push(dir);
  return path.join(dir, 'support.db');
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

describe('kb hygiene', () => {
  it('decodeHtmlEntities giải mã &minus; và strip Discord mention trong sanitizeKbText', () => {
    assert.equal(decodeHtmlEntities('A &minus; B'), 'A − B');
    assert.equal(sanitizeKbText('<@123456> Lỗi 429 &minus; x'), 'Lỗi 429 − x');
  });

  it('upsertKbQa không đổi nội dung thì trả skipped=unchanged và giữ nguyên updated_at', () => {
    const dbPath = makeTempDb();
    const qa = { sourceId: 'help-1-2', channelType: 'help', question: 'Lỗi 429?', answer: 'Giảm tần suất gọi API.', scopeTag: 'performance-sla' };
    const first = upsertKbQa(dbPath, qa);
    assert.equal(first.skipped, false);
    const afterFirst = listRecentKbQa(dbPath, { limit: 5 })[0];

    const second = upsertKbQa(dbPath, qa);
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'unchanged');
    const afterSecond = listRecentKbQa(dbPath, { limit: 5 })[0];
    assert.equal(afterSecond.updatedAt, afterFirst.updatedAt);

    const changed = upsertKbQa(dbPath, { ...qa, answer: 'Cần backoff khi gửi lại.' });
    assert.equal(changed.skipped, false);
  });

  it('dnseDocsHtmlToMarkdown giữ heading/code/bảng và listIndexableDocUrls lọc đúng docs + changelog', () => {
    const md = dnseDocsHtmlToMarkdown('<article><h2>Xác thực</h2><pre><code><span>GET</span> /accounts</code></pre><table><tr><th>Header</th><th>Bắt buộc</th></tr><tr><td>X-Signature</td><td>Có</td></tr></table><ul><li>nonce</li></ul></article>');
    assert.match(md, /## Xác thực/);
    assert.match(md, /```\nGET \/accounts\n```/);
    assert.match(md, /\| X-Signature \| Có \|/);
    assert.match(md, /- nonce/);
    const urls = listIndexableDocUrls('<urlset><url><loc>https://developers.dnse.com.vn/docs/guide/intro/authentication/</loc></url><url><loc>https://developers.dnse.com.vn/changelog/2026-12-10/</loc></url><url><loc>https://developers.dnse.com.vn/search/</loc></url><url><loc>https://developers.dnse.com.vn/changelog/page/2/</loc></url></urlset>');
    assert.equal(urls.length, 2);
  });

  it('pruneKbDocuments xóa tài liệu không còn trong danh sách được giữ', () => {
    const dbPath = makeTempDb();
    upsertKbDocument(dbPath, { sourceType: 'confluence-page', sourceId: 'p1', title: 'Keep', scopeTag: 'openapi-trading', chunks: ['nội dung giữ'] });
    upsertKbDocument(dbPath, { sourceType: 'confluence-page', sourceId: 'p2', title: 'Drop', scopeTag: 'openapi-trading', chunks: ['nội dung bỏ'] });
    const res = pruneKbDocuments(dbPath, { 'confluence-page': ['p1'] });
    assert.equal(res.removed, 1);

    const db = openKbDb(dbPath);
    try {
      const docs = db.prepare('SELECT source_id FROM kb_documents').all().map((r) => r.source_id);
      const chunks = db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get().n;
      assert.deepEqual(docs, ['p1']);
      assert.equal(chunks, 1);
    } finally {
      db.close();
    }
  });
});
