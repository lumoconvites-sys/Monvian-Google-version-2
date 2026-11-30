import React, { createContext, useContext } from 'react';

export type AdminThemeMode = 'light' | 'dark';

export const ADMIN_THEME_STORAGE_KEY = 'monvian_admin_theme';

export function readSavedAdminTheme(fallback: AdminThemeMode = 'light'): AdminThemeMode {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = localStorage.getItem(ADMIN_THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {}
  return fallback;
}

export interface AdminThemeContextValue {
  adminTheme: AdminThemeMode;
  isDark: boolean;
  setAdminTheme: (next: AdminThemeMode) => void;
  toggleAdminTheme: () => void;
}

export const AdminThemeContext = createContext<AdminThemeContextValue>({
  adminTheme: 'light',
  isDark: false,
  setAdminTheme: () => {},
  toggleAdminTheme: () => {},
});

export function useAdminTheme(): AdminThemeContextValue {
  return useContext(AdminThemeContext);
}

/**
 * Centralized design tokens and tactile 3D surface styles for Monvian Admin 2.0.
 * Supports both Light Apple/SaaS and Pure Black (#000000) Dark Mode.
 */
export const ADMIN_COLORS = {
  canvasBg: '#F4F7FC',
  sidebarBg: '#FFFFFF',
  cardBg: '#FFFFFF',
  primaryBlue: '#1668FF',
  primaryBlueHover: '#0F5AE6',
  primaryBlueSoft: '#EBF2FF',
  primaryBlueTint: '#DFECFF',
  textPrimary: '#0D1526',
  textSecondary: '#475569',
  textMuted: '#7B8AA3',
  borderSubtle: 'rgba(226, 232, 240, 0.85)',
  gridLine: '#EBF0F8',
} as const;

export const ADMIN_DARK_COLORS = {
  canvasBg: '#000000',
  sidebarBg: '#070709',
  cardBg: '#111114',
  primaryBlue: '#3B82F6',
  primaryBlueHover: '#2563EB',
  primaryBlueSoft: 'rgba(59, 130, 246, 0.16)',
  primaryBlueTint: 'rgba(59, 130, 246, 0.24)',
  textPrimary: '#F8FAFC',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',
  borderSubtle: 'rgba(255, 255, 255, 0.09)',
  gridLine: 'rgba(255, 255, 255, 0.08)',
} as const;

export function getAdminColors(isDark: boolean) {
  return isDark ? ADMIN_DARK_COLORS : ADMIN_COLORS;
}

export const ADMIN_SHADOWS = {
  sidebar: '10px 0 38px -16px rgba(15, 23, 42, 0.08), 1px 0 0 rgba(226, 232, 240, 0.6)',
  card: '0 12px 32px -12px rgba(30, 58, 138, 0.09), 0 2px 8px -2px rgba(15, 23, 42, 0.04)',
  cardHover: '0 18px 38px -12px rgba(30, 58, 138, 0.14), 0 4px 12px -2px rgba(15, 23, 42, 0.05)',
  floatingPill: '0 10px 26px -8px rgba(30, 58, 138, 0.12), 0 2px 6px -1px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
  floatingPillHover: '0 14px 30px -8px rgba(30, 58, 138, 0.17), 0 4px 10px -2px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 1)',
  popover: '0 22px 48px -12px rgba(15, 23, 42, 0.16), 0 6px 16px -4px rgba(30, 58, 138, 0.08)',
} as const;

export const ADMIN_DARK_SHADOWS = {
  sidebar: '12px 0 42px -12px rgba(0, 0, 0, 0.9), 1px 0 0 rgba(255, 255, 255, 0.08)',
  card: '0 14px 36px -14px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.04)',
  cardHover: '0 18px 42px -12px rgba(0, 0, 0, 0.92), inset 0 1px 0 rgba(255, 255, 255, 0.07)',
  floatingPill: '0 10px 28px -8px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
  floatingPillHover: '0 14px 34px -8px rgba(0, 0, 0, 0.92), inset 0 1px 0 rgba(255, 255, 255, 0.10)',
  popover: '0 24px 56px -12px rgba(0, 0, 0, 0.92), 0 0 0 1px rgba(255, 255, 255, 0.08)',
} as const;

export function getAdminShadows(isDark: boolean) {
  return isDark ? ADMIN_DARK_SHADOWS : ADMIN_SHADOWS;
}

export const ADMIN_NAV_3D_STYLE: Record<'normal' | 'active', React.CSSProperties> = {
  normal: {
    background: 'linear-gradient(180deg, #FFFFFF 0%, #FAFBFD 100%)',
    border: '1px solid rgba(226, 232, 240, 0.9)',
    boxShadow:
      '0 6px 16px -6px rgba(30, 58, 138, 0.08), 0 2px 5px -1px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -1.5px 2px rgba(148, 163, 184, 0.12)',
  },
  active: {
    background: 'linear-gradient(180deg, #EFF5FF 0%, #DCEBFF 100%)',
    border: '1px solid rgba(22, 104, 255, 0.24)',
    boxShadow:
      '0 10px 24px -6px rgba(22, 104, 255, 0.24), 0 3px 8px -2px rgba(22, 104, 255, 0.12), inset 2.5px 0 0 rgba(22, 104, 255, 0.85), inset 0 1px 1px rgba(255, 255, 255, 0.92), inset 0 -2px 3px rgba(22, 104, 255, 0.12)',
  },
};

export const ADMIN_DARK_NAV_3D_STYLE: Record<'normal' | 'active', React.CSSProperties> = {
  normal: {
    background: 'linear-gradient(180deg, #121215 0%, #0D0D10 100%)',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    boxShadow:
      '0 6px 16px -6px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
  },
  active: {
    background: 'linear-gradient(180deg, rgba(22, 104, 255, 0.24) 0%, rgba(22, 104, 255, 0.13) 100%)',
    border: '1px solid rgba(59, 130, 246, 0.38)',
    boxShadow:
      '0 10px 24px -6px rgba(22, 104, 255, 0.32), inset 2.5px 0 0 rgba(59, 130, 246, 0.95), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
  },
};

export function getAdminNav3DStyle(isDark: boolean) {
  return isDark ? ADMIN_DARK_NAV_3D_STYLE : ADMIN_NAV_3D_STYLE;
}

export const ADMIN_CARD_STYLE: React.CSSProperties = {
  background: ADMIN_COLORS.cardBg,
  border: '1px solid rgba(255, 255, 255, 0.96)',
  boxShadow: ADMIN_SHADOWS.card,
};

export const ADMIN_DARK_CARD_STYLE: React.CSSProperties = {
  background: ADMIN_DARK_COLORS.cardBg,
  border: '1px solid rgba(255, 255, 255, 0.09)',
  boxShadow: ADMIN_DARK_SHADOWS.card,
};

export function getAdminCardStyle(isDark: boolean): React.CSSProperties {
  return isDark ? ADMIN_DARK_CARD_STYLE : ADMIN_CARD_STYLE;
}

export const ADMIN_MOTION_EASE = [0.22, 1, 0.36, 1] as const;

export type AdminChartRange = '7d' | '30d' | '90d';
