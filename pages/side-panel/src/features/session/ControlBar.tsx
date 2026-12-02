import { t } from '@extension/i18n';
import { Button } from '@extension/ui';

type Props = {
  listening: boolean;
  paused: boolean;
  busy: boolean;
  canAnswer: boolean;
  thinking: boolean;
  autoSuggest: boolean;
  onToggle: () => void;
  onEnd: () => void;
  onAnswerLast: () => void;
  onAutoSuggestChange: (on: boolean) => void;
};

const ControlBar = ({
  listening,
  paused,
  busy,
  canAnswer,
  thinking,
  autoSuggest,
  onToggle,
  onEnd,
  onAnswerLast,
  onAutoSuggestChange,
}: Props) => (
  <div id="ep-control-bar" className="space-y-2 p-4 pb-2">
    <div className={`grid gap-2 ${!autoSuggest && canAnswer ? 'grid-cols-2' : 'grid-cols-1'}`}>
      <Button
        id="ep-btn-listen"
        variant={listening ? 'danger' : 'primary'}
        onClick={onToggle}
        disabled={busy}
        className="w-full">
        {listening ? t('panelPauseListening') : paused ? t('panelResumeListening') : t('panelStartListening')}
      </Button>
      {!autoSuggest && canAnswer && (
        <Button
          id="ep-btn-answer"
          variant="ghost"
          onClick={onAnswerLast}
          disabled={busy || thinking || !canAnswer}
          className="w-full">
          ✨ {t('panelAnswerThat')}
        </Button>
      )}
    </div>
    {paused && (
      <Button variant="ghost" onClick={onEnd} disabled={busy} className="w-full">
        {t('panelEndListening')}
      </Button>
    )}
    {(listening || paused) && (
      <label id="ep-auto-suggest" className="text-ep-muted flex cursor-pointer select-none items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={autoSuggest}
          onChange={e => onAutoSuggestChange(e.target.checked)}
          className="h-3.5 w-3.5 rounded accent-[var(--ep-accent)]"
        />
        🤖 {t('panelAutoSuggest')}
      </label>
    )}
  </div>
);

export default ControlBar;
