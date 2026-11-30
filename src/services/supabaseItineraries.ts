import type { Itinerary, ItineraryCategory, ItineraryDay, ItineraryStep, Spot } from '../types.ts';
import { DEFAULT_CURATED_ITINERARIES } from '../data/defaultItineraries.ts';
import { getFreshAdminAuthHeaders } from '../utils/adminAuthHeaders';
import {
  fetchItineraryCategoriesFromFirestore,
  fetchCuratedItinerariesFromFirestore,
  persistCuratedItineraryToFirestore,
  deleteCuratedItineraryFromFirestore,
  subscribeToItinerariesInFirestore,
} from './firestoreSync';

export const CACHE_KEY_ITINERARIES = 'monvian_cached_itineraries';
export const CACHE_KEY_ITINERARY_CATEGORIES = 'monvian_cached_itinerary_categories';
export const HIDE_FROM_ALL_TOKEN = '__hide_from_all';

export type StoreSectionId =
  | 'all'
  | 'destaque'
  | 'natureza'
  | 'romantico'
  | 'gastronomia'
  | 'aventura'
  | 'familia'
  | 'terror';

export interface StoreSectionOption {
  id: StoreSectionId;
  name: string;
  image: string;
}

export const STORE_SECTION_OPTIONS: StoreSectionOption[] = [
  { id: 'all', name: 'Todos', image: '/foguinho.png' },
  { id: 'destaque', name: 'Destaques', image: '/star.png' },
  { id: 'natureza', name: 'Natureza', image: '/natureza.png' },
  { id: 'romantico', name: 'Romântico', image: '/romantic.png' },
  { id: 'gastronomia', name: 'Gastronomia', image: '/gastrom.png' },
  { id: 'aventura', name: 'Aventura', image: '/aventure.png' },
  { id: 'familia', name: 'Família', image: '/family.png' },
  { id: 'terror', name: 'Terror', image: '/terror.png' },
];

const SECTION_ALIAS_SETS: Record<Exclude<StoreSectionId, 'all'>, string[]> = {
  destaque: ['destaque', 'destaques', 'popular', 'mais procurados', 'mais-procurados'],
  natureza: ['natureza', 'nature', 'ecotourism', 'ecoturismo'],
  romantico: ['romantico', 'romantic', 'casais', 'casal', 'romance'],
  gastronomia: ['gastronomia', 'gastronomy', 'sweets', 'cafes', 'culinaria', 'fondue'],
  aventura: ['aventura', 'adventure', 'trilhas', 'radical', 'esportes'],
  familia: ['familia', 'family', 'kids', 'criancas'],
  terror: ['terror', 'assombrado', 'misterio', 'sobrenatural'],
};

const ALL_MANAGED_SECTION_TOKENS = new Set<string>([
  'all',
  'todos',
  HIDE_FROM_ALL_TOKEN,
  ...Object.values(SECTION_ALIAS_SETS).flat(),
]);

export function extractStoreSectionsFromItinerary(itin: Partial<Itinerary> | null | undefined): StoreSectionId[] {
  if (!itin) return ['all'];
  const normCats = (itin.categories || []).map(normalizeToken);
  const sections: StoreSectionId[] = [];

  const normTitle = normalizeToken(itin.title || '');
  const normDesc = normalizeToken(itin.description || '');
  const isLegacyExclusiveDestaque =
    !normCats.includes('all') &&
    !normCats.includes(HIDE_FROM_ALL_TOKEN) &&
    (itin.id === 'itin-093850-ialh' ||
      itin.id === 'roteiro-romantico-montanhas' ||
      normTitle === 'romantico' ||
      (normTitle.includes('romantico') && (normDesc.includes('desfrute') || Boolean(itin.isFeatured))));

  if (!normCats.includes(HIDE_FROM_ALL_TOKEN) && !isLegacyExclusiveDestaque) {
    sections.push('all');
  }

  if (
    Boolean(itin.isFeatured) ||
    Boolean(itin.isRecommended) ||
    isLegacyExclusiveDestaque ||
    normCats.some((c) => SECTION_ALIAS_SETS.destaque.includes(c))
  ) {
    sections.push('destaque');
  }

  (Object.keys(SECTION_ALIAS_SETS) as Array<Exclude<StoreSectionId, 'all'>>).forEach((secId) => {
    if (secId === 'destaque') return;
    if (normCats.some((c) => SECTION_ALIAS_SETS[secId].includes(c))) {
      sections.push(secId);
    }
  });

  return sections.length > 0 ? sections : ['all'];
}

export function buildCategoriesForStoreSections(
  selectedSections: StoreSectionId[],
  existingCategories: string[] = []
): string[] {
  const uniqueSections = Array.from(new Set(selectedSections));
  const preservedExtra = existingCategories.filter((cat) => {
    const norm = normalizeToken(cat);
    return norm.length > 0 && !ALL_MANAGED_SECTION_TOKENS.has(norm);
  });

  const nextCategories: string[] = [];

  if (uniqueSections.includes('all')) {
    nextCategories.push('all');
  } else {
    nextCategories.push(HIDE_FROM_ALL_TOKEN);
  }

  for (const sec of uniqueSections) {
    if (sec !== 'all') {
      nextCategories.push(sec);
    }
  }

  return Array.from(new Set([...nextCategories, ...preservedExtra]));
}

export function getDisplayStoreSectionLabels(itin: Partial<Itinerary> | null | undefined): string[] {
  const sections = extractStoreSectionsFromItinerary(itin);
  const nameById = new Map<StoreSectionId, string>(
    STORE_SECTION_OPTIONS.map((opt) => [opt.id, opt.name])
  );
  return sections
    .map((id) => nameById.get(id))
    .filter((label): label is string => Boolean(label));
}

