import { type FirebaseApp } from 'firebase/app';
import { 
  getFirestore, 
  initializeFirestore,
  type Firestore,
  type FirestoreSettings,
  doc, 
  setDoc, 
  getDoc, 
  getDocFromServer,
  getDocs, 
  collection, 
  deleteDoc,
  query,
  where,
  onSnapshot
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { app as firebaseApp, auth } from '../lib/firebase.ts';

// Force HTTP long-polling in browsers so buffering proxies, iOS Safari PWAs,
// mobile NATs, and preview iframes never stall WebChannel streams for 10 seconds.
// (Long-polling flags are browser-only and must not be passed in Node.js.)
const dbId = (firebaseConfig as any).firestoreDatabaseId;

function createResilientFirestore(appInstance: FirebaseApp, databaseId?: string): Firestore {
  const isBrowser = typeof window !== 'undefined';
  const settings: FirestoreSettings = isBrowser
    ? {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 20 },
        ignoreUndefinedProperties: true,
      }
    : {
        ignoreUndefinedProperties: true,
      };
  try {
    return databaseId
      ? initializeFirestore(appInstance, settings, databaseId)
      : initializeFirestore(appInstance, settings);
  } catch {
    return databaseId ? getFirestore(appInstance, databaseId) : getFirestore(appInstance);
  }
}

export const firestore = createResilientFirestore(firebaseApp, dbId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = typeof window !== 'undefined' ? auth?.currentUser : null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(isRetry = false): Promise<void> {
  if (typeof window === 'undefined') return;

  // Do not run server-only check while the device is offline; wait for connectivity to return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    window.addEventListener(
      'online',
      () => {
        void testConnection(false);
      },
      { once: true, passive: true }
    );
    return;
  }

  try {
    await getDocFromServer(doc(firestore, 'system_settings', '_health'));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      // Retry once after transport auto-detection settles before reporting a configuration error
      if (!isRetry && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        window.setTimeout(() => {
          void testConnection(true);
        }, 2500);
        return;
      }
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        console.warn('Firestore backend temporarily unreachable; operating with fallback until reconnected.');
      }
    }
  }
}
void testConnection();

let firestoreAvailable: boolean | null = null;

/**
 * Utility to run a promise with a timeout
 */
function withTimeout<T>(promise: Promise<T>, ms = 3000, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

/**
 * Checks whether Cloud Firestore database is active and reachable
 */
export async function isFirestoreReachable(): Promise<boolean> {
  if (firestoreAvailable !== null) return firestoreAvailable;
  try {
    const testDoc = doc(firestore, 'system_settings', '_health');
    await withTimeout(getDoc(testDoc), 2000, null);
    firestoreAvailable = true;
    return true;
  } catch (e) {
    try {
      const projectId = (firebaseConfig as any).projectId;
      if (!projectId) {
        firestoreAvailable = false;
        return false;
      }
      firestoreAvailable = true;
      return true;
    } catch (err) {
      firestoreAvailable = false;
      return false;
    }
  }
}

export interface FirestoreUser {
  id?: number;
  name: string;
  username?: string;
  username_normalized?: string;
  bio?: string;
  email: string;
  whatsapp?: string;
  password_hash?: string;
  role: string;
  avatar_url?: string;
  visits_count?: number;
  is_banned?: number;
  snow_enabled?: number;
  theme?: string;
  high_contrast?: number;
  onboarding_completed?: number;
  onboarding_step?: number;
  location_permission_granted?: number;
  motion_permission_granted?: number;
  last_access?: string;
  created_at?: string;
  firebase_uid?: string | null;
  auth_id?: string | null;
  welcome_card_seen?: number;
  globe_intro_seen?: number;
  map_tutorial_status?: 'pending' | 'completed' | 'skipped' | string;
  map_tutorial_updated_at?: string;
  campos_relationship?: string;
  next_trip_timing?: string;
  next_trip_date?: string;
  interest_categories?: string[] | string;
  travel_company?: string;
  location_preference?: string;
}

export interface FirestoreUserOnboarding {
  user_id?: string | number;
  user_email: string;
  campos_relationship?: string;
  next_trip_timing?: string;
  next_trip_date?: string;
  interest_categories?: string[];
  travel_company?: string;
  location_preference?: string;
  location_permission_granted?: number;
  onboarding_step?: number;
  onboarding_completed?: number;
  completed_at?: string;
  updated_at?: string;
}

export interface FirestoreSession {
  token: string;
  user_id: number;
  user_email: string;
  created_at: string;
}

export interface FirestoreSpot {
  id: string;
  name: string;
  popular_name?: string | null;
  short_name?: string;
  tag_label?: string;
  category: string;
  category_label?: string;
  lat: number;
  lng: number;
  image?: string | null;
  gallery?: string;
  gallery_metadata?: string;
  image_source?: string | null;
  image_rights?: string | null;
  description?: string | null;
  short_summary?: string | null;
  history_context?: string | null;
  tourist_tip?: string | null;
  visitor_recommendations?: string | null;
  important_notes?: string | null;
  rating?: number | null;
  review_count?: number;
  hours?: string | null;
  opening_days?: string | null;
  address?: string | null;
  neighborhood?: string | null;
  entry_fee?: string | null;
  free_entry_info?: string | null;
  parking_info?: string | null;
  average_visit_duration?: string | null;
  price_range?: string | null;
  price?: string | null;
  popular_times?: string | null;
  visitors_today?: number;
  badge?: string;
  highlighted?: number;
  is_active?: number;
  is_verified?: number;
  website?: string | null;
  phone?: string | null;
  instagram?: string | null;
  accessibility_info?: string | null;
  visitation_status?: string | null;
  info_source?: string | null;
  last_verified_at?: string | null;
  publish_status?: 'draft' | 'published';
  catalog_version?: number;
  maps_url?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FirestoreMapVisualIcon {
  id: string;
  name?: string;
  category: string;
  icon: string;
  latitude: number;
  longitude: number;
  color?: string;
  is_active: number;
  created_at?: string;
  updated_at?: string;
}

export interface FirestoreEvent {
  id: string;
  name: string;
  description?: string;
  image?: string;
  category?: string;
  date?: string;
  time?: string;
  address?: string;
  lat: number;
  lng: number;
  status?: string;
  highlighted?: number;
  created_at?: string;
}

// ----------------------------------------------------
// USERS & SESSIONS PERSISTENCE
// ----------------------------------------------------

export async function persistUserToFirestore(user: FirestoreUser): Promise<void> {
  if (!user.email) return;
  const cleanEmail = user.email.trim().toLowerCase();
  const isAdmin =
    ['lumoconvites@gmail.com', 'empresariomario@gmail.com', 'marioempresario@gmail.com', 'marioyesk@gmail.com'].includes(
      cleanEmail
    ) || user.role === 'admin';

  try {
    const userRef = doc(firestore, 'users', cleanEmail);
    const dataToSave: any = {
      name: user.name || '',
      username: user.username || cleanEmail.split('@')[0],
      email: cleanEmail,
      whatsapp: user.whatsapp || cleanEmail,
      role: isAdmin ? 'admin' : 'user',
      avatar_url: user.avatar_url || '/fotoperfil.png',
      visits_count: user.visits_count || 1,
      is_banned: user.is_banned || 0,
      snow_enabled: user.snow_enabled || 0,
      theme: user.theme || 'dark',
      high_contrast: user.high_contrast || 0,
      onboarding_completed: user.onboarding_completed !== undefined ? user.onboarding_completed : 1,
      onboarding_step: user.onboarding_step || 1,
      last_access: user.last_access || new Date().toISOString(),
      created_at: user.created_at || new Date().toISOString()
    };
    if (user.password_hash) {
      dataToSave.password_hash = user.password_hash;
    }
    if (user.auth_id || user.firebase_uid) {
      dataToSave.auth_id = user.auth_id || user.firebase_uid;
      dataToSave.firebase_uid = user.firebase_uid || user.auth_id;
    }
    if (user.location_permission_granted !== undefined) {
      dataToSave.location_permission_granted = user.location_permission_granted ? 1 : 0;
    }
    if (user.motion_permission_granted !== undefined) {
      dataToSave.motion_permission_granted = user.motion_permission_granted ? 1 : 0;
    }
    if (user.welcome_card_seen !== undefined) {
      dataToSave.welcome_card_seen = user.welcome_card_seen ? 1 : 0;
    }
    if (user.globe_intro_seen !== undefined) {
      dataToSave.globe_intro_seen = user.globe_intro_seen ? 1 : 0;
    }
    if (user.map_tutorial_status !== undefined) {
      const normalizedTutorial = String(user.map_tutorial_status).trim().toLowerCase();
      if (normalizedTutorial === 'pending' || normalizedTutorial === 'completed' || normalizedTutorial === 'skipped') {
        dataToSave.map_tutorial_status = normalizedTutorial;
      }
    }
    if (user.map_tutorial_updated_at !== undefined) {
      dataToSave.map_tutorial_updated_at = user.map_tutorial_updated_at;
    }
    if (user.campos_relationship !== undefined) {
      dataToSave.campos_relationship = user.campos_relationship;
    }
    if (user.next_trip_timing !== undefined) {
      dataToSave.next_trip_timing = user.next_trip_timing;
    }
    if (user.next_trip_date !== undefined) {
      dataToSave.next_trip_date = user.next_trip_date;
    }
    if (user.interest_categories !== undefined) {
      dataToSave.interest_categories = Array.isArray(user.interest_categories)
        ? user.interest_categories
        : user.interest_categories;
    }
    if (user.travel_company !== undefined) {
      dataToSave.travel_company = user.travel_company;
    }
    if (user.location_preference !== undefined) {
      dataToSave.location_preference = user.location_preference;
    }
    if (user.id) {
      dataToSave.id = user.id;
    }

    await withTimeout(setDoc(userRef, dataToSave, { merge: true }), 2500, null);
  } catch (err: any) {
    // Fail silently in background
  }
}

export async function persistUserOnboardingToFirestore(
  payload: FirestoreUserOnboarding
): Promise<void> {
  const cleanEmail = String(payload.user_email || '').trim().toLowerCase();
  if (!cleanEmail) return;
  const nowIso = new Date().toISOString();

  const record: Record<string, any> = {
    user_id: payload.user_id !== undefined ? String(payload.user_id) : '',
    user_email: cleanEmail,
    updated_at: payload.updated_at || nowIso,
  };

  if (payload.campos_relationship !== undefined) {
    record.campos_relationship = String(payload.campos_relationship || '');
  }
  if (payload.next_trip_timing !== undefined) {
    record.next_trip_timing = String(payload.next_trip_timing || '');
  }
  if (payload.next_trip_date !== undefined) {
    record.next_trip_date = String(payload.next_trip_date || '');
  }
  if (payload.interest_categories !== undefined) {
    record.interest_categories = Array.isArray(payload.interest_categories)
      ? payload.interest_categories
      : [];
  }
  if (payload.travel_company !== undefined) {
    record.travel_company = String(payload.travel_company || '');
  }
  if (payload.location_preference !== undefined) {
    record.location_preference = String(payload.location_preference || '');
  }
  if (payload.location_permission_granted !== undefined) {
    record.location_permission_granted = payload.location_permission_granted ? 1 : 0;
  }
  if (payload.onboarding_step !== undefined) {
    record.onboarding_step = Number(payload.onboarding_step || 1);
  }
  if (payload.onboarding_completed !== undefined) {
    record.onboarding_completed = payload.onboarding_completed ? 1 : 0;
  }
  if (payload.completed_at !== undefined) {
    record.completed_at = payload.completed_at;
  }

  try {
    const onboardingRef = doc(firestore, 'user_onboarding', cleanEmail);
    const userRef = doc(firestore, 'users', cleanEmail);
    await Promise.allSettled([
      withTimeout(setDoc(onboardingRef, record, { merge: true }), 2500, null),
      withTimeout(setDoc(userRef, record, { merge: true }), 2500, null),
    ]);
  } catch {}
}

export async function getUserOnboardingFromFirestore(
  email?: string
): Promise<FirestoreUserOnboarding | null> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  try {
    const onboardingRef = doc(firestore, 'user_onboarding', cleanEmail);
    const snap = await withTimeout(getDoc(onboardingRef), 2500, null as any);
    if (snap && snap.exists && snap.exists()) {
      const data = snap.data() || {};
      return {
        user_id: data.user_id || '',
        user_email: cleanEmail,
        campos_relationship: data.campos_relationship || '',
        next_trip_timing: data.next_trip_timing || '',
        next_trip_date: data.next_trip_date || '',
        interest_categories: Array.isArray(data.interest_categories)
          ? data.interest_categories
          : [],
        travel_company: data.travel_company || '',
        location_preference: data.location_preference || '',
        location_permission_granted: Number(data.location_permission_granted || 0),
        onboarding_step: Number(data.onboarding_step || 1),
        onboarding_completed:
          data.onboarding_completed !== undefined
            ? Number(data.onboarding_completed)
            : 0,
        completed_at: data.completed_at || '',
        updated_at: data.updated_at || '',
      };
    }

    const userRef = doc(firestore, 'users', cleanEmail);
    const uSnap = await withTimeout(getDoc(userRef), 2500, null as any);
    if (uSnap && uSnap.exists && uSnap.exists()) {
      const uData = uSnap.data() || {};
      if (
        uData.campos_relationship ||
        uData.next_trip_timing ||
        uData.travel_company ||
        (Array.isArray(uData.interest_categories) && uData.interest_categories.length > 0)
      ) {
        return {
          user_id: uData.id ? String(uData.id) : '',
          user_email: cleanEmail,
          campos_relationship: uData.campos_relationship || '',
          next_trip_timing: uData.next_trip_timing || '',
          next_trip_date: uData.next_trip_date || '',
          interest_categories: Array.isArray(uData.interest_categories)
            ? uData.interest_categories
            : [],
          travel_company: uData.travel_company || '',
          location_preference: uData.location_preference || '',
          location_permission_granted: Number(uData.location_permission_granted || 0),
          onboarding_step: Number(uData.onboarding_step || 1),
          onboarding_completed:
            uData.onboarding_completed !== undefined
              ? Number(uData.onboarding_completed)
              : 1,
          updated_at: uData.updated_at || '',
        };
      }
    }
  } catch {}
  return null;
}

function normalizeInterestList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || '').trim()).filter(Boolean);
      }
    } catch {}
    return trimmed
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

