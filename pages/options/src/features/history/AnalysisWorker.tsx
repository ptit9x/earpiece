import { t } from '@extension/i18n';
import { askMeeting, getConfig } from '@extension/shared';
import { useEffect, useState } from 'react';
import type { AnalysisProgress, Meeting, MeetingJob } from '@extension/shared';

// Requests run in this extension page, outside the MV3 service worker fetch lifetime.
const AnalysisWorker = () => {
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const [, meetingId, runId] = window.location.hash.split('/');
    const controller = new AbortController();
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const request = async (type: string, extra: Record<string, unknown> = {}) => {
      const result = await chrome.runtime.sendMessage({ type, id: meetingId, runId, ...extra });
      if (!result?.ok) throw new Error(result?.error || t('historyRequestError'));
      return result as { meeting: Meeting; job: MeetingJob };
    };
    const run = async () => {
      try {
        const { meeting, job } = await request('history-job-claim');
        heartbeat = setInterval(() => {
          void request('history-job-progress').catch(() => controller.abort());
        }, 20_000);
        const cfg = await getConfig();
        const answer = await askMeeting(meeting, job.question, cfg, {
          signal: controller.signal,
          onProgress: async next => {
            setProgress(next);
            await request('history-job-progress', { progress: next });
          },
        });
        await request('history-job-finish', { answer });
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : String(failure);
        setError(message);
        await request('history-job-finish', { error: message }).catch(() => undefined);
      } finally {
        clearInterval(heartbeat);
      }
    };
    void run();
    return () => {
      controller.abort();
      clearInterval(heartbeat);
    };
  }, []);
  return (
    <main className="bg-ep-bg text-ep-text min-h-screen space-y-4 p-8">
      <h1 className="text-xl font-semibold">{t('historyWorkerTitle')}</h1>
      <p>{t('historyWorkerHint')}</p>
      {progress && (
        <p role="status">
          {t('historyJobProgress')} {progress.completed}/{progress.total}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <a
        href={chrome.runtime.getURL('options/index.html#history')}
        target="_blank"
        rel="noopener noreferrer"
        className="underline">
        {t('historyTitle')}
      </a>
    </main>
  );
};
export default AnalysisWorker;
