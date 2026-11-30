import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPageEntranceSession,
  visitPageInSession,
  shouldPageAnimateEntrance,
  hasVisitedPageInSession,
  normalizeEntrancePageKey,
} from './pageEntranceTracker';

test('normalizeEntrancePageKey maps all valid tabs and legacy chat alias', () => {
  assert.equal(normalizeEntrancePageKey('salvos'), 'salvos');
  assert.equal(normalizeEntrancePageKey('chat'), 'salvos');
  assert.equal(normalizeEntrancePageKey('explorar'), 'explorar');
  assert.equal(normalizeEntrancePageKey('roteiros'), 'roteiros');
  assert.equal(normalizeEntrancePageKey('buscar'), 'buscar');
  assert.equal(normalizeEntrancePageKey('perfil'), 'perfil');
  assert.equal(normalizeEntrancePageKey(undefined), 'salvos');
});

test('entering the app animates the opening page (salvos) once', () => {
  let session = createPageEntranceSession();
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), false);

  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), true);
  assert.equal(shouldPageAnimateEntrance(session, 'explorar'), false);
  assert.equal(hasVisitedPageInSession(session, 'salvos'), true);
  assert.equal(hasVisitedPageInSession(session, 'explorar'), false);

  // Re-visiting the currently active page is idempotent (keeps first-visit flag for Suspense mounts)
  const sameSession = visitPageInSession(session, 'salvos');
  assert.equal(sameSession, session);
  assert.equal(shouldPageAnimateEntrance(sameSession, 'salvos'), true);
});

test('every page animates on first visit and never replays when returning', () => {
  let session = createPageEntranceSession();

  // 1. User enters app -> salvos animates
  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), true);

  // 2. User visits explorar for the first time -> explorar animates
  session = visitPageInSession(session, 'explorar');
  assert.equal(shouldPageAnimateEntrance(session, 'explorar'), true);
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), false);

  // 3. User visits roteiros for the first time -> roteiros animates
  session = visitPageInSession(session, 'roteiros');
  assert.equal(shouldPageAnimateEntrance(session, 'roteiros'), true);

  // 4. User visits buscar for the first time -> buscar animates
  session = visitPageInSession(session, 'buscar');
  assert.equal(shouldPageAnimateEntrance(session, 'buscar'), true);

  // 5. User visits perfil for the first time -> perfil animates
  session = visitPageInSession(session, 'perfil');
  assert.equal(shouldPageAnimateEntrance(session, 'perfil'), true);

  // 6. Returning to ANY previously visited page must NOT animate
  for (const page of ['salvos', 'explorar', 'roteiros', 'buscar', 'perfil'] as const) {
    session = visitPageInSession(session, page);
    assert.equal(
      shouldPageAnimateEntrance(session, page),
      false,
      `Returning to "${page}" should not replay entrance animation`
    );
    assert.equal(hasVisitedPageInSession(session, page), true);
  }
});

test('returning to an earlier page mid-session does not prevent unvisited pages from animating', () => {
  let session = createPageEntranceSession();

  // Visit salvos -> explorar -> back to salvos
  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), true);

  session = visitPageInSession(session, 'explorar');
  assert.equal(shouldPageAnimateEntrance(session, 'explorar'), true);

  // Back to salvos: NO animation
  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), false);

  // Back to explorar: NO animation
  session = visitPageInSession(session, 'explorar');
  assert.equal(shouldPageAnimateEntrance(session, 'explorar'), false);

  // Visit roteiros for the first time: MUST animate!
  session = visitPageInSession(session, 'roteiros');
  assert.equal(shouldPageAnimateEntrance(session, 'roteiros'), true);

  // Leave and return to roteiros: NO animation!
  session = visitPageInSession(session, 'salvos');
  session = visitPageInSession(session, 'roteiros');
  assert.equal(shouldPageAnimateEntrance(session, 'roteiros'), false);
});

test('re-entering the app (fresh session) re-enables first-visit animations for all pages', () => {
  let session = createPageEntranceSession();
  session = visitPageInSession(session, 'salvos');
  session = visitPageInSession(session, 'explorar');
  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), false);

  // New app launch / re-entry
  session = createPageEntranceSession();
  session = visitPageInSession(session, 'salvos');
  assert.equal(shouldPageAnimateEntrance(session, 'salvos'), true);

  session = visitPageInSession(session, 'explorar');
  assert.equal(shouldPageAnimateEntrance(session, 'explorar'), true);
});
