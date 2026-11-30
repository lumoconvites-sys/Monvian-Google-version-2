import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './utils/registerSW';
import { ErrorBoundary } from './components/ErrorBoundary';
import { startPreloadResources } from './utils/preloadItineraries';
import { gpsNavigationManager } from './services/gpsNavigation';
import { LanguageProvider } from './contexts/LanguageContext';
import { LocationProvider } from './contexts/LocationContext';
import { MotionProvider } from './contexts/MotionContext';
import { tryAutoRecoverFromChunkError } from './utils/lazyWithRetry';
import { getFreshFirebaseIdToken } from './lib/firebase';

if (typeof window !== 'undefined') {
  // Automatically attach fresh Firebase ID token (or session token) to same-origin /api/* calls
  // when callers haven't explicitly provided an Authorization header. Never leaks to 3P origins.
  try {
    const nativeFetch = window.fetch.bind(window);
    const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      try {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const isSameOriginApi =
          rawUrl.startsWith('/api/') ||
          (rawUrl.startsWith(window.location.origin + '/api/'));

        if (isSameOriginApi) {
          const mergedHeaders = new Headers(
            init?.headers || (input instanceof Request ? input.headers : undefined)
          );
          if (!mergedHeaders.has('Authorization')) {
            const fbToken = await getFreshFirebaseIdToken(false).catch(() => null);
            const fallbackToken = fbToken || window.localStorage?.getItem('monvian_token') || null;
            if (fallbackToken) {
              mergedHeaders.set('Authorization', `Bearer ${fallbackToken}`);
            }
          }
          return nativeFetch(input, { ...init, headers: mergedHeaders });
        }
      } catch {
        // Fall through to native fetch on any parsing edge case
      }
      return nativeFetch(input, init);
    };

    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!desc || desc.writable) {
      window.fetch = wrappedFetch;
    } else if (desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        configurable: true,
        writable: true,
      });
    }
  } catch {
    // In environments where window.fetch is locked/readonly and non-configurable (e.g. AI Studio iOS WebKit iframe),
    // individual API services still attach Authorization headers via getAdminAuthHeaders().
  }

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void tryAutoRecoverFromChunkError();
  });

  // Clean up temporary cache-bust query parameter (_mv) from URL bar after recovery
  try {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('_mv')) {
      currentUrl.searchParams.delete('_mv');
      window.history.replaceState({}, '', currentUrl.pathname + currentUrl.search + currentUrl.hash);
    }
  } catch {}
}

let appInitialized = false;

function RootGate() {
  useEffect(() => {
    if (!appInitialized) {
      appInitialized = true;
      registerServiceWorker();
      startPreloadResources();
      gpsNavigationManager.resetSessionOnBoot();
    }
  }, []);

  return (
    <ErrorBoundary>
      <LanguageProvider>
        <LocationProvider>
          <MotionProvider>
            <App />
          </MotionProvider>
        </LocationProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(
  <RootGate />,
);