let cachedAllOnboardingMap: Map<string, FirestoreUserOnboarding> | null = null;
let cachedAllOnboardingAt = 0;
const ONBOARDING_CACHE_TTL_MS = 10000;

export async function getAllUserOnboardingFromFirestore(
  forceRefresh = false
): Promise<Map<string, FirestoreUserOnboarding>> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedAllOnboardingMap &&
    now - cachedAllOnboardingAt < ONBOARDING_CACHE_TTL_MS
  ) {
    return cachedAllOnboardingMap;
  }

  const mergedMap = new Map<string, FirestoreUserOnboarding>();

  try {
    const [obSnap, usersSnap] = await Promise.all([
      withTimeout(getDocs(collection(firestore, 'user_onboarding')), 3500, null as any),
      withTimeout(getDocs(collection(firestore, 'users')), 3500, null as any),
    ]);

    const mergeInto = (emailRaw: string, src: Record<string, any>, preferIncoming: boolean) => {
      const cleanEmail = String(emailRaw || '').trim().toLowerCase();
      if (!cleanEmail) return;

      const existing = mergedMap.get(cleanEmail);
      const incomingInterests = normalizeInterestList(src.interest_categories);
      const existingInterests = existing?.interest_categories || [];

      const pickStr = (incoming: any, current?: string) => {
        const inc = String(incoming || '').trim();
        const cur = String(current || '').trim();
        if (preferIncoming) return inc || cur;
        return cur || inc;
      };

      mergedMap.set(cleanEmail, {
        user_id: pickStr(src.user_id || src.id, existing?.user_id ? String(existing.user_id) : ''),
        user_email: cleanEmail,
        campos_relationship: pickStr(src.campos_relationship, existing?.campos_relationship),
        next_trip_timing: pickStr(src.next_trip_timing, existing?.next_trip_timing),
        next_trip_date: pickStr(src.next_trip_date, existing?.next_trip_date),
        interest_categories:
          preferIncoming
            ? incomingInterests.length > 0
              ? incomingInterests
              : existingInterests
            : existingInterests.length > 0
              ? existingInterests
              : incomingInterests,
        travel_company: pickStr(src.travel_company, existing?.travel_company),
        location_preference: pickStr(src.location_preference, existing?.location_preference),
        location_permission_granted: Number(
          src.location_permission_granted ?? existing?.location_permission_granted ?? 0
        ),
        onboarding_step: Number(src.onboarding_step ?? existing?.onboarding_step ?? 1),
        onboarding_completed:
          src.onboarding_completed !== undefined
            ? Number(src.onboarding_completed)
            : existing?.onboarding_completed !== undefined
              ? Number(existing.onboarding_completed)
              : 0,
        completed_at: pickStr(src.completed_at, existing?.completed_at),
        updated_at: pickStr(src.updated_at, existing?.updated_at),
      });
    };

    if (usersSnap && !usersSnap.empty) {
      usersSnap.forEach((docSnap: any) => {
        const data = docSnap.data() || {};
        const email = data.email || data.user_email || docSnap.id;
        if (
          data.campos_relationship ||
          data.next_trip_timing ||
          data.next_trip_date ||
          data.travel_company ||
          data.location_preference ||
          normalizeInterestList(data.interest_categories).length > 0
        ) {
          mergeInto(email, data, false);
        }
      });
    }

    if (obSnap && !obSnap.empty) {
      obSnap.forEach((docSnap: any) => {
        const data = docSnap.data() || {};
        const email = data.user_email || data.email || docSnap.id;
        mergeInto(email, data, true);
      });
    }

    cachedAllOnboardingMap = mergedMap;
    cachedAllOnboardingAt = now;
  } catch (err) {
    if (cachedAllOnboardingMap) return cachedAllOnboardingMap;
  }

  return mergedMap;
}

/**
 * Permanently registers that the first-access welcome card was presented to the authenticated user.
 * Syncs to SQLite server API, Firestore, and Supabase.
 */
export async function markWelcomeCardSeen(cleanEmail: string, token?: string): Promise<void> {
  const email = (cleanEmail || '').trim().toLowerCase();
  if (!email && !token) return;

  // 1. Update SQLite via backend endpoint
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const savedToken = token || localStorage.getItem('monvian_token');
    if (savedToken) {
      headers['Authorization'] = `Bearer ${savedToken}`;
    }
    await fetch('/api/auth/welcome-seen', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email })
    }).catch(() => {});
  } catch {}

  // 2. Update Firestore document
  if (email) {
    try {
      const userRef = doc(firestore, 'users', email);
      await withTimeout(
        setDoc(userRef, { welcome_card_seen: 1, updated_at: new Date().toISOString() }, { merge: true }),
        2500,
        null
      );
    } catch {}
  }
}

/**
 * Permanently registers that the post-onboarding 3D globe cinematic intro was completed by the authenticated user.
 * Syncs to backend API and Cloud Firestore.
 */
export async function markGlobeIntroSeen(cleanEmail: string, token?: string): Promise<void> {
  const email = (cleanEmail || '').trim().toLowerCase();
  if (!email && !token) return;

  // 1. Update backend endpoint
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const savedToken = token || localStorage.getItem('monvian_token');
    if (savedToken) {
      headers['Authorization'] = `Bearer ${savedToken}`;
    }
    await fetch('/api/auth/globe-intro-seen', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email })
    }).catch(() => {});
  } catch {}

  // 2. Update Firestore document
  if (email) {
    try {
      const userRef = doc(firestore, 'users', email);
      await withTimeout(
        setDoc(userRef, { globe_intro_seen: 1, updated_at: new Date().toISOString() }, { merge: true }),
        2500,
        null
      );
    } catch {}
  }
}

/**
 * Persists the interactive map onboarding tutorial status ('completed' | 'skipped')
 * strictly bound to the authenticated user across backend API and Cloud Firestore.
 */
