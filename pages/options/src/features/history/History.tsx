import MarkdownMessage from './MarkdownMessage';
import { t } from '@extension/i18n';
import { exportMeetingCsv, exportMeetingMarkdown, useStorage } from '@extension/shared';
import { exampleThemeStorage } from '@extension/storage';
import { Button } from '@extension/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Meeting, MeetingJob } from '@extension/shared';

type MeetingSummary = Omit<Meeting, 'turns' | 'chat'> & { turnCount: number };

const request = async (type: string, payload: Record<string, unknown> = {}) => {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) throw new Error(response?.error || t('historyRequestError'));
  return response as { meetings: MeetingSummary[]; activeId: string | null; meeting: Meeting; job: MeetingJob | null };
};

const download = (meeting: Meeting, format: 'csv' | 'md') => {
  const blob = new Blob([format === 'csv' ? exportMeetingCsv(meeting) : exportMeetingMarkdown(meeting)], {
    type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `earpiece-${new Date(meeting.startedAt).toISOString().replace(/[:.]/g, '-')}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const MeetingDetail = ({
  meeting,
  active,
  job,
  question,
  setQuestion,
  onDeleted,
}: {
  meeting: Meeting;
  active: boolean;
  job: MeetingJob | null;
  question: string;
  setQuestion: (value: string) => void;
  onDeleted: () => void;
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(meeting.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['meeting-history'] });
  const refreshDetail = () => client.invalidateQueries({ queryKey: ['meeting-detail', meeting.id] });
  const jobPending = job?.status === 'queued' || job?.status === 'running';
  const chat = useMutation({
    mutationKey: ['meeting-chat', meeting.id],
    mutationFn: (text: string) => request('history-chat', { id: meeting.id, question: text }),
    onSuccess: async result => {
      setQuestion('');
      client.setQueryData(['meeting-detail', meeting.id], { meeting, job: result.job });
      await refreshDetail();
      void refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () => request('history-job-cancel', { id: meeting.id }),
    onSuccess: () => refreshDetail(),
  });
  const chatPending = chat.isPending || jobPending;
  const chatError =
    chat.error ||
    cancel.error ||
    (job?.status === 'failed' || job?.status === 'interrupted'
      ? new Error(job.error || t('historyRequestError'))
      : null);
  const rename = useMutation({
    mutationFn: (title: string) => request('history-rename', { id: meeting.id, title }),
    onSuccess: async result => {
      setEditingTitle(false);
      client.setQueryData(['meeting-detail', meeting.id], (previous: { job: MeetingJob | null } | undefined) => ({
        ...previous,
        meeting: result.meeting,
      }));
      await Promise.all([refresh(), refreshDetail()]);
    },
  });
  const remove = useMutation({
    mutationFn: () => request('history-delete', { id: meeting.id }),
    onSuccess: async () => {
      await refresh();
      onDeleted();
      await client.cancelQueries({ queryKey: ['meeting-detail', meeting.id] });
      client.removeQueries({ queryKey: ['meeting-detail', meeting.id] });
    },
  });

  // Auto-scroll chat to bottom when new messages arrive or while pending.
  const chatCount = meeting.chat.length;
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatCount, chatPending]);

  return (
    <article id="ep-meeting-detail" className="min-w-0 flex-1 space-y-5">
      <header className="space-y-3">
        {editingTitle ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={event => {
              event.preventDefault();
              if (titleDraft.trim() && !rename.isPending) rename.mutate(titleDraft.trim());
            }}>
            <label className="min-w-0 flex-1 text-sm">
              {t('historyMeetingTitle')}
              <input
                value={titleDraft}
                onChange={event => setTitleDraft(event.target.value)}
                maxLength={200}
                required
                disabled={rename.isPending}
                className="border-ep-border bg-ep-surface mt-1 w-full rounded-lg border p-2"
                onKeyDown={event => {
                  if (event.key === 'Escape' && !rename.isPending) setEditingTitle(false);
                }}
              />
            </label>
            <Button type="submit" disabled={!titleDraft.trim() || rename.isPending}>
              {t('historySaveTitle')}
            </Button>
            <Button type="button" disabled={rename.isPending} onClick={() => setEditingTitle(false)}>
              {t('historyCancel')}
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="break-words text-xl font-semibold">{meeting.title}</h2>
            <Button
              variant="ghost"
              className="shrink-0 p-2"
              aria-label={t('historyRename')}
              title={t('historyRename')}
              onClick={() => {
                setTitleDraft(meeting.title);
                rename.reset();
                setEditingTitle(true);
              }}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4">
                <path d="m15 5 4 4M4 20l4-1L20 7a2.12 2.12 0 0 0-3-3L5 16z" />
              </svg>
            </Button>
          </div>
        )}
        {rename.error && (
          <p role="alert" className="text-[var(--ep-danger)]">
            {rename.error.message}
          </p>
        )}
        <p className="text-ep-muted text-sm">
          {new Date(meeting.startedAt).toLocaleString()} · {meeting.turns.length} {t('historyTurns')}
          {active ? ` · ${t('historyRecording')}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download(meeting, 'md')}>{t('historyExportMd')}</Button>
          <Button onClick={() => download(meeting, 'csv')}>{t('historyExportCsv')}</Button>
          <Button disabled={active || chatPending || remove.isPending} onClick={() => setConfirmDelete(true)}>
            {t('historyDelete')}
          </Button>
        </div>
        {confirmDelete && (
          <div className="border-ep-border flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <p>{t('historyDeleteConfirm')}</p>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t('historyDelete')}
            </Button>
            <Button onClick={() => setConfirmDelete(false)}>{t('historyCancel')}</Button>
          </div>
        )}
        {remove.error && (
          <p role="alert" className="text-[var(--ep-danger)]">
            {remove.error.message}
          </p>
        )}
      </header>
      <div className="grid gap-6 lg:grid-cols-2">
        {/* ---- Transcript ---- */}
        <section id="ep-history-transcript" aria-label={t('historyTranscript')} className="min-w-0 space-y-3">
          <h3 className="font-semibold">{t('historyTranscript')}</h3>
          <div className="border-ep-border max-h-[65vh] space-y-3 overflow-y-auto rounded-xl border p-4">
            {!meeting.turns.length && <p className="text-ep-muted">{t('historyNoTranscript')}</p>}
            {meeting.turns.map(turn => (
              <div key={turn.id} className="space-y-1">
                <p className="text-ep-muted text-xs">
                  <time dateTime={new Date(turn.ts).toISOString()}>{new Date(turn.ts).toLocaleTimeString()}</time> ·{' '}
                  {turn.speaker}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">{turn.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---- AI Chat ---- */}
        <section id="ep-history-chat" aria-label={t('historyChat')} className="min-w-0 space-y-3">
          <h3 className="font-semibold">{t('historyChat')}</h3>
          <p className="text-ep-muted text-xs">{t('historyAiNotice')}</p>

          {/* Input first — user sees and types here, results appear below */}
          <form
            onSubmit={event => {
              event.preventDefault();
              if (question.trim() && !chatPending) chat.mutate(question.trim());
            }}
            className="space-y-2">
            <textarea
              id="meeting-question"
              value={question}
              onChange={event => setQuestion(event.target.value)}
              maxLength={8000}
              rows={2}
              disabled={chatPending}
              placeholder={t('historyQuestion')}
              className="border-ep-border bg-ep-surface w-full rounded-lg border p-3 text-sm placeholder:text-[var(--ep-muted)]"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="primary"
                loading={chatPending}
                disabled={chatPending || !question.trim() || !meeting.turns.length}>
                {t('historySend')}
              </Button>
              <Button
                type="button"
                disabled={chatPending || !meeting.turns.length}
                onClick={() => chat.mutate(t('historySummaryPrompt'))}>
                {t('historySummarize')}
              </Button>
              {jobPending && (
                <Button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                  {t('historyCancelAnalysis')}
                </Button>
              )}
              {!chatPending && job && ['failed', 'interrupted', 'canceled'].includes(job.status) && (
                <Button type="button" onClick={() => chat.mutate(job.question)}>
                  {t('historyRetry')}
                </Button>
              )}
            </div>
          </form>
          {jobPending && (
            <p role="status" className="text-ep-muted text-sm">
              {t('historyWorkerHint')}{' '}
              {job.progress
                ? `${t('historyJobProgress')} ${job.progress.completed}/${job.progress.total}`
                : t('historyThinking')}
            </p>
          )}
          {job?.status === 'canceled' && (
            <p role="status" className="text-ep-muted text-sm">
              {t('historyJobCanceled')}
            </p>
          )}

          {/* Error — immediately below the buttons so user sees it */}
          {chatError && (
            <p role="alert" className="bg-[var(--ep-danger)]/10 rounded-lg p-3 text-sm text-[var(--ep-danger)]">
              {(chatError as Error)?.message}
            </p>
          )}

          {/* Chat messages — scrollable area that auto-scrolls to bottom */}
          <div
            aria-live="polite"
            className="border-ep-border max-h-[55vh] space-y-4 overflow-y-auto rounded-xl border p-4">
            {!meeting.chat.length && !chatPending && <p className="text-ep-muted text-sm">{t('historyChatEmpty')}</p>}
            {meeting.chat.map(message => (
              <div key={message.id ?? `${message.ts}-${message.role}`} className="space-y-1">
                <p
                  className={`text-xs font-semibold ${message.role === 'user' ? 'text-[var(--ep-accent)]' : 'text-[var(--ep-success)]'}`}>
                  {message.role === 'user' ? t('historyYou') : '🤖 AI'}
                </p>
                {message.role === 'assistant' ? (
                  <MarkdownMessage text={message.text} />
                ) : (
                  <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.text}</div>
                )}
              </div>
            ))}
            {chatPending && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ep-accent)]">{t('historyYou')}</p>
                <p className="whitespace-pre-wrap break-words text-sm">{jobPending ? job.question : chat.variables}</p>
              </div>
            )}
            {chatPending && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[var(--ep-success)]">🤖 AI</span>
                <span className="text-ep-muted animate-pulse text-sm">{t('historyThinking')}</span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
        </section>
      </div>
    </article>
  );
};

