import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import tls from 'node:tls';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { createConfluenceRequester } from '../discord-support/kb-scan-confluence.js';
import { classifyCustomerIntent, httpsRequestBuffer } from '../discord-support/intent-classifier.js';
import { DiscordGatewayClient } from '../discord-support/discord-gateway.js';
import { createSupportEventHandler } from '../discord-support/index.js';
import { ensureN8nEnvFile } from '../setup/split-n8n-env.js';
import { handleDiscoverWebLocators } from '../lib/host-bridge/playwright-handlers.js';
import { isBlockedSsrfUrl, isBlockedSsrfUrlAsync } from '../lib/projects-config.js';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const projectRoot = path.resolve('.');

function makeHttpsMock(handler) {
  const calls = [];
  return {
    calls,
    request(options, cb) {
      const call = { options, written: '' };
      calls.push(call);
      const req = new EventEmitter();
      req.destroy = (err) => { if (err) req.emit('error', err); };
      req.write = (chunk) => { call.written += String(chunk); };
      req.end = () => {
        setImmediate(() => {
          const spec = handler(options, calls.length - 1);
          if (spec instanceof Error) {
            req.emit('error', spec);
            return;
          }
          const res = new EventEmitter();
          res.statusCode = spec.status || 200;
          res.headers = spec.headers || {};
          res.resumeCalls = 0;
          res.resume = () => { res.resumeCalls += 1; };
          call.res = res;
          cb(res);
          if ([301, 302, 303, 307, 308].includes(res.statusCode)) return;
          const body = Buffer.from(String(spec.body || ''));
          setImmediate(() => {
            if (body.length > 0) res.emit('data', body);
            res.emit('end');
          });
        });
      };
      return req;
    }
  };
}

function withEnv(overrides, fn) {
  const previous = new Map();
  for (const key of Object.keys(overrides)) {
    previous.set(key, process.env[key]);
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
}

function makeTempRoot(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave2-rem-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

test('Discord KB Confluence: chỉ gửi Authorization cùng origin, giới hạn redirect, bắt loop, chặn SSRF, ghép corporate CA', async (t) => {
  const tmp = makeTempRoot(t);
  fs.mkdirSync(path.join(tmp, '.n8n-data'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.n8n-data', 'corporate-ca.pem'), 'FAKE_CORP_CA');
  const syncSsrfCheck = async (u, opts) => isBlockedSsrfUrl(u, opts);

  await withEnv({
    ATLASSIAN_BASE_URL: 'https://confluence.example.com',
    ATLASSIAN_EMAIL: 'qa@example.com',
    ATLASSIAN_API_TOKEN: 'fake-token'
  }, async () => {
    const expectedAuth = `Basic ${Buffer.from('qa@example.com:fake-token').toString('base64')}`;
    const mock = makeHttpsMock((options, idx) => {
      if (idx === 0) return { status: 302, headers: { location: 'https://cdn.example.com/asset.bin' } };
      return { status: 200, body: 'asset-bytes' };
    });
    const requester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: mock, ssrfCheck: syncSsrfCheck });
    const buf = await requester.downloadBinary('https://confluence.example.com/wiki/download/attachments/1/a.bin');
    assert.equal(buf.toString('utf8'), 'asset-bytes');
    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls[0].options.headers.Authorization, expectedAuth);
    assert.equal(mock.calls[1].options.headers.Authorization, undefined, 'Không gửi Basic Auth sang origin CDN/S3');
    assert.equal(mock.calls[0].res.resumeCalls, 1, 'Phải drain response của redirect');
    assert.equal(mock.calls[0].options.ca.length, tls.rootCertificates.length + 1);
    assert.ok(mock.calls[0].options.ca.includes('FAKE_CORP_CA'));

    // Redirect loop
    const loopMock = makeHttpsMock(() => ({ status: 302, headers: { location: '/wiki/loop' } }));
    const loopRequester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: loopMock, ssrfCheck: syncSsrfCheck });
    await assert.rejects(
      () => loopRequester.downloadBinary('https://confluence.example.com/wiki/loop'),
      /redirect loop/i
    );
    assert.equal(loopMock.calls.length, 1);

    // Chặn SSRF trực tiếp và qua redirect (loopback, metadata, RFC1918, DNS rebinding)
    const ssrfMock = makeHttpsMock(() => ({ status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } }));
    const ssrfRequester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: ssrfMock, ssrfCheck: syncSsrfCheck });
    await assert.rejects(() => ssrfRequester.downloadBinary('https://127.0.0.1:5680/run-pytest'), /SSRF/i);
    await assert.rejects(() => ssrfRequester.downloadBinary('https://10.0.0.1/internal.pdf'), /SSRF/i);
    await assert.rejects(() => ssrfRequester.downloadBinary('https://100.100.100.200/latest/meta-data/'), /SSRF/i);
    assert.equal(ssrfMock.calls.length, 0, 'Không được mở kết nối khi URL đầu đã vi phạm SSRF');
    await assert.rejects(() => ssrfRequester.downloadBinary('https://confluence.example.com/wiki/att'), /SSRF/i);
    assert.equal(ssrfMock.calls.length, 1, 'Phải chặn trước khi gửi hop redirect sang metadata');

    // Kiểm tra bản mặc định (isBlockedSsrfUrlAsync) chặn domain giả/DNS fail-closed & IP nội bộ
    const defaultRequester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: ssrfMock });
    await assert.rejects(() => defaultRequester.downloadBinary('https://10.0.0.1/internal'), /SSRF/i);
    await assert.rejects(() => defaultRequester.downloadBinary('https://nonexistent-ssrf-confluence.invalid/att'), /SSRF/i);

    // Quá 5 redirect
    let nextRedirect = 0;
    const manyMock = makeHttpsMock(() => ({ status: 302, headers: { location: `https://confluence.example.com/wiki/r${++nextRedirect}` } }));
    const manyRequester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: manyMock, ssrfCheck: syncSsrfCheck });
    await assert.rejects(
      () => manyRequester.downloadBinary('https://confluence.example.com/wiki/start'),
      /quá nhiều redirect/i
    );
    assert.equal(manyMock.calls.length, 6);

    // URL không phải HTTPS hoặc không hợp lệ bị từ chối trước khi gửi request
    await assert.rejects(() => requester.downloadBinary('http://confluence.example.com/x'), /HTTPS/i);
    await assert.rejects(() => requester.downloadBinary('not a url'), /không hợp lệ/i);

    // HTTP lỗi bị reject
    const errMock = makeHttpsMock(() => ({ status: 500, body: 'server error' }));
    const errRequester = createConfluenceRequester({ rootDir: tmp }, { httpsImpl: errMock, ssrfCheck: syncSsrfCheck });
    await assert.rejects(() => errRequester.downloadBinary('https://confluence.example.com/wiki/err'), /HTTP 500/);

    // ATLASSIAN_BASE_URL sai định dạng hoặc không phải HTTPS báo lỗi cấu hình rõ ràng
    await withEnv({ ATLASSIAN_BASE_URL: 'not-a-valid-url' }, () => {
      assert.throws(() => createConfluenceRequester({ rootDir: tmp }, { httpsImpl: errMock }), /ATLASSIAN_BASE_URL không hợp lệ/);
    });
    await withEnv({ ATLASSIAN_BASE_URL: 'http://confluence.example.com' }, () => {
      assert.throws(() => createConfluenceRequester({ rootDir: tmp }, { httpsImpl: errMock }), /ATLASSIAN_BASE_URL phải dùng HTTPS/);
    });
  });
});

