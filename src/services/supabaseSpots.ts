import { Spot, SpotPublishStatus } from '../types';
import { CAMPOS_36_BUILT_SPOTS } from '../data/campos36Catalog';
import { getFreshAdminAuthHeaders } from '../utils/adminAuthHeaders';
import {
  CURRENT_CATALOG_VERSION,
  isCurrentCatalogSpot,
  isSpotVisibleToPublic,
  normalizeStandardSpot,
  validateCoordinates,
} from '../utils/spotSchema';
import {
  fetchCloudSpots,
  persistSpotToFirestore,
  deleteSpotFromFirestore,
  subscribeToSpotsInFirestore,
} from './firestoreSync';

export const SPOTS_CACHE_STORAGE_KEY = 'monvian_cached_spots_v2';
const LEGACY_SPOTS_CACHE_KEY = 'monvian_cached_spots';

// Immediately evict legacy pre-cleanup cache key in browsers
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem(LEGACY_SPOTS_CACHE_KEY);
    // Also evict any stale empty array "[]" cached from before the 36 spots were seeded
    const existingV2 = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
    if (existingV2 === '[]') {
      localStorage.removeItem(SPOTS_CACHE_STORAGE_KEY);
    }
  } catch {}
}

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

interface CachedSpatialRegion {
  bounds: GeoBounds;
  spots: Spot[];
  fetchedAt: number;
}

const REGION_CACHE_TTL_MS = 60_000;
const MAX_CACHED_REGIONS = 40;
const cachedSpatialRegions: CachedSpatialRegion[] = [];
const cachedSpotById = new Map<string, Spot>();

const isPointInBounds = (lat: number, lng: number, b: GeoBounds): boolean =>
  lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;

const doesBoundsCover = (outer: GeoBounds, inner: GeoBounds): boolean =>
  outer.minLat <= inner.minLat &&
  outer.maxLat >= inner.maxLat &&
  outer.minLng <= inner.minLng &&
  outer.maxLng >= inner.maxLng;

const registerSpotsInMemory = (spots: Spot[]): Spot[] => {
  return spots.map((spot) => {
    const existing = cachedSpotById.get(spot.id);
    if (
      existing &&
      existing.name === spot.name &&
      existing.lat === spot.lat &&
      existing.lng === spot.lng &&
      existing.image === spot.image &&
      existing.rating === spot.rating &&
      existing.isStar === spot.isStar &&
      existing.isActive === spot.isActive &&
      existing.publishStatus === spot.publishStatus &&
      existing.category === spot.category &&
      existing.description === spot.description &&
      existing.updatedAt === spot.updatedAt
    ) {
      return existing;
    }
    cachedSpotById.set(spot.id, spot);
    return spot;
  });
};

export function invalidateViewportSpotsCache(): void {
  cachedSpatialRegions.length = 0;
  cachedSpotById.clear();
}

export function getCachedSpotsInBounds(bounds: GeoBounds): Spot[] | null {
  const now = Date.now();
  for (let i = cachedSpatialRegions.length - 1; i >= 0; i--) {
    const region = cachedSpatialRegions[i];
    if (now - region.fetchedAt > REGION_CACHE_TTL_MS) {
      cachedSpatialRegions.splice(i, 1);
      continue;
    }
    if (doesBoundsCover(region.bounds, bounds)) {
      return region.spots.filter((s) => isPointInBounds(Number(s.lat), Number(s.lng), bounds));
    }
  }
  return null;
}

/**
 * Normalizes a database/API row into the standardized Spot model.
 * Preserves null for unconfirmed fields and never injects stock images or fake defaults.
 */
export function normalizeSpotRecord(row: any): Spot {
  return normalizeStandardSpot(row);
}

/**
 * Loads tourist spots from the backend API (and Firestore / verified catalog fallback).
 * - Public calls (`includeInactive = false`) receive ONLY published + active v2 spots.
 * - Admin calls (`includeInactive = true`) receive ALL v2 spots (drafts + published).
 */
