import '@src/index.css';
import AnalysisWorker from './features/history/AnalysisWorker';
import History from './features/history/History';
import { createExtensionQueryClient, withErrorBoundary, withSuspense } from '@extension/shared';
import { ErrorDisplay, LoadingSpinner } from '@extension/ui';
import Options from '@src/Options';
import { QueryClientProvider } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';

const queryClient = createExtensionQueryClient();

const subscribeRoute = (listener: () => void) => {
  let previous = window.location.hash;
  const navigate = () => {
    if (!window.dispatchEvent(new Event('earpiece-before-route', { cancelable: true }))) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${previous}`);
      return;
    }
    previous = window.location.hash;
    listener();
  };
  window.addEventListener('hashchange', navigate);
  return () => window.removeEventListener('hashchange', navigate);
};

const ExtensionPage = () => {
  const route = useSyncExternalStore(subscribeRoute, () => window.location.hash);
  if (route.startsWith('#history-worker/')) return <AnalysisWorker />;
  return route === '#history' ? <History /> : <Options />;
};

const SafeExtensionPage = withErrorBoundary(withSuspense(ExtensionPage, <LoadingSpinner />), ErrorDisplay);

const init = () => {
  const appContainer = document.querySelector('#app-container');
  if (!appContainer) {
    throw new Error('Can not find #app-container');
  }
  const root = createRoot(appContainer);
  root.render(
    <QueryClientProvider client={queryClient}>
      <SafeExtensionPage />
    </QueryClientProvider>,
  );
};

init();
