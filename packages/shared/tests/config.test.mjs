import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig } from '../dist/lib/config-validation.js';
import { fetchModels, saveConfig, testConnection } from '../dist/lib/hooks/use-config-queries.js';

test('config validates partial patches, numeric bounds and compatible URLs', () => {
  assert.equal(validateConfig({ activeScenario: 'discussion' }), null);
  for (const maxTokens of [0, -1, 1.2, NaN, Infinity]) assert.equal(validateConfig({ maxTokens }), 'maxTokens');
  for (const requestTimeoutMs of [0, -1, 1.2]) assert.equal(validateConfig({ requestTimeoutMs }), 'requestTimeoutMs');
  for (const minConfidence of [-0.1, 1.1, NaN]) assert.equal(validateConfig({ minConfidence }), 'minConfidence');
  assert.equal(validateConfig({ targetThreshold: 0, minConfidence: 1 }), null);
  assert.equal(validateConfig({ apiKey: ' ' }), 'apiKey');
  assert.equal(validateConfig({ model: '' }), 'model');
  assert.equal(validateConfig({ provider: 'invalid' }), 'provider');
  for (const baseUrl of ['', 'invalid', 'ftp://example.com', 'https://user:secret@example.com']) {
    assert.equal(validateConfig({ provider: 'openai-compatible', baseUrl }), 'baseUrl');
  }
  assert.equal(validateConfig({ provider: 'openai-compatible', baseUrl: 'http://localhost:1234/v1' }), null);
});

test('save rejects failed worker responses and test forwards a draft without saving', async () => {
  const messages = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: async message => {
        messages.push(message);
        return message.type === 'set-config' ? { ok: false, error: 'Fixture quota failure' } : { ok: true };
      },
    },
  };
  await assert.rejects(saveConfig({ model: 'fixture' }), /Fixture quota failure/);
  const draft = { model: 'draft' };
  await testConnection(draft);
  assert.equal(messages.at(-1).type, 'test-connection');
  assert.equal(messages.at(-1).config, draft);
  assert.equal(messages.filter(message => message.type === 'set-config').length, 1);
});

test('model catalog retains zero prices and supports more than 100 models', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { id: 'zero-priced', pricing: { prompt: '0' } },
        { id: 'unknown-price' },
        ...Array.from({ length: 110 }, (_, index) => ({ id: `model-${index}`, pricing: { prompt: '1' } })),
      ],
    }),
  });
  try {
    const models = await fetchModels('https://example.com/v1', 'fixture');
    assert.equal(models.length, 112);
    assert.equal(models.find(model => model.id === 'zero-priced').free, true);
    assert.equal(models.find(model => model.id === 'unknown-price').free, false);
  } finally {
    globalThis.fetch = previous;
  }
});

test('Z.ai standard defaults preserve existing Coding Plan configurations until explicitly changed', async () => {
  const { getConfig, providerBaseUrl, ZHIPU_BASE_URL, ZHIPU_CODING_BASE_URL } = await import(
    '../dist/lib/llm/config.js'
  );
  const original = globalThis.chrome;
  let stored = { provider: 'zhipu', apiKey: 'test-only', maxTokens: 420 };
  globalThis.chrome = { storage: { local: { get: async () => ({ ...stored }) } } };
  try {
    assert.equal(providerBaseUrl(await getConfig()), ZHIPU_CODING_BASE_URL);
    stored.zhipuApiMode = 'standard';
    assert.equal(providerBaseUrl(await getConfig()), ZHIPU_BASE_URL);
    assert.equal((await getConfig()).apiKey, 'test-only');
    stored = { maxTokens: 420 };
    assert.equal((await getConfig()).zhipuApiMode, 'standard');
    assert.equal(validateConfig({ zhipuApiMode: 'invalid' }), 'zhipuApiMode');
  } finally {
    globalThis.chrome = original;
  }
});
