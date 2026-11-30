// Real-photo resolver for tourist spots in Monvian.
// Strictly prohibits AI-generated, generic stock, or cross-substituted photos.
// Returns '' whenever a spot does not yet have a validated real photograph registered,
// allowing the UI to render a clean SpotPhotoPlaceholder component instead.

import { sanitizeImageReference } from './spotSchema';

export interface SpotImageCandidate {
  id?: string;
  name?: string;
  shortName?: string;
  category?: string;
  image?: string | null;
  gallery?: string[];
}

export const CATEGORY_FALLBACK_IMAGES: Record<string, string[]> = {};

/**
 * Returns ONLY the spot's actual registered real photograph URL (main image or first valid gallery item).
 * Returns '' when no validated real photograph is registered yet.
 */
export function getSpotImage(spot?: SpotImageCandidate | null): string {
  if (!spot) return '';

  const direct = sanitizeImageReference(spot.image);
  if (direct) return direct;

  if (Array.isArray(spot.gallery)) {
    for (const item of spot.gallery) {
      const candidate = sanitizeImageReference(item);
      if (candidate) return candidate;
    }
  }

  return '';
}

export function hasSpotRealImage(spot?: SpotImageCandidate | null): boolean {
  return getSpotImage(spot).length > 0;
}

/**
 * Returns optimized Cloudinary URL parameters for thumbnails without ever inventing fallback images.
 */
function resizeSpotImageUrl(resolved: string, width: number, height?: number, quality: number = 76): string {
  if (!resolved) return '';
  if (resolved.includes('res.cloudinary.com/') && resolved.includes('/image/upload/')) {
    const dims = height ? `c_fill,w_${width},h_${height},q_${quality},f_auto` : `c_limit,w_${width},q_${quality},f_auto`;
    if (!resolved.includes('/image/upload/c_')) {
      return resolved.replace('/image/upload/', `/image/upload/${dims}/`);
    }
  }
  return resolved;
}

/**
 * Lightweight square thumbnail (~140x140px) for map pins. Returns '' if no real photo exists.
 */
export function getSpotPinThumbnail(spot?: SpotImageCandidate | null): string {
  return resizeSpotImageUrl(getSpotImage(spot), 140, 140, 72);
}

/**
 * Medium thumbnail (~480px) for attraction cards & previews. Returns '' if no real photo exists.
 */
export function getSpotCardThumbnail(spot?: SpotImageCandidate | null): string {
  return resizeSpotImageUrl(getSpotImage(spot), 480, undefined, 78);
}

/**
 * Compact square thumbnail for notifications. Returns '' if no real photo exists.
 */
export function getSpotNotificationImage(spot?: SpotImageCandidate | null): string {
  return resizeSpotImageUrl(getSpotImage(spot), 240, 240, 82);
}

// Bounded LRU image cache
const MAX_IMAGE_CACHE_ENTRIES = 160;
const imageCache = new Map<string, { status: 'loaded' | 'error'; fallback?: string }>();
const inflightImageRequests = new Map<string, Promise<string>>();

function touchImageCache(url: string, value: { status: 'loaded' | 'error'; fallback?: string }): void {
  if (imageCache.has(url)) {
    imageCache.delete(url);
  }
  imageCache.set(url, value);
  while (imageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = imageCache.keys().next().value;
    if (!oldestKey) break;
    imageCache.delete(oldestKey);
  }
}

export function clearSpotImageCache(): void {
  imageCache.clear();
  inflightImageRequests.clear();
}

export function preloadCachedImageUrl(url: string, fallbackUrl: string = ''): Promise<string> {
  if (typeof window === 'undefined' || !url) {
    return Promise.resolve(url || fallbackUrl);
  }

  const cached = imageCache.get(url);
  if (cached) {
    touchImageCache(url, cached);
    return Promise.resolve(cached.status === 'loaded' ? url : cached.fallback || fallbackUrl);
  }

  const existingInflight = inflightImageRequests.get(url);
  if (existingInflight) {
    return existingInflight;
  }

  const promise = new Promise<string>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      inflightImageRequests.delete(url);
      touchImageCache(url, { status: 'loaded' });
      resolve(url);
    };
    img.onerror = () => {
      inflightImageRequests.delete(url);
      touchImageCache(url, { status: 'error', fallback: fallbackUrl });
      resolve(fallbackUrl);
    };
    img.src = url;
  });

  inflightImageRequests.set(url, promise);
  return promise;
}

export function preloadSpotNotificationImage(spot?: SpotImageCandidate | null): Promise<string> {
  const url = getSpotNotificationImage(spot);
  if (!url) return Promise.resolve('');
  return preloadCachedImageUrl(url, '');
}

/**
 * No random or generic stock images are allowed as fallbacks for tourist attractions.
 * Always returns '' so callers render the official visual placeholder component.
 */
export function getSpotFallbackImage(_name?: string, _category?: string): string {
  return '';
}