test('Discord intent httpsRequestBuffer: 307 cross-origin bỏ header nhạy cảm, 302 đổi sang GET, chặn SSRF async', async (t) => {
  const tmp = makeTempRoot(t);
  fs.mkdirSync(path.join(tmp, '.discord-data'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.discord-data', 'corporate-ca.pem'), 'FAKE_DISCORD_CA');
  const syncSsrfCheck = async (u, opts) => isBlockedSsrfUrl(u, opts);

  // 307: giữ nguyên method + body, nhưng strip Authorization/Cookie/X-Api-Key khi khác origin
  const crossMock = makeHttpsMock((options, idx) => {
    if (idx === 0) return { status: 307, headers: { location: 'https://cdn.example.com/final' } };
    return { status: 200, body: 'ok' };
  });
  const cross = await httpsRequestBuffer('https://api.example.com/upload', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer secret',
      Cookie: 'sid=abc',
      'X-Api-Key': 'key-123',
      'Content-Type': 'application/json',
      'Content-Length': '7'
    },
    body: '{"a":1}',
    rootDir: tmp,
    httpsImpl: crossMock,
    ssrfCheck: syncSsrfCheck
  });
  assert.equal(cross.toString('utf8'), 'ok');
  assert.equal(crossMock.calls.length, 2);
  assert.equal(crossMock.calls[0].written, '{"a":1}');
  assert.equal(crossMock.calls[1].options.method, 'POST');
  assert.equal(crossMock.calls[1].written, '{"a":1}');
  assert.equal(crossMock.calls[1].options.headers.Authorization, undefined);
  assert.equal(crossMock.calls[1].options.headers.Cookie, undefined);
  assert.equal(crossMock.calls[1].options.headers['X-Api-Key'], undefined);
  assert.equal(crossMock.calls[1].options.headers['Content-Type'], 'application/json');
  assert.equal(crossMock.calls[0].res.resumeCalls, 1);
  assert.equal(crossMock.calls[0].options.ca.length, tls.rootCertificates.length + 1);
  assert.ok(crossMock.calls[0].options.ca.includes('FAKE_DISCORD_CA'));

  // 302 cùng origin: đổi sang GET, bỏ body + Content-Type/Content-Length, giữ Authorization
  const sameMock = makeHttpsMock((options, idx) => {
    if (idx === 0) return { status: 302, headers: { location: '/v2/other' } };
    return { status: 200, body: 'same-origin-ok' };
  });
  const same = await httpsRequestBuffer('https://api.example.com/v1/start', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer keep-me',
      'Content-Type': 'application/json',
      'Content-Length': '7'
    },
    body: '{"a":1}',
    httpsImpl: sameMock,
    ssrfCheck: syncSsrfCheck
  });
  assert.equal(same.toString('utf8'), 'same-origin-ok');
  assert.equal(sameMock.calls.length, 2);
  const second = sameMock.calls[1];
  assert.equal(second.options.method, 'GET');
  assert.equal(second.written, '');
  assert.equal(second.options.headers.Authorization, 'Bearer keep-me');
  assert.equal(second.options.headers['Content-Type'], undefined);
  assert.equal(second.options.headers['Content-Length'], undefined);

  // Loop + quá nhiều redirect + URL không hợp lệ/không HTTPS/SSRF
  const loopMock = makeHttpsMock(() => ({ status: 302, headers: { location: '/loop' } }));
  await assert.rejects(
    () => httpsRequestBuffer('https://api.example.com/loop', { httpsImpl: loopMock, ssrfCheck: syncSsrfCheck }),
    /redirect loop/i
  );

  // Self-redirect bare origin (https://api.example.com -> https://api.example.com/) phải bị bắt ngay ở hop 1
  const bareOriginLoopMock = makeHttpsMock(() => ({ status: 302, headers: { location: 'https://api.example.com/' } }));
  await assert.rejects(
    () => httpsRequestBuffer('https://api.example.com', { httpsImpl: bareOriginLoopMock, ssrfCheck: syncSsrfCheck }),
    /redirect loop/i
  );
  assert.equal(bareOriginLoopMock.calls.length, 1);

  // Chặn SSRF async (loopback, RFC1918, metadata, DNS fail-closed) trực tiếp và sau redirect
  await assert.rejects(
    () => httpsRequestBuffer('https://127.0.0.1/secret', { httpsImpl: loopMock }),
    /SSRF/i
  );
  await assert.rejects(
    () => httpsRequestBuffer('https://10.0.0.1/internal.png', { httpsImpl: loopMock }),
    /SSRF/i
  );
  await assert.rejects(
    () => httpsRequestBuffer('https://nonexistent-ssrf-intent.invalid/img.png', { httpsImpl: loopMock }),
    /SSRF/i
  );
  const ssrfRedirectMock = makeHttpsMock(() => ({ status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } }));
  await assert.rejects(
    () => httpsRequestBuffer('https://cdn.example.com/img.png', { httpsImpl: ssrfRedirectMock, ssrfCheck: syncSsrfCheck }),
    /SSRF/i
  );
  // Kiểm tra ssrfCheck async được truyền xuyên suốt hop redirect (mô phỏng DNS rebinding ở hop 2)
  const rebindMock = makeHttpsMock(() => ({ status: 302, headers: { location: 'https://rebind.evil.test/img.png' } }));
  const checkedUrls = [];
  await assert.rejects(
    () => httpsRequestBuffer('https://cdn.example.com/img.png', {
      httpsImpl: rebindMock,
      ssrfCheck: async (u) => {
        checkedUrls.push(u);
        return u.includes('rebind.evil.test');
      }
    }),
    /SSRF/i
  );
  assert.deepEqual(checkedUrls, ['https://cdn.example.com/img.png', 'https://rebind.evil.test/img.png']);

  // Đường fetchImageImpl cũng phải chặn URL SSRF/private bằng async DNS check (kể cả khi không truyền ssrfCheck)
  let fetchImgCalled = false;
  await classifyCustomerIntent({
    text: 'xem giúp ảnh lỗi',
    channelType: 'help',
    attachments: [{ url: 'https://10.0.0.1/internal.png', content_type: 'image/png', filename: 'a.png', size: 100 }],
    geminiCfg: { apiKey: 'AIzaTestMockKey12345', flashModel: 'gemini-flash-lite-latest' },
    fetchImageImpl: async () => { fetchImgCalled = true; return Buffer.from('img'); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"question","shouldRespond":true,"imageSummary":""}' }] } }] }) })
  });
  assert.equal(fetchImgCalled, false, 'fetchImageImpl không được gọi khi URL ảnh là IP nội bộ');

  let fetchImgDnsCalled = false;
  await classifyCustomerIntent({
    text: 'xem giúp ảnh lỗi',
    channelType: 'help',
    attachments: [{ url: 'https://nonexistent-internal-host.invalid/internal.png', content_type: 'image/png', filename: 'a.png', size: 100 }],
    geminiCfg: { apiKey: 'AIzaTestMockKey12345', flashModel: 'gemini-flash-lite-latest' },
    fetchImageImpl: async () => { fetchImgDnsCalled = true; return Buffer.from('img'); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"question","shouldRespond":true,"imageSummary":""}' }] } }] }) })
  });
  assert.equal(fetchImgDnsCalled, false, 'fetchImageImpl mặc định phải chạy isBlockedSsrfUrlAsync (fail-closed khi DNS lỗi/nội bộ)');

  let fetchImgPrivateHostCalled = false;
  await classifyCustomerIntent({
    text: 'xem giúp ảnh lỗi',
    channelType: 'help',
    attachments: [{ url: 'https://internal-uat.example.test/internal.png', content_type: 'image/png', filename: 'a.png', size: 100 }],
    geminiCfg: { apiKey: 'AIzaTestMockKey12345', flashModel: 'gemini-flash-lite-latest' },
    ssrfCheck: (u, opts) => isBlockedSsrfUrlAsync(u, { ...opts, dnsLookup: async () => [{ address: '10.68.15.11' }] }),
    fetchImageImpl: async () => { fetchImgPrivateHostCalled = true; return Buffer.from('img'); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"question","shouldRespond":true,"imageSummary":""}' }] } }] }) })
  });
  assert.equal(fetchImgPrivateHostCalled, false, 'fetchImageImpl phải chặn hostname phân giải về IP mạng riêng (10.x)');

  let n = 0;
  const manyMock = makeHttpsMock(() => ({ status: 302, headers: { location: `https://api.example.com/r${++n}` } }));
  await assert.rejects(
    () => httpsRequestBuffer('https://api.example.com/start', { httpsImpl: manyMock, ssrfCheck: syncSsrfCheck }),
    /quá nhiều redirect/i
  );
  assert.equal(manyMock.calls.length, 6);

  await assert.rejects(() => httpsRequestBuffer('http://api.example.com/x', { httpsImpl: sameMock, ssrfCheck: syncSsrfCheck }), /HTTPS/i);
  await assert.rejects(() => httpsRequestBuffer(':::bad', { httpsImpl: sameMock, ssrfCheck: syncSsrfCheck }), /không hợp lệ/i);
});