export const INITIAL_STORE_CATEGORIES: ItineraryCategory[] = [
  { id: 'popular', name: 'Mais procurados', icon: 'Sparkles', sortOrder: 1, description: 'Os roteiros mais bem avaliados pelos viajantes', isActive: true },
  { id: 'nature', name: 'Natureza', icon: 'Trees', sortOrder: 2, description: 'Jardins, bosques, cachoeiras e mirantes', isActive: true },
  { id: 'romantic', name: 'Casais', icon: 'Heart', sortOrder: 3, description: 'Experiências a dois com vista e aconchego', isActive: true },
  { id: 'gastronomy', name: 'Gastronomia', icon: 'UtensilsCrossed', sortOrder: 4, description: 'Alta gastronomia alpina, fondues e chocolates', isActive: true },
  { id: 'adventure', name: 'Aventura', icon: 'Compass', sortOrder: 5, description: 'Trilhas, arvorismo e passeios radicais', isActive: true },
  { id: '1day', name: '1 dia', icon: 'Calendar', sortOrder: 6, description: 'Roteiros de bate-e-volta e experiências de 1 dia', isActive: true },
  { id: '2days', name: '2 dias', icon: 'CalendarDays', sortOrder: 7, description: 'Roteiros perfeitos para passar o fim de semana', isActive: true },
  { id: 'family', name: 'Família', icon: 'Users', sortOrder: 8, description: 'Parques com atrações ao ar livre e segurança', isActive: true },
  { id: 'cafes', name: 'Cafés & Bistrôs', icon: 'Coffee', sortOrder: 9, description: 'Cafés coloniais e bistrôs acolhedores na montanha', isActive: true },
];

/**
 * Normalizes an itinerary database record and its days/steps into the frontend model.
 */
export function normalizeItineraryRecord(
  row: any,
  days: ItineraryDay[] = []
): Itinerary {
  let parsedCategories: string[] = [];
  if (Array.isArray(row.categories)) {
    parsedCategories = row.categories;
  } else if (typeof row.categories === 'string' && row.categories.trim()) {
    try {
      const parsed = JSON.parse(row.categories);
      if (Array.isArray(parsed)) parsedCategories = parsed;
    } catch {
      parsedCategories = row.categories.split(',').map((s: string) => s.trim()).filter(Boolean);
    }
  }

  const isManual =
    String(row.id || '').startsWith('manual-itin-') ||
    String(row.id || '').startsWith('user-itin-');
  const isFreeDefault =
    row.id === 'roteiro-classico-2-dias' ||
    row.id === 'roteiro-bate-volta-essencial';
  const isPaidDefault =
    row.id === 'roteiro-romantico-montanhas' ||
    row.id === 'roteiro-natureza-aventura' ||
    row.id === 'roteiro-gastronomia-chocolates';

  const hasExplicitFlag = row.is_premium !== undefined && row.is_premium !== null;
  const isPremium = isManual
    ? false
    : isFreeDefault
      ? (hasExplicitFlag ? Number(row.is_premium) === 1 : false)
      : hasExplicitFlag
        ? (Number(row.is_premium) === 1 || (isPaidDefault && (row.price === 'R$ 0' || row.price === 'Grátis')))
        : row.isPremium !== undefined
          ? Boolean(row.isPremium)
          : isPaidDefault;

  const rawPlatPrice = Number(row.platanos_price ?? row.platanosPrice ?? 0);
  const platanosPrice = isPremium ? (rawPlatPrice > 0 ? rawPlatPrice : 15) : 0;

  return {
    id: String(row.id),
    title: String(row.title || 'Roteiro Sem Título'),
    description: String(row.description || ''),
    coverImage: row.cover_image || row.coverImage || 'https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?auto=format&fit=crop&w=1000&q=80',
    videoUrl: row.video_url || row.videoUrl || undefined,
    daysCount: Number(row.days_count ?? row.daysCount ?? (days.length > 0 ? days.length : 1)),
    categories: parsedCategories,
    isActive: row.is_active !== undefined ? Number(row.is_active) === 1 : row.isActive !== false,
    isRecommended: row.is_recommended !== undefined ? Number(row.is_recommended) === 1 : Boolean(row.isRecommended),
    isFeatured: row.is_featured !== undefined ? Number(row.is_featured) === 1 : (row.is_recommended !== undefined ? Number(row.is_recommended) === 1 : Boolean(row.isFeatured)),
    isPremium,
    price: isPremium ? `${platanosPrice} Plátanos` : 'Grátis',
    platanosPrice,
    status: row.status || (Number(row.is_active) === 1 ? 'published' : 'draft'),
    badgeText: isPremium ? (row.badge_text || row.badgeText || `${platanosPrice} Plátanos`) : (row.badge_text || row.badgeText || 'Grátis'),
    showBadge: isPremium ? (row.show_badge !== undefined ? Number(row.show_badge) === 1 : true) : false,
    showPrice: true,
    showStopsCount: row.show_stops_count !== undefined ? Number(row.show_stops_count) === 1 : true,
    tips: row.tips || row.notes || '',
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0),
    usageCount: Number(row.usage_count ?? row.usageCount ?? 0),
    notes: row.notes || '',
    days: days || [],
  };
}

/**
 * Fetches all categories for itineraries from Cloud Firestore (primary) or backend API.
 */
