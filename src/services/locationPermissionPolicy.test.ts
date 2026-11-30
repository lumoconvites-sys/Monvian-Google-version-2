import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideLocationRequestAction,
  detectPlatformGuidance,
  parseLocalGrantRecord,
  resolveBrowserPermissionTruth,
  serializeLocalGrantRecord,
  type LocalLocationGrantRecord,
} from './locationPermissionPolicy';

const makeGrantRecord = (granted = true): LocalLocationGrantRecord => ({
  version: 1,
  granted,
  grantedAt: 1730000000000,
  installId: 'install-abc-123',
});

test('Rule 1 & 2: First access with browser state "prompt" does not prompt on passive init, prompts once when needed', () => {
  const passiveAction = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: null,
    hasPromptedInSession: false,
    isLocationNeededNow: false,
    isExplicitUserAction: false,
    isPassiveInit: true,
  });
  assert.equal(passiveAction, 'noop_waiting_for_need');

  const firstNeededAction = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: null,
    hasPromptedInSession: false,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(firstNeededAction, 'prompt_once');
});

test('Rule 3: When browser state is "granted", silently fetches location without prompting', () => {
  const actionOnBoot = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'granted',
    localRecord: makeGrantRecord(true),
    hasPromptedInSession: false,
    isLocationNeededNow: false,
    isExplicitUserAction: false,
    isPassiveInit: true,
  });
  assert.equal(actionOnBoot, 'fetch_silent');

  const actionOnMap = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'granted',
    localRecord: makeGrantRecord(true),
    hasPromptedInSession: false,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(actionOnMap, 'fetch_silent');
});

test('Rule 5: When browser state is "denied", never prompts repeatedly and shows friendly guidance when needed', () => {
  const passiveDenied = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'denied',
    localRecord: null,
    hasPromptedInSession: true,
    isLocationNeededNow: false,
    isExplicitUserAction: false,
    isPassiveInit: true,
  });
  assert.equal(passiveDenied, 'noop_waiting_for_need');

  const neededDenied = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'denied',
    localRecord: null,
    hasPromptedInSession: true,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(neededDenied, 'show_denied_guidance');

  const explicitTapDenied = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'denied',
    localRecord: makeGrantRecord(true), // even with stale localStorage!
    hasPromptedInSession: true,
    isLocationNeededNow: true,
    isExplicitUserAction: true,
  });
  assert.equal(explicitTapDenied, 'show_denied_guidance');
});

test('Rule 6: Does not re-prompt on re-renders, tab navigation, or component updates after prompting once in session', () => {
  const secondRenderAction = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: null,
    hasPromptedInSession: true,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(secondRenderAction, 'noop_already_prompted');

  // Deliberate explicit button click while still in 'prompt' IS allowed to re-trigger once
  const deliberateButtonTap = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: null,
    hasPromptedInSession: true,
    isLocationNeededNow: true,
    isExplicitUserAction: true,
  });
  assert.equal(deliberateButtonTap, 'prompt_once');
});

test('Rule 8: Safari/iOS compatibility when Permissions API is unavailable ("unsupported")', () => {
  // First access on Safari/iOS: do not prompt on passive init
  assert.equal(
    decideLocationRequestAction({
      isGeolocationSupported: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: false,
      isLocationNeededNow: false,
      isExplicitUserAction: false,
      isPassiveInit: true,
    }),
    'noop_waiting_for_need'
  );

  // When map opens on Safari/iOS first access: prompt once
  assert.equal(
    decideLocationRequestAction({
      isGeolocationSupported: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: false,
      isLocationNeededNow: true,
      isExplicitUserAction: false,
    }),
    'prompt_once'
  );

  // Returning user on Safari/iOS with verified local grant: silent fetch when needed
  assert.equal(
    decideLocationRequestAction({
      isGeolocationSupported: true,
      browserState: 'unsupported',
      localRecord: makeGrantRecord(true),
      hasPromptedInSession: false,
      isLocationNeededNow: true,
      isExplicitUserAction: false,
    }),
    'fetch_silent'
  );

  // If Safari/iOS returned PERMISSION_DENIED during session: show guidance, never spam
  assert.equal(
    decideLocationRequestAction({
      isGeolocationSupported: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: true,
      isLocationNeededNow: true,
      isExplicitUserAction: false,
      sessionConfirmedDenied: true,
    }),
    'show_denied_guidance'
  );
});