test('DiscordGatewayClient: không reset backoff khi socket open, chỉ reset khi READY/RESUMED', () => {
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.listeners = new Map();
      this.sent = [];
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) {
      for (const fn of (this.listeners.get(type) || [])) fn(event);
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {}
  }

  const client = new DiscordGatewayClient({
    botToken: 'test-token',
    WebSocketImpl: FakeWebSocket,
    baseReconnectDelayMs: 60000
  });
  try {
    client.start();
    assert.equal(sockets.length, 1);

    sockets[0].emit('close', { code: 1006 });
    assert.equal(client.reconnectAttempts, 1);
    assert.ok(client.reconnectTimer);

    client._connect('wss://gateway.discord.gg/?v=10&encoding=json');
    assert.equal(client.reconnectTimer, null);
    assert.equal(sockets.length, 2);
    sockets[1].emit('open', {});
    assert.equal(client.reconnectAttempts, 1, 'open không được reset backoff trước khi READY');

    sockets[1].emit('message', { data: JSON.stringify({
      op: 0,
      t: 'READY',
      d: { session_id: 'sess-1', resume_gateway_url: 'wss://resume.example' }
    }) });
    assert.equal(client.reconnectAttempts, 0);

    sockets[1].emit('close', { code: 1006 });
    assert.equal(client.reconnectAttempts, 1);
    client._connect(client.resumeGatewayUrl);
    assert.equal(sockets.length, 3);
    sockets[2].emit('open', {});
    assert.equal(client.reconnectAttempts, 1);
    sockets[2].emit('message', { data: JSON.stringify({ op: 0, t: 'RESUMED', d: {} }) });
    assert.equal(client.reconnectAttempts, 0);
  } finally {
    client.stop();
  }
});

function makeHandlerCfg(dbPath, overrides = {}) {
  return {
    dbPath,
    dedup: { windowMs: 120000 },
    discord: {
      botToken: 'mock-val',
      guildId: 'g1',
      forumChannelId: '',
      helpChannelId: 'help-ch',
      staffRoleIds: new Set(),
      staffUserIds: new Set(),
      replyEnabled: false
    },
    slack: { webhookUrl: 'https://example.invalid/webhook', botToken: '', channelId: '' },
    kb: { enabled: false },
    acknowledgement: {},
    filters: { minQuestionLength: 12, ignorePrefixes: ['!', '/'] },
    routing: [],
    defaultSlackUserId: 'U_DEFAULT',
    fallbackRoundRobinSlackUserIds: [],
    ...overrides
  };
}

test('Discord staff regex: không bỏ sót khách tên "DNSE Khách Hàng", vẫn bỏ qua tên nội bộ DNSE', async (t) => {
  const tmp = makeTempRoot(t);
  const slackCalls = [];
  const handler = createSupportEventHandler(makeHandlerCfg(path.join(tmp, 'tickets.sqlite')), {
    botUserId: 'bot-1',
    classifyCustomerIntent: async () => ({ shouldRespond: true, intent: 'question' }),
    suggestAnswerForQuestion: async () => ({ suggestedAnswer: '', kbSources: [] }),
    sendSafeDiscordMessage: async () => ({ id: 'ack' }),
    sendSlackMessage: async (payload) => { slackCalls.push(payload); return { ok: true }; }
  });

  const base = { guild_id: 'g1', channel_id: 'help-ch', member: { roles: [] } };
  const customer = await handler.handleDispatch('MESSAGE_CREATE', {
    ...base,
    id: 'msg-customer-dnse',
    content: 'Cho mình hỏi API bảng giá dùng endpoint nào vậy?',
    author: { id: 'cust-dnse', username: 'khachhang_88', global_name: 'DNSE Khách Hàng', bot: false }
  });
  assert.equal(customer.slackSent, true);
  assert.equal(slackCalls.length, 1);

  for (const staffName of ['064-DNSE-Chi.Doan-QLGD', 'DNSE-Dev', 'DNSE.Team', 'DNSE_Support']) {
    const staffRes = await handler.handleDispatch('MESSAGE_CREATE', {
      ...base,
      id: `msg-staff-${staffName}`,
      content: 'Tài khoản này bên bạn đã liên kết chưa ạ?',
      author: { id: `uid-${staffName}`, username: 'staffacc', global_name: staffName, bot: false },
      member: { roles: [], nick: staffName }
    });
    assert.equal(staffRes, undefined, `Phải bỏ qua tin từ staff: ${staffName}`);
  }
  assert.equal(slackCalls.length, 1);
});

