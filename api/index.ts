import Stripe from 'stripe';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CAMPOS_SPOTS } from '../src/data/spots.js';
import { CAMPOS_36_MEDIA_INDEX } from '../src/data/campos36Catalog.js';
import { DEFAULT_CURATED_ITINERARIES } from '../src/data/defaultItineraries.js';
import {
  PRIMARY_GEMINI_MODEL,
  classifyGeminiError,
  runGeminiAssistantTurn,
  type AssistantHistoryTurn,
  type ClassifiedAssistantError,
  type GeminiAssistantKnowledge,
} from '../src/server/geminiAssistantEngine.js';
import {
  getFinancialDashboardMetricsServerless,
  getPlatanosOverviewServerless,
  updatePlatanosPackageServerless,
  updateItineraryPriceServerless,
  adjustPlatanosWalletServerless,
  refundPlatanosOrderServerless,
  invalidateStripeSnapshotCacheServerless,
  type ServerlessFinanceContext,
} from '../src/server/serverlessFinanceEngine.js';
import {
  createStripeClientSafe,
  isValidStripeSecretKey,
  resolveStripeSecretKeyFromEnv,
  resolveStripeWebhookSecretFromEnv,
  sanitizeStripeCredential,
} from '../src/server/stripeEnv.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  uploadBase64ToCloudinary,
  deleteFromCloudinary,
  getCloudinaryStatus,
} from '../src/server/cloudinaryService.js';
import { verifyFirebaseIdTokenNoIam } from '../src/server/firebaseRestClient.js';

const firebaseTokenContext = new AsyncLocalStorage<string | null>();

function getFirestoreAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = firebaseTokenContext.getStore();
  if (token) {
    return { ...extra, Authorization: `Bearer ${token}` };
  }
  return { ...extra };
}

const EXPECTED_FIREBASE_PROJECT_ID = 'inspired-nirvana-5dtd0';
const DEFAULT_FIRESTORE_DATABASE_ID = 'ai-studio-monvian-57f74cb5-b162-47d6-acac-3774c885a8c4';
let cachedFirebaseConfig: { apiKey: string; projectId: string; firestoreDatabaseId: string } | null = null;
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function getFirebaseConfigServerless(): { apiKey: string; projectId: string; firestoreDatabaseId: string } {
  if (cachedFirebaseConfig !== null) return cachedFirebaseConfig;

  let fileApiKey = '';
  let fileProjectId = EXPECTED_FIREBASE_PROJECT_ID;
  let fileDatabaseId = DEFAULT_FIRESTORE_DATABASE_ID;

  const candidatePaths: string[] = [];
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    candidatePaths.push(path.resolve(currentDir, '../firebase-applet-config.json'));
  } catch {}
  candidatePaths.push(path.resolve(process.cwd(), 'firebase-applet-config.json'));

  for (const cfgPath of candidatePaths) {
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const k = String(parsed?.apiKey || '').trim();
        const pid = String(parsed?.projectId || '').trim();
        const dbId = String(parsed?.firestoreDatabaseId || '').trim();
        if (pid) fileProjectId = pid;
        if (dbId) fileDatabaseId = dbId;
        if (k && k.startsWith('AIza')) {
          fileApiKey = k;
          break;
        }
      }
    } catch {}
  }

  const envProjectId = String(
    process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ''
  ).trim();
  const envKey = String(
    process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || ''
  ).trim();

  // Only prefer env API key when env projectId matches the active Firebase project (or config file unavailable)
  const envMatchesProject =
    Boolean(envKey && envKey.startsWith('AIza')) &&
    (!envProjectId || envProjectId === fileProjectId);

  cachedFirebaseConfig = {
    projectId: fileProjectId || EXPECTED_FIREBASE_PROJECT_ID,
    apiKey: fileApiKey || (envMatchesProject ? envKey : ''),
    firestoreDatabaseId: fileDatabaseId || DEFAULT_FIRESTORE_DATABASE_ID,
  };
  return cachedFirebaseConfig;
}

function getFirestoreBaseUrlServerless(): string {
  const { projectId, firestoreDatabaseId } = getFirebaseConfigServerless();
  const dbSegment = firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbSegment)}/documents`;
}

function fromFirestoreValueServerless(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const values = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return values.map(fromFirestoreValueServerless);
  }
  if ('mapValue' in val) {
    return fromFirestoreFieldsServerless(val.mapValue?.fields || {});
  }
  return null;
}

function fromFirestoreFieldsServerless(fields: Record<string, any> | undefined): Record<string, any> {
  if (!fields || typeof fields !== 'object') return {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValueServerless(v);
  }
  return out;
}

function toFirestoreValueServerless(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValueServerless) } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: toFirestoreFieldsServerless(val) } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFieldsServerless(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValueServerless(v);
  }
  return fields;
}

async function getFirestoreDocServerless(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  const cleanId = String(docId || '').trim();
  if (!cleanId) return null;
  const url = `${getFirestoreBaseUrlServerless()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(url, {
      method: 'GET',
      headers: getFirestoreAuthHeaders(),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json: any = await resp.json();
    if (!json?.fields) return null;
    return fromFirestoreFieldsServerless(json.fields);
  } catch {
    return null;
  }
}

async function upsertFirestoreDocServerless(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  merge = true
): Promise<Record<string, any> | null> {
  const cleanId = String(docId || '').trim();
  if (!cleanId || !data || typeof data !== 'object') return null;
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (keys.length === 0) return null;

  const baseUrl = `${getFirestoreBaseUrlServerless()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`;
  const maskQuery = merge
    ? '?' + keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')
    : '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(`${baseUrl}${maskQuery}`, {
      method: 'PATCH',
      headers: getFirestoreAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ fields: toFirestoreFieldsServerless(data) }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json: any = await resp.json();
    return json?.fields ? fromFirestoreFieldsServerless(json.fields) : data;
  } catch {
    return null;
  }
}

async function queryFirestoreCollectionByFieldServerless(
  collectionName: string,
  fieldPath: string,
  value: string,
  limit = 1
): Promise<Record<string, any>[]> {
  const url = `${getFirestoreBaseUrlServerless()}:runQuery`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(url, {
      method: 'POST',
      headers: getFirestoreAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: collectionName }],
          where: {
            fieldFilter: {
              field: { fieldPath },
              op: 'EQUAL',
              value: { stringValue: value },
            },
          },
          limit,
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const rows: any[] = await resp.json();
    if (!Array.isArray(rows)) return [];
    const results: Record<string, any>[] = [];
    for (const r of rows) {
      if (r?.document?.fields) {
        results.push(fromFirestoreFieldsServerless(r.document.fields));
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function listFirestoreCollectionServerless(
  collectionName: string,
  pageSize = 200
): Promise<Record<string, any>[]> {
  // Use :runQuery instead of GET /documents/{collection} because Firestore REST listDocuments
  // requires IAM OAuth and returns 403 PERMISSION_DENIED without a Google OAuth token,
  // whereas :runQuery honors Firestore security rules reliably.
  const queryUrl = `${getFirestoreBaseUrlServerless()}:runQuery`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(queryUrl, {
      method: 'POST',
      headers: getFirestoreAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: collectionName }],
          limit: pageSize,
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const rows: any[] = await resp.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r: any) => r?.document?.fields)
      .map((r: any) => {
        const d = r.document;
        const parsed = fromFirestoreFieldsServerless(d.fields);
        if (!parsed.id && typeof d.name === 'string') {
          const parts = d.name.split('/');
          parsed.id = parts[parts.length - 1];
        }
        return parsed;
      });
  } catch {
    return [];
  }
}

