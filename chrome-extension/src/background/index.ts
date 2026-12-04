/* eslint-disable */
// @ts-nocheck
import 'webextension-polyfill';
import {
  getConfig,
  validateConfig,
  createMeeting,
  saveMeetingTurn,
  finishMeeting,
  listMeetings,
  getMeeting,
  deleteMeeting,
  renameMeeting,
  startMeetingJob,
  getMeetingJob,
  claimMeetingJob,
  updateMeetingJob,
  finishMeetingJob,
  cancelMeetingJob,
  removeMeetingJob,
  setConfig,
  nameVariants,
  ConversationBuffer,
  detectTarget,
  analyzeUtterance,
  shouldDefer,
  MAX_EVALUATE_DEFERRALS,
  repairTranscript,
  gate,
  CaptionTracker,
  isCaptionControlText,
  normalizeSpeaker,
  findScenario,
  allScenarios,
  suggestReply,
  translate,
  splitTranscriptParagraphs,
  transcriptTranslationKey,
  ApiError,
} from '@extension/shared';

// Capture the tab's media stream ID the moment the user clicks the toolbar
// icon.  This is the only instant where Chrome grants activeTab for the
// target page.  Storing it lets the side panel (or any later start request)
// use it without needing a fresh grant.
//
// CRITICAL ORDER: getMediaStreamId() MUST be called BEFORE sidePanel.open().
// Both consume the user gesture, but Chrome dispatches permission checks
// synchronously when the promise is initiated.  If sidePanel.open() runs
// first it exhausts the gesture and getMediaStreamId() fails with
// "Extension has not been invoked for the current page".
//
// The listener must be synchronous (not async) so both calls are initiated
// in the same microtask as the click event.
chrome.action.onClicked.addListener(tab => {
  // 1. Grab the stream ID FIRST — requires the user gesture + activeTab.
  if (tab?.id) {
    chrome.tabCapture
      .getMediaStreamId({ targetTabId: tab.id })
      .then(streamId => {
        console.log('[Earpiece] pre-captured stream ID for tab', tab.id);
        state.pendingStreamId = streamId;
        state.pendingTabId = tab.id;
      })
      .catch(err => {
        console.warn('[Earpiece] pre-capture failed:', err?.message || err);
        state.pendingStreamId = null;
        state.pendingTabId = null;
      });
  }
  // 2. Open the side panel SECOND — still within the same synchronous handler.
  if (chrome.sidePanel) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
});

const OFFSCREEN_PATH = 'offscreen/offscreen.html';

const state = {
  listening: false,
  lifecycle: null,
  suggestionRequest: 0,
  translationRequests: new Map(),
  meetingId: null,
  paused: false,
  tabId: null,
  // Stream ID pre-captured when the user clicks the toolbar icon (the only
  // moment Chrome grants activeTab for the target tab).
  pendingStreamId: null,
  pendingTabId: null,
  buffer: new ConversationBuffer(),
  // Rolling samples of remote (tab) audio activity, used to label who spoke.
  activity: [],
  settleTimer: null,
  pendingTurn: null,
  inflight: null,
  lastSuggestion: null,
  lastError: null,
  ports: new Set(),
  // Mirrored from config so the synchronous transcript path can read it.
  debugAllRemote: false,
  // Whether to automatically fire AI suggestions on detected questions.
  autoSuggest: true,
  // Interim results arrive only while speech is in progress, so the last one
  // is the best available "still talking" signal.
  lastInterimTs: 0,
  evaluateAttempts: 0,
  // Which turn the deferral counter belongs to, and when that turn first
  // became pending. Without both, a speaker who never stops talking resets
  // the counter forever and nothing is ever answered.
  pendingTurnId: null,
  pendingSince: 0,
  // Mirrored from config so the synchronous transcript path can read them.
  glossary: [],
  noise: { minConfidence: 0.55, minWords: 2 },
  mergePolicy: 'sentence',
  droppedCount: 0,
  // Which transcript source is actually feeding the pipeline. Captions carry
  // speaker names, which Web Speech cannot produce at all, so they win
  // whenever the meeting has them switched on.
  source: 'speech',
  lastCaptionTs: 0,
  captionWatchdog: null,
  // turnId -> Vietnamese, so re-opening a line never pays for it twice.
  translations: new Map(),
};

// ---------------------------------------------------------------- ports

