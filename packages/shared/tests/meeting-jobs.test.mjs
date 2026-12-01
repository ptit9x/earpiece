import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createMeeting, saveMeetingTurn, getMeeting, appendMeetingChat } from '../dist/lib/meeting-history.js';
import {
  startMeetingJob,
  claimMeetingJob,
  updateMeetingJob,
  finishMeetingJob,
  getMeetingJob,
  cancelMeetingJob,
} from '../dist/lib/meeting-jobs.js';

let records, tabs, created;
beforeEach(() => {
  records = {};
  tabs = new Map();
  created = 0;
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return { [key]: structuredClone(records[key]) };
        },
        async set(patch) {
          Object.assign(records, structuredClone(patch));
        },
        async remove(key) {
          delete records[key];
        },
      },
    },
    runtime: { getURL: path => `chrome-extension://fixture/${path}` },
    tabs: {
      async create(options) {
        const tab = { id: ++created, url: options.url };
        tabs.set(tab.id, tab);
        return tab;
      },
      async update(id, patch) {
        Object.assign(tabs.get(id), patch);
      },
      async get(id) {
        if (!tabs.has(id)) throw Error('No tab');
        return tabs.get(id);
      },
      async remove(id) {
        tabs.delete(id);
      },
    },
  };
});
const fixture = async () => {
  const meeting = await createMeeting('Synthetic meeting');
  await saveMeetingTurn(meeting.id, { id: 1, speaker: 'Alice', text: 'Ship Friday.', ts: 1 });
  return meeting;
};

test('durable jobs deduplicate starts, survive worker memory loss and append exactly once', async () => {
  const meeting = await fixture();
  const [a, b] = await Promise.all([
    startMeetingJob(meeting.id, 'Summarize'),
    startMeetingJob(meeting.id, 'Summarize'),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(created, 1);
  assert.equal(tabs.get(a.tabId).autoDiscardable, false);
  const claimed = await claimMeetingJob(meeting.id, a.id, a.tabId);
  assert.equal(claimed.meeting.turns[0].text, 'Ship Friday.');
  await assert.rejects(claimMeetingJob(meeting.id, a.id, a.tabId), /already started/);
  const freshModule = await import(`../dist/lib/meeting-jobs.js?restart=${crypto.randomUUID()}`);
  assert.equal((await freshModule.getMeetingJob(meeting.id)).status, 'running');
  await updateMeetingJob(meeting.id, a.id, a.tabId, { phase: 'analyze', completed: 1, total: 2 });
  await Promise.all([
    appendMeetingChat(meeting.id, [{ role: 'assistant', text: 'Earlier note', ts: 2 }]),
    finishMeetingJob(meeting.id, a.id, a.tabId, 'Complete summary'),
  ]);
  assert.equal((await getMeeting(meeting.id)).chat.length, 3);
  await assert.rejects(finishMeetingJob(meeting.id, a.id, a.tabId, 'Duplicate'), /no longer active/);
  assert.equal((await getMeeting(meeting.id)).chat.length, 3);
  assert.equal((await getMeetingJob(meeting.id)).status, 'completed');
});

test('cancellation closes the worker and rejects stale results after retry', async () => {
  const meeting = await fixture();
  const old = await startMeetingJob(meeting.id, 'Summarize');
  await claimMeetingJob(meeting.id, old.id, old.tabId);
  await cancelMeetingJob(meeting.id);
  assert.equal(tabs.has(old.tabId), false);
  const next = await startMeetingJob(meeting.id, 'Retry');
  assert.notEqual(next.id, old.id);
  await assert.rejects(finishMeetingJob(meeting.id, old.id, old.tabId, 'Stale'), /no longer active/);
  await assert.rejects(claimMeetingJob(meeting.id, next.id, 999), /no longer active/);
  assert.equal((await getMeeting(meeting.id)).chat.length, 0);
});

test('closed/restarted processing tabs become interrupted; failed jobs save no partial answer', async () => {
  const meeting = await fixture();
  await startMeetingJob(meeting.id, 'Summarize');
  tabs.clear();
  assert.equal((await getMeetingJob(meeting.id)).status, 'interrupted');
  const next = await startMeetingJob(meeting.id, 'Retry');
  await claimMeetingJob(meeting.id, next.id, next.tabId);
  await finishMeetingJob(meeting.id, next.id, next.tabId, undefined, 'Section 2 failed');
  assert.equal((await getMeetingJob(meeting.id)).status, 'failed');
  assert.equal((await getMeeting(meeting.id)).chat.length, 0);
});
