import { t } from '@extension/i18n';
import { Button } from '@extension/ui';

type Props = {
  listening: boolean;
  busy: boolean;
  canAnswer: boolean;
  thinking: boolean;
  autoSuggest: boolean;
  onToggle: () => void;
  onAnswerLast: () => void;
  onAutoSuggestChange: (on: boolean) => void;
};

const ControlBar = ({
  listening,
  busy,
  canAnswer,
  thinking,
  autoSuggest,
  onToggle,
  onAnswerLast,
  onAutoSuggestChange,
}: Props) => (
  <div id="ep-control-bar" className="space-y-2 p-4 pb-2">
    <div className="grid grid-cols-2 gap-2">
      <Button
        id="ep-btn-listen"
        variant={listening ? 'danger' : 'primary'}
        onClick={onToggle}
        disabled={busy}
        className="w-full">
        {listening ? t('panelStopListening') : t('panelStartListening')}
      </Button>
      <Button
        id="ep-btn-answer"
        variant="ghost"
        onClick={onAnswerLast}
        disabled={busy || thinking || !canAnswer}
        className="w-full">
        ✨ {t('panelAnswerThat')}
      </Button>
    </div>
    {listening && (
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