export async function fetchItineraryCategoriesFromSupabase(): Promise<ItineraryCategory[]> {
  // Primary 1: Cloud Firestore
  try {
    const fsCats = await fetchItineraryCategoriesFromFirestore();
    if (Array.isArray(fsCats) && fsCats.length > 0) {
      const normalized = fsCats.map((c: any) => ({
        id: String(c.id),
        name: String(c.name),
        icon: c.icon || 'Compass',
        description: c.description || '',
        sortOrder: Number(c.sort_order ?? c.sortOrder ?? 0),
        isActive: c.is_active !== undefined ? Number(c.is_active) === 1 : true,
      }));
      try {
        localStorage.setItem(CACHE_KEY_ITINERARY_CATEGORIES, JSON.stringify(normalized));
      } catch {}
      return normalized;
    }
  } catch {}

  // Primary 2: Same-origin API
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/api/itinerary-categories');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.categories) && json.categories.length > 0) {
          try {
            localStorage.setItem(CACHE_KEY_ITINERARY_CATEGORIES, JSON.stringify(json.categories));
          } catch {}
          return json.categories;
        }
      }
    }
  } catch {}

  // Fallback 3: Cache
  try {
    const cached = localStorage.getItem(CACHE_KEY_ITINERARY_CATEGORIES);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}

  return INITIAL_STORE_CATEGORIES;
}

export async function seedCategoriesIntoSupabase(): Promise<void> {
  // No-op: categories are stored in Cloud Firestore (Supabase permanently removed)
}

/**
 * Fetches all curated and admin itineraries from Cloud Firestore (primary) and backend API.
 * Hydrates days, steps, and tourist spots into complete models.
 */
export async function fetchItinerariesFromSupabase(options?: {
  all?: boolean;
  throwOnError?: boolean;
}): Promise<Itinerary[]> {
  // Primary 1: Cloud Firestore (direct Firebase-first primary database)
  try {
    const { itineraries: rawItins, days: allDays, steps: allSteps, spots: allSpots } =
      await fetchCuratedItinerariesFromFirestore();

    const filteredRaw = rawItins
      .filter((r: any) => r && r.id && r.is_deleted !== 1)
      .filter((r: any) => options?.all || (r.is_active !== 0 && r.isActive !== false))
      .sort((a: any, b: any) => Number(a.sort_order ?? a.sortOrder ?? 0) - Number(b.sort_order ?? b.sortOrder ?? 0));

    if (filteredRaw.length > 0) {
      const spotsMap = new Map<string, any>();
      for (const s of allSpots) spotsMap.set(String(s.id), s);

      const stepsByDay = new Map<string, ItineraryStep[]>();
      const sortedSteps = [...allSteps].sort(
        (a: any, b: any) => Number(a.step_order ?? a.stepOrder ?? 1) - Number(b.step_order ?? b.stepOrder ?? 1)
      );
      for (const st of sortedSteps) {
        const dayId = String(st.day_id || st.dayId || '');
        if (!dayId) continue;
        if (!stepsByDay.has(dayId)) stepsByDay.set(dayId, []);
        const spotId = String(st.spot_id || st.spotId || '');
        const spotData = spotsMap.get(spotId);
        stepsByDay.get(dayId)!.push({
          id: String(st.id),
          itineraryId: String(st.itinerary_id || st.itineraryId || ''),
          dayId,
          spotId,
          stepOrder: Number(st.step_order ?? st.stepOrder ?? 1),
          suggestedTime: st.suggested_time || st.suggestedTime || '09:00',
          durationMinutes: Number(st.duration_minutes ?? st.durationMinutes ?? 90),
          notes: st.notes || '',
          customName: st.custom_name || st.customName || '',
          customDescription: st.custom_description || st.customDescription || '',
          customTip: st.custom_tip || st.customTip || '',
          customImage: st.custom_image || st.customImage || '',
          spot: spotData
            ? {
                id: String(spotData.id),
                name: String(spotData.name || ''),
                category: spotData.category,
                categoryLabel: spotData.category_label || spotData.categoryLabel,
                lat: Number(spotData.lat),
                lng: Number(spotData.lng),
                image: spotData.image,
                description: spotData.description,
              }
            : undefined,
        });
      }

      const daysByItin = new Map<string, ItineraryDay[]>();
      const sortedDays = [...allDays].sort(
        (a: any, b: any) => Number(a.day_number ?? a.dayNumber ?? 1) - Number(b.day_number ?? b.dayNumber ?? 1)
      );
      for (const d of sortedDays) {
        const itinId = String(d.itinerary_id || d.itineraryId || '');
        if (!itinId) continue;
        if (!daysByItin.has(itinId)) daysByItin.set(itinId, []);
        daysByItin.get(itinId)!.push({
          id: String(d.id),
          itineraryId: itinId,
          dayNumber: Number(d.day_number ?? d.dayNumber ?? 1),
          title: d.title || `Dia ${d.day_number ?? d.dayNumber ?? 1}`,
          summary: d.summary || '',
          steps: stepsByDay.get(String(d.id)) || [],
        });
      }

      const normalizedItins = filteredRaw.map((row: any) => {
        let itinDays = daysByItin.get(String(row.id)) || [];
        if (itinDays.length === 0 && row.days) {
          try {
            const parsedDays = typeof row.days === 'string' ? JSON.parse(row.days) : row.days;
            if (Array.isArray(parsedDays)) itinDays = parsedDays;
          } catch {}
        }
        return normalizeItineraryRecord(row, itinDays);
      });

      try {
        localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(normalizedItins));
      } catch {}
      return normalizedItins;
    }
  } catch (err: any) {
    if (options?.throwOnError) throw err;
  }

  // Primary 2: Same-origin backend API (/api/itineraries)
  try {
    if (typeof window !== 'undefined') {
      const apiUrl = options?.all ? '/api/itineraries?all=true' : '/api/itineraries';
      const res = await fetch(apiUrl);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.itineraries) && json.itineraries.length > 0) {
          const normalizedFromApi = json.itineraries.map((it: any) =>
            normalizeItineraryRecord(it, Array.isArray(it.days) ? it.days : [])
          );
          try {
            localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(normalizedFromApi));
          } catch {}
          return normalizedFromApi;
        }
      }
    }
  } catch {}

  // Fallback 3: LocalStorage Cache
  try {
    const cached = localStorage.getItem(CACHE_KEY_ITINERARIES);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}

  // Fallback 4: Bundled DEFAULT_CURATED_ITINERARIES
  return DEFAULT_CURATED_ITINERARIES;
}