chrome.runtime.onConnect.addListener(port => {
  // Track connected panels for broadcasts; an idle port does not keep MV3 alive.
  state.ports.add(port);
  port.onDisconnect.addListener(() => state.ports.delete(port));
});

// ---------------------------------------------------------------- messages

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'offscreen' || msg?.panel === true) return;
  handleMessage(msg, sender)
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true; // async response
});

async function handleMessage(msg, sender) {
  switch (msg?.type) {
    case 'history-list':
      return {
        meetings: (await listMeetings())
          .filter(
            meeting =>
              !msg.search ||
              `${meeting.title} ${meeting.turns.map(turn => turn.text).join(' ')}`
                .toLowerCase()
                .includes(String(msg.search).toLowerCase()),
          )
          .map(({ turns, chat, ...meeting }) => ({ ...meeting, turnCount: turns.length })),
        activeId: state.meetingId,
      };

    case 'history-get':
      return { meeting: await getMeeting(msg.id), job: await getMeetingJob(msg.id) };

    case 'history-rename':
      return { meeting: await renameMeeting(msg.id, msg.title) };

    case 'history-delete':
      if (msg.id === state.meetingId) throw new Error('Stop listening before deleting this meeting.');
      await cancelMeetingJob(msg.id);
      await deleteMeeting(msg.id);
      await removeMeetingJob(msg.id);
      return {};

    case 'history-chat':
      return { job: await startMeetingJob(msg.id, String(msg.question || '')) };

    case 'history-job-claim':
      return claimMeetingJob(msg.id, msg.runId, sender?.tab?.id);

    case 'history-job-progress':
      return { job: await updateMeetingJob(msg.id, msg.runId, sender?.tab?.id, msg.progress) };

    case 'history-job-finish': {
      const job = await finishMeetingJob(msg.id, msg.runId, sender?.tab?.id, msg.answer, msg.error);
      if (sender?.tab?.id !== undefined) chrome.tabs.remove(sender.tab.id).catch(() => {});
      return { job };
    }

    case 'history-job-cancel':
      return { job: await cancelMeetingJob(msg.id) };

    case 'get-state':
      return {
        requestId: state.suggestionRequest,
        thinking: Boolean(state.inflight),
        source: state.source,
        translations: Object.fromEntries(state.translations),
        listening: state.listening,
        paused: state.paused,
        tabId: state.tabId,
        turns: state.buffer.recent(6),
        lastSuggestion: state.lastSuggestion,
        lastError: state.lastError,
        config: await getConfig(),
      };

    case 'set-config': {
      const invalid = validateConfig(msg.patch || {});
      if (invalid) throw new Error(`Invalid setting: ${invalid}`);
      const cfg = await setConfig(msg.patch || {});
      state.debugAllRemote = Boolean(cfg.debugAllRemote);
      mirrorConfig(cfg);
      broadcast({ type: 'debug-mode', on: state.debugAllRemote });
      broadcast({ type: 'config-changed', config: cfg });
      return { config: cfg };
    }

    case 'start':
      return runLifecycle(() => startListening(msg.tabId ?? sender?.tab?.id, msg.streamId));

    case 'resume':
      if (!state.paused) throw new Error('No paused meeting to resume.');
      return runLifecycle(() => startListening(state.tabId));

    case 'pause':
      return runLifecycle(() => stopListening(true));

    case 'stop':
      return runLifecycle(stopListening);

    case 'transcript-final':
      if (state.source !== 'speech') return {};
      onTranscript({
        text: msg.text,
        confidence: msg.confidence || 0,
        ts: msg.ts || Date.now(),
        durationMs: msg.durationMs || 0,
        speaker: 'remote',
      });
      return {};

    case 'transcript-interim':
      if (state.source !== 'speech') return {};
      state.lastInterimTs = Date.now();
      broadcast({ type: 'interim', text: msg.text });
      return {};

    case 'remote-activity':
      recordActivity(msg.samples || []);
      return {};

    case 'device':
      sendToPanel({ type: 'device', label: msg.label });
      return {};

    case 'stt-warning':
      sendToPanel({ type: 'warning', warning: msg.warning });
      return {};

    case 'caption':
      onCaption(msg);
      return {};

    case 'caption-status':
      onCaptionStatus(Boolean(msg.available));
      return {};

    case 'stt-error':
      state.lastError = msg.error;
      broadcast({ type: 'status', status: 'error', detail: msg.error });
      return {};

    case 'test-connection':
      return testConnection(msg.config);

    case 'panel-ready':
      // The side panel can be opened mid-meeting; replay the current state so
      // it is not blank until the next utterance.
      if (state.lastSuggestion) sendToPanel({ type: 'suggestion', suggestion: state.lastSuggestion });
      sendToPanel({ type: 'status', status: state.listening ? 'listening' : 'idle', paused: state.paused });
      return {};

    case 'force-suggest':
      // The user pointed at a line and said "this one was for me". Skip
      // detection entirely - their judgement beats the heuristic.
      void forceSuggest(msg).catch(error => {
        state.lastError = String(error.message || error);
        broadcast({ type: 'status', status: 'error', detail: state.lastError });
      });
      return {};

    case 'translate-turn':
      translateTurn(msg.turnId, msg.paragraph);
      return {};

    case 'list-scenarios': {
      const cfg = await getConfig();
      return {
        scenarios: allScenarios(cfg.customScenarios).map(({ id, name, detail }) => ({ id, name, detail })),
        active: findScenario(cfg.activeScenario, cfg.customScenarios).id,
      };
    }

    case 'clear-context':
      state.buffer.clear();
      return {};

    default:
      return {};
  }
}

