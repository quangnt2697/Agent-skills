#!/usr/bin/env node
/**
 * Unit tests cho thứ tự ưu tiên LLM của Discord Support Bot:
 * AI local (Anthropic Messages API / DeepSeek) là chính, Gemini là fallback.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { loadSupportConfig } from '../discord-support/config.js';
import { callGeminiFlash } from '../discord-support/knowledge-engine.js';
import { classifyCustomerIntent } from '../discord-support/intent-classifier.js';
import { callLlm } from '../discord-support/llm-client.js';
import { isBlockedSsrfUrl } from '../lib/projects-config.js';

const tmpDirs = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-fallback-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) {
    fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
  }
});

const LOCAL_CFG = {
  enabled: true,
  baseUrl: 'https://ai.local.test',
  apiKey: 'local-token',
  model: 'deepseek-v4.1-flash-uncensored'
};

const GEMINI_CFG = { apiKey: 'AIzaTestMockKey12345', models: ['gemini-flash-lite-latest'] };

function anthropicResponse(text, extraBlocks = []) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      content: [...extraBlocks, { type: 'text', text }]
    })
  };
}

function geminiResponse(text) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] } }]
    })
  };
}

describe('llm-client — AI local chính, Gemini fallback', () => {
  it('ưu tiên gọi AI local (Anthropic Messages API, Bearer token) và bỏ qua Gemini khi local thành công', async () => {
    const calls = [];
    const res = await callLlm({
      prompt: 'Xin chào',
      localAi: LOCAL_CFG,
      gemini: GEMINI_CFG,
      fetchImpl: async (url, opts) => {
        calls.push({ url, opts });
        return anthropicResponse('LOCAL_ANSWER', [{ type: 'thinking', thinking: 'suy nghĩ nội bộ' }]);
      }
    });

    assert.equal(res.text, 'LOCAL_ANSWER');
    assert.equal(res.provider, 'local');
    assert.equal(res.model, 'deepseek-v4.1-flash-uncensored');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://ai.local.test/v1/messages');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer local-token');
    assert.equal(calls[0].opts.headers['anthropic-version'], '2023-06-01');
    assert.equal(JSON.parse(calls[0].opts.body).model, 'deepseek-v4.1-flash-uncensored');
  });

  it('local lỗi HTTP/network -> tự động fallback Gemini và ghi lại attempt', async () => {
    const calls = [];
    const res = await callLlm({
      prompt: 'Xin chào',
      localAi: LOCAL_CFG,
      gemini: GEMINI_CFG,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.includes('ai.local.test')) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return geminiResponse('GEMINI_FALLBACK');
      }
    });

    assert.equal(res.text, 'GEMINI_FALLBACK');
    assert.equal(res.provider, 'gemini');
    assert.equal(res.attempts.length, 1);
    assert.equal(res.attempts[0].provider, 'local');
    assert.match(res.attempts[0].error, /HTTP 503/);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /generativelanguage\.googleapis\.com/);
  });

  it('local trả về rỗng (chỉ có block thinking) -> coi là lỗi và fallback Gemini', async () => {
    const res = await callLlm({
      prompt: 'Xin chào',
      localAi: LOCAL_CFG,
      gemini: GEMINI_CFG,
      fetchImpl: async (url) => {
        if (url.includes('ai.local.test')) {
          return anthropicResponse('', [{ type: 'thinking', thinking: 'chỉ suy nghĩ' }]);
        }
        return geminiResponse('GEMINI_SECOND');
      }
    });
    assert.equal(res.text, 'GEMINI_SECOND');
    assert.equal(res.provider, 'gemini');
    assert.match(res.attempts[0].error, /không trả về nội dung text/i);
  });

  it('không cấu hình local -> dùng Gemini như cũ', async () => {
    const calls = [];
    const res = await callLlm({
      prompt: 'Hello',
      gemini: GEMINI_CFG,
      fetchImpl: async (url) => {
        calls.push(url);
        return geminiResponse('GEMINI_ONLY');
      }
    });
    assert.equal(res.text, 'GEMINI_ONLY');
    assert.equal(res.provider, 'gemini');
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^https:\/\/generativelanguage\.googleapis\.com\//);
  });

  it('callGeminiFlash truyền localAi và trả text local trước khi gọi Gemini', async () => {
    const calls = [];
    const text = await callGeminiFlash({
      apiKey: 'AIzaTestMockKey12345',
      model: 'gemini-flash-lite-latest',
      prompt: 'Cho hỏi rate limit',
      localAi: LOCAL_CFG,
      fetchImpl: async (url) => {
        calls.push(url);
        return anthropicResponse('Trả lời từ AI local');
      }
    });
    assert.equal(text, 'Trả lời từ AI local');
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 'https://ai.local.test/v1/messages');
  });
});

describe('intent-classifier — Vision local trước, Gemini fallback', () => {
  const imageAttachment = {
    url: 'https://cdn.discordapp.com/attachments/1/2/error.png',
    content_type: 'image/png',
    filename: 'error.png',
    size: 12000
  };

  it('gửi ảnh dạng Anthropic image block tới AI local và parse JSON kết quả', async () => {
    const calls = [];
    const res = await classifyCustomerIntent({
      text: 'xem giúp em ảnh này',
      channelType: 'help',
      attachments: [imageAttachment],
      geminiCfg: { apiKey: 'AIzaTestMockKey12345', flashModel: 'gemini-flash-lite-latest' },
      localAiCfg: LOCAL_CFG,
      ssrfCheck: async (u, opts) => isBlockedSsrfUrl(u, opts),
      fetchImageImpl: async () => Buffer.from('fake-png-bytes'),
      fetchImpl: async (url, opts) => {
        calls.push({ url, body: JSON.parse(opts.body) });
        return anthropicResponse(JSON.stringify({
          intent: 'question',
          shouldRespond: true,
          imageSummary: 'Ảnh lỗi HTTP 429'
        }));
      }
    });

    assert.equal(res.shouldRespond, true);
    assert.equal(res.intent, 'question');
    assert.equal(res.imageSummary, 'Ảnh lỗi HTTP 429');
    assert.equal(res.reason, 'local_multimodal_classifier');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://ai.local.test/v1/messages');
    const content = calls[0].body.messages[0].content;
    const imgBlock = content.find((b) => b.type === 'image');
    assert.equal(imgBlock.source.media_type, 'image/png');
    assert.equal(imgBlock.source.data, Buffer.from('fake-png-bytes').toString('base64'));
  });

  it('AI local lỗi -> fallback Gemini Vision', async () => {
    const calls = [];
    const res = await classifyCustomerIntent({
      text: 'xem giúp em ảnh này',
      channelType: 'help',
      attachments: [imageAttachment],
      geminiCfg: { apiKey: 'AIzaTestMockKey12345', flashModel: 'gemini-flash-lite-latest' },
      localAiCfg: LOCAL_CFG,
      ssrfCheck: async (u, opts) => isBlockedSsrfUrl(u, opts),
      fetchImageImpl: async () => Buffer.from('fake-png-bytes'),
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.includes('ai.local.test')) throw new Error('ECONNREFUSED');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({ intent: 'question', shouldRespond: true, imageSummary: 'Fallback Gemini' })
                }]
              }
            }]
          })
        };
      }
    });
    assert.equal(res.shouldRespond, true);
    assert.equal(res.imageSummary, 'Fallback Gemini');
    assert.equal(res.reason, 'gemini_multimodal_classifier');
    assert.equal(calls.length, 2);
  });
});

describe('config — đọc cấu hình AI local (fallback biến ANTHROPIC_*)', () => {
  it('ưu tiên LOCAL_AI_* và mặc định model deepseek-v4.1-flash-uncensored', () => {
    const dir = makeTempDir();
    const cfg = loadSupportConfig(dir, {
      LOCAL_AI_BASE_URL: 'https://ai.local.test',
      LOCAL_AI_API_KEY: 'k-local',
      DISCORD_BOT_TOKEN: 'tok'
    });
    assert.equal(cfg.localAi.enabled, true);
    assert.equal(cfg.localAi.baseUrl, 'https://ai.local.test');
    assert.equal(cfg.localAi.apiKey, 'k-local');
    assert.equal(cfg.localAi.model, 'deepseek-v4.1-flash-uncensored');
  });

  it('fallback sang ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_MODEL và tôn trọng LOCAL_AI_ENABLED=false', () => {
    const dir = makeTempDir();
    const cfg = loadSupportConfig(dir, {
      ANTHROPIC_BASE_URL: 'https://si.hn.office.dnse.internal',
      ANTHROPIC_AUTH_TOKEN: 'tok-anthropic',
      ANTHROPIC_MODEL: 'deepseek-v4.1-flash-uncensored'
    });
    assert.equal(cfg.localAi.enabled, true);
    assert.equal(cfg.localAi.baseUrl, 'https://si.hn.office.dnse.internal');
    assert.equal(cfg.localAi.apiKey, 'tok-anthropic');
    assert.equal(cfg.localAi.model, 'deepseek-v4.1-flash-uncensored');

    const disabled = loadSupportConfig(dir, {
      LOCAL_AI_ENABLED: 'false',
      LOCAL_AI_BASE_URL: 'https://ai.local.test',
      LOCAL_AI_API_KEY: 'k-local'
    });
    assert.equal(disabled.localAi.enabled, false);
  });
});