const HistoryItem = ({
  meeting,
  selected,
  active,
  onSelect,
  onDeleted,
}: {
  meeting: MeetingSummary;
  selected: boolean;
  active: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => request('history-delete', { id: meeting.id }),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: ['meeting-history'] });
      client.setQueriesData<{ meetings: MeetingSummary[]; activeId: string | null }>(
        { queryKey: ['meeting-history'] },
        previous => previous && { ...previous, meetings: previous.meetings.filter(item => item.id !== meeting.id) },
      );
      onDeleted();
      await client.cancelQueries({ queryKey: ['meeting-detail', meeting.id] });
      client.removeQueries({ queryKey: ['meeting-detail', meeting.id] });
      await client.invalidateQueries({ queryKey: ['meeting-history'] });
    },
  });
  return (
    <li className={`border-ep-border rounded-lg border ${selected ? 'bg-ep-surface-2' : ''}`}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-current={selected ? 'true' : undefined}
          onClick={onSelect}
          className="min-w-0 flex-1 p-3 text-left">
          <span className="block truncate text-sm font-medium">{meeting.title}</span>
          <span className="text-ep-muted text-xs">
            {new Date(meeting.startedAt).toLocaleString()} · {meeting.turnCount} {t('historyTurns')}
          </span>
        </button>
        <button
          type="button"
          disabled={active || remove.isPending}
          aria-label={`${t('historyDelete')}: ${meeting.title}`}
          title={t('historyDelete')}
          onClick={() => {
            remove.reset();
            setConfirmDelete(true);
          }}
          className="hover:bg-ep-surface-2 mr-2 shrink-0 rounded p-2 text-[var(--ep-danger)] disabled:cursor-not-allowed disabled:opacity-40">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4">
            <path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7M14 10v7" />
          </svg>
        </button>
      </div>
      {confirmDelete && (
        <div className="space-y-2 px-3 pb-3">
          <p className="text-sm">{t('historyDeleteConfirm')}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={active || remove.isPending} onClick={() => remove.mutate()}>
              {t('historyDelete')}
            </Button>
            <Button disabled={remove.isPending} onClick={() => setConfirmDelete(false)}>
              {t('historyCancel')}
            </Button>
          </div>
        </div>
      )}
      {remove.error && (
        <p role="alert" className="px-3 pb-3 text-sm text-[var(--ep-danger)]">
          {remove.error.message}
        </p>
      )}
    </li>
  );
};

