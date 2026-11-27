import '@src/index.css';
import ProviderSection from './features/provider/ProviderSection';
import RecognitionSection from './features/recognition/RecognitionSection';
import { t } from '@extension/i18n';
import {
  useConfigQuery,
  useModelsQuery,
  useTestConnectionMutation,
  validateConfig,
  useStorage,
  withErrorBoundary,
  withSuspense,
} from '@extension/shared';
import { ZHIPU_BASE_URL } from '@extension/shared/lib/llm/config';
import { exampleThemeStorage } from '@extension/storage';
import { Button, ErrorDisplay, LoadingSpinner, Header } from '@extension/ui';
import { useEffect, useRef, useState } from 'react';
import type { EarpieceConfig } from '@extension/shared';

const Options = () => {
  // Config query: cached, revalidated after each save via setQueryData
  const { data: config, isLoading, error, refetch, saveMutation } = useConfigQuery();
  const { isLight } = useStorage(exampleThemeStorage);
  const [draft, setDraft] = useState<EarpieceConfig | null>(null);

  const previousConfig = useRef<EarpieceConfig | undefined>(undefined);

  // Keep the local draft in sync whenever fresh config arrives (first load / revalidate)
  useEffect(() => {
    if (!config) return;
    const previous = previousConfig.current;
    previousConfig.current = config;
    setDraft(current =>
      current && previous && JSON.stringify(current) !== JSON.stringify(previous) ? current : config,
    );
  }, [config]);

  // Test connection: mutation (never cached)
  const test = useTestConnectionMutation();
  const resetTest = test.reset;

  // Models: cached per baseUrl for 6h — switching providers or URLs refetches automatically
  const modelsBaseUrl = draft?.provider === 'zhipu' ? ZHIPU_BASE_URL : (draft?.baseUrl ?? '');
  const modelsEnabled = draft?.provider === 'openai-compatible' || draft?.provider === 'zhipu';
  const {
    data: models,
    isFetching: modelsLoading,
    error: modelsError,
    refetch: refetchModels,
  } = useModelsQuery(modelsBaseUrl, draft?.apiKey ?? '', modelsEnabled);

  const dirty = Boolean(draft && config && JSON.stringify(draft) !== JSON.stringify(config));
  const invalid = draft ? validateConfig(draft) : null;
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const beforeRoute = (event: Event) => {
      if (dirty && !window.confirm(t('settingsDiscard'))) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('earpiece-before-route', beforeRoute);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('earpiece-before-route', beforeRoute);
    };
  }, [dirty]);
  useEffect(() => {
    resetTest();
  }, [draft?.provider, draft?.baseUrl, draft?.apiKey, draft?.model, resetTest]);

  const [savedAt, setSavedAt] = useState(0);

  useEffect(() => {
    if (savedAt === 0) return;
    const t = window.setTimeout(() => setSavedAt(0), 2500);
    return () => window.clearTimeout(t);
  }, [savedAt]);

  if (error)
    return (
      <main className="p-6" role="alert">
        <p>{error.message}</p>
        <Button onClick={() => void refetch()}>{t('historyRetry')}</Button>
      </main>
    );
  if (isLoading || !draft) {
    return (
      <div className="bg-ep-bg dark flex h-screen items-center justify-center">
        <LoadingSpinner />
      </div>
    );
  }

  const patch = (p: Partial<EarpieceConfig>) => setDraft(d => (d ? { ...d, ...p } : d));

  const onSave = async () => {
    try {
      const saved = await saveMutation.mutateAsync(draft);
      setDraft(saved);
      setSaveError('');
      setSavedAt(Date.now());
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div id="ep-options" className={`${isLight ? 'light' : 'dark'} bg-ep-bg text-ep-text min-h-screen font-sans`}>
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 pb-48 sm:px-6 sm:pb-32">
        <Header id="ep-options-header" logoSize="md" title={t('settingsTitle')} subtitle={t('settingsSubtitle')} />

        <a href="#history" className="inline-block text-sm underline">
          {t('historyTitle')}
        </a>

        <fieldset disabled={saveMutation.isPending} className="space-y-6">
          <ProviderSection
            config={draft}
            patch={patch}
            models={models ?? []}
            modelsLoading={modelsLoading}
            modelsError={modelsError instanceof Error ? modelsError.message : ''}
            onLoadModels={() => refetchModels()}
          />

          <RecognitionSection config={draft} patch={patch} />
        </fieldset>
        {invalid && (
          <p role="alert">
            {t('settingsInvalid')}: {invalid}
          </p>
        )}
        {saveError && <p role="alert">{saveError}</p>}
      </div>

      {/* Sticky action bar */}
      <div id="ep-action-bar" className="border-ep-border bg-ep-bg/95 fixed inset-x-0 bottom-0 border-t backdrop-blur">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-3 px-6 py-4">
          <Button
            variant="primary"
            disabled={Boolean(invalid) || !dirty}
            loading={saveMutation.isPending}
            onClick={onSave}>
            {saveMutation.isPending ? t('settingsSaving') : t('settingsSave')}
          </Button>
          <Button disabled={Boolean(invalid)} onClick={() => test.mutate(draft)} loading={test.isPending}>
            {t('settingsTest')}
          </Button>
          {dirty && <span role="status">{t('settingsUnsaved')}</span>}
          {test.error && <span role="alert">{test.error.message}</span>}
          {savedAt > 0 && (
            <span className="animate-fade-in text-[12px] text-[var(--ep-success)]">{t('settingsSaved')}</span>
          )}
          {test.data && !test.isPending && (
            <span
              className={
                test.data.ok
                  ? 'animate-fade-in truncate text-[12px] text-[var(--ep-success)]'
                  : 'animate-fade-in truncate text-[12px] text-[var(--ep-danger)]'
              }
              title={test.data.error}>
              {test.data.ok
                ? `✓ ${((test.data.latencyMs ?? 0) / 1000).toFixed(1)}s — ${t('settingsModelReplied')}`
                : `✗ ${test.data.error}`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export default withErrorBoundary(withSuspense(Options, <LoadingSpinner />), ErrorDisplay);
