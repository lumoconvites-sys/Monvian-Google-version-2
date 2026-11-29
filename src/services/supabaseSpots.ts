import { Spot } from '../types';
import { CAMPOS_SPOTS } from '../data/spots';
import { getSpotImage } from '../utils/spotImages';
import { getFreshAdminAuthHeaders } from '../utils/adminAuthHeaders';
import {
  fetchCloudSpots,
  persistSpotToFirestore,
  deleteSpotFromFirestore,
  subscribeToSpotsInFirestore,
} from './firestoreSync';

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
      existing.category === spot.category &&
      existing.description === spot.description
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
 * Normalizes a database row from Supabase 'spots' into a frontend Spot model
 * ensuring both snake_case and camelCase properties are safely populated.
 */
export function normalizeSpotRecord(row: any): Spot {
  let parsedGallery: string[] = [];
  if (Array.isArray(row.gallery)) {
    parsedGallery = row.gallery;
  } else if (typeof row.gallery === 'string' && row.gallery.trim()) {
    try {
      const parsed = JSON.parse(row.gallery);
      if (Array.isArray(parsed)) parsedGallery = parsed;
    } catch {
      parsedGallery = row.gallery.split(',').map((s: string) => s.trim()).filter(Boolean);
    }
  }

  const rawDbImage = row.image || (parsedGallery.length > 0 ? parsedGallery[0] : '');
  const primaryImage = getSpotImage({
    id: String(row.id || ''),
    name: String(row.name || ''),
    shortName: String(row.short_name || row.shortName || row.name || ''),
    category: row.category || 'attractions',
    image: rawDbImage,
    gallery: parsedGallery,
  });

  if (parsedGallery.length === 0 && primaryImage) {
    parsedGallery = [primaryImage];
  }

  const latNum = Number(row.lat);
  const lngNum = Number(row.lng);

  return {
    ...row,
    id: String(row.id),
    name: String(row.name || ''),
    shortName: row.short_name || row.shortName || row.name || '',
    short_name: row.short_name || row.shortName || row.name || '',
    tagLabel: row.tag_label || row.tagLabel || row.short_name || row.name || '',
    tag_label: row.tag_label || row.tagLabel || row.short_name || row.name || '',
    category: row.category || 'attractions',
    categoryLabel: row.category_label || row.categoryLabel || 'Atrações & Parques',
    category_label: row.category_label || row.categoryLabel || 'Atrações & Parques',
    lat: isNaN(latNum) ? -22.7192 : latNum,
    lng: isNaN(lngNum) ? -45.5673 : lngNum,
    image: primaryImage,
    gallery: parsedGallery,
    description: row.description || '',
    touristTip: row.tourist_tip || row.touristTip || '',
    tourist_tip: row.tourist_tip || row.touristTip || '',
    rating: Number(row.rating ?? 4.8),
    reviewCount: Number(row.review_count ?? row.reviewCount ?? 100),
    review_count: Number(row.review_count ?? row.reviewCount ?? 100),
    hours: typeof row.hours === 'string' ? row.hours.trim() : '',
    address: row.address || 'Campos do Jordão, SP',
    priceRange: (row.price_range || row.priceRange || '').trim(),
    price_range: (row.price_range || row.priceRange || '').trim(),
    price:
      typeof row.price === 'string' && row.price.trim()
        ? row.price.trim()
        : typeof row.price_range === 'string' &&
            row.price_range.trim() &&
            !/^\${1,4}$/.test(row.price_range.trim())
          ? row.price_range.trim()
          : '',
    visitorsToday: Number(row.visitors_today ?? row.visitorsToday ?? 120),
    badge:
      row.badge ||
      (row.is_star === 1 || row.is_star === true || row.isStar === true ? 'Estrela' : ''),
    isStar:
      row.is_star !== undefined && row.is_star !== null
        ? Number(row.is_star) === 1 || row.is_star === true
        : row.isStar !== undefined
          ? Boolean(row.isStar)
          : row.badge === 'Estrela',
    is_star:
      (row.is_star !== undefined && row.is_star !== null
        ? Number(row.is_star) === 1 || row.is_star === true
        : row.isStar !== undefined
          ? Boolean(row.isStar)
          : row.badge === 'Estrela')
        ? 1
        : 0,
    highlighted: Boolean(
      row.highlighted ||
        row.is_star === 1 ||
        row.is_star === true ||
        row.isStar === true ||
        row.badge === 'Estrela'
    ),
    mapsUrl: row.maps_url || row.mapsUrl || '',
    maps_url: row.maps_url || row.mapsUrl || '',
    isActive: row.is_active !== undefined ? Number(row.is_active) === 1 : row.isActive !== false,
    is_active: row.is_active !== undefined ? Number(row.is_active) : row.isActive === false ? 0 : 1,
    isVerified: row.is_verified !== undefined ? Number(row.is_verified) === 1 : row.isVerified !== false,
    is_verified: row.is_verified !== undefined ? Number(row.is_verified) : row.isVerified === false ? 0 : 1,
    availableForItinerary: row.available_for_itinerary !== undefined ? Number(row.available_for_itinerary) === 1 : true,
    available_for_itinerary: row.available_for_itinerary !== undefined ? Number(row.available_for_itinerary) : 1,
    durationMinutes: Number(row.duration_minutes ?? row.durationMinutes ?? 90),
    duration_minutes: Number(row.duration_minutes ?? row.durationMinutes ?? 90),
    tags: Array.isArray(row.tags) ? row.tags.join(', ') : String(row.tags || ''),
  };
}

