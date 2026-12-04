import ControlBar from './features/session/ControlBar';
import Header from './features/session/Header';
import StatusLine from './features/session/StatusLine';
import { useAutoScroll, useSession } from './features/session/useSession';
import SuggestionCard from './features/suggestion/SuggestionCard';
import EmptyState from './features/transcript/EmptyState';
import Transcript from './features/transcript/Transcript';
import { t } from '@extension/i18n';
import {
  splitTranscriptParagraphs,
  transcriptTranslationKey,
  useStorage,
  withErrorBoundary,
  withSuspense,
} from '@extension/shared';
import { exampleThemeStorage } from '@extension/storage';
import { ErrorDisplay, LoadingSpinner, Select } from '@extension/ui';
import { useEffect, useState } from 'react';

const SidePanel = () => {
  const { isLight } = useStorage(exampleThemeStorage);
  const session = useSession();
  const { ref: transcriptRef, onContentGrows, onScroll } = useAutoScroll<HTMLDivElement>();
  const [copyNotice, setCopyNotice] = useState('');
  const { turns, translations, translateTurn } = session;
  const [autoTranslate, setAutoTranslate] = useState(false);

  useEffect(() => {
    onContentGrows();
  }, [session.turns, session.translations, session.suggestion, onContentGrows]);

  // Auto-translate: fire translation for remote turns that don't have one yet.
  useEffect(() => {
    if (!autoTranslate) return;
    turns
      .filter(turn => turn.speaker !== 'me')
      .forEach(turn => {
        splitTranscriptParagraphs(turn.text).forEach((_, paragraph) => {
          if (!translations[transcriptTranslationKey(turn.id, paragraph)]) void translateTurn(turn.id, paragraph);
        });
      });
  }, [autoTranslate, turns, translations, translateTurn]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyNotice(t('panelCopied'));
    } catch {
      setCopyNotice(t('copyFailed'));
      throw new Error(t('copyFailed'));
    }
  };

  return (
    <div
      id="ep-side-panel"
      className={`${isLight ? 'light' : 'dark'} bg-ep-bg text-ep-text flex h-screen min-h-0 w-full flex-col overflow-hidden font-sans`}>
      <Header
        listening={session.listening}
        error={session.error}
        onOpenSettings={() => chrome.runtime.openOptionsPage()}
        onOpenFullView={async () => {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          const url = new URL(chrome.runtime.getURL('side-panel/index.html'));
          const originatingTab = new URLSearchParams(window.location.search).get('tabId');
          if (originatingTab || tab?.id) url.searchParams.set('tabId', originatingTab || String(tab?.id));
          await chrome.tabs.create({ url: url.href });
        }}
      />

      {session.scenarios.length > 0 && (
        <div id="ep-scenario-bar" className="px-4 pb-1 pt-4">
          <Select
            value={session.activeScenario}
            onChange={e => session.changeScenario(e.target.value)}
            title={t('panelScenario')}>
            {session.scenarios.map(s => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      <ControlBar
        listening={session.listening}
        paused={session.paused}
        busy={session.busy}
        canAnswer={session.turns.some(turn => turn.speaker !== 'me')}
        thinking={session.thinking}
        autoSuggest={session.autoSuggest}
        onToggle={session.toggleListening}
        onEnd={session.endListening}
        onAnswerLast={session.answerLast}
        onAutoSuggestChange={session.setAutoSuggest}
      />

      <StatusLine
        error={session.error}
        status={session.status}
        warning={session.warning}
        debugMode={session.debugMode}
      />

      {session.source && (
        <p id="ep-source-line" className="text-ep-muted px-4 text-xs">
          {session.source === 'captions' ? t('panelSourceCaptions') : t('panelSourceSpeech')}
        </p>
      )}
      {session.interim && (
        <p id="ep-interim" role="status" className="text-ep-muted break-words px-4 text-xs">
          {session.interim}
        </p>
      )}

      {copyNotice && (
        <p role="status" className="px-4 text-xs">
          {copyNotice}
        </p>
      )}
      <SuggestionCard
        key={session.suggestion?.ts ?? 'empty'}
        suggestion={session.suggestion}
        thinking={session.thinking}
        message={session.notice}
        onCopy={copyText}
      />

      {session.turns.length === 0 ? (
        <EmptyState />
      ) : (
        <div
          id="ep-transcript-scroll"
          ref={transcriptRef}
          onScroll={onScroll}
          className="min-h-0 flex-1 overflow-y-auto">
          <Transcript
            turns={session.turns}
            translations={session.translations}
            autoTranslate={autoTranslate}
            onAutoTranslateChange={setAutoTranslate}
            onSuggest={session.suggestTurn}
            onTranslate={session.translateTurn}
            onCopy={text => {
              void copyText(text).catch(() => {});
            }}
          />
        </div>
      )}

      {/* Promotional Footer */}
      <div
        id="ep-footer"
        className="border-ep-border bg-ep-surface text-ep-text-muted border-t py-2 text-center text-[11px] opacity-80 transition-opacity hover:opacity-100">
        {t('panelMadeBy')}{' '}
        <a
          href="https://www.youtube.com/@laptrinhlacuocsong"
          target="_blank"
          rel="noopener noreferrer"
          className="decoration-ep-border hover:decoration-ep-text font-medium underline">
          Lập Trình Là Cuộc Sống
        </a>
      </div>
    </div>
  );
};

export default withErrorBoundary(withSuspense(SidePanel, <LoadingSpinner />), ErrorDisplay);