export async function updateMapTutorialStatusInDb(
  status: 'completed' | 'skipped',
  cleanEmail?: string,
  token?: string
): Promise<any | null> {
  const email = (cleanEmail || '').trim().toLowerCase();
  const nextStatus: 'completed' | 'skipped' = status === 'skipped' ? 'skipped' : 'completed';
  const nowIso = new Date().toISOString();
  let updatedServerUser: any = null;

  // 1. Update authoritative backend session-authenticated user record
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const savedToken =
      token ||
      (typeof window !== 'undefined' ? window.localStorage?.getItem('monvian_token') : null);
    if (savedToken) {
      headers['Authorization'] = `Bearer ${savedToken}`;
    }
    const resp = await fetch('/api/user/map-tutorial', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ status: nextStatus }),
    });
    if (resp.ok) {
      const json = await resp.json().catch(() => null);
      if (json?.user) {
        updatedServerUser = json.user;
      }
    }
  } catch {}

  // 2. Update Firestore document scoped to user email
  if (email) {
    try {
      const userRef = doc(firestore, 'users', email);
      await withTimeout(
        setDoc(
          userRef,
          {
            map_tutorial_status: nextStatus,
            map_tutorial_updated_at: nowIso,
            updated_at: nowIso,
          },
          { merge: true }
        ),
        2500,
        null
      );
    } catch {}
  }

  return updatedServerUser;
}

/**
 * Permanently saves Location and Motion/Orientation permissions in:
 * 1. LocalStorage + Long-lived Browser Cookie
 * 2. Cloud Firestore (users/{email}, user_permissions/{email}, and user_permissions/global_device)
 * 3. Backend SQLite / Supabase Database (/api/user/permissions)
 */
export async function saveUserPermissionsToDatabase(params: {
  locationGranted?: boolean;
  motionGranted?: boolean;
  coords?: [number, number];
  email?: string;
}): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    const savedUserRaw = localStorage.getItem('monvian_user');
    const savedUser = savedUserRaw ? JSON.parse(savedUserRaw) : {};
    const cleanEmail = (params.email || savedUser?.email || savedUser?.whatsapp || '').trim().toLowerCase();

    if (params.locationGranted) {
      localStorage.setItem('monvian_location_permission_granted', 'true');
      localStorage.setItem('monvian_location_perm', 'true');
      document.cookie = 'monvian_location_granted=true; max-age=315360000; path=/; SameSite=Lax';
      savedUser.location_permission_granted = 1;
    }

    if (params.motionGranted) {
      localStorage.setItem('monvian_motion_permission_granted', 'true');
      localStorage.setItem('monvian_compass_permission_handled', 'true');
      document.cookie = 'monvian_motion_granted=true; max-age=315360000; path=/; SameSite=Lax';
      savedUser.motion_permission_granted = 1;
    }

    if (params.coords && Array.isArray(params.coords) && params.coords.length === 2) {
      localStorage.setItem('monvian_last_coords', JSON.stringify(params.coords));
    }

    const token = localStorage.getItem('monvian_token');
    if (savedUserRaw && token) {
      localStorage.setItem('monvian_user', JSON.stringify(savedUser));
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cleanEmail) headers['x-user-email'] = cleanEmail;

    fetch('/api/user/permissions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email: cleanEmail,
        locationGranted: params.locationGranted,
        motionGranted: params.motionGranted,
        coords: params.coords,
      }),
    }).catch(() => {});

    const permPayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (params.locationGranted) permPayload.location_permission_granted = 1;
    if (params.motionGranted) permPayload.motion_permission_granted = 1;
    if (params.coords && Array.isArray(params.coords) && params.coords.length === 2) {
      permPayload.last_lng = params.coords[0];
      permPayload.last_lat = params.coords[1];
    }

    if (cleanEmail) {
      await withTimeout(setDoc(doc(firestore, 'user_permissions', cleanEmail), permPayload, { merge: true }), 2500, null);
      await withTimeout(setDoc(doc(firestore, 'users', cleanEmail), permPayload, { merge: true }), 2500, null);
    }
  } catch {}
}

let inFlightPermSync: Promise<{
  locationGranted: boolean;
  motionGranted: boolean;
  coords?: [number, number] | null;
}> | null = null;

/**
 * Loads and restores saved permissions from the database (Backend SQLite + Cloud Firestore)
 * strictly for the currently authenticated user account.
 */
export async function syncPermissionsFromDatabase(email?: string): Promise<{
  locationGranted: boolean;
  motionGranted: boolean;
  coords?: [number, number] | null;
}> {
  if (typeof window === 'undefined') {
    return { locationGranted: false, motionGranted: false, coords: null };
  }

  if (inFlightPermSync && !email) {
    return inFlightPermSync;
  }

  const runSync = async () => {
    let locationGranted = false;
    let motionGranted = false;
    let coords: [number, number] | null = null;

    try {
      const savedUserRaw = localStorage.getItem('monvian_user');
      const savedUser = savedUserRaw ? JSON.parse(savedUserRaw) : {};
      const cleanEmail = (email || savedUser?.email || savedUser?.whatsapp || '').trim().toLowerCase();

      if (savedUser?.location_permission_granted === 1) locationGranted = true;
      if (savedUser?.motion_permission_granted === 1) motionGranted = true;

      if (cleanEmail) {
        const token = localStorage.getItem('monvian_token');
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;

        // 1. Check backend SQLite database for this user
        const res = await withTimeout(
          fetch(`/api/user/permissions?email=${encodeURIComponent(cleanEmail)}`, { headers }),
          2000,
          null as any
        );
        if (res && res.ok) {
          const data = await res.json();
          if (data.location_permission_granted === 1) locationGranted = true;
          if (data.motion_permission_granted === 1) motionGranted = true;
          if (Array.isArray(data.coords) && data.coords.length === 2) {
            coords = [Number(data.coords[0]), Number(data.coords[1])];
          }
        }

        // 2. Check Cloud Firestore strictly for this user's email
        const permSnap = await withTimeout(getDoc(doc(firestore, 'user_permissions', cleanEmail)), 2000, null as any);
        if (permSnap && permSnap.exists()) {
          const pData = permSnap.data();
          if (pData?.location_permission_granted === 1) locationGranted = true;
          if (pData?.motion_permission_granted === 1) motionGranted = true;
          if (typeof pData?.last_lng === 'number' && typeof pData?.last_lat === 'number') {
            coords = [pData.last_lng, pData.last_lat];
          }
        }

        const userSnap = await withTimeout(getDoc(doc(firestore, 'users', cleanEmail)), 2000, null as any);
        if (userSnap && userSnap.exists()) {
          const uData = userSnap.data();
          if (uData?.location_permission_granted === 1) locationGranted = true;
          if (uData?.motion_permission_granted === 1) motionGranted = true;
        }
      }

      // Never fabricate local browser geolocation or motion grants from cloud DB (Rule 9 & 10):
      // browser Permissions API / real device sensor response is the sole source of truth for this installation.
      if (coords) {
        localStorage.setItem('monvian_last_coords', JSON.stringify(coords));
      }
    } catch {}

    return { locationGranted, motionGranted, coords };
  };

  const p = runSync().finally(() => {
    inFlightPermSync = null;
  });
  if (!email) inFlightPermSync = p;
  return p;
}

export async function getUserFromFirestore(email: string): Promise<FirestoreUser | null> {
  if (!email) return null;
  const cleanEmail = email.trim().toLowerCase();

  // Primary: Cloud Firestore
  try {
    const userRef = doc(firestore, 'users', cleanEmail);
    const snap = await withTimeout(getDoc(userRef), 2500, null as any);
    if (snap && snap.exists && snap.exists()) {
      return snap.data() as FirestoreUser;
    }
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.GET, `users/${cleanEmail}`);
    }
  }

  return null;
}

export async function persistSessionToFirestore(token: string, userId: number, email: string): Promise<void> {
  if (!token) return;
  try {
    const sessionRef = doc(firestore, 'sessions', token);
    await withTimeout(setDoc(sessionRef, {
      token,
      user_id: userId,
      user_email: (email || '').trim().toLowerCase(),
      created_at: new Date().toISOString()
    }), 2500, null);
  } catch (err: any) {}
}

export async function getSessionFromFirestore(token: string): Promise<FirestoreSession | null> {
  if (!token) return null;
  try {
    const sessionRef = doc(firestore, 'sessions', token);
    const snap = await withTimeout(getDoc(sessionRef), 2500, null as any);
    if (snap && snap.exists && snap.exists()) {
      return snap.data() as FirestoreSession;
    }
  } catch (err: any) {}
  return null;
}

export async function deleteSessionFromFirestore(token: string): Promise<void> {
  if (!token) return;
  try {
    const sessionRef = doc(firestore, 'sessions', token);
    await withTimeout(deleteDoc(sessionRef), 2500, null);
  } catch (err: any) {}
}

// ----------------------------------------------------
// SPOTS PERSISTENCE
// ----------------------------------------------------

export async function persistSpotToFirestore(spot: FirestoreSpot | any): Promise<void> {
  if (!spot?.id) return;
  try {
    const spotRef = doc(firestore, 'spots', String(spot.id));
    await withTimeout(
      setDoc(
        spotRef,
        {
          ...spot,
          id: String(spot.id),
          catalog_version: Number(spot.catalog_version ?? spot.catalogVersion ?? 2),
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      ),
      3500,
      null
    );
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, `spots/${spot.id}`);
    }
    console.warn('[FirestoreSync] Failed to persist spot:', spot.id, err?.message);
  }
}

export async function deleteSpotFromFirestore(spotId: string): Promise<void> {
  if (!spotId) return;
  try {
    const spotRef = doc(firestore, 'spots', spotId);
    await withTimeout(deleteDoc(spotRef), 3500, null);
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, `spots/${spotId}`);
    }
    console.warn('[FirestoreSync] Failed to delete spot from Firestore:', spotId, err?.message);
  }
}

export async function fetchCloudSpots(options?: { includeDrafts?: boolean }): Promise<any[]> {
  try {
    const includeDrafts = Boolean(options?.includeDrafts);
    const spotsTarget = includeDrafts
      ? collection(firestore, 'spots')
      : query(collection(firestore, 'spots'), where('publish_status', '==', 'published'));
    const spotsSnap = await withTimeout(getDocs(spotsTarget), 3500, null as any);
    if (spotsSnap && !spotsSnap.empty) {
      return spotsSnap.docs
        .map((d: any) => ({ id: d.id, ...d.data() }))
        .filter((d: any) => Number(d.catalog_version ?? d.catalogVersion ?? 0) >= 2);
    }
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.LIST, 'spots');
    }
  }
  return [];
}

