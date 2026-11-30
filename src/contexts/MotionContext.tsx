import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Compass, RefreshCw, X, CheckCircle2 } from 'lucide-react';
import {
  motionPermissionService,
  type MotionPermissionSnapshot,
} from '../services/motionPermissionService';
import { deviceHeadingManager } from '../utils/deviceHeading';

export interface MotionContextValue {
  permission: MotionPermissionSnapshot;
  /** Activates motion/compass cleanly (silent when granted, single prompt inside gesture when needed, friendly guidance when denied) */
  ensureMotionPermission: (options?: {
    interactive?: boolean;
    suppressGuidance?: boolean;
  }) => Promise<boolean>;
  /** Re-checks browser sensor permission after user adjusts browser/OS settings */
  verifyAfterSettings: () => Promise<'granted' | 'denied' | 'prompt'>;
  openDeniedGuidance: () => void;
  dismissDeniedGuidance: () => void;
}

const MotionContext = createContext<MotionContextValue | null>(null);

export const MotionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [permission, setPermission] = useState<MotionPermissionSnapshot>(() =>
    motionPermissionService.getSnapshot()
  );

  useEffect(() => {
    void motionPermissionService.initialize();

    const unsub = motionPermissionService.subscribe((next) => {
      setPermission(next);
    });

    return () => {
      unsub();
    };
  }, []);

  const ensureMotionPermission = useCallback(
    async (options?: { interactive?: boolean; suppressGuidance?: boolean }) => {
      return deviceHeadingManager.ensureMotionWhenNeeded({
        isExplicitUserAction: Boolean(options?.interactive),
        suppressGuidance: Boolean(options?.suppressGuidance),
      });
    },
    []
  );

  const verifyAfterSettings = useCallback(async () => {
    const result = await motionPermissionService.verifyPermissionAfterSettings();
    if (result === 'granted') {
      deviceHeadingManager.startIfPermittedSilently();
    }
    return result;
  }, []);

  const openDeniedGuidance = useCallback(() => {
    motionPermissionService.openDeniedGuidance();
  }, []);

  const dismissDeniedGuidance = useCallback(() => {
    motionPermissionService.dismissDeniedGuidance();
  }, []);

  const value = useMemo<MotionContextValue>(
    () => ({
      permission,
      ensureMotionPermission,
      verifyAfterSettings,
      openDeniedGuidance,
      dismissDeniedGuidance,
    }),
    [permission, ensureMotionPermission, verifyAfterSettings, openDeniedGuidance, dismissDeniedGuidance]
  );

  return (
    <MotionContext.Provider value={value}>
      {children}
      {permission.isDeniedGuidanceOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <MotionDeniedGuidanceModal
            permission={permission}
            onDismiss={dismissDeniedGuidance}
            onVerify={verifyAfterSettings}
          />,
          document.body
        )}
    </MotionContext.Provider>
  );
};

interface MotionDeniedModalProps {
  permission: MotionPermissionSnapshot;
  onDismiss: () => void;
  onVerify: () => Promise<'granted' | 'denied' | 'prompt'>;
}

const MotionDeniedGuidanceModal: React.FC<MotionDeniedModalProps> = ({
  permission,
  onDismiss,
  onVerify,
}) => {
  const { guidance, isCheckingAfterSettings, retryCheckMessage } = permission;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="motion-denied-guidance-title"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="w-full max-w-[420px] rounded-[28px] bg-white text-[#111111] shadow-[0_24px_60px_rgba(0,0,0,0.28)] border border-black/8 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
        <div className="px-6 pt-6 pb-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-200/80 flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <h2
                  id="motion-denied-guidance-title"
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
              aria-label="Fechar orientação de sensores"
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
                <li
                  key={index}
                  className="flex items-start gap-2.5 text-[13px] text-neutral-800 leading-snug"
                >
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
              <RefreshCw
                className={`w-4 h-4 ${isCheckingAfterSettings ? 'animate-spin' : ''}`}
              />
              <span>
                {isCheckingAfterSettings ? 'Verificando...' : 'Verificar novamente'}
              </span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="h-12 px-5 rounded-2xl bg-neutral-100 hover:bg-neutral-200 active:scale-[0.99] text-[#111111] text-[14px] font-semibold transition-all"
            >
              Continuar sem bússola
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export function useMotionPermission() {
  const ctx = useContext(MotionContext);
  if (!ctx) {
    throw new Error('useMotionPermission must be used inside a MotionProvider');
  }
  return ctx;
}
