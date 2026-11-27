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
