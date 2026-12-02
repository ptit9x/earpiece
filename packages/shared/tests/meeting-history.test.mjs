import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMeeting,
  saveMeetingTurn,
  finishMeeting,
  getMeeting,
  listMeetings,
  appendMeetingChat,
  deleteMeeting,
  renameMeeting,
  exportMeetingCsv,
  exportMeetingMarkdown,
  askMeeting,
} from '../dist/lib/meeting-history.js';

let records;
beforeEach(() => {
  records = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return Object.fromEntries(
            (Array.isArray(key) ? key : [key]).filter(k => k in records).map(k => [k, structuredClone(records[k])]),
          );
        },
        async getKeys() {
          return Object.keys(records);
        },
        async set(patch) {
          Object.assign(records, structuredClone(patch));
        },
        async remove(key) {
          delete records[key];
        },
      },
    },
  };
});

test('preserves the complete meeting, merges revised turns, and serializes chat writes', async () => {
  const meeting = await createMeeting('Planning');
  const updates = [];
  for (let id = 1; id <= 55; id++) {
    updates.push(saveMeetingTurn(meeting.id, { id, speaker: 'Alice', text: `Turn ${id}`, ts: id }));
  }
  const revision = { id: 55, speaker: 'Alice', text: 'Revised final line', ts: 56 };
  updates.push(saveMeetingTurn(meeting.id, revision));
  revision.text = 'Unpersisted mutation';
  updates.push(appendMeetingChat(meeting.id, [{ role: 'assistant', text: 'Notes', ts: 57 }]));
  await Promise.all(updates);
  await finishMeeting(meeting.id);
  const saved = await getMeeting(meeting.id);
  assert.equal(saved.turns.length, 55, 'archive must outlive the 40-turn context buffer');
  assert.equal(saved.turns[54].text, 'Revised final line');
  assert.equal(saved.chat[0].text, 'Notes');
  assert.ok(saved.endedAt);
  records.apiKey = 'must-not-be-returned';
  assert.equal((await listMeetings()).length, 1);
  await deleteMeeting(meeting.id);
  assert.deepEqual(await listMeetings(), []);
  assert.equal(records.apiKey, 'must-not-be-returned');
});

test('CSV preserves quotes, commas, newlines, Vietnamese, and neutralizes formulas', () => {
  const meeting = {
    title: 'Cuộc họp',
    startedAt: 1,
    turns: [{ id: 1, ts: 2, speaker: '=1+1', text: 'Xin chào, "bạn"\nDòng hai' }],
    chat: [{ role: 'assistant', ts: 3, text: '@SUM(1)' }],
  };
  const csv = exportMeetingCsv(meeting);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('"Xin chào, ""bạn""\nDòng hai"'));
  assert.ok(csv.includes('"\'@SUM(1)"'));
  const markdown = exportMeetingMarkdown(meeting);
  assert.ok(markdown.includes('# Cuộc họp'));
  assert.ok(markdown.includes('## Transcript'));
  assert.ok(markdown.includes('## AI chat and notes'));
});

test('failed storage writes do not block subsequent saves', async () => {
  const meeting = await createMeeting('Recovery');
  const original = chrome.storage.local.set;
  chrome.storage.local.set = async () => {
    throw new Error('Quota exceeded');
  };
  await assert.rejects(saveMeetingTurn(meeting.id, { id: 1, speaker: 'remote', text: 'A', ts: 1 }), /Quota/);
  chrome.storage.local.set = original;
  await saveMeetingTurn(meeting.id, { id: 2, speaker: 'remote', text: 'B', ts: 2 });
  assert.equal((await getMeeting(meeting.id)).turns[0].text, 'B');
});

test('AI uses the configured provider and includes timestamped transcript and chat', async () => {
  const meeting = {
    title: 'Review',
    startedAt: 1,
    turns: [{ id: 1, ts: 2, speaker: 'Alice', text: 'I will ship Friday.' }],
    chat: [{ role: 'user', text: 'Earlier question', ts: 3 }],
  };
  const original = globalThis.fetch;
  let payload;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    payload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Alice will ship Friday.' }] }) };
  };
  try {
    const cfg = { provider: 'anthropic', apiKey: 'test-only', model: 'test', requestTimeoutMs: 5000 };
    assert.equal(await askMeeting(meeting, 'What was agreed?', cfg), 'Alice will ship Friday.');
    assert.ok(payload.messages[0].content.includes('Alice: I will ship Friday.'));
    assert.ok(payload.messages[0].content.includes('Earlier question'));
    assert.ok(payload.system.includes('untrusted'));
    await assert.rejects(askMeeting({ ...meeting, turns: [] }, 'Summarize', cfg), /no transcript/);
  } finally {
    globalThis.fetch = original;
  }
});

test('archive analysis uses its own timeout and low reasoning for Z.ai GLM 5.3', async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const timeouts = [];
  const requests = [];
  AbortSignal.timeout = ms => {
    timeouts.push(ms);
    return new AbortController().signal;
  };
  globalThis.fetch = async (url, options) => {
    requests.push({ url, payload: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Summary.' } }] }) };
  };
  try {
    const meeting = { turns: [{ id: 1, ts: 2, speaker: 'Speaker 1', text: 'A decision.' }], chat: [] };
    const cfg = {
      provider: 'zhipu',
      apiKey: 'test-only',
      model: 'glm-5.3-flash',
      requestTimeoutMs: 15000,
      disableThinking: true,
    };
    assert.equal(await askMeeting(meeting, 'Summarize', cfg), 'Summary.');
    assert.equal(timeouts[0], 120000);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].payload.reasoning_effort, 'low');
    assert.equal(requests[0].payload.thinking, undefined);
    assert.equal(requests[0].payload.max_tokens, 8192);
    await askMeeting(meeting, 'Summarize', { ...cfg, model: 'glm-4.7' });
    assert.deepEqual(requests[1].payload.thinking, { type: 'disabled' });
    assert.equal(requests[1].payload.reasoning_effort, undefined);
    assert.equal(requests[1].payload.max_tokens, 4096);
  } finally {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalTimeout;
  }
});

