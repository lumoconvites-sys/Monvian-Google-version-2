import React, { useState, useMemo, useRef, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Trash2,
  Compass,
  MapPin,
  Star,
  CheckCircle2,
  Circle,
  ChevronRight,
  CalendarClock,
} from 'lucide-react';
import { AppleBackButton } from './ui/AppleBackButton';
import { VerifiedBadge } from './ui/VerifiedBadge';
import { MyItinerariesView } from './itineraries/MyItinerariesView';
import { Spot, Itinerary } from '../types';
import { DEFAULT_CURATED_ITINERARIES } from '../data/defaultItineraries';
import { useFavorites } from '../hooks/useFavorites';
import { useLanguage } from '../contexts/LanguageContext';
import { getSpotImage } from '../utils/spotImages';
import { SpotPhotoPlaceholder } from './ui/SpotPhotoPlaceholder';
import { triggerHapticFeedback } from '../utils/haptics';
import { IOS_SPRING_PRESS } from '../utils/iosMotion';
import {
  fetchItinerariesFromSupabase,
  getDisplayStoreSectionLabels,
} from '../services/supabaseItineraries';
import { useIOSBackEntry } from '../services/iosNavigationManager';
import { readScopedJSON } from '../utils/userScopedStorage';

import foldedMapPin3d from '../assets/images/folded_map_pin_3d.png';
import itineraryStoreBag3d from '../assets/images/itinerary_store_bag_3d.png';
import tourGuide3d from '../assets/images/tour_guide_3d.png';
import travelNotebook3d from '../assets/images/travel_notebook_3d.png';
import favoriteHeart3d from '../assets/images/favorite_heart_3d.png';

export type SavedCollectionType = 'roteiros' | 'pontos' | 'lugares';
type PlanTripSubView = 'meus-roteiros' | 'favoritos' | 'guia' | null;

interface SavedViewProps {
  isOpen: boolean;
  isActive?: boolean;
  onClose?: () => void;
  theme?: 'dark' | 'light' | string;
  user?: any;
  spots: Spot[];
  onOpenSpot: (spot: Spot) => void;
  onOpenItinerary: (itinerary: Itinerary) => void;
  onNavigateTab: (tab: 'explorar' | 'roteiros' | 'salvos' | 'perfil') => void;
  onCreateItinerary?: () => void;
  onEditUserItinerary?: (itinerary: Itinerary) => void;
  onDeleteUserItinerary?: (itineraryId: string) => void;
  shouldAnimateEntrance?: boolean;
}

const MAX_SAVED_PHOTO_CACHE = 250;
const loadedSavedPhotoCache = new Set<string>();

function cacheSavedPhotoUrl(url: string) {
  if (!url || url.startsWith('data:')) return;
  if (loadedSavedPhotoCache.has(url)) {
    loadedSavedPhotoCache.delete(url);
  } else if (loadedSavedPhotoCache.size >= MAX_SAVED_PHOTO_CACHE) {
    const oldest = loadedSavedPhotoCache.values().next().value;
    if (oldest) loadedSavedPhotoCache.delete(oldest);
  }
  loadedSavedPhotoCache.add(url);
}

