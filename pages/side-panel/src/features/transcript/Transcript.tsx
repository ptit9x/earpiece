import { t } from '@extension/i18n';
import { splitTranscriptParagraphs, transcriptTranslationKey } from '@extension/shared';
import type { Turn, Translation } from '../types';

type Props = {
  turns: Turn[];
  translations: Record<string, Translation>;
  autoTranslate: boolean;
  onAutoTranslateChange: (v: boolean) => void;
  onSuggest: (id: number) => void;
  onTranslate: (id: number, paragraph?: number) => void;
  onCopy: (text: string) => void;
};

type TurnProps = {
  turn: Turn;
  paragraph: number;
  trans?: Translation;
  onSuggest: (id: number) => void;
  onTranslate: (id: number, paragraph?: number) => void;
  onCopy: (text: string) => void;
};

const TurnBubble = ({ turn, paragraph, trans, onSuggest, onTranslate, onCopy }: TurnProps) => {
  const isMe = turn.speaker === 'me';
  const text = turn.parts?.length ? turn.parts.join(' ') : turn.text;

  const iconBtn =
    'flex h-6 w-6 items-center justify-center rounded-md border border-ep-border bg-ep-surface-2 text-[10px] text-ep-muted hover:border-ep-border-strong hover:text-ep-text';

  return (
    <div
      className={`group flex min-w-0 max-w-[92%] flex-col ${isMe ? 'items-end self-end' : 'items-start self-start'}`}>
      <div className="flex min-w-0 items-start gap-1.5">
        {!isMe && (
          <div className="mt-1 flex gap-1 opacity-100 transition-opacity">
            <button
              type="button"
              className={iconBtn}
              title={t('panelTranslate')}
              disabled={trans?.pending}
              aria-label={t('panelTranslate')}
              onClick={() => onTranslate(turn.id, paragraph)}>
              🌐
            </button>
            <button
              type="button"
              className={iconBtn}
              aria-label={t('panelCopy')}
              title={t('panelCopy')}
              onClick={() => onCopy(text)}>
              📋
            </button>
          </div>
        )}
        <div
          className={
            isMe
              ? 'animate-fade-in shadow-ep min-w-0 rounded-xl rounded-br-sm bg-gradient-to-br from-[var(--ep-accent)] to-[var(--ep-accent-2)] px-3.5 py-2 text-left text-[14px] leading-relaxed text-white'
              : 'animate-fade-in border-ep-border bg-ep-surface-2 text-ep-text hover:border-ep-border-strong min-w-0 rounded-xl rounded-bl-sm border px-3.5 py-2 text-left text-[14px] leading-relaxed'
          }>
          {!isMe && (
            <div className="text-ep-faint mb-0.5 text-[10px] font-bold uppercase tracking-[0.14em]">
              {turn.speaker === 'remote' ? t('panelSpeakerThem').toUpperCase() : turn.speaker.toUpperCase()}
            </div>
          )}
          <span className="cursor-text select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {text}
          </span>
          <button
            type="button"
            onClick={() => onSuggest(turn.id)}
            title={t('panelAskAi')}
            aria-label={t('panelAskAi')}
            className="text-ep-muted mt-1 block rounded px-1 text-xs hover:underline">
            {t('panelAskAi')}
          </button>
        </div>
        {isMe && (
          <div className="mt-1 flex gap-1 opacity-100 transition-opacity">
            <button
              type="button"
              className={iconBtn}
              title={t('panelTranslate')}
              disabled={trans?.pending}
              aria-label={t('panelTranslate')}
              onClick={() => onTranslate(turn.id, paragraph)}>
              🌐
            </button>
            <button
              type="button"
              className={iconBtn}
              aria-label={t('panelCopy')}
              title={t('panelCopy')}
              onClick={() => onCopy(text)}>
              📋
            </button>
          </div>
        )}
      </div>

      {trans && !trans.pending && !trans.error && trans.vi && (
        <div className="animate-fade-in border-[var(--ep-accent)]/50 text-ep-text mt-1 max-w-full select-text border-l-2 pl-2 text-[12.5px] leading-relaxed">
          {trans.vi}
        </div>
      )}
      {trans?.pending && <div className="text-ep-faint mt-1 text-[10px]">{t('panelTranslating')}</div>}
      {trans?.error && (
        <div className="mt-1 text-[10px] text-[var(--ep-danger)]">
          {trans.error}{' '}
          <button type="button" onClick={() => onTranslate(turn.id, paragraph)} className="underline">
            {t('historyRetry')}
          </button>
        </div>
      )}
    </div>
  );
};

const Transcript = ({
  turns,
  translations,
  autoTranslate,
  onAutoTranslateChange,
  onSuggest,
  onTranslate,
  onCopy,
}: Props) => {
  const container = (
    <div id="ep-transcript" className="flex flex-col px-4 pb-4">
      <div className="bg-ep-bg sticky top-0 z-10 mb-2 flex items-center justify-between gap-2 py-2">
        <h2 className="text-ep-faint text-[10px] font-bold uppercase tracking-[0.14em]">
          {t('panelTranscript')}{' '}
          <span className="hidden font-normal normal-case tracking-normal opacity-80 sm:inline">
            {t('panelTranscriptHint')}
          </span>
        </h2>
        <button
          id="ep-btn-auto-translate"
          type="button"
          onClick={() => onAutoTranslateChange(!autoTranslate)}
          aria-pressed={autoTranslate}
          title={t('panelAutoTranslate')}
          className={`text-[10px] font-bold uppercase tracking-[0.12em] transition-colors ${
            autoTranslate
              ? 'bg-[var(--ep-accent)]/15 border-[var(--ep-accent)]/40 rounded-full border px-2.5 py-1 text-[var(--ep-accent)]'
              : 'text-ep-faint hover:text-ep-muted rounded-full border border-transparent px-2.5 py-1'
          }`}>
          🌐 {t('panelAutoTranslate')}
        </button>
      </div>
      <div className="flex flex-col gap-2.5 pr-1">
        {turns.flatMap(turn =>
          splitTranscriptParagraphs(turn.text).map((text, paragraph) => (
            <TurnBubble
              key={`${turn.id}:${paragraph}`}
              turn={{ ...turn, text, parts: [text] }}
              paragraph={paragraph}
              trans={translations[transcriptTranslationKey(turn.id, paragraph)]}
              onSuggest={onSuggest}
              onTranslate={onTranslate}
              onCopy={onCopy}
            />
          )),
        )}
      </div>
    </div>
  );
  return container;
};

export default Transcript;