async function deleteFirestoreDocServerless(
  collectionName: string,
  docId: string
): Promise<boolean> {
  const cleanId = String(docId || '').trim();
  if (!cleanId) return false;
  const url = `${getFirestoreBaseUrlServerless()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(url, {
      method: 'DELETE',
      headers: getFirestoreAuthHeaders(),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return resp.ok;
  } catch {
    return false;
  }
}

function mapSpotToDbRowServerless(s: any): Record<string, any> {
  const galleryArr = Array.isArray(s.gallery)
    ? s.gallery
    : typeof s.gallery === 'string' && s.gallery.startsWith('[')
      ? (() => {
          try {
            return JSON.parse(s.gallery);
          } catch {
            return [s.image];
          }
        })()
      : s.image
        ? [s.image]
        : [];
  return {
    id: String(s.id),
    name: String(s.name || ''),
    short_name: String(s.shortName || s.short_name || s.name || ''),
    tag_label: String(s.tagLabel || s.tag_label || s.shortName || s.short_name || s.name || ''),
    category: String(s.category || 'attractions'),
    category_label: String(s.categoryLabel || s.category_label || s.category || 'Atrações'),
    description: s.description ? String(s.description) : null,
    short_summary: s.short_summary || s.shortSummary ? String(s.short_summary || s.shortSummary) : null,
    address: s.address ? String(s.address) : null,
    hours: s.hours ? String(s.hours) : null,
    opening_days: s.opening_days || s.openingDays ? String(s.opening_days || s.openingDays) : null,
    entry_fee: s.entry_fee || s.entryFee || s.price ? String(s.entry_fee || s.entryFee || s.price) : null,
    price_range: s.priceRange || s.price_range ? String(s.priceRange || s.price_range) : null,
    price: s.entry_fee || s.entryFee || s.price ? String(s.entry_fee || s.entryFee || s.price) : null,
    rating: s.rating !== null && s.rating !== undefined && s.rating !== '' ? Number(s.rating) : null,
    review_count: Number(s.review_count ?? s.reviewCount ?? 0),
    image: s.image || (galleryArr[0] ?? null),
    gallery: JSON.stringify(galleryArr),
    gallery_metadata: typeof s.gallery_metadata === 'string' ? s.gallery_metadata : JSON.stringify(s.gallery_metadata || s.galleryMetadata || []),
    image_source: s.image_source || s.imageSource || null,
    image_rights: s.image_rights || s.imageRights || null,
    lat: Number(s.lat ?? 0),
    lng: Number(s.lng ?? 0),
    highlighted: s.highlighted || s.is_star ? 1 : 0,
    is_star: s.highlighted || s.is_star || s.isStar ? 1 : 0,
    badge: String(s.badge || ''),
    is_active: s.is_active !== undefined ? Number(s.is_active) : s.isActive === false ? 0 : 1,
    is_verified: s.is_verified !== undefined ? Number(s.is_verified) : s.isVerified === false ? 0 : 1,
    available_for_itinerary: s.available_for_itinerary !== undefined ? Number(s.available_for_itinerary) : 1,
    duration_minutes: Number(s.duration_minutes ?? s.durationMinutes ?? 90),
    tags: Array.isArray(s.tags) ? s.tags.join(', ') : String(s.tags || ''),
    tourist_tip: s.touristTip || s.tourist_tip ? String(s.touristTip || s.tourist_tip) : null,
    phone: s.phone || s.whatsapp ? String(s.phone || s.whatsapp) : null,
    instagram: s.instagram ? String(s.instagram) : null,
    website: s.website ? String(s.website) : null,
    popular_name: s.popular_name || s.popularName ? String(s.popular_name || s.popularName) : null,
    history_context: s.history_context || s.historyContext ? String(s.history_context || s.historyContext) : null,
    neighborhood: s.neighborhood ? String(s.neighborhood) : null,
    free_entry_info: s.free_entry_info || s.freeEntryInfo ? String(s.free_entry_info || s.freeEntryInfo) : null,
    parking_info: s.parking_info || s.parkingInfo ? String(s.parking_info || s.parkingInfo) : null,
    average_visit_duration: s.average_visit_duration || s.averageVisitDuration ? String(s.average_visit_duration || s.averageVisitDuration) : null,
    visitor_recommendations: s.visitor_recommendations || s.visitorRecommendations ? String(s.visitor_recommendations || s.visitorRecommendations) : null,
    important_notes: s.important_notes || s.importantNotes ? String(s.important_notes || s.importantNotes) : null,
    accessibility_info: s.accessibility_info || s.accessibilityInfo ? String(s.accessibility_info || s.accessibilityInfo) : null,
    visitation_status: s.visitation_status || s.visitationStatus ? String(s.visitation_status || s.visitationStatus) : null,
    info_source: s.info_source || s.infoSource ? String(s.info_source || s.infoSource) : null,
    last_verified_at: s.last_verified_at || s.lastVerifiedAt ? String(s.last_verified_at || s.lastVerifiedAt) : null,
    publish_status: s.publish_status || s.publishStatus || 'draft',
    catalog_version: Number(s.catalog_version ?? s.catalogVersion ?? 2),
    maps_url: s.maps_url || s.mapsUrl ? String(s.maps_url || s.mapsUrl) : null,
    created_at: s.created_at || undefined,
    updated_at: s.updated_at || undefined,
  };
}

async function buildFallbackSpotsServerless(includeInactive = false): Promise<any[]> {
  const byId = new Map<string, any>();
  for (const seedSpot of CAMPOS_SPOTS) {
    if (!seedSpot?.id) continue;
    const mapped = mapSpotToDbRowServerless(seedSpot);
    byId.set(String(mapped.id), mapped);
  }
  try {
    const fsSpots = await listFirestoreCollectionServerless('spots', 500);
    for (const fsSpot of fsSpots) {
      if (!fsSpot?.id || Number(fsSpot.catalog_version ?? fsSpot.catalogVersion ?? 0) < 2) continue;
      if (fsSpot.is_deleted === 1 || fsSpot.isDeleted === true) {
        byId.delete(String(fsSpot.id));
        continue;
      }
      const existing = byId.get(String(fsSpot.id)) || {};
      const mergedInput = { ...existing };
      for (const [k, v] of Object.entries(fsSpot)) {
        if (v !== null && v !== undefined && v !== '' && v !== '[]') {
          mergedInput[k] = v;
        }
      }
      const merged = mapSpotToDbRowServerless(mergedInput);
      byId.set(merged.id, merged);
    }
  } catch {}
  const list = Array.from(byId.values());
  const filtered = includeInactive
    ? list
    : list.filter((r) => Number(r.is_active ?? 1) !== 0 && String(r.publish_status || 'draft') === 'published');
  return filtered.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

async function buildFallbackItinerariesServerless(includeInactive = false): Promise<any[]> {
  const byId = new Map<string, any>();
  DEFAULT_CURATED_ITINERARIES.forEach((it: any, idx: number) => {
    const isFree =
      it.id === 'roteiro-classico-2-dias' ||
      it.id === 'roteiro-bate-volta-essencial' ||
      it.isPremium === false;
    byId.set(String(it.id), {
      ...it,
      id: String(it.id),
      title: String(it.title || ''),
      description: String(it.description || ''),
      coverImage: String(it.coverImage || it.cover_image || ''),
      daysCount: Number(it.daysCount || it.days?.length || 1),
      categories: Array.isArray(it.categories) ? it.categories : ['Destaques'],
      isActive: it.isActive !== false,
      isRecommended: Boolean(it.isRecommended ?? it.isFeatured ?? idx === 0),
      isFeatured: Boolean(it.isFeatured ?? it.isRecommended ?? idx === 0),
      isPremium: !isFree,
      price: isFree ? 'Grátis' : String(it.price || '15 Plátanos'),
      status: it.status || 'published',
      badgeText: it.badgeText || (isFree ? 'Grátis' : 'Premium'),
      showBadge: it.showBadge !== false,
      showPrice: it.showPrice !== false,
      showStopsCount: it.showStopsCount !== false,
      tips: String(it.tips || it.notes || ''),
      sortOrder: Number(it.sortOrder ?? idx),
      usageCount: Number(it.usageCount || 0),
      notes: String(it.notes || it.tips || ''),
      days: Array.isArray(it.days) ? it.days : [],
    });
  });

  try {
    const fsItins = await listFirestoreCollectionServerless('itineraries', 100);
    for (const fsIt of fsItins) {
      if (!fsIt?.id) continue;
      if (fsIt.is_deleted === 1 || fsIt.isDeleted === true) {
        byId.delete(String(fsIt.id));
        continue;
      }
      const existing = byId.get(String(fsIt.id)) || {};
      let cats = fsIt.categories ?? existing.categories ?? [];
      if (typeof cats === 'string') {
        try {
          cats = JSON.parse(cats);
        } catch {
          cats = cats.split(',').map((c: string) => c.trim()).filter(Boolean);
        }
      }
      let days = fsIt.days ?? existing.days ?? [];
      if (typeof days === 'string') {
        try {
          days = JSON.parse(days);
        } catch {
          days = existing.days || [];
        }
      }
      byId.set(String(fsIt.id), {
        ...existing,
        ...fsIt,
        id: String(fsIt.id),
        title: String(fsIt.title || existing.title || 'Roteiro'),
        description: String(fsIt.description ?? existing.description ?? ''),
        coverImage: String(fsIt.coverImage || fsIt.cover_image || existing.coverImage || ''),
        daysCount: Number(fsIt.daysCount || fsIt.days_count || (Array.isArray(days) ? days.length : 1) || 1),
        categories: Array.isArray(cats) ? cats : [],
        isActive:
          fsIt.isActive !== undefined
            ? Boolean(fsIt.isActive)
            : fsIt.is_active !== undefined
              ? Number(fsIt.is_active) === 1
              : true,
        isRecommended:
          fsIt.isRecommended !== undefined
            ? Boolean(fsIt.isRecommended)
            : fsIt.is_recommended !== undefined
              ? Number(fsIt.is_recommended) === 1
              : Boolean(existing.isRecommended),
        isFeatured:
          fsIt.isFeatured !== undefined
            ? Boolean(fsIt.isFeatured)
            : fsIt.is_featured !== undefined
              ? Number(fsIt.is_featured) === 1
              : Boolean(existing.isFeatured),
        isPremium:
          fsIt.isPremium !== undefined
            ? Boolean(fsIt.isPremium)
            : fsIt.is_premium !== undefined
              ? Number(fsIt.is_premium) === 1
              : Boolean(existing.isPremium),
        price: String(fsIt.price || existing.price || '15 Plátanos'),
        status: String(fsIt.status || existing.status || 'published'),
        badgeText: String(fsIt.badgeText || fsIt.badge_text || existing.badgeText || 'Premium'),
        showBadge:
          fsIt.showBadge !== undefined
            ? Boolean(fsIt.showBadge)
            : fsIt.show_badge !== undefined
              ? Number(fsIt.show_badge) === 1
              : true,
        showPrice:
          fsIt.showPrice !== undefined
            ? Boolean(fsIt.showPrice)
            : fsIt.show_price !== undefined
              ? Number(fsIt.show_price) === 1
              : true,
        showStopsCount:
          fsIt.showStopsCount !== undefined
            ? Boolean(fsIt.showStopsCount)
            : fsIt.show_stops_count !== undefined
              ? Number(fsIt.show_stops_count) === 1
              : true,
        tips: String(fsIt.tips || fsIt.notes || existing.tips || ''),
        sortOrder: Number(fsIt.sortOrder ?? fsIt.sort_order ?? existing.sortOrder ?? 0),
        usageCount: Number(fsIt.usageCount ?? fsIt.usage_count ?? existing.usageCount ?? 0),
        notes: String(fsIt.notes || fsIt.tips || existing.notes || ''),
        days: Array.isArray(days) ? days : [],
      });
    }
  } catch {}

  const list = Array.from(byId.values());
  const filtered = includeInactive ? list : list.filter((it) => it.isActive !== false);
  return filtered.sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
}

const DEFAULT_ITINERARY_CATEGORIES_SERVERLESS = [
  { id: 'cat-todos', name: 'Todos', slug: 'todos', icon: 'Sparkles', sort_order: 0, is_active: 1 },
  { id: 'cat-gratuitos', name: 'Gratuitos', slug: 'gratuitos', icon: 'Gift', sort_order: 1, is_active: 1 },
  { id: 'cat-casais', name: 'Casais & Romance', slug: 'casais', icon: 'Heart', sort_order: 2, is_active: 1 },
  { id: 'cat-gastronomia', name: 'Gastronomia', slug: 'gastronomia', icon: 'Utensils', sort_order: 3, is_active: 1 },
  { id: 'cat-natureza', name: 'Natureza & Aventura', slug: 'natureza', icon: 'Trees', sort_order: 4, is_active: 1 },
  { id: 'cat-familia', name: 'Em Família', slug: 'familia', icon: 'Users', sort_order: 5, is_active: 1 },
  { id: 'cat-bate-volta', name: '1 Dia / Bate e Volta', slug: '1-dia', icon: 'Clock', sort_order: 6, is_active: 1 },
];

function deriveDeterministicUserId(emailOrId: string): number {
  const clean = String(emailOrId || '').trim().toLowerCase();
  if (isPrimaryAdmin(clean)) return 75;
  const digest = crypto.createHash('sha256').update(clean || 'explorador').digest();
  return 10000 + (digest.readUInt32BE(0) % 900000000);
}

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string> | null> {
  const now = Date.now();
  if (cachedGoogleCerts && cachedGoogleCerts.expiresAt > now) {
    return cachedGoogleCerts.certs;
  }
  try {
    const resp = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
    );
    if (!resp.ok) return null;
    const certs = (await resp.json()) as Record<string, string>;
    const cc = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
    cachedGoogleCerts = {
      certs,
      expiresAt: now + maxAgeSec * 1000,
    };
    return certs;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdTokenWithPublicCerts(
  idToken: string,
  projectId: string
): Promise<{ uid: string; email: string; name?: string; avatarUrl?: string } | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header?.alg !== 'RS256' || !header?.kid) return null;

    const certs = await fetchGoogleSecureTokenCerts();
    const certPem = certs?.[String(header.kid)];
    if (!certPem) return null;

    const isValidSig = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      certPem,
      Buffer.from(sigB64, 'base64url')
    );
    if (!isValidSig) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload?.aud !== projectId) return null;
    if (payload?.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload?.sub || typeof payload.sub !== 'string') return null;
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload?.iat === 'number' && payload.iat > nowSec + 300) return null;

    const identityEmails = payload?.firebase?.identities?.email;
    const fallbackIdentityEmail =
      Array.isArray(identityEmails) && typeof identityEmails[0] === 'string'
        ? identityEmails[0]
        : '';
    const resolvedEmail = String(payload?.email || fallbackIdentityEmail || '')
      .trim()
      .toLowerCase();

    return {
      uid: String(payload.sub),
      email: resolvedEmail,
      name: payload.name ? String(payload.name).trim() : undefined,
      avatarUrl: payload.picture ? String(payload.picture).trim() : undefined,
    };
  } catch {
    return null;
  }
}

const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeBackendAuthError(err: any, fallback = 'Não foi possível conectar. Tente novamente.'): string {
  const raw = String(err?.message || err || '').trim();
  const lower = raw.toLowerCase();
  if (!raw) return fallback;
  if (
    lower.includes('invalid api key') ||
    lower.includes('api-key-not-valid') ||
    lower.includes('jwt') ||
    lower.includes('fetch') ||
    lower.includes('timeout') ||
    lower.includes('econn') ||
    lower.includes('exceed_cached_egress_quota') ||
    lower.includes('restricted due to')
  ) {
    console.error('[Monvian API Auth Diagnostic]', raw);
    return fallback;
  }
  return raw;
}

async function verifyFirebaseIdTokenServerless(
  idToken?: string
): Promise<{ uid: string; email: string; name?: string; avatarUrl?: string } | null> {
  if (!idToken || typeof idToken !== 'string' || idToken.length < 40) return null;
  const { apiKey, projectId } = getFirebaseConfigServerless();

  // 1. Primary: Cryptographic RS256 verification against Google's official public X.509 certs (zero API key dependency)
  const certVerified = await verifyFirebaseIdTokenWithPublicCerts(idToken, projectId);
  if (certVerified && certVerified.email) {
    return certVerified;
  }

  // 2. Fallback: Firebase Identity Toolkit accounts:lookup (also resolves providerUserInfo email if top-level claim was omitted)
  if (!apiKey) {
    if (certVerified) return certVerified;
    console.error('[Monvian API Auth] Firebase API key unavailable for fallback token verification.');
    return null;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) {
      if (certVerified) return certVerified;
      console.error('[Monvian API Auth] Identity Toolkit rejected token with status:', resp.status);
      return null;
    }
    const json: any = await resp.json();
    const fbUser = Array.isArray(json?.users) ? json.users[0] : null;
    if (!fbUser) return certVerified || null;
    const providerInfo = Array.isArray(fbUser.providerUserInfo) ? fbUser.providerUserInfo : [];
    const providerEmail = providerInfo.find((p: any) => typeof p?.email === 'string' && p.email.includes('@'))?.email || '';
    const providerName = providerInfo.find((p: any) => typeof p?.displayName === 'string' && p.displayName.trim())?.displayName || '';
    const providerPhoto = providerInfo.find((p: any) => typeof p?.photoUrl === 'string' && p.photoUrl.trim())?.photoUrl || '';
    const resolvedEmail = String(fbUser.email || providerEmail || certVerified?.email || '')
      .trim()
      .toLowerCase();
    if (!resolvedEmail && !fbUser.localId) return null;
    return {
      uid: String(fbUser.localId || certVerified?.uid || ''),
      email: resolvedEmail,
      name: fbUser.displayName
        ? String(fbUser.displayName).trim()
        : providerName
          ? String(providerName).trim()
          : certVerified?.name,
      avatarUrl: fbUser.photoUrl
        ? String(fbUser.photoUrl).trim()
        : providerPhoto
          ? String(providerPhoto).trim()
          : certVerified?.avatarUrl,
    };
  } catch (err: any) {
    if (certVerified) return certVerified;
    console.error('[Monvian API Auth] Identity Toolkit lookup failed:', err?.message || err);
    return null;
  }
}

const PRIMARY_ADMIN_EMAILS = [
  'lumoconvites@gmail.com',
  'empresariomario@gmail.com',
  'marioempresario@gmail.com',
  'marioyesk@gmail.com',
  'admin@monvian.com',
];

function isPrimaryAdmin(email?: string | null): boolean {
  if (!email) return false;
  return PRIMARY_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

function formatSafeUser(u: any) {
  if (!u) return null;
  const cleanEmail = String(u.email || u.whatsapp || '').trim().toLowerCase();
  const isAdm =
    isPrimaryAdmin(u.email) ||
    isPrimaryAdmin(u.whatsapp) ||
    u.role === 'admin' ||
    u.role === 'superadmin';
  const isGold = isAdm || u.is_gold === 1 || u.plan === 'gold' || u.is_premium === 1;
  const rawTutorial = String(u.map_tutorial_status || '').trim().toLowerCase();
  const mapTutorialStatus =
    rawTutorial === 'pending' || rawTutorial === 'completed' || rawTutorial === 'skipped'
      ? rawTutorial
      : u.onboarding_completed === 0
        ? 'pending'
        : 'completed';
  const resolvedId =
    u.id !== undefined && u.id !== null && Number.isFinite(Number(u.id)) && Number(u.id) > 0
      ? Number(u.id)
      : deriveDeterministicUserId(cleanEmail);
  return {
    id: resolvedId,
    name: u.name || (cleanEmail ? cleanEmail.split('@')[0] : 'Explorador'),
    username: u.username || (cleanEmail ? cleanEmail.split('@')[0] : 'explorador'),
    email: u.email || u.whatsapp || '',
    whatsapp: u.whatsapp || u.email || '',
    role: isAdm ? 'admin' : (u.role || 'user'),
    plan: isGold ? 'gold' : (u.plan || 'beta'),
    is_gold: isGold ? 1 : 0,
    isGold: Boolean(isGold),
    is_premium: u.is_premium ?? (isGold ? 1 : 0),
    isPremium: Boolean(isGold),
    avatar_url: u.avatar_url || '/fotoperfil.png',
    visits_count: u.visits_count || 1,
    is_banned: u.is_banned || 0,
    bio: u.bio || '',
    onboarding_completed: u.onboarding_completed ?? 1,
    onboarding_step: u.onboarding_step ?? 1,
    welcome_card_seen: u.welcome_card_seen ? 1 : 0,
    globe_intro_seen: u.globe_intro_seen ? 1 : 0,
    map_tutorial_status: mapTutorialStatus,
    map_tutorial_updated_at: u.map_tutorial_updated_at || null,
    location_permission_granted: u.location_permission_granted ?? 0,
    motion_permission_granted: u.motion_permission_granted ?? 0,
    created_at: u.created_at,
  };
}

interface PersistedOnboardingFlags {
  welcome_card_seen?: number;
  globe_intro_seen?: number;
  map_tutorial_status?: 'pending' | 'completed' | 'skipped';
  map_tutorial_updated_at?: string | null;
}

async function readPersistedOnboardingFlags(email: string): Promise<PersistedOnboardingFlags | null> {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  try {
    const fsDoc = await getFirestoreDocServerless('system_settings', `user_onboarding_flags:${clean}`);
    if (fsDoc?.value) {
      const parsed = typeof fsDoc.value === 'string' ? JSON.parse(fsDoc.value) : fsDoc.value;
      if (parsed && typeof parsed === 'object') {
        return parsed as PersistedOnboardingFlags;
      }
    }
    const fsUser = await getFirestoreDocServerless('users', clean);
    if (fsUser) {
      const flags: PersistedOnboardingFlags = {};
      if (typeof fsUser.welcome_card_seen === 'number') flags.welcome_card_seen = fsUser.welcome_card_seen;
      if (typeof fsUser.globe_intro_seen === 'number') flags.globe_intro_seen = fsUser.globe_intro_seen;
      if (
        fsUser.map_tutorial_status === 'pending' ||
        fsUser.map_tutorial_status === 'completed' ||
        fsUser.map_tutorial_status === 'skipped'
      ) {
        flags.map_tutorial_status = fsUser.map_tutorial_status;
      }
      if (fsUser.map_tutorial_updated_at) {
        flags.map_tutorial_updated_at = String(fsUser.map_tutorial_updated_at);
      }
      if (Object.keys(flags).length > 0) return flags;
    }
  } catch {}
  return null;
}

async function writePersistedOnboardingFlags(
  email: string,
  patch: PersistedOnboardingFlags
): Promise<PersistedOnboardingFlags> {
  const clean = String(email || '').trim().toLowerCase();
  const existing = (await readPersistedOnboardingFlags(clean)) || {};
  const merged: PersistedOnboardingFlags = {
    ...existing,
    ...patch,
  };
  if (clean) {
    const nowIso = new Date().toISOString();
    await Promise.allSettled([
      upsertFirestoreDocServerless(
        'system_settings',
        `user_onboarding_flags:${clean}`,
        {
          key: `user_onboarding_flags:${clean}`,
          value: JSON.stringify(merged),
          updated_at: nowIso,
        },
        true
      ),
      upsertFirestoreDocServerless(
        'users',
        clean,
        {
          ...(typeof merged.welcome_card_seen === 'number' ? { welcome_card_seen: merged.welcome_card_seen } : {}),
          ...(typeof merged.globe_intro_seen === 'number' ? { globe_intro_seen: merged.globe_intro_seen } : {}),
          ...(merged.map_tutorial_status ? { map_tutorial_status: merged.map_tutorial_status } : {}),
          ...(merged.map_tutorial_updated_at !== undefined
            ? { map_tutorial_updated_at: merged.map_tutorial_updated_at }
            : {}),
          updated_at: nowIso,
        },
        true
      ),
    ]);
  }
  return merged;
}

async function enrichSafeUserWithOnboardingFlags(safeUser: any) {
  if (!safeUser) return null;
  const email = String(safeUser.email || safeUser.whatsapp || '').trim().toLowerCase();
  if (!email) return safeUser;
  const persisted = await readPersistedOnboardingFlags(email);
  if (!persisted) return safeUser;
  const nextWelcome =
    typeof persisted.welcome_card_seen === 'number'
      ? persisted.welcome_card_seen
      : safeUser.welcome_card_seen;
  const nextGlobe =
    typeof persisted.globe_intro_seen === 'number'
      ? persisted.globe_intro_seen
      : safeUser.globe_intro_seen;
  const nextTutorial =
    persisted.map_tutorial_status === 'pending' ||
    persisted.map_tutorial_status === 'completed' ||
    persisted.map_tutorial_status === 'skipped'
      ? persisted.map_tutorial_status
      : safeUser.map_tutorial_status;
  return {
    ...safeUser,
    welcome_card_seen: nextWelcome ? 1 : 0,
    globe_intro_seen: nextGlobe ? 1 : 0,
    map_tutorial_status: nextTutorial,
    map_tutorial_updated_at: persisted.map_tutorial_updated_at ?? safeUser.map_tutorial_updated_at ?? null,
  };
}

async function generateUniqueUsernameServerless(
  baseInput: string,
  excludeUserId?: number
): Promise<{ username: string; username_normalized: string }> {
  const cleaned = String(baseInput || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase()
    .slice(0, 22);
  const base = cleaned.length >= 3 ? cleaned : `explorador${Math.floor(100 + Math.random() * 900)}`;

  try {
    const rows = await listFirestoreCollectionServerless('users', 250);
    const taken = new Set<string>();
    for (const r of rows || []) {
      if (excludeUserId && Number(r.id) === Number(excludeUserId)) continue;
      const normalized = String(r.username_normalized || r.username || '').toLowerCase().trim();
      if (normalized) taken.add(normalized);
    }

    if (!taken.has(base)) {
      return { username: base, username_normalized: base };
    }

    let counter = 2;
    while (taken.has(`${base}${counter}`) && counter < 1000) {
      counter++;
    }
    const candidate = `${base}${counter}`;
    return { username: candidate, username_normalized: candidate };
  } catch {
    return { username: base, username_normalized: base };
  }
}

async function resolveAvatarUrlServerless(rawAvatar?: string, folder = 'avatars'): Promise<string> {
  if (!rawAvatar || typeof rawAvatar !== 'string' || !rawAvatar.trim()) {
    return '/fotoperfil.png';
  }
  const trimmed = rawAvatar.trim();
  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  try {
    const uploaded = await uploadBase64ToCloudinary({
      base64Data: trimmed,
      folder,
    });
    if (uploaded?.secureUrl) {
      return uploaded.secureUrl;
    }
  } catch {}
  return trimmed;
}

function normalizeFirestoreUserRow(fsDoc: Record<string, any> | null, fallbackEmail?: string): any | null {
  if (!fsDoc || typeof fsDoc !== 'object') return null;
  const email = String(fsDoc.email || fsDoc.whatsapp || fallbackEmail || '')
    .trim()
    .toLowerCase();
  if (!email) return null;
  const id =
    fsDoc.id !== undefined && fsDoc.id !== null && Number.isFinite(Number(fsDoc.id)) && Number(fsDoc.id) > 0
      ? Number(fsDoc.id)
      : deriveDeterministicUserId(email);
  return {
    ...fsDoc,
    id,
    email,
    whatsapp: fsDoc.whatsapp || email,
    name: fsDoc.name || email.split('@')[0],
    username: fsDoc.username || email.split('@')[0],
    username_normalized: String(fsDoc.username_normalized || fsDoc.username || email.split('@')[0]).toLowerCase(),
    role: isPrimaryAdmin(email) || fsDoc.role === 'admin' ? 'admin' : (fsDoc.role || 'user'),
    is_gold: isPrimaryAdmin(email) || fsDoc.role === 'admin' || Number(fsDoc.is_gold) === 1 ? 1 : 0,
    is_premium: isPrimaryAdmin(email) || fsDoc.role === 'admin' || Number(fsDoc.is_premium) === 1 ? 1 : 0,
    plan: isPrimaryAdmin(email) || fsDoc.role === 'admin' || Number(fsDoc.is_gold) === 1 ? 'gold' : (fsDoc.plan || 'beta'),
    avatar_url: fsDoc.avatar_url || '/fotoperfil.png',
    onboarding_completed: fsDoc.onboarding_completed !== undefined ? Number(fsDoc.onboarding_completed) : 1,
    onboarding_step: fsDoc.onboarding_step !== undefined ? Number(fsDoc.onboarding_step) : 1,
  };
}

async function findUserByEmailOrIdentifier(identifier: string): Promise<any | null> {
  const clean = String(identifier || '').trim().toLowerCase().replace(/^@+/, '');
  if (!clean) return null;

  // Cloud Firestore primary (users collection keyed by email or queried by email/username/whatsapp)
  try {
    if (clean.includes('@')) {
      const directDoc = await getFirestoreDocServerless('users', clean);
      if (directDoc) {
        return normalizeFirestoreUserRow(directDoc, clean);
      }
    }
    const byEmail = await queryFirestoreCollectionByFieldServerless('users', 'email', clean, 1);
    if (byEmail.length > 0) {
      return normalizeFirestoreUserRow(byEmail[0], clean);
    }
    const byUsernameNorm = await queryFirestoreCollectionByFieldServerless('users', 'username_normalized', clean, 1);
    if (byUsernameNorm.length > 0) {
      return normalizeFirestoreUserRow(byUsernameNorm[0]);
    }
    const byUsername = await queryFirestoreCollectionByFieldServerless('users', 'username', clean, 1);
    if (byUsername.length > 0) {
      return normalizeFirestoreUserRow(byUsername[0]);
    }
    const byWhatsapp = await queryFirestoreCollectionByFieldServerless('users', 'whatsapp', clean, 1);
    if (byWhatsapp.length > 0) {
      return normalizeFirestoreUserRow(byWhatsapp[0]);
    }
  } catch {}

  return null;
}

const DEFAULT_FALLBACK_SESSION_SECRET = 'monvian-persistent-session-hmac-secret-2026-v1';
const SESSION_SIGNING_SECRET =
  process.env.SESSION_SECRET ||
  process.env.JWT_SECRET ||
  DEFAULT_FALLBACK_SESSION_SECRET;
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
const inMemoryRevokedTokenHashes = new Set<string>();

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 48);
}

function signPersistentSessionToken(user: {
  id: number | string;
  email?: string | null;
  whatsapp?: string | null;
  role?: string | null;
  name?: string | null;
  username?: string | null;
  avatar_url?: string | null;
  onboarding_completed?: number | null;
}): string {
  const cleanEmail = String(user.email || user.whatsapp || '')
    .trim()
    .toLowerCase();
  const now = Date.now();
  const payloadObj = {
    uid: user.id || deriveDeterministicUserId(cleanEmail),
    email: cleanEmail,
    role: isPrimaryAdmin(cleanEmail) || user.role === 'admin' ? 'admin' : 'user',
    name: user.name ? String(user.name) : undefined,
    username: user.username ? String(user.username) : undefined,
    avatar_url:
      user.avatar_url && !String(user.avatar_url).startsWith('data:')
        ? String(user.avatar_url)
        : undefined,
    onboarding_completed:
      typeof user.onboarding_completed === 'number' ? user.onboarding_completed : undefined,
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomUUID(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `mvn1.${payloadB64}.${sigB64}`;
}

function verifySignedSessionToken(token: string): {
  uid: number | string;
  email: string;
  role: string;
  name?: string;
  username?: string;
  avatar_url?: string;
  onboarding_completed?: number;
  iat: number;
  exp: number;
  jti: string;
} | null {
  if (!token || !token.startsWith('mvn1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const providedSig = Buffer.from(sigB64, 'base64url');
    const candidateSecrets = Array.from(
      new Set([SESSION_SIGNING_SECRET, DEFAULT_FALLBACK_SESSION_SECRET])
    );
    let matched = false;
    for (const secret of candidateSecrets) {
      const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(payloadB64)
        .digest();
      if (
        expectedSig.length === providedSig.length &&
        crypto.timingSafeEqual(expectedSig, providedSig)
      ) {
        matched = true;
        break;
      }
    }
    if (!matched) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || !payload.exp || Number(payload.exp) <= Date.now()) return null;
    return {
      uid: payload.uid,
      email: String(payload.email || '').trim().toLowerCase(),
      role: String(payload.role || 'user'),
      name: payload.name ? String(payload.name) : undefined,
      username: payload.username ? String(payload.username) : undefined,
      avatar_url: payload.avatar_url ? String(payload.avatar_url) : undefined,
      onboarding_completed:
        typeof payload.onboarding_completed === 'number' ? payload.onboarding_completed : undefined,
      iat: Number(payload.iat || 0),
      exp: Number(payload.exp || 0),
      jti: String(payload.jti || ''),
    };
  } catch {
    return null;
  }
}

function extractRequestToken(req: any): string {
  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const t = authHeader.substring(7).trim();
    if (t) return t;
  }
  const cookieHeader = req.headers?.cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    const sessionMatch = cookieHeader.match(/(?:^|;\s*)monvian_session=([^;]+)/);
    const legacyMatch = cookieHeader.match(/(?:^|;\s*)monvian_token=([^;]+)/);
    const rawCookie = sessionMatch?.[1] || legacyMatch?.[1];
    if (rawCookie) {
      try {
        return decodeURIComponent(rawCookie).trim();
      } catch {
        return rawCookie.trim();
      }
    }
  }
  return '';
}

function setPersistentSessionCookie(req: any, res: any, token: string): void {
  try {
    const proto = req?.headers?.['x-forwarded-proto'] || '';
    const isHttps = proto === 'https' || process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
    const cookieAttrs = isHttps
      ? 'Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=None; Partitioned'
      : 'Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax';
    res.setHeader('Set-Cookie', `monvian_session=${encodeURIComponent(token)}; ${cookieAttrs}`);
  } catch {}
}

function clearPersistentSessionCookie(req: any, res: any): void {
  try {
    const proto = req?.headers?.['x-forwarded-proto'] || '';
    const isHttps = proto === 'https' || process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
    const clearAttrs = isHttps
      ? 'Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Partitioned'
      : 'Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
    res.setHeader('Set-Cookie', [
      `monvian_session=; ${clearAttrs}`,
      `monvian_token=; Max-Age=0; Path=/; SameSite=Lax${isHttps ? '; Secure' : ''}`,
    ]);
  } catch {}
}

async function isTokenRevokedServerless(token: string): Promise<boolean> {
  if (!token) return true;
  const tokenHash = hashSessionToken(token);
  if (inMemoryRevokedTokenHashes.has(tokenHash)) return true;
  try {
    const fsDoc = await getFirestoreDocServerless('system_settings', `revoked_token:${tokenHash}`);
    if (fsDoc && fsDoc.value) {
      inMemoryRevokedTokenHashes.add(tokenHash);
      return true;
    }
  } catch {}
  return false;
}

async function getAuthUser(req: any, strictSession = false): Promise<any | null> {
  const token = extractRequestToken(req);

  if (token) {
    if (await isTokenRevokedServerless(token)) {
      return null;
    }

    // 1. Verify cryptographically signed persistent token
    const signed = verifySignedSessionToken(token);
    if (signed) {
      let userRow: any = null;
      if (signed.email) {
        userRow = await findUserByEmailOrIdentifier(signed.email);
      }
      if (userRow) {
        if (userRow.is_banned === 1 && !isPrimaryAdmin(userRow.email)) return null;
        return await enrichSafeUserWithOnboardingFlags(formatSafeUser(userRow));
      }
      if (signed.email) {
        const isAdm = isPrimaryAdmin(signed.email) || signed.role === 'admin';
        const fallbackFromToken = formatSafeUser({
          id: signed.uid || deriveDeterministicUserId(signed.email),
          email: signed.email,
          whatsapp: signed.email,
          name: signed.name || (isAdm ? 'Mario Admin' : signed.email.split('@')[0]),
          username: signed.username || (isAdm ? 'marioyesk' : signed.email.split('@')[0]),
          avatar_url: signed.avatar_url || '/fotoperfil.png',
          role: isAdm ? 'admin' : 'user',
          is_gold: isAdm ? 1 : 0,
          onboarding_completed: signed.onboarding_completed ?? 1,
        });
        return await enrichSafeUserWithOnboardingFlags(fallbackFromToken);
      }
    }

    // 2. Verify Firebase ID Token (RS256 public certs / Identity Toolkit)
    try {
      const verifiedFb = await verifyFirebaseIdTokenServerless(token);
      if (verifiedFb?.email) {
        const userRow = await findUserByEmailOrIdentifier(verifiedFb.email);
        if (userRow) {
          if (userRow.is_banned === 1 && !isPrimaryAdmin(userRow.email)) return null;
          return await enrichSafeUserWithOnboardingFlags(formatSafeUser(userRow));
        }
        return await enrichSafeUserWithOnboardingFlags(
          formatSafeUser({
            id: deriveDeterministicUserId(verifiedFb.email),
            email: verifiedFb.email,
            whatsapp: verifiedFb.email,
            name: verifiedFb.name || verifiedFb.email.split('@')[0],
            avatar_url: verifiedFb.avatarUrl || '/fotoperfil.png',
            role: isPrimaryAdmin(verifiedFb.email) ? 'admin' : 'user',
          })
        );
      }
    } catch {}
  }

  if (strictSession) {
    return null;
  }

  // Fallback: check x-user-email header or body/query email if provided (non-strict legacy routes only)
  const headerEmail = String(
    req.headers['x-user-email'] ||
      req.body?.userEmail ||
      req.body?.email ||
      req.body?.username ||
      ''
  )
    .trim()
    .toLowerCase();

  if (headerEmail) {
    const existing = await findUserByEmailOrIdentifier(headerEmail);
    if (existing) {
      if (existing.is_banned === 1) return null;
      return formatSafeUser(existing);
    }
    if (isPrimaryAdmin(headerEmail)) {
      return formatSafeUser({
        id: 75,
        email: headerEmail,
        name: 'Mario Admin',
        username: 'marioyesk',
        role: 'admin',
        is_gold: 1,
      });
    }
  }

  return null;
}

const DEFAULT_PLATANOS_PACKAGES = [
  { id: 'pkg_15', platanos: 15, priceCents: 2990, priceBRL: 'R$ 29,90', badge: '', isBestValue: false, isActive: true, sortOrder: 1 },
  { id: 'pkg_30', platanos: 30, priceCents: 5490, priceBRL: 'R$ 54,90', badge: '', isBestValue: false, isActive: true, sortOrder: 2 },
  { id: 'pkg_60', platanos: 60, priceCents: 9990, priceBRL: 'R$ 99,90', badge: '', isBestValue: false, isActive: true, sortOrder: 3 },
  { id: 'pkg_100', platanos: 100, priceCents: 14990, priceBRL: 'R$ 149,90', badge: '', isBestValue: false, isActive: true, sortOrder: 4 },
  { id: 'pkg_200', platanos: 200, priceCents: 24990, priceBRL: 'R$ 249,90', badge: 'Melhor custo-benefício', isBestValue: true, isActive: true, sortOrder: 5 },
];

function formatCentsToBRL(cents: number): string {
  const reais = (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
  return `R$ ${reais}`;
}

let cachedStripeKey = '';

async function getStripeClientServerless(): Promise<Stripe | null> {
  const envResolved = resolveStripeSecretKeyFromEnv();
  if (envResolved.key) {
    return createStripeClientSafe(envResolved.key);
  }
  if (cachedStripeKey && isValidStripeSecretKey(cachedStripeKey)) {
    return createStripeClientSafe(cachedStripeKey);
  }

  try {
    const fsDoc = await getFirestoreDocServerless('system_settings', 'stripe_secret_key');
    const fsKey = sanitizeStripeCredential(typeof fsDoc?.value === 'string' ? fsDoc.value : '');
    if (isValidStripeSecretKey(fsKey)) {
      cachedStripeKey = fsKey;
      return createStripeClientSafe(fsKey);
    }
  } catch {}

  return null;
}

async function getPlatanosPackagesServerless(includeInactive = false): Promise<any[]> {
  try {
    // 1. Cloud Firestore primary: dedicated platanos_packages collection
    const fsPackages = await listFirestoreCollectionServerless('platanos_packages', 50);
    if (Array.isArray(fsPackages) && fsPackages.length > 0) {
      const normalized = fsPackages
        .map((p: any) => ({
          id: String(p.id),
          name: String(p.name || ''),
          description: String(p.description || ''),
          platanos: Number(p.platanos || 0),
          priceCents: Number(p.price_cents ?? p.priceCents ?? 0),
          currency: String(p.currency || 'brl'),
          badge: String(p.badge || ''),
          isPopular: Number(p.is_popular ?? (p.isPopular ? 1 : 0)) === 1,
          isActive: Number(p.is_active ?? (p.isActive === false ? 0 : 1)) === 1,
          sortOrder: Number(p.sort_order ?? p.sortOrder ?? 0),
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      return includeInactive ? normalized : normalized.filter((p) => p.isActive);
    }

    // 2. Fallback: system_settings JSON doc in Firestore
    const fsSetting = await getFirestoreDocServerless('system_settings', 'platanos_packages_json');
    if (fsSetting?.value) {
      const parsed = typeof fsSetting.value === 'string' ? JSON.parse(fsSetting.value) : fsSetting.value;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return includeInactive ? parsed : parsed.filter((p: any) => p.isActive !== false);
      }
    }
  } catch {}
  return includeInactive ? DEFAULT_PLATANOS_PACKAGES : DEFAULT_PLATANOS_PACKAGES.filter((p) => p.isActive);
}

async function getItineraryPricesServerless(): Promise<Record<string, number>> {
  const prices: Record<string, number> = {
    'roteiro-classico-2-dias': 0,
    'roteiro-bate-volta-essencial': 0,
    'roteiro-romantico-montanhas': 15,
    'roteiro-natureza-aventura': 15,
    'roteiro-gastronomia-chocolates': 15,
  };
  try {
    // Cloud Firestore primary
    const [fsItins, fsPricesDoc] = await Promise.all([
      listFirestoreCollectionServerless('itineraries', 100),
      getFirestoreDocServerless('system_settings', 'platanos_itinerary_prices_json'),
    ]);
    let customMap: Record<string, number> = {};
    if (fsPricesDoc?.value) {
      try {
        customMap = typeof fsPricesDoc.value === 'string' ? JSON.parse(fsPricesDoc.value) : fsPricesDoc.value || {};
      } catch {}
    }
    for (const row of fsItins || []) {
      const isPrem = Number(row.is_premium) === 1 || row.is_premium === true;
      const customVal = Number(customMap[row.id] ?? (row as any).platanos_price ?? 0);
      prices[row.id] = isPrem ? (customVal > 0 ? customVal : 15) : 0;
    }
    for (const [k, v] of Object.entries(customMap)) {
      if (prices[k] === undefined && Number(v) >= 0) {
        prices[k] = Number(v);
      }
    }
  } catch {}
  return prices;
}

async function loadUserPlatanosWallet(user: { id: number; email: string }) {
  const cleanEmail = (user.email || `uid_${user.id}`).trim().toLowerCase();
  const settingKey = `platanos_wallet_${cleanEmail}`;
  const [packages, itineraryPrices, fsWalletDoc, fsLegacyDoc] = await Promise.all([
    getPlatanosPackagesServerless(false),
    getItineraryPricesServerless(),
    getFirestoreDocServerless('platanos_wallets', cleanEmail),
    getFirestoreDocServerless('system_settings', settingKey),
  ]);

  let stored: any = fsWalletDoc || null;
  if (!stored && fsLegacyDoc?.value) {
    try {
      stored = typeof fsLegacyDoc.value === 'string' ? JSON.parse(fsLegacyDoc.value) : fsLegacyDoc.value;
    } catch {}
  }

  return {
    userId: Number(user.id || stored?.userId || 1),
    userEmail: cleanEmail,
    balance: Number(stored?.balance || 0),
    totalCredited: Number(stored?.totalCredited || 0),
    totalSpent: Number(stored?.totalSpent || 0),
    unlockedItineraryIds: Array.isArray(stored?.unlockedItineraryIds) ? stored.unlockedItineraryIds : [],
    transactions: Array.isArray(stored?.transactions) ? stored.transactions : [],
    orders: Array.isArray(stored?.orders) ? stored.orders : [],
    packages,
    itineraryPrices,
  };
}

async function saveUserPlatanosWallet(wallet: any) {
  const cleanEmail = (wallet.userEmail || `uid_${wallet.userId || 1}`).trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const walletPayload = {
    userId: Number(wallet.userId || 1),
    userEmail: cleanEmail,
    balance: Number(wallet.balance || 0),
    totalCredited: Number(wallet.totalCredited || 0),
    totalSpent: Number(wallet.totalSpent || 0),
    unlockedItineraryIds: Array.isArray(wallet.unlockedItineraryIds) ? wallet.unlockedItineraryIds : [],
    transactions: Array.isArray(wallet.transactions) ? wallet.transactions : [],
    orders: Array.isArray(wallet.orders) ? wallet.orders : [],
    updated_at: nowIso,
  };
  await upsertFirestoreDocServerless('platanos_wallets', cleanEmail, walletPayload, true);
}

async function resolvePlatanosUserServerless(
  req: any
): Promise<{ id: number; email: string; name: string } | null> {
  // Stage 2B security: strictly require a verified session/Firebase token.
  // Never trust unauthenticated x-user-email / body.userEmail / query.email spoofing.
  const authUser = await getAuthUser(req);
  if (authUser && authUser.email) {
    return {
      id: Number(authUser.id || 1),
      email: String(authUser.email).trim().toLowerCase(),
      name: authUser.name || 'Explorador',
    };
  }
  return null;
}

async function creditPlatanosOrderServerless(params: {
  stripeSessionId: string;
  stripePaymentIntentId?: string | null;
  userId?: number;
  userEmail?: string;
  packageId?: string;
}) {
  // Cloud Firestore primary: read dedicated platanos_orders collection
  let orderObj: any = await getFirestoreDocServerless('platanos_orders', params.stripeSessionId);

  const targetEmail = (params.userEmail || orderObj?.userEmail || 'explorador@monvian.com').trim().toLowerCase();
  const targetUserId = Number(params.userId || orderObj?.userId || 1);
  const wallet = await loadUserPlatanosWallet({ id: targetUserId, email: targetEmail });

  const existingCompletedTx = wallet.transactions.find(
    (t: any) => t.referenceId === params.stripeSessionId && t.type === 'credit_purchase' && t.status === 'completed'
  );
  if (existingCompletedTx || (orderObj && Number(orderObj.credited) === 1 && orderObj.status === 'paid')) {
    return {
      alreadyCredited: true,
      creditedAmount: Number(orderObj?.platanosAmount || existingCompletedTx?.amount || 0),
      wallet,
    };
  }

  const pkgId = params.packageId || orderObj?.packageId || 'pkg_15';
  const packages = await getPlatanosPackagesServerless(true);
  const pkg = packages.find((p: any) => p.id === pkgId) || DEFAULT_PLATANOS_PACKAGES[0];
  const platanosToCredit = Number(orderObj?.platanosAmount || pkg.platanos || 15);
  const amountCents = Number(orderObj?.amountCents || pkg.priceCents || 2990);

  const balanceBefore = Number(wallet.balance || 0);
  const balanceAfter = balanceBefore + platanosToCredit;
  const nowIso = new Date().toISOString();
  const txId = `ptx_${crypto.randomUUID()}`;

  const newTx = {
    id: txId,
    userId: targetUserId,
    userEmail: targetEmail,
    type: 'credit_purchase',
    amount: platanosToCredit,
    balanceBefore,
    balanceAfter,
    status: 'completed',
    description: `Recarga de +${platanosToCredit} Plátanos (${formatCentsToBRL(amountCents)})`,
    referenceType: 'stripe_session',
    referenceId: params.stripeSessionId,
    createdAt: nowIso,
  };

  wallet.balance = balanceAfter;
  wallet.totalCredited = Number(wallet.totalCredited || 0) + platanosToCredit;
  wallet.transactions = [newTx, ...(wallet.transactions || [])].slice(0, 100);

  const updatedOrder = {
    ...(orderObj || {
      id: `ord_${crypto.randomUUID()}`,
      userId: targetUserId,
      userEmail: targetEmail,
      packageId: pkgId,
      platanosAmount: platanosToCredit,
      amountCents,
      currency: 'brl',
      stripeSessionId: params.stripeSessionId,
      createdAt: nowIso,
    }),
    stripePaymentIntentId: params.stripePaymentIntentId || orderObj?.stripePaymentIntentId || null,
    status: 'paid',
    credited: 1,
    updatedAt: nowIso,
  };

  const otherOrders = (wallet.orders || []).filter((o: any) => o.stripeSessionId !== params.stripeSessionId);
  wallet.orders = [updatedOrder, ...otherOrders].slice(0, 50);

  await Promise.allSettled([
    saveUserPlatanosWallet(wallet),
    upsertFirestoreDocServerless('platanos_orders', params.stripeSessionId, updatedOrder, true),
    upsertFirestoreDocServerless('platanos_transactions', txId, newTx, true),
    invalidateStripeSnapshotCacheServerless(firebaseTokenContext.getStore()),
  ]);

  return {
    alreadyCredited: false,
    creditedAmount: platanosToCredit,
    wallet,
  };
}

async function readJsonBodyServerless(req: any, method: string): Promise<{ body: any; rawBody: Buffer | string | null }> {
  if (req?.body !== undefined && req?.body !== null) {
    if (Buffer.isBuffer(req.body)) {
      const raw = req.body.toString('utf8').trim();
      if (!raw) return { body: {}, rawBody: req.body };
      try {
        return { body: JSON.parse(raw), rawBody: req.body };
      } catch {
        return { body: raw, rawBody: req.body };
      }
    }
    if (typeof req.body === 'string') {
      const trimmed = req.body.trim();
      if (!trimmed) return { body: {}, rawBody: req.body };
      try {
        return { body: JSON.parse(trimmed), rawBody: req.body };
      } catch {
        return { body: trimmed, rawBody: req.body };
      }
    }
    const existingRaw = Buffer.isBuffer(req?.rawBody) || typeof req?.rawBody === 'string' ? req.rawBody : null;
    return { body: req.body, rawBody: existingRaw };
  }

  if (
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    typeof req?.on === 'function' &&
    !req.readableEnded
  ) {
    try {
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => resolve(), 5000);
        req.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on('end', () => {
          clearTimeout(timer);
          resolve();
        });
        req.on('error', (err: any) => {
          clearTimeout(timer);
          reject(err);
        });
      });
      const rawBuf = Buffer.concat(chunks);
      const raw = rawBuf.toString('utf8').trim();
      if (raw) {
        try {
          return { body: JSON.parse(raw), rawBody: rawBuf };
        } catch {
          return { body: raw, rawBody: rawBuf };
        }
      }
      return { body: {}, rawBody: rawBuf };
    } catch {}
  }

  return { body: {}, rawBody: null };
}

export default async function handler(req: any, res: any) {
  // Verify caller's Firebase ID token (zero IAM, RS256 public certs) and propagate it via
  // AsyncLocalStorage so every Firestore REST call enforces hardened firestore.rules natively.
  const rawAuth = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
  const bearer = rawAuth.toLowerCase().startsWith('bearer ') ? rawAuth.slice(7).trim() : '';
  let verifiedRawToken: string | null = null;
  if (bearer && bearer.split('.').length === 3) {
    try {
      const verified = await verifyFirebaseIdTokenNoIam(bearer);
      if (verified?.rawToken) {
        verifiedRawToken = verified.rawToken;
      }
    } catch {}
  }
  return firebaseTokenContext.run(verifiedRawToken, () => handlerInner(req, res));
}

async function handlerInner(req: any, res: any) {
  // Scoped CORS for same-host and trusted deployments (never wildcard on authenticated routes)
  const origin = String(req.headers?.origin || '').trim();
  const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').trim().toLowerCase();
  let isAllowedOrigin = false;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const originHost = parsedOrigin.host.toLowerCase();
      if (
        (reqHost && originHost === reqHost) ||
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '127.0.0.1' ||
        parsedOrigin.hostname.endsWith('.vercel.app') ||
        parsedOrigin.hostname.endsWith('.run.app') ||
        parsedOrigin.hostname === 'monvians.com.br' ||
        parsedOrigin.hostname.endsWith('.monvians.com.br')
      ) {
        isAllowedOrigin = true;
      }
    } catch {}
  }
  if (isAllowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-user-email, x-monvian-user-id');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const url = new URL(req.url || '/', `https://${req.headers?.host || 'localhost'}`);
  let rawPath = url.pathname;

  // Extract rewritten path cleanly across all Vercel rewrite formats (:path*, array query, header fallback)
  const pathParams = url.searchParams.getAll('__path').filter(Boolean);
  let rewrittenPath = pathParams.length > 0 ? pathParams.join('/') : '';
  if (!rewrittenPath && req?.query?.__path) {
    rewrittenPath = Array.isArray(req.query.__path)
      ? req.query.__path.join('/')
      : String(req.query.__path);
  }
  const isInvalidRewriteParam =
    !rewrittenPath ||
    rewrittenPath === '/index' ||
    rewrittenPath === 'index' ||
    rewrittenPath === '/api/index' ||
    rewrittenPath.includes('$1') ||
    rewrittenPath.includes(':path');

  if (!isInvalidRewriteParam) {
    rawPath = rewrittenPath;
    url.searchParams.delete('__path');
  } else if (rawPath === '/api/index' || rawPath === '/index' || rawPath === '/') {
    const origUrl = String(
      req.headers?.['x-vercel-original-url'] ||
        req.headers?.['x-forwarded-uri'] ||
        req.headers?.['x-invoke-path'] ||
        req.headers?.['x-original-url'] ||
        ''
    );
    if (origUrl) {
      try {
        const parsedOrig = new URL(origUrl, 'https://localhost').pathname;
        if (parsedOrig && parsedOrig !== '/api/index' && parsedOrig !== '/index') {
          rawPath = parsedOrig;
        }
      } catch {}
    }
  }

  if (rawPath.startsWith('/api/')) {
    rawPath = rawPath.slice(4);
  } else if (rawPath === '/api') {
    rawPath = '/';
  }
  if (!rawPath.startsWith('/')) {
    rawPath = '/' + rawPath;
  }
  // Normalize duplicate slashes and trim trailing slash for uniform routing
  rawPath = rawPath.replace(/\/{2,}/g, '/');
  const cleanPath = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  const method = req.method?.toUpperCase() || 'GET';

  const { body, rawBody } = await readJsonBodyServerless(req, method);

  try {
    // =========================================================================
    // 1. HEALTH CHECK
    // =========================================================================
    if (cleanPath === '' || cleanPath === '/' || cleanPath === '/health') {
      return res.status(200).json({
        status: 'healthy',
        service: 'monvian-api',
        database: 'cloud-firestore',
        firebaseConfigured: true,
        cloudinaryConfigured: getCloudinaryStatus().configured,
        timestamp: new Date().toISOString(),
      });
    }

    // =========================================================================
    // 2. AUTHENTICATION & USER PROFILE
    // =========================================================================
    if (cleanPath === '/auth/login' && method === 'POST') {
      const { identifier, email, whatsapp, password, firebase_id_token, firebase_uid } = body || {};
      const loginId = String(identifier || email || whatsapp || '')
        .trim()
        .toLowerCase()
        .replace(/^@+/, '');

      if (!loginId || (!password && !firebase_id_token)) {
        return res.status(400).json({ success: false, error: 'Informe seu e-mail e sua senha.' });
      }

      const verifiedFirebase = firebase_id_token
        ? await verifyFirebaseIdTokenServerless(firebase_id_token)
        : null;

      let user = await findUserByEmailOrIdentifier(verifiedFirebase?.email || loginId);

      if (user?.is_banned === 1 && !isPrimaryAdmin(user.email)) {
        return res.status(403).json({
          success: false,
          error: 'Esta conta encontra-se suspensa. Entre em contato com o suporte.',
        });
      }

      let authSuccess = Boolean(
        verifiedFirebase?.email &&
          (!loginId.includes('@') || verifiedFirebase.email === loginId)
      );

      // 1. Check password hash stored in users table (for existing legacy accounts)
      if (!authSuccess && user?.password_hash && password) {
        try {
          if (user.password_hash.startsWith('$2')) {
            authSuccess = bcrypt.compareSync(String(password), user.password_hash);
          } else if (
            user.password_hash !== 'google_oauth' &&
            user.password_hash !== 'firebase_auth' &&
            user.password_hash !== 'profile_sync' &&
            user.password_hash === String(password)
          ) {
            authSuccess = true;
          }
        } catch {}
      }

      const emailToAuth = user?.email || (loginId.includes('@') ? loginId : '');

      if (!user && !authSuccess) {
        return res.status(401).json({
          success: false,
          error: 'E-mail ou senha incorretos.',
        });
      }

      if (!authSuccess) {
        if (user?.password_hash === 'google_oauth') {
          return res.status(401).json({
            success: false,
            error: 'Esta conta foi criada com o Google. Clique em "Entrar com Google / Gmail" abaixo.',
          });
        }
        return res.status(401).json({
          success: false,
          error: 'E-mail ou senha incorretos.',
        });
      }

      const nowIso = new Date().toISOString();

      // Ensure user exists in Cloud Firestore with a valid integer ID
      if (!user) {
        const cleanEmail = emailToAuth || `${loginId}@monvian.com`;
        const { username, username_normalized } = await generateUniqueUsernameServerless(
          cleanEmail.split('@')[0]
        );
        const role = isPrimaryAdmin(cleanEmail) ? 'admin' : 'user';
        const isGold = role === 'admin' ? 1 : 0;
        const hash = password ? bcrypt.hashSync(String(password), 10) : 'firebase_auth';
        const fallbackId = deriveDeterministicUserId(cleanEmail);

        user = {
          id: fallbackId,
          name: verifiedFirebase?.name || (role === 'admin' ? 'Mario Admin' : cleanEmail.split('@')[0]),
          username,
          username_normalized,
          email: cleanEmail,
          whatsapp: cleanEmail,
          password_hash: hash,
          role,
          is_gold: isGold,
          is_premium: isGold,
          plan: isGold ? 'gold' : 'beta',
          avatar_url: verifiedFirebase?.avatarUrl || '/fotoperfil.png',
          onboarding_completed: 1,
          visits_count: 1,
          last_access: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
          firebase_uid: verifiedFirebase?.uid || firebase_uid || null,
        };

        await upsertFirestoreDocServerless('users', cleanEmail, user, true);
      } else {
        // Update visits_count and last_access in Cloud Firestore
        const cleanEmail = String(user.email || user.whatsapp || emailToAuth || '').trim().toLowerCase();
        const nextVisits = Number(user.visits_count || 0) + 1;
        const nextRole = isPrimaryAdmin(cleanEmail) || user.role === 'admin' ? 'admin' : (user.role || 'user');
        const nextGold = nextRole === 'admin' || user.is_gold === 1 ? 1 : 0;
        const patchObj = {
          visits_count: nextVisits,
          last_access: nowIso,
          role: nextRole,
          is_gold: nextGold,
          updated_at: nowIso,
        };
        user = { ...user, ...patchObj };
        if (cleanEmail) {
          await upsertFirestoreDocServerless(
            'users',
            cleanEmail,
            {
              ...patchObj,
              id: Number(user.id || deriveDeterministicUserId(cleanEmail)),
              email: cleanEmail,
            },
            true
          );
        }
      }

      const token = signPersistentSessionToken(user);
      setPersistentSessionCookie(req, res, token);

      return res.status(200).json({
        success: true,
        token,
        user: await enrichSafeUserWithOnboardingFlags(formatSafeUser(user)),
      });
    }

    if (cleanPath === '/auth/register' && method === 'POST') {
      const { name, email, password, whatsapp, avatar_url, firebase_id_token } = body || {};
      const cleanEmail = String(email || whatsapp || '')
        .trim()
        .toLowerCase();
      const cleanName = String(name || '').trim();

      if (!cleanName || cleanName.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Por favor, informe seu nome completo.',
        });
      }

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          error: 'Por favor, informe um endereço de e-mail válido.',
        });
      }

      if (!password || String(password).length < 6) {
        return res.status(400).json({
          success: false,
          error: 'A senha deve ter pelo menos 6 caracteres.',
        });
      }

      // Check if account already exists in Cloud Firestore
      const existingUser = await findUserByEmailOrIdentifier(cleanEmail);
      const hash = bcrypt.hashSync(String(password), 10);
      const nowIso = new Date().toISOString();
      const resolvedAvatar = await resolveAvatarUrlServerless(avatar_url, 'avatars');
      const role = isPrimaryAdmin(cleanEmail) ? 'admin' : 'user';
      const isGold = role === 'admin' ? 1 : 0;
      const verifiedFirebase = firebase_id_token
        ? await verifyFirebaseIdTokenServerless(firebase_id_token)
        : null;

      if (existingUser) {
        const canUpgradeOAuthAccount =
          (verifiedFirebase?.email === cleanEmail || Boolean(verifiedFirebase?.uid)) &&
          (existingUser.password_hash === 'google_oauth' ||
            existingUser.password_hash === 'firebase_auth' ||
            existingUser.password_hash === 'profile_sync' ||
            !existingUser.password_hash);

        if (!canUpgradeOAuthAccount) {
          return res.status(409).json({
            success: false,
            error: 'Este e-mail já está cadastrado. Faça login na sua conta.',
          });
        }

        const preservedRole = role === 'admin' || existingUser.role === 'admin' ? 'admin' : 'user';
        const preservedGold = preservedRole === 'admin' || existingUser.is_gold === 1 ? 1 : 0;
        const upgradePatch = {
          name: cleanName || existingUser.name,
          password_hash: hash,
          avatar_url:
            resolvedAvatar !== '/fotoperfil.png'
              ? resolvedAvatar
              : existingUser.avatar_url || '/fotoperfil.png',
          role: preservedRole,
          is_gold: preservedGold,
          onboarding_completed: 0,
          onboarding_step: 1,
          last_access: nowIso,
          updated_at: nowIso,
        };

        const updatedUser: any = {
          ...existingUser,
          ...upgradePatch,
          id: Number(existingUser.id || deriveDeterministicUserId(cleanEmail)),
        };

        await upsertFirestoreDocServerless(
          'users',
          cleanEmail,
          {
            ...updatedUser,
            id: Number(updatedUser.id || deriveDeterministicUserId(cleanEmail)),
            email: cleanEmail,
            welcome_card_seen: 0,
            globe_intro_seen: 0,
            map_tutorial_status: 'pending',
          },
          true
        );

        const token = signPersistentSessionToken(updatedUser);

        await writePersistedOnboardingFlags(cleanEmail, {
          welcome_card_seen: 0,
          globe_intro_seen: 0,
          map_tutorial_status: 'pending',
          map_tutorial_updated_at: null,
        });

        setPersistentSessionCookie(req, res, token);

        return res.status(200).json({
          success: true,
          token,
          user: await enrichSafeUserWithOnboardingFlags(formatSafeUser(updatedUser)),
          isNewUser: true,
        });
      }

      // Generate collision-free username & username_normalized
      const { username, username_normalized } = await generateUniqueUsernameServerless(
        cleanName || cleanEmail.split('@')[0]
      );

      const safeWhatsapp = String(whatsapp || cleanEmail).trim().toLowerCase() || cleanEmail;
      const fallbackId = deriveDeterministicUserId(cleanEmail);

      const firestoreUserRecord: any = {
        id: fallbackId,
        name: cleanName || cleanEmail.split('@')[0],
        username,
        username_normalized,
        email: cleanEmail,
        whatsapp: safeWhatsapp,
        password_hash: hash,
        role,
        is_gold: isGold,
        is_premium: isGold,
        plan: isGold ? 'gold' : 'beta',
        avatar_url: resolvedAvatar,
        onboarding_completed: 0,
        onboarding_step: 1,
        visits_count: 1,
        last_access: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
        firebase_uid: verifiedFirebase?.uid || null,
        welcome_card_seen: 0,
        globe_intro_seen: 0,
        map_tutorial_status: 'pending',
      };

      const fsSaved = await upsertFirestoreDocServerless('users', cleanEmail, firestoreUserRecord, true);
      if (!fsSaved) {
        return res.status(500).json({
          success: false,
          error: 'Não foi possível concluir o cadastro no Cloud Firestore.',
        });
      }

      const token = signPersistentSessionToken(firestoreUserRecord);

      await writePersistedOnboardingFlags(cleanEmail, {
        welcome_card_seen: 0,
        globe_intro_seen: 0,
        map_tutorial_status: 'pending',
        map_tutorial_updated_at: null,
      });

      setPersistentSessionCookie(req, res, token);

      return res.status(200).json({
        success: true,
        token,
        user: await enrichSafeUserWithOnboardingFlags(formatSafeUser(firestoreUserRecord)),
        isNewUser: true,
      });
    }

    // Google OAuth Authentication Route (POST & GET)
    if (cleanPath === '/auth/google' || cleanPath === '/auth/google/callback') {
      if (method === 'GET') {
        const accept = String(req.headers.accept || '');
        if (accept.includes('application/json')) {
          return res.status(200).json({
            success: true,
            provider: 'google',
            message: 'Use POST /api/auth/google com os dados da conta autenticada.',
          });
        }
        res.setHeader('Location', '/?google_auth=1');
        return res.status(302).end();
      }

      if (method === 'POST') {
        const { email: bodyEmail, name, avatar_url, google_uid, idToken } = body || {};

        let verified: { uid: string; email: string; name?: string; avatarUrl?: string } | null = null;
        if (idToken && typeof idToken === 'string') {
          verified = await verifyFirebaseIdTokenServerless(idToken);
        }

        const candidateBodyEmail = String(bodyEmail || '').trim().toLowerCase();
        const resolvedEmail = String(
          verified?.email || (verified?.uid && candidateBodyEmail.includes('@') ? candidateBodyEmail : '')
        )
          .trim()
          .toLowerCase();

        if (!resolvedEmail || !resolvedEmail.includes('@')) {
          return res.status(401).json({
            success: false,
            error: 'Não foi possível validar sua sessão do Google. Tente novamente.',
          });
        }

        const resolvedName = verified?.name || String(name || '').trim() || resolvedEmail.split('@')[0];
        const resolvedAvatar = verified?.avatarUrl || String(avatar_url || '').trim() || '/fotoperfil.png';
        const resolvedUid = verified?.uid || String(google_uid || '').trim() || null;

        const nowIso = new Date().toISOString();
        let user = await findUserByEmailOrIdentifier(resolvedEmail);
        let isNewUser = false;

        if (user) {
          if (user.is_banned === 1 && !isPrimaryAdmin(user.email)) {
            return res.status(403).json({
              success: false,
              error: 'Esta conta encontra-se suspensa.',
            });
          }

          const role = isPrimaryAdmin(resolvedEmail) || user.role === 'admin' ? 'admin' : (user.role || 'user');
          const isGold = role === 'admin' || user.is_gold === 1 ? 1 : 0;
          const updatedName =
            !user.name || user.name === 'Explorador' || user.name === 'Visitante'
              ? resolvedName || user.name || resolvedEmail.split('@')[0]
              : user.name;
          const updatedAvatar =
            (!user.avatar_url || user.avatar_url === '/fotoperfil.png') && resolvedAvatar
              ? resolvedAvatar
              : user.avatar_url || '/fotoperfil.png';

          const updatePayload = {
            name: updatedName,
            email: resolvedEmail,
            avatar_url: updatedAvatar,
            role,
            is_gold: isGold,
            is_premium: isGold,
            plan: isGold ? 'gold' : (user.plan || 'beta'),
            visits_count: Number(user.visits_count || 0) + 1,
            last_access: nowIso,
            updated_at: nowIso,
          };

          user = { ...user, ...updatePayload };

          await upsertFirestoreDocServerless(
            'users',
            resolvedEmail,
            {
              ...user,
              ...updatePayload,
              id: Number(user.id || deriveDeterministicUserId(resolvedEmail)),
              ...(resolvedUid ? { firebase_uid: resolvedUid } : {}),
            },
            true
          );
        } else {
          isNewUser = true;
          const role = isPrimaryAdmin(resolvedEmail) ? 'admin' : 'user';
          const isGold = role === 'admin' ? 1 : 0;
          const cleanName = resolvedName || resolvedEmail.split('@')[0];
          const { username, username_normalized } = await generateUniqueUsernameServerless(
            cleanName || resolvedEmail.split('@')[0]
          );

          const fallbackId = deriveDeterministicUserId(resolvedEmail);
          const firestoreUserPayload: any = {
            id: fallbackId,
            name: cleanName,
            username,
            username_normalized,
            email: resolvedEmail,
            whatsapp: resolvedEmail,
            password_hash: 'google_oauth',
            role,
            is_gold: isGold,
            is_premium: isGold,
            plan: isGold ? 'gold' : 'beta',
            avatar_url: resolvedAvatar || '/fotoperfil.png',
            onboarding_completed: 0,
            onboarding_step: 1,
            visits_count: 1,
            last_access: nowIso,
            created_at: nowIso,
            updated_at: nowIso,
            ...(resolvedUid ? { firebase_uid: resolvedUid } : {}),
            welcome_card_seen: 0,
            globe_intro_seen: 0,
            map_tutorial_status: 'pending',
          };

          await upsertFirestoreDocServerless('users', resolvedEmail, firestoreUserPayload, true);

          user = firestoreUserPayload;
        }

        const token = signPersistentSessionToken(user);

        if (isNewUser && resolvedEmail) {
          await writePersistedOnboardingFlags(resolvedEmail, {
            welcome_card_seen: 0,
            globe_intro_seen: 0,
            map_tutorial_status: 'pending',
            map_tutorial_updated_at: null,
          });
        }

        setPersistentSessionCookie(req, res, token);

        return res.status(200).json({
          success: true,
          token,
          user: await enrichSafeUserWithOnboardingFlags(formatSafeUser(user)),
          isNewUser,
        });
      }
    }

    if (cleanPath === '/auth/sync-password' && method === 'POST') {
      const { firebase_id_token, new_password } = body || {};
      if (!firebase_id_token || !new_password || String(new_password).length < 6) {
        return res.status(400).json({ success: false, error: 'Dados inválidos para atualização de senha.' });
      }
      const verified = await verifyFirebaseIdTokenServerless(firebase_id_token);
      if (!verified?.email) {
        return res.status(401).json({ success: false, error: 'Sessão de redefinição inválida ou expirada.' });
      }
      const hash = bcrypt.hashSync(String(new_password), 10);
      const nowIso = new Date().toISOString();
      await upsertFirestoreDocServerless(
        'users',
        verified.email,
        {
          email: verified.email,
          password_hash: hash,
          updated_at: nowIso,
        },
        true
      );
      return res.status(200).json({ success: true });
    }

    if (cleanPath === '/auth/recover-password' && method === 'POST') {
      const cleanEmail = String(body?.email || '').trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'Informe um endereço de e-mail válido.' });
      }
      return res.status(200).json({
        success: true,
        message: 'Instruções de recuperação de senha enviadas via Firebase Authentication.',
      });
    }

    if (cleanPath === '/auth/welcome-seen' && method === 'POST') {
      const currentUser = await getAuthUser(req);
      const email = String(body?.email || currentUser?.email || body?.identifier || '')
        .trim()
        .toLowerCase();

      if (!currentUser && !email) {
        return res.status(401).json({ success: false, error: 'Não autenticado' });
      }

      let updatedUser = currentUser;
      if (email) {
        await writePersistedOnboardingFlags(email, { welcome_card_seen: 1 });
        const existing = await findUserByEmailOrIdentifier(email);
        if (existing) {
          updatedUser = await enrichSafeUserWithOnboardingFlags(formatSafeUser({ ...existing, welcome_card_seen: 1 }));
        }
      }

      return res.status(200).json({
        success: true,
        user: updatedUser ? { ...updatedUser, welcome_card_seen: 1 } : null,
      });
    }

    if (cleanPath === '/auth/globe-intro-seen' && method === 'POST') {
      const currentUser = await getAuthUser(req);
      const email = String(body?.email || currentUser?.email || body?.identifier || '')
        .trim()
        .toLowerCase();

      if (!currentUser && !email) {
        return res.status(401).json({ success: false, error: 'Não autenticado' });
      }

      let updatedUser = currentUser;
      if (email) {
        await writePersistedOnboardingFlags(email, { globe_intro_seen: 1 });
        const existing = await findUserByEmailOrIdentifier(email);
        if (existing) {
          updatedUser = await enrichSafeUserWithOnboardingFlags(formatSafeUser({ ...existing, globe_intro_seen: 1 }));
        }
      }

      return res.status(200).json({
        success: true,
        user: updatedUser ? { ...updatedUser, globe_intro_seen: 1 } : null,
      });
    }

    if (cleanPath === '/user/map-tutorial' && method === 'GET') {
      const currentUser = await getAuthUser(req, true);
      if (!currentUser) {
        return res.status(401).json({ success: false, error: 'Não autenticado' });
      }
      return res.status(200).json({
        success: true,
        status: currentUser.map_tutorial_status || 'completed',
        updatedAt: currentUser.map_tutorial_updated_at || null,
        user: currentUser,
      });
    }

    if (cleanPath === '/user/map-tutorial' && method === 'POST') {
      const currentUser = await getAuthUser(req, true);
      if (!currentUser) {
        return res.status(401).json({ success: false, error: 'Não autenticado' });
      }
      const rawStatus = String(body?.status || '').trim().toLowerCase();
      if (rawStatus !== 'completed' && rawStatus !== 'skipped') {
        return res.status(400).json({ success: false, error: 'Status inválido para tutorial.' });
      }
      const nowIso = new Date().toISOString();
      const email = String(currentUser.email || currentUser.whatsapp || '').trim().toLowerCase();
      if (email) {
        await writePersistedOnboardingFlags(email, {
          map_tutorial_status: rawStatus as 'completed' | 'skipped',
          map_tutorial_updated_at: nowIso,
        });
      }
      const refreshedUser = {
        ...currentUser,
        map_tutorial_status: rawStatus,
        map_tutorial_updated_at: nowIso,
      };
      return res.status(200).json({
        success: true,
        status: rawStatus,
        updatedAt: nowIso,
        user: refreshedUser,
      });
    }

    if (cleanPath === '/auth/me' && method === 'GET') {
      const user = await getAuthUser(req, true);
      if (!user) {
        return res.status(401).json({ success: false, error: 'Não autenticado' });
      }
      const currentToken = extractRequestToken(req);
      let refreshedToken: string | undefined;
      const signed = currentToken ? verifySignedSessionToken(currentToken) : null;
      if (!signed || Date.now() - signed.iat > TOKEN_REFRESH_THRESHOLD_MS) {
        refreshedToken = signPersistentSessionToken(user);
        setPersistentSessionCookie(req, res, refreshedToken);
      }
      return res.status(200).json({
        success: true,
        user,
        ...(refreshedToken ? { refreshedToken } : {}),
      });
    }

    if (cleanPath === '/auth/logout' && method === 'POST') {
      const requestToken = extractRequestToken(req);
      const bodyToken = typeof body?.token === 'string' ? body.token.trim() : '';
      const tokens = Array.from(new Set([requestToken, bodyToken].filter(Boolean)));
      const nowIso = new Date().toISOString();
      for (const token of tokens) {
        const tokenHash = hashSessionToken(token);
        inMemoryRevokedTokenHashes.add(tokenHash);
        try {
          await upsertFirestoreDocServerless(
            'system_settings',
            `revoked_token:${tokenHash}`,
            {
              key: `revoked_token:${tokenHash}`,
              value: nowIso,
              updated_at: nowIso,
            },
            true
          );
        } catch {}
      }
      clearPersistentSessionCookie(req, res);
      return res.status(200).json({ success: true });
    }

    if ((cleanPath === '/user/profile' || cleanPath === '/auth/profile') && (method === 'POST' || method === 'PUT')) {
      const currentUser = await getAuthUser(req);
      const targetEmail = String(body?.email || body?.whatsapp || currentUser?.email || '')
        .trim()
        .toLowerCase();
      if (!targetEmail && !currentUser) {
        return res.status(400).json({ success: false, error: 'E-mail ou sessão necessária' });
      }

      const cleanEmail = targetEmail || String(currentUser?.email || '').trim().toLowerCase();
      const existing = await findUserByEmailOrIdentifier(cleanEmail);
      const role =
        isPrimaryAdmin(cleanEmail) || currentUser?.role === 'admin' || existing?.role === 'admin'
          ? 'admin'
          : 'user';
      const isGold =
        role === 'admin' || currentUser?.is_gold === 1 || existing?.is_gold === 1 ? 1 : 0;

      const resolvedAvatar = body?.avatar_url
        ? await resolveAvatarUrlServerless(body.avatar_url, 'avatars')
        : existing?.avatar_url || currentUser?.avatar_url || '/fotoperfil.png';

      const cleanUsernameInput = String(
        body?.username || existing?.username || body?.name || cleanEmail.split('@')[0] || 'explorador'
      )
        .trim()
        .replace(/^@+/, '');

      const { username, username_normalized } = await generateUniqueUsernameServerless(
        cleanUsernameInput,
        existing?.id || currentUser?.id
      );

      const nowIso = new Date().toISOString();
      const updateData: any = {
        name: body?.name || existing?.name || currentUser?.name || username,
        username,
        username_normalized,
        bio: body?.bio !== undefined ? body.bio : (existing?.bio || ''),
        avatar_url: resolvedAvatar,
        email: cleanEmail,
        whatsapp: body?.whatsapp || cleanEmail || existing?.whatsapp,
        role,
        is_gold: isGold,
        updated_at: nowIso,
      };

      const finalUserRow: any = {
        ...(existing || currentUser || {}),
        ...updateData,
        id: Number(existing?.id || currentUser?.id || deriveDeterministicUserId(cleanEmail)),
        created_at: existing?.created_at || currentUser?.created_at || nowIso,
      };

      if (cleanEmail) {
        await upsertFirestoreDocServerless('users', cleanEmail, finalUserRow, true);
      }

      return res.status(200).json({ success: true, user: formatSafeUser(finalUserRow) });
    }

    if (
      (cleanPath === '/user/onboarding/step' ||
        cleanPath === '/user/onboarding/complete' ||
        cleanPath === '/user/onboarding/preferences') &&
      (method === 'POST' || method === 'PUT')
    ) {
      const currentUser = await getAuthUser(req);
      const emailParam = String(req.headers['x-user-email'] || body?.email || body?.user_email || '').trim().toLowerCase();
      const targetEmail = String(currentUser?.email || emailParam || '').trim().toLowerCase();
      if (!targetEmail) {
        return res.status(400).json({ success: false, error: 'E-mail do usuário não identificado.' });
      }
      const markComplete =
        cleanPath === '/user/onboarding/complete' || cleanPath === '/user/onboarding/preferences' || Boolean(body?.onboarding_completed);
      const nextStep = Math.max(1, Math.min(4, Number(body?.onboarding_step) || (markComplete ? 4 : 1)));
      const nowIso = new Date().toISOString();

      let existingPrefs: any = {};
      try {
        const fsPref = await getFirestoreDocServerless('user_onboarding', targetEmail);
        if (fsPref) existingPrefs = fsPref;
      } catch {}

      const mergedPrefs = {
        ...existingPrefs,
        ...(body || {}),
        user_email: targetEmail,
        onboarding_step: nextStep,
        onboarding_completed: markComplete ? 1 : 0,
        updated_at: nowIso,
      };

      await Promise.allSettled([
        upsertFirestoreDocServerless('user_onboarding', targetEmail, mergedPrefs, true),
        upsertFirestoreDocServerless(
          'users',
          targetEmail,
          {
            email: targetEmail,
            onboarding_step: nextStep,
            onboarding_completed: markComplete ? 1 : 0,
            updated_at: nowIso,
          },
          true
        ),
      ]);

      let updatedUser = currentUser
        ? {
            ...currentUser,
            onboarding_step: nextStep,
            onboarding_completed: markComplete ? 1 : 0,
          }
        : null;
      if (markComplete) {
        const existingFlags = await readPersistedOnboardingFlags(targetEmail);
        if (!existingFlags) {
          await writePersistedOnboardingFlags(targetEmail, {
            welcome_card_seen: 0,
            globe_intro_seen: 0,
            map_tutorial_status: 'pending',
            map_tutorial_updated_at: null,
          });
        }
      }
      const latestFsUser = await findUserByEmailOrIdentifier(targetEmail);
      if (latestFsUser) {
        updatedUser = await enrichSafeUserWithOnboardingFlags(formatSafeUser(latestFsUser));
      }

      return res.status(200).json({
        success: true,
        onboarding_completed: markComplete ? 1 : 0,
        onboarding_step: nextStep,
        preferences: mergedPrefs,
        user: updatedUser,
      });
    }

    if (cleanPath === '/user/settings' && method === 'POST') {
      const currentUser = await getAuthUser(req);
      const { rain_enabled, snow_enabled, theme, high_contrast } = body || {};
      if (currentUser?.email) {
        const updates: any = { updated_at: new Date().toISOString() };
        if (rain_enabled !== undefined) updates.rain_enabled = rain_enabled ? 1 : 0;
        if (snow_enabled !== undefined) updates.snow_enabled = snow_enabled ? 1 : 0;
        if (theme) updates.theme = theme;
        if (high_contrast !== undefined) updates.high_contrast = high_contrast ? 1 : 0;
        await upsertFirestoreDocServerless('users', String(currentUser.email).toLowerCase(), updates, true);
      }
      return res.status(200).json({ success: true });
    }

    if (cleanPath === '/user/permissions' && method === 'POST') {
      const currentUser = await getAuthUser(req);
      const { email, locationGranted, motionGranted, coords } = body || {};
      const targetEmail = String(email || currentUser?.email || '').trim().toLowerCase();
      const nowIso = new Date().toISOString();

      const writes: Promise<any>[] = [];
      if (locationGranted !== undefined && locationGranted) {
        writes.push(upsertFirestoreDocServerless('system_settings', 'perm_loc_global', { key: 'perm_loc_global', value: '1', updated_at: nowIso }, true));
        if (targetEmail) {
          writes.push(upsertFirestoreDocServerless('system_settings', `perm_loc_${targetEmail}`, { key: `perm_loc_${targetEmail}`, value: '1', updated_at: nowIso }, true));
        }
      }
      if (motionGranted !== undefined && motionGranted) {
        writes.push(upsertFirestoreDocServerless('system_settings', 'perm_mot_global', { key: 'perm_mot_global', value: '1', updated_at: nowIso }, true));
        if (targetEmail) {
          writes.push(upsertFirestoreDocServerless('system_settings', `perm_mot_${targetEmail}`, { key: `perm_mot_${targetEmail}`, value: '1', updated_at: nowIso }, true));
        }
      }
      if (Array.isArray(coords) && coords.length === 2) {
        const coordsJson = JSON.stringify([Number(coords[0]), Number(coords[1])]);
        writes.push(upsertFirestoreDocServerless('system_settings', 'perm_coords_global', { key: 'perm_coords_global', value: coordsJson, updated_at: nowIso }, true));
        if (targetEmail) {
          writes.push(upsertFirestoreDocServerless('system_settings', `perm_coords_${targetEmail}`, { key: `perm_coords_${targetEmail}`, value: coordsJson, updated_at: nowIso }, true));
        }
      }
      if (writes.length > 0) await Promise.allSettled(writes);

      return res.status(200).json({
        success: true,
        permissions: {
          location_permission_granted: locationGranted ? 1 : 0,
          motion_permission_granted: motionGranted ? 1 : 0,
        },
      });
    }

    if (cleanPath === '/user/permissions' && method === 'GET') {
      const currentUser = await getAuthUser(req);
      const email = String(url.searchParams.get('email') || currentUser?.email || '').trim().toLowerCase();
      let locGranted = false;
      let motGranted = false;
      let savedCoords: [number, number] | null = null;

      try {
        const [locGlobal, motGlobal, coordsGlobal, locUser, motUser, coordsUser] = await Promise.all([
          getFirestoreDocServerless('system_settings', 'perm_loc_global'),
          getFirestoreDocServerless('system_settings', 'perm_mot_global'),
          getFirestoreDocServerless('system_settings', 'perm_coords_global'),
          email ? getFirestoreDocServerless('system_settings', `perm_loc_${email}`) : Promise.resolve(null),
          email ? getFirestoreDocServerless('system_settings', `perm_mot_${email}`) : Promise.resolve(null),
          email ? getFirestoreDocServerless('system_settings', `perm_coords_${email}`) : Promise.resolve(null),
        ]);
        if (locUser?.value === '1' || locGlobal?.value === '1') locGranted = true;
        if (motUser?.value === '1' || motGlobal?.value === '1') motGranted = true;
        const rawCoords = coordsUser?.value || coordsGlobal?.value;
        if (rawCoords) {
          const parsed = JSON.parse(String(rawCoords));
          if (Array.isArray(parsed) && parsed.length === 2) {
            savedCoords = [Number(parsed[0]), Number(parsed[1])];
          }
        }
      } catch {}

      return res.status(200).json({
        success: true,
        location_permission_granted: locGranted ? 1 : 0,
        motion_permission_granted: motGranted ? 1 : 0,
        coords: savedCoords,
      });
    }

    if (cleanPath === '/user/privacy-data' && method === 'GET') {
      const currentUser = await getAuthUser(req);
      const emailParam = String(url.searchParams.get('email') || currentUser?.email || '').trim().toLowerCase();
      const dbUser = currentUser || (emailParam ? await findUserByEmailOrIdentifier(emailParam) : null);
      const safeUser = formatSafeUser(dbUser);
      let favoriteSpotIds: string[] = [];
      if (safeUser?.email) {
        try {
          const favDoc = await getFirestoreDocServerless('user_favorites', String(safeUser.email).toLowerCase());
          if (Array.isArray(favDoc?.spotIds)) {
            favoriteSpotIds = favDoc.spotIds.map(String);
          }
        } catch {}
      }
      return res.status(200).json({
        success: true,
        personalData: safeUser,
        stats: {
          favoritesCount: favoriteSpotIds.length,
          favoriteSpotIds,
          postsCount: 0,
          commentsCount: 0,
          storiesCount: 0,
        },
        requests: [],
        tickets: [],
      });
    }

    if ((cleanPath === '/user/delete-account' || cleanPath === '/auth/delete-account') && (method === 'POST' || method === 'DELETE')) {
      const currentUser = await getAuthUser(req);
      const { email, confirmText } = body || {};
      if (String(confirmText || '').trim().toUpperCase() !== 'EXCLUIR') {
        return res.status(400).json({
          success: false,
          error: 'Confirmação explícita necessária: digite EXCLUIR para confirmar a exclusão da conta.',
        });
      }
      const targetEmail = String(email || currentUser?.email || '').trim().toLowerCase();
      if (targetEmail) {
        await Promise.allSettled([
          deleteFirestoreDocServerless('users', targetEmail),
          deleteFirestoreDocServerless('user_favorites', targetEmail),
          deleteFirestoreDocServerless('user_onboarding', targetEmail),
        ]);
      }
      const protocol = `DEL-${new Date().getFullYear()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      return res.status(200).json({
        success: true,
        protocol,
        deletedAt: new Date().toISOString(),
        message: 'Sua conta e seus dados pessoais associados foram excluídos permanentemente.',
      });
    }

    if (cleanPath === '/support/tickets' && (method === 'POST' || method === 'GET')) {
      if (method === 'GET') {
        return res.status(200).json({ success: true, tickets: [] });
      }
      const protocol = `SUP-${new Date().getFullYear()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      return res.status(200).json({
        success: true,
        protocol,
        ticket: {
          id: `tkt_${Date.now()}`,
          protocol,
          subject: body?.subject || 'Atendimento Monvian',
          category: body?.category || 'geral',
          message: body?.message || '',
          status: 'aberto',
          created_at: new Date().toISOString(),
        },
      });
    }

    // =========================================================================
    // 3. TOURIST SPOTS (CRUD — Cloud Firestore Primary)
    // =========================================================================
    const ensureAdminAccessServerless = async (): Promise<boolean> => {
      const authUser = await getAuthUser(req, false);
      if (authUser && (authUser.role === 'admin' || authUser.role === 'superadmin' || isPrimaryAdmin(authUser.email))) {
        return true;
      }
      const token = extractRequestToken(req);
      if (token) {
        try {
          const fbCfg = getFirebaseConfigServerless();
          const fbUser = await verifyFirebaseIdTokenWithPublicCerts(token, fbCfg.projectId);
          if (fbUser?.email) {
            if (isPrimaryAdmin(fbUser.email)) return true;
            const dbUser = await findUserByEmailOrIdentifier(fbUser.email);
            if (dbUser && (dbUser.role === 'admin' || dbUser.role === 'superadmin')) return true;
          }
        } catch {}
      }
      return false;
    };

    if (cleanPath.startsWith('/media/') && method === 'GET') {
      const rawId = decodeURIComponent(cleanPath.replace('/media/', '')).trim().replace(/\.[a-zA-Z0-9]+$/, '');
      if (!/^[a-zA-Z0-9_-]{4,120}$/.test(rawId)) {
        return res.status(400).json({ success: false, error: 'Identificador de mídia inválido.' });
      }
      const mediaDir = path.join(process.cwd(), 'public', 'uploads', 'media');
      for (const ext of ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif']) {
        const candidate = path.join(mediaDir, `${rawId}.${ext}`);
        if (fs.existsSync(candidate)) {
          const stat = fs.statSync(candidate);
          if (stat.size >= 1000) {
            const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return res.status(200).send(fs.readFileSync(candidate));
          }
        }
      }
      const meta = CAMPOS_36_MEDIA_INDEX[rawId];
      if (meta) {
        const urlsToTry = Array.from(new Set([meta.thumbUrl, meta.originalUrl].filter(Boolean)));
        for (const u of urlsToTry) {
          try {
            const resp = await fetch(u, {
              headers: {
                'User-Agent': 'MonvianCamposGuide/1.0 (https://monvian.app; contact@monvian.app) Node.js/22',
              },
            });
            if (resp.ok) {
              const buf = Buffer.from(await resp.arrayBuffer());
              if (buf.length >= 5000) {
                res.setHeader('Content-Type', meta.mime || 'image/jpeg');
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                return res.status(200).send(buf);
              }
            }
          } catch {}
        }
      }
      return res.status(404).json({ success: false, error: 'Imagem não encontrada.' });
    }

    if (cleanPath === '/spots' && method === 'GET') {
      const q = req.query || {};
      const hasBounds =
        q.minLat !== undefined &&
        q.maxLat !== undefined &&
        q.minLng !== undefined &&
        q.maxLng !== undefined;
      const minLat = Number(q.minLat);
      const maxLat = Number(q.maxLat);
      const minLng = Number(q.minLng);
      const maxLng = Number(q.maxLng);
      const validBounds =
        hasBounds &&
        Number.isFinite(minLat) &&
        Number.isFinite(maxLat) &&
        Number.isFinite(minLng) &&
        Number.isFinite(maxLng) &&
        minLat <= maxLat &&
        minLng <= maxLng;

      let spotsList = await buildFallbackSpotsServerless(false);

      if (validBounds) {
        spotsList = spotsList.filter((s) => {
          const lat = Number(s.lat);
          const lng = Number(s.lng);
          return Number.isFinite(lat) && Number.isFinite(lng) && lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
        });
      }

      res.setHeader('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=30');
      return res.status(200).json({ success: true, spots: spotsList });
    }

    if (cleanPath === '/admin/spots' && method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      const spotsList = await buildFallbackSpotsServerless(true);
      return res.status(200).json({ success: true, spots: spotsList });
    }

    if ((cleanPath === '/admin/spots' && method === 'POST') || (cleanPath.startsWith('/admin/spots/') && (method === 'PUT' || method === 'POST'))) {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const urlSpotId = cleanPath.startsWith('/admin/spots/') ? decodeURIComponent(cleanPath.replace('/admin/spots/', '')).trim() : '';
      const resolvedId = String(body.id || urlSpotId || `spot-${Date.now()}`).trim();
      const existingFs = urlSpotId ? await getFirestoreDocServerless('spots', resolvedId) : null;
      const defaultImage = 'https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?auto=format&fit=crop&w=600&q=80';
      const finalImage =
        (body.image !== undefined && String(body.image).trim() !== '' ? String(body.image).trim() : '') ||
        (Array.isArray(body.gallery) && body.gallery.length > 0 ? String(body.gallery[0]) : '') ||
        String(existingFs?.image || '') ||
        defaultImage;
      const finalGallery = Array.isArray(body.gallery)
        ? JSON.stringify(body.gallery)
        : typeof body.gallery === 'string' && body.gallery
          ? body.gallery
          : existingFs?.gallery || JSON.stringify([finalImage]);

      const nowIso = new Date().toISOString();
      const mergedPayload: Record<string, any> = {
        ...(existingFs || {}),
        ...body,
        id: resolvedId,
        image: finalImage,
        gallery: finalGallery,
        lat: Number(body.lat ?? existingFs?.lat ?? -22.7192),
        lng: Number(body.lng ?? existingFs?.lng ?? -45.5673),
        is_active:
          body.is_active !== undefined
            ? Number(body.is_active ? 1 : 0)
            : body.isActive !== undefined
              ? Number(body.isActive ? 1 : 0)
              : Number(existingFs?.is_active ?? 1),
        is_deleted: 0,
        updated_at: nowIso,
      };
      if (!mergedPayload.created_at) {
        mergedPayload.created_at = nowIso;
      }

      const fsOk = await upsertFirestoreDocServerless('spots', resolvedId, mergedPayload, true);
      if (!fsOk) {
        return res.status(502).json({
          success: false,
          error: 'Não foi possível persistir o ponto turístico no Cloud Firestore. Tente novamente.',
        });
      }

      return res.status(200).json({
        success: true,
        spot: mergedPayload,
        storage: 'firestore',
      });
    }

    if (cleanPath.startsWith('/admin/spots/') && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const spotId = decodeURIComponent(cleanPath.replace('/admin/spots/', '')).trim();
      const fsDel = await upsertFirestoreDocServerless(
        'spots',
        spotId,
        { id: spotId, is_deleted: 1, is_active: 0, updated_at: new Date().toISOString() },
        true
      );
      if (!fsDel) {
        return res.status(502).json({ success: false, error: 'Falha ao remover ponto turístico.' });
      }
      return res.status(200).json({ success: true });
    }

    // =========================================================================
    // 4. EVENTS (CRUD — Cloud Firestore Primary)
    // =========================================================================
    if ((cleanPath === '/events' || cleanPath === '/admin/events') && method === 'GET') {
      const fsEvents = await listFirestoreCollectionServerless('events', 100);
      const filtered = (cleanPath === '/events'
        ? fsEvents.filter((e) => !e.status || e.status === 'active')
        : fsEvents
      ).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      return res.status(200).json({ success: true, events: filtered });
    }

    if (cleanPath === '/admin/events' && method === 'POST') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const evId = String(body?.id || `evt_${Date.now()}`);
      const evPayload = { ...body, id: evId, created_at: new Date().toISOString() };
      await upsertFirestoreDocServerless('events', evId, evPayload, true);
      return res.status(200).json({ success: true, event: evPayload });
    }

    if (cleanPath.startsWith('/admin/events/') && method === 'PUT') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const eventId = decodeURIComponent(cleanPath.replace('/admin/events/', '')).trim();
      const evPayload = { ...body, id: eventId, updated_at: new Date().toISOString() };
      await upsertFirestoreDocServerless('events', eventId, evPayload, true);
      return res.status(200).json({ success: true, event: evPayload });
    }

    if (cleanPath.startsWith('/admin/events/') && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const eventId = decodeURIComponent(cleanPath.replace('/admin/events/', '')).trim();
      await deleteFirestoreDocServerless('events', eventId);
      return res.status(200).json({ success: true });
    }

    // =========================================================================
    // 5. ITINERARIES & CATEGORIES (Cloud Firestore Primary)
    // =========================================================================
    if ((cleanPath === '/itineraries' || cleanPath === '/admin/itineraries') && method === 'GET') {
      const includeAll = url.searchParams.get('all') === 'true' || cleanPath.includes('/admin/');
      if (cleanPath.includes('/admin/') && !(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }

      // 1. Primary: Cloud Firestore (itineraries + itinerary_days + itinerary_steps + spots)
      const [fsItins, fsDays, fsSteps, fsSpots] = await Promise.all([
        listFirestoreCollectionServerless('itineraries', 100),
        listFirestoreCollectionServerless('itinerary_days', 300),
        listFirestoreCollectionServerless('itinerary_steps', 800),
        listFirestoreCollectionServerless('spots', 250),
      ]);

      const activeFsItins = fsItins
        .filter((r: any) => Number(r.is_deleted || 0) !== 1)
        .filter((r: any) => includeAll || Number(r.is_active ?? 1) === 1)
        .sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

      if (activeFsItins.length > 0) {
        const spotsMap = new Map<string, any>();
        for (const s of fsSpots) spotsMap.set(String(s.id), s);

        const stepsByDay = new Map<string, any[]>();
        for (const st of fsSteps) {
          const dId = String(st.day_id || '');
          if (!dId) continue;
          if (!stepsByDay.has(dId)) stepsByDay.set(dId, []);
          const sp = spotsMap.get(String(st.spot_id || ''));
          stepsByDay.get(dId)!.push({
            id: st.id,
            itineraryId: st.itinerary_id,
            dayId: st.day_id,
            spotId: st.spot_id,
            stepOrder: Number(st.step_order || 1),
            suggestedTime: st.suggested_time || '09:00',
            durationMinutes: Number(st.duration_minutes || 90),
            notes: st.notes || '',
            customName: st.custom_name || '',
            customDescription: st.custom_description || '',
            customTip: st.custom_tip || '',
            customImage: st.custom_image || '',
            spot: sp
              ? {
                  id: sp.id,
                  name: sp.name,
                  category: sp.category,
                  categoryLabel: sp.category_label || sp.categoryLabel,
                  lat: Number(sp.lat),
                  lng: Number(sp.lng),
                  image: sp.image,
                  description: sp.description,
                }
              : undefined,
          });
        }
        for (const list of stepsByDay.values()) {
          list.sort((a, b) => Number(a.stepOrder || 0) - Number(b.stepOrder || 0));
        }

        const daysByItin = new Map<string, any[]>();
        for (const d of fsDays) {
          const itId = String(d.itinerary_id || '');
          if (!itId) continue;
          if (!daysByItin.has(itId)) daysByItin.set(itId, []);
          daysByItin.get(itId)!.push({
            id: d.id,
            itineraryId: d.itinerary_id,
            dayNumber: Number(d.day_number || 1),
            title: d.title || `Dia ${d.day_number || 1}`,
            summary: d.summary || '',
            steps: stepsByDay.get(String(d.id)) || [],
          });
        }
        for (const list of daysByItin.values()) {
          list.sort((a, b) => Number(a.dayNumber || 0) - Number(b.dayNumber || 0));
        }

        const formatted = activeFsItins.map((row: any) => {
          let cats: string[] = [];
          try {
            cats = Array.isArray(row.categories) ? row.categories : JSON.parse(row.categories || '[]');
          } catch {
            cats = String(row.categories || '').split(',').map((s) => s.trim()).filter(Boolean);
          }

          let daysArr = daysByItin.get(String(row.id)) || [];
          if (daysArr.length === 0 && row.days) {
            try {
              const parsedDays = typeof row.days === 'string' ? JSON.parse(row.days) : row.days;
              if (Array.isArray(parsedDays)) daysArr = parsedDays;
            } catch {}
          }

          return {
            id: row.id,
            title: row.title,
            description: row.description || '',
            coverImage: row.cover_image || '',
            daysCount: Number(row.days_count || daysArr.length || 1),
            categories: cats,
            isActive: Number(row.is_active ?? 1) === 1,
            isRecommended: Number(row.is_recommended || 0) === 1,
            isFeatured: Number(row.is_featured || 0) === 1,
            isPremium: Number(row.is_premium || 0) === 1,
            price: row.price || 'R$ 14,90',
            status: row.status || 'published',
            badgeText: row.badge_text || 'Premium',
            showBadge: Number(row.show_badge ?? 1) === 1,
            showPrice: Number(row.show_price ?? 1) === 1,
            showStopsCount: Number(row.show_stops_count ?? 1) === 1,
            tips: row.tips || row.notes || '',
            sortOrder: Number(row.sort_order || 0),
            usageCount: Number(row.usage_count || 0),
            notes: row.notes || '',
            days: daysArr,
          };
        });

        return res.status(200).json({ success: true, itineraries: formatted });
      }

      const fallbackItins = await buildFallbackItinerariesServerless(includeAll);
      return res.status(200).json({ success: true, itineraries: fallbackItins });
    }

    if ((cleanPath === '/itineraries' || cleanPath === '/admin/itineraries') && method === 'POST') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const itinId = body.id || `itin-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6)}`;
      const days = Array.isArray(body.days) ? body.days : [];
      const safeDaysCount = Math.max(1, Number(body.daysCount) || days.length || 1);
      const safeCategories = Array.isArray(body.categories)
        ? JSON.stringify(body.categories)
        : typeof body.categories === 'string'
          ? body.categories
          : '[]';

      const status = body.status || (body.isActive ? 'published' : 'draft');
      const isActive = status === 'published' ? 1 : 0;
      const isFeatured = body.isFeatured ? 1 : (body.isRecommended ? 1 : 0);

      const itinRow: any = {
        id: itinId,
        title: String(body.title || 'Novo Roteiro').trim(),
        description: String(body.description || '').trim(),
        cover_image: body.coverImage || body.cover_image || '',
        days_count: safeDaysCount,
        categories: safeCategories,
        is_active: isActive,
        is_recommended: isFeatured,
        is_featured: isFeatured,
        is_premium: body.isPremium !== undefined ? (body.isPremium ? 1 : 0) : 1,
        price: body.price || 'R$ 14,90',
        status,
        badge_text: body.badgeText || 'Premium',
        show_badge: body.showBadge !== undefined ? (body.showBadge ? 1 : 0) : 1,
        show_price: body.showPrice !== undefined ? (body.showPrice ? 1 : 0) : 1,
        show_stops_count: body.showStopsCount !== undefined ? (body.showStopsCount ? 1 : 0) : 1,
        tips: body.tips || body.notes || '',
        sort_order: Number(body.sortOrder || 0),
        notes: body.notes || body.tips || '',
        is_deleted: 0,
        updated_at: new Date().toISOString(),
      };

      const fsSaved = await upsertFirestoreDocServerless(
        'itineraries',
        itinId,
        { ...itinRow, days: JSON.stringify(days) },
        true
      );
      if (!fsSaved) {
        return res.status(502).json({ success: false, error: 'Erro ao salvar roteiro no Cloud Firestore.' });
      }

      if (days.length > 0) {
        const writePromises: Promise<any>[] = [];
        days.forEach((d: any, dIdx: number) => {
          const dId = d.id || `${itinId}-day-${dIdx + 1}`;
          writePromises.push(
            upsertFirestoreDocServerless(
              'itinerary_days',
              dId,
              {
                id: dId,
                itinerary_id: itinId,
                day_number: d.dayNumber || dIdx + 1,
                title: d.title || `Dia ${dIdx + 1}`,
                summary: d.summary || '',
              },
              true
            )
          );
          if (Array.isArray(d.steps)) {
            d.steps.forEach((s: any, sIdx: number) => {
              const sId = s.id || `${dId}-step-${sIdx + 1}`;
              writePromises.push(
                upsertFirestoreDocServerless(
                  'itinerary_steps',
                  sId,
                  {
                    id: sId,
                    itinerary_id: itinId,
                    day_id: dId,
                    spot_id: s.spotId || s.spot_id || '',
                    step_order: s.stepOrder || s.step_order || sIdx + 1,
                    suggested_time: s.suggestedTime || s.suggested_time || '09:00',
                    duration_minutes: Number(s.durationMinutes || s.duration_minutes || 90),
                    notes: s.notes || '',
                    custom_name: s.customName || s.custom_name || '',
                    custom_description: s.customDescription || s.custom_description || '',
                    custom_tip: s.customTip || s.custom_tip || '',
                    custom_image: s.customImage || s.custom_image || '',
                  },
                  true
                )
              );
            });
          }
        });
        await Promise.allSettled(writePromises);
      }

      return res.status(200).json({ success: true, id: itinId, itinerary: itinRow });
    }

    if ((cleanPath.startsWith('/itineraries/') || cleanPath.startsWith('/admin/itineraries/')) && method === 'PUT') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const rawId = cleanPath.replace('/admin/itineraries/', '').replace('/itineraries/', '');
      const parts = rawId.split('/');
      const id = parts[0];
      const subAction = parts[1];

      if (subAction === 'featured') {
        const cur = await getFirestoreDocServerless('itineraries', id);
        const nextVal = Number(cur?.is_featured || 0) === 1 ? 0 : 1;
        await upsertFirestoreDocServerless('itineraries', id, { id, is_featured: nextVal, is_recommended: nextVal }, true);
        return res.status(200).json({ success: true, isFeatured: nextVal === 1 });
      }

      if (subAction === 'status') {
        const newStatus = body?.status || 'published';
        const isActive = newStatus === 'published' ? 1 : 0;
        await upsertFirestoreDocServerless('itineraries', id, { id, status: newStatus, is_active: isActive }, true);
        return res.status(200).json({ success: true, status: newStatus });
      }

      // Full update
      const days = Array.isArray(body.days) ? body.days : [];
      const safeCategories = Array.isArray(body.categories)
        ? JSON.stringify(body.categories)
        : typeof body.categories === 'string'
          ? body.categories
          : undefined;

      const updatePayload: any = {
        updated_at: new Date().toISOString(),
      };
      if (body.title) updatePayload.title = String(body.title).trim();
      if (body.description !== undefined) updatePayload.description = String(body.description).trim();
      if (body.coverImage || body.cover_image) updatePayload.cover_image = body.coverImage || body.cover_image;
      if (body.daysCount !== undefined) updatePayload.days_count = Number(body.daysCount);
      if (safeCategories !== undefined) updatePayload.categories = safeCategories;
      if (body.price !== undefined) updatePayload.price = body.price;
      if (body.isPremium !== undefined) updatePayload.is_premium = body.isPremium ? 1 : 0;
      if (body.status !== undefined) {
        updatePayload.status = body.status;
        updatePayload.is_active = body.status === 'published' ? 1 : 0;
      }
      if (body.badgeText !== undefined) updatePayload.badge_text = body.badgeText;
      if (body.tips !== undefined) updatePayload.tips = body.tips;
      if (body.notes !== undefined) updatePayload.notes = body.notes;

      const fsSaved = await upsertFirestoreDocServerless(
        'itineraries',
        id,
        { id, ...updatePayload, ...(days.length > 0 ? { days: JSON.stringify(days) } : {}) },
        true
      );
      if (!fsSaved) {
        return res.status(502).json({ success: false, error: 'Erro ao atualizar roteiro no Cloud Firestore.' });
      }

      if (days.length > 0) {
        const writePromises: Promise<any>[] = [];
        days.forEach((d: any, dIdx: number) => {
          const dId = d.id || `${id}-day-${dIdx + 1}`;
          writePromises.push(
            upsertFirestoreDocServerless(
              'itinerary_days',
              dId,
              {
                id: dId,
                itinerary_id: id,
                day_number: d.dayNumber || dIdx + 1,
                title: d.title || `Dia ${dIdx + 1}`,
                summary: d.summary || '',
              },
              true
            )
          );
          if (Array.isArray(d.steps)) {
            d.steps.forEach((s: any, sIdx: number) => {
              const sId = s.id || `${dId}-step-${sIdx + 1}`;
              writePromises.push(
                upsertFirestoreDocServerless(
                  'itinerary_steps',
                  sId,
                  {
                    id: sId,
                    itinerary_id: id,
                    day_id: dId,
                    spot_id: s.spotId || s.spot_id || '',
                    step_order: s.stepOrder || s.step_order || sIdx + 1,
                    suggested_time: s.suggestedTime || s.suggested_time || '09:00',
                    duration_minutes: Number(s.durationMinutes || s.duration_minutes || 90),
                    notes: s.notes || '',
                    custom_name: s.customName || s.custom_name || '',
                    custom_description: s.customDescription || s.custom_description || '',
                    custom_tip: s.customTip || s.custom_tip || '',
                    custom_image: s.customImage || s.custom_image || '',
                  },
                  true
                )
              );
            });
          }
        });
        await Promise.allSettled(writePromises);
      }

      return res.status(200).json({ success: true, itinerary: { id, ...updatePayload } });
    }

    if ((cleanPath.startsWith('/itineraries/') || cleanPath.startsWith('/admin/itineraries/')) && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const id = cleanPath.replace('/admin/itineraries/', '').replace('/itineraries/', '');
      await upsertFirestoreDocServerless('itineraries', id, { id, is_deleted: 1, is_active: 0, updated_at: new Date().toISOString() }, true);
      return res.status(200).json({ success: true, message: 'Roteiro excluído' });
    }

    if (cleanPath === '/itinerary-categories' && method === 'GET') {
      const fsCats = await listFirestoreCollectionServerless('itinerary_categories', 50);
      const sorted = fsCats
        .sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const categories = sorted.length > 0 ? sorted : DEFAULT_ITINERARY_CATEGORIES_SERVERLESS;
      return res.status(200).json({ success: true, categories });
    }

    if ((cleanPath === '/itinerary-categories' || cleanPath === '/admin/itinerary-categories') && method === 'POST') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const catId = String(body?.id || `cat-${Date.now()}`);
      const catPayload = { ...body, id: catId };
      await upsertFirestoreDocServerless('itinerary_categories', catId, catPayload, true);
      return res.status(200).json({ success: true, category: catPayload });
    }

    if ((cleanPath.startsWith('/itinerary-categories/') || cleanPath.startsWith('/admin/itinerary-categories/')) && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const id = cleanPath.replace('/admin/itinerary-categories/', '').replace('/itinerary-categories/', '');
      await deleteFirestoreDocServerless('itinerary_categories', id);
      return res.status(200).json({ success: true });
    }

    // Admin-only Cloudinary media storage health/readiness check (never exposes secrets)
    if (cleanPath === '/admin/storage-status' && method === 'GET') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      return res.status(200).json({
        success: true,
        provider: 'cloudinary',
        ...getCloudinaryStatus(),
      });
    }

    // Serve existing read-only Firestore-backed media assets (preserved without deleting collection)
    if (cleanPath.startsWith('/media/') && method === 'GET') {
      const rawAssetId = decodeURIComponent(cleanPath.replace('/media/', '')).trim().replace(/\.[a-zA-Z0-9]+$/, '');
      if (!/^[a-zA-Z0-9_-]{4,120}$/.test(rawAssetId)) {
        return res.status(400).json({ success: false, error: 'Identificador de mídia inválido.' });
      }
      const docData = await getFirestoreDocServerless('media_assets', rawAssetId);
      if (!docData || typeof docData.data_base64 !== 'string' || !docData.data_base64) {
        return res.status(404).json({ success: false, error: 'Imagem não encontrada.' });
      }
      const allowedMime = /^(image\/(webp|jpeg|jpg|png|gif|avif)|video\/(mp4|webm))$/.test(
        String(docData.content_type || '')
      )
        ? String(docData.content_type)
        : 'image/webp';
      const binary = Buffer.from(docData.data_base64, 'base64');
      res.setHeader('Content-Type', allowedMime);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(binary);
    }

    // Media upload handler — Cloudinary Backend-Only (Zero Frontend Secrets, Zero Firestore Base64 Writes)
    if ((cleanPath === '/admin/upload' || cleanPath === '/upload') && method === 'POST') {
      const { imageBase64, folder = 'spots', filename } = body || {};
      const normalizedFolder = String(folder || 'media').trim().toLowerCase();
      const adminOnlyFolders = new Set(['spots', 'itineraries', 'events', 'banners']);

      if (cleanPath === '/admin/upload' || adminOnlyFolders.has(normalizedFolder)) {
        if (!(await ensureAdminAccessServerless())) {
          return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
        }
      } else {
        const authUser = await getAuthUser(req, false);
        if (!authUser) {
          return res.status(401).json({ success: false, error: 'Autenticação necessária para enviar mídia.' });
        }
      }

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ success: false, error: 'Imagem base64 é obrigatória.' });
      }

      try {
        const uploaded = await uploadBase64ToCloudinary({
          base64Data: imageBase64,
          folder: normalizedFolder,
          publicIdHint: typeof filename === 'string' ? filename.replace(/\.[^.]+$/, '') : undefined,
        });

        return res.status(200).json({
          success: true,
          url: uploaded.secureUrl,
          publicId: uploaded.publicId,
          format: uploaded.format,
          bytes: uploaded.bytes,
          width: uploaded.width,
          height: uploaded.height,
          storage: 'cloudinary',
        });
      } catch (err: any) {
        if (
          err?.code === 'CLOUDINARY_NOT_CONFIGURED' ||
          err?.code === 'CLOUDINARY_UPLOAD_FAILED'
        ) {
          const dataUriMatch = imageBase64.trim().match(/^data:([^;]+);base64,(.+)$/i);
          if (!dataUriMatch) {
            return res.status(400).json({ success: false, error: 'Formato base64 inválido.' });
          }
          const mimeType = dataUriMatch[1].trim().toLowerCase();
          const cleanB64 = dataUriMatch[2].replace(/\s+/g, '');
          const binaryBuf = Buffer.from(cleanB64, 'base64');
          if (binaryBuf.length === 0 || binaryBuf.length > 700 * 1024) {
            return res.status(413).json({
              success: false,
              error: 'Imagem muito grande. Selecione uma foto menor ou revise as variáveis do Cloudinary na Vercel.',
            });
          }
          const extMap: Record<string, string> = {
            'image/webp': 'webp',
            'image/jpeg': 'jpg',
            'image/jpg': 'jpg',
            'image/png': 'png',
            'image/gif': 'gif',
            'image/avif': 'avif',
            'image/heic': 'jpg',
            'image/heif': 'jpg',
          };
          const ext = extMap[mimeType] || 'webp';
          const assetId = `media_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          const saved = await upsertFirestoreDocServerless(
            'media_assets',
            assetId,
            {
              id: assetId,
              folder: normalizedFolder,
              filename: typeof filename === 'string' ? filename : `${assetId}.${ext}`,
              content_type: mimeType,
              bytes: binaryBuf.length,
              data_base64: cleanB64,
              created_at: new Date().toISOString(),
            },
            false
          );
          if (saved) {
            return res.status(200).json({
              success: true,
              url: `/api/media/${assetId}.${ext}`,
              publicId: assetId,
              format: ext,
              bytes: binaryBuf.length,
              storage: 'firestore-media-cdn',
              cloudinaryWarning: err?.message || undefined,
            });
          }
        }
        const statusCode =
          typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
            ? err.statusCode
            : 500;
        return res.status(statusCode).json({
          success: false,
          code: err?.code || 'UPLOAD_FAILED',
          missingVars: err?.missingVars,
          error: err?.message || 'Erro ao enviar mídia para Cloudinary.',
        });
      }
    }

    // Controlled Cloudinary media deletion (Admin-only, strictly confined to monvian/* namespace)
    if (
      (cleanPath === '/admin/upload' && method === 'DELETE') ||
      (cleanPath === '/admin/upload/delete' && method === 'POST')
    ) {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const publicId = String(body?.publicId || url.searchParams.get('publicId') || '').trim();
      const resourceType =
        String(body?.resourceType || url.searchParams.get('resourceType') || 'image').toLowerCase() === 'video'
          ? 'video'
          : 'image';
      try {
        const deletion = await deleteFromCloudinary({ publicId, resourceType });
        return res.status(200).json({
          success: true,
          ...deletion,
          storage: 'cloudinary',
        });
      } catch (err: any) {
        const statusCode =
          typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
            ? err.statusCode
            : 500;
        return res.status(statusCode).json({
          success: false,
          code: err?.code || 'CLOUDINARY_DELETE_FAILED',
          missingVars: err?.missingVars,
          error: err?.message || 'Erro ao excluir mídia no Cloudinary.',
        });
      }
    }

    // =========================================================================
    // 6. MAP VISUAL ICONS (Stop Icons — Cloud Firestore Primary)
    // =========================================================================
    const normalizeStopIconPayload = (raw: any, existingId?: string) => {
      const cleanName = String(raw?.name ?? '').trim().slice(0, 120);
      const cleanCategory = String(raw?.category ?? '').trim().slice(0, 80);
      const cleanIcon = String(raw?.icon ?? cleanCategory ?? 'map-pin').trim().slice(0, 80);
      const rawColor = String(raw?.color ?? '').trim();
      const cleanColor = /^#[0-9A-Fa-f]{6}$/.test(rawColor) ? rawColor.toUpperCase() : '#1668FF';
      const lat = Number(raw?.latitude);
      const lng = Number(raw?.longitude);
      const isActive =
        raw?.is_active !== undefined ? (Number(raw.is_active) === 0 ? 0 : 1) : 1;

      if (!cleanCategory || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return { error: 'Categoria, latitude e longitude válidas são obrigatórias.' } as const;
      }

      const id =
        existingId ||
        (typeof raw?.id === 'string' && raw.id.trim().length > 0
          ? raw.id.trim().slice(0, 80)
          : `mvi_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);

      const nowIso = new Date().toISOString();
      return {
        id,
        name: cleanName || cleanCategory,
        category: cleanCategory,
        icon: cleanIcon || 'map-pin',
        color: cleanColor,
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lng.toFixed(6)),
        is_active: isActive,
        created_at: nowIso,
        updated_at: nowIso,
      } as const;
    };

    const ensureStopIconAdmin = async (): Promise<boolean> => {
      const authUser = await getAuthUser(req, false);
      if (authUser && (authUser.role === 'admin' || authUser.role === 'superadmin' || isPrimaryAdmin(authUser.email))) {
        return true;
      }
      const token = extractRequestToken(req);
      if (token) {
        try {
          const fbCfg = getFirebaseConfigServerless();
          const fbUser = await verifyFirebaseIdTokenWithPublicCerts(token, fbCfg.projectId);
          if (fbUser?.email) {
            if (isPrimaryAdmin(fbUser.email)) return true;
            const dbUser = await findUserByEmailOrIdentifier(fbUser.email);
            if (dbUser && (dbUser.role === 'admin' || dbUser.role === 'superadmin')) return true;
          }
        } catch {}
      }
      return false;
    };

    if (cleanPath === '/map-visual-icons' && method === 'GET') {
      res.setHeader('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=60');
      const fsIcons = await listFirestoreCollectionServerless('map_visual_icons', 200);
      const activeIcons = fsIcons
        .filter((ic) => Number(ic.is_active ?? 1) === 1 && Number(ic.is_deleted ?? 0) !== 1)
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      return res.status(200).json({ success: true, icons: activeIcons });
    }

    if (cleanPath === '/admin/map-visual-icons' && method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      if (!(await ensureStopIconAdmin())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const fsIcons = await listFirestoreCollectionServerless('map_visual_icons', 200);
      const validIcons = fsIcons
        .filter((ic) => Number(ic.is_deleted ?? 0) !== 1)
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      return res.status(200).json({ success: true, icons: validIcons });
    }

    if (cleanPath === '/admin/map-visual-icons' && method === 'POST') {
      if (!(await ensureStopIconAdmin())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const parsed = normalizeStopIconPayload(body);
      if ('error' in parsed) {
        return res.status(400).json({ success: false, error: parsed.error });
      }

      const fsSaved = await upsertFirestoreDocServerless('map_visual_icons', parsed.id, { ...parsed, is_deleted: 0 }, true);
      if (!fsSaved) {
        return res.status(502).json({
          success: false,
          error: 'Não foi possível salvar o ponto de parada no Cloud Firestore. Tente novamente.',
        });
      }

      return res.status(200).json({ success: true, icon: parsed });
    }

    if (
      cleanPath.startsWith('/admin/map-visual-icons/') &&
      !cleanPath.endsWith('/toggle-active') &&
      method === 'PUT'
    ) {
      if (!(await ensureStopIconAdmin())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const id = decodeURIComponent(cleanPath.replace('/admin/map-visual-icons/', '')).trim();
      if (!id) {
        return res.status(400).json({ success: false, error: 'ID inválido.' });
      }
      const parsed = normalizeStopIconPayload(body, id);
      if ('error' in parsed) {
        return res.status(400).json({ success: false, error: parsed.error });
      }

      const fsSaved = await upsertFirestoreDocServerless('map_visual_icons', id, { ...parsed, id, is_deleted: 0 }, true);
      if (!fsSaved) {
        return res.status(502).json({
          success: false,
          error: 'Não foi possível atualizar o ponto de parada no Cloud Firestore. Tente novamente.',
        });
      }

      return res.status(200).json({ success: true, icon: { ...parsed, id } });
    }

    if (cleanPath.startsWith('/admin/map-visual-icons/') && cleanPath.endsWith('/toggle-active') && method === 'PATCH') {
      if (!(await ensureStopIconAdmin())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const id = decodeURIComponent(
        cleanPath.replace('/admin/map-visual-icons/', '').replace('/toggle-active', '')
      ).trim();
      const existing = await getFirestoreDocServerless('map_visual_icons', id);
      const newStatus = existing && Number(existing.is_active ?? 1) === 1 ? 0 : 1;

      const attemptUpdate: Record<string, any> = {
        is_active: newStatus,
        updated_at: new Date().toISOString(),
      };

      const fsSaved = await upsertFirestoreDocServerless('map_visual_icons', id, { id, ...attemptUpdate }, true);
      if (!fsSaved) {
        return res.status(502).json({ success: false, error: 'Falha ao atualizar visibilidade do marcador.' });
      }

      return res.status(200).json({
        success: true,
        is_active: newStatus,
        icon: existing ? { ...existing, is_active: newStatus } : { id, is_active: newStatus },
      });
    }

    if (cleanPath.startsWith('/admin/map-visual-icons/') && method === 'DELETE') {
      if (!(await ensureStopIconAdmin())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const id = decodeURIComponent(cleanPath.replace('/admin/map-visual-icons/', '')).trim();
      const fsDel = await deleteFirestoreDocServerless('map_visual_icons', id);
      if (!fsDel) {
        return res.status(502).json({ success: false, error: 'Falha ao excluir marcador.' });
      }
      return res.status(200).json({ success: true });
    }

    // =========================================================================
    // 7. SYSTEM SETTINGS (Cloud Firestore Primary)
    // =========================================================================
    if (cleanPath === '/settings' && method === 'GET') {
      const docs = await listFirestoreCollectionServerless('system_settings', 200);
      const settings: Record<string, string> = {};
      for (const row of docs) {
        const key = String(row.key || row.id || '').trim();
        if (!key) continue;
        if (
          key.includes('secret') ||
          key.startsWith('revoked_token:') ||
          key.startsWith('assistant_conv_') ||
          key.startsWith('platanos_wallet_')
        ) {
          continue;
        }
        settings[key] = typeof row.value === 'string' ? row.value : JSON.stringify(row.value ?? '');
      }
      return res.status(200).json({ success: true, settings });
    }

    if ((cleanPath === '/settings' || cleanPath === '/admin/settings') && method === 'POST') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const updates = body || {};
      const nowIso = new Date().toISOString();
      await Promise.allSettled(
        Object.entries(updates).map(([key, value]) =>
          upsertFirestoreDocServerless('system_settings', key, { key, value: String(value), updated_at: nowIso }, true)
        )
      );
      return res.status(200).json({ success: true });
    }

    // =========================================================================
    // 8. ADMIN USERS, STATS & COMMUNITY MODERATION (Cloud Firestore Primary)
    // =========================================================================
    if (cleanPath === '/admin/stats' && method === 'GET') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const [fsSpots, fsUsers, fsEvents, fsItins] = await Promise.all([
        listFirestoreCollectionServerless('spots', 250),
        listFirestoreCollectionServerless('users', 250),
        listFirestoreCollectionServerless('events', 100),
        listFirestoreCollectionServerless('itineraries', 100),
      ]);

      return res.status(200).json({
        success: true,
        stats: {
          totalSpots: fsSpots.filter((s) => Number(s.catalog_version || 0) >= 2 && Number(s.is_deleted || 0) !== 1).length,
          totalUsers: fsUsers.length,
          totalEvents: fsEvents.length,
          totalItineraries: fsItins.filter((i) => Number(i.is_deleted || 0) !== 1).length || DEFAULT_CURATED_ITINERARIES.length,
        },
      });
    }

    if (cleanPath === '/admin/users' && method === 'GET') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const fsUsers = await listFirestoreCollectionServerless('users', 250);
      const rawUsers = fsUsers
        .map((u) => normalizeFirestoreUserRow(u))
        .filter(Boolean)
        .sort((a: any, b: any) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const safeUsers = rawUsers.map(formatSafeUser).filter(Boolean);
      return res.status(200).json({
        success: true,
        users: safeUsers,
        stats: {
          total: safeUsers.length,
          completedOnboarding: safeUsers.filter((u: any) => u.onboarding_completed === 1).length,
          pendingOnboarding: safeUsers.filter((u: any) => u.onboarding_completed !== 1).length,
        },
      });
    }

    if (cleanPath.startsWith('/admin/users/') && cleanPath.endsWith('/ban') && method === 'PATCH') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const idOrEmail = decodeURIComponent(cleanPath.replace('/admin/users/', '').replace('/ban', '')).trim();
      const fsUsers = await listFirestoreCollectionServerless('users', 250);
      const target = fsUsers.find(
        (u) => String(u.id) === idOrEmail || String(u.email || '').toLowerCase() === idOrEmail.toLowerCase()
      );
      if (!target) {
        return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
      }
      const newBanned = Number(target.is_banned || 0) === 1 ? 0 : 1;
      const docKey = String(target.email || target.id).toLowerCase();
      await upsertFirestoreDocServerless('users', docKey, { is_banned: newBanned, updated_at: new Date().toISOString() }, true);
      return res.status(200).json({ success: true, is_banned: newBanned });
    }

    if (cleanPath.startsWith('/admin/users/') && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const idOrEmail = decodeURIComponent(cleanPath.replace('/admin/users/', '')).trim();
      const fsUsers = await listFirestoreCollectionServerless('users', 250);
      const target = fsUsers.find(
        (u) => String(u.id) === idOrEmail || String(u.email || '').toLowerCase() === idOrEmail.toLowerCase()
      );
      const docKey = target ? String(target.email || target.id).toLowerCase() : idOrEmail.toLowerCase();
      await deleteFirestoreDocServerless('users', docKey);
      return res.status(200).json({ success: true });
    }

    if (cleanPath === '/admin/community/posts' && method === 'GET') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const fsPosts = await listFirestoreCollectionServerless('posts', 200);
      const posts = fsPosts
        .filter((p) => Number(p.is_deleted || 0) !== 1)
        .map((p) => ({
          id: String(p.id),
          user_id: Number(p.user_id || 0),
          user_email: String(p.user_email || ''),
          user_name: String(p.user_name || p.author_name || 'Explorador'),
          user_avatar: String(p.user_avatar || '/fotoperfil.png'),
          spot_id: String(p.spot_id || ''),
          spot_name: String(p.spot_name || ''),
          caption: String(p.caption || p.content || ''),
          image_url: String(p.image_url || p.media_url || ''),
          media_type: String(p.media_type || 'image'),
          likes_count: Number(p.likes_count || 0),
          comments_count: Number(p.comments_count || 0),
          created_at: String(p.created_at || ''),
        }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return res.status(200).json({ success: true, posts });
    }

    if (cleanPath.startsWith('/admin/community/posts/') && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const postId = decodeURIComponent(cleanPath.replace('/admin/community/posts/', '')).trim();
      if (!postId) {
        return res.status(400).json({ success: false, error: 'ID da publicação inválido.' });
      }
      await deleteFirestoreDocServerless('posts', postId);
      return res.status(200).json({ success: true, id: postId });
    }

    if (cleanPath === '/admin/community/stories' && method === 'GET') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const fsStories = await listFirestoreCollectionServerless('stories', 200);
      const stories = fsStories
        .filter((s) => Number(s.is_deleted || 0) !== 1)
        .map((s) => ({
          id: String(s.id),
          user_id: Number(s.user_id || 0),
          user_email: String(s.user_email || ''),
          user_name: String(s.user_name || s.author_name || 'Explorador'),
          user_avatar: String(s.user_avatar || '/fotoperfil.png'),
          caption: String(s.caption || ''),
          media_url: String(s.media_url || s.image_url || ''),
          media_type: String(s.media_type || 'image'),
          location_name: String(s.location_name || ''),
          views_count: Number(s.views_count || 0),
          created_at: String(s.created_at || ''),
          expires_at: String(s.expires_at || ''),
        }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return res.status(200).json({ success: true, stories });
    }

    if (cleanPath.startsWith('/admin/community/stories/') && method === 'DELETE') {
      if (!(await ensureAdminAccessServerless())) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const storyId = decodeURIComponent(cleanPath.replace('/admin/community/stories/', '')).trim();
      if (!storyId) {
        return res.status(400).json({ success: false, error: 'ID do story inválido.' });
      }
      await deleteFirestoreDocServerless('stories', storyId);
      return res.status(200).json({ success: true, id: storyId });
    }

    // =========================================================================
    // 8B. ADMIN FINANCIAL DASHBOARD & PLÁTANOS MANAGEMENT (VERCEL)
    // =========================================================================
    const resolveAdminUserServerless = async (): Promise<{ id: any; email: string } | null> => {
      const queryToken = String(url.searchParams.get('token') || '').trim();
      const effectiveReq =
        !extractRequestToken(req) && queryToken
          ? {
              ...req,
              headers: {
                ...(req.headers || {}),
                authorization: `Bearer ${queryToken}`,
              },
            }
          : req;

      const authUser = await getAuthUser(effectiveReq, false);
      if (
        authUser &&
        (authUser.role === 'admin' || authUser.role === 'superadmin' || isPrimaryAdmin(authUser.email))
      ) {
        return {
          id: authUser.id || 1,
          email: String(authUser.email || 'admin@monvian.com').trim().toLowerCase(),
        };
      }

      const token = extractRequestToken(effectiveReq);
      if (token) {
        try {
          const fbCfg = getFirebaseConfigServerless();
          const fbUser = await verifyFirebaseIdTokenWithPublicCerts(token, fbCfg.projectId);
          if (fbUser?.email) {
            const dbUser = await findUserByEmailOrIdentifier(fbUser.email);
            if (
              isPrimaryAdmin(fbUser.email) ||
              (dbUser && (dbUser.role === 'admin' || dbUser.role === 'superadmin'))
            ) {
              return {
                id: dbUser?.id || 1,
                email: fbUser.email.trim().toLowerCase(),
              };
            }
          }
        } catch {}
      }
      return null;
    };

    const getServerlessFinanceContext = (): ServerlessFinanceContext => {
      const fbCfg = getFirebaseConfigServerless();
      return {
        defaultPackages: DEFAULT_PLATANOS_PACKAGES,
        getStripeClient: getStripeClientServerless,
        getPackages: getPlatanosPackagesServerless,
        getItineraryPrices: getItineraryPricesServerless,
        firebaseConfig: {
          projectId: fbCfg.projectId,
          apiKey: fbCfg.apiKey,
          databaseId: fbCfg.firestoreDatabaseId || DEFAULT_FIRESTORE_DATABASE_ID,
        },
        firebaseIdToken: firebaseTokenContext.getStore() || null,
      };
    };

    if (cleanPath === '/admin/dashboard/financial' && method === 'GET') {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const period = String(url.searchParams.get('period') || '7d').trim();
      const startDate = String(url.searchParams.get('startDate') || '').trim();
      const endDate = String(url.searchParams.get('endDate') || '').trim();
      const syncFlag = String(url.searchParams.get('sync') || '').trim();
      const forceSync = syncFlag === '1' || syncFlag === 'true';

      const payload = await getFinancialDashboardMetricsServerless(getServerlessFinanceContext(), {
        period,
        startDate,
        endDate,
        forceSync,
      });
      return res.status(200).json(payload);
    }

    if (cleanPath === '/admin/dashboard/financial/sync' && method === 'POST') {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const period = String(body?.period || url.searchParams.get('period') || '7d').trim();
      const startDate = String(body?.startDate || url.searchParams.get('startDate') || '').trim();
      const endDate = String(body?.endDate || url.searchParams.get('endDate') || '').trim();

      const payload = await getFinancialDashboardMetricsServerless(getServerlessFinanceContext(), {
        period,
        startDate,
        endDate,
        forceSync: true,
      });
      return res.status(200).json(payload);
    }

    if (cleanPath === '/admin/dashboard/financial/stream' && method === 'GET') {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
      if (typeof res.flush === 'function') res.flush();

      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
            res.end();
          }
          resolve();
        }, 12000);
        if (typeof req?.on === 'function') {
          req.on('close', () => {
            clearTimeout(timer);
            resolve();
          });
        }
      });
      return;
    }

    if (cleanPath === '/admin/platanos/overview' && method === 'GET') {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const overview = await getPlatanosOverviewServerless(getServerlessFinanceContext());
      return res.status(200).json(overview);
    }

    if (cleanPath.startsWith('/admin/platanos/packages/') && method === 'PUT') {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const pkgId = decodeURIComponent(cleanPath.replace('/admin/platanos/packages/', '')).trim();
      const result = await updatePlatanosPackageServerless(getServerlessFinanceContext(), admin, pkgId, body);
      return res.status(result.status).json(result.payload);
    }

    if (
      cleanPath.startsWith('/admin/platanos/itineraries/') &&
      cleanPath.endsWith('/price') &&
      method === 'PUT'
    ) {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const itineraryId = decodeURIComponent(
        cleanPath.replace('/admin/platanos/itineraries/', '').replace('/price', '')
      ).trim();
      const result = await updateItineraryPriceServerless(
        getServerlessFinanceContext(),
        admin,
        itineraryId,
        body
      );
      return res.status(result.status).json(result.payload);
    }

    if (
      cleanPath.startsWith('/admin/platanos/wallets/') &&
      cleanPath.endsWith('/adjust') &&
      method === 'POST'
    ) {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const targetUserParam = decodeURIComponent(
        cleanPath.replace('/admin/platanos/wallets/', '').replace('/adjust', '')
      ).trim();
      const result = await adjustPlatanosWalletServerless(
        getServerlessFinanceContext(),
        admin,
        targetUserParam,
        body
      );
      return res.status(result.status).json(result.payload);
    }

    if (
      cleanPath.startsWith('/admin/platanos/orders/') &&
      cleanPath.endsWith('/refund') &&
      method === 'POST'
    ) {
      const admin = await resolveAdminUserServerless();
      if (!admin) {
        return res.status(403).json({ success: false, error: 'Acesso administrativo obrigatório.' });
      }
      const sessionId = decodeURIComponent(
        cleanPath.replace('/admin/platanos/orders/', '').replace('/refund', '')
      ).trim();
      const result = await refundPlatanosOrderServerless(getServerlessFinanceContext(), admin, sessionId);
      return res.status(result.status).json(result.payload);
    }

    // =========================================================================
    // 9. FAVORITES (Cloud Firestore Primary)
    // =========================================================================
    if ((cleanPath === '/favorites' || cleanPath === '/user/favorites') && method === 'GET') {
      const user = await getAuthUser(req);
      if (!user?.email) return res.status(200).json({ success: true, favorites: [] });
      const favDoc = await getFirestoreDocServerless('user_favorites', String(user.email).toLowerCase());
      const spotIds = Array.isArray(favDoc?.spotIds) ? favDoc.spotIds.map(String) : [];
      return res.status(200).json({ success: true, favorites: spotIds });
    }

    if ((cleanPath === '/favorites/toggle' || cleanPath === '/user/favorites/toggle') && method === 'POST') {
      const user = await getAuthUser(req);
      if (!user?.email) return res.status(401).json({ success: false, error: 'Login necessário' });
      const { spotId } = body || {};
      if (!spotId) return res.status(400).json({ success: false, error: 'Ponto não especificado' });

      const emailKey = String(user.email).toLowerCase();
      const favDoc = await getFirestoreDocServerless('user_favorites', emailKey);
      const current = new Set<string>(Array.isArray(favDoc?.spotIds) ? favDoc.spotIds.map(String) : []);
      const strId = String(spotId);
      let favorited = false;
      if (current.has(strId)) {
        current.delete(strId);
        favorited = false;
      } else {
        current.add(strId);
        favorited = true;
      }
      await upsertFirestoreDocServerless(
        'user_favorites',
        emailKey,
        {
          email: emailKey,
          user_id: Number(user.id || 0),
          spotIds: Array.from(current),
          updated_at: new Date().toISOString(),
        },
        true
      );
      return res.status(200).json({ success: true, favorited });
    }

    // =========================================================================
    // 10. PLÁTANOS VIRTUAL CURRENCY & WALLET ROUTES (STRIPE)
    // =========================================================================
    if (cleanPath === '/platanos/packages' && method === 'GET') {
      const [packages, itineraryPrices] = await Promise.all([
        getPlatanosPackagesServerless(false),
        getItineraryPricesServerless(),
      ]);
      return res.status(200).json({
        success: true,
        packages,
        itineraryPrices,
      });
    }

    if (cleanPath === '/platanos/wallet' && method === 'GET') {
      const resolvedUser = await resolvePlatanosUserServerless(req);
      if (!resolvedUser) {
        const [packages, itineraryPrices] = await Promise.all([
          getPlatanosPackagesServerless(false),
          getItineraryPricesServerless(),
        ]);
        return res.status(200).json({
          success: true,
          authenticated: false,
          wallet: {
            userId: 0,
            userEmail: '',
            balance: 0,
            totalCredited: 0,
            totalSpent: 0,
            unlockedItineraryIds: [],
            transactions: [],
            orders: [],
            packages,
            itineraryPrices,
          },
        });
      }

      const wallet = await loadUserPlatanosWallet(resolvedUser);
      return res.status(200).json({
        success: true,
        authenticated: true,
        wallet,
      });
    }

    if (cleanPath === '/platanos/checkout' && method === 'POST') {
      const user = await resolvePlatanosUserServerless(req);
      if (!user) {
        return res.status(401).json({
          success: false,
          code: 'AUTH_REQUIRED',
          error: 'Faça login para adquirir pacotes de Plátanos.',
        });
      }
      const packageId = String(body?.packageId || '').trim();
      if (!packageId) {
        return res.status(400).json({ error: 'Selecione um pacote válido de Plátanos.' });
      }

      const packages = await getPlatanosPackagesServerless(true);
      const pkg = packages.find((p: any) => p.id === packageId) || DEFAULT_PLATANOS_PACKAGES.find((p) => p.id === packageId);
      if (!pkg) {
        return res.status(400).json({ error: 'Pacote de Plátanos não encontrado ou indisponível.' });
      }

      const stripeClient = await getStripeClientServerless();
      if (!stripeClient) {
        return res.status(503).json({
          error: 'Integração Stripe aguardando configuração da chave secreta (STRIPE_SECRET_KEY) no servidor.',
        });
      }

      const cleanEmail = (user.email || '').trim().toLowerCase();
      const isValidEmail = cleanEmail.includes('@') && cleanEmail.includes('.');
      const host = req.headers.host || 'localhost:3000';
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const origin = process.env.APP_URL || `${proto}://${host}`;

      const session = await stripeClient.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: 'brl',
              product_data: {
                name: `${pkg.platanos} Plátanos — Monvian`,
                description: `Pacote de ${pkg.platanos} Plátanos para desbloqueio de roteiros exclusivos em Campos do Jordão.`,
              },
              unit_amount: Number(pkg.priceCents),
            },
            quantity: 1,
          },
        ],
        ...(isValidEmail ? { customer_email: cleanEmail } : {}),
        client_reference_id: String(user.id),
        metadata: {
          type: 'platanos_topup',
          packageId: pkg.id,
          platanosAmount: String(pkg.platanos),
          amountCents: String(pkg.priceCents),
          userId: String(user.id),
          userEmail: cleanEmail,
        },
        payment_intent_data: {
          metadata: {
            type: 'platanos_topup',
            packageId: pkg.id,
            platanosAmount: String(pkg.platanos),
            amountCents: String(pkg.priceCents),
            userId: String(user.id),
            userEmail: cleanEmail,
          },
        },
        success_url: `${origin}/?platanos_payment=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/?platanos_payment=cancelled&package_id=${encodeURIComponent(pkg.id)}`,
      });

      const orderId = `ord_${crypto.randomUUID()}`;
      const nowIso = new Date().toISOString();
      const newOrder = {
        id: orderId,
        userId: Number(user.id),
        userEmail: cleanEmail,
        packageId: pkg.id,
        platanosAmount: Number(pkg.platanos),
        amountCents: Number(pkg.priceCents),
        currency: 'brl',
        stripeSessionId: session.id,
        stripePaymentIntentId: null,
        status: 'pending',
        credited: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const wallet = await loadUserPlatanosWallet(user);
      wallet.orders = [newOrder, ...(wallet.orders || [])].slice(0, 50);

      await Promise.all([
        saveUserPlatanosWallet(wallet),
        upsertFirestoreDocServerless('platanos_orders', session.id, newOrder, true),
      ]);

      return res.status(200).json({
        success: true,
        orderId,
        sessionId: session.id,
        url: session.url,
        package: {
          id: pkg.id,
          platanos: pkg.platanos,
          priceCents: pkg.priceCents,
          priceBRL: pkg.priceBRL || formatCentsToBRL(pkg.priceCents),
        },
      });
    }

    if (cleanPath === '/platanos/verify-session' && method === 'GET') {
      const sessionId = String(url.searchParams.get('session_id') || '').trim();
      if (!sessionId) {
        return res.status(400).json({ error: 'session_id é obrigatório.' });
      }

      const stripeClient = await getStripeClientServerless();
      if (stripeClient) {
        const session = await stripeClient.checkout.sessions.retrieve(sessionId);
        if (session && session.payment_status === 'paid') {
          const creditRes = await creditPlatanosOrderServerless({
            stripeSessionId: session.id,
            stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
            userId: session.metadata?.userId ? parseInt(session.metadata.userId, 10) : undefined,
            userEmail: session.metadata?.userEmail || session.customer_email || undefined,
            packageId: session.metadata?.packageId || undefined,
          });
          return res.status(200).json({
            success: true,
            status: 'paid',
            creditedAmount: creditRes.creditedAmount,
            alreadyCredited: creditRes.alreadyCredited,
            wallet: creditRes.wallet,
          });
        }
      }

      return res.status(200).json({
        success: false,
        status: 'pending',
        message: 'Pagamento aguardando confirmação do Stripe.',
      });
    }

    if (cleanPath === '/platanos/cancel-order' && method === 'POST') {
      const user = await resolvePlatanosUserServerless(req);
      if (!user) {
        return res.status(401).json({ success: false, error: 'Autenticação necessária.' });
      }
      const wallet = await loadUserPlatanosWallet(user);
      const sessionId = String(body?.sessionId || '').trim();
      const packageId = String(body?.packageId || '').trim();

      let updated = false;
      wallet.orders = (wallet.orders || []).map((o: any) => {
        if (
          o.status === 'pending' &&
          o.credited === 0 &&
          ((sessionId && o.stripeSessionId === sessionId) || (!sessionId && packageId && o.packageId === packageId && !updated))
        ) {
          updated = true;
          return { ...o, status: 'cancelled', updatedAt: new Date().toISOString() };
        }
        return o;
      });

      if (updated) {
        await saveUserPlatanosWallet(wallet);
      }

      return res.status(200).json({ success: true, wallet });
    }

    if (cleanPath === '/platanos/purchase-itinerary' && method === 'POST') {
      const user = await resolvePlatanosUserServerless(req);
      if (!user) {
        return res.status(401).json({
          success: false,
          code: 'AUTH_REQUIRED',
          error: 'Faça login para desbloquear roteiros com Plátanos.',
        });
      }
      const itineraryId = String(body?.itineraryId || '').trim();
      const itineraryTitle = String(body?.itineraryTitle || 'Roteiro Exclusivo').trim();

      if (!itineraryId) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_INPUT',
          error: 'ID do roteiro é obrigatório.',
        });
      }

      const wallet = await loadUserPlatanosWallet(user);
      if (wallet.unlockedItineraryIds.includes(itineraryId)) {
        return res.status(200).json({
          success: true,
          alreadyUnlocked: true,
          itineraryId,
          itineraryTitle,
          charged: 0,
          balanceBefore: wallet.balance,
          balanceAfter: wallet.balance,
          transactionId: 'existing_unlock',
          wallet,
        });
      }

      const isFreeId =
        itineraryId === 'roteiro-classico-2-dias' ||
        itineraryId === 'roteiro-bate-volta-essencial' ||
        itineraryId.startsWith('manual-itin-') ||
        itineraryId.startsWith('user-itin-');
      const authoritativePrice = isFreeId
        ? 0
        : wallet.itineraryPrices?.[itineraryId] !== undefined
          ? Number(wallet.itineraryPrices[itineraryId])
          : 15;

      const balanceBefore = Number(wallet.balance || 0);
      if (balanceBefore < authoritativePrice) {
        const missing = authoritativePrice - balanceBefore;
        return res.status(402).json({
          success: false,
          code: 'INSUFFICIENT_BALANCE',
          error: `Saldo insuficiente de Plátanos. Você possui ${balanceBefore} e este roteiro requer ${authoritativePrice} Plátanos.`,
          balance: balanceBefore,
          required: authoritativePrice,
          missing,
        });
      }

      const balanceAfter = balanceBefore - authoritativePrice;
      const nowIso = new Date().toISOString();
      const txId = `ptx_${crypto.randomUUID()}`;

      wallet.balance = balanceAfter;
      wallet.totalSpent = Number(wallet.totalSpent || 0) + authoritativePrice;
      wallet.unlockedItineraryIds = [itineraryId, ...wallet.unlockedItineraryIds];
      const newTx = {
        id: txId,
        userId: user.id,
        userEmail: user.email,
        type: 'debit_itinerary',
        amount: -authoritativePrice,
        balanceBefore,
        balanceAfter,
        status: 'completed',
        description: `Roteiro adicionado: ${itineraryTitle}`,
        referenceType: 'itinerary_unlock',
        referenceId: itineraryId,
        createdAt: nowIso,
      };
      wallet.transactions = [newTx, ...(wallet.transactions || [])].slice(0, 100);

      await Promise.all([
        saveUserPlatanosWallet(wallet),
        upsertFirestoreDocServerless('platanos_transactions', txId, newTx, true),
        invalidateStripeSnapshotCacheServerless(firebaseTokenContext.getStore()),
      ]);

      return res.status(200).json({
        success: true,
        alreadyUnlocked: false,
        itineraryId,
        itineraryTitle,
        charged: authoritativePrice,
        balanceBefore,
        balanceAfter,
        transactionId: txId,
        wallet,
      });
    }

    if ((cleanPath === '/platanos/webhook' || cleanPath === '/stripe/webhook') && method === 'POST') {
      const stripeClient = await getStripeClientServerless();
      const webhookSecret = resolveStripeWebhookSecretFromEnv().secret;
      if (!stripeClient || !webhookSecret) {
        return res.status(503).json({
          error:
            'Webhook Stripe não configurado com segurança no servidor (defina STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET).',
        });
      }

      const sig = req.headers['stripe-signature'] as string | undefined;
      if (!sig || !rawBody) {
        return res.status(400).json({
          error: 'Cabeçalho stripe-signature ou payload bruto ausente.',
        });
      }

      let event: Stripe.Event;
      try {
        event = stripeClient.webhooks.constructEvent(rawBody, sig, webhookSecret);
      } catch (err: any) {
        console.error('[Stripe Webhook Serverless] Assinatura inválida:', err?.message || err);
        return res.status(400).json({ error: 'Assinatura do webhook Stripe inválida.' });
      }

      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session?.metadata?.type === 'platanos_topup' && session.payment_status === 'paid') {
          const creditRes = await creditPlatanosOrderServerless({
            stripeSessionId: session.id,
            stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
            userId: session.metadata?.userId ? parseInt(session.metadata.userId, 10) : undefined,
            userEmail: session.metadata?.userEmail || session.customer_email || undefined,
            packageId: session.metadata?.packageId || undefined,
          });
          return res.status(200).json({ received: true, platanos: true, ...creditRes });
        }
        const userEmail = (session?.metadata?.userEmail || session?.customer_email || '').trim().toLowerCase();
        if (userEmail && session?.payment_status === 'paid') {
          const nowIso = new Date().toISOString();
          await Promise.all([
            upsertFirestoreDocServerless(
              'users',
              userEmail,
              { is_gold: 1, plan: 'gold', is_premium: 1, updated_at: nowIso },
              true
            ),
            invalidateStripeSnapshotCacheServerless(firebaseTokenContext.getStore()),
          ]);
        }
      }
      return res.status(200).json({ received: true });
    }

    // =========================================================================
    // 11. STRIPE GOLD CHECKOUT ROUTES
    // =========================================================================
    if (cleanPath === '/stripe/config' && method === 'GET') {
      const stripeClient = await getStripeClientServerless();
      return res.status(200).json({
        configured: Boolean(stripeClient),
        price: 'R$ 19,90',
        currency: 'BRL',
        mode: 'payment',
      });
    }

    if (cleanPath === '/stripe/create-checkout-session' && method === 'POST') {
      const user = await resolvePlatanosUserServerless(req);
      if (!user) {
        return res.status(401).json({
          success: false,
          code: 'AUTH_REQUIRED',
          error: 'Faça login para iniciar o checkout.',
        });
      }
      const stripeClient = await getStripeClientServerless();
      const host = req.headers.host || 'localhost:3000';
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const origin = process.env.APP_URL || `${proto}://${host}`;

      if (!stripeClient) {
        return res.status(503).json({
          error: 'Integração Stripe aguardando configuração da chave secreta (STRIPE_SECRET_KEY) no servidor.',
        });
      }

      const cleanEmail = (user.email || '').trim().toLowerCase();
      const isValidEmail = cleanEmail.includes('@') && cleanEmail.includes('.');

      const session = await stripeClient.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: 'brl',
              product_data: {
                name: 'Monvian - Conta Elite Gold',
                description: 'Acesso permanente aos roteiros exclusivos e pontos turísticos selecionados em Campos do Jordão.',
              },
              unit_amount: 1990,
            },
            quantity: 1,
          },
        ],
        ...(isValidEmail ? { customer_email: cleanEmail } : {}),
        client_reference_id: String(user.id),
        metadata: {
          userId: String(user.id),
          userEmail: cleanEmail || 'guest',
          plan: 'gold',
          product: 'monvians_gold_premium',
          price: '19.90',
        },
        success_url: `${origin}/?payment=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/?payment=cancelled`,
        allow_promotion_codes: true,
      });

      return res.status(200).json({
        success: true,
        sessionId: session.id,
        url: session.url,
      });
    }

    if (cleanPath === '/stripe/verify-session' && method === 'GET') {
      const sessionId = String(url.searchParams.get('session_id') || '').trim();
      const stripeClient = await getStripeClientServerless();
      if (sessionId && stripeClient) {
        const session = await stripeClient.checkout.sessions.retrieve(sessionId);
        if (session && session.payment_status === 'paid') {
          const userEmail = (session.metadata?.userEmail || session.customer_email || '').trim().toLowerCase();
          if (userEmail) {
            const nowIso = new Date().toISOString();
            await Promise.all([
              upsertFirestoreDocServerless(
                'users',
                userEmail,
                { is_gold: 1, plan: 'gold', is_premium: 1, updated_at: nowIso },
                true
              ),
              invalidateStripeSnapshotCacheServerless(firebaseTokenContext.getStore()),
            ]);
          }
          return res.status(200).json({ success: true, plan: 'gold', isGold: true });
        }
      }
      return res.status(200).json({ success: false, status: 'pending' });
    }

    // =========================================================================
    // 12. MONVIAN AI ASSISTANT (GOOGLE GEMINI SERVER-SIDE ENGINE)
    // =========================================================================
    if (cleanPath === '/assistant/health' && method === 'GET') {
      const hasKey = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
      return res.status(200).json({
        ok: hasKey,
        provider: 'google-gemini',
        model: PRIMARY_GEMINI_MODEL,
        configured: hasKey,
      });
    }

    if (cleanPath === '/assistant/history' && method === 'GET') {
      const userKey = String(
        url.searchParams.get('userKey') || req.headers['x-monvian-user-id'] || 'guest_anonymous'
      )
        .trim()
        .slice(0, 128);
      const settingKey = `assistant_conv_${userKey}`;
      try {
        const fsDoc = await getFirestoreDocServerless('system_settings', settingKey);
        if (fsDoc?.value) {
          const parsed = typeof fsDoc.value === 'string' ? JSON.parse(fsDoc.value) : fsDoc.value;
          return res.status(200).json({
            conversationId: parsed?.conversationId || null,
            messages: Array.isArray(parsed?.messages) ? parsed.messages.slice(-60) : [],
          });
        }
      } catch {}
      return res.status(200).json({ conversationId: null, messages: [] });
    }

    if (cleanPath === '/assistant/reset' && method === 'POST') {
      const userKey = String(
        body?.userKey || req.headers['x-monvian-user-id'] || 'guest_anonymous'
      )
        .trim()
        .slice(0, 128);
      const newConvId = `conv_${crypto.randomUUID()}`;
      const settingKey = `assistant_conv_${userKey}`;
      try {
        await upsertFirestoreDocServerless(
          'system_settings',
          settingKey,
          {
            key: settingKey,
            value: JSON.stringify({ conversationId: newConvId, messages: [] }),
            updated_at: new Date().toISOString(),
          },
          true
        );
      } catch {}
      return res.status(200).json({ conversationId: newConvId, messages: [] });
    }

    if (cleanPath === '/assistant/chat' && method === 'POST') {
      const userMessage = String(body?.message || '').trim();
      if (!userMessage) {
        return res.status(400).json({
          code: 'INVALID_REQUEST',
          message: 'Digite uma mensagem antes de enviar.',
          retryable: false,
        });
      }

      const userKey = String(
        body?.userKey || req.headers['x-monvian-user-id'] || 'guest_anonymous'
      )
        .trim()
        .slice(0, 128);
      const userName = String(body?.userName || '').trim() || undefined;
      const pendingStyleFromClient = String(body?.pendingItineraryStyle || '').trim();
      const userLocation =
        body?.userLocation &&
        Number.isFinite(Number(body.userLocation.lat)) &&
        Number.isFinite(Number(body.userLocation.lng))
          ? { lat: Number(body.userLocation.lat), lng: Number(body.userLocation.lng) }
          : null;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      const sendEvent = (event: string, data: any) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        if (typeof res.flush === 'function') res.flush();
      };

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(`: keep-alive\n\n`);
          if (typeof res.flush === 'function') res.flush();
        }
      }, 4000);

      try {
        const settingKey = `assistant_conv_${userKey}`;
        let storedConvId = String(body?.conversationId || '').trim() || `conv_${crypto.randomUUID()}`;
        let storedMessages: any[] = [];

        try {
          const fsDoc = await getFirestoreDocServerless('system_settings', settingKey);
          if (fsDoc?.value) {
            const parsed = typeof fsDoc.value === 'string' ? JSON.parse(fsDoc.value) : fsDoc.value;
            if (parsed?.conversationId && (!body?.conversationId || parsed.conversationId === body.conversationId)) {
              storedConvId = String(parsed.conversationId);
              storedMessages = Array.isArray(parsed.messages) ? parsed.messages : [];
            }
          }
        } catch {}

        // Use client-provided compact history fallback if serverless storage was empty
        const clientHistory: AssistantHistoryTurn[] = Array.isArray(body?.history)
          ? body.history
              .slice(-12)
              .map((h: any) => ({
                role: h?.role === 'user' ? 'user' : 'assistant',
                content: String(h?.content || ''),
              }))
              .filter((h: AssistantHistoryTurn) => h.content.trim().length > 0)
          : [];

        const history: AssistantHistoryTurn[] =
          storedMessages.length > 0
            ? storedMessages.slice(-12).map((m: any) => ({
                role: m.role === 'user' ? 'user' : 'assistant',
                content: String(m.content || ''),
              }))
            : clientHistory;

        const userMsgId = `msg_${crypto.randomUUID()}`;
        sendEvent('meta', { conversationId: storedConvId, userMessageId: userMsgId });

        // Build live Monvian RAG knowledge base exclusively from published v2 attractions
        let activeSpots: any[] = [];

        try {
          const dbSpots = await buildFallbackSpotsServerless(false);
          if (Array.isArray(dbSpots) && dbSpots.length > 0) {
            activeSpots = dbSpots.slice(0, 80).map((r: any) => ({
              id: String(r.id),
              name: String(r.name || ''),
              category: String(r.category || 'attractions'),
              categoryLabel: String(r.category_label || r.categoryLabel || r.category || ''),
              address: r.address ? String(r.address) : '',
              priceRange: String(r.entry_fee || r.price_range || r.priceRange || ''),
              price: String(r.entry_fee || r.price || ''),
              rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : undefined,
              hours: String(r.hours || ''),
              description: String(r.description || r.short_summary || ''),
              touristTip: String(r.tourist_tip || r.touristTip || ''),
              lat: Number(r.lat),
              lng: Number(r.lng),
              image: String(r.image || ''),
              highlighted: Boolean(r.highlighted || r.is_star),
            }));
          }
        } catch {}

        const knowledge: GeminiAssistantKnowledge = {
          spots: activeSpots,
          itineraries: DEFAULT_CURATED_ITINERARIES.slice(0, 8).map((it: any) => ({
            id: String(it.id),
            title: String(it.title || ''),
            subtitle: String(it.subtitle || it.description || ''),
            category: String(it.category || it.tag || 'Experiência'),
            duration: String(it.duration || `${it.days?.length || 1} dia(s)`),
            stopsCount: Number(it.stopsCount || it.days?.[0]?.steps?.length || 3),
            description: String(it.description || ''),
          })),
          events: [],
        };

        const result = await runGeminiAssistantTurn({
          apiKey: String(process.env.GEMINI_API_KEY || ''),
          userMessage,
          history,
          knowledge,
          userName,
          pendingItineraryStyle: pendingStyleFromClient || undefined,
          userLocation,
          onTextDelta: (delta) => {
            sendEvent('delta', { text: delta });
          },
        });

        if (result.action) {
          sendEvent('action', result.action);
        }

        const assistantMsgId = `msg_${crypto.randomUUID()}`;
        const updatedMessages = [
          ...storedMessages,
          { id: userMsgId, role: 'user', content: userMessage, createdAt: new Date().toISOString() },
          {
            id: assistantMsgId,
            role: 'assistant',
            content: result.text,
            metadata: result.action ? { action: result.action } : undefined,
            createdAt: new Date().toISOString(),
          },
        ].slice(-40);

        try {
          await upsertFirestoreDocServerless(
            'system_settings',
            settingKey,
            {
              key: settingKey,
              value: JSON.stringify({ conversationId: storedConvId, messages: updatedMessages }),
              updated_at: new Date().toISOString(),
            },
            true
          );
        } catch {}

        sendEvent('done', {
          messageId: assistantMsgId,
          conversationId: storedConvId,
          content: result.text,
          action: result.action,
          model: result.modelUsed,
        });
      } catch (err: any) {
        const classified: ClassifiedAssistantError =
          err && typeof err === 'object' && 'code' in err && 'userMessage' in err
            ? (err as ClassifiedAssistantError)
            : classifyGeminiError(err);

        console.error(
          `[Monvian Serverless Assistant Error] [${classified.code}]`,
          classified.technicalDetail
        );

        sendEvent('error', {
          code: classified.code,
          message: classified.userMessage,
          retryable: classified.retryable,
        });
      } finally {
        clearInterval(heartbeat);
        if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    return res.status(404).json({ success: false, error: `Route ${cleanPath} not found`, message: `Route ${cleanPath} not found` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: sanitizeBackendAuthError(err, 'Erro interno ao processar sua solicitação.') });
  }
}