/**
 * Physically deletes legacy pre-cleanup documents (catalog_version < 2) from Cloud Firestore
 * when an authenticated admin opens the Spots Admin Panel.
 */
export async function purgeLegacyFirestoreSpots(): Promise<number> {
  if (!auth.currentUser) return 0;
  try {
    const snap = await withTimeout(getDocs(collection(firestore, 'spots')), 5000, null as any);
    if (!snap || snap.empty) return 0;
    let deleted = 0;
    for (const d of snap.docs) {
      const data = d.data() as any;
      if (Number(data?.catalog_version ?? 0) < 2) {
        try {
          await deleteDoc(doc(firestore, 'spots', d.id));
          deleted++;
        } catch {}
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}

export function subscribeToSpotsInFirestore(
  onUpdate: () => void,
  options?: { includeDrafts?: boolean }
): () => void {
  try {
    let initialized = false;
    const target = options?.includeDrafts
      ? collection(firestore, 'spots')
      : query(collection(firestore, 'spots'), where('publish_status', '==', 'published'));
    return onSnapshot(
      target,
      () => {
        if (!initialized) {
          initialized = true;
          return;
        }
        onUpdate();
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          try {
            handleFirestoreError(err, OperationType.LIST, 'spots');
          } catch {}
        }
      }
    );
  } catch {
    return () => {};
  }
}

// ----------------------------------------------------
// MAP VISUAL ICONS PERSISTENCE
// ----------------------------------------------------

export async function persistMapVisualIconToFirestore(icon: FirestoreMapVisualIcon | any): Promise<void> {
  if (!icon?.id) return;
  const nowIso = new Date().toISOString();
  const normalizedDoc = {
    id: String(icon.id),
    name: String(icon.name || icon.category || 'Ponto de Parada').slice(0, 120),
    category: String(icon.category || 'gas_station').slice(0, 80),
    icon: String(icon.icon || icon.category || 'map-pin').slice(0, 80),
    latitude: Number(icon.latitude),
    longitude: Number(icon.longitude),
    color: icon.color ? String(icon.color).slice(0, 16) : null,
    is_active: icon.is_active !== undefined ? (icon.is_active ? 1 : 0) : 1,
    created_at: icon.created_at || nowIso,
    updated_at: nowIso,
  };

  try {
    const iconRef = doc(firestore, 'map_visual_icons', normalizedDoc.id);
    await withTimeout(setDoc(iconRef, normalizedDoc, { merge: true }), 3000, null);
  } catch (err: any) {
    console.warn('[FirestoreSync] Failed to persist visual icon:', icon.id, err?.message);
  }
}

export async function deleteMapVisualIconFromFirestore(iconId: string): Promise<void> {
  if (!iconId) return;
  try {
    const iconRef = doc(firestore, 'map_visual_icons', iconId);
    await withTimeout(deleteDoc(iconRef), 3000, null);
  } catch (err: any) {
    console.warn('[FirestoreSync] Failed to delete visual icon from Firestore:', iconId, err?.message);
  }
}

export async function fetchCloudMapVisualIcons(): Promise<FirestoreMapVisualIcon[]> {
  try {
    const snap = await withTimeout(getDocs(collection(firestore, 'map_visual_icons')), 3500, null as any);
    if (snap && !snap.empty) {
      return snap.docs
        .map((d: any) => d.data() as FirestoreMapVisualIcon)
        .filter((i: any) => i && i.id && Number.isFinite(Number(i.latitude)) && Number.isFinite(Number(i.longitude)));
    }
  } catch {}
  return [];
}

export function subscribeToMapVisualIcons(
  onUpdate: (icons: FirestoreMapVisualIcon[]) => void
): () => void {
  try {
    const colRef = collection(firestore, 'map_visual_icons');
    return onSnapshot(
      colRef,
      (snap) => {
        if (snap.empty && snap.metadata?.fromCache) {
          return;
        }
        const list = snap.docs
          .map((d) => d.data() as FirestoreMapVisualIcon)
          .filter(
            (item) =>
              item &&
              item.id &&
              Number.isFinite(Number(item.latitude)) &&
              Number.isFinite(Number(item.longitude))
          )
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        onUpdate(list);
      },
      (err) => {
        console.warn('[FirestoreSync] Visual icons realtime listener notice:', err?.message);
      }
    );
  } catch {
    return () => {};
  }
}

// ----------------------------------------------------
// SYSTEM SETTINGS PERSISTENCE
// ----------------------------------------------------

export async function persistSystemSettingToFirestore(key: string, value: string): Promise<void> {
  if (!key) return;
  try {
    const settingRef = doc(firestore, 'system_settings', key);
    await withTimeout(setDoc(settingRef, {
      key,
      value: String(value),
      updated_at: new Date().toISOString()
    }, { merge: true }), 3000, null);
  } catch (err: any) {
    console.warn('[FirestoreSync] Failed to persist system setting:', key, err?.message);
  }
}

// ----------------------------------------------------
// EVENTS PERSISTENCE
// ----------------------------------------------------

export async function persistEventToFirestore(event: FirestoreEvent): Promise<void> {
  if (!event.id) return;
  try {
    const eventRef = doc(firestore, 'events', event.id);
    await withTimeout(setDoc(eventRef, {
      ...event,
      updated_at: new Date().toISOString()
    }, { merge: true }), 3000, null);
  } catch (err: any) {
    console.warn('[FirestoreSync] Failed to persist event:', event.id, err?.message);
  }
}

export async function deleteEventFromFirestore(eventId: string): Promise<void> {
  if (!eventId) return;
  try {
    const eventRef = doc(firestore, 'events', eventId);
    await withTimeout(deleteDoc(eventRef), 3000, null);
  } catch (err: any) {}
}

// ----------------------------------------------------
// FULL BIDIRECTIONAL REPLICATION ON SERVER BOOT
// ----------------------------------------------------

const PRIMARY_ADMIN_EMAILS = [
  'lumoconvites@gmail.com',
  'empresariomario@gmail.com',
  'marioempresario@gmail.com',
  'marioyesk@gmail.com',
];

export function isPrimaryAdmin(email?: string | null): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  return PRIMARY_ADMIN_EMAILS.includes(clean);
}

/**
 * Sanitizes any value into a valid SQLite3 binding (number, string, bigint, Buffer, or null).
 * Prevents "TypeError: SQLite3 can only bind numbers, strings, bigints, buffers, and null"
 * caused by booleans, undefined values, Firestore Timestamp objects, or complex structures.
 */
function toSqliteParam(val: any): string | number | bigint | Buffer | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return isNaN(val) ? null : val;
  if (typeof val === 'string') return val;
  if (typeof val === 'bigint') return val;
  if (Buffer.isBuffer(val)) return val;
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      try {
        return val.toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (typeof val.seconds === 'number') {
      return new Date(val.seconds * 1000).toISOString();
    }
    try {
      return JSON.stringify(val);
    } catch {
      return null;
    }
  }
  return String(val);
}

