import { getMeeting, mutateMeetingData } from './meeting-history.js';
import type { AnalysisProgress } from './meeting-history.js';

type MeetingJob = {
  id: string;
  meetingId: string;
  question: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled' | 'interrupted';
  tabId?: number;
  progress?: AnalysisProgress;
  error?: string;
  updatedAt: number;
};
const key = (id: string) => `earpiece.analysis.${id}`;
const read = async (id: string): Promise<MeetingJob | null> =>
  (await chrome.storage.local.get(key(id)))[key(id)] ?? null;
const save = (job: MeetingJob) => chrome.storage.local.set({ [key(job.meetingId)]: job });
const pending = (job: MeetingJob) => job.status === 'queued' || job.status === 'running';
const workerUrl = (job: MeetingJob) =>
  chrome.runtime.getURL(`options/index.html#history-worker/${job.meetingId}/${job.id}`);

const reconcile = async (job: MeetingJob | null): Promise<MeetingJob | null> => {
  if (!job || !pending(job)) return job;
  let alive = false;
  try {
    const tab = job.tabId === undefined ? null : await chrome.tabs.get(job.tabId);
    alive = Boolean(tab && !tab.discarded && (tab.url === workerUrl(job) || tab.pendingUrl === workerUrl(job)));
  } catch {
    /* Browser restart or processing tab closed. */
  }
  if (!alive || Date.now() - job.updatedAt > 180_000) {
    job.status = 'interrupted';
    job.error = 'Analysis was interrupted. Retry to start a new request.';
    job.updatedAt = Date.now();
    await save(job);
  }
  return job;
};

const getMeetingJob = (id: string): Promise<MeetingJob | null> => mutateMeetingData(() => read(id).then(reconcile));

const startMeetingJob = (id: string, question: string): Promise<MeetingJob> =>
  mutateMeetingData(async () => {
    if (!question.trim() || question.length > 8000) throw new Error('Enter a question of 1–8000 characters.');
    const meeting = await getMeeting(id);
    if (!meeting.turns.length) throw new Error('This meeting has no transcript yet.');
    const existing = await reconcile(await read(id));
    if (existing && pending(existing)) return existing;
    const job: MeetingJob = {
      id: crypto.randomUUID(),
      meetingId: id,
      question: question.trim(),
      status: 'queued',
      updatedAt: Date.now(),
    };
    await save(job);
    try {
      const tab = await chrome.tabs.create({ url: workerUrl(job), active: false });
      if (tab.id === undefined) throw new Error('Could not open the analysis tab.');
      job.tabId = tab.id;
      // Do not let tab discarding silently terminate the network request.
      await chrome.tabs.update(tab.id, { autoDiscardable: false });
      await save(job);
    } catch (error) {
      job.status = 'failed';
      job.error = 'Could not open the analysis tab. Retry from History.';
      await save(job);
      if (job.tabId !== undefined) await chrome.tabs.remove(job.tabId).catch(() => undefined);
      throw error;
    }
    return job;
  });

const owned = async (id: string, runId: string, tabId: number | undefined): Promise<MeetingJob> => {
  const job = await read(id);
  if (!job || job.id !== runId || job.tabId !== tabId || tabId === undefined || !pending(job))
    throw new Error('This analysis job is no longer active.');
  return job;
};

const claimMeetingJob = (id: string, runId: string, tabId: number | undefined) =>
  mutateMeetingData(async () => {
    const job = await owned(id, runId, tabId);
    if (job.status !== 'queued')
      throw new Error('Analysis already started. Retry from History after closing this tab.');
    job.status = 'running';
    job.updatedAt = Date.now();
    await save(job);
    return { job, meeting: await getMeeting(id) };
  });

const updateMeetingJob = (id: string, runId: string, tabId: number | undefined, progress?: AnalysisProgress) =>
  mutateMeetingData(async () => {
    const job = await owned(id, runId, tabId);
    if (progress) job.progress = progress;
    job.updatedAt = Date.now();
    await save(job);
    return job;
  });

const finishMeetingJob = (id: string, runId: string, tabId: number | undefined, answer?: string, error?: string) =>
  mutateMeetingData(async () => {
    const job = await owned(id, runId, tabId);
    const meeting = await getMeeting(id);
    if (answer?.trim() && !error) {
      const ts = Date.now();
      meeting.chat.push(
        { id: crypto.randomUUID(), role: 'user', text: job.question, ts },
        { id: crypto.randomUUID(), role: 'assistant', text: answer, ts },
      );
      job.status = 'completed';
    } else {
      job.status = 'failed';
      job.error = (error || 'The AI returned an empty answer.').slice(0, 2000);
    }
    job.updatedAt = Date.now();
    // Save the completed result and state together; late replies cannot append twice.
    await chrome.storage.local.set({ [`earpiece.meeting.${id}`]: meeting, [key(id)]: job });
    return job;
  });

const cancelMeetingJob = (id: string) =>
  mutateMeetingData(async () => {
    const job = await read(id);
    if (!job || !pending(job)) return job;
    job.status = 'canceled';
    job.updatedAt = Date.now();
    await save(job);
    if (job.tabId !== undefined) await chrome.tabs.remove(job.tabId).catch(() => undefined);
    return job;
  });

const removeMeetingJob = (id: string) => mutateMeetingData(() => chrome.storage.local.remove(key(id)));

export {
  getMeetingJob,
  startMeetingJob,
  claimMeetingJob,
  updateMeetingJob,
  finishMeetingJob,
  cancelMeetingJob,
  removeMeetingJob,
};
export type { MeetingJob };