// Values the synchronous transcript path reads. It runs on every recognised
// segment and cannot await storage, so they are mirrored onto state whenever
// the config changes.
function mirrorConfig(cfg) {
  state.glossary = cfg.glossary || [];
  state.mergePolicy = cfg.mergePolicy || 'sentence';
  state.noise = { minConfidence: cfg.minConfidence, minWords: cfg.minWords };
  state.autoSuggest = cfg.autoSuggest !== false;
}

function reportHistoryError(error) {
  broadcast({
    type: 'warning',
    warning: `Meeting history could not be saved: ${error.message}. Export or delete older meetings to free storage.`,
  });
}

function persistTurn(turn) {
  if (state.meetingId) saveMeetingTurn(state.meetingId, turn).catch(reportHistoryError);
}

// ---------------------------------------------------------------- lifecycle

function runLifecycle(operation) {
  if (state.lifecycle) throw new Error('A capture operation is already in progress.');
  const pending = operation();
  state.lifecycle = pending;
  return pending.finally(() => {
    if (state.lifecycle === pending) state.lifecycle = null;
  });
}

async function startListening(tabId, preStreamId) {
  if (state.listening) return { listening: true };
  if (!tabId) throw new Error('No meeting tab to listen to.');

  // Use in order of preference:
  // 1. Stream ID passed directly (e.g. from keyboard shortcut handler)
  // 2. Stream ID pre-captured when the toolbar icon was clicked
  // 3. Fall back to requesting one now (works only if activeTab is still live)
  let streamId = preStreamId;
  if (!streamId && state.pendingStreamId && state.pendingTabId === tabId) {
    streamId = state.pendingStreamId;
  }
  // Consume the pending capture regardless — it is single-use.
  state.pendingStreamId = null;
  state.pendingTabId = null;
  if (!streamId) {
    // Last resort — will only succeed from contexts with an active grant
    // (keyboard shortcut, or action click that hasn't been consumed).
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (captureErr) {
      console.error('[Earpiece] tab capture failed:', captureErr);
      throw new Error(
        'Could not capture meeting audio. Click the Earpiece icon while on the meeting tab, then press Start.',
      );
    }
  }
  const cfg = await getConfig();
  const tab = await chrome.tabs.get(tabId);
  const url = new URL(tab.url || 'about:blank');
  const isMeeting =
    url.hostname === 'meet.google.com' ||
    url.hostname === 'zoom.us' ||
    url.hostname.endsWith('.zoom.us') ||
    url.hostname === 'teams.microsoft.com' ||
    url.hostname.endsWith('.teams.microsoft.com');
  if (!isMeeting) throw new Error('Switch to a Google Meet, Zoom, or Teams meeting tab and try again.');

  const resuming = state.paused && state.tabId === tabId && Boolean(state.meetingId);
  if (state.paused && !resuming) await stopListening();
  state.tabId = tabId;
  if (!resuming)
    state.buffer = new ConversationBuffer({
      maxTurns: 40,
      maxAgeMs: cfg.contextMaxAgeMs,
    });
  state.lastError = null;
  state.lastSuggestion = null;
  state.inflight?.abort();
  state.inflight = null;
  if (!resuming) broadcast({ type: 'session-reset', requestId: ++state.suggestionRequest });
  state.droppedCount = 0;
  state.debugAllRemote = Boolean(cfg.debugAllRemote);
  mirrorConfig(cfg);

  state.source = 'speech';
  state.lastCaptionTs = 0;
  state.activity = [];
  captionState.clear();
  if (!resuming) state.translations.clear();
  try {
    if (!resuming) {
      const meeting = await createMeeting(tab.title || 'Meeting');
      state.meetingId = meeting.id;
    }
    await ensureOffscreen();
    const capture = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start-capture', streamId });
    if (!capture?.ok) throw new Error(capture?.error || 'Could not capture meeting audio.');
    const recognition = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start-stt', config: cfg });
    if (!recognition?.ok) throw new Error(recognition?.error || 'Could not start meeting transcription.');
    state.listening = true;
    state.paused = false;
    await setConfig({ listening: true });
  } catch (error) {
    await stopListening(resuming);
    throw error;
  }

  // Try sending start-captions to the content script. If the content script
  // is not loaded (extension was reloaded but the tab wasn't refreshed),
  // inject it dynamically via chrome.scripting and retry.
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'start-captions' });
    console.log('[Earpiece] start-captions result:', r);
  } catch (e) {
    console.warn('[Earpiece] start-captions failed, injecting content script…', e);
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/all.iife.js'],
      });
      console.log('[Earpiece] content script injected successfully');
      // Give it a moment to initialize, then retry.
      await new Promise(resolve => setTimeout(resolve, 500));
      const r = await chrome.tabs.sendMessage(tabId, { type: 'start-captions' });
      console.log('[Earpiece] start-captions result (after inject):', r);
    } catch (e2) {
      console.warn('[Earpiece] content script injection failed:', e2);
    }
  }
  broadcast({ type: 'debug-mode', on: state.debugAllRemote });
  broadcast({ type: 'status', status: 'listening' });
  console.log('[Earpiece] now listening — source:', state.source, 'sttLang:', cfg.sttLang);
  return { listening: true };
}

