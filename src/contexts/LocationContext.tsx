import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapPinOff, RefreshCw, X, CheckCircle2 } from 'lucide-react';
import {
  locationPermissionService,
  type LocationPermissionSnapshot,
} from '../services/locationPermissionService';
import { gpsNavigationManager, type GpsNavState } from '../services/gpsNavigation';

export interface GeolocationContextValue {
  permission: LocationPermissionSnapshot;
  gps: GpsNavState;
  /** Requests location cleanly (prompts once on first access if 'prompt', silent if 'granted', friendly guidance if 'denied') */
  ensureLocation: (options?: { interactive?: boolean; suppressGuidance?: boolean }) => void;
  /** Re-checks browser permission after user updates browser/OS settings */
  verifyAfterSettings: () => Promise<'granted' | 'denied' | 'prompt'>;
  /** Opens friendly platform-specific guidance when permission is denied */
  openDeniedGuidance: () => void;
  /** Closes friendly guidance modal */
  dismissDeniedGuidance: () => void;
}

const LocationContext = createContext<GeolocationContextValue | null>(null);

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [permission, setPermission] = useState<LocationPermissionSnapshot>(() =>
    locationPermissionService.getSnapshot()
  );
  const [gps, setGps] = useState<GpsNavState>(() => gpsNavigationManager.getState());

  useEffect(() => {
    void locationPermissionService.initialize();

    const unsubPerm = locationPermissionService.subscribe((next) => {
      setPermission(next);
    });

    // Subscribe passively to GPS state snapshots without forcing tracking to start on non-map screens
    const unsubGps = gpsNavigationManager.subscribePassive((nextGps) => {
      setGps(nextGps);
    });

    return () => {
      unsubPerm();
      unsubGps();
    };
  }, []);

  const ensureLocation = useCallback(
    (options?: { interactive?: boolean; suppressGuidance?: boolean }) => {
      gpsNavigationManager.ensureLocationWhenNeeded({
        isExplicitUserAction: Boolean(options?.interactive),
        suppressGuidance: Boolean(options?.suppressGuidance),
      });
    },
    []
  );

  const verifyAfterSettings = useCallback(async () => {
    const result = await locationPermissionService.verifyPermissionAfterSettings();
    if (result === 'granted') {
      gpsNavigationManager.startIfPermittedSilently();
    }
    return result;
  }, []);

  const openDeniedGuidance = useCallback(() => {
    locationPermissionService.openDeniedGuidance();
  }, []);

  const dismissDeniedGuidance = useCallback(() => {
    locationPermissionService.dismissDeniedGuidance();
  }, []);

  const value = useMemo<GeolocationContextValue>(
    () => ({
      permission,
      gps,
      ensureLocation,
      verifyAfterSettings,
      openDeniedGuidance,
      dismissDeniedGuidance,
    }),
    [permission, gps, ensureLocation, verifyAfterSettings, openDeniedGuidance, dismissDeniedGuidance]
  );

  return (
    <LocationContext.Provider value={value}>
      {children}
      {permission.isDeniedGuidanceOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <LocationDeniedGuidanceModal
            permission={permission}
            onDismiss={dismissDeniedGuidance}
            onVerify={verifyAfterSettings}
          />,
          document.body
        )}
    </LocationContext.Provider>
  );
};

interface DeniedModalProps {
  permission: LocationPermissionSnapshot;
  onDismiss: () => void;
  onVerify: () => Promise<'granted' | 'denied' | 'prompt'>;
}

const LocationDeniedGuidanceModal: React.FC<DeniedModalProps> = ({
  permission,
  onDismiss,
  onVerify,
}) => {
  const { guidance, isCheckingAfterSettings, retryCheckMessage } = permission;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-denied-guidance-title"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="w-full max-w-[420px] rounded-[28px] bg-white text-[#111111] shadow-[0_24px_60px_rgba(0,0,0,0.28)] border border-black/8 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
        <div className="px-6 pt-6 pb-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0">
                <MapPinOff className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <h2
                  id="location-denied-guidance-title"
                  className="text-[17px] font-bold tracking-tight text-[#111111] leading-snug"
                >
                  {guidance.title}
                </h2>
                <p className="text-[12.5px] text-neutral-500 mt-0.5 leading-snug">
                  Permissão gerenciada pelo navegador
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onDismiss}
              aria-label="Fechar orientação de localização"
              className="w-8 h-8 rounded-full bg-neutral-100 hover:bg-neutral-200 flex items-center justify-center text-neutral-600 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="mt-4 text-[13.5px] leading-relaxed text-neutral-600">
            {guidance.subtitle}
          </p>

          <div className="mt-4 rounded-2xl bg-neutral-50 border border-neutral-200/80 p-4">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-neutral-500 mb-2.5">
              Como ativar
            </p>
            <ol className="space-y-2.5">
              {guidance.steps.map((step, index) => (
                <li key={index} className="flex items-start gap-2.5 text-[13px] text-neutral-800 leading-snug">
                  <span className="w-5 h-5 rounded-full bg-[#111111] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {retryCheckMessage && (
            <div className="mt-3.5 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[12.5px] text-amber-900 leading-snug">
              {retryCheckMessage}
            </div>
          )}

          <p className="mt-3.5 text-[12px] text-neutral-500 leading-relaxed flex items-start gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
            <span>{guidance.note}</span>
          </p>

          <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={isCheckingAfterSettings}
              onClick={() => void onVerify()}
              className="flex-1 h-12 rounded-2xl bg-[#111111] hover:bg-neutral-800 active:scale-[0.99] disabled:opacity-60 text-white text-[14px] font-semibold flex items-center justify-center gap-2 transition-all"
            >
              <RefreshCw className={`w-4 h-4 ${isCheckingAfterSettings ? 'animate-spin' : ''}`} />
              <span>{isCheckingAfterSettings ? 'Verificando...' : 'Verificar novamente'}</span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="h-12 px-5 rounded-2xl bg-neutral-100 hover:bg-neutral-200 active:scale-[0.99] text-[#111111] text-[14px] font-semibold transition-all"
            >
              Continuar sem GPS
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export function useGeolocation(): GeolocationContextValue {
  const ctx = useContext(LocationContext);
  if (!ctx) {
    throw new Error('useGeolocation must be used inside a LocationProvider');
  }
  return ctx;
}

export function useLocationPermission() {
  const { permission, ensureLocation, verifyAfterSettings, openDeniedGuidance, dismissDeniedGuidance } =
    useGeolocation();
  return {
    ...permission,
    ensureLocation,
    verifyAfterSettings,
    openDeniedGuidance,
    dismissDeniedGuidance,
  };
}
