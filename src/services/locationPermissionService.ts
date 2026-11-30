/**
 * locationPermissionService.ts
 * Centralized global singleton for intelligent PWA geolocation permission management.
 *
 * Uses Geolocation API + Permissions API (with full Safari/iOS WebKit fallback),
 * guarantees single-prompt first access, silent re-acquisition when granted,
 * zero prompt spam when denied (with friendly platform guidance), and strict
 * browser-truth precedence over localStorage (including PWA uninstall/reinstall).
 */

import {
  BrowserPermissionState,
  DeniedLocationGuidance,
  LEGACY_LOCATION_GRANTED_KEY,
  LEGACY_LOCATION_PREF_KEY,
  LOCATION_PERMISSION_STORAGE_KEY,
  LocalLocationGrantRecord,
  LocationPermissionStatus,
  LocationRequestAction,
  decideLocationRequestAction,
  detectPlatformGuidance,
  parseLocalGrantRecord,
  resolveBrowserPermissionTruth,
  serializeLocalGrantRecord,
} from './locationPermissionPolicy';

export interface LocationPermissionSnapshot {
  status: LocationPermissionStatus;
  browserState: BrowserPermissionState;
  isSupported: boolean;
  isPermissionsApiSupported: boolean;
  hasLocalGrantRecord: boolean;
  hasPromptedInSession: boolean;
  isFirstAccessFlow: boolean;
  isDeniedGuidanceOpen: boolean;
  retryCheckMessage: string | null;
  isCheckingAfterSettings: boolean;
  guidance: DeniedLocationGuidance;
  lastErrorCode: number | null;
}

type PermissionListener = (snapshot: LocationPermissionSnapshot) => void;
type GrantRecoveredCallback = () => void;
type RevokedCallback = () => void;

const INSTALL_ID_STORAGE_KEY = 'monvian_pwa_install_id_v1';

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

class LocationPermissionService {
  private listeners = new Set<PermissionListener>();
  private onGrantRecoveredCallbacks = new Set<GrantRecoveredCallback>();
  private onRevokedCallbacks = new Set<RevokedCallback>();

  private initialized = false;
  private permissionStatusHandle: PermissionStatus | null = null;
  private queryInFlight: Promise<BrowserPermissionState> | null = null;

  private browserState: BrowserPermissionState = 'unsupported';
  private isSupported: boolean =
    typeof navigator !== 'undefined' && 'geolocation' in navigator;
  private isPermissionsApiSupported: boolean = false;
  private hasPromptedInSession: boolean = false;
  private hasAutoShownGuidanceInSession: boolean = false;
  private sessionConfirmedDenied: boolean = false;
  private sessionConfirmedGranted: boolean = false;

  private status: LocationPermissionStatus = this.isSupported ? 'idle' : 'unsupported';
  private isDeniedGuidanceOpen: boolean = false;
  private retryCheckMessage: string | null = null;
  private isCheckingAfterSettings: boolean = false;
  private lastErrorCode: number | null = null;
  private guidance: DeniedLocationGuidance = detectPlatformGuidance(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
    detectStandalonePwa()
  );

  private cachedSnapshot: LocationPermissionSnapshot | null = null;

