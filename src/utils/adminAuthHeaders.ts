import { auth } from '../lib/firebase';

/**
 * Resolves fresh administrative authentication headers for /api/admin/* calls.
 * - Includes stored `monvian_token` or refreshes the active Firebase ID token when available
 *   (preventing 403 errors caused by expired 1-hour Firebase tokens).
 * - Includes `x-user-email` from currentUser, localStorage `monvian_user`, or active Firebase user.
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

  try {
    const fbUser = auth?.currentUser;
    if (fbUser) {
      if (!resolvedEmail && fbUser.email) {
        resolvedEmail = fbUser.email.trim().toLowerCase();
      }
      // Prefer a fresh Firebase ID token if storedToken is empty or looks like an expiring JWT (not a signed mvs1 session token)
      if (!storedToken || !storedToken.startsWith('mvs1.')) {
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
