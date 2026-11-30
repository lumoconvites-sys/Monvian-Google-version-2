/**
 * motionPermissionService.ts
 * Centralized global singleton for intelligent PWA motion & orientation sensor permissions.
 *
 * Mirrors locationPermissionService with full Chrome, Android, Safari, and iOS 13+ support:
 * - Queries Permissions API ('accelerometer' / 'gyroscope' / 'magnetometer') safely when available.
 * - Handles iOS 13+ synchronous user-gesture DeviceOrientationEvent / DeviceMotionEvent requestPermission().
 * - Prompts once only when needed, starts silently when granted, never spams when denied,
 *   always prioritizes real browser state over localStorage, and handles PWA reinstalls cleanly.
 */

import {
  DeniedMotionGuidance,
  LEGACY_COMPASS_HANDLED_KEY,
  LEGACY_MOTION_GRANTED_KEY,
  LocalMotionGrantRecord,
  MOTION_PERMISSION_STORAGE_KEY,
  MotionBrowserPermissionState,
  MotionPermissionStatus,
  MotionRequestAction,
  decideMotionRequestAction,
  detectMotionPlatformGuidance,
  parseLocalMotionGrantRecord,
  resolveMotionBrowserTruth,
  serializeLocalMotionGrantRecord,
} from './motionPermissionPolicy';

export interface MotionPermissionSnapshot {
  status: MotionPermissionStatus;
  browserState: MotionBrowserPermissionState;
  isSupported: boolean;
  requiresExplicitGestureApi: boolean;
  isPermissionsApiSupported: boolean;
  hasLocalGrantRecord: boolean;
  hasPromptedInSession: boolean;
  isFirstAccessFlow: boolean;
  isDeniedGuidanceOpen: boolean;
  retryCheckMessage: string | null;
  isCheckingAfterSettings: boolean;
  guidance: DeniedMotionGuidance;
}

type MotionPermissionListener = (snapshot: MotionPermissionSnapshot) => void;
type MotionCallback = () => void;

const INSTALL_ID_STORAGE_KEY = 'monvian_pwa_install_id_v1';
const SENSOR_PERMISSION_NAMES = ['accelerometer', 'gyroscope', 'magnetometer'] as const;

function detectStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true;
    if ((window.navigator as any)?.standalone === true) return true;
  } catch {}
  return false;
}

function getOrCreateInstallId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    const existing = localStorage.getItem(INSTALL_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pwa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(INSTALL_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `ephemeral-${Date.now()}`;
  }
}

function detectMotionSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'DeviceOrientationEvent' in window ||
    'DeviceMotionEvent' in window ||
    'ondeviceorientation' in window ||
    'ondeviceorientationabsolute' in window
  );
}

function detectExplicitGestureApiRequired(): boolean {
  if (typeof window === 'undefined') return false;
  const orientationReq =
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof (DeviceOrientationEvent as any).requestPermission === 'function';
  const motionReq =
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof (DeviceMotionEvent as any).requestPermission === 'function';
  return orientationReq || motionReq;
}

class MotionPermissionService {
  private listeners = new Set<MotionPermissionListener>();
  private onGrantRecoveredCallbacks = new Set<MotionCallback>();
  private onRevokedCallbacks = new Set<MotionCallback>();

  private initialized = false;
  private permissionStatusHandles: PermissionStatus[] = [];
  private queryInFlight: Promise<MotionBrowserPermissionState> | null = null;
  private promptInFlight: Promise<boolean> | null = null;

  private isSupported: boolean = detectMotionSupport();
  private requiresExplicitGestureApi: boolean = detectExplicitGestureApiRequired();
  private isPermissionsApiSupported: boolean = false;
  private browserState: MotionBrowserPermissionState = 'unsupported';

  private hasPromptedInSession: boolean = false;
  private hasAutoShownGuidanceInSession: boolean = false;
  private sessionConfirmedDenied: boolean = false;
  private sessionConfirmedGranted: boolean = false;

  private status: MotionPermissionStatus = this.isSupported ? 'idle' : 'unsupported';
  private isDeniedGuidanceOpen: boolean = false;
  private retryCheckMessage: string | null = null;
  private isCheckingAfterSettings: boolean = false;
  private guidance: DeniedMotionGuidance = detectMotionPlatformGuidance(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
    detectStandalonePwa()
  );

  private cachedSnapshot: MotionPermissionSnapshot | null = null;