export async function fetchSpotsFromSupabase(options?: {
  throwOnError?: boolean;
  includeInactive?: boolean;
}): Promise<Spot[]> {
  const includeInactive = Boolean(options?.includeInactive);

  // Primary 1: Same-origin backend API
  try {
    if (typeof window !== 'undefined') {
      const endpoint = includeInactive
        ? `/api/admin/spots?_t=${Date.now()}`
        : `/api/spots?_t=${Date.now()}`;
      const headers = includeInactive ? await getFreshAdminAuthHeaders() : undefined;
      const res = await fetch(endpoint, {
        cache: 'no-store',
        ...(headers ? { headers } : {}),
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.spots) && json.spots.length > 0) {
          const normalized = json.spots
            .filter((raw: any) => (includeInactive ? isCurrentCatalogSpot(raw) : isSpotVisibleToPublic(raw)))
            .map(normalizeSpotRecord);
          if (normalized.length > 0) {
            if (!includeInactive) {
              try {
                localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(normalized));
              } catch {}
            }
            return normalized;
          }
        }
      }
    }
  } catch (err) {
    // Fall through to Cloud Firestore & verified v2 catalog
  }

  // Primary 2: Direct Cloud Firestore read (v2 catalog only)
  try {
    const cloudSpots = await fetchCloudSpots({ includeDrafts: includeInactive });
    if (Array.isArray(cloudSpots) && cloudSpots.length > 0) {
      const list = cloudSpots
        .filter((raw: any) => {
          if (!raw?.id || !isCurrentCatalogSpot(raw)) return false;
          if (raw.is_deleted === 1 || raw.isDeleted === true) return false;
          return includeInactive ? true : isSpotVisibleToPublic(raw);
        })
        .map(normalizeSpotRecord)
        .sort((a, b) => a.name.localeCompare(b.name));

      if (list.length > 0) {
        if (!includeInactive) {
          try {
            localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(list));
          } catch {}
        }
        return list;
      }
    }
  } catch {}

  // Fallback 3: Local v2 cache (if non-empty)
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const filtered = parsed
            .filter((raw: any) => (includeInactive ? isCurrentCatalogSpot(raw) : isSpotVisibleToPublic(raw)))
            .map(normalizeSpotRecord);
          if (filtered.length > 0) return filtered;
        }
      }
    } catch {}
  }

  // Fallback 4: Verified 36 Campos do Jordão v2 catalog
  const verifiedCatalog = CAMPOS_36_BUILT_SPOTS
    .filter((raw: any) => (includeInactive ? isCurrentCatalogSpot(raw) : isSpotVisibleToPublic(raw)))
    .map(normalizeSpotRecord)
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!includeInactive && typeof window !== 'undefined' && verifiedCatalog.length > 0) {
    try {
      localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(verifiedCatalog));
    } catch {}
  }

  return verifiedCatalog;
}

/**
 * Fetches published tourist spots strictly within a geographic bounding box.
 */