async function stopListening(pause = false) {
  state.listening = false;
  state.paused = pause && Boolean(state.meetingId);
  clearTimeout(state.settleTimer);
  clearTimeout(state.captionWatchdog);
  state.inflight?.abort();
  state.inflight = null;
  broadcast({ type: 'suggestion-finished', requestId: ++state.suggestionRequest });
  for (const [key, request] of state.translationRequests) {
    request.abort();
    const [id, index] = String(key).split(':');
    const turnId = Number(id);
    const paragraph = index === undefined ? undefined : Number(index);
    const text = state.buffer.byId(turnId)?.text || '';
    const origin = paragraph === undefined ? text : splitTranscriptParagraphs(text)[paragraph];
    broadcast({ type: 'translation', turnId, paragraph, origin, error: 'Translation canceled.' });
  }
  state.translationRequests.clear();

  if (state.tabId != null) {
    try {
      await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop-stt' });
      await chrome.tabs.sendMessage(state.tabId, { type: 'stop-captions' });
    } catch {
      /* tab may be gone */
    }
  }
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop-capture' });
    await chrome.offscreen.closeDocument();
  } catch {
    /* no offscreen doc */
  }

  if (state.meetingId && !state.paused) {
    const id = state.meetingId;
    state.meetingId = null;
    try {
      await finishMeeting(id);
    } catch (error) {
      reportHistoryError(error);
    }
  }
  await setConfig({ listening: false });
  broadcast({ type: 'status', status: 'idle', paused: state.paused });
  return { listening: false, paused: state.paused };
}

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  if (existing.length) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA'],
    justification: 'Transcribe meeting tab audio and preserve its playback.',
  });
}

chrome.tabs.onRemoved.addListener(tabId => {
  if (tabId === state.tabId && (state.listening || state.paused)) stopListening();
});

