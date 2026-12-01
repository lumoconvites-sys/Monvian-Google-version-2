import { CAMPOS_36_VERIFIED_SPOTS } from '../../scripts/data/campos36Spots';
import { CAMPOS_36_PHOTO_META, type VerifiedCommonsPhotoMeta } from './campos36PhotoMeta';
import type { Spot, SpotGalleryItem } from '../types';

export interface CamposMediaLookupItem extends VerifiedCommonsPhotoMeta {
  mediaId: string;
  fileName: string;
  appUrl: string;
  spotId: string;
  spotName: string;
}

const mediaIndexRecord: Record<string, CamposMediaLookupItem> = {};

export const CAMPOS_36_BUILT_SPOTS: Spot[] = CAMPOS_36_VERIFIED_SPOTS.map((seed) => {
  const slug = seed.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const galleryUrls: string[] = [];
  const galleryMetadata: SpotGalleryItem[] = [];

  seed.commonsFiles.forEach((fileTitle, idx) => {
    const meta = CAMPOS_36_PHOTO_META[fileTitle];
    const mediaId = `media_spot_${slug}_${idx + 1}`;
    const fileName = `${mediaId}.jpg`;
    const appUrl = `/api/media/${fileName}`;

    if (meta) {
      mediaIndexRecord[mediaId] = {
        ...meta,
        mediaId,
        fileName,
        appUrl,
        spotId: seed.id,
        spotName: seed.name,
      };
    }

    const sourceStr = meta
      ? `Wikimedia Commons — ${meta.descriptionUrl}`
      : `Wikimedia Commons — https://commons.wikimedia.org/wiki/${encodeURIComponent(fileTitle)}`;
    const rightsStr = meta
      ? `Foto: ${meta.author} · Licença: ${meta.license}`
      : 'Wikimedia Commons · Licença aberta';

    galleryUrls.push(appUrl);
    galleryMetadata.push({
      url: appUrl,
      source: sourceStr,
      rights: rightsStr,
      caption: `${seed.name} (${seed.neighborhood}, Campos do Jordão - SP)`,
    });
  });

  const mainImage = galleryUrls[0] || null;
  const mainSource = galleryMetadata[0]?.source || null;
  const mainRights = galleryMetadata[0]?.rights || null;

  return {
    id: seed.id,
    name: seed.name,
    popularName: seed.popularName,
    popular_name: seed.popularName,
    shortName: seed.shortName,
    short_name: seed.shortName,
    tagLabel: seed.shortName,
    tag_label: seed.shortName,
    category: seed.category,
    categoryLabel: seed.categoryLabel,
    category_label: seed.categoryLabel,
    lat: seed.lat,
    lng: seed.lng,
    image: mainImage,
    gallery: galleryUrls,
    galleryMetadata,
    gallery_metadata: galleryMetadata,
    imageSource: mainSource,
    image_source: mainSource,
    imageRights: mainRights,
    image_rights: mainRights,
    description: seed.description,
    shortSummary: seed.shortSummary,
    short_summary: seed.shortSummary,
    historyContext: seed.historyContext,
    history_context: seed.historyContext,
    touristTip: seed.touristTip,
    tourist_tip: seed.touristTip,
    rating: 4.8,
    reviewCount: 0,
    review_count: 0,
    hours: seed.hours,
    openingDays: seed.openingDays,
    opening_days: seed.openingDays,
    address: seed.address,
    neighborhood: seed.neighborhood,
    entryFee: seed.entryFee,
    entry_fee: seed.entryFee,
    freeEntryInfo: seed.freeEntryInfo,
    free_entry_info: seed.freeEntryInfo,
    parkingInfo: seed.parkingInfo,
    parking_info: seed.parkingInfo,
    averageVisitDuration: seed.averageVisitDuration,
    average_visit_duration: seed.averageVisitDuration,
    priceRange: seed.entryFee,
    price_range: seed.entryFee,
    price: seed.entryFee,
    website: seed.website,
    phone: seed.phone,
    instagram: seed.instagram,
    accessibilityInfo: seed.accessibilityInfo,
    accessibility_info: seed.accessibilityInfo,
    visitorRecommendations: seed.visitorRecommendations,
    visitor_recommendations: seed.visitorRecommendations,
    importantNotes: seed.importantNotes,
    important_notes: seed.importantNotes,
    visitationStatus: seed.visitationStatus,
    visitation_status: seed.visitationStatus,
    infoSource: seed.infoSource,
    info_source: seed.infoSource,
    lastVerifiedAt: seed.lastVerifiedAt,
    last_verified_at: seed.lastVerifiedAt,
    publishStatus: seed.publishStatus,
    publish_status: seed.publishStatus,
    catalogVersion: 2,
    catalog_version: 2,
    isActive: true,
    is_active: 1,
    isVerified: true,
    is_verified: 1,
    isStar: false,
    is_star: 0,
    highlighted: false,
    badge: '',
    durationMinutes: seed.durationMinutes,
    duration_minutes: seed.durationMinutes,
    available_for_itinerary: 1,
    tags: [seed.categoryLabel, seed.neighborhood, 'Campos do Jordão'],
    mapsUrl: null,
    maps_url: null,
    createdAt: '2026-11-30T00:00:00.000Z',
    created_at: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    updated_at: '2026-11-30T00:00:00.000Z',
  } as Spot;
});

export const CAMPOS_36_MEDIA_INDEX: Record<string, CamposMediaLookupItem> = mediaIndexRecord;
