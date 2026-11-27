import { t } from '@extension/i18n';
import { validateConfig } from '@extension/shared';
// Feature: speech recognition + conversation tuning.
import { Card, Field, Input, Select, Toggle } from '@extension/ui';
import type { EarpieceConfig } from '@extension/shared/lib/hooks/use-config';

type Props = {
  config: EarpieceConfig;
  patch: (p: Partial<EarpieceConfig>) => void;
};

const TOGGLES: { key: keyof EarpieceConfig; label: Parameters<typeof t>[0] }[] = [
  { key: 'oneOnOne', label: 'settingsOneOnOne' },
  { key: 'showVietnamese', label: 'settingsVietnamese' },
  { key: 'debugAllRemote', label: 'settingsDebug' },
];

const RecognitionSection = ({ config, patch }: Props) => {
  const fieldError = (key: keyof EarpieceConfig) =>
    validateConfig({ [key]: config[key] }) ? t('settingsInvalid') : undefined;
  return (
    <Card title={t('settingsRecognition')}>
      <div id="ep-recognition-section" className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('settingsName')} hint={t('settingsNameHint')}>
            <Input
              value={config.userName}
              onChange={e => patch({ userName: e.target.value })}
              placeholder="Lap trinh la cuoc song"
            />
          </Field>
          <Field label={t('settingsLanguage')}>
            <Select value={config.sttLang} onChange={e => patch({ sttLang: e.target.value })}>
              <option value="en-US">English (US)</option>
              <option value="vi-VN">Tiếng Việt</option>
              <option value="ja-JP">日本語</option>
              <option value="ko-KR">한국어</option>
              <option value="zh-CN">中文 (简体)</option>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field error={fieldError('minConfidence')} label={t('settingsConfidence')} hint={t('settingsConfidenceHint')}>
            <Input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={config.minConfidence}
              onChange={e => patch({ minConfidence: Number(e.target.value) })}
            />
          </Field>
          <Field error={fieldError('targetThreshold')} label={t('settingsThreshold')} hint={t('settingsThresholdHint')}>
            <Input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={config.targetThreshold}
              onChange={e => patch({ targetThreshold: Number(e.target.value) })}
            />
          </Field>
        </div>

        {TOGGLES.map(tg => (
          <Toggle
            key={String(tg.key)}
            checked={Boolean(config[tg.key])}
            onChange={next => patch({ [tg.key]: next } as Partial<EarpieceConfig>)}
            label={t(tg.label)}
          />
        ))}
      </div>
    </Card>
  );
};

export default RecognitionSection;