/**
 * Persists an itinerary and all its days and steps permanently to Backend API + Cloud Firestore.
 */
export async function saveItineraryToSupabase(payload: any, isEdit: boolean): Promise<Itinerary> {
  if (!payload?.title || !String(payload.title).trim()) {
    throw new Error('O título do roteiro é obrigatório.');
  }

  const itinId =
    payload.id ||
    `itin-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6)}`;

  const daysArray = Array.isArray(payload.days) ? payload.days : [];
  const safeDaysCount = Math.max(1, Number(payload.daysCount) || daysArray.length || 1);
  const safeCategories = Array.isArray(payload.categories)
    ? JSON.stringify(payload.categories)
    : typeof payload.categories === 'string'
      ? payload.categories
      : '[]';

  const status = payload.status || (payload.isActive ? 'published' : 'draft');
  const isActive = status === 'published' ? 1 : 0;
  const isFeatured = payload.isFeatured ? 1 : payload.isRecommended ? 1 : 0;

  const isPrem = Boolean(payload.isPremium);
  const platPrice = isPrem ? (Number(payload.platanosPrice) > 0 ? Number(payload.platanosPrice) : 15) : 0;

  const itineraryRow: any = {
    id: itinId,
    title: String(payload.title).trim(),
    description: String(payload.description || '').trim(),
    cover_image:
      payload.coverImage ||
      payload.cover_image ||
      'https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?auto=format&fit=crop&w=1000&q=80',
    days_count: safeDaysCount,
    categories: safeCategories,
    is_active: isActive,
    is_recommended: isFeatured,
    is_featured: isFeatured,
    is_premium: isPrem ? 1 : 0,
    platanos_price: platPrice,
    price: isPrem ? `${platPrice} Plátanos` : 'Grátis',
    status,
    badge_text: isPrem ? payload.badgeText || `${platPrice} Plátanos` : 'Grátis',
    show_badge: isPrem ? 1 : 0,
    show_price: 1,
    show_stops_count: payload.showStopsCount !== undefined ? (payload.showStopsCount ? 1 : 0) : 1,
    tips: payload.tips || payload.notes || '',
    sort_order: Number(payload.sortOrder ?? payload.sort_order ?? 0),
    notes: payload.notes || payload.tips || '',
    is_deleted: 0,
    updated_at: new Date().toISOString(),
  };

  const daysRows: any[] = [];
  const stepsRows: any[] = [];
  daysArray.forEach((d: any, dIdx: number) => {
    const dayId = d.id || `${itinId}-day-${dIdx + 1}`;
    daysRows.push({
      id: dayId,
      itinerary_id: itinId,
      day_number: d.dayNumber || dIdx + 1,
      title: d.title || `Dia ${dIdx + 1}`,
      summary: d.summary || '',
    });

    const daySteps = Array.isArray(d.steps) ? d.steps : [];
    daySteps.forEach((s: any, sIdx: number) => {
      const stepId = s.id || `${dayId}-step-${sIdx + 1}`;
      stepsRows.push({
        id: stepId,
        itinerary_id: itinId,
        day_id: dayId,
        spot_id: s.spotId || s.spot_id,
        step_order: s.stepOrder || s.step_order || sIdx + 1,
        suggested_time: s.suggestedTime || s.suggested_time || '09:00',
        duration_minutes: Number(s.durationMinutes || s.duration_minutes || 90),
        notes: s.notes || '',
        custom_name: s.customName || s.custom_name || '',
        custom_description: s.customDescription || s.custom_description || '',
        custom_tip: s.customTip || s.custom_tip || '',
        custom_image: s.customImage || s.custom_image || '',
      });
    });
  });

  let apiOk = false;
  let fsOk = false;

  // 1. Persist via authenticated Backend API (/api/admin/itineraries)
  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    const endpoint = isEdit
      ? `/api/admin/itineraries/${encodeURIComponent(itinId)}`
      : '/api/admin/itineraries';
    const method = isEdit ? 'PUT' : 'POST';
    const resp = await fetch(endpoint, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ ...payload, id: itinId }),
    });
    if (resp.ok) {
      apiOk = true;
    } else if (resp.status === 401 || resp.status === 403) {
      const errJson = await resp.json().catch(() => null);
      throw new Error(errJson?.error || 'Acesso administrativo obrigatório para salvar roteiros.');
    }
  } catch (err: any) {
    if (err?.message?.includes('administrativo')) throw err;
  }

  // 2. Persist directly to Cloud Firestore (Firebase Client SDK — Spark / Starter-Tier native)
  try {
    await persistCuratedItineraryToFirestore(itineraryRow, daysRows, stepsRows);
    fsOk = true;
  } catch (err: any) {
    if (!apiOk) {
      throw new Error(err?.message || 'Não foi possível salvar o roteiro no Firebase.');
    }
  }

  if (!apiOk && !fsOk) {
    throw new Error('Não foi possível salvar o roteiro. Verifique sua autenticação de administrador.');
  }

  const normalized = normalizeItineraryRecord(itineraryRow, daysArray);

  // 3. Update local cache
  try {
    const cached = localStorage.getItem(CACHE_KEY_ITINERARIES);
    let list: Itinerary[] = cached ? JSON.parse(cached) : [];
    const idx = list.findIndex((it) => it.id === itinId);
    if (idx >= 0) {
      list[idx] = normalized;
    } else {
      list = [normalized, ...list];
    }
    localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(list));
  } catch {}

  // 4. Broadcast change to all app components
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('monvian:itineraries_updated', {
        detail: { itinerary: normalized, id: itinId, action: 'save' },
      })
    );
  }

  return normalized;
}