chrome.commands.onCommand.addListener(async command => {
  try {
    if (command === 'toggle-listening') {
      if (state.listening) await runLifecycle(stopListening);
      else {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) throw new Error('No active tab found.');
        // Keyboard shortcuts grant activeTab, so grab a stream ID here.
        let streamId;
        try {
          streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
        } catch {
          // Will fall through to startListening's own fallback / error.
        }
        await runLifecycle(() => startListening(tab.id, streamId));
      }
    }
    if (command === 'dismiss-suggestion') {
      state.lastSuggestion = null;
      state.inflight?.abort();
      state.inflight = null;
      broadcast({ type: 'dismiss', requestId: ++state.suggestionRequest });
    }
  } catch (error) {
    state.lastError = String(error.message || error);
    broadcast({ type: 'status', status: 'error', detail: state.lastError });
  }
});

// ---------------------------------------------------------------- captions

// Caption block snapshots replace prior versions; rolling windows retain
// earlier spoken words without appending recognition revisions.
const captionState = new CaptionTracker();

async function onCaption({ name, text, ts, blockId }) {
  if (!state.listening || isCaptionControlText(text) || !String(text || '').trim()) return;
  const speaker = normalizeSpeaker(name);
  const timestamp = ts || Date.now();
  // Legacy senders have no block ID; keep a per-speaker fallback until reload.
  const key = `${speaker}:${blockId || 'legacy'}`;
  const fullText = captionState.update(key, text, timestamp);
  noteCaptionActivity();
  onTranscript({ text: fullText, confidence: 1, ts: timestamp, durationMs: 0, speaker, captionBlockId: key });
}

function onCaptionStatus(available) {
  if (available && state.source !== 'captions') {
    switchSource('captions', 'meeting captions are on — using speaker names');
  } else if (!available && state.source === 'speech') {
    broadcast({ type: 'source', source: 'speech', detail: 'no captions found — using speech recognition' });
  }
}

function noteCaptionActivity() {
  state.lastCaptionTs = Date.now();
  if (state.source !== 'captions') switchSource('captions', 'meeting captions are on — using speaker names');

  // Captions stop arriving when the user turns them off mid-call, or when the
  // page markup changes under us. Either way the extension must not go
  // silently deaf: speech recognition comes back.
  clearTimeout(state.captionWatchdog);
  state.captionWatchdog = setTimeout(() => {
    if (state.source !== 'captions' || !state.listening) return;
    switchSource('speech', 'captions stopped — back to speech recognition');
  }, 25000);
}

async function switchSource(source, detail) {
  console.log('[Earpiece] switchSource →', source, ':', detail);
  state.source = source;
  broadcast({ type: 'source', source, detail });
  // Switching to captions means STT silence is expected — clear any warning.
  if (source === 'captions') broadcast({ type: 'warning', warning: '' });
  if (state.tabId == null) return;
  try {
    const cfg = await getConfig();
    // Running both at once would double every line.
    if (source === 'captions') {
      await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop-stt' }).catch(() => {});
    } else {
      const result = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start-stt', config: cfg });
      if (!result?.ok) {
        state.lastError = result?.error || 'Could not restart meeting transcription.';
        broadcast({ type: 'status', status: 'error', detail: state.lastError });
      }
    }
  } catch {
    /* tab gone */
  }
}

// ---------------------------------------------------------------- tab audio

function recordActivity(samples) {
  const cutoff = Date.now() - 30000;
  state.activity.push(...samples);
  state.activity = state.activity.filter(s => s.ts >= cutoff);
}

// ---------------------------------------------------------------- speaker labelling

// Decide whether a transcript segment came from the meeting (remote) or from
// the user's own microphone. Web Speech gives us text with no speaker, so we
// cross-reference the window against tab audio energy.
function labelSpeaker(ts, durationMs) {
  // Debug mode: everything counts as someone else, so one person with a plain
  // microphone can exercise detection and reply generation.
  if (state.debugAllRemote) return 'remote';
  if (!state.activity.length) return 'remote';
  const start = ts - Math.max(durationMs, 1200);
  const window = state.activity.filter(s => s.ts >= start && s.ts <= ts + 200);
  if (!window.length) return 'remote';
  const activeRatio = window.filter(s => s.active).length / window.length;
  // If the meeting tab was mostly silent while words were recognised, the
  // words came from the user's own voice.
  return activeRatio >= 0.35 ? 'remote' : 'me';
}

// ---------------------------------------------------------------- pipeline

