import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCATION_PERMISSION_STORAGE_KEY,
  LEGACY_LOCATION_GRANTED_KEY,
} from './locationPermissionPolicy';

// Minimal deterministic browser globals for testing the real LocationPermissionService runtime
function createMockBrowserEnv(options: {
  permissionState?: 'granted' | 'denied' | 'prompt' | 'throw' | 'missing';
  geoBehavior?: 'succeed' | 'deny' | 'hang';
  initialStorage?: Record<string, string>;
}) {
  const store = new Map<string, string>(Object.entries(options.initialStorage || {}));
  let getCurrentPositionCalls = 0;
  let watchPositionCalls = 0;
  let clearWatchCalls = 0;
  let currentPermState: 'granted' | 'denied' | 'prompt' =
    options.permissionState === 'granted' ||
    options.permissionState === 'denied' ||
    options.permissionState === 'prompt'
      ? options.permissionState
      : 'prompt';

  const permStatus: any = {
    get state() {
      return currentPermState;
    },
    onchange: null as null | (() => void),
  };

  const listeners: Record<string, Array<() => void>> = {};

  const localStorageMock = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };

  const navigatorMock: any = {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    geolocation: {
      getCurrentPosition: (
        success: (pos: any) => void,
        error?: (err: any) => void
      ) => {
        getCurrentPositionCalls++;
        if (options.geoBehavior === 'succeed') {
          success({
            coords: {
              latitude: -22.7192,
              longitude: -45.5914,
              accuracy: 10,
              speed: 0,
              heading: 0,
            },
            timestamp: Date.now(),
          });
        } else if (options.geoBehavior === 'deny') {
          error?.({ code: 1, message: 'User denied Geolocation' });
        }
      },
      watchPosition: (success: (pos: any) => void, error?: (err: any) => void) => {
        watchPositionCalls++;
        if (options.geoBehavior === 'succeed') {
          success({
            coords: {
              latitude: -22.7192,
              longitude: -45.5914,
              accuracy: 10,
              speed: 0,
              heading: 0,
            },
            timestamp: Date.now(),
          });
        } else if (options.geoBehavior === 'deny') {
          error?.({ code: 1, message: 'User denied Geolocation' });
        }
        return watchPositionCalls;
      },
      clearWatch: () => {
        clearWatchCalls++;
      },
    },
  };

  if (options.permissionState !== 'missing') {
    navigatorMock.permissions = {
      query: async () => {
        if (options.permissionState === 'throw') {
          throw new TypeError('Permissions API not supported for geolocation');
        }
        return permStatus;
      },
    };
  }

  const documentMock: any = {
    cookie: '',
    visibilityState: 'visible',
    hidden: false,
    addEventListener: (ev: string, fn: () => void) => {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
    },
    removeEventListener: () => {},
  };

  const windowMock: any = {
    navigator: navigatorMock,
    localStorage: localStorageMock,
    matchMedia: () => ({ matches: false }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'window', { value: windowMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: documentMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: navigatorMock, configurable: true, writable: true });

  return {
    store,
    getCalls: () => ({ getCurrentPositionCalls, watchPositionCalls, clearWatchCalls }),
    setPermissionState: (next: 'granted' | 'denied' | 'prompt') => {
      currentPermState = next;
      if (typeof permStatus.onchange === 'function') {
        permStatus.onchange();
      }
    },
    setGeoBehavior: (next: 'succeed' | 'deny' | 'hang') => {
      options.geoBehavior = next;
    },
  };
}

// Import fresh module instances per test using cache-bust query strings
let importCounter = 0;
async function loadFreshService() {
  importCounter++;
  const mod = await import(`./locationPermissionService.ts?t=${importCounter}`);
  return mod.locationPermissionService;
}

test('Service Runtime: Passive initialize in "prompt" state never calls geolocation; prompts once when needed and never re-prompts on navigation', async () => {
  const env = createMockBrowserEnv({
    permissionState: 'prompt',
    geoBehavior: 'hang',
  });
  const service = await loadFreshService();

  const state = await service.initialize();
  assert.equal(state, 'prompt');
  assert.equal(env.getCalls().getCurrentPositionCalls, 0);

  // First time location is actually needed -> prompt_once
  const action1 = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(action1, 'prompt_once');

  // Re-render / tab navigation back to map -> noop_already_prompted (no spam!)
  const action2 = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(action2, 'noop_already_prompted');
});

