export type EntrancePageKey =
  | 'salvos'
  | 'explorar'
  | 'roteiros'
  | 'buscar'
  | 'perfil';

export interface PageEntranceSessionState {
  /**
   * Pages whose first-visit entrance animation has already played and been left
   * during the current app session. Returning to any of these pages must NOT
   * replay the entrance animation.
   */
  completedPages: ReadonlySet<EntrancePageKey>;
  /**
   * The page currently on its very first visit in this app session (if any).
   * Keeping this true while the user remains on the page ensures lazy-loaded
   * Suspense views always receive `shouldAnimateEntrance = true` when they mount.
   */
  activeFirstVisitPage: EntrancePageKey | null;
  /** The currently active page in the main app (null while outside main app). */
  currentPage: EntrancePageKey | null;
}

/**
 * Normalizes any raw tab identifier (including legacy `'chat'`) into a canonical
 * `EntrancePageKey`.
 */
export function normalizeEntrancePageKey(tab: string | null | undefined): EntrancePageKey {
  switch (tab) {
    case 'explorar':
      return 'explorar';
    case 'roteiros':
      return 'roteiros';
    case 'buscar':
      return 'buscar';
    case 'perfil':
      return 'perfil';
    case 'salvos':
    case 'chat':
    default:
      return 'salvos';
  }
}

/**
 * Creates a fresh per-session entrance tracker (used on app launch or new login).
 */
export function createPageEntranceSession(): PageEntranceSessionState {
  return {
    completedPages: new Set<EntrancePageKey>(),
    activeFirstVisitPage: null,
    currentPage: null,
  };
}

/**
 * Records navigation to `page` inside the current app session.
 *
 * Rules:
 * - First visit to any page in the session marks it as `activeFirstVisitPage`
 *   so its entrance animation plays once.
 * - Navigating away from `currentPage` adds `currentPage` to `completedPages`.
 * - Returning to any page in `completedPages` sets `activeFirstVisitPage` to `null`
 *   so the page renders immediately with no entrance animation replay.
 * - Re-visiting the already-active page is a no-op (idempotent).
 */
export function visitPageInSession(
  state: PageEntranceSessionState,
  rawPage: string
): PageEntranceSessionState {
  const page = normalizeEntrancePageKey(rawPage);

  if (state.currentPage === page) {
    return state;
  }

  const nextCompleted = new Set<EntrancePageKey>(state.completedPages);
  if (state.currentPage !== null) {
    nextCompleted.add(state.currentPage);
  }

  const isFirstVisit = !nextCompleted.has(page);

  return {
    completedPages: nextCompleted,
    activeFirstVisitPage: isFirstVisit ? page : null,
    currentPage: page,
  };
}

/**
 * Returns `true` if `page` is currently on its first visit in the active app
 * session and should play its entrance animation.
 */
export function shouldPageAnimateEntrance(
  state: PageEntranceSessionState,
  rawPage: string
): boolean {
  const page = normalizeEntrancePageKey(rawPage);
  return state.currentPage === page && state.activeFirstVisitPage === page;
}

/**
 * Returns `true` if `page` has already been visited (either currently on its
 * first visit or already completed) in this session.
 */
export function hasVisitedPageInSession(
  state: PageEntranceSessionState,
  rawPage: string
): boolean {
  const page = normalizeEntrancePageKey(rawPage);
  return state.currentPage === page || state.completedPages.has(page);
}