export async function fetchSpotsInViewport(
  bounds: GeoBounds,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<Spot[]> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new DOMException('Viewport spots request aborted', 'AbortError');
  }

  if (!options?.forceRefresh) {
    const cachedHit = getCachedSpotsInBounds(bounds);
    if (cachedHit !== null && cachedHit.length > 0) {
      return cachedHit;
    }
  }

  const latSpan = Math.max(0.004, bounds.maxLat - bounds.minLat);
  const lngSpan = Math.max(0.004, bounds.maxLng - bounds.minLng);
  const latPad = Math.max(0.008, latSpan * 0.2);
  const lngPad = Math.max(0.008, lngSpan * 0.2);

  const queryBounds: GeoBounds = {
    minLat: Math.max(-85, Number((bounds.minLat - latPad).toFixed(5))),
    maxLat: Math.min(85, Number((bounds.maxLat + latPad).toFixed(5))),
    minLng: Math.max(-180, Number((bounds.minLng - lngPad).toFixed(5))),
    maxLng: Math.min(180, Number((bounds.maxLng + lngPad).toFixed(5))),
  };

  const storeRegion = (rawSpots: Spot[]): Spot[] => {
    const stableSpots = registerSpotsInMemory(rawSpots);
    cachedSpatialRegions.push({
      bounds: queryBounds,
      spots: stableSpots,
      fetchedAt: Date.now(),
    });
    if (cachedSpatialRegions.length > MAX_CACHED_REGIONS) {
      cachedSpatialRegions.splice(0, cachedSpatialRegions.length - MAX_CACHED_REGIONS);
    }
    return stableSpots.filter((s) => isPointInBounds(Number(s.lat), Number(s.lng), bounds));
  };

  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams({
        minLat: String(queryBounds.minLat),
        maxLat: String(queryBounds.maxLat),
        minLng: String(queryBounds.minLng),
        maxLng: String(queryBounds.maxLng),
      });
      const res = await fetch(`/api/spots?${params.toString()}`, { signal });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.spots) && json.spots.length > 0) {
          const normalized = json.spots
            .filter((raw: any) => isSpotVisibleToPublic(raw))
            .map(normalizeSpotRecord);
          if (normalized.length > 0) {
            return storeRegion(normalized);
          }
        }
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Viewport spots request aborted', 'AbortError');
  }

  try {
    const cloudSpots = await fetchCloudSpots({ includeDrafts: false });
    if (signal?.aborted) {
      throw new DOMException('Viewport spots request aborted', 'AbortError');
    }
    if (Array.isArray(cloudSpots) && cloudSpots.length > 0) {
      const normalized = cloudSpots
        .filter((s: any) => isSpotVisibleToPublic(s))
        .map(normalizeSpotRecord)
        .filter((s: Spot) => isPointInBounds(Number(s.lat), Number(s.lng), queryBounds));
      if (normalized.length > 0) {
        return storeRegion(normalized);
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
  }

  const catalogFallback = CAMPOS_36_BUILT_SPOTS
    .filter((raw: any) => isSpotVisibleToPublic(raw))
    .map(normalizeSpotRecord)
    .filter((s: Spot) => isPointInBounds(Number(s.lat), Number(s.lng), queryBounds));

  return storeRegion(catalogFallback);
}

/**
 * Persists a standardized tourist spot via Admin API + Cloud Firestore.
 */
export async function saveSpotToSupabase(spotData: any, isEdit: boolean): Promise<Spot> {
  const trimmedName = String(spotData?.name || '').trim();
  if (!trimmedName) {
    throw new Error('O nome oficial da atração é obrigatório.');
  }

  const coordCheck = validateCoordinates(spotData?.lat, spotData?.lng);
  if (!coordCheck.valid || coordCheck.lat === null || coordCheck.lng === null) {
    throw new Error(coordCheck.error || 'Informe coordenadas geográficas válidas.');
  }

  const spotId =
    spotData.id ||
    `spot-${trimmedName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48)}-${Date.now().toString(36).slice(-4)}`;

  const normalizedInput = normalizeStandardSpot({
    ...spotData,
    id: spotId,
    name: trimmedName,
    lat: coordCheck.lat,
    lng: coordCheck.lng,
    catalog_version: CURRENT_CATALOG_VERSION,
  });

  const payload: any = {
    id: normalizedInput.id,
    name: normalizedInput.name,
    popular_name: normalizedInput.popularName,
    short_name: normalizedInput.shortName || normalizedInput.name,
    tag_label: normalizedInput.tagLabel || normalizedInput.shortName || normalizedInput.name,
    category: normalizedInput.category,
    category_label: normalizedInput.categoryLabel,
    lat: normalizedInput.lat,
    lng: normalizedInput.lng,
    image: normalizedInput.image,
    gallery: normalizedInput.gallery || [],
    gallery_metadata: normalizedInput.galleryMetadata || [],
    image_source: normalizedInput.imageSource,
    image_rights: normalizedInput.imageRights,
    description: normalizedInput.description,
    short_summary: normalizedInput.shortSummary,
    history_context: normalizedInput.historyContext,
    tourist_tip: normalizedInput.touristTip,
    visitor_recommendations: normalizedInput.visitorRecommendations,
    important_notes: normalizedInput.importantNotes,
    rating: normalizedInput.rating,
    review_count: normalizedInput.reviewCount || 0,
    hours: normalizedInput.hours,
    opening_days: normalizedInput.openingDays,
    address: normalizedInput.address,
    neighborhood: normalizedInput.neighborhood,
    entry_fee: normalizedInput.entryFee,
    free_entry_info: normalizedInput.freeEntryInfo,
    parking_info: normalizedInput.parkingInfo,
    average_visit_duration: normalizedInput.averageVisitDuration,
    price_range: normalizedInput.priceRange,
    price: normalizedInput.entryFee,
    website: normalizedInput.website,
    phone: normalizedInput.phone,
    instagram: normalizedInput.instagram,
    accessibility_info: normalizedInput.accessibilityInfo,
    visitation_status: normalizedInput.visitationStatus,
    info_source: normalizedInput.infoSource,
    last_verified_at: normalizedInput.lastVerifiedAt,
    publish_status: normalizedInput.publishStatus || 'draft',
    catalog_version: CURRENT_CATALOG_VERSION,
    maps_url: normalizedInput.mapsUrl,
    is_active: normalizedInput.isActive === false ? 0 : 1,
    is_verified: normalizedInput.isVerified === false ? 0 : 1,
    is_star: normalizedInput.isStar ? 1 : 0,
    badge: normalizedInput.isStar ? 'Estrela' : (normalizedInput.badge || ''),
    highlighted: normalizedInput.isStar ? 1 : 0,
    available_for_itinerary: spotData.available_for_itinerary !== undefined ? Number(spotData.available_for_itinerary) : 1,
    duration_minutes: Number(spotData.duration_minutes ?? spotData.durationMinutes ?? 90),
    tags: Array.isArray(normalizedInput.tags) ? normalizedInput.tags.join(', ') : '',
    notifyUsers: spotData.notifyUsers ?? false,
    updated_at: new Date().toISOString(),
  };

  let savedRecord: any = payload;
  let apiSucceeded = false;
  let fsSucceeded = false;
  let apiAuthOrValidationError: string | null = null;

  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    const endpoint = isEdit ? `/api/admin/spots/${encodeURIComponent(spotId)}` : '/api/admin/spots';
    const method = isEdit ? 'PUT' : 'POST';
    const apiRes = await fetch(endpoint, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify(payload),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      apiSucceeded = true;
      if (apiJson?.spot) {
        savedRecord = { ...payload, ...apiJson.spot };
      }
    } else if (apiRes.status === 400 || apiRes.status === 401 || apiRes.status === 403) {
      apiAuthOrValidationError =
        apiJson?.error || 'Permissão administrativa ou dados inválidos ao salvar a atração.';
    }
  } catch {}

  if (apiAuthOrValidationError) {
    throw new Error(apiAuthOrValidationError);
  }

  try {
    await persistSpotToFirestore({
      ...savedRecord,
      is_deleted: 0,
      catalog_version: CURRENT_CATALOG_VERSION,
      gallery: typeof savedRecord.gallery === 'string' ? savedRecord.gallery : JSON.stringify(savedRecord.gallery || []),
      gallery_metadata:
        typeof savedRecord.gallery_metadata === 'string'
          ? savedRecord.gallery_metadata
          : JSON.stringify(savedRecord.gallery_metadata || savedRecord.galleryMetadata || []),
    });
    fsSucceeded = true;
  } catch {}

  if (!apiSucceeded && !fsSucceeded) {
    throw new Error('Não foi possível salvar a atração. Verifique sua autenticação e tente novamente.');
  }

  const normalized = normalizeSpotRecord(savedRecord);

  try {
    const cached = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
    let list: Spot[] = cached ? JSON.parse(cached) : [];
    const idx = list.findIndex((s) => s.id === spotId);
    if (isSpotVisibleToPublic(normalized)) {
      if (idx >= 0) list[idx] = normalized;
      else list = [normalized, ...list];
    } else if (idx >= 0) {
      list.splice(idx, 1);
    }
    localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(list));
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spot: normalized, action: 'save' } }));
  }

  return normalized;
}