function onTranscript({ text, confidence, ts, durationMs, speaker: knownSpeaker, captionBlockId }) {
  if (!state.listening) return;

  // Drop room noise before it becomes a turn. Left in, it pollutes the
  // context sent to the model and the transcript you read, and occasionally
  // scores high enough to trigger a suggestion for nothing.
  // Caption updates may contain only one word; archiving must never gate them.
  const verdict = captionBlockId ? { keep: true } : gate(text, confidence, state.noise);
  if (!verdict.keep) {
    state.droppedCount++;
    broadcast({
      type: 'dropped',
      text: String(text || '').trim(),
      reason: verdict.reason,
      total: state.droppedCount,
    });
    return;
  }

  // Repair vocabulary BEFORE detection. Detection matches on names and
  // phrases, so a mangled word does not just read badly - it loses the whole
  // utterance silently.
  const repaired = repairTranscript(text, state.glossary);
  if (repaired.fixes.length) broadcast({ type: 'repairs', fixes: repaired.fixes });
  text = repaired.text;
  // Captions say who spoke. Nothing to infer, and nothing to get wrong.
  const speaker = knownSpeaker || labelSpeaker(ts, durationMs);
  const turn = captionBlockId
    ? state.buffer.upsertCaption({ blockId: captionBlockId, speaker, text, ts })
    : state.buffer.append({
        speaker,
        text,
        ts,
        durationMs,
        // Caption deltas have no audio duration; DOM update delays are not silence.
        mergePolicy: knownSpeaker ? 'continuous' : state.mergePolicy,
        mergeWindowMs: knownSpeaker ? 3500 : 1500,
      });
  if (!turn) return;
  // Merging rewrites the turn in place; a translation of the old half no
  // longer describes it.
  // Equal-length revisions can change meaning too.
  invalidateTranslation(turn.id);

  persistTurn(turn);
  broadcast({ type: 'turn', turn });
  // Filtering can suppress AI evaluation, never transcript persistence.
  if (captionBlockId && !gate(turn.text, confidence, state.noise).keep) return;

  // Wait for the speaker to actually finish. Another final result inside the
  // settle window means the sentence is still going.
  clearTimeout(state.settleTimer);
  state.pendingTurn = turn;
  // Reset the deferral budget only for a genuinely new turn. A merge keeps
  // the same id, and resetting there is exactly how continuous speech starved
  // the pipeline: every new fragment handed it a fresh budget.
  if (state.pendingTurnId !== turn.id) {
    state.pendingTurnId = turn.id;
    state.evaluateAttempts = 0;
    state.pendingSince = Date.now();
  }
  getConfig().then(cfg => {
    if (cfg.autoSuggest !== false) scheduleEvaluate(cfg);
  });
}

// How long to wait is a property of what was said, not a constant. An open
// clause buys more time; a finished question is answered almost immediately.
function scheduleEvaluate(cfg) {
  const turn = state.pendingTurn;
  if (!turn) return;

  const endpoint = analyzeUtterance(turn.text, cfg.utteranceSettleMs);
  broadcast({ type: 'endpoint', endpoint, text: turn.text });

  clearTimeout(state.settleTimer);
  state.settleTimer = setTimeout(() => evaluate(cfg), endpoint.waitMs);
}

async function evaluate(cfg) {
  const turn = state.pendingTurn;
  if (!turn || !state.listening) {
    state.pendingTurn = null;
    return;
  }

  // Interim results only arrive mid-speech. One landing after this turn was
  // finalised means the speaker carried on, and whatever we have is the front
  // half of a longer sentence.
  const stillTalking = state.lastInterimTs > turn.ts;
  const endpoint = analyzeUtterance(turn.text, cfg.utteranceSettleMs);
  const heldMs = Date.now() - (state.pendingSince || Date.now());
  const verdict = shouldDefer({
    stillTalking,
    complete: endpoint.complete,
    heldMs,
    attempts: state.evaluateAttempts,
  });

  if (verdict.defer) {
    state.evaluateAttempts++;
    broadcast({
      type: 'endpoint',
      endpoint: {
        ...endpoint,
        complete: false,
        reason:
          `${verdict.reason} — held ${Math.round(heldMs / 100) / 10}s, ` +
          `try ${state.evaluateAttempts}/${MAX_EVALUATE_DEFERRALS}`,
      },
      text: turn.text,
    });
    clearTimeout(state.settleTimer);
    state.settleTimer = setTimeout(() => evaluate(cfg), endpoint.waitMs);
    return;
  }

  if (verdict.reason !== 'sentence finished') {
    broadcast({
      type: 'endpoint',
      endpoint: { ...endpoint, complete: true, reason: verdict.reason },
      text: turn.text,
    });
  }

  state.pendingTurn = null;
  state.pendingTurnId = null;
  state.evaluateAttempts = 0;
  state.pendingSince = 0;

  const detection = detectTarget({
    text: turn.text,
    speaker: turn.speaker,
    buffer: state.buffer,
    variants: nameVariants(cfg),
    threshold: cfg.targetThreshold,
    oneOnOne: Boolean(cfg.oneOnOne),
  });

  broadcast({ type: 'detection', detection, text: turn.text });
  if (!detection.likely) return;

  await requestSuggestion({ cfg, text: turn.text, detection, forced: false });
}

