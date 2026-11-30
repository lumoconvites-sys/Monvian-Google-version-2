import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideMotionRequestAction,
  detectMotionPlatformGuidance,
  parseLocalMotionGrantRecord,
  resolveMotionBrowserTruth,
  serializeLocalMotionGrantRecord,
  type LocalMotionGrantRecord,
} from './motionPermissionPolicy';

const makeMotionRecord = (granted = true): LocalMotionGrantRecord => ({
  version: 1,
  granted,
  grantedAt: 1730000000000,
  installId: 'install-motion-1',
});

test('Rule 1 & 2: Passive boot never prompts; first needed explicit gesture on iOS prompts once', () => {
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: false,
      isMotionNeededNow: false,
      isExplicitUserAction: false,
      isPassiveInit: true,
    }),
    'noop_waiting_for_need'
  );

  // Passive non-gesture mount on iOS waits cleanly for a real user gesture
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: false,
      isMotionNeededNow: true,
      isExplicitUserAction: false,
    }),
    'noop_waiting_for_need'
  );

  // Explicit user tap on iOS triggers single prompt
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: false,
      isMotionNeededNow: true,
      isExplicitUserAction: true,
    }),
    'prompt_once'
  );
});

test('Rule 3: Granted permission (or Android/Chrome implicit grant) activates sensors silently without prompting', () => {
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: false,
      browserState: 'granted',
      localRecord: makeMotionRecord(true),
      hasPromptedInSession: false,
      isMotionNeededNow: true,
      isExplicitUserAction: false,
    }),
    'start_silent'
  );

  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: true,
      browserState: 'unsupported',
      localRecord: makeMotionRecord(true),
      hasPromptedInSession: true,
      isMotionNeededNow: true,
      isExplicitUserAction: false,
      sessionConfirmedGranted: true,
    }),
    'start_silent'
  );
});

test('Rule 5: Denied state never prompts repeatedly and shows friendly guidance when needed', () => {
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: false,
      browserState: 'denied',
      localRecord: makeMotionRecord(true),
      hasPromptedInSession: true,
      isMotionNeededNow: false,
      isExplicitUserAction: false,
      isPassiveInit: true,
    }),
    'noop_waiting_for_need'
  );

  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: false,
      browserState: 'denied',
      localRecord: makeMotionRecord(true),
      hasPromptedInSession: true,
      isMotionNeededNow: true,
      isExplicitUserAction: true,
    }),
    'show_denied_guidance'
  );

  // iOS confirmed denied in current session
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: true,
      browserState: 'unsupported',
      localRecord: null,
      hasPromptedInSession: true,
      isMotionNeededNow: true,
      isExplicitUserAction: true,
      sessionConfirmedDenied: true,
    }),
    'show_denied_guidance'
  );
});

test('Rule 6: Never re-prompts on re-renders or tab switches after already prompted in session', () => {
  assert.equal(
    decideMotionRequestAction({
      isMotionSupported: true,
      requiresExplicitGestureApi: false,
      browserState: 'prompt',
      localRecord: null,
      hasPromptedInSession: true,
      isMotionNeededNow: true,
      isExplicitUserAction: false,
    }),
    'noop_already_prompted'
  );
});

test('Rule 9: localStorage never overrides browser "denied" or "prompt"', () => {
  const stale = makeMotionRecord(true);

  const deniedTruth = resolveMotionBrowserTruth('denied', stale, false);
  assert.equal(deniedTruth.effectiveStatus, 'denied');
  assert.equal(deniedTruth.shouldClearLocalGrant, true);
  assert.equal(deniedTruth.shouldAutoStartSilently, false);

  const promptTruth = resolveMotionBrowserTruth('prompt', stale, false);
  assert.equal(promptTruth.effectiveStatus, 'prompt');
  assert.equal(promptTruth.shouldClearLocalGrant, true);
  assert.equal(promptTruth.isFirstAccessFlow, true);
});

test('Rule 10: PWA uninstall/reinstall (empty localStorage) seamlessly adopts retained browser grant', () => {
  const retained = resolveMotionBrowserTruth('granted', null, false);
  assert.equal(retained.effectiveStatus, 'granted');
  assert.equal(retained.shouldAutoStartSilently, true);
  assert.equal(retained.shouldPersistLocalGrant, true);
  assert.equal(retained.isFirstAccessFlow, true);
});

test('Local motion record serialization & corrupted JSON resilience', () => {
  const rec = makeMotionRecord(true);
  assert.deepEqual(parseLocalMotionGrantRecord(serializeLocalMotionGrantRecord(rec)), rec);
  assert.equal(parseLocalMotionGrantRecord(null), null);
  assert.equal(parseLocalMotionGrantRecord('{bad'), null);
});

test('Platform guidance covers iOS PWA, iOS Safari, Android Chrome, Desktop Safari, and Desktop Generic', () => {
  assert.equal(
    detectMotionPlatformGuidance('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', true)
      .platform,
    'ios-pwa'
  );
  assert.equal(
    detectMotionPlatformGuidance(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1',
      false
    ).platform,
    'ios-safari'
  );
  assert.equal(
    detectMotionPlatformGuidance('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/124.0', false)
      .platform,
    'android-chrome'
  );
  assert.equal(
    detectMotionPlatformGuidance(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) Version/17.4 Safari/605.1.15',
      false
    ).platform,
    'desktop-safari'
  );
  assert.equal(
    detectMotionPlatformGuidance('Mozilla/5.0 (Windows NT 10.0) Chrome/125.0', false).platform,
    'desktop-generic'
  );
});
