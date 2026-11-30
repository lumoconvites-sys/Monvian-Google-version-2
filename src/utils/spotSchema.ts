import { Spot, SpotGalleryItem, SpotPublishStatus, SpotVisitationStatus } from '../types';

export const CURRENT_CATALOG_VERSION = 2;

export interface SpotCategoryOption {
  id: string;
  label: string;
}

export const STANDARD_SPOT_CATEGORIES: SpotCategoryOption[] = [
  { id: 'attractions', label: 'Atrações' },
  { id: 'parks', label: 'Parques e Jardins' },
  { id: 'nature', label: 'Natureza' },
  { id: 'viewpoint', label: 'Mirantes' },
  { id: 'culture', label: 'Cultura e Museus' },
  { id: 'gastronomy', label: 'Gastronomia' },
  { id: 'cafes', label: 'Cafés' },
  { id: 'sweets', label: 'Chocolates e Doces' },
  { id: 'hotels', label: 'Hospedagem' },
  { id: 'services', label: 'Serviços' },
  { id: 'pharmacies', label: 'Farmácias' },
];

export const VISITATION_STATUS_OPTIONS: { value: SpotVisitationStatus; label: string }[] = [
  { value: 'open', label: 'Aberto para visitação' },
  { value: 'temporarily_closed', label: 'Fechado temporariamente' },
  { value: 'seasonal', label: 'Visitação sazonal' },
  { value: 'by_appointment', label: 'Mediante agendamento' },
  { value: 'restricted', label: 'Acesso restrito / contemplação externa' },
];

export const VISITATION_STATUS_LABELS: Record<SpotVisitationStatus, string> = {
  open: 'Aberto para visitação',
  temporarily_closed: 'Fechado temporariamente',
  seasonal: 'Visitação sazonal',
  by_appointment: 'Mediante agendamento',
  restricted: 'Acesso restrito',
};

export const PUBLISH_STATUS_LABELS: Record<SpotPublishStatus, string> = {
  draft: 'Rascunho',
  published: 'Publicado',
};

const VALID_PUBLISH_STATUSES = new Set<SpotPublishStatus>(['draft', 'published']);
const VALID_VISITATION_STATUSES = new Set<SpotVisitationStatus>([
  'open',
  'temporarily_closed',
  'seasonal',
  'by_appointment',
  'restricted',
]);

export function getCategoryLabel(category: string | null | undefined): string {
  const normalized = String(category || '').trim().toLowerCase();
  const match = STANDARD_SPOT_CATEGORIES.find((c) => c.id === normalized);
  if (match) return match.label;
  if (normalized === 'park' || normalized === 'parque') return 'Parques e Jardins';
  if (normalized === 'mirante') return 'Mirantes';
  if (normalized === 'museu') return 'Cultura e Museus';
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : 'Atrações';
}

export function normalizeNullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function sanitizeExternalUrl(value: unknown): string | null {
  const raw = normalizeNullableText(value);
  if (!raw) return null;

  // Reject dangerous schemes immediately
  const lower = raw.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return null;
  }

  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeInstagram(value: unknown): string | null {
  const raw = normalizeNullableText(value);
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:')) return null;

  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.hostname.toLowerCase().includes('instagram.com')) {
        const handle = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
        return handle ? `@${handle.replace(/^@+/, '')}` : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  const cleaned = raw.replace(/^@+/, '').replace(/[^a-zA-Z0-9._]/g, '');
  return cleaned.length > 0 ? `@${cleaned}` : null;
}

export function getInstagramUrl(instagram: string | null | undefined): string | null {
  const normalized = normalizeInstagram(instagram);
  if (!normalized) return null;
  const handle = normalized.replace(/^@+/, '');
  return `https://instagram.com/${encodeURIComponent(handle)}`;
}

export function isValidImageReference(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return false;
  // Reject broken legacy supabase storage bucket URLs and known random Unsplash placeholders
  if (lower.includes('supabase.co/storage/v1/object/public/')) return false;
  if (trimmed.startsWith('/api/media/') || trimmed.startsWith('/uploads/')) return true;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  if (trimmed.startsWith('data:image/')) return true;
  return false;
}

export function sanitizeImageReference(value: unknown): string | null {
  if (!isValidImageReference(value)) return null;
  return String(value).trim();
}