/**
 * Loads spots directly from Supabase PostgreSQL (the primary source of truth).
 * Falls back safely to cached spots or initial spots if offline or unconfigured.
 */
export async function fetchSpotsFromSupabase(options?: {
  throwOnError?: boolean;
  includeInactive?: boolean;
}): Promise<Spot[]> {
  const includeInactive = Boolean(options?.includeInactive);

  // Primary 1: Same-origin backend API (/api/admin/spots for admin panel, /api/spots for map)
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
          const normalized = json.spots.map(normalizeSpotRecord);
          try {
            localStorage.setItem('monvian_cached_spots', JSON.stringify(normalized));
          } catch {}
          return normalized;
        }
      }
    }
  } catch {}

  // Primary 2: Direct Cloud Firestore read (Firebase-first primary database)
  try {
    const cloudSpots = await fetchCloudSpots();
    if (Array.isArray(cloudSpots) && cloudSpots.length > 0) {
      const byId = new Map<string, Spot>();
      for (const base of CAMPOS_SPOTS) {
        const norm = normalizeSpotRecord(base);
        byId.set(norm.id, norm);
      }
      for (const raw of cloudSpots) {
        if (!raw?.id) continue;
        if (raw.is_deleted === 1 || raw.isDeleted === true) {
          byId.delete(String(raw.id));
          continue;
        }
        const merged = normalizeSpotRecord({ ...(byId.get(String(raw.id)) || {}), ...raw });
        byId.set(merged.id, merged);
      }
      const list = Array.from(byId.values())
        .filter((s) => includeInactive || s.isActive !== false)
        .sort((a, b) => a.name.localeCompare(b.name));
      if (list.length > 0) {
        try {
          localStorage.setItem('monvian_cached_spots', JSON.stringify(list));
        } catch {}
        return list;
      }
    }
  } catch {}

  // Fallback 4: Local cache in browser
  try {
    const cached = localStorage.getItem('monvian_cached_spots');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(normalizeSpotRecord);
      }
    }
  } catch {}

  // Fallback 5: Bundled CAMPOS_SPOTS
  return CAMPOS_SPOTS.map(normalizeSpotRecord);
}

/**
 * Fetches tourist spots strictly within a geographic bounding box (with anticipation padding,
 * spatial region caching to eliminate duplicate queries, and AbortSignal cancellation).
 */
export async function fetchSpotsInViewport(
  bounds: GeoBounds,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<Spot[]> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new DOMException('Viewport spots request aborted', 'AbortError');
  }

  // 1. Spatial region cache check — return synchronously if an existing fresh region covers this viewport
  if (!options?.forceRefresh) {
    const cachedHit = getCachedSpotsInBounds(bounds);
    if (cachedHit !== null) {
      return cachedHit;
    }
  }

  // Expand fetched region by ~20% anticipation margin (min 0.008 deg) so small pans hit cache instantly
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

  // Primary 1: Same-origin backend geographic bounding-box endpoint (/api/spots?minLat=...&maxLat=...&minLng=...&maxLng=...)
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
        if (Array.isArray(json?.spots)) {
          const normalized = json.spots.map(normalizeSpotRecord);
          return storeRegion(normalized);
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

  // Primary 2: Direct Cloud Firestore bounding-box filter
  try {
    const cloudSpots = await fetchCloudSpots();
    if (signal?.aborted) {
      throw new DOMException('Viewport spots request aborted', 'AbortError');
    }
    if (Array.isArray(cloudSpots) && cloudSpots.length > 0) {
      const normalized = cloudSpots
        .filter((s: any) => s.is_deleted !== 1 && s.is_active !== 0)
        .map(normalizeSpotRecord)
        .filter((s: Spot) => isPointInBounds(Number(s.lat), Number(s.lng), queryBounds));
      return storeRegion(normalized);
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
  }

  // Fallback 3: Filter locally cached spots or bundled CAMPOS_SPOTS strictly to queryBounds
  try {
    const cached = localStorage.getItem('monvian_cached_spots');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed
          .map(normalizeSpotRecord)
          .filter((s: Spot) => isPointInBounds(Number(s.lat), Number(s.lng), queryBounds));
        return storeRegion(normalized);
      }
    }
  } catch {}

  const bundledInBounds = CAMPOS_SPOTS.map(normalizeSpotRecord).filter((s) =>
    isPointInBounds(Number(s.lat), Number(s.lng), queryBounds)
  );
  return storeRegion(bundledInBounds);
}

