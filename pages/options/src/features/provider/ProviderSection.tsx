import { t } from '@extension/i18n';
import { validateConfig } from '@extension/shared';
import { Button, Card, Field, Input, Select } from '@extension/ui';
import { useEffect, useRef, useState } from 'react';
// Feature: AI provider configuration (provider type, endpoint, key, model).
import type { ModelInfo } from '@extension/shared';
import type { EarpieceConfig } from '@extension/shared/lib/hooks/use-config';

// Curated Gemini model list (the Gemini API has no public /models listing
// that works with just an API key, so we maintain a static catalog).
const GEMINI_MODELS = [
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' },
  { id: 'gemini-2.0-flash-lite', name: 'Gemini 2.0 Flash Lite' },
  { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash' },
  { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro' },
];

const PROVIDERS = [
  { id: 'anthropic', label: 'Anthropic (Claude)' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'zhipu', label: 'Z.ai GLM' },
  { id: 'openai-compatible', label: 'OpenAI-compatible' },
] as const;

type Props = {
  config: EarpieceConfig;
  patch: (p: Partial<EarpieceConfig>) => void;
  models: ModelInfo[];
  modelsLoading: boolean;
  modelsError: string;
  onLoadModels: () => void;
};

const ProviderSection = ({ config, patch, models, modelsLoading, modelsError, onLoadModels }: Props) => {
  const fieldError = (key: keyof EarpieceConfig) =>
    validateConfig({ [key]: config[key] }) ? t('settingsInvalid') : undefined;
  const [search, setSearch] = useState('');
  const isCompat = config.provider === 'openai-compatible';
  const isZhipu = config.provider === 'zhipu';
  const isGemini = config.provider === 'gemini';
  const showFetchModels = isCompat || isZhipu;

  // Auto-load models when switching to a provider that supports catalog fetch,
  // but only on the first switch (not every re-render).
  // For Gemini, auto-set a default model from the curated list.
  const prevProvider = useRef(config.provider);
  useEffect(() => {
    if (prevProvider.current !== config.provider) {
      prevProvider.current = config.provider;
      setSearch('');
      if ((config.provider === 'openai-compatible' || config.provider === 'zhipu') && config.apiKey) {
        onLoadModels();
      }
      if (config.provider === 'gemini' && !GEMINI_MODELS.some(m => m.id === config.model)) {
        patch({ model: 'gemini-2.0-flash' });
      }
    }
  }, [config.provider, config.apiKey, onLoadModels, config.model, patch]);

  return (
    <Card title={t('settingsProvider')}>
      <div id="ep-provider-section" className="space-y-4">
        {/* Provider select */}
        <Field label={t('settingsProvider')}>
          <Select value={config.provider} onChange={e => patch({ provider: e.target.value })}>
            {PROVIDERS.map(p => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>

        {isZhipu && (
          <Field label={t('settingsZaiApiMode')} hint={t('settingsZaiApiHint')}>
            <Select
              value={config.zhipuApiMode ?? 'standard'}
              onChange={event => patch({ zhipuApiMode: event.target.value as 'standard' | 'coding' })}>
              <option value="standard">{t('settingsZaiStandard')}</option>
              <option value="coding">{t('settingsZaiCoding')}</option>
            </Select>
            {config.zhipuApiMode === 'coding' && (
              <p role="status" className="mt-2 text-sm text-[var(--ep-danger)]">
                {t('settingsZaiCodingWarning')}
              </p>
            )}
          </Field>
        )}

        {isCompat && (
          <Field error={fieldError('baseUrl')} label={t('settingsBaseUrl')}>
            <Input
              value={config.baseUrl}
              onChange={e => patch({ baseUrl: e.target.value })}
              placeholder="https://openrouter.ai/api/v1"
              spellCheck={false}
            />
          </Field>
        )}

        <Field error={fieldError('apiKey')} label={t('settingsApiKey')} hint={t('settingsKeyHint')}>
          <Input
            type="password"
            value={config.apiKey}
            onChange={e => patch({ apiKey: e.target.value })}
            placeholder={isGemini ? 'AIza…' : 'sk-…'}
            spellCheck={false}
          />
        </Field>

        <Field error={fieldError('model')} label={t('settingsModel')}>
          {isGemini ? (
            <Select value={config.model} onChange={e => patch({ model: e.target.value })}>
              {GEMINI_MODELS.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          ) : (
            <div className="flex gap-2">
              <Input
                value={config.model}
                onChange={e => patch({ model: e.target.value })}
                placeholder={
                  isZhipu ? 'glm-4-flash-250414' : isCompat ? 'meta-llama/llama-4-scout:free' : 'claude-haiku-4-5'
                }
                spellCheck={false}
              />
              {showFetchModels && (
                <Button onClick={onLoadModels} loading={modelsLoading} className="shrink-0" size="sm">
                  {t('settingsFetch')}
                </Button>
              )}
            </div>
          )}
          {modelsError && <p className="mt-1 text-[11px] text-[var(--ep-danger)]">{modelsError}</p>}
          {modelsLoading && models.length === 0 && (
            <p className="text-ep-muted mt-2 text-xs">{t('settingsLoadingModels')}</p>
          )}
          {models.length > 0 && (
            <div className="rounded-ep border-ep-border mt-2 max-h-44 overflow-y-auto border">
              <Input
                aria-label={t('settingsSearchModels')}
                placeholder={t('settingsSearchModels')}
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
              {models
                .filter(model => model.id.toLowerCase().includes(search.toLowerCase()))
                .map(m => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={config.model === m.id}
                    onClick={() => patch({ model: m.id })}
                    className={
                      config.model === m.id
                        ? 'bg-[var(--ep-accent)]/10 flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px]'
                        : 'hover:bg-ep-surface-2 flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px]'
                    }>
                    <span className="truncate">{m.id}</span>
                    {m.free && (
                      <span className="ml-2 shrink-0 text-[10px] font-bold text-[var(--ep-success)]">
                        {t('settingsFree')}
                      </span>
                    )}
                  </button>
                ))}
            </div>
          )}
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field error={fieldError('maxTokens')} label={t('settingsMaxTokens')}>
            <Input
              type="number"
              value={config.maxTokens}
              onChange={e => patch({ maxTokens: Number(e.target.value) })}
            />
          </Field>
          <Field error={fieldError('requestTimeoutMs')} label={t('settingsTimeout')}>
            <Input
              type="number"
              value={config.requestTimeoutMs}
              onChange={e => patch({ requestTimeoutMs: Number(e.target.value) })}
            />
          </Field>
        </div>
      </div>
    </Card>
  );
};

export default ProviderSection;
