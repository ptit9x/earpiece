const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { resolve } = require('node:path');

const deferred = () => {
  let resolvePromise;
  let reject;
  const promise = new Promise((resolve, fail) => {
    resolvePromise = resolve;
    reject = fail;
  });
  return { promise, resolve: resolvePromise, reject };
};
const setup = (overrides = {}) => {
  const emitted = [];
  const timers = new Map();
  let command;
  let configWrites = 0;
  const config = { provider: 'anthropic', apiKey: 'fixture', model: 'fixture-model', requestTimeoutMs: 1000 };
  const context = {
    console,
    AbortController,
    URL,
    performance,
    setTimeout(fn) {
      const id = {};
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    getConfig: async () => config,
    setConfig: async patch => {
      configWrites++;
      return { ...config, ...patch };
    },
    validateConfig: () => null,
    transcriptTranslationKey: (id, paragraph) => (paragraph === undefined ? String(id) : `${id}:${paragraph}`),
    splitTranscriptParagraphs: text => text.split('\n\n'),
    CaptionTracker: class {
      clear() {}
    },
    ConversationBuffer: class {
      recent() {
        return [];
      }
      transcriptText() {
        return 'Fixture transcript';
      }
    },
    ApiError: class extends Error {},
    findScenario: () => ({}),
    getMeetingJob: async () => null,
    chrome: {
      action: { onClicked: { addListener() {} } },
      runtime: {
        onConnect: { addListener() {} },
        onMessage: { addListener() {} },
        sendMessage: async msg => {
          emitted.push(msg);
          return { ok: true };
        },
      },
      tabs: { onRemoved: { addListener() {} } },
      commands: {
        onCommand: {
          addListener(fn) {
            command = fn;
          },
        },
      },
    },
  };
  Object.assign(context, overrides);
  const source = readFileSync(resolve(__dirname, '../src/background/index.ts'), 'utf8')
    .replace(/import 'webextension-polyfill';/, '')
    .replace(/import \{[\s\S]*?\} from '@extension\/shared';/, '');
  runInNewContext(
    `${source}\nglobalThis.api = { state, handleMessage, runLifecycle, requestSuggestion, forceSuggest, testConnection, translateTurn, invalidateTranslation, onCaption };`,
    context,
  );
  return { ...context.api, context, emitted, timers, command: name => command(name), writes: () => configWrites };
};
const args = { cfg: { requestTimeoutMs: 1000 }, text: 'Fixture question?', detection: {}, forced: true };

test('capture lifecycle rejects duplicate starts/stops without invoking them', async () => {
  const env = setup();
  const pending = deferred();
  let calls = 0;
  const first = env.runLifecycle(() => {
    calls++;
    return pending.promise;
  });
  assert.throws(
    () =>
      env.runLifecycle(() => {
        calls++;
      }),
    /in progress/,
  );
  assert.equal(calls, 1);
  pending.resolve({ listening: true });
  await first;
  await env.runLifecycle(async () => {
    calls++;
  });
  assert.equal(calls, 2);
});

test('suggestion completion is emitted on provider errors and invalid responses', async () => {
  const env = setup();
  env.context.suggestReply = async () => {
    throw new Error('Fixture failure');
  };
  await env.requestSuggestion(args);
  assert.equal(env.state.inflight, null);
  assert.equal(env.emitted.at(-1).type, 'suggestion-finished');
  assert.match(env.emitted.find(msg => msg.status === 'error').detail, /Fixture failure/);
  env.context.suggestReply = async () => ({ degraded: true });
  await env.requestSuggestion(args);
  assert.equal(env.emitted.at(-1).type, 'suggestion-finished');
});

test('new request and dismiss invalidate late provider responses', async () => {
  const env = setup();
  const older = deferred();
  env.context.suggestReply = () => older.promise;
  const first = env.requestSuggestion(args);
  env.context.suggestReply = async () => ({ for_me: true, options: [{ en: 'Newest' }] });
  await env.requestSuggestion(args);
  older.resolve({ for_me: true, options: [{ en: 'Stale' }] });
  await first;
  assert.deepEqual(
    env.emitted.filter(msg => msg.type === 'suggestion').map(msg => msg.suggestion.options[0].en),
    ['Newest'],
  );
  const pending = deferred();
  env.context.suggestReply = () => pending.promise;
  const request = env.requestSuggestion(args);
  await env.command('dismiss-suggestion');
  pending.resolve({ for_me: true, options: [{ en: 'Dismissed' }] });
  await request;
  assert.equal(env.state.lastSuggestion, null);
  assert.equal(env.emitted.filter(msg => msg.type === 'suggestion').length, 1);
});

test('timeout ends thinking; empty transcript reports an error', async () => {
  const env = setup();
  env.context.suggestReply = (_config, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  const pending = env.requestSuggestion(args);
  [...env.timers.values()][0]();
  await pending;
  assert.equal(env.emitted.at(-1).type, 'suggestion-finished');
  env.state.buffer.lastRemote = () => null;
  await env.forceSuggest({});
  assert.match(env.emitted.at(-1).detail, /Nothing heard/);
});

test('snapshot restores suggestion/source/translations and draft test does not save', async () => {
  const env = setup();
  env.state.lastSuggestion = { options: [{ en: 'Restored' }] };
  env.state.source = 'captions';
  env.state.translations.set(1, { vi: 'Bản dịch', origin: 'Fixture' });
  const snapshot = await env.handleMessage({ type: 'get-state' });
  assert.equal(snapshot.lastSuggestion, env.state.lastSuggestion);
  assert.equal(snapshot.source, 'captions');
  assert.equal(snapshot.translations[1].vi, 'Bản dịch');
  let received;
  env.context.suggestReply = async cfg => {
    received = cfg;
    return { for_me: true, options: [], intent: 'test' };
  };
  await env.testConnection({ model: 'draft-model' });
  assert.equal(received.model, 'draft-model');
  assert.equal(env.writes(), 0);
});

test('translations deduplicate and discard replies for changed turns', async () => {
  const env = setup();
  const turn = { id: 1, text: 'Original' };
  env.state.buffer.byId = () => turn;
  const pending = deferred();
  let calls = 0;
  env.context.translate = () => {
    calls++;
    return pending.promise;
  };
  const first = env.translateTurn(1);
  await Promise.resolve();
  await env.translateTurn(1);
  assert.equal(calls, 1);
  turn.text = 'Updated';
  env.invalidateTranslation(1);
  pending.resolve('Stale translation');
  await first;
  assert.equal(env.state.translations.size, 0);
  assert.equal(
    env.emitted.some(msg => msg.vi),
    false,
  );
});

test('history list sends searchable metadata and detail is loaded separately', async () => {
  const env = setup();
  const meeting = {
    id: 'fixture',
    title: 'Planning',
    turns: [{ text: 'Unique transcript phrase' }],
    chat: [{ text: 'Private chat' }],
  };
  env.context.listMeetings = async () => [meeting];
  env.context.getMeeting = async () => meeting;
  const list = await env.handleMessage({ type: 'history-list', search: 'unique transcript' });
  assert.equal(list.meetings.length, 1);
  assert.equal(list.meetings[0].turnCount, 1);
  assert.equal('turns' in list.meetings[0], false);
  assert.equal('chat' in list.meetings[0], false);
  assert.equal((await env.handleMessage({ type: 'history-get', id: 'fixture' })).meeting, meeting);
});

test('capture stream is requested before config reads and a failed start releases the lifecycle', async () => {
  const env = setup();
  const stream = deferred();
  const calls = [];
  env.context.chrome.tabCapture = {
    getMediaStreamId: () => {
      calls.push('capture');
      return stream.promise;
    },
  };
  env.context.getConfig = async () => {
    calls.push('config');
    return {};
  };
  env.context.chrome.tabs.get = async () => ({ url: 'https://example.com' });
  const start = env.handleMessage({ type: 'start', tabId: 1 });
  assert.deepEqual(calls, ['capture']);
  await assert.rejects(env.handleMessage({ type: 'start', tabId: 1 }), /in progress/);
  stream.resolve('fixture-stream');
  await assert.rejects(start, /meeting tab/);
  assert.deepEqual(calls, ['capture', 'config']);
  assert.equal(env.state.lifecycle, null);
});

test('caption messages persist word-by-word snapshots and replace same-length corrections with fresh translations', async () => {
  const { CaptionTracker } = await import('../../packages/shared/dist/lib/llm/caption-tracker.js');
  const { ConversationBuffer } = await import('../../packages/shared/dist/lib/llm/conversation-buffer.js');
  const { gate } = await import('../../packages/shared/dist/lib/llm/noise-gate.js');
  const { normalizeSpeaker, isCaptionControlText } = await import(
    '../../packages/shared/dist/lib/llm/caption-parse.js'
  );
  const saved = [];
  const env = setup({
    CaptionTracker,
    ConversationBuffer,
    gate,
    normalizeSpeaker,
    isCaptionControlText,
    repairTranscript: text => ({ text, fixes: [] }),
    getConfig: async () => ({ autoSuggest: false }),
    saveMeetingTurn: async (_id, turn) => saved.push({ ...turn }),
  });
  env.state.buffer = new ConversationBuffer();
  env.state.source = 'captions';
  env.state.listening = true;
  env.state.meetingId = 'synthetic';
  const now = Date.now();
  for (const text of ['We', 'We need', 'We need a map']) {
    await env.onCaption({ name: 'Alice', text, blockId: 'a', ts: now });
  }
  const turn = env.state.buffer.lastTurn();
  assert.equal(saved.length, 3);
  assert.equal(saved[0].text, 'We');
  assert.equal(turn.text, 'We need a map');
  env.state.translations.set(turn.id, 'Old translation');
  await env.onCaption({ name: 'Alice', text: 'We need a car', blockId: 'a', ts: now + 100 });
  assert.equal(turn.text, 'We need a car');
  assert.equal(turn.ts, now + 100);
  assert.equal(env.state.translations.has(turn.id), false);
  await env.onCaption({ name: '', text: 'arrow_downwardChuyển xuống dưới cùng.', blockId: 'control', ts: now });
  assert.equal(saved.length, 4);
});

test('pause releases capture and resume preserves the meeting and buffer', async () => {
  const env = setup();
  const buffer = env.state.buffer;
  let finished = 0;
  let created = 0;
  env.context.finishMeeting = async () => {
    finished++;
  };
  env.context.createMeeting = async () => {
    created++;
    return { id: 'unexpected' };
  };
  env.context.chrome.offscreen = { closeDocument: async () => {} };
  env.context.chrome.runtime.getContexts = async () => [{}];
  env.context.chrome.tabs.sendMessage = async () => ({ ok: true });
  env.context.chrome.tabs.get = async () => ({ url: 'https://meet.google.com/fixture' });
  let capturedTab;
  env.context.chrome.tabCapture = {
    getMediaStreamId: async ({ targetTabId }) => {
      capturedTab = targetTabId;
      return 'fixture-stream';
    },
  };
  env.state.listening = true;
  env.state.meetingId = 'existing-meeting';
  env.state.tabId = 42;
  await env.handleMessage({ type: 'pause' });
  assert.equal(env.state.paused, true);
  assert.equal(env.state.listening, false);
  assert.equal(finished, 0);
  assert.ok(env.emitted.some(msg => msg.type === 'stop-capture'));
  const sendMessage = env.context.chrome.runtime.sendMessage;
  env.context.chrome.runtime.sendMessage = async msg =>
    msg.type === 'start-stt' ? { ok: false, error: 'Fixture recognition failure' } : sendMessage(msg);
  await assert.rejects(env.handleMessage({ type: 'resume' }), /Fixture recognition failure/);
  assert.equal(env.state.paused, true);
  assert.equal(env.state.meetingId, 'existing-meeting');
  assert.equal(finished, 0);
  env.context.chrome.runtime.sendMessage = sendMessage;
  await env.handleMessage({ type: 'resume' });
  assert.equal(capturedTab, 42);
  assert.equal(env.state.listening, true);
  assert.equal(env.state.paused, false);
  assert.equal(env.state.meetingId, 'existing-meeting');
  assert.equal(env.state.buffer, buffer);
  assert.equal(created, 0);
  assert.equal(
    env.emitted.some(msg => msg.type === 'session-reset'),
    false,
  );
  await env.handleMessage({ type: 'stop' });
  assert.equal(finished, 1);
  assert.equal(env.state.meetingId, null);
});

test('paragraph translations target only their paragraph and invalidate together', async () => {
  const env = setup();
  const turn = { id: 1, text: 'First paragraph.\n\nSecond paragraph.' };
  env.state.buffer.byId = () => turn;
  const origins = [];
  env.context.translate = async (_, origin) => {
    origins.push(origin);
    return `Translated: ${origin}`;
  };
  await env.translateTurn(1, 0);
  await env.translateTurn(1, 1);
  await env.translateTurn(1, 0);
  assert.deepEqual(origins, ['First paragraph.', 'Second paragraph.']);
  assert.equal(env.state.translations.size, 2);
  assert.ok(env.emitted.some(msg => msg.paragraph === 1 && msg.vi === 'Translated: Second paragraph.'));
  env.invalidateTranslation(1);
  assert.equal(env.state.translations.size, 0);
});
