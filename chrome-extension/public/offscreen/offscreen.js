/* eslint-disable */

// Offscreen document: transcribe captured meeting audio and preserve tab playback.

let audioCtx = null;
let stream = null;
let analyser = null;
let sampleTimer = null;
let flushTimer = null;
let noiseFloor = 0.005;
let pending = [];

const SAMPLE_MS = 150;
const FLUSH_MS = 750;

function send(msg) {
  try {
    const result = chrome.runtime.sendMessage(msg);
    if (result?.catch) result.catch(() => {});
  } catch (err) {
    // Ignore
  }
}

// ------------------------------------------------------------------ TAB AUDIO

async function startCapture(streamId) {
  sttListener.stop();
  stopCapture();

  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext();
  await audioCtx.resume();
  const source = audioCtx.createMediaStreamSource(stream);

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.2;
  source.connect(analyser);

  // Critical: tabCapture swallows the tab's audio unless it is piped back
  // out. Without this line the user stops hearing the meeting.
  source.connect(audioCtx.destination);

  const buf = new Float32Array(analyser.fftSize);
  sampleTimer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);

    // Slow-tracking noise floor so a hissy line or background hum does not
    // read as constant speech.
    noiseFloor = rms < noiseFloor ? rms : noiseFloor * 0.995 + rms * 0.005;
    const threshold = Math.max(0.01, noiseFloor * 2.5);

    pending.push({ ts: Date.now(), active: rms > threshold, rms: Number(rms.toFixed(4)) });
  }, SAMPLE_MS);

  flushTimer = setInterval(flush, FLUSH_MS);
}

function flush() {
  if (!pending.length) return;
  const samples = pending;
  pending = [];
  send({ type: 'remote-activity', samples });
}

function stopCapture() {
  clearInterval(sampleTimer);
  clearInterval(flushTimer);
  sampleTimer = flushTimer = null;
  pending = [];
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  audioCtx?.close().catch(() => {});
  audioCtx = null;
  analyser = null;
}

// ------------------------------------------------------------------ STT

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

class SpeechListener {
  constructor() {
    this.rec = null;
    this.running = false;
    this.lastFinalTs = Date.now();
    this.restartDelay = 300;
    this.resultCount = 0;
    this.watchdog = null;
    this.restartTimer = null;
  }

  async start(cfg) {
    console.log(
      '[Earpiece offscreen] STT start called, SpeechRecognition=',
      !!SpeechRecognition,
      'lang=',
      cfg?.sttLang,
    );
    if (!SpeechRecognition) {
      throw new Error('This browser has no Web Speech API. Use Google Chrome 135 or newer.');
    }
    if (this.running) {
      console.log('[Earpiece offscreen] STT already running, skip');
      return;
    }

    const track = stream?.getAudioTracks()[0];
    if (!track || track.readyState !== 'live') {
      throw new Error('No meeting audio track. Stop and start listening from the meeting tab.');
    }

    this.running = true;
    this.resultCount = 0;
    this.lastFinalTs = Date.now();
    try {
      await this.spawn(cfg);
      if (this.running) this.startWatchdog();
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  startWatchdog() {
    clearInterval(this.watchdog);
    const startedAt = Date.now();
    this.watchdog = setInterval(() => {
      if (!this.running) return clearInterval(this.watchdog);
      const quietMs = Date.now() - Math.max(startedAt, this.lastFinalTs);
      if (this.resultCount === 0 && quietMs > 20000) {
        send({
          type: 'stt-warning',
          warning:
            `No speech recognised in ${Math.round(quietMs / 1000)}s. ` +
            'Check that the meeting tab is playing audio and the recognition language matches the call.',
        });
      } else if (this.resultCount > 0) {
        send({ type: 'stt-warning', warning: '' });
      }
    }, 5000);
  }

  spawn(cfg) {
    console.log('[Earpiece offscreen] spawning SpeechRecognition, lang=', cfg?.sttLang || 'en-US');
    const rec = new SpeechRecognition();
    this.rec = rec;
    let started = false;
    let readyTimer;
    let resolveReady;
    let rejectReady;
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    rec.onstart = () => {
      started = true;
      clearTimeout(readyTimer);
      resolveReady();
    };
    rec.lang = cfg?.sttLang || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = event => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) {
          const now = Date.now();
          this.resultCount++;
          send({
            type: 'transcript-final',
            text,
            confidence: typeof result[0]?.confidence === 'number' ? result[0].confidence : 0,
            ts: now,
            durationMs: Math.min(now - this.lastFinalTs, 15000),
          });
          this.lastFinalTs = now;
        } else {
          interim += text;
        }
      }
      if (interim.trim()) send({ type: 'transcript-interim', text: interim.trim() });
    };

    rec.onerror = event => {
      console.warn('[Earpiece offscreen] STT error:', event.error);
      if (!started) {
        clearTimeout(readyTimer);
        rejectReady(new Error(`Meeting speech recognition: ${event.error}`));
        return;
      }
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.stop();
        send({ type: 'stt-error', error: 'Meeting speech recognition was denied by the browser.' });
        return;
      }
      send({ type: 'stt-error', error: `Speech recognition: ${event.error}` });
    };

    rec.onend = () => {
      console.log('[Earpiece offscreen] STT ended, running=', this.running, 'will restart in', this.restartDelay, 'ms');
      if (!started) {
        clearTimeout(readyTimer);
        rejectReady(new Error('Meeting speech recognition ended before it started.'));
        return;
      }
      if (!this.running || this.rec !== rec) return;
      this.restartTimer = setTimeout(() => {
        if (!this.running) return;
        this.spawn(cfg).catch(error => {
          this.stop();
          send({ type: 'stt-error', error: error.message });
        });
      }, this.restartDelay);
    };

    try {
      // Chrome 135+ accepts a live audio track. Omitting it listens to the
      // user's microphone instead of the remote meeting participants.
      const track = stream?.getAudioTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('Meeting audio capture ended. Start listening again.');
      readyTimer = setTimeout(() => {
        rejectReady(new Error('Meeting speech recognition did not start. Check your network connection.'));
      }, 10000);
      rec.start(track);
      console.log('[Earpiece offscreen] SpeechRecognition.start() succeeded');
      this.restartDelay = 300;
    } catch (e) {
      console.error('[Earpiece offscreen] SpeechRecognition.start() FAILED:', e);
      clearTimeout(readyTimer);
      rejectReady(e);
    }
    return ready;
  }

  stop() {
    this.running = false;
    clearInterval(this.watchdog);
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.watchdog = null;
    try {
      this.rec?.stop();
    } catch {}
    this.rec = null;
  }
}

const sttListener = new SpeechListener();

// ------------------------------------------------------------------ WIRING

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;

  if (msg.type === 'start-capture') {
    startCapture(msg.streamId)
      .then(() => sendResponse({ ok: true }))
      .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg.type === 'stop-capture') {
    sttListener.stop();
    stopCapture();
    sendResponse({ ok: true });
  }

  if (msg.type === 'start-stt') {
    sttListener
      .start(msg.config)
      .then(() => sendResponse({ ok: true }))
      .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg.type === 'stop-stt') {
    sttListener.stop();
    sendResponse({ ok: true });
  }
});