// Resolve the text from the buffer, which holds the merged turn. Taking the
// overlay's rendered text instead would answer whichever fragment happened to
// be on screen.
async function forceSuggest({ turnId, text }) {
  const turn = turnId != null ? state.buffer.byId(turnId) : state.buffer.lastRemote();
  const clean = (turn?.text || text || '').trim();
  if (!clean) {
    broadcast({ type: 'status', status: 'error', detail: 'Nothing heard yet to answer.' });
    return;
  }
  const cfg = await getConfig();
  clearTimeout(state.settleTimer);
  state.pendingTurn = null;
  await requestSuggestion({
    cfg,
    text: clean,
    detection: { score: 1, likely: true, reasons: ['confirmed by you'], signals: {} },
    forced: true,
  });
}

async function requestSuggestion({ cfg, text, detection, forced }) {
  // A newer utterance invalidates an in-flight suggestion.
  state.inflight?.abort();
  const controller = new AbortController();
  state.inflight = controller;

  // Without this a stalled backend leaves the overlay on "Thinking…" forever.
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, cfg.requestTimeoutMs);

  const requestId = ++state.suggestionRequest;
  broadcast({ type: 'thinking', requestId });
  const startedAt = performance.now();

  try {
    const result = await suggestReply(cfg, {
      transcript: state.buffer.transcriptText(cfg.contextTurns),
      incoming: text,
      userName: cfg.userName,
      detection,
      glossary: cfg.glossary,
      scenario: findScenario(cfg.activeScenario, cfg.customScenarios),
      forced,
      signal: controller.signal,
    });

    if (controller.signal.aborted) return;
    state.lastError = null;

    if (result.degraded) {
      // Reached the model, got an answer meant for the user, but could not
      // read options out of it. Almost always a truncated response.
      const detail = 'Model replied but returned no usable options. Raise max tokens or try another model.';
      state.lastError = detail;
      broadcast({ type: 'status', status: 'error', detail, requestId });
      return;
    }

    if (!result.for_me || !result.options.length) {
      broadcast({ type: 'not-for-me', requestId });
      return;
    }

    const suggestion = {
      ...result,
      heard: text,
      latencyMs: Math.round(performance.now() - startedAt),
      ts: Date.now(),
    };
    state.lastSuggestion = suggestion;
    broadcast({ type: 'suggestion', suggestion, requestId });
  } catch (err) {
    if (requestId !== state.suggestionRequest) return;
    // A newer utterance aborting this one is normal; a timeout is not.
    if (err?.name === 'AbortError' && !timedOut) return;
    const message = timedOut
      ? `No answer within ${Math.round(cfg.requestTimeoutMs / 1000)}s. Backend is slow or stalled.`
      : err instanceof ApiError
        ? err.message
        : String(err?.message || err);
    state.lastError = message;
    broadcast({ type: 'status', status: 'error', detail: message, requestId });
  } finally {
    clearTimeout(timeout);
    broadcast({ type: 'suggestion-finished', requestId });
    if (state.inflight === controller) state.inflight = null;
  }
}

// ---------------------------------------------------------------- self-test

// Exercises the real path — auth, model id, system prompt, JSON parsing —
// with a canned utterance, so the backend can be verified without joining a
// meeting.
const TEST_TIMEOUT_MS = 30000;