/**
 * Updates publish status ('draft' | 'published') for a tourist spot.
 */
export async function updateSpotPublishStatus(
  spotId: string,
  publishStatus: SpotPublishStatus
): Promise<Spot | null> {
  if (!spotId) return null;

  const authHeaders = await getFreshAdminAuthHeaders();
  const res = await fetch(`/api/admin/spots/${encodeURIComponent(spotId)}/publish`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({ publish_status: publishStatus }),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(json?.error || 'Não foi possível atualizar o status de publicação.');
  }

  const updated = normalizeSpotRecord(json.spot);

  try {
    await persistSpotToFirestore({
      id: spotId,
      publish_status: publishStatus,
      catalog_version: CURRENT_CATALOG_VERSION,
      updated_at: new Date().toISOString(),
    });
  } catch {}

  try {
    const cached = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
    let list: Spot[] = cached ? JSON.parse(cached) : [];
    const idx = list.findIndex((s) => s.id === spotId);
    if (isSpotVisibleToPublic(updated)) {
      if (idx >= 0) list[idx] = updated;
      else list = [updated, ...list];
    } else if (idx >= 0) {
      list.splice(idx, 1);
    }
    localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(list));
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spot: updated, action: 'publishStatus' } }));
  }

  return updated;
}

/**
 * Deletes a tourist spot safely (without cascading user reviews, favorites, or itineraries).
 */