/**
 * Deletes an itinerary permanently from Backend API and Cloud Firestore.
 */
export async function deleteItineraryFromSupabase(id: string): Promise<boolean> {
  if (!id) return false;

  let apiOk = false;
  let fsOk = false;

  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    const res = await fetch(`/api/admin/itineraries/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.ok) apiOk = true;
    else if (res.status === 401 || res.status === 403) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || 'Acesso administrativo obrigatório para excluir roteiros.');
    }
  } catch (err: any) {
    if (err?.message?.includes('administrativo')) throw err;
  }

  try {
    await deleteCuratedItineraryFromFirestore(id);
    fsOk = true;
  } catch (err: any) {
    if (!apiOk) throw err;
  }

  try {
    const cached = localStorage.getItem(CACHE_KEY_ITINERARIES);
    if (cached) {
      const list: Itinerary[] = JSON.parse(cached);
      const filtered = list.filter((it) => it.id !== id);
      localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(filtered));
    }
  } catch {}

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('monvian:itineraries_updated', {
        detail: { id, action: 'delete' },
      })
    );
  }

  return apiOk || fsOk;
}

/**
 * Toggles status (published / draft / hidden) in Backend API + Cloud Firestore
 */
export async function toggleItineraryStatusInSupabase(
  id: string,
  newStatus: 'published' | 'draft' | 'hidden'
): Promise<boolean> {
  if (!id) return false;

  const isActive = newStatus === 'published' ? 1 : 0;
  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    await fetch(`/api/admin/itineraries/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ status: newStatus, is_active: isActive }),
    });
  } catch {}

  await persistCuratedItineraryToFirestore(
    { id, status: newStatus, is_active: isActive, updated_at: new Date().toISOString() },
    [],
    []
  );

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('monvian:itineraries_updated', {
        detail: { id, status: newStatus, action: 'status' },
      })
    );
  }

  return true;
}

/**
 * Toggles featured status in Backend API + Cloud Firestore
 */
export async function toggleItineraryFeaturedInSupabase(
  id: string,
  isFeatured: boolean
): Promise<boolean> {
  if (!id) return false;

  const val = isFeatured ? 1 : 0;
  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    await fetch(`/api/admin/itineraries/${encodeURIComponent(id)}/featured`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ is_featured: val, is_recommended: val }),
    });
  } catch {}

  await persistCuratedItineraryToFirestore(
    { id, is_featured: val, is_recommended: val, updated_at: new Date().toISOString() },
    [],
    []
  );

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('monvian:itineraries_updated', {
        detail: { id, isFeatured, action: 'featured' },
      })
    );
  }

  return true;
}

/**
 * Toggles paid (Plátanos) status in Backend API + Cloud Firestore + local cache
 */