const History = () => {
  const { isLight } = useStorage(exampleThemeStorage);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    const timer = setTimeout(() => setFilter(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const query = useQuery({
    queryKey: ['meeting-history', filter],
    queryFn: () => request('history-list', { search: filter }),
    refetchInterval: 5000,
  });
  const meetings = query.data?.meetings ?? [];
  const currentId = selectedId ?? meetings[0]?.id;
  const detail = useQuery({
    queryKey: ['meeting-detail', currentId],
    queryFn: () => request('history-get', { id: currentId }),
    enabled: Boolean(currentId),
    retry: false,
    refetchInterval: 3000,
  });
  const selected = detail.data?.meeting;
  const outsideFilter = selected && !meetings.some(meeting => meeting.id === selected.id);
  return (
    <main
      id="ep-history"
      className={`${isLight ? 'light' : 'dark'} bg-ep-bg text-ep-text min-h-screen p-4 font-sans sm:p-6`}>
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{t('historyTitle')}</h1>
          <a href="#settings" className="text-sm underline">
            {t('panelSettings')}
          </a>
        </header>
        <p className="text-ep-muted text-sm">{t('historyLocalNotice')}</p>
        {query.isPending && <p role="status">{t('historyLoading')}</p>}
        {query.error && (
          <div role="alert">
            <p>{query.error.message}</p>
            <Button onClick={() => void query.refetch()}>{t('historyRetry')}</Button>
          </div>
        )}
        {!query.isPending && !query.error && !meetings.length && (
          <p>{filter ? t('historyNoResults') : t('historyEmpty')}</p>
        )}
        <div className="flex flex-col gap-6 md:flex-row">
          <aside id="ep-history-sidebar" className="space-y-3 md:w-64 md:shrink-0" aria-label={t('historyTitle')}>
            <label htmlFor="meeting-search" className="block text-sm">
              {t('historySearch')}
            </label>
            <input
              id="meeting-search"
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              className="border-ep-border bg-ep-surface w-full rounded-lg border p-2 text-sm"
            />
            <ul className="max-h-[65vh] space-y-2 overflow-y-auto">
              {meetings.map(meeting => (
                <HistoryItem
                  key={meeting.id}
                  meeting={meeting}
                  selected={currentId === meeting.id}
                  active={query.data?.activeId === meeting.id}
                  onSelect={() => setSelectedId(meeting.id)}
                  onDeleted={() => {
                    setSelectedId(current => (current === meeting.id ? null : current));
                    setDrafts(previous => {
                      const next = { ...previous };
                      delete next[meeting.id];
                      return next;
                    });
                  }}
                />
              ))}
            </ul>
          </aside>
          <div className="min-w-0 flex-1">
            {detail.isFetching && !selected && currentId && <p role="status">{t('historyLoading')}</p>}
            {detail.error && (
              <div role="alert">
                <p>{detail.error.message}</p>
                <Button
                  onClick={() => {
                    setSelectedId(null);
                    void query.refetch();
                  }}>
                  {t('historyBackToList')}
                </Button>
                <Button onClick={() => void detail.refetch()}>{t('historyRetry')}</Button>
              </div>
            )}
            {outsideFilter && filter && (
              <p role="status" className="mb-4 text-sm">
                {t('historyOutsideFilter')}
              </p>
            )}
            {selected && !detail.error && (
              <MeetingDetail
                key={selected.id}
                meeting={selected}
                job={detail.data?.job ?? null}
                active={query.data?.activeId === selected.id}
                onDeleted={() => setSelectedId(current => (current === selected.id ? null : current))}
                question={drafts[selected.id] ?? ''}
                setQuestion={value => setDrafts(previous => ({ ...previous, [selected.id]: value }))}
              />
            )}
          </div>
        </div>
      </div>
    </main>
  );
};

export default History;
