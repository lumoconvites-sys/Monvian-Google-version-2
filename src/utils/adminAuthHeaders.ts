import { auth } from '../lib/firebase';
import { loadPersistentSession } from './persistentAuthStorage';

/**
 * Resolves fresh administrative authentication headers for /api/admin/* calls.
 * - Includes stored `monvian_token` (or IndexedDB persistent session fallback) or refreshes
 *   the active Firebase ID token when available (preventing 403 errors caused by expired tokens).
 * - Includes `x-user-email` from currentUser, localStorage `monvian_user`, IndexedDB session, or active Firebase user.
 */
export async function getFreshAdminAuthHeaders(currentUser?: any): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (typeof window === 'undefined') return headers;

  let storedToken = '';
  let resolvedEmail = '';

  try {
    storedToken = (localStorage.getItem('monvian_token') || '').trim();
    const storedUserRaw = localStorage.getItem('monvian_user');
    const storedUser = storedUserRaw ? JSON.parse(storedUserRaw) : null;
    resolvedEmail = String(
      currentUser?.email ||
        currentUser?.whatsapp ||
        storedUser?.email ||
        storedUser?.whatsapp ||
        ''
    )
      .trim()
      .toLowerCase();
  } catch {}

  if (!storedToken || !resolvedEmail) {
    try {
      const persisted = await loadPersistentSession();
      if (!storedToken && persisted.token) {
        storedToken = String(persisted.token).trim();
      }
      if (!resolvedEmail && persisted.user) {
        resolvedEmail = String(
          persisted.user.email || persisted.user.whatsapp || ''
        )
          .trim()
          .toLowerCase();
      }
    } catch {}
  }

  try {
    const fbUser = auth?.currentUser;
    if (fbUser) {
      if (!resolvedEmail && fbUser.email) {
        resolvedEmail = fbUser.email.trim().toLowerCase();
      }
      // Prefer a fresh Firebase ID token if storedToken is empty or looks like an expiring JWT (not a signed mvn1. session token)
      if (!storedToken || (!storedToken.startsWith('mvn1.') && !storedToken.startsWith('mvs1.'))) {
        const freshIdToken = await fbUser.getIdToken(false);
        if (freshIdToken) {
          storedToken = freshIdToken;
        }
      }
    }
  } catch {}

  if (storedToken) {
    headers['Authorization'] = `Bearer ${storedToken}`;
  }
  if (resolvedEmail) {
    headers['x-user-email'] = resolvedEmail;
  }

  return headers;
}