/**
 * Persists a tourist spot to Supabase PostgreSQL + local backend SQLite with real validation and confirmation.
 */
export async function saveSpotToSupabase(spotData: any, isEdit: boolean): Promise<Spot> {
  if (!spotData?.name || !String(spotData.name).trim()) {
    throw new Error('O nome do ponto turístico é obrigatório.');
  }

  const spotId =
    spotData.id ||
    `spot-${spotData.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '')
      .replace(/^-|-$/g, '')}-${Date.now().toString().slice(-4)}`;

  const finalGallery = Array.isArray(spotData.gallery)
    ? spotData.gallery
    : spotData.image
      ? [spotData.image]
      : [];

  const latNum = Number(spotData.lat);
  const lngNum = Number(spotData.lng);

  const isStarFlag =
    spotData.is_star !== undefined
      ? Boolean(spotData.is_star)
      : spotData.isStar !== undefined
        ? Boolean(spotData.isStar)
        : spotData.badge === 'Estrela';

  const resolvedBadge = isStarFlag
    ? 'Estrela'
    : spotData.badge === 'Estrela'
      ? ''
      : spotData.badge || '';

  const payload: any = {
    id: spotId,
    name: String(spotData.name).trim(),
    short_name: String(spotData.short_name || spotData.shortName || spotData.name).trim(),
    tag_label: String(spotData.tag_label || spotData.tagLabel || spotData.short_name || spotData.name).trim(),
    category: spotData.category || 'attractions',
    category_label: spotData.category_label || spotData.categoryLabel || 'Atrações & Parques',
    lat: isNaN(latNum) ? -22.7192 : latNum,
    lng: isNaN(lngNum) ? -45.5673 : lngNum,
    image: spotData.image || (finalGallery.length > 0 ? finalGallery[0] : ''),
    gallery: JSON.stringify(finalGallery),
    description: spotData.description || '',
    tourist_tip: spotData.tourist_tip || spotData.touristTip || '',
    rating: Number(spotData.rating ?? 4.8),
    review_count: Number(spotData.review_count ?? spotData.reviewCount ?? 120),
    hours: typeof spotData.hours === 'string' ? spotData.hours.trim() : '',
    address: spotData.address || 'Campos do Jordão, SP',
    price_range: String(
      spotData.price_range || spotData.priceRange || spotData.price || ''
    ).trim(),
    price: typeof spotData.price === 'string' ? spotData.price.trim() : '',
    maps_url: spotData.maps_url || spotData.mapsUrl || '',
    is_active: spotData.is_active !== undefined ? Number(spotData.is_active) : spotData.isActive === false ? 0 : 1,
    is_verified: spotData.is_verified !== undefined ? Number(spotData.is_verified) : spotData.isVerified === false ? 0 : 1,
    available_for_itinerary: spotData.available_for_itinerary !== undefined ? Number(spotData.available_for_itinerary) : 1,
    duration_minutes: Number(spotData.duration_minutes ?? spotData.durationMinutes ?? 90),
    tags: Array.isArray(spotData.tags) ? spotData.tags.join(', ') : String(spotData.tags || ''),
    updated_at: new Date().toISOString(),
  };

  const fullPayload = {
    ...payload,
    is_star: isStarFlag ? 1 : 0,
    isStar: isStarFlag,
    badge: resolvedBadge,
    highlighted: isStarFlag ? 1 : 0,
  };

  let savedRecord: any = fullPayload;
  let apiSucceeded = false;
  let sbSucceeded = false;
  let fsSucceeded = false;
  let apiAuthOrValidationError: string | null = null;

  // 1. Sync with backend API (/api/admin/spots -> SQLite + Supabase + Cloud Firestore)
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
      body: JSON.stringify(fullPayload),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      apiSucceeded = true;
      if (apiJson?.spot) {
        savedRecord = { ...fullPayload, ...apiJson.spot };
      }
    } else if (apiRes.status === 400 || apiRes.status === 401 || apiRes.status === 403) {
      apiAuthOrValidationError =
        apiJson?.error || 'Permissão administrativa ou dados inválidos ao salvar o ponto turístico.';
    }
  } catch {}

  if (apiAuthOrValidationError) {
    throw new Error(apiAuthOrValidationError);
  }

  // 2. Direct Cloud Firestore write (Spark / Starter-Tier authenticated client SDK)
  try {
    await persistSpotToFirestore({
      ...savedRecord,
      is_deleted: 0,
      gallery: typeof savedRecord.gallery === 'string' ? savedRecord.gallery : JSON.stringify(savedRecord.gallery || []),
    });
    fsSucceeded = true;
  } catch {}

  if (!apiSucceeded && !fsSucceeded) {
    throw new Error('Não foi possível salvar o ponto turístico no Firebase. Verifique sua autenticação e tente novamente.');
  }

  const normalized = normalizeSpotRecord(savedRecord);

  // 4. Update localStorage cache
  try {
    const cached = localStorage.getItem('monvian_cached_spots');
    let list: Spot[] = cached ? JSON.parse(cached) : [];
    const idx = list.findIndex((s) => s.id === spotId);
    if (idx >= 0) {
      list[idx] = normalized;
    } else {
      list = [normalized, ...list];
    }
    localStorage.setItem('monvian_cached_spots', JSON.stringify(list));
  } catch {}

  // 5. Invalidate spatial region cache & notify app components (Map, Admin, Explore) to update immediately
  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spot: normalized, action: 'save' } }));
  }

  return normalized;
}

