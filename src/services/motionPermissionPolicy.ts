/**
 * motionPermissionPolicy.ts
 * Pure, deterministic state-machine and policy engine for persistent PWA motion & orientation sensor permissions.
 *
 * Mirrors all 10 geolocation rules for Motion & Orientation sensors:
 * 1. Inspects real browser state via Permissions API (accelerometer/gyroscope/magnetometer)
 *    and iOS DeviceOrientationEvent / DeviceMotionEvent requestPermission capability.
 * 2. Prompts only on the first access where motion/compass is actually needed.
 * 3. Automatically activates sensors silently when already granted (or when browser grants implicitly).
 * 4. Persists verified grant record in localStorage strictly as an initialization hint.
 * 5. Never spams prompts when 'denied'; provides friendly platform-specific guidance.
 * 6. Never re-prompts on re-renders, component updates, tab switches, or app reopens.
 * 7. Centralized decision logic consumed by a single global service & React hook.
 * 8. Compatible with Chrome, Android, Safari, and iOS (including missing Permissions API and iOS 13+ gesture API).
 * 9. Never treats localStorage as proof — real browser state always wins.
 * 10. Handles PWA uninstall/reinstall cleanly without assuming browser/OS permission was erased.
 */

export type MotionBrowserPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export type MotionPermissionStatus =
  | 'idle'
  | 'checking'
  | 'prompt'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unsupported';

export interface LocalMotionGrantRecord {
  version: 1;
  granted: boolean;
  grantedAt: number;
  installId: string;
}

export type MotionPlatform =
  | 'ios-pwa'
  | 'ios-safari'
  | 'android-chrome'
  | 'desktop-safari'
  | 'desktop-generic';

export interface DeniedMotionGuidance {
  platform: MotionPlatform;
  title: string;
  subtitle: string;
  steps: string[];
  note: string;
}

export interface MotionBrowserTruthResolution {
  effectiveStatus: 'granted' | 'denied' | 'prompt' | 'unknown';
  shouldAutoStartSilently: boolean;
  shouldPersistLocalGrant: boolean;
  shouldClearLocalGrant: boolean;
  isFirstAccessFlow: boolean;
}

export type MotionRequestAction =
  | 'start_silent'
  | 'prompt_once'
  | 'show_denied_guidance'
  | 'noop_already_prompted'
  | 'noop_waiting_for_need'
  | 'unsupported';

export interface MotionActionDecisionParams {
  isMotionSupported: boolean;
  /** True on iOS 13+ Safari / WebKit where DeviceOrientationEvent.requestPermission() exists */
  requiresExplicitGestureApi: boolean;
  browserState: MotionBrowserPermissionState;
  localRecord: LocalMotionGrantRecord | null;
  hasPromptedInSession: boolean;
  isMotionNeededNow: boolean;
  isExplicitUserAction: boolean;
  isPassiveInit?: boolean;
  sessionConfirmedDenied?: boolean;
  sessionConfirmedGranted?: boolean;
}

export const MOTION_PERMISSION_STORAGE_KEY = 'monvian_pwa_motion_permission_v1';
export const LEGACY_MOTION_GRANTED_KEY = 'monvian_motion_permission_granted';
export const LEGACY_COMPASS_HANDLED_KEY = 'monvian_compass_permission_handled';