test('Discord dedup: giải phóng in-flight key trong finally khi classifier lỗi để lần gửi lại không bị bỏ sót', async (t) => {
  const tmp = makeTempRoot(t);
  let classifyCalls = 0;
  let slackCalls = 0;
  const handler = createSupportEventHandler(makeHandlerCfg(path.join(tmp, 'tickets.sqlite')), {
    botUserId: 'bot-1',
    classifyCustomerIntent: async () => {
      classifyCalls += 1;
      if (classifyCalls === 1) throw new Error('transient classifier failure');
      return { shouldRespond: true, intent: 'question' };
    },
    suggestAnswerForQuestion: async () => ({ suggestedAnswer: '', kbSources: [] }),
    sendSafeDiscordMessage: async () => ({ id: 'ack' }),
    sendSlackMessage: async () => { slackCalls += 1; return { ok: true }; }
  });
  const base = {
    guild_id: 'g1',
    channel_id: 'help-ch',
    member: { roles: [] },
    content: 'Hỏi về cách lấy dữ liệu giá realtime qua OpenAPI ạ',
    author: { id: 'cust-dedup', username: 'khachdedup', bot: false }
  };

  await assert.rejects(
    () => handler.handleDispatch('MESSAGE_CREATE', { ...base, id: 'msg-dedup-1' }),
    /transient classifier failure/
  );
  const second = await handler.handleDispatch('MESSAGE_CREATE', { ...base, id: 'msg-dedup-2' });
  assert.equal(second.slackSent, true);
  assert.equal(classifyCalls, 2);
  assert.equal(slackCalls, 1);
});

test('n8n prep nodes: không còn xuất authHeader/sessionToken/_originalInput ra output (tránh lưu plaintext vào DB n8n)', () => {
  const env = {
    ATLASSIAN_BASE_URL: 'https://test.atlassian.net',
    ATLASSIAN_EMAIL: 'qa@example.com',
    ATLASSIAN_API_TOKEN: 'fake-token',
    JIRA_MY_ACCOUNT_ID: '712020:acc-12345',
    JIRA_MY_EMAIL: 'qa@example.com',
    JIRA_BOARD_ID: '61',
    JIRA_PROJECT_KEY: 'G3PTP',
    JIRA_TEAM_NAME: 'Team A',
    METABASE_UAT_URL: 'https://mb-uat.example.com',
    METABASE_UAT_API_TOKEN: 'mb_uat_secret_token',
    METABASE_UAT_SESSION_TOKEN: 'mb_uat_session_secret',
    METABASE_UAT_DB_TIMESCALE_ID: '12',
    METABASE_UAT_DB_OPENAPI_ID: '14',
    METABASE_UAT_DB_OPENAPI_SANDBOX_ID: '15',
    N8N_WEBHOOK_SECRET: 'webhook-secret'
  };

  // jira-prepare-request: valid + invalid + webhook unauthorized đều không lộ secret
  const prepCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/ba/jira-prepare-request.js'), 'utf8');
  const prepFn = new Function('require', '$input', '$', '$env', prepCode);
  const prep = (json, nodeMap = {}) => prepFn(
    require,
    { first: () => ({ json }) },
    (name) => ({ first: () => nodeMap[name] || null }),
    env
  )[0].json;
  const valid = prep({ params: { issueKey: 'ABC-123', project: 'ABC', userName: 'QA' } });
  assert.equal(valid.issueKey, 'ABC-123');
  assert.equal(valid.authHeader, undefined);
  assert.equal('authHeader' in valid, false);
  assert.equal(valid._originalInput, undefined);
  assert.equal(valid.jiraApiUrl, 'https://test.atlassian.net/rest/api/3/issue/ABC-123?fields=' + valid.jiraApiUrl.split('?fields=')[1]);

  const invalid = prep({ params: { issueKey: 'bad key', project: 'ABC' } });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.authHeader, undefined);
  assert.equal(invalid._originalInput, undefined);

  const unauthorized = prep({}, { 'Webhook Trigger (jira-prep)': { json: { headers: {} } } });
  assert.equal(unauthorized.isError, true);
  assert.equal(unauthorized.authHeader, undefined);

  // sm-prepare-standup: response lỗi + thành công không có authHeader
  const standupCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/sm/sm-prepare-standup.js'), 'utf8');
  const standupFn = new Function('require', '$input', '$', '$env', standupCode);
  const standupOk = standupFn(
    require,
    { first: () => ({ json: { boardId: 61 } }) },
    () => ({ first: () => null }),
    env
  )[0].json;
  assert.equal(standupOk.authHeader, undefined);
  const standupBad = standupFn(
    require,
    { first: () => ({ json: { boardId: 'abc' } }) },
    () => ({ first: () => null }),
    env
  )[0].json;
  assert.equal(standupBad.isError, true);
  assert.equal('authHeader' in standupBad, false);

  // sm-prepare-issues: thành công + rỗng sprint đều không có authHeader
  const issuesCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/sm/sm-prepare-issues.js'), 'utf8');
  const issuesFn = new Function('$input', '$', '$env', issuesCode);
  const issuesOk = issuesFn(
    { first: () => ({ json: { values: [{ id: 1, name: 'Sprint 1' }] } }) },
    () => ({ first: () => ({ json: { baseUrl: 'https://test.atlassian.net', boardId: 61 } }) }),
    env
  )[0].json;
  assert.equal(issuesOk.authHeader, undefined);
  const issuesEmpty = issuesFn(
    { first: () => ({ json: { values: [] } }) },
    () => ({ first: () => ({ json: { baseUrl: 'https://test.atlassian.net', boardId: 61 } }) }),
    env
  )[0].json;
  assert.equal(issuesEmpty.isError, true);
  assert.equal('authHeader' in issuesEmpty, false);

  // jira-poll-prepare + jira-my-tasks-query
  const pollCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/qa/jira-poll-prepare.js'), 'utf8');
  const pollFn = new Function('$env', pollCode);
  const poll = pollFn(env)[0].json;
  assert.equal('authHeader' in poll, false);
  assert.ok(!JSON.stringify(poll).includes('fake-token'));

  const myTasksCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/atlassian/jira-my-tasks-query.js'), 'utf8');
  const myTasksFn = new Function('require', '$input', '$', '$env', myTasksCode);
  const myTasks = myTasksFn(
    require,
    { first: () => ({ json: {} }) },
    () => ({ first: () => null }),
    env
  )[0].json;
  assert.equal('authHeader' in myTasks, false);
  assert.equal(myTasks.myAccountId, '712020:acc-12345');
  assert.ok(!JSON.stringify(myTasks).includes('fake-token'));

  // metabase-prepare-query: không xuất sessionToken/token
  const metabaseCode = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/db/metabase-prepare-query.js'), 'utf8');
  const metabaseFn = new Function('require', '$input', '$', '$env', metabaseCode);
  const metabase = metabaseFn(
    require,
    { first: () => ({ json: { query: 'SELECT 1', database: 'openapi' } }) },
    () => ({ first: () => null }),
    env
  )[0].json;
  assert.equal(metabase.isError, false);
  assert.equal('sessionToken' in metabase, false);
  assert.ok(!JSON.stringify(metabase).includes('mb_uat_secret_token'));
  assert.ok(!JSON.stringify(metabase).includes('mb_uat_session_secret'));
});