export async function syncDatabaseWithFirestore(sqliteDb: any): Promise<void> {
  console.log('[FirestoreSync] Starting durable sync: Cloud Firestore is the absolute authority...');
  
  try {
    // ----------------------------------------------------
    // 1. SYSTEM SETTINGS (Read from Cloud Firestore first!)
    // ----------------------------------------------------
    try {
      const defaultSettings: Record<string, string> = {
        community_url: 'https://chat.whatsapp.com/invite/monvian-campos',
        instagram_url: 'https://instagram.com/monvian.campos',
        support_phone: '+55 12 99123-4567',
        app_name: 'Monvian - Campos do Jordão',
        maintenance_mode: '0',
        map_center_lat: '-22.7290',
        map_center_lng: '-45.5830',
        map_zoom: '11.75',
        map_pitch: '52',
        map_bearing: '-13',
        map_default_mode: 'explorar'
      };

      const settingsSnap = await withTimeout(getDocs(collection(firestore, 'system_settings')), 5000, null as any);
      const foundCloudKeys = new Set<string>();

      const upsertSetting = sqliteDb.prepare('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)');

      if (settingsSnap && !settingsSnap.empty) {
        settingsSnap.forEach((docSnap: any) => {
          const data = docSnap.data();
          if (data && data.key && data.key !== '_health') {
            foundCloudKeys.add(data.key);
            upsertSetting.run(String(data.key), String(data.value ?? ''));
          }
        });
      }

      // Fill in any missing default settings that were never written to Firestore
      for (const [key, value] of Object.entries(defaultSettings)) {
        if (!foundCloudKeys.has(key)) {
          const existingLocal = sqliteDb.prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
          const finalVal = existingLocal ? String(existingLocal.value) : value;
          upsertSetting.run(key, finalVal);
          await persistSystemSettingToFirestore(key, finalVal);
        }
      }
    } catch (e) {
      console.warn('[FirestoreSync] Settings sync notice:', e);
    }

    // ----------------------------------------------------
    // 2. MAP VISUAL ICONS (Firmly anchored to GPS, Firestore Authority)
    // ----------------------------------------------------
    try {
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN name TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN icon TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN color TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN is_active INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE map_visual_icons ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP;`); } catch (e) {}

      const iconsSnap = await withTimeout(getDocs(collection(firestore, 'map_visual_icons')), 6000, null as any);
      const upsertIcon = sqliteDb.prepare(`
        INSERT INTO map_visual_icons (id, name, category, icon, latitude, longitude, color, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          category = excluded.category,
          icon = excluded.icon,
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          color = excluded.color,
          is_active = excluded.is_active,
          updated_at = excluded.updated_at
      `);

      if (iconsSnap && !iconsSnap.empty) {
        console.log(`[FirestoreSync] Restoring ${iconsSnap.size} map visual icons from Cloud Firestore...`);
        const validIconIds = new Set<string>();

        iconsSnap.forEach((docSnap: any) => {
          const icon = docSnap.data() as FirestoreMapVisualIcon;
          if (icon && icon.id && icon.category && !isNaN(Number(icon.latitude)) && !isNaN(Number(icon.longitude))) {
            validIconIds.add(icon.id);
            upsertIcon.run(
              toSqliteParam(icon.id),
              toSqliteParam(icon.name || icon.category),
              toSqliteParam(icon.category),
              toSqliteParam(icon.icon || icon.category),
              Number(icon.latitude),
              Number(icon.longitude),
              toSqliteParam(icon.color || null),
              icon.is_active !== undefined ? (icon.is_active ? 1 : 0) : 1,
              toSqliteParam(icon.created_at || new Date().toISOString()),
              toSqliteParam(icon.updated_at || new Date().toISOString())
            );
          }
        });

        // Delete any local SQLite visual icons that were removed by the admin
        const localIcons = sqliteDb.prepare('SELECT id FROM map_visual_icons').all() as { id: string }[];
        for (const local of localIcons) {
          if (!validIconIds.has(local.id)) {
            sqliteDb.prepare('DELETE FROM map_visual_icons WHERE id = ?').run(local.id);
          }
        }
      }
    } catch (e) {
      console.warn('[FirestoreSync] Map visual icons sync notice:', e);
    }

    // ----------------------------------------------------
    // 3. SPOTS (Tourist Spots / Points of Interest - Bidirectional v2 Catalog Sync)
    // ----------------------------------------------------
    try {
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN popular_times TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN visitors_today INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN badge TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN highlighted INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN is_verified INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN website TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN phone TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN short_name TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN tag_label TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN category_label TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN price_range TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN price TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN available_for_itinerary INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN duration_minutes INTEGER DEFAULT 90;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN tags TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN maps_url TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN is_active INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN short_summary TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN opening_days TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN entry_fee TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN instagram TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN accessibility_info TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN visitation_status TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN info_source TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN last_verified_at TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN publish_status TEXT DEFAULT 'draft';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN image_source TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN image_rights TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN gallery_metadata TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN catalog_version INTEGER DEFAULT 2;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN popular_name TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN history_context TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN neighborhood TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN free_entry_info TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN parking_info TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN average_visit_duration TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN visitor_recommendations TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE spots ADD COLUMN important_notes TEXT;`); } catch (e) {}

      // Only restore published v2 catalog spots from Firestore (never resurrect legacy pre-cleanup docs)
      const spotsSnap = await withTimeout(
        getDocs(query(collection(firestore, 'spots'), where('publish_status', '==', 'published'))),
        7000,
        null as any
      );

      const cloudV2Ids = new Set<string>();

      if (spotsSnap && !spotsSnap.empty) {
        const upsertSpot = sqliteDb.prepare(`
          INSERT INTO spots (
            id, name, popular_name, short_name, tag_label, category, category_label,
            lat, lng, image, gallery, gallery_metadata, image_source, image_rights,
            description, short_summary, history_context, tourist_tip, rating, review_count,
            hours, opening_days, address, neighborhood, entry_fee, free_entry_info,
            parking_info, average_visit_duration, price_range, price,
            website, phone, instagram, accessibility_info, visitor_recommendations, important_notes,
            visitation_status, info_source, last_verified_at, publish_status, catalog_version,
            badge, highlighted, is_active, is_verified, maps_url, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?
          )
          ON CONFLICT(id) DO UPDATE SET
            name = COALESCE(excluded.name, spots.name),
            popular_name = COALESCE(excluded.popular_name, spots.popular_name),
            short_name = COALESCE(excluded.short_name, spots.short_name),
            tag_label = COALESCE(excluded.tag_label, spots.tag_label),
            category = COALESCE(excluded.category, spots.category),
            category_label = COALESCE(excluded.category_label, spots.category_label),
            lat = excluded.lat,
            lng = excluded.lng,
            image = COALESCE(excluded.image, spots.image),
            gallery = CASE WHEN excluded.gallery IS NOT NULL AND excluded.gallery != '' AND excluded.gallery != '[]' THEN excluded.gallery ELSE spots.gallery END,
            gallery_metadata = CASE WHEN excluded.gallery_metadata IS NOT NULL AND excluded.gallery_metadata != '' AND excluded.gallery_metadata != '[]' THEN excluded.gallery_metadata ELSE spots.gallery_metadata END,
            image_source = COALESCE(excluded.image_source, spots.image_source),
            image_rights = COALESCE(excluded.image_rights, spots.image_rights),
            description = COALESCE(excluded.description, spots.description),
            short_summary = COALESCE(excluded.short_summary, spots.short_summary),
            history_context = COALESCE(excluded.history_context, spots.history_context),
            tourist_tip = COALESCE(excluded.tourist_tip, spots.tourist_tip),
            rating = COALESCE(excluded.rating, spots.rating),
            review_count = COALESCE(excluded.review_count, spots.review_count),
            hours = COALESCE(excluded.hours, spots.hours),
            opening_days = COALESCE(excluded.opening_days, spots.opening_days),
            address = COALESCE(excluded.address, spots.address),
            neighborhood = COALESCE(excluded.neighborhood, spots.neighborhood),
            entry_fee = COALESCE(excluded.entry_fee, spots.entry_fee),
            free_entry_info = COALESCE(excluded.free_entry_info, spots.free_entry_info),
            parking_info = COALESCE(excluded.parking_info, spots.parking_info),
            average_visit_duration = COALESCE(excluded.average_visit_duration, spots.average_visit_duration),
            price_range = COALESCE(excluded.price_range, spots.price_range),
            price = COALESCE(excluded.price, spots.price),
            website = COALESCE(excluded.website, spots.website),
            phone = COALESCE(excluded.phone, spots.phone),
            instagram = COALESCE(excluded.instagram, spots.instagram),
            accessibility_info = COALESCE(excluded.accessibility_info, spots.accessibility_info),
            visitor_recommendations = COALESCE(excluded.visitor_recommendations, spots.visitor_recommendations),
            important_notes = COALESCE(excluded.important_notes, spots.important_notes),
            visitation_status = COALESCE(excluded.visitation_status, spots.visitation_status),
            info_source = COALESCE(excluded.info_source, spots.info_source),
            last_verified_at = COALESCE(excluded.last_verified_at, spots.last_verified_at),
            publish_status = COALESCE(excluded.publish_status, spots.publish_status),
            catalog_version = excluded.catalog_version,
            badge = COALESCE(excluded.badge, spots.badge),
            highlighted = COALESCE(excluded.highlighted, spots.highlighted),
            is_active = COALESCE(excluded.is_active, spots.is_active),
            is_verified = COALESCE(excluded.is_verified, spots.is_verified),
            maps_url = COALESCE(excluded.maps_url, spots.maps_url),
            updated_at = COALESCE(excluded.updated_at, spots.updated_at)
        `);

        spotsSnap.forEach((docSnap: any) => {
          const s = docSnap.data() as FirestoreSpot;
          if (
            s &&
            s.id &&
            s.name &&
            Number(s.catalog_version ?? 0) >= 2 &&
            !isNaN(Number(s.lat)) &&
            !isNaN(Number(s.lng))
          ) {
            if (s.popular_name || s.neighborhood || s.history_context) {
              cloudV2Ids.add(String(s.id));
            }
            upsertSpot.run(
              toSqliteParam(s.id),
              toSqliteParam(s.name),
              toSqliteParam(s.popular_name ?? null),
              toSqliteParam(s.short_name || s.name),
              toSqliteParam(s.tag_label || s.name),
              toSqliteParam(s.category || 'attractions'),
              toSqliteParam(s.category_label || s.category),
              Number(s.lat),
              Number(s.lng),
              toSqliteParam(s.image ?? null),
              toSqliteParam(typeof s.gallery === 'string' ? s.gallery : JSON.stringify(s.gallery || [])),
              toSqliteParam(typeof s.gallery_metadata === 'string' ? s.gallery_metadata : JSON.stringify(s.gallery_metadata || [])),
              toSqliteParam(s.image_source ?? null),
              toSqliteParam(s.image_rights ?? null),
              toSqliteParam(s.description ?? null),
              toSqliteParam(s.short_summary ?? null),
              toSqliteParam(s.history_context ?? null),
              toSqliteParam(s.tourist_tip ?? null),
              s.rating !== null && s.rating !== undefined ? Number(s.rating) : null,
              Number(s.review_count || 0),
              toSqliteParam(s.hours ?? null),
              toSqliteParam(s.opening_days ?? null),
              toSqliteParam(s.address ?? null),
              toSqliteParam(s.neighborhood ?? null),
              toSqliteParam(s.entry_fee ?? s.price ?? null),
              toSqliteParam(s.free_entry_info ?? null),
              toSqliteParam(s.parking_info ?? null),
              toSqliteParam(s.average_visit_duration ?? null),
              toSqliteParam(s.price_range ?? null),
              toSqliteParam(s.entry_fee ?? s.price ?? null),
              toSqliteParam(s.website ?? null),
              toSqliteParam(s.phone ?? null),
              toSqliteParam(s.instagram ?? null),
              toSqliteParam(s.accessibility_info ?? null),
              toSqliteParam(s.visitor_recommendations ?? null),
              toSqliteParam(s.important_notes ?? null),
              toSqliteParam(s.visitation_status ?? null),
              toSqliteParam(s.info_source ?? null),
              toSqliteParam(s.last_verified_at ?? null),
              toSqliteParam(s.publish_status || 'draft'),
              Number(s.catalog_version ?? 2),
              toSqliteParam(s.badge || ''),
              Number(s.highlighted || 0),
              Number(s.is_active !== undefined ? (s.is_active ? 1 : 0) : 1),
              Number(s.is_verified !== undefined ? (s.is_verified ? 1 : 0) : 1),
              toSqliteParam(s.maps_url ?? null),
              toSqliteParam(s.created_at || new Date().toISOString()),
              toSqliteParam(s.updated_at || new Date().toISOString())
            );
          }
        });
      }

      // Replicate any local v2 SQLite spots that are missing in Cloud Firestore
      const localV2Rows = sqliteDb
        .prepare('SELECT * FROM spots WHERE COALESCE(catalog_version, 0) >= 2')
        .all() as any[];
      for (const localRow of localV2Rows) {
        if (!localRow?.id || cloudV2Ids.has(String(localRow.id))) continue;
        await persistSpotToFirestore(localRow).catch(() => {});
      }
    } catch (e) {
      console.warn('[FirestoreSync] Spots sync notice:', e);
    }

    // ----------------------------------------------------
    // 4. EVENTS (Firestore Authority)
    // ----------------------------------------------------
    try {
      const eventsSnap = await withTimeout(getDocs(collection(firestore, 'events')), 5000, null as any);
      if (eventsSnap && !eventsSnap.empty) {
        const validEventIds = new Set<string>();
        const upsertEvent = sqliteDb.prepare(`
          INSERT INTO events (id, name, description, image, category, date, time, address, lat, lng, status, highlighted, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            image = excluded.image,
            category = excluded.category,
            date = excluded.date,
            time = excluded.time,
            address = excluded.address,
            lat = excluded.lat,
            lng = excluded.lng,
            status = excluded.status,
            highlighted = excluded.highlighted
        `);

        eventsSnap.forEach((docSnap: any) => {
          const ev = docSnap.data() as FirestoreEvent;
          if (ev && ev.id && ev.name) {
            validEventIds.add(ev.id);
            upsertEvent.run(
              toSqliteParam(ev.id),
              toSqliteParam(ev.name),
              toSqliteParam(ev.description || ''),
              toSqliteParam(ev.image || ''),
              toSqliteParam(ev.category || 'Geral'),
              toSqliteParam(ev.date || ''),
              toSqliteParam(ev.time || ''),
              toSqliteParam(ev.address || ''),
              Number(ev.lat || -22.7290),
              Number(ev.lng || -45.5830),
              toSqliteParam(ev.status || 'active'),
              ev.highlighted ? 1 : 0,
              toSqliteParam(ev.created_at || new Date().toISOString())
            );
          }
        });

        // Delete any local events not in Firestore
        const localEvents = sqliteDb.prepare('SELECT id FROM events').all() as { id: string }[];
        for (const local of localEvents) {
          if (!validEventIds.has(local.id)) {
            sqliteDb.prepare('DELETE FROM events WHERE id = ?').run(local.id);
          }
        }
      }
    } catch (e) {
      console.warn('[FirestoreSync] Events sync notice:', e);
    }

    // ----------------------------------------------------
    // 5. USERS (Profiles, credentials, roles)
    // ----------------------------------------------------
    try {
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN username_normalized TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN username TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN bio TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN avatar_url TEXT;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN visits_count INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN is_banned INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN snow_enabled INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN rain_enabled INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN theme TEXT DEFAULT 'light';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN high_contrast INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN onboarding_completed INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN onboarding_step INTEGER DEFAULT 1;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN location_permission_granted INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN motion_permission_granted INTEGER DEFAULT 0;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN last_access DATETIME DEFAULT CURRENT_TIMESTAMP;`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN auth_id TEXT;`); } catch (e) {}
      try {
        sqliteDb.exec(`
          UPDATE users 
          SET username_normalized = LOWER(REPLACE(COALESCE(username, name, email, 'user'), ' ', ''))
          WHERE username_normalized IS NULL OR username_normalized = '';
        `);
      } catch (e) {}

      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN campos_relationship TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN next_trip_timing TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN next_trip_date TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN interest_categories TEXT DEFAULT '[]';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN travel_company TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN location_preference TEXT DEFAULT '';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN map_tutorial_status TEXT DEFAULT 'completed';`); } catch (e) {}
      try { sqliteDb.exec(`ALTER TABLE users ADD COLUMN map_tutorial_updated_at DATETIME;`); } catch (e) {}
      try {
        sqliteDb.exec(`
          CREATE TABLE IF NOT EXISTS user_onboarding (
            user_email TEXT PRIMARY KEY,
            user_id TEXT,
            campos_relationship TEXT DEFAULT '',
            next_trip_timing TEXT DEFAULT '',
            next_trip_date TEXT DEFAULT '',
            interest_categories TEXT DEFAULT '[]',
            travel_company TEXT DEFAULT '',
            location_preference TEXT DEFAULT '',
            location_permission_granted INTEGER DEFAULT 0,
            onboarding_step INTEGER DEFAULT 1,
            onboarding_completed INTEGER DEFAULT 0,
            completed_at DATETIME,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
        `);
      } catch (e) {}

      const [usersSnap, onboardingSnap] = await Promise.all([
        withTimeout(getDocs(collection(firestore, 'users')), 5000, null as any),
        withTimeout(getDocs(collection(firestore, 'user_onboarding')), 5000, null as any),
      ]);

      const cloudObByEmail = new Map<string, any>();
      if (onboardingSnap && !onboardingSnap.empty) {
        onboardingSnap.forEach((docSnap: any) => {
          const obData = docSnap.data() || {};
          const key = String(obData.user_email || obData.email || docSnap.id || '').trim().toLowerCase();
          if (key) cloudObByEmail.set(key, obData);
        });
      }

      if (usersSnap && !usersSnap.empty) {
        usersSnap.forEach((docSnap: any) => {
          const cloudUser = docSnap.data() as FirestoreUser;
          if (!cloudUser || !cloudUser.email || !cloudUser.password_hash) return;

          const cleanEmail = String(cloudUser.email).trim().toLowerCase();
          const targetRole = isPrimaryAdmin(cleanEmail) ? 'admin' : (cloudUser.role ? String(cloudUser.role) : 'user');
          const cloudOb = cloudObByEmail.get(cleanEmail) || {};

          const mergedRelationship = String(cloudOb.campos_relationship || cloudUser.campos_relationship || '').trim();
          const mergedTiming = String(cloudOb.next_trip_timing || cloudUser.next_trip_timing || '').trim();
          const mergedTripDate = String(cloudOb.next_trip_date || cloudUser.next_trip_date || '').trim();
          const mergedCompany = String(cloudOb.travel_company || cloudUser.travel_company || '').trim();
          const mergedLocPref = String(cloudOb.location_preference || cloudUser.location_preference || '').trim();
          const mergedInterestsList = (() => {
            const fromOb = normalizeInterestList(cloudOb.interest_categories);
            if (fromOb.length > 0) return fromOb;
            return normalizeInterestList(cloudUser.interest_categories);
          })();
          const mergedInterestsJson = JSON.stringify(mergedInterestsList);

          const rawCloudTutorial = String(cloudUser.map_tutorial_status || '').trim().toLowerCase();
          const explicitCloudTutorial =
            rawCloudTutorial === 'pending' || rawCloudTutorial === 'completed' || rawCloudTutorial === 'skipped'
              ? rawCloudTutorial
              : '';
          const resolvedCloudTutorial = explicitCloudTutorial || 'completed';

          const existingUser = sqliteDb.prepare('SELECT id, name, map_tutorial_status FROM users WHERE LOWER(email) = ? OR LOWER(whatsapp) = ?').get(cleanEmail, cleanEmail) as any;

          const normUsername = (cloudUser.username_normalized || cloudUser.username || cleanEmail.split('@')[0]).toLowerCase();

          if (!existingUser) {
            sqliteDb.prepare(`
              INSERT INTO users (
                name, username, username_normalized, email, whatsapp, password_hash, role, avatar_url,
                visits_count, is_banned, snow_enabled, theme, high_contrast, onboarding_completed, onboarding_step,
                location_permission_granted, motion_permission_granted,
                campos_relationship, next_trip_timing, next_trip_date, interest_categories, travel_company, location_preference,
                map_tutorial_status, map_tutorial_updated_at,
                last_access, created_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              toSqliteParam(cloudUser.name || cleanEmail.split('@')[0]),
              toSqliteParam(cloudUser.username || cleanEmail.split('@')[0]),
              toSqliteParam(normUsername),
              cleanEmail,
              toSqliteParam(cloudUser.whatsapp || cleanEmail),
              toSqliteParam(cloudUser.password_hash),
              targetRole,
              toSqliteParam(cloudUser.avatar_url || '/fotoperfil.png'),
              toSqliteParam(cloudUser.visits_count || 1),
              cloudUser.is_banned ? 1 : 0,
              cloudUser.snow_enabled ? 1 : 0,
              toSqliteParam(cloudUser.theme || 'light'),
              cloudUser.high_contrast ? 1 : 0,
              cloudUser.onboarding_completed !== undefined ? (cloudUser.onboarding_completed ? 1 : 0) : 1,
              Number(cloudOb.onboarding_step || cloudUser.onboarding_step || 1),
              cloudUser.location_permission_granted ? 1 : 0,
              cloudUser.motion_permission_granted ? 1 : 0,
              mergedRelationship,
              mergedTiming,
              mergedTripDate,
              mergedInterestsJson,
              mergedCompany,
              mergedLocPref,
              resolvedCloudTutorial,
              toSqliteParam(cloudUser.map_tutorial_updated_at || null),
              toSqliteParam(cloudUser.last_access || new Date().toISOString()),
              toSqliteParam(cloudUser.created_at || new Date().toISOString())
            );
          } else {
            const localTutorial = String(existingUser.map_tutorial_status || '').trim().toLowerCase();
            const finalTutorialStatus =
              localTutorial === 'completed' || localTutorial === 'skipped'
                ? localTutorial
                : explicitCloudTutorial === 'completed' || explicitCloudTutorial === 'skipped'
                  ? explicitCloudTutorial
                  : localTutorial === 'pending' || explicitCloudTutorial === 'pending'
                    ? 'pending'
                    : 'completed';

            sqliteDb.prepare(`
              UPDATE users 
              SET name = ?, username = COALESCE(?, username), username_normalized = COALESCE(?, username_normalized),
                  password_hash = ?, role = ?, avatar_url = ?, is_banned = ?,
                  location_permission_granted = CASE WHEN ? = 1 THEN 1 ELSE COALESCE(location_permission_granted, 0) END,
                  motion_permission_granted = CASE WHEN ? = 1 THEN 1 ELSE COALESCE(motion_permission_granted, 0) END,
                  campos_relationship = CASE WHEN ? != '' THEN ? ELSE COALESCE(campos_relationship, '') END,
                  next_trip_timing = CASE WHEN ? != '' THEN ? ELSE COALESCE(next_trip_timing, '') END,
                  next_trip_date = CASE WHEN ? != '' THEN ? ELSE COALESCE(next_trip_date, '') END,
                  interest_categories = CASE WHEN ? != '[]' THEN ? ELSE COALESCE(interest_categories, '[]') END,
                  travel_company = CASE WHEN ? != '' THEN ? ELSE COALESCE(travel_company, '') END,
                  location_preference = CASE WHEN ? != '' THEN ? ELSE COALESCE(location_preference, '') END,
                  map_tutorial_status = ?,
                  map_tutorial_updated_at = COALESCE(?, map_tutorial_updated_at)
              WHERE id = ?
            `).run(
              toSqliteParam(cloudUser.name || existingUser.name || cleanEmail.split('@')[0]),
              toSqliteParam(cloudUser.username || null),
              toSqliteParam(normUsername),
              toSqliteParam(cloudUser.password_hash),
              targetRole,
              toSqliteParam(cloudUser.avatar_url || '/fotoperfil.png'),
              cloudUser.is_banned ? 1 : 0,
              cloudUser.location_permission_granted ? 1 : 0,
              cloudUser.motion_permission_granted ? 1 : 0,
              mergedRelationship,
              mergedRelationship,
              mergedTiming,
              mergedTiming,
              mergedTripDate,
              mergedTripDate,
              mergedInterestsJson,
              mergedInterestsJson,
              mergedCompany,
              mergedCompany,
              mergedLocPref,
              mergedLocPref,
              finalTutorialStatus,
              toSqliteParam(cloudUser.map_tutorial_updated_at || null),
              existingUser.id
            );
          }
        });
      }

      // Also hydrate user_onboarding SQLite table from Firestore user_onboarding collection
      if (cloudObByEmail.size > 0) {
        const upsertObStmt = sqliteDb.prepare(`
          INSERT INTO user_onboarding (
            user_email, user_id, campos_relationship, next_trip_timing, next_trip_date,
            interest_categories, travel_company, location_preference,
            location_permission_granted, onboarding_step, onboarding_completed,
            completed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_email) DO UPDATE SET
            campos_relationship = CASE WHEN excluded.campos_relationship != '' THEN excluded.campos_relationship ELSE user_onboarding.campos_relationship END,
            next_trip_timing = CASE WHEN excluded.next_trip_timing != '' THEN excluded.next_trip_timing ELSE user_onboarding.next_trip_timing END,
            next_trip_date = CASE WHEN excluded.next_trip_date != '' THEN excluded.next_trip_date ELSE user_onboarding.next_trip_date END,
            interest_categories = CASE WHEN excluded.interest_categories != '[]' THEN excluded.interest_categories ELSE user_onboarding.interest_categories END,
            travel_company = CASE WHEN excluded.travel_company != '' THEN excluded.travel_company ELSE user_onboarding.travel_company END,
            location_preference = CASE WHEN excluded.location_preference != '' THEN excluded.location_preference ELSE user_onboarding.location_preference END,
            onboarding_step = COALESCE(excluded.onboarding_step, user_onboarding.onboarding_step),
            onboarding_completed = CASE WHEN excluded.onboarding_completed = 1 THEN 1 ELSE user_onboarding.onboarding_completed END,
            completed_at = COALESCE(excluded.completed_at, user_onboarding.completed_at),
            updated_at = COALESCE(excluded.updated_at, user_onboarding.updated_at)
        `);
        const updateUsersFromObStmt = sqliteDb.prepare(`
          UPDATE users
          SET campos_relationship = CASE WHEN ? != '' THEN ? ELSE COALESCE(campos_relationship, '') END,
              next_trip_timing = CASE WHEN ? != '' THEN ? ELSE COALESCE(next_trip_timing, '') END,
              next_trip_date = CASE WHEN ? != '' THEN ? ELSE COALESCE(next_trip_date, '') END,
              interest_categories = CASE WHEN ? != '[]' THEN ? ELSE COALESCE(interest_categories, '[]') END,
              travel_company = CASE WHEN ? != '' THEN ? ELSE COALESCE(travel_company, '') END,
              location_preference = CASE WHEN ? != '' THEN ? ELSE COALESCE(location_preference, '') END
          WHERE LOWER(email) = ? OR LOWER(whatsapp) = ?
        `);

        cloudObByEmail.forEach((obData, cleanEmail) => {
          try {
            const rel = String(obData.campos_relationship || '').trim();
            const timing = String(obData.next_trip_timing || '').trim();
            const tripDate = String(obData.next_trip_date || '').trim();
            const interestsJson = JSON.stringify(normalizeInterestList(obData.interest_categories));
            const company = String(obData.travel_company || '').trim();
            const locPref = String(obData.location_preference || '').trim();
            upsertObStmt.run(
              cleanEmail,
              String(obData.user_id || ''),
              rel,
              timing,
              tripDate,
              interestsJson,
              company,
              locPref,
              obData.location_permission_granted ? 1 : 0,
              Number(obData.onboarding_step || 1),
              obData.onboarding_completed ? 1 : 0,
              obData.completed_at || null,
              obData.updated_at || new Date().toISOString()
            );
            updateUsersFromObStmt.run(
              rel, rel,
              timing, timing,
              tripDate, tripDate,
              interestsJson, interestsJson,
              company, company,
              locPref, locPref,
              cleanEmail, cleanEmail
            );
          } catch {}
        });
      }

      // Enforce: empresariomario@gmail.com, marioempresario@gmail.com, and marioyesk@gmail.com are admin
      sqliteDb.prepare(`
        UPDATE users 
        SET role = CASE 
          WHEN LOWER(TRIM(COALESCE(email, ''))) IN ('empresariomario@gmail.com', 'marioempresario@gmail.com', 'marioyesk@gmail.com') 
            OR LOWER(TRIM(COALESCE(whatsapp, ''))) IN ('empresariomario@gmail.com', 'marioempresario@gmail.com', 'marioyesk@gmail.com')
            OR LOWER(TRIM(COALESCE(username, ''))) = 'marioyesk' THEN 'admin'
          ELSE role
        END
      `).run();

    } catch (e) {
      console.warn('[FirestoreSync] Users sync notice:', e);
    }

    try {
      sqliteDb.pragma('wal_checkpoint(TRUNCATE)');
    } catch (e) {}

    console.log('[FirestoreSync] Complete synchronization with Cloud Firestore finished successfully.');
  } catch (err: any) {
    console.error('[FirestoreSync] Error during database synchronization:', err?.message || err);
  }
}

