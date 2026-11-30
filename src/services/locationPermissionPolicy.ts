/**
 * locationPermissionPolicy.ts
 * Pure, deterministic state-machine and policy engine for persistent PWA geolocation permissions.
 *
 * Enforces all 10 rules:
 * 1. Uses Geolocation API + Permissions API to inspect real browser permission state.
 * 2. Prompts only when state is 'prompt' and location is actually needed.
 * 3. Automatically acquires location silently when state is 'granted'.
 * 4. Records verified grant in localStorage as a startup/UX hint only.
 * 5. Never spams prompts when 'denied'; provides friendly platform-specific guidance.
 * 6. Never re-prompts on re-renders, route/tab switches, or app reopens.
 * 7. Centralized decision logic consumed by a single global service & React hook.
 * 8. Compatible with Chrome, Android, Safari, and iOS (including missing Permissions API).
 * 9. Never treats localStorage as proof — always respects real browser state.
 * 10. Handles PWA uninstall/reinstall cleanly without assuming browser grant was wiped.
 */

export type BrowserPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export type LocationPermissionStatus =
  | 'idle'
  | 'checking'
  | 'prompt'
  | 'locating'
  | 'granted'
  | 'denied'
  | 'unsupported';

export interface LocalLocationGrantRecord {
  version: 1;
  granted: boolean;
  grantedAt: number;
  installId: string;
}

export type LocationPlatform =
  | 'ios-pwa'
  | 'ios-safari'
  | 'android-chrome'
  | 'desktop-safari'
  | 'desktop-generic';

export interface DeniedLocationGuidance {
  platform: LocationPlatform;
  title: string;
  subtitle: string;
  steps: string[];
  note: string;
}

export interface BrowserTruthResolution {
  effectiveStatus: 'granted' | 'denied' | 'prompt' | 'unknown';
  shouldAutoFetchSilently: boolean;
  shouldPersistLocalGrant: boolean;
  shouldClearLocalGrant: boolean;
  isFirstAccessFlow: boolean;
}

export type LocationRequestAction =
  | 'fetch_silent'
  | 'prompt_once'
  | 'show_denied_guidance'
  | 'noop_already_prompted'
  | 'noop_waiting_for_need'
  | 'unsupported';

export interface LocationActionDecisionParams {
  isGeolocationSupported: boolean;
  browserState: BrowserPermissionState;
  localRecord: LocalLocationGrantRecord | null;
  hasPromptedInSession: boolean;
  /** True when the user is actively using a feature that requires location (e.g., Map, Route, My Location button) */
  isLocationNeededNow: boolean;
  /** True when triggered directly by a deliberate user tap (e.g., "Minha localização", "Ativar localização") */
  isExplicitUserAction: boolean;
  /** True when the app is merely initializing in the background (boot / mount) */
  isPassiveInit?: boolean;
  /** True if browser already returned PERMISSION_DENIED during this session */
  sessionConfirmedDenied?: boolean;
  /** True if browser already returned a real GPS fix during this session */
  sessionConfirmedGranted?: boolean;
}

export const LOCATION_PERMISSION_STORAGE_KEY = 'monvian_pwa_geo_permission_v1';
export const LEGACY_LOCATION_GRANTED_KEY = 'monvian_location_permission_granted';
export const LEGACY_LOCATION_PREF_KEY = 'monvian_location_perm';

/**
 * Safely parses a stored LocalLocationGrantRecord from localStorage string.
 * Returns null if missing, corrupted, or not version 1.
 */