async function testConnection(draft) {
  const cfg = draft ? { ...(await getConfig()), ...draft } : await getConfig();
  const invalid = validateConfig(cfg);
  if (invalid) throw new Error(`Invalid setting: ${invalid}`);
  const incoming = 'Viet, can you check whether the UAT screen matches the Figma?';
  const detection = {
    score: 1,
    likely: true,
    reasons: ['self-test'],
    signals: {},
  };

  // Resolve the host first: a malformed base URL should be reported as such,
  // not surface later as an opaque fetch failure.
  let host;
  if (cfg.provider === 'openai-compatible') {
    if (!cfg.baseUrl) throw new Error('No base URL set.');
    try {
      host = new URL(cfg.baseUrl).host;
    } catch {
      throw new Error(`Base URL is not a valid URL: ${cfg.baseUrl}`);
    }
  } else {
    host =
      cfg.provider === 'zhipu'
        ? 'api.z.ai'
        : cfg.provider === 'gemini'
          ? 'generativelanguage.googleapis.com'
          : 'api.anthropic.com';
  }

  // Without this a queued free-tier route hangs the popup indefinitely.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);

  const startedAt = performance.now();
  let result;
  try {
    result = await suggestReply(cfg, {
      transcript: 'Them: We found a mismatch on the settings page.',
      incoming,
      userName: cfg.userName || 'Viet',
      detection,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`No response from ${host} within ${TEST_TIMEOUT_MS / 1000}s. Route is queued or unreachable.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const latencyMs = Math.round(performance.now() - startedAt);

  return {
    test: {
      host,
      model: cfg.model,
      latencyMs,
      for_me: result.for_me,
      reply: result.reply,
      usage: result.usage,
      // A parse failure returns the empty fallback: the HTTP call succeeded
      // but the model did not produce usable JSON. Worth distinguishing.
      parsed: Boolean(result.reply || result.intent),
    },
  };
}

// ---------------------------------------------------------------- output

// There is no in-page UI any more; everything the user sees is the side
// panel. The meeting tab only receives start-stt / stop-stt, sent directly.
function broadcast(payload) {
  sendToPanel(payload);
}

// Tagged so the content script ignores it. When the panel is closed the send
// simply has no receiver.
function sendToPanel(payload) {
  chrome.runtime.sendMessage({ ...payload, panel: true }).catch(() => {});
}

// ---------------------------------------------------------------- translation

async function translateTurn(turnId, paragraph) {
  const turn = state.buffer.byId(turnId);
  if (!turn) return;
  if (paragraph !== undefined && (!Number.isInteger(paragraph) || paragraph < 0)) return;
  const key = transcriptTranslationKey(turnId, paragraph);
  if (state.translationRequests.has(key)) return;
  const origin = paragraph === undefined ? turn.text : splitTranscriptParagraphs(turn.text)[paragraph];
  if (!origin) return;
  const turnOrigin = turn.text;
  const cached = state.translations.get(key);
  if (cached?.origin === origin) {
    broadcast({ type: 'translation', turnId, paragraph, ...cached });
    return;
  }
  const controller = new AbortController();
  state.translationRequests.set(key, controller);
  broadcast({ type: 'translation', turnId, paragraph, pending: true, origin });
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const cfg = await getConfig();
    const vi = await translate(cfg, origin, controller.signal);
    if (state.translationRequests.get(key) !== controller || state.buffer.byId(turnId)?.text !== turnOrigin) return;
    if (!vi) throw new Error('Empty translation.');
    state.translations.set(key, { vi, origin });
    broadcast({ type: 'translation', turnId, paragraph, vi, origin });
  } catch (err) {
    if (state.translationRequests.get(key) === controller) {
      const error = err?.name === 'AbortError' ? 'Translation timed out.' : String(err?.message || err);
      broadcast({ type: 'translation', turnId, paragraph, error, origin });
    }
  } finally {
    clearTimeout(timer);
    if (state.translationRequests.get(key) === controller) state.translationRequests.delete(key);
  }
}

// A merged turn's text changed, so any translation of it is stale.
function invalidateTranslation(turnId) {
  const keys = new Set([...state.translations.keys(), ...state.translationRequests.keys()]);
  for (const key of keys) {
    if (String(key) === String(turnId) || String(key).startsWith(`${turnId}:`)) {
      state.translations.delete(key);
      state.translationRequests.get(key)?.abort();
      state.translationRequests.delete(key);
    }
  }
}