export async function persistPrivacyRequestToFirestore(reqItem: {
  id: string;
  protocol: string;
  user_id?: string | number | null;
  user_email: string;
  user_name?: string;
  request_type: string;
  details?: string;
  status: string;
  created_at: string;
}): Promise<void> {
  try {
    const ref = doc(firestore, 'privacy_requests', reqItem.id);
    await withTimeout(setDoc(ref, reqItem, { merge: true }), 2500, null);
  } catch {}
}

export async function persistSupportTicketToFirestore(ticket: {
  id: string;
  protocol: string;
  user_id?: string | number | null;
  user_name: string;
  user_email: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  created_at: string;
}): Promise<void> {
  try {
    const ref = doc(firestore, 'support_tickets', ticket.id);
    await withTimeout(setDoc(ref, ticket, { merge: true }), 2500, null);
  } catch {}
}

export async function persistUserFavoritesToFirestore(params: {
  email?: string;
  userId?: string | number;
  itineraries: string[];
  spots: string[];
  places: string[];
}): Promise<void> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const docKey = cleanEmail || (params.userId ? `uid_${params.userId}` : '');
  if (!docKey) return;

  try {
    const ref = doc(firestore, 'user_favorites', docKey);
    await withTimeout(
      setDoc(
        ref,
        {
          user_id: params.userId ? String(params.userId) : '',
          user_email: cleanEmail,
          itineraries: Array.from(new Set(params.itineraries || [])),
          spots: Array.from(new Set(params.spots || [])),
          places: Array.from(new Set(params.places || [])),
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      ),
      2500,
      null
    );
  } catch {}
}