export interface CoordinateValidationResult {
  valid: boolean;
  lat: number | null;
  lng: number | null;
  error?: string;
  withinCamposRegion: boolean;
}

export function validateCoordinates(latInput: unknown, lngInput: unknown): CoordinateValidationResult {
  const lat = typeof latInput === 'number' ? latInput : Number(String(latInput ?? '').replace(',', '.').trim());
  const lng = typeof lngInput === 'number' ? lngInput : Number(String(lngInput ?? '').replace(',', '.').trim());

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { valid: false, lat: null, lng: null, error: 'Latitude e longitude devem ser números válidos.', withinCamposRegion: false };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { valid: false, lat: null, lng: null, error: 'Coordenadas fora dos limites geográficos válidos.', withinCamposRegion: false };
  }
  if (lat === 0 && lng === 0) {
    return { valid: false, lat: null, lng: null, error: 'Coordenadas (0, 0) não são válidas para uma atração.', withinCamposRegion: false };
  }

  // Broad bounding box around Campos do Jordão / Serra da Mantiqueira region
  const withinCamposRegion = lat >= -23.1 && lat <= -22.4 && lng >= -46.0 && lng <= -45.2;
  return {
    valid: true,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    withinCamposRegion,
  };
}

export function normalizePublishStatus(value: unknown, fallback: SpotPublishStatus = 'draft'): SpotPublishStatus {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase() as SpotPublishStatus;
    if (VALID_PUBLISH_STATUSES.has(normalized)) return normalized;
  }
  return fallback;
}

export function normalizeVisitationStatus(value: unknown): SpotVisitationStatus | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase() as SpotVisitationStatus;
  if (VALID_VISITATION_STATUSES.has(normalized)) return normalized;
  return null;
}