test('Rule 9: Never treats localStorage as proof — browser "denied" or "prompt" overrides stale localStorage', () => {
  const staleRecord = makeGrantRecord(true);

  const deniedTruth = resolveBrowserPermissionTruth('denied', staleRecord);
  assert.equal(deniedTruth.effectiveStatus, 'denied');
  assert.equal(deniedTruth.shouldAutoFetchSilently, false);
  assert.equal(deniedTruth.shouldClearLocalGrant, true);

  const promptTruth = resolveBrowserPermissionTruth('prompt', staleRecord);
  assert.equal(promptTruth.effectiveStatus, 'prompt');
  assert.equal(promptTruth.shouldAutoFetchSilently, false);
  assert.equal(promptTruth.shouldClearLocalGrant, true);
  assert.equal(promptTruth.isFirstAccessFlow, true);

  // Even with stale localStorage, browserState 'prompt' must NOT silently auto-fetch on passive init
  const passiveWithStaleLocal = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: staleRecord,
    hasPromptedInSession: false,
    isLocationNeededNow: false,
    isExplicitUserAction: false,
    isPassiveInit: true,
  });
  assert.equal(passiveWithStaleLocal, 'noop_waiting_for_need');
});

test('Rule 10: PWA uninstall/reinstall (empty localStorage) handles both retained and cleared browser grants', () => {
  // Case A: User reinstalled PWA (localStorage wiped), but browser/OS retained 'granted'
  const retainedTruth = resolveBrowserPermissionTruth('granted', null);
  assert.equal(retainedTruth.effectiveStatus, 'granted');
  assert.equal(retainedTruth.shouldAutoFetchSilently, true);
  assert.equal(retainedTruth.shouldPersistLocalGrant, true);
  assert.equal(retainedTruth.isFirstAccessFlow, true);

  const retainedAction = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'granted',
    localRecord: null,
    hasPromptedInSession: false,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(retainedAction, 'fetch_silent');

  // Case B: User reinstalled PWA (localStorage wiped) and browser reset to 'prompt'
  const resetTruth = resolveBrowserPermissionTruth('prompt', null);
  assert.equal(resetTruth.effectiveStatus, 'prompt');
  assert.equal(resetTruth.isFirstAccessFlow, true);

  const resetAction = decideLocationRequestAction({
    isGeolocationSupported: true,
    browserState: 'prompt',
    localRecord: null,
    hasPromptedInSession: false,
    isLocationNeededNow: true,
    isExplicitUserAction: false,
  });
  assert.equal(resetAction, 'prompt_once');
});

test('Local grant record serialization and corrupted JSON safety', () => {
  const original = makeGrantRecord(true);
  const serialized = serializeLocalGrantRecord(original);
  const parsed = parseLocalGrantRecord(serialized);
  assert.deepEqual(parsed, original);

  assert.equal(parseLocalGrantRecord(null), null);
  assert.equal(parseLocalGrantRecord('not-json'), null);
  assert.equal(parseLocalGrantRecord(JSON.stringify({ version: 2, granted: true })), null);
});

test('Platform-specific denied guidance detection covers iOS PWA, iOS Safari, Android Chrome, and Desktop', () => {
  const iosPwa = detectPlatformGuidance(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
    true
  );
  assert.equal(iosPwa.platform, 'ios-pwa');
  assert.ok(iosPwa.steps.length >= 3);

  const iosSafari = detectPlatformGuidance(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    false
  );
  assert.equal(iosSafari.platform, 'ios-safari');

  const android = detectPlatformGuidance(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
    false
  );
  assert.equal(android.platform, 'android-chrome');

  const desktopSafari = detectPlatformGuidance(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
    false
  );
  assert.equal(desktopSafari.platform, 'desktop-safari');

  const desktopChrome = detectPlatformGuidance(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
    false
  );
  assert.equal(desktopChrome.platform, 'desktop-generic');
});