test('n8n workflows: HTTP nodes lấy Authorization/Session từ $env, Confluence prep không xuất authHeader', () => {
  const expected = [
    ['n8n-workflows/atlassian/jira-fast-ingestor.json', ['Fetch Jira REST API']],
    ['n8n-workflows/atlassian/jira-my-tasks-notifier.json', ['Query Jira API']],
    ['n8n-workflows/atlassian/jira-ready-to-test-notifier.json', ['Query Board 61 Ready Issues']],
    ['n8n-workflows/atlassian/jira-spec-pusher.json', ['Update Jira Description API']],
    ['n8n-workflows/atlassian/confluence-doc-fetcher.json', ['Fetch Confluence REST API']],
    ['n8n-workflows/ops/sm-daily-standup-cron.json', ['Query Active Sprint of Board 61', 'Query Board 61 Sprint Issues']]
  ];
  for (const [file, names] of expected) {
    const wf = JSON.parse(fs.readFileSync(path.join(projectRoot, file), 'utf8'));
    for (const name of names) {
      const node = wf.nodes.find((n) => n.name === name);
      assert.ok(node, `${file}: thiếu node ${name}`);
      const auth = (node.parameters?.headerParameters?.parameters || [])
        .find((h) => String(h.name).toLowerCase() === 'authorization');
      assert.equal(auth?.value, '={{ $env.ATLASSIAN_AUTH_HEADER }}', `${file}:${name} phải dùng $env.ATLASSIAN_AUTH_HEADER`);
    }
  }

  const metabaseWf = JSON.parse(fs.readFileSync(path.join(projectRoot, 'n8n-workflows/data-recon/metabase-query-executor.json'), 'utf8'));
  const metabaseNode = metabaseWf.nodes.find((n) => n.name === 'Execute Metabase HTTP Request');
  const headerValues = Object.fromEntries((metabaseNode.parameters?.headerParameters?.parameters || []).map((h) => [h.name, h.value]));
  assert.equal(headerValues['X-Metabase-Session'], '={{ $env.METABASE_UAT_API_TOKEN || $env.METABASE_UAT_SESSION_TOKEN }}');
  assert.equal(headerValues.Cookie, '=metabase.SESSION={{ $env.METABASE_UAT_API_TOKEN || $env.METABASE_UAT_SESSION_TOKEN }}');

  const confluenceWf = JSON.parse(fs.readFileSync(path.join(projectRoot, 'n8n-workflows/atlassian/confluence-doc-fetcher.json'), 'utf8'));
  const prepNode = confluenceWf.nodes.find((n) => n.name === 'Prepare Confluence Request');
  assert.match(prepNode.parameters.jsCode, /confluenceApiUrl/);
  assert.doesNotMatch(prepNode.parameters.jsCode, /authHeader|ATLASSIAN_API_TOKEN/);

  // Không còn consumer nào đọc secret từ output node trước
  const workflowDir = path.join(projectRoot, 'n8n-workflows');
  const stack = [workflowDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.json')) {
        const raw = fs.readFileSync(full, 'utf8');
        assert.doesNotMatch(raw, /\$json\.(?:authHeader|sessionToken)\b/, `${full} còn đọc $json secret`);
      }
    }
  }
});

test('split-n8n-env: tự suy ra ATLASSIAN_AUTH_HEADER từ email + token, ghi đè header cũ, giữ mode 600', (t) => {
  const tmp = makeTempRoot(t);
  const token = 'tok#with-special';
  fs.writeFileSync(path.join(tmp, '.env'), [
    'ATLASSIAN_BASE_URL=https://test.atlassian.net',
    'ATLASSIAN_EMAIL=qa@example.com',
    `ATLASSIAN_API_TOKEN="${token}"`,
    'ATLASSIAN_AUTH_HEADER=Basic stale-value',
    'TRADING_PROD_USERNAME=prod-user',
    'N8N_WEBHOOK_SECRET=existing-secret'
  ].join('\n'));

  const summary = ensureN8nEnvFile(tmp);
  const out = fs.readFileSync(path.join(tmp, '.env.n8n'), 'utf8');
  const expectedAuth = `Basic ${Buffer.from(`qa@example.com:${token}`).toString('base64')}`;
  assert.equal(summary.keptKeys, 5);
  assert.equal(summary.excludedKeys, 1);
  assert.equal(summary.generatedWebhookSecret, false);
  assert.equal(out.match(/^ATLASSIAN_AUTH_HEADER=/gm)?.length, 1);
  assert.ok(out.includes(`ATLASSIAN_AUTH_HEADER=${expectedAuth}`));
  assert.ok(!out.includes('Basic stale-value'));
  assert.doesNotMatch(out, /TRADING_PROD_USERNAME/);
  assert.equal(fs.statSync(path.join(tmp, '.env.n8n')).mode & 0o777, 0o600);

  // Thiếu email/token thì giữ nguyên header thủ công nếu có
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wave2-env-'));
  t.after(() => fs.rmSync(tmp2, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tmp2, '.env'), [
    'ATLASSIAN_BASE_URL=https://test.atlassian.net',
    'ATLASSIAN_AUTH_HEADER=Basic manual-header',
    'N8N_WEBHOOK_SECRET=existing-secret'
  ].join('\n'));
  ensureN8nEnvFile(tmp2);
  const out2 = fs.readFileSync(path.join(tmp2, '.env.n8n'), 'utf8');
  assert.equal(out2.match(/^ATLASSIAN_AUTH_HEADER=/gm)?.length, 1);
  assert.ok(out2.includes('ATLASSIAN_AUTH_HEADER=Basic manual-header'));

  // Giá trị bọc nháy kèm comment cuối dòng & trùng key (lấy dòng cuối như dotenv/docker)
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'wave2-env-'));
  t.after(() => fs.rmSync(tmp3, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tmp3, '.env'), [
    'ATLASSIAN_EMAIL=old@example.com',
    'ATLASSIAN_API_TOKEN=old-token',
    'ATLASSIAN_EMAIL="new@example.com" # inline comment',
    'ATLASSIAN_API_TOKEN="new_tok_123" # token comment',
    'export ATLASSIAN_AUTH_HEADER=Basic exported-stale',
    'N8N_WEBHOOK_SECRET=existing-secret'
  ].join('\n'));
  ensureN8nEnvFile(tmp3);
  const out3 = fs.readFileSync(path.join(tmp3, '.env.n8n'), 'utf8');
  const expectedNew = `Basic ${Buffer.from('new@example.com:new_tok_123').toString('base64')}`;
  assert.equal(out3.match(/^ATLASSIAN_AUTH_HEADER=/gm)?.length, 1);
  assert.ok(out3.includes(`ATLASSIAN_AUTH_HEADER=${expectedNew}`), 'Phải parse đúng giá trị bọc nháy kèm comment và lấy dòng cuối');
  assert.ok(!out3.includes('exported-stale'));
});