export function normalizeGalleryList(rawGallery: unknown, mainImage?: string | null): string[] {
  let list: unknown[] = [];
  if (Array.isArray(rawGallery)) {
    list = rawGallery;
  } else if (typeof rawGallery === 'string' && rawGallery.trim()) {
    try {
      const parsed = JSON.parse(rawGallery);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  const validMain = sanitizeImageReference(mainImage);
  if (validMain) {
    seen.add(validMain);
    result.push(validMain);
  }

  for (const item of list) {
    const url = typeof item === 'string' ? sanitizeImageReference(item) : sanitizeImageReference((item as any)?.url);
    if (url && !seen.has(url)) {
      seen.add(url);
      result.push(url);
    }
  }

  return result;
}

export function normalizeGalleryMetadata(
  galleryUrls: string[],
  rawMeta: unknown,
  mainImage?: string | null,
  mainImageSource?: string | null,
  mainImageRights?: string | null
): SpotGalleryItem[] {
  let parsedMeta: any[] = [];
  if (Array.isArray(rawMeta)) {
    parsedMeta = rawMeta;
  } else if (typeof rawMeta === 'string' && rawMeta.trim()) {
    try {
      const parsed = JSON.parse(rawMeta);
      if (Array.isArray(parsed)) parsedMeta = parsed;
    } catch {
      parsedMeta = [];
    }
  }

  const metaByUrl = new Map<string, SpotGalleryItem>();
  for (const entry of parsedMeta) {
    if (!entry || typeof entry !== 'object') continue;
    const url = sanitizeImageReference(entry.url);
    if (!url) continue;
    metaByUrl.set(url, {
      url,
      source: normalizeNullableText(entry.source),
      rights: normalizeNullableText(entry.rights),
      caption: normalizeNullableText(entry.caption),
    });
  }

  return galleryUrls.map((url) => {
    const existing = metaByUrl.get(url);
    const isMain = mainImage && url === mainImage;
    return {
      url,
      source: existing?.source ?? (isMain ? normalizeNullableText(mainImageSource) : null),
      rights: existing?.rights ?? (isMain ? normalizeNullableText(mainImageRights) : null),
      caption: existing?.caption ?? null,
    };
  });
}

export function setMainPhoto(
  gallery: string[],
  galleryMetadata: SpotGalleryItem[],
  targetUrl: string
): { image: string | null; gallery: string[]; galleryMetadata: SpotGalleryItem[]; imageSource: string | null; imageRights: string | null } {
  const validTarget = sanitizeImageReference(targetUrl);
  if (!validTarget) {
    return {
      image: gallery[0] ?? null,
      gallery,
      galleryMetadata,
      imageSource: galleryMetadata[0]?.source ?? null,
      imageRights: galleryMetadata[0]?.rights ?? null,
    };
  }

  const nextGallery = [validTarget, ...gallery.filter((u) => u !== validTarget)];
  const nextMeta = normalizeGalleryMetadata(nextGallery, galleryMetadata, validTarget);
  const mainMeta = nextMeta.find((m) => m.url === validTarget);

  return {
    image: validTarget,
    gallery: nextGallery,
    galleryMetadata: nextMeta,
    imageSource: mainMeta?.source ?? null,
    imageRights: mainMeta?.rights ?? null,
  };
}

export function removePhotoFromSpot(
  currentMain: string | null | undefined,
  gallery: string[],
  galleryMetadata: SpotGalleryItem[],
  targetUrl: string
): { image: string | null; gallery: string[]; galleryMetadata: SpotGalleryItem[]; imageSource: string | null; imageRights: string | null } {
  const nextGallery = gallery.filter((u) => u !== targetUrl);
  const nextMain = currentMain === targetUrl ? (nextGallery[0] ?? null) : (sanitizeImageReference(currentMain) ?? nextGallery[0] ?? null);
  const nextMeta = normalizeGalleryMetadata(
    nextGallery,
    galleryMetadata.filter((m) => m.url !== targetUrl),
    nextMain
  );
  const mainMeta = nextMain ? nextMeta.find((m) => m.url === nextMain) : undefined;

  return {
    image: nextMain,
    gallery: nextGallery,
    galleryMetadata: nextMeta,
    imageSource: mainMeta?.source ?? null,
    imageRights: mainMeta?.rights ?? null,
  };
}

export function isCurrentCatalogSpot(raw: Record<string, any> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const version = Number(raw.catalog_version ?? raw.catalogVersion ?? 0);
  return version >= CURRENT_CATALOG_VERSION;
}

export function isSpotVisibleToPublic(spot: Record<string, any> | null | undefined): boolean {
  if (!spot || typeof spot !== 'object') return false;
  if (!isCurrentCatalogSpot(spot)) return false;
  const publishStatus = normalizePublishStatus(spot.publish_status ?? spot.publishStatus, 'draft');
  const isActive = spot.is_active !== undefined ? Boolean(spot.is_active) : spot.isActive !== undefined ? Boolean(spot.isActive) : true;
  const isDeleted = spot.is_deleted === 1 || spot.is_deleted === true || spot.isDeleted === true;
  return publishStatus === 'published' && isActive && !isDeleted;
}

export function normalizeStandardSpot(raw: Record<string, any>): Spot {
  const category = String(raw.category || 'attractions').trim() || 'attractions';
  const mainImage = sanitizeImageReference(raw.image);
  const gallery = normalizeGalleryList(raw.gallery, mainImage);
  const resolvedMainImage = mainImage ?? gallery[0] ?? null;
  const imageSource = normalizeNullableText(raw.image_source ?? raw.imageSource);
  const imageRights = normalizeNullableText(raw.image_rights ?? raw.imageRights);
  const galleryMetadata = normalizeGalleryMetadata(
    gallery,
    raw.gallery_metadata ?? raw.galleryMetadata,
    resolvedMainImage,
    imageSource,
    imageRights
  );

  const entryFee = normalizeNullableText(raw.entry_fee ?? raw.entryFee ?? raw.price ?? raw.priceRange);
  const lat = Number(raw.lat ?? raw.latitude ?? 0);
  const lng = Number(raw.lng ?? raw.longitude ?? 0);
  const ratingVal = raw.rating !== null && raw.rating !== undefined && raw.rating !== '' && Number.isFinite(Number(raw.rating))
    ? Number(raw.rating)
    : null;
  const reviewCountVal = raw.review_count !== undefined && raw.review_count !== null
    ? Number(raw.review_count)
    : raw.reviewCount !== undefined && raw.reviewCount !== null
      ? Number(raw.reviewCount)
      : 0;

  let tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    tags = raw.tags.map((t) => String(t).trim()).filter(Boolean);
  } else if (typeof raw.tags === 'string' && raw.tags.trim()) {
    try {
      const parsed = JSON.parse(raw.tags);
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t).trim()).filter(Boolean);
    } catch {
      tags = [];
    }
  }

  let coordinates: [number, number] | undefined;
  if (Array.isArray(raw.coordinates) && raw.coordinates.length === 2) {
    coordinates = [Number(raw.coordinates[0]), Number(raw.coordinates[1])];
  } else if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    coordinates = [lng, lat];
  }

  const publishStatus = normalizePublishStatus(raw.publish_status ?? raw.publishStatus, 'draft');

  return {
    id: String(raw.id || ''),
    name: String(raw.name || '').trim(),
    popularName: normalizeNullableText(raw.popular_name ?? raw.popularName),
    shortName: normalizeNullableText(raw.short_name ?? raw.shortName) || undefined,
    category,
    categoryLabel: normalizeNullableText(raw.category_label ?? raw.categoryLabel) || getCategoryLabel(category),
    description: normalizeNullableText(raw.description),
    shortSummary: normalizeNullableText(raw.short_summary ?? raw.shortSummary),
    historyContext: normalizeNullableText(raw.history_context ?? raw.historyContext),
    address: normalizeNullableText(raw.address),
    neighborhood: normalizeNullableText(raw.neighborhood),
    lat: Number.isFinite(lat) ? lat : 0,
    lng: Number.isFinite(lng) ? lng : 0,
    coordinates,
    image: resolvedMainImage,
    gallery,
    galleryMetadata,
    imageSource: galleryMetadata[0]?.source ?? imageSource,
    imageRights: galleryMetadata[0]?.rights ?? imageRights,
    hours: normalizeNullableText(raw.hours),
    openingDays: normalizeNullableText(raw.opening_days ?? raw.openingDays),
    entryFee,
    freeEntryInfo: normalizeNullableText(raw.free_entry_info ?? raw.freeEntryInfo),
    parkingInfo: normalizeNullableText(raw.parking_info ?? raw.parkingInfo),
    averageVisitDuration: normalizeNullableText(raw.average_visit_duration ?? raw.averageVisitDuration),
    price: entryFee,
    priceRange: entryFee,
    website: sanitizeExternalUrl(raw.website),
    phone: normalizeNullableText(raw.phone),
    instagram: normalizeInstagram(raw.instagram),
    touristTip: normalizeNullableText(raw.tourist_tip ?? raw.touristTip),
    visitorRecommendations: normalizeNullableText(raw.visitor_recommendations ?? raw.visitorRecommendations),
    importantNotes: normalizeNullableText(raw.important_notes ?? raw.importantNotes),
    accessibilityInfo: normalizeNullableText(raw.accessibility_info ?? raw.accessibilityInfo),
    visitationStatus: normalizeVisitationStatus(raw.visitation_status ?? raw.visitationStatus),
    infoSource: normalizeNullableText(raw.info_source ?? raw.infoSource),
    lastVerifiedAt: normalizeNullableText(raw.last_verified_at ?? raw.lastVerifiedAt),
    publishStatus,
    catalogVersion: Number(raw.catalog_version ?? raw.catalogVersion ?? CURRENT_CATALOG_VERSION),
    rating: ratingVal,
    reviewCount: Number.isFinite(reviewCountVal) ? reviewCountVal : 0,
    tags,
    mapsUrl: sanitizeExternalUrl(raw.maps_url ?? raw.mapsUrl),
    visitorsToday: Number(raw.visitors_today ?? raw.visitorsToday ?? 0) || 0,
    badge: normalizeNullableText(raw.badge) || undefined,
    isFeatured: Boolean(raw.is_featured ?? raw.isFeatured),
    isActive: raw.is_active !== undefined ? Boolean(raw.is_active) : raw.isActive !== undefined ? Boolean(raw.isActive) : true,
    durationMinutes: Number(raw.duration_minutes ?? raw.durationMinutes ?? 90) || 90,
    createdAt: normalizeNullableText(raw.created_at ?? raw.createdAt),
    updatedAt: normalizeNullableText(raw.updated_at ?? raw.updatedAt),
  };
}