export async function getUserFavoritesFromFirestore(
  email?: string,
  userId?: string | number
): Promise<{ itineraries: string[]; spots: string[]; places: string[] } | null> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const docKey = cleanEmail || (userId ? `uid_${userId}` : '');
  if (!docKey) return null;

  try {
    const ref = doc(firestore, 'user_favorites', docKey);
    const snap = await withTimeout(getDoc(ref), 2500, null as any);
    if (snap && snap.exists && snap.exists()) {
      const data = snap.data() || {};
      return {
        itineraries: Array.isArray(data.itineraries) ? data.itineraries : [],
        spots: Array.isArray(data.spots) ? data.spots : [],
        places: Array.isArray(data.places) ? data.places : [],
      };
    }
  } catch {}
  return null;
}

export async function deleteUserAccountFromFirestore(email: string, deletionLog?: {
  id: string;
  protocol: string;
  account_ref_hash: string;
  reason?: string;
  deleted_at: string;
  legal_basis: string;
}): Promise<void> {
  const cleanEmail = (email || '').trim().toLowerCase();
  try {
    if (cleanEmail) {
      await withTimeout(deleteDoc(doc(firestore, 'users', cleanEmail)), 2500, null);
      await withTimeout(deleteDoc(doc(firestore, 'user_onboarding', cleanEmail)), 2500, null);
      await withTimeout(deleteDoc(doc(firestore, 'user_permissions', cleanEmail)), 2500, null);
      await withTimeout(deleteDoc(doc(firestore, 'user_favorites', cleanEmail)), 2500, null);
    }
    if (deletionLog) {
      await withTimeout(
        setDoc(doc(firestore, 'account_deletion_logs', deletionLog.id), deletionLog),
        2500,
        null
      );
    }
  } catch {}
}

// ----------------------------------------------------
// USER CUSTOM ITINERARIES PERSISTENCE (/user_itineraries/{id})
// ----------------------------------------------------

