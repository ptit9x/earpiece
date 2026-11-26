const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { resolve } = require('node:path');

// Exercise the actual offscreen script with browser boundaries replaced.
function setup({ denied = false } = {}) {
  let listener;
  const recognizers = [];
  const mediaRequests = [];
  const timeouts = new Map();
  const emitted = [];
  const track = {
    kind: 'audio',
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
    },
  };
  class Recognition {
    constructor() {
      recognizers.push(this);
    }
    start(input) {
      this.input = input;
      queueMicrotask(() => (denied ? this.onerror({ error: 'not-allowed' }) : this.onstart()));
    }
    stop() {
      this.onend?.();
    }
  }
  class AudioContext {
    destination = {};
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
    createMediaStreamSource() {
      return { connect() {} };
    }
    createAnalyser() {
      return { getFloatTimeDomainData() {} };
    }
  }
  runInNewContext(readFileSync(resolve(__dirname, '../public/offscreen/offscreen.js'), 'utf8'), {
    window: { SpeechRecognition: Recognition },
    AudioContext,
    console,
    navigator: {
      mediaDevices: {
        async getUserMedia(constraints) {
          mediaRequests.push(constraints);
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            listener = fn;
          },
        },
        sendMessage(msg) {
          emitted.push(msg);
          return Promise.resolve();
        },
      },
    },
    setInterval: () => 1,
    clearInterval() {},
    setTimeout(fn, ms) {
      const id = {};
      timeouts.set(id, {
        fn() {
          timeouts.delete(id);
          fn();
        },
        ms,
      });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
  });
  const request = (type, extra = {}) =>
    new Promise(resolve => listener({ target: 'offscreen', type, ...extra }, {}, resolve));
  return { request, recognizers, mediaRequests, track, timeouts, emitted };
}

test('transcribes the captured tab track, restarts on that track, and cancels restart on stop', async () => {
  const app = setup();
  assert.equal((await app.request('start-capture', { streamId: 'meeting-stream' })).ok, true);
  assert.equal((await app.request('start-stt', { config: { sttLang: 'vi-VN' } })).ok, true);
  assert.equal(app.mediaRequests.length, 1, 'must never request a microphone');
  assert.equal(app.mediaRequests[0].audio.mandatory.chromeMediaSourceId, 'meeting-stream');
  assert.equal(app.recognizers[0].input, app.track);
  assert.equal(app.recognizers[0].lang, 'vi-VN');
  app.recognizers[0].onend();
  const restart = [...app.timeouts.values()].find(timer => timer.ms === 300);
  restart.fn();
  await Promise.resolve();
  assert.equal(app.recognizers[1].input, app.track);
  app.recognizers[1].onend();
  await app.request('stop-stt');
  assert.equal([...app.timeouts.values()].filter(timer => timer.ms === 300).length, 0);
  // Even a queued callback must be inert after stop.
  restart.fn();
  assert.equal(app.recognizers.length, 2);
  await app.request('stop-capture');
  assert.equal(app.track.readyState, 'ended');
});

test('reports missing capture instead of silently using the microphone', async () => {
  const app = setup();
  const response = await app.request('start-stt');
  assert.equal(response.ok, false);
  assert.match(response.error, /No meeting audio track/);
  assert.equal(app.mediaRequests.length, 0);
});

test('reports asynchronous recognition denial as a failed start', async () => {
  const app = setup({ denied: true });
  await app.request('start-capture', { streamId: 'meeting-stream' });
  const response = await app.request('start-stt');
  assert.equal(response.ok, false);
  assert.match(response.error, /not-allowed/);
});