const TranslucentSavedPhoto: React.FC<{
  src: string;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  isDark?: boolean;
}> = React.memo(({ src, alt = '', className = '', style, isDark = false }) => {
  const [loaded, setLoaded] = useState<boolean>(() => loadedSavedPhotoCache.has(src));
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (loadedSavedPhotoCache.has(src)) {
      setLoaded(true);
      return;
    }
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      cacheSavedPhotoUrl(src);
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  const handleLoad = () => {
    if (src) cacheSavedPhotoUrl(src);
    setLoaded(true);
  };

  return (
    <>
      {!loaded && (
        <div
          className={`absolute inset-0 pointer-events-none transition-opacity duration-200 ${
            isDark ? 'bg-white/[0.08]' : 'bg-zinc-200/75'
          }`}
          style={style}
        />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        draggable={false}
        decoding="async"
        loading="eager"
        onLoad={handleLoad}
        onError={handleLoad}
        className={`${className} transition-opacity duration-200 ease-out ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          ...style,
          transform: 'translate3d(0, 0, 0)',
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden',
        }}
      />
    </>
  );
});

let cachedActivePlanSubView: PlanTripSubView = null;
if (typeof window !== 'undefined') {
  const resetSavedViewCaches = () => {
    cachedActivePlanSubView = null;
  };
  window.addEventListener('monvian:user_logged_out', resetSavedViewCaches);
  window.addEventListener('monvian:account_switched', resetSavedViewCaches);
}

const LIGHT_CARD_SURFACE =
  'bg-white border border-black/[0.03] shadow-[0_8px_28px_rgba(15,23,42,0.065),0_1px_4px_rgba(15,23,42,0.03)] active:bg-[#FAFBFD]';
const DARK_CARD_SURFACE =
  'bg-[#161619] border border-white/[0.07] shadow-[0_8px_28px_rgba(0,0,0,0.45)] active:bg-[#1E1E22]';

export const SavedView: React.FC<SavedViewProps> = React.memo(({
  isOpen,
  isActive = true,
  theme = 'light',
  user,
  spots,
  onOpenSpot,
  onOpenItinerary,
  onNavigateTab,
  onCreateItinerary,
  onEditUserItinerary,
  onDeleteUserItinerary,
  shouldAnimateEntrance = true,
}) => {
  const isDark = theme === 'dark';
  const prefersReducedMotion = Boolean(useReducedMotion());
  const animateEntrance = Boolean(shouldAnimateEntrance && !prefersReducedMotion);
  const { tr } = useLanguage();
  const isViewActive = Boolean(isOpen && isActive);

  const {
    savedItineraries,
    savedSpots,
    removeBatch,
  } = useFavorites();

  const [activeSubView, setActiveSubView] = useState<PlanTripSubView>(
    () => cachedActivePlanSubView
  );
  const [favoritesFilter, setFavoritesFilter] = useState<'pontos' | 'roteiros'>('pontos');
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [selectedForRemoval, setSelectedForRemoval] = useState<Set<string>>(new Set());

  useEffect(() => {
    cachedActivePlanSubView = activeSubView;
  }, [activeSubView]);

  useEffect(() => {
    const handleAccountReset = () => {
      setActiveSubView(null);
      setIsEditing(false);
      setSelectedForRemoval(new Set());
    };
    window.addEventListener('monvian:user_logged_out', handleAccountReset);
    window.addEventListener('monvian:account_switched', handleAccountReset);
    return () => {
      window.removeEventListener('monvian:user_logged_out', handleAccountReset);
      window.removeEventListener('monvian:account_switched', handleAccountReset);
    };
  }, []);

  const [cachedStoreItineraries, setCachedStoreItineraries] = useState<Itinerary[]>(() => {
    try {
      const raw = localStorage.getItem('monvian_itineraries_store_cache_v6');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_CURATED_ITINERARIES;
  });

  useEffect(() => {
    if (!isViewActive) return;
    let isMounted = true;
    try {
      const raw = localStorage.getItem('monvian_itineraries_store_cache_v6');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setCachedStoreItineraries(parsed);
        }
      }
    } catch {}

    fetchItinerariesFromSupabase()
      .then((data) => {
        if (isMounted && Array.isArray(data) && data.length > 0) {
          setCachedStoreItineraries(data);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [isViewActive]);

  const findItineraryById = (id: string): Itinerary | null => {
    const fromStore = cachedStoreItineraries.find((it) => it.id === id);
    if (fromStore) return fromStore;
    const fromCurated = DEFAULT_CURATED_ITINERARIES.find((it) => it.id === id);
    if (fromCurated) return fromCurated;
    try {
      const custom = readScopedJSON<Itinerary | null>(`monvian_user_itinerary_${id}`, null);
      if (custom) return custom;
      const active = readScopedJSON<Itinerary | null>('monvian_active_itinerary', null);
      if (active && active.id === id) return active;
    } catch {}
    return null;
  };

  const resolvedItineraries = useMemo(() => {
    const list: Itinerary[] = [];
    for (const id of savedItineraries) {
      const found = findItineraryById(id);
      if (found) list.push(found);
    }
    return list;
  }, [savedItineraries, cachedStoreItineraries]);

  const resolvedTouristSpots = useMemo(() => {
    return savedSpots
      .map((id) => spots.find((s) => s.id === id))
      .filter((s): s is Spot => Boolean(s));
  }, [savedSpots, spots]);

  const handleBackToMain = () => {
    setActiveSubView(null);
    setIsEditing(false);
    setSelectedForRemoval(new Set());
  };

  // Register iOS Edge-Swipe Back Navigation when inside a sub-view
  useIOSBackEntry({
    id: `plan-trip-subview:${activeSubView || 'none'}`,
    enabled: Boolean(isViewActive && activeSubView),
    priority: 120,
    label:
      activeSubView === 'meus-roteiros'
        ? tr('Meus roteiros')
        : activeSubView === 'favoritos'
          ? tr('Lugares favoritos')
          : tr('Encontrar guia'),
    foregroundSelector: '#saved-collection-detail-view',
    backgroundSelector: '#saved-overview-layer',
    onPop: handleBackToMain,
  });

  const handleToggleSelect = (id: string) => {
    setSelectedForRemoval((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const currentFavoriteItems = useMemo(() => {
    if (favoritesFilter === 'roteiros') return resolvedItineraries;
    return resolvedTouristSpots;
  }, [favoritesFilter, resolvedItineraries, resolvedTouristSpots]);

  const handleExecuteBatchRemoval = () => {
    if (selectedForRemoval.size === 0) return;
    if (favoritesFilter === 'roteiros') {
      removeBatch(
        Array.from(selectedForRemoval).map((id) => ({
          type: 'itinerary' as const,
          id,
        }))
      );
    } else {
      removeBatch(
        Array.from(selectedForRemoval).map((id) => ({
          type: 'spot' as const,
          id,
        }))
      );
    }
    setSelectedForRemoval(new Set());
    setIsEditing(false);
  };

  const handleToggleSelectAll = () => {
    const allIds = currentFavoriteItems.map((item) => item.id);
    if (selectedForRemoval.size === allIds.length) {
      setSelectedForRemoval(new Set());
    } else {
      setSelectedForRemoval(new Set(allIds));
    }
  };

  const handleCreateItineraryClick = () => {
    triggerHapticFeedback(10);
    if (onCreateItinerary) {
      onCreateItinerary();
    } else {
      onNavigateTab('explorar');
    }
  };

  const handleOpenStoreClick = () => {
    triggerHapticFeedback(10);
    onNavigateTab('roteiros');
  };

  const handleOpenGuideClick = () => {
    triggerHapticFeedback(10);
    setActiveSubView('guia');
  };

  const handleOpenMyItinerariesClick = () => {
    triggerHapticFeedback(10);
    setActiveSubView('meus-roteiros');
  };

  const handleOpenFavoritesClick = () => {
    triggerHapticFeedback(10);
    setFavoritesFilter('pontos');
    setIsEditing(false);
    setSelectedForRemoval(new Set());
    setActiveSubView('favoritos');
  };

  const cardSurfaceClass = isDark ? DARK_CARD_SURFACE : LIGHT_CARD_SURFACE;

  return (
    <AnimatePresence initial={animateEntrance}>
      {isOpen && (
        <motion.div
          id="saved-view-root"
          data-page-entrance={shouldAnimateEntrance ? 'animate' : 'instant'}
          initial={
            !shouldAnimateEntrance
              ? false
              : prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 10 }
          }
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
          transition={
            shouldAnimateEntrance
              ? { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
              : { duration: 0 }
          }
          className={`fixed inset-0 md:left-[var(--desktop-sidebar-width,72px)] w-full md:w-auto h-full z-45 flex flex-col select-none overflow-hidden transform-gpu ios-pushed-page ${
            isDark ? 'bg-black text-white' : 'bg-[#FFFFFF] text-[#0A0A0A]'
          }`}
          style={{
            height: 'var(--app-height, 100dvh)',
            minHeight: 'var(--app-height, 100dvh)',
            fontFamily:
              "'SF Pro Display', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif",
            backgroundColor: isDark ? '#000000' : '#FFFFFF',
            willChange: 'opacity, transform',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
          }}
        >
          <div className={`relative w-full h-full ${isDark ? 'bg-black' : 'bg-[#FFFFFF]'}`}>
            {/* ===============================================================
                MAIN VIEW: PLANEJE SUA VIAGEM (Replaces Salvos Root Screen)
               =============================================================== */}
            <div
              id="saved-overview-layer"
              key="plan-trip-overview"
              className={`w-full h-full overflow-y-auto overscroll-y-contain flex flex-col ${
                isDark ? 'bg-black' : 'bg-[#FFFFFF]'
              }`}
              style={{
                backgroundColor: isDark ? '#000000' : '#FFFFFF',
                WebkitOverflowScrolling: 'touch',
                willChange: 'transform',
              }}
            >
              <div
                className="w-full max-w-[440px] md:max-w-[700px] mx-auto flex-1 flex flex-col px-5 sm:px-6"
                style={{
                  minHeight: '100%',
                  paddingTop: 'max(calc(env(safe-area-inset-top, 0px) + 38px), 48px)',
                  paddingBottom: 'calc(max(12px, env(safe-area-inset-bottom, 0px)) + 98px)',
                }}
              >
                {/* Header: Title + Subtitle */}
                <motion.header
                  initial={animateEntrance ? { opacity: 0, y: 10 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={
                    animateEntrance
                      ? { duration: 0.28, ease: [0.22, 1, 0.36, 1] }
                      : { duration: 0 }
                  }
                  className="shrink-0 mb-6 [@media(max-height:700px)]:mb-4"
                >
                  <h1
                    className={`text-[32px] sm:text-[35px] [@media(max-height:700px)]:text-[27px] font-extrabold tracking-[-0.032em] leading-[1.1] ${
                      isDark ? 'text-white' : 'text-[#0A0A0A]'
                    }`}
                  >
                    {tr('Planeje sua viagem')}
                  </h1>
                  <p
                    className={`text-[16.5px] sm:text-[17.5px] [@media(max-height:700px)]:text-[14.5px] font-normal tracking-[-0.012em] leading-[1.36] mt-2.5 [@media(max-height:700px)]:mt-1.5 max-w-[360px] sm:max-w-[460px] ${
                      isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                    }`}
                  >
                    {tr('Tudo o que você precisa para aproveitar sua viagem em Campos do Jordão.')}
                  </p>
                </motion.header>

                {/* Main Content Cards Stack — Balanced vertically across all iPhone heights */}
                <main className="flex-1 flex flex-col gap-3.5 sm:gap-4 [@media(max-height:700px)]:gap-3 min-h-0">
                  {/* Card Principal (Largura Completa): Criar roteiro */}
                  <motion.button
                    id="plan-card-create-itinerary"
                    type="button"
                    initial={animateEntrance ? { opacity: 0, y: 12, scale: 0.98 } : false}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={
                      animateEntrance
                        ? { duration: 0.3, delay: 0.03, ease: [0.22, 1, 0.36, 1] }
                        : { duration: 0 }
                    }
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.975, transition: IOS_SPRING_PRESS }}
                    onClick={handleCreateItineraryClick}
                    className={`group w-full shrink-0 overflow-hidden rounded-[28px] [@media(max-height:700px)]:rounded-[24px] px-4 sm:px-5 py-4 [@media(max-height:700px)]:py-3 flex items-center justify-between gap-3 text-left transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black/25 dark:focus-visible:ring-white/30 min-h-[104px] sm:min-h-[114px] [@media(max-height:700px)]:min-h-[88px] ${cardSurfaceClass}`}
                  >
                    <div className="flex items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
                      <div className="w-[70px] sm:w-[76px] [@media(max-height:700px)]:w-[56px] h-[58px] sm:h-[64px] [@media(max-height:700px)]:h-[46px] flex items-center justify-center shrink-0">
                        <img
                          src={foldedMapPin3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          loading="eager"
                          decoding="sync"
                          className="w-full h-full object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.12)] transition-transform duration-200 group-active:scale-95"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <h2
                          className={`text-[18px] sm:text-[19.5px] [@media(max-height:700px)]:text-[16px] font-bold tracking-[-0.022em] leading-[1.2] ${
                            isDark ? 'text-white' : 'text-[#0A0A0A]'
                          }`}
                        >
                          {tr('Criar roteiro')}
                        </h2>
                        <p
                          className={`text-[13.5px] sm:text-[14.5px] [@media(max-height:700px)]:text-[12px] font-normal tracking-[-0.008em] leading-[1.3] mt-1 ${
                            isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                          }`}
                        >
                          {tr('Monte seu próprio passeio.')}
                        </p>
                      </div>
                    </div>

                    <ChevronRight
                      aria-hidden="true"
                      className={`w-[18px] h-[18px] stroke-[2.2] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${
                        isDark ? 'text-zinc-300' : 'text-[#111111]'
                      }`}
                    />
                  </motion.button>

                  {/* Grade 2x2 de Cards Secundários */}
                  <div className="flex-1 grid grid-cols-2 auto-rows-fr gap-3.5 sm:gap-4 [@media(max-height:700px)]:gap-3 md:max-h-[460px]">
                    {/* 1. Loja de roteiros */}
                    <motion.button
                      id="plan-card-itinerary-store"
                      type="button"
                      initial={animateEntrance ? { opacity: 0, y: 14, scale: 0.97 } : false}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={
                        animateEntrance
                          ? { duration: 0.32, delay: 0.06, ease: [0.22, 1, 0.36, 1] }
                          : { duration: 0 }
                      }
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97, transition: IOS_SPRING_PRESS }}
                      onClick={handleOpenStoreClick}
                      className={`group w-full h-full min-h-[168px] [@media(max-height:700px)]:min-h-[144px] overflow-hidden rounded-[26px] [@media(max-height:700px)]:rounded-[22px] px-3.5 sm:px-4 pt-3.5 pb-4 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-3 flex flex-col justify-between text-left transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black/25 dark:focus-visible:ring-white/30 ${cardSurfaceClass}`}
                    >
                      <div className="flex-1 min-h-0 w-full flex items-center justify-center py-1">
                        <img
                          src={itineraryStoreBag3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          loading="eager"
                          decoding="sync"
                          className="h-[68px] sm:h-[76px] [@media(max-height:740px)]:h-[58px] [@media(max-height:680px)]:h-[48px] w-auto max-w-[82px] object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.14)] transition-transform duration-200 group-active:scale-95"
                        />
                      </div>

                      <div className="w-full shrink-0 flex items-center justify-between gap-1 pt-2">
                        <div className="min-w-0 flex-1">
                          <h2
                            className={`text-[14.5px] sm:text-[16px] [@media(max-height:700px)]:text-[13.5px] font-bold tracking-[-0.025em] leading-[1.18] ${
                              isDark ? 'text-white' : 'text-[#0A0A0A]'
                            }`}
                          >
                            {tr('Loja de roteiros')}
                          </h2>
                          <p
                            className={`text-[12.5px] sm:text-[13.5px] [@media(max-height:700px)]:text-[11.5px] font-normal tracking-[-0.008em] leading-[1.28] mt-1 ${
                              isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                            }`}
                          >
                            {tr('Descubra roteiros prontos.')}
                          </p>
                        </div>
                        <ChevronRight
                          aria-hidden="true"
                          className={`w-[16px] h-[16px] stroke-[2.2] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${
                            isDark ? 'text-zinc-300' : 'text-[#111111]'
                          }`}
                        />
                      </div>
                    </motion.button>

                    {/* 2. Encontrar guia */}
                    <motion.button
                      id="plan-card-find-guide"
                      type="button"
                      initial={animateEntrance ? { opacity: 0, y: 14, scale: 0.97 } : false}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={
                        animateEntrance
                          ? { duration: 0.32, delay: 0.09, ease: [0.22, 1, 0.36, 1] }
                          : { duration: 0 }
                      }
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97, transition: IOS_SPRING_PRESS }}
                      onClick={handleOpenGuideClick}
                      className={`group w-full h-full min-h-[168px] [@media(max-height:700px)]:min-h-[144px] overflow-hidden rounded-[26px] [@media(max-height:700px)]:rounded-[22px] px-3.5 sm:px-4 pt-3.5 pb-4 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-3 flex flex-col justify-between text-left transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black/25 dark:focus-visible:ring-white/30 ${cardSurfaceClass}`}
                    >
                      <div className="flex-1 min-h-0 w-full flex items-center justify-center py-1">
                        <img
                          src={tourGuide3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          loading="eager"
                          decoding="sync"
                          className="h-[72px] sm:h-[80px] [@media(max-height:740px)]:h-[60px] [@media(max-height:680px)]:h-[50px] w-auto max-w-[86px] object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.12)] transition-transform duration-200 group-active:scale-95"
                        />
                      </div>

                      <div className="w-full shrink-0 flex items-center justify-between gap-1 pt-2">
                        <div className="min-w-0 flex-1">
                          <h2
                            className={`text-[14.5px] sm:text-[16px] [@media(max-height:700px)]:text-[13.5px] font-bold tracking-[-0.025em] leading-[1.18] ${
                              isDark ? 'text-white' : 'text-[#0A0A0A]'
                            }`}
                          >
                            {tr('Encontrar guia')}
                          </h2>
                          <p
                            className={`text-[12.5px] sm:text-[13.5px] [@media(max-height:700px)]:text-[11.5px] font-normal tracking-[-0.008em] leading-[1.28] mt-1 ${
                              isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                            }`}
                          >
                            {tr('Encontre um guia local.')}
                          </p>
                        </div>
                        <ChevronRight
                          aria-hidden="true"
                          className={`w-[16px] h-[16px] stroke-[2.2] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${
                            isDark ? 'text-zinc-300' : 'text-[#111111]'
                          }`}
                        />
                      </div>
                    </motion.button>

                    {/* 3. Meus roteiros */}
                    <motion.button
                      id="plan-card-my-itineraries"
                      type="button"
                      initial={animateEntrance ? { opacity: 0, y: 14, scale: 0.97 } : false}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={
                        animateEntrance
                          ? { duration: 0.32, delay: 0.12, ease: [0.22, 1, 0.36, 1] }
                          : { duration: 0 }
                      }
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97, transition: IOS_SPRING_PRESS }}
                      onClick={handleOpenMyItinerariesClick}
                      className={`group w-full h-full min-h-[168px] [@media(max-height:700px)]:min-h-[144px] overflow-hidden rounded-[26px] [@media(max-height:700px)]:rounded-[22px] px-3.5 sm:px-4 pt-3.5 pb-4 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-3 flex flex-col justify-between text-left transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black/25 dark:focus-visible:ring-white/30 ${cardSurfaceClass}`}
                    >
                      <div className="flex-1 min-h-0 w-full flex items-center justify-center py-1">
                        <img
                          src={travelNotebook3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          loading="eager"
                          decoding="sync"
                          className="h-[68px] sm:h-[76px] [@media(max-height:740px)]:h-[58px] [@media(max-height:680px)]:h-[48px] w-auto max-w-[84px] object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.12)] transition-transform duration-200 group-active:scale-95"
                        />
                      </div>

                      <div className="w-full shrink-0 flex items-center justify-between gap-1 pt-2">
                        <div className="min-w-0 flex-1">
                          <h2
                            className={`text-[14.5px] sm:text-[16px] [@media(max-height:700px)]:text-[13.5px] font-bold tracking-[-0.025em] leading-[1.18] ${
                              isDark ? 'text-white' : 'text-[#0A0A0A]'
                            }`}
                          >
                            {tr('Meus roteiros')}
                          </h2>
                          <p
                            className={`text-[12.5px] sm:text-[13.5px] [@media(max-height:700px)]:text-[11.5px] font-normal tracking-[-0.008em] leading-[1.28] mt-1 ${
                              isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                            }`}
                          >
                            {tr('Acesse seus roteiros salvos.')}
                          </p>
                        </div>
                        <ChevronRight
                          aria-hidden="true"
                          className={`w-[16px] h-[16px] stroke-[2.2] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${
                            isDark ? 'text-zinc-300' : 'text-[#111111]'
                          }`}
                        />
                      </div>
                    </motion.button>

                    {/* 4. Lugares favoritos */}
                    <motion.button
                      id="plan-card-favorite-places"
                      type="button"
                      initial={animateEntrance ? { opacity: 0, y: 14, scale: 0.97 } : false}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={
                        animateEntrance
                          ? { duration: 0.32, delay: 0.15, ease: [0.22, 1, 0.36, 1] }
                          : { duration: 0 }
                      }
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97, transition: IOS_SPRING_PRESS }}
                      onClick={handleOpenFavoritesClick}
                      className={`group w-full h-full min-h-[168px] [@media(max-height:700px)]:min-h-[144px] overflow-hidden rounded-[26px] [@media(max-height:700px)]:rounded-[22px] px-3.5 sm:px-4 pt-3.5 pb-4 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-3 flex flex-col justify-between text-left transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black/25 dark:focus-visible:ring-white/30 ${cardSurfaceClass}`}
                    >
                      <div className="flex-1 min-h-0 w-full flex items-center justify-center py-1">
                        <img
                          src={favoriteHeart3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          loading="eager"
                          decoding="sync"
                          className="h-[66px] sm:h-[74px] [@media(max-height:740px)]:h-[56px] [@media(max-height:680px)]:h-[46px] w-auto max-w-[82px] object-contain drop-shadow-[0_6px_12px_rgba(220,38,38,0.16)] transition-transform duration-200 group-active:scale-95"
                        />
                      </div>

                      <div className="w-full shrink-0 flex items-center justify-between gap-1 pt-2">
                        <div className="min-w-0 flex-1">
                          <h2
                            className={`text-[14.5px] sm:text-[16px] [@media(max-height:700px)]:text-[13.5px] font-bold tracking-[-0.025em] leading-[1.18] ${
                              isDark ? 'text-white' : 'text-[#0A0A0A]'
                            }`}
                          >
                            {tr('Lugares favoritos')}
                          </h2>
                          <p
                            className={`text-[12.5px] sm:text-[13.5px] [@media(max-height:700px)]:text-[11.5px] font-normal tracking-[-0.008em] leading-[1.28] mt-1 ${
                              isDark ? 'text-zinc-400' : 'text-[#5E6570]'
                            }`}
                          >
                            {tr('Veja os lugares que você marcou.')}
                          </p>
                        </div>
                        <ChevronRight
                          aria-hidden="true"
                          className={`w-[16px] h-[16px] stroke-[2.2] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${
                            isDark ? 'text-zinc-300' : 'text-[#111111]'
                          }`}
                        />
                      </div>
                    </motion.button>
                  </div>
                </main>
              </div>
            </div>

            {/* ===============================================================
                PUSHED SUB-VIEWS (Meus roteiros / Lugares favoritos / Guia)
               =============================================================== */}
            <AnimatePresence initial={false}>
              {activeSubView && (
                <motion.div
                  id="saved-collection-detail-view"
                  key={`plan-trip-subview-${activeSubView}`}
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 24 }}
                  transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                  className={`absolute inset-0 z-20 flex-1 flex flex-col w-full h-full overflow-hidden ${
                    isDark ? 'bg-black' : 'bg-[#FFFFFF]'
                  }`}
                  style={{
                    backgroundColor: isDark ? '#000000' : '#FFFFFF',
                    willChange: 'transform, opacity',
                  }}
                >
                  {/* SUB-VIEW 1: MEUS ROTEIROS (Existing MyItinerariesView Component) */}
                  {activeSubView === 'meus-roteiros' && (
                    <div
                      className="flex-1 w-full h-full overflow-y-auto overscroll-y-contain px-5 sm:px-6"
                      style={{
                        WebkitOverflowScrolling: 'touch',
                        paddingTop: 'max(calc(env(safe-area-inset-top, 0px) + 16px), 20px)',
                        paddingBottom: 'calc(max(24px, env(safe-area-inset-bottom, 0px)) + 104px)',
                      }}
                    >
                      <div className="max-w-2xl mx-auto w-full">
                        <MyItinerariesView
                          key="plan-my-itineraries"
                          user={user}
                          spots={spots}
                          isDark={isDark}
                          isActive={isViewActive}
                          onBack={handleBackToMain}
                          onStartCreateNewItinerary={handleCreateItineraryClick}
                          onPlayItineraryOnMap={(itin) => {
                            onOpenItinerary(itin);
                          }}
                          onEditItinerary={(itin) => {
                            if (onEditUserItinerary) {
                              onEditUserItinerary(itin);
                            } else {
                              onOpenItinerary(itin);
                            }
                          }}
                          onDeletedItinerary={(itinId) => {
                            onDeleteUserItinerary?.(itinId);
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* SUB-VIEW 2: LUGARES FAVORITOS (Existing Favorites List) */}
                  {activeSubView === 'favoritos' && (
                    <div
                      className="flex-1 w-full h-full overflow-y-auto overscroll-y-contain flex flex-col"
                      style={{
                        WebkitOverflowScrolling: 'touch',
                        paddingBottom: isEditing
                          ? 'calc(max(24px, env(safe-area-inset-bottom, 0px)) + 140px)'
                          : 'calc(max(24px, env(safe-area-inset-bottom, 0px)) + 96px)',
                      }}
                    >
                      <header
                        className="sticky top-0 z-20 w-full px-5 sm:px-6 pb-4 flex items-center justify-between gap-3 shrink-0 backdrop-blur-md"
                        style={{
                          paddingTop: 'max(calc(env(safe-area-inset-top, 0px) + 16px), 20px)',
                          backgroundColor: isDark
                            ? 'rgba(0, 0, 0, 0.82)'
                            : 'rgba(255, 255, 255, 0.88)',
                        }}
                      >
                        <AppleBackButton
                          theme={isDark ? 'dark' : 'light'}
                          onClick={handleBackToMain}
                          title={tr('Voltar')}
                          aria-label={tr('Voltar')}
                        />

                        <div className="flex-1 min-w-0 px-2 text-center">
                          <h2 className="text-[19px] font-bold tracking-tight truncate">
                            {tr('Lugares favoritos')}
                          </h2>
                        </div>

                        {currentFavoriteItems.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditing((prev) => !prev);
                              setSelectedForRemoval(new Set());
                            }}
                            className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold tracking-tight transition-all active:scale-95 cursor-pointer ${
                              isEditing
                                ? 'bg-blue-600 text-white font-bold'
                                : isDark
                                  ? 'bg-[#1C1C1E] border border-white/10 text-zinc-100 hover:border-white/25'
                                  : 'bg-zinc-100 text-zinc-900 hover:bg-zinc-200'
                            }`}
                          >
                            {isEditing ? tr('Concluir') : tr('Editar')}
                          </button>
                        ) : (
                          <div className="w-10" />
                        )}
                      </header>

                      {/* Clean segmented toggle when the user also has saved itineraries */}
                      {resolvedItineraries.length > 0 && (
                        <div className="px-5 sm:px-6 mb-4 max-w-2xl mx-auto w-full">
                          <div
                            className={`grid grid-cols-2 p-1 rounded-[14px] ${
                              isDark ? 'bg-[#1C1C1E]' : 'bg-[#F2F3F5]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setFavoritesFilter('pontos');
                                setIsEditing(false);
                                setSelectedForRemoval(new Set());
                              }}
                              className={`py-2 text-[13px] font-semibold rounded-[11px] transition-all cursor-pointer ${
                                favoritesFilter === 'pontos'
                                  ? isDark
                                    ? 'bg-[#2C2C2E] text-white shadow-sm'
                                    : 'bg-white text-[#0A0A0A] shadow-sm'
                                  : isDark
                                    ? 'text-zinc-400'
                                    : 'text-[#5E6570]'
                              }`}
                            >
                              {tr('Lugares')} ({resolvedTouristSpots.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFavoritesFilter('roteiros');
                                setIsEditing(false);
                                setSelectedForRemoval(new Set());
                              }}
                              className={`py-2 text-[13px] font-semibold rounded-[11px] transition-all cursor-pointer ${
                                favoritesFilter === 'roteiros'
                                  ? isDark
                                    ? 'bg-[#2C2C2E] text-white shadow-sm'
                                    : 'bg-white text-[#0A0A0A] shadow-sm'
                                  : isDark
                                    ? 'text-zinc-400'
                                    : 'text-[#5E6570]'
                              }`}
                            >
                              {tr('Roteiros')} ({resolvedItineraries.length})
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex-1 px-5 sm:px-6 pt-1 max-w-2xl mx-auto w-full">
                        {currentFavoriteItems.length === 0 ? (
                          <div className="py-24 flex flex-col items-center justify-center text-center px-6">
                            <img
                              src={favoriteHeart3d}
                              alt=""
                              aria-hidden="true"
                              referrerPolicy="no-referrer"
                              className="w-20 h-20 object-contain mb-5 drop-shadow-[0_8px_16px_rgba(220,38,38,0.16)]"
                            />
                            <h3 className="text-[19px] font-bold text-[#0A0A0A] dark:text-white tracking-tight">
                              {favoritesFilter === 'roteiros'
                                ? tr('Nenhum roteiro salvo')
                                : tr('Nenhum lugar favorito ainda')}
                            </h3>
                            <p className="text-[14px] text-[#5E6570] dark:text-zinc-400 max-w-[280px] mt-2 leading-relaxed">
                              {favoritesFilter === 'roteiros'
                                ? tr('Explore roteiros selecionados de Campos do Jordão e salve os que mais gostar.')
                                : tr('Toque no ícone de coração nos pontos turísticos do mapa para encontrá-los rapidamente aqui.')}
                            </p>
                            <button
                              type="button"
                              onClick={() => onNavigateTab('explorar')}
                              className="mt-6 px-5 py-2.5 rounded-full bg-[#0A0A0A] dark:bg-white text-white dark:text-black text-[14px] font-semibold active:scale-95 transition-transform cursor-pointer"
                            >
                              {tr('Explorar mapa')}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-3 pb-8">
                            {favoritesFilter === 'roteiros'
                              ? (currentFavoriteItems as Itinerary[]).map((itinerary, idx) => {
                                  const isSelected = selectedForRemoval.has(itinerary.id);
                                  return (
                                    <motion.div
                                      key={itinerary.id}
                                      initial={false}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={{ duration: 0 }}
                                      onClick={() => {
                                        if (isEditing) {
                                          handleToggleSelect(itinerary.id);
                                        } else {
                                          onOpenItinerary(itinerary);
                                        }
                                      }}
                                      className={`p-3.5 rounded-2xl border transition-all duration-150 active:scale-[0.98] transform-gpu flex items-center gap-3.5 cursor-pointer ${
                                        isSelected
                                          ? 'border-blue-500 bg-blue-500/10'
                                          : isDark
                                            ? 'bg-[#1C1C1E] border-white/10 hover:border-white/25'
                                            : 'bg-white border-black/5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] hover:bg-zinc-50'
                                      }`}
                                    >
                                      {isEditing && (
                                        <div className="shrink-0 text-blue-500">
                                          {isSelected ? (
                                            <CheckCircle2 className="w-5 h-5 fill-blue-500 text-white" />
                                          ) : (
                                            <Circle className="w-5 h-5 text-zinc-400" />
                                          )}
                                        </div>
                                      )}
                                      <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 relative transform-gpu">
                                        <TranslucentSavedPhoto
                                          src={itinerary.coverImage}
                                          alt={itinerary.title}
                                          isDark={isDark}
                                          className="block w-full h-full rounded-xl object-cover object-center"
                                        />
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <h4 className="text-[15px] font-bold truncate">
                                          {itinerary.title}
                                        </h4>
                                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium mt-0.5 truncate">
                                          {(itinerary as any).duration ||
                                            `${itinerary.daysCount || itinerary.days?.length || 1} dias`}{' '}
                                          ·{' '}
                                          {getDisplayStoreSectionLabels(itinerary).find(
                                            (l) => l !== 'Todos'
                                          ) ||
                                            getDisplayStoreSectionLabels(itinerary)[0] ||
                                            'Campos do Jordão'}
                                        </p>
                                      </div>
                                      {!isEditing && (
                                        <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                                      )}
                                    </motion.div>
                                  );
                                })
                              : (currentFavoriteItems as Spot[]).map((spot, idx) => {
                                  const isSelected = selectedForRemoval.has(spot.id);
                                  return (
                                    <motion.div
                                      key={spot.id}
                                      initial={false}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={{ duration: 0 }}
                                      onClick={() => {
                                        if (isEditing) {
                                          handleToggleSelect(spot.id);
                                        } else {
                                          onOpenSpot(spot);
                                        }
                                      }}
                                      className={`p-3.5 rounded-2xl border transition-all duration-150 active:scale-[0.98] transform-gpu flex items-center gap-3.5 cursor-pointer ${
                                        isSelected
                                          ? 'border-blue-500 bg-blue-500/10'
                                          : isDark
                                            ? 'bg-[#1C1C1E] border-white/10 hover:border-white/25'
                                            : 'bg-white border-black/5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] hover:bg-zinc-50'
                                      }`}
                                    >
                                      {isEditing && (
                                        <div className="shrink-0 text-blue-500">
                                          {isSelected ? (
                                            <CheckCircle2 className="w-5 h-5 fill-blue-500 text-white" />
                                          ) : (
                                            <Circle className="w-5 h-5 text-zinc-400" />
                                          )}
                                        </div>
                                      )}
                                      <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 relative transform-gpu">
                                        {getSpotImage(spot) ? (
                                          <TranslucentSavedPhoto
                                            src={getSpotImage(spot)}
                                            alt={spot.name}
                                            isDark={isDark}
                                            className="block w-full h-full rounded-xl object-cover object-center"
                                          />
                                        ) : (
                                          <SpotPhotoPlaceholder
                                            variant="thumb"
                                            dark={isDark}
                                            className="w-full h-full"
                                          />
                                        )}
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <h4 className="text-[15px] font-bold truncate">
                                            {spot.name}
                                          </h4>
                                          <VerifiedBadge className="w-3.5 h-3.5 shrink-0" />
                                        </div>
                                        <div className="flex items-center gap-2 mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                                          <span>{spot.categoryLabel || spot.category}</span>
                                          {spot.rating && (
                                            <>
                                              <span>·</span>
                                              <span className="flex items-center gap-0.5 text-amber-500 font-bold">
                                                <Star className="w-3 h-3 fill-amber-500" />
                                                {spot.rating}
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                      {!isEditing && (
                                        <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                                      )}
                                    </motion.div>
                                  );
                                })}
                          </div>
                        )}
                      </div>

                      {/* Batch Edit Action Footer */}
                      {isEditing && currentFavoriteItems.length > 0 && (
                        <div
                          className={`fixed bottom-24 left-4 right-4 max-w-md mx-auto z-50 flex items-center justify-between gap-3 p-3.5 rounded-2xl border shadow-2xl ${
                            isDark
                              ? 'bg-[#1C1C1E] border-white/10'
                              : 'bg-white border-black/10'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={handleToggleSelectAll}
                            className={`text-xs font-bold px-2 py-1 cursor-pointer ${
                              isDark
                                ? 'text-zinc-300 hover:text-white'
                                : 'text-zinc-700 hover:text-black'
                            }`}
                          >
                            {selectedForRemoval.size === currentFavoriteItems.length
                              ? tr('Desmarcar todos')
                              : tr('Selecionar todos')}
                          </button>
                          <button
                            type="button"
                            disabled={selectedForRemoval.size === 0}
                            onClick={handleExecuteBatchRemoval}
                            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              selectedForRemoval.size > 0
                                ? 'bg-rose-600 text-white active:scale-95 shadow-md'
                                : isDark
                                  ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                                  : 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>
                              {tr('Remover')} ({selectedForRemoval.size})
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* SUB-VIEW 3: ENCONTRAR GUIA LOCAL */}
                  {activeSubView === 'guia' && (
                    <div
                      className="flex-1 w-full h-full overflow-y-auto overscroll-y-contain flex flex-col"
                      style={{
                        WebkitOverflowScrolling: 'touch',
                        paddingBottom: 'calc(max(24px, env(safe-area-inset-bottom, 0px)) + 96px)',
                      }}
                    >
                      <header
                        className="sticky top-0 z-20 w-full px-5 sm:px-6 pb-4 flex items-center justify-between gap-3 shrink-0 backdrop-blur-md"
                        style={{
                          paddingTop: 'max(calc(env(safe-area-inset-top, 0px) + 16px), 20px)',
                          backgroundColor: isDark
                            ? 'rgba(0, 0, 0, 0.82)'
                            : 'rgba(255, 255, 255, 0.88)',
                        }}
                      >
                        <AppleBackButton
                          theme={isDark ? 'dark' : 'light'}
                          onClick={handleBackToMain}
                          title={tr('Voltar')}
                          aria-label={tr('Voltar')}
                        />
                        <div className="flex-1 min-w-0 px-2 text-center">
                          <h2 className="text-[19px] font-bold tracking-tight truncate">
                            {tr('Encontrar guia')}
                          </h2>
                        </div>
                        <div className="w-10" />
                      </header>

                      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 max-w-md mx-auto text-center">
                        <img
                          src={tourGuide3d}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          className="w-28 h-28 object-contain mb-6 drop-shadow-[0_12px_22px_rgba(0,0,0,0.12)]"
                        />
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5E6570] dark:text-zinc-400 mb-2">
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>{tr('Em breve em Campos do Jordão')}</span>
                        </div>
                        <h3 className="text-[24px] font-extrabold tracking-[-0.025em] text-[#0A0A0A] dark:text-white leading-tight">
                          {tr('Guias locais credenciados')}
                        </h3>
                        <p className="text-[15px] text-[#5E6570] dark:text-zinc-400 mt-3 leading-relaxed">
                          {tr(
                            'Estamos selecionando os melhores guias locais de Campos do Jordão para passeios privativos e personalizados. Enquanto isso, aproveite os roteiros prontos criados por especialistas da região.'
                          )}
                        </p>

                        <div className="mt-7 w-full flex flex-col gap-3">
                          <button
                            type="button"
                            onClick={handleOpenStoreClick}
                            className="w-full py-3.5 px-5 rounded-full bg-[#0A0A0A] dark:bg-white text-white dark:text-black text-[15px] font-bold active:scale-[0.98] transition-transform cursor-pointer flex items-center justify-center gap-2"
                          >
                            <Compass className="w-4 h-4" />
                            <span>{tr('Explorar Loja de roteiros')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleCreateItineraryClick}
                            className={`w-full py-3.5 px-5 rounded-full text-[15px] font-semibold active:scale-[0.98] transition-transform cursor-pointer flex items-center justify-center gap-2 ${
                              isDark
                                ? 'bg-[#1C1C1E] text-white border border-white/10'
                                : 'bg-[#F3F4F6] text-[#0A0A0A]'
                            }`}
                          >
                            <MapPin className="w-4 h-4" />
                            <span>{tr('Montar meu próprio roteiro')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