export function parseLocalGrantRecord(raw: string | null | undefined): LocalLocationGrantRecord | null {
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

/**
 * Serializes a LocalLocationGrantRecord for storage.
 */
export function serializeLocalGrantRecord(record: LocalLocationGrantRecord): string {
  return JSON.stringify(record);
}

/**
 * Reconciles the browser's real Permissions API state with the localStorage hint.
 *
 * CRITICAL (Rule 9): localStorage is NEVER treated as proof when the browser reports
 * 'denied' or 'prompt'. Browser truth always wins.
 *
 * CRITICAL (Rule 10): If localStorage is empty (e.g., fresh install or PWA reinstall),
 * isFirstAccessFlow is true, yet if the browser still reports 'granted', we silently
 * adopt 'granted' and re-record the local hint instead of assuming permission was lost.
 */
export function resolveBrowserPermissionTruth(
  browserState: BrowserPermissionState,
  localRecord: LocalLocationGrantRecord | null
): BrowserTruthResolution {
  const hasLocalGrant = Boolean(localRecord?.granted);
  const isFirstAccessFlow = !hasLocalGrant;

  if (browserState === 'granted') {
    return {
      effectiveStatus: 'granted',
      shouldAutoFetchSilently: true,
      shouldPersistLocalGrant: !hasLocalGrant,
      shouldClearLocalGrant: false,
      isFirstAccessFlow,
    };
  }

  if (browserState === 'denied') {
    return {
      effectiveStatus: 'denied',
      shouldAutoFetchSilently: false,
      shouldPersistLocalGrant: false,
      shouldClearLocalGrant: hasLocalGrant,
      isFirstAccessFlow,
    };
  }

  if (browserState === 'prompt') {
    return {
      effectiveStatus: 'prompt',
      shouldAutoFetchSilently: false,
      shouldPersistLocalGrant: false,
      shouldClearLocalGrant: hasLocalGrant,
      isFirstAccessFlow: true,
    };
  }

  // browserState === 'unsupported' (e.g., older Safari / iOS WebKit without Permissions API)
  // Do not assume denied; use local hint ONLY to decide whether silent background fetch is safe,
  // still deferring to actual getCurrentPosition() error code 1 if OS revoked permission.
  return {
    effectiveStatus: hasLocalGrant ? 'granted' : 'unknown',
    shouldAutoFetchSilently: hasLocalGrant,
    shouldPersistLocalGrant: false,
    shouldClearLocalGrant: false,
    isFirstAccessFlow,
  };
}

/**
 * Core decision function determining what the centralized location manager should do
 * at any lifecycle moment (boot, entering map, tab switch, re-render, explicit tap).
 */
export function decideLocationRequestAction(
  params: LocationActionDecisionParams
): LocationRequestAction {
  const {
    isGeolocationSupported,
    browserState,
    localRecord,
    hasPromptedInSession,
    isLocationNeededNow,
    isExplicitUserAction,
    isPassiveInit = false,
    sessionConfirmedDenied = false,
    sessionConfirmedGranted = false,
  } = params;

  if (!isGeolocationSupported) {
    return 'unsupported';
  }

  // 1. Explicit real browser 'denied' (or confirmed PERMISSION_DENIED in this session when Permissions API is unavailable)
  if (
    browserState === 'denied' ||
    (browserState === 'unsupported' && sessionConfirmedDenied)
  ) {
    if (isPassiveInit) {
      return 'noop_waiting_for_need';
    }
    return isLocationNeededNow || isExplicitUserAction
      ? 'show_denied_guidance'
      : 'noop_waiting_for_need';
  }

  // 2. Real browser 'granted' (or confirmed fix in this session when Permissions API is unavailable)
  if (
    browserState === 'granted' ||
    (browserState === 'unsupported' && sessionConfirmedGranted)
  ) {
    // Always fetch silently without ever showing a permission dialog (Rule 3 & Rule 10)
    return 'fetch_silent';
  }

  // 3. Browser explicitly says 'prompt'
  if (browserState === 'prompt') {
    // Never prompt during passive boot / screens that do not need location (Rule 2 & Rule 6)
    if (isPassiveInit || !isLocationNeededNow) {
      return 'noop_waiting_for_need';
    }

    // If we already prompted in this session and this isn't a deliberate retry tap, do NOT spam (Rule 6)
    if (hasPromptedInSession && !isExplicitUserAction) {
      return 'noop_already_prompted';
    }

    return 'prompt_once';
  }

  // 4. Permissions API unsupported (Safari / iOS WebKit fallback - Rule 8)
  const hasLocalGrant = Boolean(localRecord?.granted);

  if (hasLocalGrant) {
    // Previously verified grant on this install: safe to fetch silently when needed or on init
    // (If OS actually revoked it, getCurrentPosition returns code 1 and clears localStorage immediately - Rule 9)
    return isLocationNeededNow || isExplicitUserAction
      ? 'fetch_silent'
      : 'noop_waiting_for_need';
  }

  // Fresh access or PWA reinstall on Safari/iOS without Permissions API (Rule 10):
  // Never prompt on passive boot; request once when location is actually needed.
  if (isPassiveInit || !isLocationNeededNow) {
    return 'noop_waiting_for_need';
  }

  if (hasPromptedInSession && !isExplicitUserAction) {
    return 'noop_already_prompted';
  }

  return 'prompt_once';
}

/**
 * Detects platform and returns friendly, actionable Portuguese instructions for re-enabling
 * denied location permissions without spamming browser prompts (Rule 5 & Rule 8).
 */
export function detectPlatformGuidance(
  userAgent: string = '',
  isStandalonePwa: boolean = false
): DeniedLocationGuidance {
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
      title: 'Localização desativada no iPhone',
      subtitle:
        'Para mostrar sua posição no mapa e calcular rotas em tempo real, ative a localização nos ajustes do iOS.',
      steps: [
        'Abra o app Ajustes do seu iPhone.',
        'Toque em Privacidade e Segurança > Serviços de Localização.',
        'Selecione Sites do Safari e escolha "Durante o Uso do App".',
        'Volte ao Monvian e toque em "Verificar novamente".',
      ],
      note: 'Você pode continuar explorando os pontos turísticos e roteiros normalmente mesmo sem localização.',
    };
  }

  if (isIOS) {
    return {
      platform: 'ios-safari',
      title: 'Permissão de localização bloqueada',
      subtitle:
        'A localização foi negada no Safari. Ative nas configurações para ver sua posição ao vivo no mapa.',
      steps: [
        'Toque no ícone "AA" ou de ajustes na barra de endereço do Safari.',
        'Abra "Ajustes do Site" > "Localização" e selecione "Permitir".',
        'Se continuar bloqueado, verifique Ajustes do iPhone > Privacidade > Serviços de Localização > Sites do Safari.',
      ],
      note: 'Depois de alterar, toque em "Verificar novamente" para atualizar sua posição.',
    };
  }

  if (isAndroid) {
    return {
      platform: 'android-chrome',
      title: 'Localização bloqueada no navegador',
      subtitle:
        'Para acompanhar sua posição no mapa e traçar rotas automaticamente, permita o acesso à localização.',
      steps: [
        'Toque no ícone de cadeado ou ajustes ao lado do endereço do site (ou menu ⋮ > Informações do app).',
        'Abra "Permissões" > "Localização".',
        'Selecione "Permitir" e volte para o aplicativo.',
      ],
      note: 'Assim que permitir, o mapa reconhecerá sua localização automaticamente.',
    };
  }

  if (isSafariDesktop) {
    return {
      platform: 'desktop-safari',
      title: 'Localização desativada no Safari',
      subtitle:
        'Para usar sua localização atual no mapa, libere o acesso nas preferências do Safari.',
      steps: [
        'Na barra superior do Mac, clique em Safari > Ajustes para este Site.',
        'Em "Localização", altere para "Permitir".',
        'Toque em "Verificar novamente" ou recarregue a página.',
      ],
      note: 'Você ainda pode navegar pelo mapa e roteiros normalmente sem compartilhar sua localização.',
    };
  }

  return {
    platform: 'desktop-generic',
    title: 'Permissão de localização bloqueada',
    subtitle:
      'O navegador bloqueou o acesso à sua localização. Libere nas configurações do site para ativar o GPS no mapa.',
    steps: [
      'Clique no ícone de ajustes ou cadeado na barra de endereço do navegador.',
      'Encontre a opção "Localização" e altere para "Permitir".',
      'Volte aqui e clique em "Verificar novamente".',
    ],
    note: 'Você pode continuar usando o mapa e os roteiros normalmente mesmo com a localização desativada.',
  };
}