  /**
   * Reads our versioned local grant record from localStorage.
   * NOTE (Rule 9): This is strictly an initialization hint, NEVER treated as proof
   * when the browser reports 'denied' or 'prompt'.
   */
  public readLocalGrantRecord(): LocalLocationGrantRecord | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(LOCATION_PERMISSION_STORAGE_KEY);
      return parseLocalGrantRecord(raw);
    } catch {
      return null;
    }
  }

  private writeLocalGrantRecord(): void {
    if (typeof window === 'undefined') return;
    try {
      const record: LocalLocationGrantRecord = {
        version: 1,
        granted: true,
        grantedAt: Date.now(),
        installId: getOrCreateInstallId(),
      };
      localStorage.setItem(
        LOCATION_PERMISSION_STORAGE_KEY,
        serializeLocalGrantRecord(record)
      );
      localStorage.setItem(LEGACY_LOCATION_GRANTED_KEY, 'true');
      localStorage.setItem(LEGACY_LOCATION_PREF_KEY, 'true');
    } catch {}
  }

  private clearLocalGrantRecord(): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(LOCATION_PERMISSION_STORAGE_KEY);
      localStorage.removeItem(LEGACY_LOCATION_GRANTED_KEY);
      document.cookie = 'monvian_location_granted=; Max-Age=0; Path=/; SameSite=Lax';
    } catch {}
  }

  public getSnapshot(): LocationPermissionSnapshot {
    if (!this.cachedSnapshot) {
      const localRecord = this.readLocalGrantRecord();
      this.cachedSnapshot = {
        status: this.status,
        browserState: this.browserState,
        isSupported: this.isSupported,
        isPermissionsApiSupported: this.isPermissionsApiSupported,
        hasLocalGrantRecord: Boolean(localRecord?.granted),
        hasPromptedInSession: this.hasPromptedInSession,
        isFirstAccessFlow: !localRecord?.granted,
        isDeniedGuidanceOpen: this.isDeniedGuidanceOpen,
        retryCheckMessage: this.retryCheckMessage,
        isCheckingAfterSettings: this.isCheckingAfterSettings,
        guidance: this.guidance,
        lastErrorCode: this.lastErrorCode,
      };
    }
    return this.cachedSnapshot;
  }

  public subscribe(listener: PermissionListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onGrantRecovered(callback: GrantRecoveredCallback): () => void {
    this.onGrantRecoveredCallbacks.add(callback);
    return () => {
      this.onGrantRecoveredCallbacks.delete(callback);
    };
  }

  public onRevoked(callback: RevokedCallback): () => void {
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
   * Initializes permission inspection once at app boot (passive — NEVER prompts on boot).
   * Safe across Chrome, Android, Safari, iOS, and PWA uninstall/reinstall.
   */
  public async initialize(): Promise<BrowserPermissionState> {
    if (typeof window === 'undefined') return 'unsupported';

    this.isSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
    this.guidance = detectPlatformGuidance(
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
            // Re-check browser truth silently when returning from OS/browser settings
            void this.queryBrowserPermission({ triggerRecoveryCallbacks: true });
          }
        },
        { passive: true }
      );
    }

    return this.queryBrowserPermission({ triggerRecoveryCallbacks: true });
  }

  /**
   * Queries the browser's Permissions API safely (handling Safari/iOS where it may be
   * missing or reject with TypeError) and reconciles localStorage strictly with browser truth.
   */
  public async queryBrowserPermission(options?: {
    triggerRecoveryCallbacks?: boolean;
  }): Promise<BrowserPermissionState> {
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
        const localRecord = this.readLocalGrantRecord();
        if (this.sessionConfirmedDenied) {
          this.status = 'denied';
        } else if (this.sessionConfirmedGranted) {
          this.status = 'granted';
        } else {
          this.status = localRecord?.granted ? 'granted' : 'prompt';
        }
        this.emit();
        return 'unsupported' as BrowserPermissionState;
      }

      try {
        const permStatus = await navigator.permissions.query({
          name: 'geolocation' as PermissionName,
        });
        this.isPermissionsApiSupported = true;
        this.permissionStatusHandle = permStatus;

        const nextBrowserState = this.normalizePermissionState(permStatus.state);
        this.applyBrowserPermissionState(nextBrowserState, {
          prevStatus,
          triggerRecoveryCallbacks: Boolean(options?.triggerRecoveryCallbacks),
        });

        // Attach single live listener for permission state transitions
        permStatus.onchange = () => {
          const updated = this.normalizePermissionState(permStatus.state);
          this.applyBrowserPermissionState(updated, {
            prevStatus: this.status,
            triggerRecoveryCallbacks: true,
          });
        };

        return nextBrowserState;
      } catch {
        // Safari / older WebKit / restricted iframes may throw on permissions.query('geolocation')
        this.isPermissionsApiSupported = false;
        this.browserState = 'unsupported';
        const localRecord = this.readLocalGrantRecord();
        if (this.sessionConfirmedDenied) {
          this.status = 'denied';
        } else if (this.sessionConfirmedGranted) {
          this.status = 'granted';
        } else {
          this.status = localRecord?.granted ? 'granted' : 'prompt';
        }
        this.emit();
        return 'unsupported' as BrowserPermissionState;
      } finally {
        this.queryInFlight = null;
      }
    })();

    return this.queryInFlight;
  }

  private normalizePermissionState(raw: PermissionState | string): BrowserPermissionState {
    if (raw === 'granted' || raw === 'denied' || raw === 'prompt') {
      return raw;
    }
    return 'unsupported';
  }

  private applyBrowserPermissionState(
    nextBrowserState: BrowserPermissionState,
    opts: { prevStatus: LocationPermissionStatus; triggerRecoveryCallbacks: boolean }
  ): void {
    const localRecord = this.readLocalGrantRecord();
    const truth = resolveBrowserPermissionTruth(nextBrowserState, localRecord);

    this.browserState = nextBrowserState;

    if (truth.shouldPersistLocalGrant) {
      this.writeLocalGrantRecord();
    } else if (truth.shouldClearLocalGrant) {
      this.clearLocalGrantRecord();
    }

    if (truth.effectiveStatus === 'granted') {
      this.sessionConfirmedGranted = true;
      this.sessionConfirmedDenied = false;
      this.lastErrorCode = null;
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

      if (opts.prevStatus === 'granted' || opts.prevStatus === 'locating') {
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
   * Synchronous gate used right before invoking navigator.geolocation so iOS Safari
   * preserves transient user-gesture activation without losing the click tick.
   */
  public evaluateRequestSync(params: {
    isLocationNeededNow: boolean;
    isExplicitUserAction: boolean;
    isPassiveInit?: boolean;
    suppressGuidance?: boolean;
  }): LocationRequestAction {
    // Refresh synchronously from live PermissionStatus handle if available
    if (this.permissionStatusHandle) {
      const liveState = this.normalizePermissionState(this.permissionStatusHandle.state);
      if (liveState !== this.browserState) {
        this.applyBrowserPermissionState(liveState, {
          prevStatus: this.status,
          triggerRecoveryCallbacks: false,
        });
      }
    }

    const localRecord = this.readLocalGrantRecord();
    const action = decideLocationRequestAction({
      isGeolocationSupported: this.isSupported,
      browserState: this.browserState,
      localRecord,
      hasPromptedInSession: this.hasPromptedInSession,
      isLocationNeededNow: params.isLocationNeededNow,
      isExplicitUserAction: params.isExplicitUserAction,
      isPassiveInit: params.isPassiveInit,
      sessionConfirmedDenied: this.sessionConfirmedDenied,
      sessionConfirmedGranted: this.sessionConfirmedGranted,
    });

    if (action === 'prompt_once') {
      this.hasPromptedInSession = true;
      this.status = 'locating';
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
   * Async version that first ensures browser permission state has been queried at least once
   * (when Permissions API exists) before deciding.
   */
  public async evaluateRequestAsync(params: {
    isLocationNeededNow: boolean;
    isExplicitUserAction: boolean;
    isPassiveInit?: boolean;
    suppressGuidance?: boolean;
  }): Promise<LocationRequestAction> {
    if (!this.initialized || (!this.permissionStatusHandle && typeof navigator?.permissions?.query === 'function')) {
      await this.initialize();
    }
    return this.evaluateRequestSync(params);
  }

  /**
   * Called ONLY after real geolocation acquisition succeeds on this browser/device.
   * Persists the verified grant in localStorage (Rule 4).
   */
  public recordVerifiedGrant(): void {
    const wasGranted = this.status === 'granted' && this.sessionConfirmedGranted;
    this.sessionConfirmedGranted = true;
    this.sessionConfirmedDenied = false;
    this.lastErrorCode = null;
    this.status = 'granted';
    if (this.browserState !== 'granted' && !this.isPermissionsApiSupported) {
      // Keep browserState as 'unsupported' on Safari/iOS so policy knows Permissions API isn't present
      this.browserState = 'unsupported';
    } else if (this.permissionStatusHandle?.state === 'granted') {
      this.browserState = 'granted';
    }
    this.isDeniedGuidanceOpen = false;
    this.retryCheckMessage = null;
    this.writeLocalGrantRecord();
    if (!wasGranted) {
      this.emit();
    }
  }

  /**
   * Called when Geolocation API returns error.code === 1 (PERMISSION_DENIED).
   * Immediately clears any stale localStorage grant (Rule 9) and prevents repeated prompts (Rule 5).
   */
  public recordPermissionDenied(options?: {
    showGuidance?: boolean;
    isExplicitUserAction?: boolean;
  }): void {
    this.sessionConfirmedDenied = true;
    this.sessionConfirmedGranted = false;
    this.lastErrorCode = 1;
    this.status = 'denied';
    if (this.permissionStatusHandle?.state === 'denied') {
      this.browserState = 'denied';
    }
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

  /**
   * Records non-permission errors (POSITION_UNAVAILABLE = 2, TIMEOUT = 3) without marking as denied.
   */
  public recordNonPermissionError(errorCode: number): void {
    this.lastErrorCode = errorCode;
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
   * Invoked when the user taps "Verificar novamente" after enabling location in browser/OS settings.
   * Checks real browser state first so Chrome/Android never spams a blocked prompt.
   */
  public async verifyPermissionAfterSettings(): Promise<'granted' | 'denied' | 'prompt'> {
    if (typeof window === 'undefined' || !this.isSupported) return 'denied';

    this.isCheckingAfterSettings = true;
    this.retryCheckMessage = null;
    this.emit();

    try {
      const queried = await this.queryBrowserPermission({ triggerRecoveryCallbacks: true });

      if (queried === 'granted') {
        this.isCheckingAfterSettings = false;
        this.isDeniedGuidanceOpen = false;
        this.retryCheckMessage = null;
        this.emit();
        return 'granted';
      }

      if (queried === 'denied') {
        this.isCheckingAfterSettings = false;
        this.retryCheckMessage =
          'A localização ainda está bloqueada neste navegador. Altere para "Permitir" nas configurações e tente novamente.';
        this.emit();
        return 'denied';
      }

      // queried === 'prompt' or 'unsupported' (e.g., iOS Safari after user enabled it in Settings)
      // Perform ONE clean real verification call
      const result = await new Promise<'granted' | 'denied'>((resolve) => {
        try {
          navigator.geolocation.getCurrentPosition(
            () => {
              this.recordVerifiedGrant();
              for (const cb of this.onGrantRecoveredCallbacks) {
                try {
                  cb();
                } catch {}
              }
              resolve('granted');
            },
            (err) => {
              if (err?.code === 1) {
                this.recordPermissionDenied({ showGuidance: true, isExplicitUserAction: true });
                resolve('denied');
              } else {
                // Non-permission error (e.g., weak indoor GPS timeout) means permission itself was not denied
                this.recordNonPermissionError(err?.code || 2);
                resolve('granted');
              }
            },
            {
              enableHighAccuracy: false,
              maximumAge: 15000,
              timeout: 7000,
            }
          );
        } catch {
          resolve('denied');
        }
      });

      this.isCheckingAfterSettings = false;
      if (result === 'denied') {
        this.retryCheckMessage =
          'Ainda não foi possível acessar sua localização. Verifique se a permissão está marcada como "Permitir".';
      } else {
        this.isDeniedGuidanceOpen = false;
        this.retryCheckMessage = null;
      }
      this.emit();
      return result;
    } catch {
      this.isCheckingAfterSettings = false;
      this.retryCheckMessage =
        'Não foi possível verificar agora. Tente novamente após liberar a localização nos ajustes.';
      this.emit();
      return 'denied';
    }
  }
}

export const locationPermissionService = new LocationPermissionService();
