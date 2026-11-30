import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOTION_PERMISSION_STORAGE_KEY,
  LEGACY_MOTION_GRANTED_KEY,
  LEGACY_COMPASS_HANDLED_KEY,
} from './motionPermissionPolicy';

function createMockMotionBrowserEnv(options: {
  permissionState?: 'granted' | 'denied' | 'prompt' | 'throw' | 'missing';
  hasIosRequestPermission?: boolean;
  iosPermissionResult?: 'granted' | 'denied' | 'throw_gesture';
  userAgent?: string;
  initialStorage?: Record<string, string>;
}) {
  const store = new Map<string, string>(Object.entries(options.initialStorage || {}));
  let orientationRequestCalls = 0;
  let motionRequestCalls = 0;

  let currentPermState: 'granted' | 'denied' | 'prompt' =
    options.permissionState === 'granted' ||
    options.permissionState === 'denied' ||
    options.permissionState === 'prompt'
      ? options.permissionState
      : 'prompt';

  const permStatusHandles: Array<any> = [];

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
      options.userAgent ||
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
  };

  if (options.permissionState !== 'missing') {
    navigatorMock.permissions = {
      query: async () => {
        if (options.permissionState === 'throw') {
          throw new TypeError('Sensor permission name not supported');
        }
        const handle: any = {
          get state() {
            return currentPermState;
          },
          onchange: null as null | (() => void),
        };
        permStatusHandles.push(handle);
        return handle;
      },
    };
  }

  class MockDeviceOrientationEvent {}
  class MockDeviceMotionEvent {}

  if (options.hasIosRequestPermission) {
    (MockDeviceOrientationEvent as any).requestPermission = () => {
      orientationRequestCalls++;
      if (options.iosPermissionResult === 'throw_gesture') {
        const err = new Error('NotAllowedError: Requires user gesture');
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      }
      return Promise.resolve(options.iosPermissionResult || 'granted');
    };
    (MockDeviceMotionEvent as any).requestPermission = () => {
      motionRequestCalls++;
      if (options.iosPermissionResult === 'throw_gesture') {
        const err = new Error('NotAllowedError: Requires user gesture');
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      }
      return Promise.resolve(options.iosPermissionResult || 'granted');
    };
  }

  const documentMock: any = {
    cookie: '',
    visibilityState: 'visible',
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const windowMock: any = {
    navigator: navigatorMock,
    localStorage: localStorageMock,
    DeviceOrientationEvent: MockDeviceOrientationEvent,
    DeviceMotionEvent: MockDeviceMotionEvent,
    ondeviceorientation: null,
    matchMedia: () => ({ matches: false }),
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'window', { value: windowMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: documentMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: navigatorMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'DeviceOrientationEvent', {
    value: MockDeviceOrientationEvent,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'DeviceMotionEvent', {
    value: MockDeviceMotionEvent,
    configurable: true,
    writable: true,
  });

  return {
    store,
    getCalls: () => ({ orientationRequestCalls, motionRequestCalls }),
    setPermissionState: (next: 'granted' | 'denied' | 'prompt') => {
      currentPermState = next;
      for (const handle of permStatusHandles) {
        if (typeof handle.onchange === 'function') {
          handle.onchange();
        }
      }
    },
    setIosPermissionResult: (next: 'granted' | 'denied' | 'throw_gesture') => {
      options.iosPermissionResult = next;
    },
  };
}

let importCounter = 0;
async function loadFreshMotionService() {
  importCounter++;
  const mod = await import(`./motionPermissionService.ts?t=${importCounter}`);
  return mod.motionPermissionService;
}

test('Motion Service Runtime: iOS 13+ passive initialize never prompts; explicit gesture prompts once, persists grant, and never re-prompts', async () => {
  const env = createMockMotionBrowserEnv({
    permissionState: 'missing',
    hasIosRequestPermission: true,
    iosPermissionResult: 'granted',
  });
  const service = await loadFreshMotionService();

  const bootState = await service.initialize();
  assert.equal(bootState, 'unsupported');
  assert.equal(env.getCalls().orientationRequestCalls, 0);
  assert.equal(env.getCalls().motionRequestCalls, 0);

  // Passive non-gesture mount waits cleanly instead of prompting
  const passiveAction = service.evaluateRequestSync({
    isMotionNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(passiveAction, 'noop_waiting_for_need');
  assert.equal(env.getCalls().orientationRequestCalls, 0);

  // First explicit user tap -> calls iOS requestPermission() synchronously ONCE
  const granted1 = await service.requestPermissionFromGesture({ isExplicitUserAction: true });
  assert.equal(granted1, true);
  assert.equal(env.getCalls().orientationRequestCalls, 1);
  assert.equal(env.getCalls().motionRequestCalls, 1);
  assert.equal(service.getSnapshot().status, 'granted');
  assert.ok(env.store.get(MOTION_PERMISSION_STORAGE_KEY));

  // Subsequent explicit tap / tab revisit -> resolves true silently with ZERO extra requestPermission() calls
  const granted2 = await service.requestPermissionFromGesture({ isExplicitUserAction: true });
  assert.equal(granted2, true);
  assert.equal(env.getCalls().orientationRequestCalls, 1);
  assert.equal(env.getCalls().motionRequestCalls, 1);
});

test('Motion Service Runtime: iOS 13+ denial clears stale localStorage, opens friendly guidance, and never spams requestPermission()', async () => {
  const env = createMockMotionBrowserEnv({
    permissionState: 'missing',
    hasIosRequestPermission: true,
    iosPermissionResult: 'denied',
    initialStorage: {
      [MOTION_PERMISSION_STORAGE_KEY]: JSON.stringify({
        version: 1,
        granted: true,
        grantedAt: Date.now() - 60000,
        installId: 'stale-ios-install',
      }),
      [LEGACY_MOTION_GRANTED_KEY]: 'true',
      [LEGACY_COMPASS_HANDLED_KEY]: 'true',
    },
  });
  const service = await loadFreshMotionService();
  await service.initialize();

  const granted1 = await service.requestPermissionFromGesture({ isExplicitUserAction: true });
  assert.equal(granted1, false);
  assert.equal(env.getCalls().orientationRequestCalls, 1);
  assert.equal(service.getSnapshot().status, 'denied');
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, true);
  // Rule 9: stale localStorage immediately purged on real denial
  assert.equal(env.store.get(MOTION_PERMISSION_STORAGE_KEY), undefined);
  assert.equal(env.store.get(LEGACY_MOTION_GRANTED_KEY), undefined);

  // User dismisses guidance and taps compass again -> shows guidance again WITHOUT spamming requestPermission()
  service.dismissDeniedGuidance();
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, false);

  const granted2 = await service.requestPermissionFromGesture({ isExplicitUserAction: true });
  assert.equal(granted2, false);
  assert.equal(env.getCalls().orientationRequestCalls, 1);
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, true);
});

test('Motion Service Runtime: Android/Chrome Permissions API "denied" purges stale localStorage, shows guidance, and recovers automatically via onchange', async () => {
  const env = createMockMotionBrowserEnv({
    permissionState: 'denied',
    hasIosRequestPermission: false,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
    initialStorage: {
      [MOTION_PERMISSION_STORAGE_KEY]: JSON.stringify({
        version: 1,
        granted: true,
        grantedAt: Date.now() - 60000,
        installId: 'stale-android',
      }),
      [LEGACY_MOTION_GRANTED_KEY]: 'true',
    },
  });
  const service = await loadFreshMotionService();

  const state = await service.initialize();
  assert.equal(state, 'denied');
  assert.equal(env.store.get(MOTION_PERMISSION_STORAGE_KEY), undefined);
  assert.equal(env.store.get(LEGACY_MOTION_GRANTED_KEY), undefined);

  // Compass tapped while denied -> opens guidance without throwing/spamming
  const granted = await service.requestPermissionFromGesture({ isExplicitUserAction: true });
  assert.equal(granted, false);
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, true);
  assert.equal(service.getSnapshot().guidance.platform, 'android-chrome');

  // User taps "Verificar novamente" while still blocked -> inline retry message
  const retryResult = await service.verifyPermissionAfterSettings();
  assert.equal(retryResult, 'denied');
  assert.ok(service.getSnapshot().retryCheckMessage);

  // User re-enables sensors in browser site settings -> live onchange recovers cleanly!
  let recoveredCount = 0;
  service.onGrantRecovered(() => {
    recoveredCount++;
  });
  env.setPermissionState('granted');
  assert.equal(service.getSnapshot().status, 'granted');
  assert.equal(service.getSnapshot().isDeniedGuidanceOpen, false);
  assert.ok(env.store.get(MOTION_PERMISSION_STORAGE_KEY));
  assert.equal(recoveredCount, 1);
});

test('Motion Service Runtime: PWA reinstall (empty localStorage) with retained browser "granted" silently syncs and starts without prompting', async () => {
  const env = createMockMotionBrowserEnv({
    permissionState: 'granted',
    hasIosRequestPermission: false,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
    initialStorage: {},
  });
  const service = await loadFreshMotionService();

  const state = await service.initialize();
  assert.equal(state, 'granted');
  assert.ok(env.store.get(MOTION_PERMISSION_STORAGE_KEY));

  const action = service.evaluateRequestSync({
    isMotionNeededNow: true,
    isExplicitUserAction: false,
    isPassiveInit: true,
  });
  assert.equal(action, 'start_silent');
});

test('Motion Service Runtime: Non-iOS browser without Permissions API attaches silently when needed without prompting', async () => {
  createMockMotionBrowserEnv({
    permissionState: 'missing',
    hasIosRequestPermission: false,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
  });
  const service = await loadFreshMotionService();

  const state = await service.initialize();
  assert.equal(state, 'unsupported');
  assert.equal(service.getSnapshot().status, 'granted');

  const action = service.evaluateRequestSync({
    isMotionNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(action, 'start_silent');
});