/**
 * Deletes a tourist spot from Backend API, Supabase PostgreSQL, and Cloud Firestore.
 */
export async function deleteSpotFromSupabase(spotId: string): Promise<boolean> {
  if (!spotId) return false;

  let apiDeleted = false;
  let sbDeleted = false;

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
      throw new Error(errJson?.error || 'Acesso administrativo obrigatório para excluir pontos.');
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

  // Update local cache
  try {
    const cached = localStorage.getItem('monvian_cached_spots');
    if (cached) {
      const list: Spot[] = JSON.parse(cached);
      const filtered = list.filter((s) => s.id !== spotId);
      localStorage.setItem('monvian_cached_spots', JSON.stringify(filtered));
    }
  } catch {}

  // Invalidate spatial region cache & notify app components
  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, action: 'delete' } }));
  }

  return apiDeleted || fsDeleted;
}

/**
 * Toggles spot active status across Backend API and Cloud Firestore
 */
export async function toggleSpotActiveInSupabase(spotId: string, isActive: boolean): Promise<boolean> {
  try {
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
  } catch (err: any) {
    if (err?.message && err.message.includes('administrativo')) {
      throw err;
    }
  }

  try {
    await persistSpotToFirestore({
      id: spotId,
      is_active: isActive ? 1 : 0,
      isActive,
      updated_at: new Date().toISOString(),
    });
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, isActive, action: 'toggleActive' } }));
  }

  return true;
}

/**
 * Toggles spot Star ("Estrela") famous marker status in Backend API + Cloud Firestore + Map
 */
export async function toggleSpotStarInSupabase(spot: any, isStar: boolean): Promise<Spot> {
  const updatedPayload = {
    ...spot,
    isStar,
    is_star: isStar ? 1 : 0,
    badge: isStar ? 'Estrela' : (spot?.badge === 'Estrela' ? '' : (spot?.badge || '')),
  };
  return saveSpotToSupabase(updatedPayload, true);
}

/**
 * Toggles spot verified status across Backend API and Cloud Firestore
 */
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
      updated_at: new Date().toISOString(),
    });
  } catch {}

  invalidateViewportSpotsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('monvian:spots_updated', { detail: { spotId, isVerified, action: 'toggleVerified' } }));
  }

  return true;
}

/**
 * Subscribes to spot updates across the app (Cloud Firestore realtime + Local events)
 */
export function subscribeToSpotsChanges(onUpdate: () => void): () => void {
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
  });

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('monvian:spots_updated', handleLocalEvent);
    }
    unsubscribeFirestore();
  };
}