test('web-ui-locator-runner: sanitize credential khỏi output bridge cả success và error', async (t) => {
  const tmp = makeTempRoot(t);
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (req.url.startsWith('/error')) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bridge failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // Tạo cấu trúc lồng sâu > 8 tầng (10 tầng) để đảm bảo sanitizer không cắt tầng
      const deepLeaf = {
        passwordConfirm: 'deep-pass-confirm',
        accessToken: 'deep-access-tok',
        refreshToken: 'deep-refresh-tok',
        clientSecret: 'deep-client-sec',
        apiSecret: 'deep-api-sec',
        privateKey: 'deep-priv-key',
        'x-auth-token': 'deep-x-auth',
        safeDeepValue: 'keep-deep'
      };
      let deepObj = deepLeaf;
      for (let i = 0; i < 10; i++) deepObj = { level: i, child: deepObj };
      res.end(JSON.stringify({
        success: true,
        locators: [{ selector: '#login' }],
        tradingPassword: 'secret-pass',
        tradingUsername: 'secret-user',
        authHeader: 'Basic secret',
        sessionToken: 'sess-secret',
        meta: {
          authorization: 'Bearer nested-secret',
          'x-bridge-token': 'bridge-nested',
          safeField: 'keep-me'
        },
        deepObj,
        steps: [
          { action: 'fill', password: 'nested-step-password', selector: '#pw' }
        ]
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  const code = fs.readFileSync(path.join(projectRoot, 'scripts/n8n-nodes/qa/web-ui-locator-runner.js'), 'utf8');
  const fn = new AsyncFunction('require', '$input', '$', '$env', code);
  const input = {
    issueKey: 'ABC-1',
    targetPage: '/login',
    tradingUsername: 'user-secret',
    tradingPassword: 'pass-secret',
    password: 'extra-secret',
    authHeader: 'Basic input-secret',
    sessionToken: 'input-session',
    cookie: 'sid=secret',
    headers: { 'x-n8n-webhook-secret': 'wh-secret', 'user-agent': 'test' }
  };
  const env = { HOST_BRIDGE_URL: `http://127.0.0.1:${port}`, HOST_BRIDGE_TOKEN: 'bridge-token' };

  const ok = await fn(require, { first: () => ({ json: input }) }, () => ({ first: () => null }), env);
  const okJson = ok[0].json;
  assert.equal(okJson.success, true);
  assert.deepEqual(okJson.locators, [{ selector: '#login' }]);
  for (const key of ['tradingPassword', 'tradingUsername', 'authHeader', 'sessionToken']) {
    assert.equal(key in okJson, false, `success output không được chứa ${key}`);
  }
  assert.equal(okJson.meta.safeField, 'keep-me');
  assert.equal('authorization' in okJson.meta, false, 'nested authorization phải bị loại');
  assert.equal('x-bridge-token' in okJson.meta, false, 'nested x-bridge-token phải bị loại');
  assert.equal('password' in okJson.steps[0], false, 'nested password trong array phải bị loại');
  assert.equal(okJson.steps[0].selector, '#pw');
  let leaf = okJson.deepObj;
  for (let i = 0; i < 10; i++) leaf = leaf.child;
  assert.equal(leaf.safeDeepValue, 'keep-deep');
  for (const deepKey of ['passwordConfirm', 'accessToken', 'refreshToken', 'clientSecret', 'apiSecret', 'privateKey', 'x-auth-token']) {
    assert.equal(deepKey in leaf, false, `key biến thể ở depth > 8 (${deepKey}) phải bị loại`);
  }
  assert.equal(requests[0].tradingPassword, 'pass-secret');
  assert.equal(requests[0].tradingUsername, 'user-secret');

  const err = await fn(
    require,
    { first: () => ({ json: { ...input, issueKey: 'ABC-2' } }) },
    () => ({ first: () => ({ json: {} }) }),
    { ...env, HOST_BRIDGE_URL: `http://127.0.0.1:${port}/error` }
  );
  const errJson = err[0].json;
  assert.equal(errJson.success, false);
  for (const key of ['tradingPassword', 'tradingUsername', 'password', 'authHeader', 'sessionToken', 'cookie']) {
    assert.equal(key in errJson, false, `error output không được chứa ${key}`);
  }
  assert.equal('x-n8n-webhook-secret' in errJson.headers, false, 'nested webhook secret phải bị loại ở error output');
  assert.equal(errJson.headers['user-agent'], 'test');
});

test('SSRF host-bridge: tôn trọng SSRF_ALLOWLIST_HOSTS trong .env nhưng luôn chặn control-plane ports', async (t) => {
  const tmp = makeTempRoot(t);
  fs.writeFileSync(path.join(tmp, '.env'), [
    'SSRF_ALLOWLIST_HOSTS=127.0.0.1,localhost',
    'WEB_BASE_URL=https://web-uat.example.com',
    'TRADING_UAT_USERNAME=u',
    'TRADING_UAT_PASSWORD=p'
  ].join('\n'));

  await withEnv({ SSRF_ALLOWLIST_HOSTS: undefined }, async () => {
    assert.equal(await isBlockedSsrfUrlAsync('http://127.0.0.1:5680/run-pytest', { allowlistRaw: '127.0.0.1,localhost' }), true);
    assert.equal(await isBlockedSsrfUrlAsync('http://localhost:5678/webhook/repo-sync', { allowlistRaw: '127.0.0.1,localhost' }), true);
    assert.equal(await isBlockedSsrfUrlAsync('http://127.0.0.1:8080/app', { allowlistRaw: '127.0.0.1,localhost' }), false);

    // Cloud metadata (IPv4, Alibaba 100.100.100.200, AWS IPv6 fd00:ec2::254) bị chặn cứng TRƯỚC allowlist
    assert.equal(isBlockedSsrfUrl('http://169.254.169.254/latest/meta-data/', { allowlistRaw: '169.254.169.254' }), true);
    assert.equal(isBlockedSsrfUrl('http://100.100.100.200/latest/meta-data/', { allowlistRaw: '100.100.100.200' }), true);
    assert.equal(isBlockedSsrfUrl('http://[::ffff:100.100.100.200]/', { allowlistRaw: '100.100.100.200' }), true);
    assert.equal(isBlockedSsrfUrl('http://[fd00:ec2::254]/latest/meta-data/', { allowlistRaw: 'fd00:ec2::254' }), true);
    assert.equal(isBlockedSsrfUrl('http://[fd00:0ec2:0:0:0:0:0:0254]/latest/meta-data/'), true);
    assert.equal(await isBlockedSsrfUrlAsync('http://[fd00:ec2::254]/latest/meta-data/'), true);

    // Allowlist hostname nhưng DNS trả về metadata hoặc control-plane loopback vẫn PHẢI bị chặn cứng
    assert.equal(await isBlockedSsrfUrlAsync('https://rebind-meta.test/x', {
      allowlistRaw: 'rebind-meta.test',
      dnsLookup: async () => [{ address: '169.254.169.254' }]
    }), true);
    assert.equal(await isBlockedSsrfUrlAsync('https://rebind-v6meta.test/x', {
      allowlistRaw: 'rebind-v6meta.test',
      dnsLookup: async () => [{ address: 'fd00:0ec2::254' }]
    }), true);
    assert.equal(await isBlockedSsrfUrlAsync('https://rebind-cp.test:5680/run-pytest', {
      allowlistRaw: 'rebind-cp.test',
      dnsLookup: async () => [{ address: '127.0.0.1' }]
    }), true);
    assert.equal(await isBlockedSsrfUrlAsync('https://allowed-local.test:8080/app', {
      allowlistRaw: 'allowed-local.test',
      dnsLookup: async () => [{ address: '127.0.0.1' }]
    }), false);

    // UAT nội bộ (RFC1918) mặc định được phép cho Host Bridge, nhưng bị chặn ở cả sync & async khi bật blockPrivateNetworks
    assert.equal(isBlockedSsrfUrl('https://10.0.0.1/uat'), false);
    assert.equal(isBlockedSsrfUrl('https://10.0.0.1/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://172.16.1.1/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://192.168.1.1/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://100.64.0.1/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://[fc00::1]/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://[fd12::1]/uat', { blockPrivateNetworks: true }), true);
    assert.equal(isBlockedSsrfUrl('https://[fe80::1]/uat'), true);
    assert.equal(isBlockedSsrfUrl('https://[febf::1]/uat'), true);
    assert.equal(isBlockedSsrfUrl('https://[::ffff:10.0.0.1]/uat', { blockPrivateNetworks: true }), true);
    assert.equal(await isBlockedSsrfUrlAsync('https://10.0.0.1/uat', { blockPrivateNetworks: true }), true);

    // Control-plane port trên loopback vẫn bị chặn 400 ngay cả khi .env có SSRF_ALLOWLIST_HOSTS=127.0.0.1
    const blockedCp = await handleDiscoverWebLocators({
      issueKey: 'WEB-1',
      urlOverride: 'http://127.0.0.1:5680/run-pytest',
      skipLogin: true
    }, tmp);
    assert.equal(blockedCp.status, 400);

    // Non-control-plane port trên 127.0.0.1 được phép vượt qua cổng SSRF nhờ .env (đi tới trusted-origin guard 403 do loginUrl khác origin)
    const passedSsrf = await handleDiscoverWebLocators({
      issueKey: 'WEB-1',
      urlOverride: 'http://127.0.0.1:9999/app',
      loginUrl: 'http://8.8.8.8:8080/login',
      skipLogin: false
    }, tmp);
    assert.equal(passedSsrf.status, 403, 'Phải vượt qua cổng SSRF nhờ .env và đi tới trusted-origin guard (403), không trả 400 SSRF');
  });
});

test('QA Python assets: Playwright auth race, VND fallback, log rotation/failure log, Appium W3C swipe/connectivity, WS cleanup', (t) => {
  const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');
  const fixtureWeb = read('plugins/qa/skills/qa-auto-design/assets/fixtures_web_ui.py');
  const pomWeb = read('plugins/qa/skills/qa-auto-design/assets/web_ui_pom.py');
  for (const [name, src] of [['fixtures_web_ui.py', fixtureWeb], ['web_ui_pom.py', pomWeb]]) {
    assert.match(src, /\.or_\(error_\w+\)\.first\.wait_for\(state="visible"/, `${name} phải dùng race .or_() thay vì chờ cứng 3s`);
    assert.doesNotMatch(src, /expect\(error_\w+\)\.to_be_visible\(timeout=3000\)/, `${name} không được chặn cứng 3s trên login thành công`);
    assert.doesNotMatch(src, /\.is_visible\(timeout=3000\)/, `${name} không dùng is_visible(timeout=...) chết`);
    assert.doesNotMatch(src, /Failed: \[AUTH_FAILED\]/, `${name} không còn fallback exception chết`);
    assert.match(src, /pytest\.fail\(/);
  }
  assert.doesNotMatch(fixtureWeb, /dashboard-container,\s*h1\b/, 'fixtures_web_ui.py không được chứa selector chung h1 gây false-positive trên trang login');

  const core = read('plugins/qa/skills/qa-auto-design/assets/conftest_core.py');
  assert.match(core, /ref, ceil, floor, tick = 72200\.0, 77200\.0, 67200\.0, 100\.0/);
  assert.match(core, /return max\(tick, floor - tick\)/);
  assert.match(core, /def _append_log_with_rotation\(/);
  assert.match(core, /TEST_OUTPUT_LOG_MAX_BYTES/);
  assert.match(core, /outcome = yield/);
  assert.match(core, /if report\.when != "call" and not report\.failed:/);
  assert.match(core, /_append_log_with_rotation\(log_file, "\\n"\.join\(log_lines\)\)/);
  assert.match(core, /\[PHASE\]: \{report\.when\}/);
  assert.match(core, /funcargs = getattr\(item, "funcargs", \{\}\) or \{\}/);

  const mobile = read('plugins/qa/skills/qa-auto-design/assets/fixtures_mobile.py');
  assert.match(mobile, /--app-bundle-id/);
  assert.match(mobile, /"bundleId": app_bundle_id/);
  assert.match(mobile, /if is_android:/);
  assert.match(mobile, /UiAutomator2Options/);
  assert.match(mobile, /XCUITestOptions/);
  assert.match(mobile, /PointerInput\(interaction\.POINTER_TOUCH, "touch"\)/);
  assert.match(mobile, /ActionBuilder\(driver, mouse=touch, duration=move_duration\)/);
  assert.match(mobile, /touch\.create_pointer_move\(duration=0,/);
  assert.doesNotMatch(mobile, /pointer_action\.pause\(/, 'Không dùng pause() sau pointer_down() gây long-press');
  assert.doesNotMatch(mobile, /driver\.swipe\(/);
  assert.doesNotMatch(mobile, /interaction\.TOUCH\b/);

  const pomMobile = read('plugins/qa/skills/qa-auto-design/assets/mobile_app_pom.py');
  assert.match(pomMobile, /mobile: setConnectivity/);
  assert.match(pomMobile, /mobile: getConnectivity/);
  assert.doesNotMatch(pomMobile, /set_network_connection/);
  assert.match(pomMobile, /all\(isinstance\(state\.get\(k\), bool\) for k in \("wifi", "data", "airplaneMode"\)\)/);
  assert.match(pomMobile, /def _is_unsupported_connectivity_error\(/);
  assert.match(pomMobile, /restore_needed = True\n\s+_set_device_connectivity\(/);
  assert.match(pomMobile, /finally:/);
  assert.match(pomMobile, /PointerInput\(interaction\.POINTER_TOUCH, "touch"\)/);
  assert.match(pomMobile, /ActionBuilder\(self\.driver, mouse=touch, duration=600\)/);
  assert.doesNotMatch(pomMobile, /pointer_action\.pause\(/, 'Không dùng pause() sau pointer_down() gây long-press');

  const ws = read('plugins/qa/skills/qa-auto-design/assets/fixtures_ws.py');
  assert.match(ws, /ws = self\._ws\n\s+self\._ws = None/);
  assert.match(ws, /transport = getattr\(ws, "transport", None\)/);
  assert.match(ws, /⚠️ Lỗi đóng kết nối WS/);
  assert.match(ws, /finally:\n\s+if self\._collector/);
  assert.match(ws, /⚠️ Lỗi dọn dẹp kết nối WS/);
  assert.match(ws, /except Exception as cleanup_err:/);

  // Thực thi kiểm chứng hành vi thật bằng .venv/bin/pytest nếu có
  const venvPytest = path.join(projectRoot, '.venv', 'bin', 'pytest');
  if (fs.existsSync(venvPytest)) {
    const tmpPy = makeTempRoot(t);
    const testDir = path.join(tmpPy, 'test');
    fs.mkdirSync(testDir, { recursive: true });
    fs.copyFileSync(path.join(projectRoot, 'plugins/qa/skills/qa-auto-design/assets/conftest_core.py'), path.join(testDir, 'conftest.py'));
    fs.copyFileSync(path.join(projectRoot, 'plugins/qa/skills/qa-auto-design/assets/fixtures_ws.py'), path.join(testDir, 'fixtures_ws.py'));
    fs.writeFileSync(path.join(testDir, 'test_runtime_check.py'), [
      'import asyncio',
      'import pytest',
      'from fixtures_ws import WSClient',
      '',
      'def test_vnd_fallback(valid_order_symbol):',
      '    assert valid_order_symbol["reference_price"] == 72200.0',
      '    assert valid_order_symbol["tick_size"] == 100.0',
      '    assert valid_order_symbol["resolve_price"]("UNDER_FLOOR_1_TICK") == 67100.0',
      '',
      '@pytest.fixture',
      'def boom_setup():',
      '    raise RuntimeError("setup-err")',
      '',
      'def test_setup_logged(boom_setup):',
      '    pass',
      '',
      'def test_ws_close_fallback():',
      '    closed = {"transport": False}',
      '    class FakeTransport:',
      '        def close(self): closed["transport"] = True',
      '    class FakeWS:',
      '        transport = FakeTransport()',
      '        async def close(self): raise RuntimeError("close-err")',
      '    events = []',
      '    class Collector:',
      '        def record_ws(self, et, **kw): events.append(et)',
      '    c = WSClient("wss://example.com/ws", collector=Collector())',
      '    c._ws = FakeWS()',
      '    asyncio.run(c.close())',
      '    assert c._ws is None and closed["transport"] is True and events == ["CLOSE"]',
      ''
    ].join('\n'));
    const run = spawnSync(venvPytest, [path.join(testDir, 'test_runtime_check.py'), '-q', '--tb=short'], {
      cwd: tmpPy,
      encoding: 'utf8',
      env: { ...process.env, TEST_OUTPUT_LOG_MAX_BYTES: '600' }
    });
    assert.match(run.stdout, /2 passed, 1 error/, `Pytest runtime check bất thường:\n${run.stdout}\n${run.stderr}`);
    const logMain = fs.readFileSync(path.join(testDir, 'result', 'test-output.log'), 'utf8');
    const logRotPath = path.join(testDir, 'result', 'test-output.log.1');
    assert.equal(fs.existsSync(logRotPath), true, 'Phải xoay vòng test-output.log sang .1 khi vượt TEST_OUTPUT_LOG_MAX_BYTES');
    const allLogs = logMain + '\n' + fs.readFileSync(logRotPath, 'utf8');
    assert.match(allLogs, /\[TESTCASE\]: test_setup_logged \| \[PHASE\]: setup \| \[STATUS\]: FAILED/);
    assert.match(allLogs, /\[TESTCASE\]: test_ws_close_fallback \| \[PHASE\]: call \| \[STATUS\]: PASSED/);
  }
});

test('package.json: bỏ pretest tự ghi đè generated files, khóa marked/smol-toml bản vá lỗ hổng', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  assert.equal('pretest' in pkg.scripts, false);
  assert.equal(pkg.scripts.test, 'npm run validate && npm run test:unit && npm run evals');
  assert.equal(pkg.devDependencies['smol-toml'], '^1.9.1');
  assert.equal(pkg.overrides.marked, '^4.3.0');
  const lock = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/marked'].version, '4.3.0');
  assert.equal(lock.packages['node_modules/smol-toml'].version, '1.9.1');
  assert.equal(lock.packages['node_modules/md-to-adf'].version, '0.6.4');
});