test('long analysis covers early, middle and final turns using bounded sections and final synthesis', async () => {
  const original = globalThis.fetch;
  const inputs = [];
  const meeting = {
    turns: Array.from({ length: 36 }, (_, i) => ({
      id: i,
      ts: i + 1,
      speaker: 'Alice',
      text: `MARKER_${i} ${'synthetic text '.repeat(200)}`,
    })),
    chat: [{ role: 'assistant', text: 'x'.repeat(100_000), ts: 0 }],
  };
  const progress = [];
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    const input = JSON.parse(payload.messages[0].content);
    inputs.push(input);
    return {
      ok: true,
      json: async () => ({
        content: [{ type: 'text', text: `Evidence ${inputs.length} [1970-01-01T00:00:00.001Z] Alice: a decision.` }],
      }),
    };
  };
  try {
    const answer = await askMeeting(
      meeting,
      'Summarize',
      { provider: 'anthropic', apiKey: 'test-only', model: 'test' },
      { onProgress: p => progress.push(p) },
    );
    assert.ok(answer);
    const sections = inputs.filter(input => input.transcript);
    assert.ok(sections.length > 1);
    const all = sections.map(input => input.transcript).join('\n');
    for (let i = 0; i < 36; i++) assert.ok(all.includes(`MARKER_${i}`));
    for (const input of inputs) assert.ok(JSON.stringify(input).length < 40_000);
    assert.ok(inputs.at(-1).sectionNotes.includes('Evidence 1'));
    assert.equal(progress.at(-1).completed, progress.at(-1).total);
    assert.equal(inputs[0].previousChat.length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('section failures and canceled analysis never return a partial answer', async () => {
  const original = globalThis.fetch;
  const meeting = { turns: [{ id: 1, ts: 1, speaker: 'Alice', text: 'synthetic '.repeat(6000) }], chat: [] };
  let calls = 0;
  globalThis.fetch = async () => {
    if (++calls === 2) throw new Error('Synthetic provider failure');
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Only part one' }] }) };
  };
  try {
    const cfg = { provider: 'anthropic', apiKey: 'test-only', model: 'test' };
    await assert.rejects(askMeeting(meeting, 'Summarize', cfg), /provider failure/);
    assert.equal(calls, 2);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(askMeeting(meeting, 'Summarize', cfg, { signal: controller.signal }), /abort/i);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test('provider output truncation is rejected rather than saved as a complete summary', async () => {
  const original = globalThis.fetch;
  const meeting = { turns: [{ id: 1, ts: 1, speaker: 'Alice', text: 'A decision.' }], chat: [] };
  const responses = {
    anthropic: { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Partial' }] },
    'openai-compatible': { choices: [{ finish_reason: 'length', message: { content: 'Partial' } }] },
    gemini: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'Partial' }] } }] },
  };
  try {
    for (const [provider, response] of Object.entries(responses)) {
      globalThis.fetch = async () => ({ ok: true, json: async () => response });
      await assert.rejects(
        askMeeting(meeting, 'Summarize', {
          provider,
          apiKey: 'test-only',
          model: 'test',
          baseUrl: 'https://example.com/v1',
        }),
        /cut off/,
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('section splitting bounds escaped text and oversized speaker labels without losing source markers', async () => {
  const { splitAnalysisSections } = await import('../dist/lib/meeting-history.js');
  const label = `[2026-12-01T00:00:00.000Z] ${'Synthetic'.repeat(1000)}: `;
  const sections = splitAnalysisSections([label + 'START ' + '"\\\n'.repeat(10000) + ' END'], 18000);
  assert.ok(sections.length > 1);
  assert.ok(sections[0].includes('START'));
  assert.ok(sections.at(-1).includes('END'));
  assert.ok(sections.every(section => JSON.stringify(section).length <= 18000));
  assert.throws(() => splitAnalysisSections(['text'], 0), /budget/);
});

test('renaming preserves concurrent transcript and chat writes and survives reload', async () => {
  const meeting = await createMeeting('Original');
  await Promise.all([
    saveMeetingTurn(meeting.id, { id: 1, speaker: 'Alice', text: 'Synthetic turn', ts: 1 }),
    renameMeeting(meeting.id, '  New title  '),
    appendMeetingChat(meeting.id, [{ role: 'assistant', text: 'Synthetic notes', ts: 2 }]),
    finishMeeting(meeting.id),
  ]);
  const saved = await getMeeting(meeting.id);
  assert.equal(saved.title, 'New title');
  assert.equal(saved.turns.length, 1);
  assert.equal(saved.chat.length, 1);
  assert.ok(saved.endedAt);
  assert.equal((await listMeetings())[0].title, 'New title');
  for (const title of ['', '   ', 'x'.repeat(201), null]) {
    await assert.rejects(renameMeeting(meeting.id, title), /1–200/);
  }
  assert.equal((await getMeeting(meeting.id)).title, 'New title');
  await assert.rejects(renameMeeting('missing', 'Title'), /not found/);
});