export async function toggleItineraryPremiumInSupabase(
  id: string,
  isPremium: boolean
): Promise<boolean> {
  if (!id) return false;

  const val = isPremium ? 1 : 0;
  const platanosPrice = isPremium ? 15 : 0;
  const price = isPremium ? '15 Plátanos' : 'Grátis';
  const badgeText = isPremium ? '15 Plátanos' : 'Grátis';

  try {
    const authHeaders = await getFreshAdminAuthHeaders();
    await fetch(`/api/admin/itineraries/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        isPremium,
        platanosPrice,
        price,
        badgeText,
      }),
    });
  } catch {}

  await persistCuratedItineraryToFirestore(
    {
      id,
      is_premium: val,
      platanos_price: platanosPrice,
      price,
      badge_text: badgeText,
      show_badge: val,
      updated_at: new Date().toISOString(),
    },
    [],
    []
  );

  try {
    const cached = localStorage.getItem(CACHE_KEY_ITINERARIES);
    if (cached) {
      const list: Itinerary[] = JSON.parse(cached);
      const updated = list.map((it) =>
        it.id === id ? { ...it, isPremium, platanosPrice, price, badgeText, showBadge: isPremium } : it
      );
      localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(updated));
    }
  } catch {}

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('monvian:itineraries_updated', {
        detail: { id, isPremium, action: 'premium' },
      })
    );
  }

  return true;
}

export async function seedItinerariesIntoSupabase(): Promise<void> {
  // No-op: itineraries are stored in Cloud Firestore (Supabase permanently removed)
}

/**
 * Realtime and local events subscriber for itineraries (Cloud Firestore primary)
 */
export function subscribeToItinerariesChanges(onUpdate: () => void): () => void {
  const handleLocalEvent = () => {
    clearItinerariesPageCache();
    onUpdate();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('monvian:itineraries_updated', handleLocalEvent);
  }

  const unsubscribeFirestore = subscribeToItinerariesInFirestore(() => {
    clearItinerariesPageCache();
    onUpdate();
  });

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('monvian:itineraries_updated', handleLocalEvent);
    }
    unsubscribeFirestore();
  };
}

// ============================================================================
// PROGRESSIVE PAGINATION ENGINE (Cursor / Range + Scoped Hydration + Caching)
// ============================================================================

export interface PaginatedItinerariesParams {
  limit: number;
  cursor?: string | null;
  offset?: number;
  category?: string;
  durationFilter?: 'all' | '1day' | 'multiday' | 'free';
  searchQuery?: string;
  excludeIds?: string[];
  includeFeaturedBanner?: boolean;
  forceRefresh?: boolean;
}

export interface PaginatedItinerariesResult {
  itineraries: Itinerary[];
  featuredItinerary: Itinerary | null;
  hasMore: boolean;
  nextCursor: string | null;
  nextOffset: number;
  totalMatching?: number;
}

const PAGE_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes valid page cache
const paginatedPageCache = new Map<string, { timestamp: number; data: PaginatedItinerariesResult }>();
const inFlightPaginatedRequests = new Map<string, Promise<PaginatedItinerariesResult>>();

// Authoritative in-memory snapshot populated on app startup during the logo loading splash
let preloadedItinerariesMemory: Itinerary[] | null = null;
let preloadedItinerariesLoadedAt = 0;
let preloadedItinerariesInFlight: Promise<Itinerary[]> | null = null;

export function getPreloadedItinerariesSnapshot(): Itinerary[] | null {
  return preloadedItinerariesMemory;
}

export function hasPreloadedItineraries(): boolean {
  return preloadedItinerariesMemory !== null;
}

export function setPreloadedItinerariesSnapshot(items: Itinerary[]): void {
  const activeOnly = items.filter((i) => i.isActive !== false);
  preloadedItinerariesMemory = activeOnly;
  preloadedItinerariesLoadedAt = Date.now();
  paginatedPageCache.clear();
  try {
    localStorage.setItem(CACHE_KEY_ITINERARIES, JSON.stringify(activeOnly));
  } catch {}
}

export function clearItinerariesPageCache(): void {
  paginatedPageCache.clear();
  preloadedItinerariesMemory = null;
  preloadedItinerariesLoadedAt = 0;
}

/**
 * Preloads all real active itineraries + store category icons + cover images right on app startup
 * so entering "Loja de roteiros" renders every itinerary in its exact section with zero flash.
 */
export async function preloadAllStoreItineraries(forceRefresh = false): Promise<Itinerary[]> {
  if (
    !forceRefresh &&
    preloadedItinerariesMemory !== null &&
    Date.now() - preloadedItinerariesLoadedAt < PAGE_CACHE_TTL_MS
  ) {
    return preloadedItinerariesMemory;
  }

  if (!forceRefresh && preloadedItinerariesInFlight) {
    return preloadedItinerariesInFlight;
  }

  // Warm store 3D section icons immediately in parallel
  if (typeof window !== 'undefined') {
    STORE_SECTION_OPTIONS.forEach((sec) => {
      const img = new Image();
      img.src = sec.image;
    });
  }

  const runPreload = async (): Promise<Itinerary[]> => {
    try {
      const [fetchedItins] = await Promise.all([
        fetchItinerariesFromSupabase({ all: false }),
        fetchItineraryCategoriesFromSupabase().catch(() => []),
      ]);

      const activeList = Array.isArray(fetchedItins)
        ? fetchedItins.filter((i) => i.isActive !== false)
        : [];

      setPreloadedItinerariesSnapshot(activeList);

      // Warm itinerary cover images in browser cache so every section opens crisply
      if (typeof window !== 'undefined') {
        activeList.forEach((itin) => {
          if (itin.coverImage) {
            const img = new Image();
            img.referrerPolicy = 'no-referrer';
            img.src = itin.coverImage;
          }
        });
      }

      return activeList;
    } catch {
      return preloadedItinerariesMemory || [];
    }
  };

  preloadedItinerariesInFlight = runPreload().finally(() => {
    preloadedItinerariesInFlight = null;
  });

  return preloadedItinerariesInFlight;
}

if (typeof window !== 'undefined') {
  window.addEventListener('monvian:itineraries_updated', () => {
    clearItinerariesPageCache();
    void preloadAllStoreItineraries(true);
  });
}

function normalizeToken(val: string): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesItineraryFilter(
  itin: Itinerary,
  category = 'all',
  durationFilter: 'all' | '1day' | 'multiday' | 'free' = 'all',
  searchQuery = ''
): boolean {
  const normTitle = normalizeToken(itin.title || '');
  const normDesc = normalizeToken(itin.description || '');
  const cat = normalizeToken(category || 'all');
  const itinCats = (itin.categories || []).map(normalizeToken).filter(Boolean);
  const hasHideFromAll = itinCats.includes(HIDE_FROM_ALL_TOKEN);
  const hasExplicitAll = itinCats.includes('all');
  const explicitContentCats = itinCats.filter(
    (c) => c !== HIDE_FROM_ALL_TOKEN && c !== 'all' && c !== 'todos'
  );
  const hasAnyExplicitCategories = explicitContentCats.length > 0 || hasHideFromAll || hasExplicitAll;

  // Regra legada para roteiro "Romântico" exclusivo de destaques (apenas se ainda não foi reconfigurado explicitamente)
  const isLegacyExclusiveDestaque =
    !hasExplicitAll &&
    !hasHideFromAll &&
    (itin.id === 'itin-093850-ialh' ||
      itin.id === 'roteiro-romantico-montanhas' ||
      normTitle === 'romantico' ||
      (normTitle.includes('romantico') && (normDesc.includes('desfrute') || Boolean(itin.isFeatured))));

  if (isLegacyExclusiveDestaque && cat !== 'destaque' && cat !== 'destaques') {
    return false;
  }

  // 1. Category / Store Section Filter
  if (cat === 'all' || cat === 'todos' || !cat) {
    if (hasHideFromAll) return false;
  } else if (cat === 'destaque' || cat === 'destaques' || cat === 'popular') {
    const isDestaque =
      Boolean(itin.isFeatured) ||
      Boolean(itin.isRecommended) ||
      isLegacyExclusiveDestaque ||
      itinCats.some((c) => SECTION_ALIAS_SETS.destaque.includes(c));
    if (!isDestaque) return false;
  } else if (cat === 'natureza' || cat === 'nature') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.natureza.includes(c)) ||
      (!hasAnyExplicitCategories && normTitle.includes('natureza'));
    if (!ok) return false;
  } else if (cat === 'romantico' || cat === 'romantic' || cat === 'casais') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.romantico.includes(c)) ||
      (!hasAnyExplicitCategories &&
        (normTitle.includes('romantic') || normTitle.includes('casal') || normTitle.includes('casais')));
    if (!ok) return false;
  } else if (cat === 'gastronomia' || cat === 'gastronomy') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.gastronomia.includes(c)) ||
      (!hasAnyExplicitCategories && (normTitle.includes('gastronom') || normTitle.includes('fondue')));
    if (!ok) return false;
  } else if (cat === 'aventura' || cat === 'adventure') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.aventura.includes(c)) ||
      (!hasAnyExplicitCategories && (normTitle.includes('aventur') || normTitle.includes('trilha')));
    if (!ok) return false;
  } else if (cat === 'familia' || cat === 'family') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.familia.includes(c)) ||
      (!hasAnyExplicitCategories && normTitle.includes('familia'));
    if (!ok) return false;
  } else if (cat === 'terror') {
    const ok =
      itinCats.some((c) => SECTION_ALIAS_SETS.terror.includes(c)) ||
      (!hasAnyExplicitCategories && normTitle.includes('terror'));
    if (!ok) return false;
  } else if (!itinCats.includes(cat) && (hasAnyExplicitCategories || !normTitle.includes(cat))) {
    return false;
  }

  // 2. Duration / Type Filter
  if (durationFilter === '1day' && itin.daysCount !== 1) return false;
  if (durationFilter === 'multiday' && (itin.daysCount || 1) < 2) return false;
  if (durationFilter === 'free') {
    const isFree =
      !itin.isPremium ||
      itin.badgeText?.toLowerCase() === 'grátis' ||
      itin.price === 'R$ 0' ||
      itin.price === 'Grátis';
    if (!isFree) return false;
  }

  // 3. Search Query Filter
  const q = normalizeToken(searchQuery);
  if (q) {
    const matchesTitle = normalizeToken(itin.title).includes(q);
    const matchesDesc = normalizeToken(itin.description || '').includes(q);
    const matchesCat = (itin.categories || []).some((c) => normalizeToken(c).includes(q));
    const matchesSpots = (itin.days || []).some((d) =>
      (d.steps || []).some(
        (s) =>
          normalizeToken(s.spot?.name || '').includes(q) ||
          normalizeToken(s.spotName || '').includes(q) ||
          normalizeToken(s.customName || '').includes(q)
      )
    );
    if (!matchesTitle && !matchesDesc && !matchesCat && !matchesSpots) return false;
  }

  return true;
}

function paginateItinerariesArray(
  sourceList: Itinerary[],
  params: PaginatedItinerariesParams
): PaginatedItinerariesResult {
  const limit = Math.max(1, Math.min(24, params.limit || 4));
  const category = params.category || 'all';
  const durationFilter = params.durationFilter || 'all';
  const searchQuery = params.searchQuery || '';
  const cursor = params.cursor || null;
  const offset = Math.max(0, params.offset || 0);
  const excludeIds = new Set(params.excludeIds || []);

  // Deterministic ordering by sortOrder ASC, id ASC
  const sorted = [...sourceList]
    .filter((i) => i.isActive !== false)
    .sort((a, b) => {
      const sA = Number(a.sortOrder || 0);
      const sB = Number(b.sortOrder || 0);
      if (sA !== sB) return sA - sB;
      return String(a.id).localeCompare(String(b.id));
    });

  const matching = sorted.filter((itin) =>
    matchesItineraryFilter(itin, category, durationFilter, searchQuery)
  );

  let featuredItinerary: Itinerary | null = null;
  if (params.includeFeaturedBanner && !searchQuery.trim()) {
    featuredItinerary = matching.find((i) => i.isFeatured || i.isRecommended) || matching[0] || null;
    if (featuredItinerary) {
      excludeIds.add(featuredItinerary.id);
    }
  }

  const discoveryPool = matching.filter((i) => {
    if (excludeIds.has(i.id)) return false;
    if (
      featuredItinerary &&
      i.title.trim().toLowerCase() === featuredItinerary.title.trim().toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  let startIndex = offset;
  if (cursor) {
    const [cursorSortStr, cursorId] = cursor.split('|');
    const cursorSort = Number(cursorSortStr);
    const exactIdx = discoveryPool.findIndex((i) => i.id === cursorId);
    if (exactIdx >= 0) {
      startIndex = exactIdx + 1;
    } else if (!Number.isNaN(cursorSort)) {
      const nextIdx = discoveryPool.findIndex((i) => {
        const s = Number(i.sortOrder || 0);
        return s > cursorSort || (s === cursorSort && String(i.id) > (cursorId || ''));
      });
      startIndex = nextIdx >= 0 ? nextIdx : discoveryPool.length;
    }
  }

  const pageItems = discoveryPool.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + pageItems.length < discoveryPool.length;
  const lastItem = pageItems[pageItems.length - 1];
  const nextCursor =
    hasMore && lastItem ? `${Number(lastItem.sortOrder || 0)}|${lastItem.id}` : null;
  const nextOffset = startIndex + pageItems.length;

  return {
    itineraries: pageItems,
    featuredItinerary,
    hasMore,
    nextCursor,
    nextOffset,
    totalMatching: discoveryPool.length,
  };
}

/**
 * Fetches a paginated batch of itineraries with cursor/offset support,
 * DB-level filtering, scoped batch hydration, in-flight deduplication, and page caching.
 */
export async function fetchPaginatedItinerariesFromSupabase(
  params: PaginatedItinerariesParams
): Promise<PaginatedItinerariesResult> {
  const limit = Math.max(1, Math.min(24, params.limit || 4));
  const category = (params.category || 'all').trim();
  const durationFilter = params.durationFilter || 'all';
  const searchQuery = (params.searchQuery || '').trim();
  const cursor = params.cursor || null;
  const offset = Math.max(0, params.offset || 0);
  const excludeKey = (params.excludeIds || []).slice().sort().join(',');
  const includeFeatured = Boolean(params.includeFeaturedBanner);

  const cacheKey = `${category}|${durationFilter}|${searchQuery.toLowerCase()}|${cursor || ''}|${offset}|${limit}|${excludeKey}|${includeFeatured ? '1' : '0'}`;

  if (!params.forceRefresh) {
    // Fast authoritative path: serve directly from startup-preloaded memory cache (0ms, exact filtering)
    if (
      preloadedItinerariesMemory !== null &&
      Date.now() - preloadedItinerariesLoadedAt < PAGE_CACHE_TTL_MS
    ) {
      return paginateItinerariesArray(preloadedItinerariesMemory, params);
    }

    const cachedPage = paginatedPageCache.get(cacheKey);
    if (cachedPage && Date.now() - cachedPage.timestamp < PAGE_CACHE_TTL_MS) {
      return cachedPage.data;
    }
  }

  const existingInFlight = inFlightPaginatedRequests.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const executeQuery = async (): Promise<PaginatedItinerariesResult> => {
    // 1. Primary Path: Cloud Firestore (Firebase-first primary database)
    try {
      const firestoreList = await fetchItinerariesFromSupabase({ all: false });
      if (Array.isArray(firestoreList) && firestoreList.length > 0) {
        setPreloadedItinerariesSnapshot(firestoreList);
        const result = paginateItinerariesArray(firestoreList, params);
        paginatedPageCache.set(cacheKey, { timestamp: Date.now(), data: result });
        return result;
      }
    } catch {}

    // 2. Secondary Path: Same-Origin Backend API (/api/itineraries?paginated=true&...)
    if (typeof window !== 'undefined') {
      try {
        const qs = new URLSearchParams({
          paginated: 'true',
          limit: String(limit),
          offset: String(offset),
          category,
          duration: durationFilter,
        });
        if (cursor) qs.set('cursor', cursor);
        if (searchQuery) qs.set('search', searchQuery);
        if (includeFeatured) qs.set('includeFeaturedBanner', 'true');
        if (params.excludeIds && params.excludeIds.length > 0) {
          qs.set('excludeIds', params.excludeIds.join(','));
        }

        const res = await fetch(`/api/itineraries?${qs.toString()}`);
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.itineraries)) {
            const normalizedBatch = json.itineraries.map((it: any) =>
              normalizeItineraryRecord(it, Array.isArray(it.days) ? it.days : [])
            );
            const normalizedFeatured = json.featuredItinerary
              ? normalizeItineraryRecord(
                  json.featuredItinerary,
                  Array.isArray(json.featuredItinerary.days) ? json.featuredItinerary.days : []
                )
              : null;

            const result: PaginatedItinerariesResult = {
              itineraries: normalizedBatch,
              featuredItinerary: normalizedFeatured,
              hasMore: Boolean(json.hasMore),
              nextCursor: json.nextCursor || null,
              nextOffset: Number(json.nextOffset ?? offset + normalizedBatch.length),
              totalMatching: json.totalMatching,
            };
            paginatedPageCache.set(cacheKey, { timestamp: Date.now(), data: result });
            return result;
          }
        }
      } catch (apiErr) {
        console.warn('[SupabaseItineraries] Paginated API fallback notice:', apiErr);
      }
    }

    // 3. Fallback 2: LocalStorage Cache or Curated Default Itineraries
    let fallbackList: Itinerary[] = DEFAULT_CURATED_ITINERARIES;
    try {
      const cached = localStorage.getItem(CACHE_KEY_ITINERARIES);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          fallbackList = parsed;
        }
      }
    } catch {}

    const fallbackResult = paginateItinerariesArray(fallbackList, params);
    paginatedPageCache.set(cacheKey, { timestamp: Date.now(), data: fallbackResult });
    return fallbackResult;
  };

  const requestPromise = executeQuery().finally(() => {
    inFlightPaginatedRequests.delete(cacheKey);
  });

  inFlightPaginatedRequests.set(cacheKey, requestPromise);
  return requestPromise;
}