test('Service Runtime: Browser "denied" overrides stale localStorage, clears it, opens friendly guidance, and verifyPermissionAfterSettings recovers cleanly once enabled', async () => {
  const env = createMockBrowserEnv({
    permissionState: 'denied',
    geoBehavior: 'deny',
    initialStorage: {
      [LOCATION_PERMISSION_STORAGE_KEY]: JSON.stringify({
        version: 1,
        granted: true,
        grantedAt: Date.now() - 60000,
        installId: 'stale-install',
      }),
      [LEGACY_LOCATION_GRANTED_KEY]: 'true',
    },
  });
  const service = await loadFreshService();

  const state = await service.initialize();
  assert.equal(state, 'denied');
  // Rule 9: stale localStorage immediately purged
  assert.equal(env.store.get(LOCATION_PERMISSION_STORAGE_KEY), undefined);
  assert.equal(env.store.get(LEGACY_LOCATION_GRANTED_KEY), undefined);

  // User opens map while denied -> show_denied_guidance, zero geolocation calls
  const action = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(action, 'show_denied_guidance');
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, true);
  assert.equal(env.getCalls().getCurrentPositionCalls, 0);

  // User taps "Verificar novamente" while still blocked -> inline message, zero geolocation spam
  const checkWhileStillDenied = await service.verifyPermissionAfterSettings();
  assert.equal(checkWhileStillDenied, 'denied');
  assert.ok(service.getSnapshot().retryCheckMessage);
  assert.equal(env.getCalls().getCurrentPositionCalls, 0);

  // User enables permission in browser settings -> live onchange automatically recovers & persists localStorage!
  let recoveredCount = 0;
  service.onGrantRecovered(() => {
    recoveredCount++;
  });
  env.setPermissionState('granted');
  assert.equal(service.getSnapshot().status, 'granted');
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, false);
  assert.ok(env.store.get(LOCATION_PERMISSION_STORAGE_KEY));
  assert.equal(recoveredCount, 1);
});

test('Service Runtime: PWA reinstall (empty localStorage) with retained browser "granted" silently syncs and fetches without prompting', async () => {
  const env = createMockBrowserEnv({
    permissionState: 'granted',
    geoBehavior: 'succeed',
    initialStorage: {}, // Empty localStorage after PWA reinstall
  });
  const service = await loadFreshService();

  const state = await service.initialize();
  assert.equal(state, 'granted');
  assert.ok(env.store.get(LOCATION_PERMISSION_STORAGE_KEY));

  const action = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(action, 'fetch_silent');
});

test('Service Runtime: Safari/iOS without Permissions API falls back gracefully and clears localStorage on PERMISSION_DENIED', async () => {
  const env = createMockBrowserEnv({
    permissionState: 'missing',
    geoBehavior: 'deny',
    initialStorage: {
      [LOCATION_PERMISSION_STORAGE_KEY]: JSON.stringify({
        version: 1,
        granted: true,
        grantedAt: Date.now() - 60000,
        installId: 'ios-install-1',
      }),
    },
  });
  const service = await loadFreshService();

  const state = await service.initialize();
  assert.equal(state, 'unsupported');
  assert.equal(service.getSnapshot().isPermissionsApiSupported, false);

  // Local hint allows silent attempt when needed
  const firstAction = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(firstAction, 'fetch_silent');

  // If iOS actually returns code 1 (revoked in iOS Settings), recordPermissionDenied clears localStorage and opens guidance
  service.recordPermissionDenied({ showGuidance: true, isExplicitUserAction: false });
  assert.equal(service.getSnapshot().status, 'denied');
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, true);
  assert.equal(env.store.get(LOCATION_PERMISSION_STORAGE_KEY), undefined);

  // Subsequent attempts show guidance instead of spamming geolocation
  const secondAction = service.evaluateRequestSync({
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(secondAction, 'show_denied_guidance');
});