function compactDaysForCloudItinerary(days: any[]): any[] {
  if (!Array.isArray(days)) return [];
  return days.map((d: any) => ({
    id: d?.id || '',
    itineraryId: d?.itineraryId || '',
    dayNumber: Number(d?.dayNumber || 1),
    title: String(d?.title || ''),
    summary: String(d?.summary || ''),
    steps: Array.isArray(d?.steps)
      ? d.steps.map((s: any, sIdx: number) => ({
          id: s?.id || `step-${sIdx + 1}`,
          itineraryId: s?.itineraryId || '',
          dayId: s?.dayId || '',
          dayNumber: Number(s?.dayNumber || d?.dayNumber || 1),
          spotId: String(s?.spotId || s?.spot?.id || ''),
          stepOrder: Number(s?.stepOrder || sIdx + 1),
          suggestedTime: String(s?.suggestedTime || ''),
          durationMinutes: Number(s?.durationMinutes || 90),
          notes: String(s?.notes || ''),
          title: String(s?.title || s?.spotName || s?.spot?.name || ''),
          spotName: String(s?.spotName || s?.title || s?.spot?.name || ''),
          category: String(s?.category || s?.spot?.category || 'attractions'),
          categoryLabel: String(s?.categoryLabel || s?.spot?.categoryLabel || 'Atração'),
          description: String(s?.description || s?.spot?.description || '').slice(0, 600),
          image:
            typeof s?.image === 'string' && !s.image.startsWith('data:')
              ? s.image
              : typeof s?.spot?.image === 'string' && !s.spot.image.startsWith('data:')
                ? s.spot.image
                : '',
          lat: Number(s?.lat ?? s?.spot?.lat ?? -22.734),
          lng: Number(s?.lng ?? s?.spot?.lng ?? -45.591),
          distanceToNextKm: s?.distanceToNextKm ?? null,
          durationToNextMin: s?.durationToNextMin ?? null,
        }))
      : [],
  }));
}

export async function persistUserItineraryToFirestore(
  itinerary: any,
  meta?: { userId?: string | number | null; userEmail?: string | null; sessionId?: string | null }
): Promise<void> {
  if (!itinerary?.id) return;
  const cleanEmail = String(meta?.userEmail || '').trim().toLowerCase();
  const cleanSessionId = String(meta?.sessionId || '').trim();
  const numericUserId =
    meta?.userId !== undefined && meta?.userId !== null && !Number.isNaN(Number(meta.userId))
      ? Number(meta.userId)
      : null;

  try {
    const compactDays = compactDaysForCloudItinerary(itinerary.days || []);
    const coverStr =
      typeof itinerary.coverImage === 'string' && itinerary.coverImage.length < 450_000
        ? itinerary.coverImage
        : '';

    const docRef = doc(firestore, 'user_itineraries', String(itinerary.id));
    await withTimeout(
      setDoc(
        docRef,
        {
          id: String(itinerary.id),
          user_id: numericUserId,
          user_uid: meta?.userId ? String(meta.userId) : '',
          user_email: cleanEmail,
          session_id: cleanSessionId,
          title: String(itinerary.title || 'Meu Roteiro'),
          description: String(itinerary.description || ''),
          cover_image: coverStr,
          days_count: Number(itinerary.daysCount || compactDays.length || 1),
          places_count: Number(
            itinerary.placesCount ||
              compactDays.reduce((acc, d) => acc + (Array.isArray(d.steps) ? d.steps.length : 0), 0)
          ),
          is_user_created: itinerary.isUserCreated !== false && !itinerary.sourceItineraryId ? 1 : 0,
          source_itinerary_id: itinerary.sourceItineraryId || '',
          preferences_json: JSON.stringify({
            isUserCreated: itinerary.isUserCreated !== false && !itinerary.sourceItineraryId,
            sourceItineraryId: itinerary.sourceItineraryId || null,
            badgeText: itinerary.badgeText || 'Grátis',
          }),
          itinerary_data_json: JSON.stringify(compactDays),
          created_at: itinerary.createdAt || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      ),
      3500,
      null
    );
  } catch (err) {
    console.warn('[FirestoreSync] Could not persist user itinerary:', err);
  }
}

export async function fetchUserItinerariesFromFirestore(params: {
  email?: string | null;
  userId?: string | number | null;
  sessionId?: string | null;
}): Promise<any[]> {
  const cleanEmail = String(params?.email || '').trim().toLowerCase();
  const cleanUid = params?.userId !== undefined && params?.userId !== null ? String(params.userId).trim() : '';
  const cleanSession = String(params?.sessionId || '').trim();
  if (!cleanEmail && !cleanUid && !cleanSession) return [];

  try {
    const colRef = collection(firestore, 'user_itineraries');
    const queries: Promise<any>[] = [];

    if (cleanEmail) {
      queries.push(
        withTimeout(getDocs(query(colRef, where('user_email', '==', cleanEmail))), 3500, null as any)
      );
    }
    if (cleanUid && !Number.isNaN(Number(cleanUid))) {
      queries.push(
        withTimeout(getDocs(query(colRef, where('user_id', '==', Number(cleanUid)))), 3500, null as any)
      );
    } else if (cleanUid) {
      queries.push(
        withTimeout(getDocs(query(colRef, where('user_uid', '==', cleanUid))), 3500, null as any)
      );
    }
    if (cleanSession) {
      queries.push(
        withTimeout(getDocs(query(colRef, where('session_id', '==', cleanSession))), 3500, null as any)
      );
    }

    const snapshots = await Promise.all(queries);
    const byId = new Map<string, any>();

    for (const snap of snapshots) {
      if (!snap || typeof snap.forEach !== 'function') continue;
      snap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (!d || !d.id) return;
        let days: any[] = [];
        try {
          days = JSON.parse(d.itinerary_data_json || '[]');
        } catch {
          days = [];
        }
        let prefs: any = {};
        try {
          prefs = JSON.parse(d.preferences_json || '{}');
        } catch {}

        const isUserCreated =
          d.is_user_created === 1 ||
          (prefs.isUserCreated !== false && !d.source_itinerary_id && !prefs.sourceItineraryId);

        if (!isUserCreated || !Array.isArray(days) || days.length === 0) return;

        byId.set(String(d.id), {
          id: String(d.id),
          title: String(d.title || 'Meu Roteiro'),
          description: String(d.description || ''),
          coverImage: String(d.cover_image || ''),
          daysCount: Number(d.days_count || days.length || 1),
          placesCount:
            Number(d.places_count) ||
            days.reduce((acc, day) => acc + (Array.isArray(day.steps) ? day.steps.length : 0), 0),
          isUserCreated: true,
          isPremium: false,
          badgeText: 'Grátis',
          days,
          createdAt: d.created_at || new Date().toISOString(),
          updatedAt: d.updated_at || d.created_at || new Date().toISOString(),
        });
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return tb - ta;
    });
  } catch {
    return [];
  }
}

export async function deleteUserItineraryFromFirestore(itineraryId: string): Promise<void> {
  if (!itineraryId) return;
  try {
    await withTimeout(deleteDoc(doc(firestore, 'user_itineraries', String(itineraryId))), 2500, null);
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, `user_itineraries/${itineraryId}`);
    }
  }
}

// ----------------------------------------------------
// CURATED ITINERARIES & CATEGORIES (FIRESTORE PRIMARY)
// ----------------------------------------------------

export async function fetchItineraryCategoriesFromFirestore(): Promise<any[]> {
  try {
    const snap = await withTimeout(getDocs(collection(firestore, 'itinerary_categories')), 3500, null as any);
    if (!snap || snap.empty) return [];
    return snap.docs
      .map((d: any) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => Number(a.sort_order ?? a.sortOrder ?? 0) - Number(b.sort_order ?? b.sortOrder ?? 0));
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.LIST, 'itinerary_categories');
    }
    return [];
  }
}

export async function fetchCuratedItinerariesFromFirestore(): Promise<{
  itineraries: any[];
  days: any[];
  steps: any[];
  spots: any[];
}> {
  try {
    const [itinsSnap, daysSnap, stepsSnap, spotsSnap] = await Promise.all([
      withTimeout(getDocs(collection(firestore, 'itineraries')), 4000, null as any),
      withTimeout(getDocs(collection(firestore, 'itinerary_days')), 4000, null as any),
      withTimeout(getDocs(collection(firestore, 'itinerary_steps')), 4000, null as any),
      withTimeout(getDocs(collection(firestore, 'spots')), 4000, null as any),
    ]);
    return {
      itineraries: itinsSnap && !itinsSnap.empty ? itinsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [],
      days: daysSnap && !daysSnap.empty ? daysSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [],
      steps: stepsSnap && !stepsSnap.empty ? stepsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [],
      spots: spotsSnap && !spotsSnap.empty ? spotsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [],
    };
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.LIST, 'itineraries');
    }
    return { itineraries: [], days: [], steps: [], spots: [] };
  }
}

export async function persistCuratedItineraryToFirestore(
  itineraryRow: Record<string, any>,
  daysRows: Record<string, any>[],
  stepsRows: Record<string, any>[]
): Promise<void> {
  const itinId = String(itineraryRow.id || '').trim();
  if (!itinId) return;
  try {
    await setDoc(doc(firestore, 'itineraries', itinId), { ...itineraryRow, id: itinId }, { merge: true });
    for (const dayRow of daysRows) {
      if (!dayRow?.id) continue;
      await setDoc(doc(firestore, 'itinerary_days', String(dayRow.id)), dayRow, { merge: true });
    }
    for (const stepRow of stepsRows) {
      if (!stepRow?.id) continue;
      await setDoc(doc(firestore, 'itinerary_steps', String(stepRow.id)), stepRow, { merge: true });
    }
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, `itineraries/${itinId}`);
    }
    throw err;
  }
}

export async function deleteCuratedItineraryFromFirestore(itineraryId: string): Promise<void> {
  if (!itineraryId) return;
  try {
    await deleteDoc(doc(firestore, 'itineraries', itineraryId));
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, `itineraries/${itineraryId}`);
    }
    throw err;
  }
}

export function subscribeToItinerariesInFirestore(onUpdate: () => void): () => void {
  try {
    let initialized = false;
    return onSnapshot(
      collection(firestore, 'itineraries'),
      () => {
        if (!initialized) {
          initialized = true;
          return;
        }
        onUpdate();
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          try {
            handleFirestoreError(err, OperationType.LIST, 'itineraries');
          } catch {}
        }
      }
    );
  } catch {
    return () => {};
  }
}