export function parseLocalMotionGrantRecord(
  raw: string | null | undefined
): LocalMotionGrantRecord | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.granted === 'boolean' &&
      typeof parsed.grantedAt === 'number' &&
      Number.isFinite(parsed.grantedAt) &&
      typeof parsed.installId === 'string' &&
      parsed.installId.length > 0
    ) {
      return {
        version: 1,
        granted: parsed.granted,
        grantedAt: parsed.grantedAt,
        installId: parsed.installId,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function serializeLocalMotionGrantRecord(record: LocalMotionGrantRecord): string {
  return JSON.stringify(record);
}

/**
 * Reconciles real browser permission state with the localStorage hint.
 * Rule 9: localStorage NEVER overrides browser 'denied' or 'prompt'.
 * Rule 10: Fresh install (empty localStorage) seamlessly adopts browser 'granted'.
 */
export function resolveMotionBrowserTruth(
  browserState: MotionBrowserPermissionState,
  localRecord: LocalMotionGrantRecord | null,
  requiresExplicitGestureApi: boolean
): MotionBrowserTruthResolution {
  const hasLocalGrant = Boolean(localRecord?.granted);
  const isFirstAccessFlow = !hasLocalGrant;

  if (browserState === 'granted') {
    return {
      effectiveStatus: 'granted',
      shouldAutoStartSilently: !requiresExplicitGestureApi,
      shouldPersistLocalGrant: !hasLocalGrant,
      shouldClearLocalGrant: false,
      isFirstAccessFlow,
    };
  }

  if (browserState === 'denied') {
    return {
      effectiveStatus: 'denied',
      shouldAutoStartSilently: false,
      shouldPersistLocalGrant: false,
      shouldClearLocalGrant: hasLocalGrant,
      isFirstAccessFlow,
    };
  }

  if (browserState === 'prompt') {
    return {
      effectiveStatus: 'prompt',
      shouldAutoStartSilently: false,
      shouldPersistLocalGrant: false,
      shouldClearLocalGrant: hasLocalGrant,
      isFirstAccessFlow: true,
    };
  }

  // browserState === 'unsupported' (Permissions API does not expose motion sensors, e.g., iOS Safari / older browsers)
  if (!requiresExplicitGestureApi) {
    // On Android/Chrome/Desktop where DeviceOrientationEvent.requestPermission does not exist
    // and Permissions API didn't report 'denied', sensors can be attached silently when needed.
    return {
      effectiveStatus: 'granted',
      shouldAutoStartSilently: true,
      shouldPersistLocalGrant: false,
      shouldClearLocalGrant: false,
      isFirstAccessFlow,
    };
  }

  // On iOS 13+ Safari / PWA: DeviceOrientationEvent.requestPermission() is required.
  return {
    effectiveStatus: 'unknown',
    shouldAutoStartSilently: false,
    shouldPersistLocalGrant: false,
    shouldClearLocalGrant: false,
    isFirstAccessFlow,
  };
}

/**
 * Decides the exact action for the centralized motion & orientation sensor manager.
 */
export function decideMotionRequestAction(
  params: MotionActionDecisionParams
): MotionRequestAction {
  const {
    isMotionSupported,
    requiresExplicitGestureApi,
    browserState,
    localRecord,
    hasPromptedInSession,
    isMotionNeededNow,
    isExplicitUserAction,
    isPassiveInit = false,
    sessionConfirmedDenied = false,
    sessionConfirmedGranted = false,
  } = params;

  if (!isMotionSupported) {
    return 'unsupported';
  }

  // 1. Real browser 'denied' (or confirmed denied during this session)
  if (
    browserState === 'denied' ||
    (browserState === 'unsupported' && sessionConfirmedDenied)
  ) {
    if (isPassiveInit) {
      return 'noop_waiting_for_need';
    }
    return isMotionNeededNow || isExplicitUserAction
      ? 'show_denied_guidance'
      : 'noop_waiting_for_need';
  }

  // 2. Confirmed granted in this session (or browser Permissions API reports 'granted' on non-iOS)
  if (
    sessionConfirmedGranted ||
    (browserState === 'granted' && !requiresExplicitGestureApi)
  ) {
    return isMotionNeededNow || isExplicitUserAction
      ? 'start_silent'
      : 'noop_waiting_for_need';
  }

  // 3. Non-iOS device where no explicit gesture prompt API exists and Permissions API is unsupported
  if (!requiresExplicitGestureApi && browserState === 'unsupported') {
    return isMotionNeededNow || isExplicitUserAction
      ? 'start_silent'
      : 'noop_waiting_for_need';
  }

  // 4. Browser explicitly says 'prompt' OR iOS 13+ requires DeviceOrientationEvent.requestPermission()
  if (isPassiveInit || !isMotionNeededNow) {
    return 'noop_waiting_for_need';
  }

  // On iOS 13+, requestPermission() MUST run inside an explicit user gesture; if we are in a
  // passive non-gesture mount, wait for a real user tap instead of calling requestPermission() blindly.
  if (requiresExplicitGestureApi && !isExplicitUserAction) {
    // If already prompted this session, never re-prompt
    if (hasPromptedInSession) {
      return 'noop_already_prompted';
    }
    return 'noop_waiting_for_need';
  }

  // If user already saw the prompt in this session and this isn't a deliberate retry tap, never spam
  if (hasPromptedInSession && !isExplicitUserAction) {
    return 'noop_already_prompted';
  }

  // Even on iOS with a previous localStorage grant (e.g., returning user after reopening PWA),
  // if this is an explicit user gesture and session hasn't confirmed yet, iOS allows one
  // clean requestPermission() call (which iOS resolves silently if still allowed for the session,
  // or prompts once if OS requires re-confirmation).
  void localRecord;
  return 'prompt_once';
}

/**
 * Returns friendly, platform-specific Portuguese instructions when Motion & Orientation sensors are blocked.
 */
export function detectMotionPlatformGuidance(
  userAgent: string = '',
  isStandalonePwa: boolean = false
): DeniedMotionGuidance {
  const ua = String(userAgent || '').toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && ua.includes('mobile'));
  const isAndroid = ua.includes('android');
  const isSafariDesktop =
    !isIOS &&
    !isAndroid &&
    ua.includes('safari') &&
    !ua.includes('chrome') &&
    !ua.includes('chromium') &&
    !ua.includes('edg');

  if (isIOS && isStandalonePwa) {
    return {
      platform: 'ios-pwa',
      title: 'Sensores de movimento desativados',
      subtitle:
        'A permissão de movimento e orientação foi negada. Ela permite alinhar a bússola do mapa conforme você gira o iPhone.',
      steps: [
        'Feche completamente o aplicativo Monvian no seletor de apps e abra novamente para redefinir o aviso do iOS.',
        'Se continuar bloqueado, acesse Ajustes do iPhone > Safari > Avançado > Dados dos Sites e verifique as permissões do site.',
        'Ao reabrir, toque no botão da bússola no mapa e selecione "Permitir".',
      ],
      note: 'O mapa e os roteiros continuam funcionando normalmente mesmo sem a bússola de movimento.',
    };
  }

  if (isIOS) {
    return {
      platform: 'ios-safari',
      title: 'Acesso a movimento e orientação bloqueado',
      subtitle:
        'Para girar a direção do mapa conforme você se movimenta, permita o acesso aos sensores de movimento no Safari.',
      steps: [
        'Feche esta aba do Safari e abra o Monvian novamente (o iOS só reapresenta essa permissão em uma nova sessão).',
        'Toque no ícone "AA" ou de ajustes na barra de endereço caso queira revisar os Ajustes do Site.',
        'Depois, toque na bússola no mapa e confirme em "Permitir".',
      ],
      note: 'Você pode continuar explorando o mapa normalmente mesmo sem os sensores de orientação.',
    };
  }

  if (isAndroid) {
    return {
      platform: 'android-chrome',
      title: 'Sensores de movimento bloqueados',
      subtitle:
        'O navegador bloqueou os sensores de movimento e orientação usados pela bússola ao vivo no mapa.',
      steps: [
        'Toque no ícone de cadeado ou ajustes ao lado do endereço do site.',
        'Abra "Permissões" > "Sensores de movimento" (ou "Orientação").',
        'Altere para "Permitir" e volte para o aplicativo.',
      ],
      note: 'Assim que liberar, toque em "Verificar novamente" para ativar a bússola automaticamente.',
    };
  }

  if (isSafariDesktop) {
    return {
      platform: 'desktop-safari',
      title: 'Sensores de movimento indisponíveis',
      subtitle:
        'O acesso aos sensores de movimento e orientação está desativado nas preferências do Safari.',
      steps: [
        'Na barra superior, abra Safari > Ajustes para este Site.',
        'Libere as permissões de movimento/orientação se disponíveis no seu dispositivo.',
        'Toque em "Verificar novamente" ou recarregue a página.',
      ],
      note: 'Em computadores sem bússola física, o mapa usa automaticamente a direção do seu trajeto.',
    };
  }

  return {
    platform: 'desktop-generic',
    title: 'Sensores de movimento bloqueados',
    subtitle:
      'O navegador bloqueou o acesso aos sensores de movimento e orientação usados pela bússola do mapa.',
    steps: [
      'Clique no ícone de ajustes ou cadeado na barra de endereço do navegador.',
      'Localize "Sensores de movimento" e altere para "Permitir".',
      'Volte aqui e clique em "Verificar novamente".',
    ],
    note: 'Você pode continuar usando o mapa e os roteiros normalmente mesmo sem os sensores.',
  };
}