  public readLocalGrantRecord(): LocalMotionGrantRecord | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(MOTION_PERMISSION_STORAGE_KEY);
      return parseLocalMotionGrantRecord(raw);
    } catch {
      return null;
    }
  }

  private writeLocalGrantRecord(): void {
    if (typeof window === 'undefined') return;
    try {
      const record: LocalMotionGrantRecord = {
        version: 1,
        granted: true,
        grantedAt: Date.now(),
        installId: getOrCreateInstallId(),
      };
      localStorage.setItem(
        MOTION_PERMISSION_STORAGE_KEY,
        serializeLocalMotionGrantRecord(record)
      );
      localStorage.setItem(LEGACY_MOTION_GRANTED_KEY, 'true');
      localStorage.setItem(LEGACY_COMPASS_HANDLED_KEY, 'true');
    } catch {}
  }

  private clearLocalGrantRecord(): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(MOTION_PERMISSION_STORAGE_KEY);
      localStorage.removeItem(LEGACY_MOTION_GRANTED_KEY);
      localStorage.removeItem(LEGACY_COMPASS_HANDLED_KEY);
      document.cookie = 'monvian_motion_granted=; Max-Age=0; Path=/; SameSite=Lax';
    } catch {}
  }

  public getSnapshot(): MotionPermissionSnapshot {
    if (!this.cachedSnapshot) {
      const localRecord = this.readLocalGrantRecord();
      this.cachedSnapshot = {
        status: this.status,
        browserState: this.browserState,
        isSupported: this.isSupported,
        requiresExplicitGestureApi: this.requiresExplicitGestureApi,
        isPermissionsApiSupported: this.isPermissionsApiSupported,
        hasLocalGrantRecord: Boolean(localRecord?.granted),
        hasPromptedInSession: this.hasPromptedInSession,
        isFirstAccessFlow: !localRecord?.granted,
        isDeniedGuidanceOpen: this.isDeniedGuidanceOpen,
        retryCheckMessage: this.retryCheckMessage,
        isCheckingAfterSettings: this.isCheckingAfterSettings,
        guidance: this.guidance,
      };
    }
    return this.cachedSnapshot;
  }

  public subscribe(listener: MotionPermissionListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onGrantRecovered(callback: MotionCallback): () => void {
    this.onGrantRecoveredCallbacks.add(callback);
    return () => {
      this.onGrantRecoveredCallbacks.delete(callback);
    };
  }

  public onRevoked(callback: MotionCallback): () => void {
    this.onRevokedCallbacks.add(callback);
    return () => {
      this.onRevokedCallbacks.delete(callback);
    };
  }

  private emit(): void {
    this.cachedSnapshot = null;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /**
   * Passive boot initialization: checks real browser permission state via Permissions API
   * WITHOUT ever prompting on startup.
   */
  public async initialize(): Promise<MotionBrowserPermissionState> {
    if (typeof window === 'undefined') return 'unsupported';

    this.isSupported = detectMotionSupport();
    this.requiresExplicitGestureApi = detectExplicitGestureApiRequired();
    this.guidance = detectMotionPlatformGuidance(
      typeof navigator !== 'undefined' ? navigator.userAgent : '',
      detectStandalonePwa()
    );

    if (!this.isSupported) {
      this.status = 'unsupported';
      this.browserState = 'unsupported';
      this.emit();
      return 'unsupported';
    }

    if (!this.initialized) {
      this.initialized = true;
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.visibilityState === 'visible') {
            void this.queryBrowserPermission({ triggerRecoveryCallbacks: true });
          }
        },
        { passive: true }
      );
    }

    return this.queryBrowserPermission({ triggerRecoveryCallbacks: true });
  }

  /**
   * Queries Permissions API for motion/orientation sensors safely across Chrome, Android,
   * Safari, and iOS (falling back cleanly to 'unsupported' when sensor names are not exposed).
   */
  public async queryBrowserPermission(options?: {
    triggerRecoveryCallbacks?: boolean;
  }): Promise<MotionBrowserPermissionState> {
    if (typeof window === 'undefined' || !this.isSupported) {
      this.browserState = 'unsupported';
      this.isPermissionsApiSupported = false;
      this.status = 'unsupported';
      this.emit();
      return 'unsupported';
    }

    if (this.queryInFlight) {
      return this.queryInFlight;
    }

    this.queryInFlight = (async () => {
      const prevStatus = this.status;

      if (typeof navigator.permissions?.query !== 'function') {
        this.isPermissionsApiSupported = false;
        this.browserState = 'unsupported';
        this.applyUnsupportedPermissionsApiFallback();
        return 'unsupported' as MotionBrowserPermissionState;
      }

      const settledHandles: PermissionStatus[] = [];
      for (const name of SENSOR_PERMISSION_NAMES) {
        try {
          const handle = await navigator.permissions.query({
            name: name as PermissionName,
          });
          settledHandles.push(handle);
        } catch {
          // Many browsers reject one or all sensor names in Permissions API
        }
      }

      if (settledHandles.length === 0) {
        this.isPermissionsApiSupported = false;
        this.browserState = 'unsupported';
        this.applyUnsupportedPermissionsApiFallback();
        return 'unsupported' as MotionBrowserPermissionState;
      }

      this.isPermissionsApiSupported = true;
      this.permissionStatusHandles = settledHandles;

      const aggregate = this.aggregateHandlesState(settledHandles);
      this.applyBrowserPermissionState(aggregate, {
        prevStatus,
        triggerRecoveryCallbacks: Boolean(options?.triggerRecoveryCallbacks),
      });

      for (const handle of settledHandles) {
        handle.onchange = () => {
          const updated = this.aggregateHandlesState(this.permissionStatusHandles);
          this.applyBrowserPermissionState(updated, {
            prevStatus: this.status,
            triggerRecoveryCallbacks: true,
          });
        };
      }

      return aggregate;
    })().finally(() => {
      this.queryInFlight = null;
    });

    return this.queryInFlight;
  }

  private aggregateHandlesState(handles: PermissionStatus[]): MotionBrowserPermissionState {
    if (handles.length === 0) return 'unsupported';
    const states = handles.map((h) => h.state);
    if (states.includes('denied')) return 'denied';
    if (states.includes('granted')) return 'granted';
    if (states.includes('prompt')) return 'prompt';
    return 'unsupported';
  }

  private applyUnsupportedPermissionsApiFallback(): void {
    if (this.sessionConfirmedDenied) {
      this.status = 'denied';
    } else if (this.sessionConfirmedGranted) {
      this.status = 'granted';
    } else if (!this.requiresExplicitGestureApi) {
      this.status = 'granted';
    } else {
      this.status = 'prompt';
    }
    this.emit();
  }

  private applyBrowserPermissionState(
    nextBrowserState: MotionBrowserPermissionState,
    opts: { prevStatus: MotionPermissionStatus; triggerRecoveryCallbacks: boolean }
  ): void {
    const localRecord = this.readLocalGrantRecord();
    const truth = resolveMotionBrowserTruth(
      nextBrowserState,
      localRecord,
      this.requiresExplicitGestureApi
    );

    this.browserState = nextBrowserState;

    if (truth.shouldPersistLocalGrant) {
      this.writeLocalGrantRecord();
    } else if (truth.shouldClearLocalGrant) {
      this.clearLocalGrantRecord();
    }

    if (truth.effectiveStatus === 'granted') {
      this.sessionConfirmedGranted = true;
      this.sessionConfirmedDenied = false;
      this.status = 'granted';
      this.isDeniedGuidanceOpen = false;
      this.retryCheckMessage = null;
      this.emit();

      if (opts.triggerRecoveryCallbacks && opts.prevStatus !== 'granted') {
        for (const cb of this.onGrantRecoveredCallbacks) {
          try {
            cb();
          } catch {}
        }
      }
      return;
    }

    if (truth.effectiveStatus === 'denied') {
      this.sessionConfirmedDenied = true;
      this.sessionConfirmedGranted = false;
      this.status = 'denied';
      this.emit();

      if (opts.prevStatus === 'granted' || opts.prevStatus === 'requesting') {
        for (const cb of this.onRevokedCallbacks) {
          try {
            cb();
          } catch {}
        }
      }
      return;
    }

    if (truth.effectiveStatus === 'prompt') {
      this.sessionConfirmedGranted = false;
      this.sessionConfirmedDenied = false;
      this.status = 'prompt';
      this.isDeniedGuidanceOpen = false;
      this.retryCheckMessage = null;
      this.emit();

      if (opts.prevStatus === 'granted') {
        for (const cb of this.onRevokedCallbacks) {
          try {
            cb();
          } catch {}
        }
      }
      return;
    }

    this.emit();
  }

  /**
   * Synchronous gate preserving iOS Safari transient user activation.
   */
  public evaluateRequestSync(params: {
    isMotionNeededNow: boolean;
    isExplicitUserAction: boolean;
    isPassiveInit?: boolean;
    suppressGuidance?: boolean;
  }): MotionRequestAction {
    if (this.permissionStatusHandles.length > 0) {
      const liveState = this.aggregateHandlesState(this.permissionStatusHandles);
      if (liveState !== this.browserState) {
        this.applyBrowserPermissionState(liveState, {
          prevStatus: this.status,
          triggerRecoveryCallbacks: false,
        });
      }
    }

    const localRecord = this.readLocalGrantRecord();
    const action = decideMotionRequestAction({
      isMotionSupported: this.isSupported,
      requiresExplicitGestureApi: this.requiresExplicitGestureApi,
      browserState: this.browserState,
      localRecord,
      hasPromptedInSession: this.hasPromptedInSession,
      isMotionNeededNow: params.isMotionNeededNow,
      isExplicitUserAction: params.isExplicitUserAction,
      isPassiveInit: params.isPassiveInit,
      sessionConfirmedDenied: this.sessionConfirmedDenied,
      sessionConfirmedGranted: this.sessionConfirmedGranted,
    });

    if (action === 'prompt_once') {
      this.hasPromptedInSession = true;
      this.status = 'requesting';
      this.emit();
    } else if (action === 'show_denied_guidance') {
      this.status = 'denied';
      if (!params.suppressGuidance) {
        if (params.isExplicitUserAction || !this.hasAutoShownGuidanceInSession) {
          this.hasAutoShownGuidanceInSession = true;
          this.isDeniedGuidanceOpen = true;
          this.retryCheckMessage = null;
        }
      }
      this.emit();
    }

    return action;
  }

  /**
   * Synchronously invokes iOS DeviceOrientationEvent / DeviceMotionEvent requestPermission()
   * ONLY when gated cleanly as 'prompt_once' inside a user gesture. Never spams when denied.
   */
  public requestPermissionFromGesture(options?: {
    isExplicitUserAction?: boolean;
    suppressGuidance?: boolean;
  }): Promise<boolean> {
    if (typeof window === 'undefined' || !this.isSupported) {
      return Promise.resolve(false);
    }

    if (this.promptInFlight) {
      return this.promptInFlight;
    }

    const isExplicit = options?.isExplicitUserAction !== false;
    const action = this.evaluateRequestSync({
      isMotionNeededNow: true,
      isExplicitUserAction: isExplicit,
      suppressGuidance: Boolean(options?.suppressGuidance),
    });

    if (action === 'start_silent') {
      return Promise.resolve(true);
    }

    if (action !== 'prompt_once') {
      return Promise.resolve(false);
    }

    if (!this.requiresExplicitGestureApi) {
      this.recordVerifiedGrant();
      return Promise.resolve(true);
    }

    // CRITICAL: Call requestPermission() synchronously in the same click tick on iOS 13+
    const orientationReqFn =
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof (DeviceOrientationEvent as any).requestPermission === 'function'
        ? (DeviceOrientationEvent as any).requestPermission.bind(DeviceOrientationEvent)
        : null;

    const motionReqFn =
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof (DeviceMotionEvent as any).requestPermission === 'function'
        ? (DeviceMotionEvent as any).requestPermission.bind(DeviceMotionEvent)
        : null;

    if (!orientationReqFn && !motionReqFn) {
      this.recordVerifiedGrant();
      return Promise.resolve(true);
    }

    const orientationPromise: Promise<string> | null = orientationReqFn
      ? orientationReqFn()
      : null;
    const motionPromise: Promise<string> | null = motionReqFn ? motionReqFn() : null;

    this.promptInFlight = (async () => {
      try {
        const results = await Promise.allSettled(
          [orientationPromise, motionPromise].filter(Boolean) as Promise<string>[]
        );

        const resolvedValues = results
          .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
          .map((r) => r.value);

        if (resolvedValues.includes('granted')) {
          this.recordVerifiedGrant();
          return true;
        }

        if (resolvedValues.includes('denied')) {
          this.recordPermissionDenied({
            showGuidance: !options?.suppressGuidance,
            isExplicitUserAction: isExplicit,
          });
          return false;
        }

        // Rejected without 'denied' (e.g., iOS NotAllowedError because called outside user gesture):
        // Do NOT mark permanently denied so a subsequent explicit compass tap can still work once!
        const rejectedReasons = results
          .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
          .map((r) => String(r.reason?.name || r.reason?.message || ''));

        const wasGestureError = rejectedReasons.some((msg) =>
          /NotAllowedError|gesture|user activation/i.test(msg)
        );

        if (wasGestureError) {
          this.hasPromptedInSession = false;
          this.status = 'prompt';
          this.emit();
          return false;
        }

        this.status = 'prompt';
        this.emit();
        return false;
      } catch {
        this.status = 'prompt';
        this.emit();
        return false;
      } finally {
        this.promptInFlight = null;
      }
    })();

    return this.promptInFlight;
  }

  /**
   * Records verified grant ONLY after real browser approval or real sensor data receipt (Rule 4 & 9).
   */
  public recordVerifiedGrant(): void {
    const wasGranted = this.status === 'granted' && this.sessionConfirmedGranted;
    this.sessionConfirmedGranted = true;
    this.sessionConfirmedDenied = false;
    this.status = 'granted';
    this.isDeniedGuidanceOpen = false;
    this.retryCheckMessage = null;
    this.writeLocalGrantRecord();
    if (!wasGranted) {
      this.emit();
      for (const cb of this.onGrantRecoveredCallbacks) {
        try {
          cb();
        } catch {}
      }
    }
  }

  /**
   * Records real browser denial, clears stale localStorage grant (Rule 9), and prevents prompt spam (Rule 5).
   */
  public recordPermissionDenied(options?: {
    showGuidance?: boolean;
    isExplicitUserAction?: boolean;
  }): void {
    this.sessionConfirmedDenied = true;
    this.sessionConfirmedGranted = false;
    this.status = 'denied';
    this.clearLocalGrantRecord();

    const shouldShow =
      options?.showGuidance !== false &&
      (Boolean(options?.isExplicitUserAction) || !this.hasAutoShownGuidanceInSession);

    if (shouldShow) {
      this.hasAutoShownGuidanceInSession = true;
      this.isDeniedGuidanceOpen = true;
      this.retryCheckMessage = null;
    }

    this.emit();
  }

  public openDeniedGuidance(): void {
    this.hasAutoShownGuidanceInSession = true;
    this.isDeniedGuidanceOpen = true;
    this.retryCheckMessage = null;
    this.emit();
  }

  public dismissDeniedGuidance(): void {
    this.isDeniedGuidanceOpen = false;
    this.retryCheckMessage = null;
    this.emit();
  }

  /**
   * Invoked when the user taps "Verificar novamente" inside the friendly denied guidance modal.
   */
  public async verifyPermissionAfterSettings(): Promise<'granted' | 'denied' | 'prompt'> {
    if (typeof window === 'undefined' || !this.isSupported) return 'denied';

    this.isCheckingAfterSettings = true;
    this.retryCheckMessage = null;
    this.emit();

    try {
      // On iOS 13+ with explicit gesture API, attempt one clean synchronous check inside the click!
      if (this.requiresExplicitGestureApi) {
        const orientationReqFn =
          typeof DeviceOrientationEvent !== 'undefined' &&
          typeof (DeviceOrientationEvent as any).requestPermission === 'function'
            ? (DeviceOrientationEvent as any).requestPermission.bind(DeviceOrientationEvent)
            : null;

        if (orientationReqFn) {
          try {
            const res = await orientationReqFn();
            this.isCheckingAfterSettings = false;
            if (res === 'granted') {
              this.recordVerifiedGrant();
              return 'granted';
            }
            this.retryCheckMessage =
              'O acesso a movimento e orientação ainda está bloqueado nesta sessão. Siga os passos acima e tente novamente.';
            this.emit();
            return 'denied';
          } catch {
            this.isCheckingAfterSettings = false;
            this.retryCheckMessage =
              'Não foi possível reativar agora. Feche e reabra o aplicativo após liberar a permissão.';
            this.emit();
            return 'denied';
          }
        }
      }

      const queried = await this.queryBrowserPermission({ triggerRecoveryCallbacks: true });
      this.isCheckingAfterSettings = false;

      if (queried === 'granted') {
        this.isDeniedGuidanceOpen = false;
        this.retryCheckMessage = null;
        this.emit();
        return 'granted';
      }

      if (queried === 'denied') {
        this.retryCheckMessage =
          'Os sensores de movimento ainda aparecem bloqueados nas configurações do navegador. Altere para "Permitir" e tente novamente.';
        this.emit();
        return 'denied';
      }

      this.isDeniedGuidanceOpen = false;
      this.retryCheckMessage = null;
      this.emit();
      return 'prompt';
    } catch {
      this.isCheckingAfterSettings = false;
      this.retryCheckMessage =
        'Não foi possível verificar agora. Tente novamente após liberar os sensores nos ajustes.';
      this.emit();
      return 'denied';
    }
  }
}

export const motionPermissionService = new MotionPermissionService();