export async function deleteSpotFromSupabase(spotId: string): Promise<boolean> {
  if (!spotId) return false;

  let apiDeleted = false;

  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    const res = await fetch(`/api/admin/spots/${encodeURIComponent(spotId)}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.ok) {
      apiDeleted = true;
    } else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || 'Acesso administrativo obrigatório para excluir atrações.');
    }
  } catch (err: any) {
    if (err?.message && err.message.includes('administrativo')) {
      throw err;
    }
  }

  let fsDeleted = false;
  try {
    await deleteSpotFromFirestore(spotId);
    fsDeleted = true;
  } catch {}

  try {
    const cached = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
    if (cached) {
      const list: Spot[] = JSON.parse(cached);
      const filtered = list.filter((s) => s.id !== spotId);
      localStorage.setItem(SPOTS_CACHE_STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, action: 'delete' } }));
  }

  return apiDeleted || fsDeleted;
}

export async function toggleSpotActiveInSupabase(spotId: string, isActive: boolean): Promise<boolean> {
  const authHeaders = await getFreshAdminAuthHeaders();
  const res = await fetch(`/api/admin/spots/${encodeURIComponent(spotId)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({ is_active: isActive ? 1 : 0, isActive }),
  });
  if (res.status === 401 || res.status === 403) {
    const errJson = await res.json().catch(() => null);
    throw new Error(errJson?.error || 'Acesso administrativo obrigatório.');
  }

  try {
    await persistSpotToFirestore({
      id: spotId,
      is_active: isActive ? 1 : 0,
      isActive,
      catalog_version: CURRENT_CATALOG_VERSION,
      updated_at: new Date().toISOString(),
    });
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, isActive, action: 'toggleActive' } }));
  }

  return true;
}

export async function toggleSpotStarInSupabase(spot: any, isStar: boolean): Promise<Spot> {
  const updatedPayload = {
    ...spot,
    isStar,
    is_star: isStar ? 1 : 0,
    badge: isStar ? 'Estrela' : (spot?.badge === 'Estrela' ? '' : (spot?.badge || '')),
  };
  return saveSpotToSupabase(updatedPayload, true);
}

export async function toggleSpotVerifiedInSupabase(spotId: string, isVerified: boolean): Promise<boolean> {
  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    await fetch(`/api/admin/spots/${encodeURIComponent(spotId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ is_verified: isVerified ? 1 : 0, isVerified }),
    });
  } catch {}

  try {
    await persistSpotToFirestore({
      id: spotId,
      is_verified: isVerified ? 1 : 0,
      catalog_version: CURRENT_CATALOG_VERSION,
      updated_at: new Date().toISOString(),
    });
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, isVerified, action: 'toggleVerified' } }));
  }

  return true;
}

export function subscribeToSpotsChanges(onUpdate: () => void, options?: { includeDrafts?: boolean }): () => void {
  const handleLocalEvent = () => {
    invalidateViewportSpotsCache();
    onUpdate();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('monvian:spots_updated', handleLocalEvent);
  }

  const unsubscribeFirestore = subscribeToSpotsInFirestore(() => {
    invalidateViewportSpotsCache();
    onUpdate();
  }, options);

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('monvian:spots_updated', handleLocalEvent);
    }
    unsubscribeFirestore();
  };
}
