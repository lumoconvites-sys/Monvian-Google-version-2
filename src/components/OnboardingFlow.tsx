import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Compass,
  Calendar,
  MapPin,
  Home,
  UtensilsCrossed,
  Coffee,
  Building2,
  Trees,
  ShoppingBag,
  Heart,
  Camera,
  User,
  Users,
  Baby,
  ChevronLeft,
  ChevronRight,
  Check,
  Pencil,
  Loader2,
  Sparkles,
  Clock,
  CalendarDays,
  HelpCircle,
} from 'lucide-react';
import { persistUserOnboardingToFirestore } from '../services/firestoreSync';
import foldedMapPin3d from '../assets/images/folded_map_pin_3d.png';
import onboardingIconRestaurants3d from '../assets/images/onboarding_icon_restaurants_3d.png';
import onboardingIconHotels3d from '../assets/images/onboarding_icon_hotels_3d.png';
import onboardingIconNature3d from '../assets/images/onboarding_icon_nature_3d.png';
import onboardingIconShopping3d from '../assets/images/onboarding_icon_shopping_3d.png';
import favoriteHeart3d from '../assets/images/favorite_heart_3d.png';
import onboardingPhotoAttractions from '../assets/images/onboarding_photo_attractions.jpg';
import onboardingPhotoRestaurants from '../assets/images/onboarding_photo_restaurants.jpg';
import onboardingPhotoCafes from '../assets/images/onboarding_photo_cafes.jpg';
import onboardingPhotoHotels from '../assets/images/onboarding_photo_hotels.jpg';
import onboardingPhotoNature from '../assets/images/onboarding_photo_nature_1795984748182.jpg';
import onboardingPhotoShopping from '../assets/images/onboarding_photo_shopping_1795984748172.jpg';
import onboardingPhotoRomantic from '../assets/images/onboarding_photo_romantic_1795984750579.jpg';

export interface TravelerOnboardingPreferences {
  campos_relationship: string;
  next_trip_timing: string;
  next_trip_date: string;
  interest_categories: string[];
  travel_company: string;
  location_preference: string;
  location_permission_granted?: number;
  onboarding_step?: number;
  onboarding_completed?: number;
}

export const CAMPOS_RELATIONSHIP_OPTIONS = [
  {
    id: 'planning',
    value: 'Pretendo visitar em breve.',
    label: 'Pretendo visitar em breve.',
    subtitle: 'Estou planejando minha próxima viagem',
    icon: Calendar,
  },
  {
    id: 'visiting',
    value: 'Estou visitando a cidade.',
    label: 'Estou visitando a cidade.',
    subtitle: 'Já estou em Campos do Jordão aproveitando a serra',
    icon: MapPin,
  },
  {
    id: 'exploring',
    value: 'Estou apenas explorando.',
    label: 'Estou apenas explorando.',
    subtitle: 'Quero conhecer os roteiros e lugares do Monvian',
    icon: Compass,
  },
  {
    id: 'resident',
    value: 'Moro em Campos do Jordão.',
    label: 'Moro em Campos do Jordão.',
    subtitle: 'Vivo na cidade e busco novas experiências locais',
    icon: Home,
  },
] as const;

export const NEXT_TRIP_TIMING_OPTIONS = [
  {
    id: 'today',
    value: 'Hoje.',
    label: 'Hoje.',
    subtitle: 'Quero aproveitar experiências ainda hoje',
    icon: Sparkles,
  },
  {
    id: 'next_days',
    value: 'Nos próximos dias.',
    label: 'Nos próximos dias.',
    subtitle: 'Minha viagem acontece ainda esta semana',
    icon: Clock,
  },
  {
    id: 'next_weeks',
    value: 'Nas próximas semanas.',
    label: 'Nas próximas semanas.',
    subtitle: 'Estou organizando meu roteiro com antecedência',
    icon: CalendarDays,
  },
  {
    id: 'no_date',
    value: 'Ainda não tenho uma data.',
    label: 'Ainda não tenho uma data.',
    subtitle: 'Estou pesquisando ideias para quando decidir ir',
    icon: HelpCircle,
  },
] as const;

export const INTEREST_CATEGORY_OPTIONS = [
  {
    id: 'attractions',
    value: 'Atrações turísticas.',
    label: 'Atrações turísticas.',
    displayLines: ['Atrações', 'turísticas.'],
    icon: Camera,
    icon3d: foldedMapPin3d,
    photo: onboardingPhotoAttractions,
    photoPosition: 'center 38%',
  },
  {
    id: 'restaurants',
    value: 'Restaurantes e gastronomia.',
    label: 'Restaurantes e gastronomia.',
    displayLines: ['Restaurantes e', 'gastronomia.'],
    icon: UtensilsCrossed,
    icon3d: onboardingIconRestaurants3d,
    photo: onboardingPhotoRestaurants,
    photoPosition: 'center 52%',
  },
  {
    id: 'cafes',
    value: 'Cafés e cafeterias.',
    label: 'Cafés e cafeterias.',
    displayLines: ['Cafés e', 'cafeterias.'],
    icon: Coffee,
    icon3d: '/cafe.png',
    photo: onboardingPhotoCafes,
    photoPosition: 'center 42%',
  },
  {
    id: 'hotels',
    value: 'Hotéis e hospedagens.',
    label: 'Hotéis e hospedagens.',
    displayLines: ['Hotéis e', 'hospedagens.'],
    icon: Building2,
    icon3d: onboardingIconHotels3d,
    photo: onboardingPhotoHotels,
    photoPosition: 'center 50%',
  },
  {
    id: 'nature',
    value: 'Natureza e paisagens.',
    label: 'Natureza e paisagens.',
    displayLines: ['Natureza e', 'paisagens.'],
    icon: Trees,
    icon3d: onboardingIconNature3d,
    photo: onboardingPhotoNature,
    photoPosition: 'center 48%',
  },
  {
    id: 'shopping',
    value: 'Compras e lojas.',
    label: 'Compras e lojas.',
    displayLines: ['Compras e lojas.'],
    icon: ShoppingBag,
    icon3d: onboardingIconShopping3d,
    photo: onboardingPhotoShopping,
    photoPosition: 'center 55%',
  },
  {
    id: 'romantic',
    value: 'Experiências românticas.',
    label: 'Experiências românticas.',
    displayLines: ['Experiências', 'românticas.'],
    icon: Heart,
    icon3d: favoriteHeart3d,
    photo: onboardingPhotoRomantic,
    photoPosition: 'center 36%',
  },
] as const;

export const TRAVEL_COMPANY_OPTIONS = [
  {
    id: 'solo',
    value: 'Viajo sozinho.',
    label: 'Viajo sozinho.',
    subtitle: 'Experiências no meu próprio ritmo',
    icon: User,
  },
  {
    id: 'couple',
    value: 'A dois.',
    label: 'A dois.',
    subtitle: 'Momentos especiais em casal',
    icon: Heart,
  },
  {
    id: 'friends',
    value: 'Com amigos.',
    label: 'Com amigos.',
    subtitle: 'Gastronomia, passeios e diversão em grupo',
    icon: Users,
  },
  {
    id: 'family',
    value: 'Com minha família.',
    label: 'Com minha família.',
    subtitle: 'Roteiros acolhedores para todos',
    icon: Home,
  },
  {
    id: 'kids',
    value: 'Com crianças.',
    label: 'Com crianças.',
    subtitle: 'Parques, natureza e atrações para os pequenos',
    icon: Baby,
  },
] as const;

interface OnboardingFlowProps {
  user?: any;
  theme?: 'dark' | 'light';
  initialStep?: number;
  mode?: 'post-auth' | 'pre-register';
  initialPreferences?: Partial<TravelerOnboardingPreferences> | null;
  onExitBack?: () => void;
  onComplete: (updatedUser?: any, preferences?: TravelerOnboardingPreferences) => void;
}

const TOTAL_STEPS = 3;

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const WEEKDAYS_PT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function triggerSubtleHaptic() {
  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(10);
    }
  } catch {}
}

function toIsoDateString(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function parseIsoDateParts(iso: string): { year: number; monthIndex: number; day: number } | null {
  if (!iso || typeof iso !== 'string') return null;
  const parts = iso.trim().split('-');
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const monthIndex = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || !Number.isFinite(day)) {
    return null;
  }
  return { year, monthIndex, day };
}

function formatTripPeriodSummary(startIso: string, endIso: string): string {
  const s = parseIsoDateParts(startIso);
  if (!s) return '';
  const e = parseIsoDateParts(endIso);
  if (!e || startIso === endIso) {
    return `${s.day} de ${MONTH_NAMES_PT[s.monthIndex]}`;
  }
  if (s.monthIndex === e.monthIndex && s.year === e.year) {
    return `${s.day} a ${e.day} de ${MONTH_NAMES_PT[s.monthIndex]}`;
  }
  return `${s.day} de ${MONTH_NAMES_PT[s.monthIndex].slice(0, 3)} a ${e.day} de ${MONTH_NAMES_PT[e.monthIndex]}`;
}



export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  user,
  theme = 'light',
  initialStep = 1,
  mode = 'post-auth',
  initialPreferences = null,
  onExitBack,
  onComplete,
}) => {
  const isPreRegister = mode === 'pre-register';
  const isDark = theme === 'dark';
  const prefersReducedMotion = Boolean(useReducedMotion());

  const [step, setStep] = useState<number>(() => {
    const start = Number(initialStep || user?.onboarding_step || 1);
    return Math.max(1, Math.min(TOTAL_STEPS, start));
  });
  const [direction, setDirection] = useState<1 | -1>(1);

  // Step 1: Relação com Campos do Jordão
  const [camposRelationship, setCamposRelationship] = useState<string>(
    () =>
      initialPreferences?.campos_relationship ||
      user?.campos_relationship ||
      'Estou visitando a cidade.'
  );

  // Step 2: Data da viagem (Calendário funcional com data de chegada e partida)
  const initialDateRange = useMemo(() => {
    const raw = String(initialPreferences?.next_trip_date || user?.next_trip_date || '').trim();
    if (raw.includes('..')) {
      const [s, e] = raw.split('..');
      return { start: s || '', end: e || s || '' };
    }
    if (raw) {
      return { start: raw, end: raw };
    }
    return { start: '', end: '' };
  }, [initialPreferences?.next_trip_date, user?.next_trip_date]);

  const [arrivalDate, setArrivalDate] = useState<string>(initialDateRange.start);
  const [departureDate, setDepartureDate] = useState<string>(initialDateRange.end);
  const [hasNoDefinedDate, setHasNoDefinedDate] = useState<boolean>(
    () =>
      (initialPreferences?.next_trip_timing || user?.next_trip_timing) ===
      'Ainda não tenho uma data.'
  );

  const [calendarMonth, setCalendarMonth] = useState<{ year: number; monthIndex: number }>(() => {
    const parsed = parseIsoDateParts(initialDateRange.start);
    if (parsed) {
      return { year: parsed.year, monthIndex: parsed.monthIndex };
    }
    const now = new Date();
    return { year: now.getFullYear(), monthIndex: now.getMonth() };
  });

  // Step 3: Preferências (7 categorias)
  const [interestCategories, setInterestCategories] = useState<string[]>(() =>
    Array.isArray(initialPreferences?.interest_categories)
      ? initialPreferences.interest_categories
      : Array.isArray(user?.interest_categories)
        ? user.interest_categories
        : []
  );

  // Preserve travel_company if already set or edited in profile
  const [travelCompany, setTravelCompany] = useState<string>(
    () => initialPreferences?.travel_company || user?.travel_company || ''
  );

  // Preserve existing location_preference if already stored on user profile
  const [locationPreference, setLocationPreference] = useState<string>(
    () => initialPreferences?.location_preference || user?.location_preference || ''
  );
  const [isCompleting, setIsCompleting] = useState<boolean>(false);

  const cleanEmail = String(user?.email || user?.whatsapp || '')
    .trim()
    .toLowerCase();

  // Load any saved partial onboarding answers on mount (post-auth accounts only)
  useEffect(() => {
    if (isPreRegister) return;
    let isMounted = true;
    const token = localStorage.getItem('monvian_token');
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cleanEmail) headers['x-user-email'] = cleanEmail;

    fetch(`/api/user/onboarding?email=${encodeURIComponent(cleanEmail)}`, {
      headers,
      credentials: 'include',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data?.preferences) return;
        const p = data.preferences;
        if (p.campos_relationship) setCamposRelationship(p.campos_relationship);
        if (p.next_trip_date) {
          const rawDate = String(p.next_trip_date);
          if (rawDate.includes('..')) {
            const [s, e] = rawDate.split('..');
            setArrivalDate(s || '');
            setDepartureDate(e || s || '');
            const parsed = parseIsoDateParts(s);
            if (parsed) {
              setCalendarMonth({ year: parsed.year, monthIndex: parsed.monthIndex });
            }
          } else {
            setArrivalDate(rawDate);
            setDepartureDate(rawDate);
            const parsed = parseIsoDateParts(rawDate);
            if (parsed) {
              setCalendarMonth({ year: parsed.year, monthIndex: parsed.monthIndex });
            }
          }
        }
        if (p.next_trip_timing === 'Ainda não tenho uma data.') {
          setHasNoDefinedDate(true);
        }
        if (Array.isArray(p.interest_categories) && p.interest_categories.length > 0) {
          setInterestCategories(p.interest_categories);
        }
        if (p.travel_company) setTravelCompany(p.travel_company);
        if (p.location_preference) setLocationPreference(p.location_preference);
        if (
          typeof p.onboarding_step === 'number' &&
          p.onboarding_step >= 1 &&
          p.onboarding_completed === 0
        ) {
          setStep(Math.min(TOTAL_STEPS, p.onboarding_step));
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [cleanEmail, isPreRegister]);

  const buildTripDateValues = useCallback(() => {
    if (hasNoDefinedDate || !arrivalDate) {
      return {
        next_trip_timing: 'Ainda não tenho uma data.',
        next_trip_date: '',
      };
    }
    const end = departureDate || arrivalDate;
    const summary = formatTripPeriodSummary(arrivalDate, end);
    return {
      next_trip_timing: summary,
      next_trip_date: arrivalDate === end ? arrivalDate : `${arrivalDate}..${end}`,
    };
  }, [hasNoDefinedDate, arrivalDate, departureDate]);

  const persistStepToBackend = useCallback(
    async (
      nextStepNumber: number,
      overrides?: Partial<TravelerOnboardingPreferences>,
      markComplete: boolean = false
    ) => {
      const tripValues = buildTripDateValues();
      const payload: TravelerOnboardingPreferences & { email?: string } = {
        email: cleanEmail,
        campos_relationship:
          overrides?.campos_relationship !== undefined
            ? overrides.campos_relationship
            : camposRelationship,
        next_trip_timing:
          overrides?.next_trip_timing !== undefined
            ? overrides.next_trip_timing
            : tripValues.next_trip_timing,
        next_trip_date:
          overrides?.next_trip_date !== undefined
            ? overrides.next_trip_date
            : tripValues.next_trip_date,
        interest_categories:
          overrides?.interest_categories !== undefined
            ? overrides.interest_categories
            : interestCategories,
        travel_company:
          overrides?.travel_company !== undefined
            ? overrides.travel_company
            : travelCompany,
        location_preference:
          overrides?.location_preference !== undefined
            ? overrides.location_preference
            : locationPreference,
        location_permission_granted:
          overrides?.location_permission_granted !== undefined
            ? overrides.location_permission_granted
            : (overrides?.location_preference || locationPreference) === 'granted'
              ? 1
              : Number(user?.location_permission_granted || 0),
        onboarding_step: Math.min(TOTAL_STEPS, Math.max(1, nextStepNumber)),
        onboarding_completed: markComplete ? 1 : 0,
      };

      try {
        if (cleanEmail) {
          localStorage.setItem(
            `monvian_onboarding_prefs_${cleanEmail}`,
            JSON.stringify(payload)
          );
        }
        const savedUserRaw = localStorage.getItem('monvian_user');
        if (savedUserRaw) {
          const parsed = JSON.parse(savedUserRaw);
          const merged = { ...parsed, ...payload };
          localStorage.setItem('monvian_user', JSON.stringify(merged));
        }
      } catch {}

      const firestorePromise = cleanEmail
        ? persistUserOnboardingToFirestore({
            user_id: user?.id ? String(user.id) : '',
            user_email: cleanEmail,
            ...payload,
          }).catch(() => null)
        : Promise.resolve(null);

      const token = localStorage.getItem('monvian_token');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (cleanEmail) headers['x-user-email'] = cleanEmail;

      const endpoint = markComplete
        ? '/api/user/onboarding/complete'
        : '/api/user/onboarding/step';

      try {
        const backendPromise = fetch(endpoint, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify(payload),
        }).then(async (res) => (res.ok ? await res.json() : null));

        if (markComplete) {
          const [, backendResult] = await Promise.all([firestorePromise, backendPromise]);
          return backendResult;
        }
        return await backendPromise;
      } catch {}
      return null;
    },
    [
      cleanEmail,
      camposRelationship,
      buildTripDateValues,
      interestCategories,
      travelCompany,
      locationPreference,
      user?.id,
      user?.location_permission_granted,
    ]
  );

  const goToStep = useCallback(
    (targetStep: number, overrides?: Partial<TravelerOnboardingPreferences>) => {
      triggerSubtleHaptic();
      setDirection(targetStep >= step ? 1 : -1);
      setStep(targetStep);
      if (!isPreRegister) {
        void persistStepToBackend(targetStep, overrides, false);
      }
    },
    [step, persistStepToBackend, isPreRegister]
  );

  const handleBack = useCallback(() => {
    if (step <= 1) {
      if (onExitBack) {
        triggerSubtleHaptic();
        onExitBack();
      }
      return;
    }
    triggerSubtleHaptic();
    const prev = step - 1;
    setDirection(-1);
    setStep(prev);
  }, [step, onExitBack]);

  // Complete the 3-step onboarding (in pre-register mode, hands collected answers to AuthScreen to create the account!)
  const handleCompleteOnboarding = useCallback(async () => {
    if (isCompleting) return;
    triggerSubtleHaptic();

    const tripValues = buildTripDateValues();
    const preservedLocPref = locationPreference || 'skipped';
    const preservedLocGranted =
      preservedLocPref === 'granted' ? 1 : Number(user?.location_permission_granted || 0);

    const finalPreferences: TravelerOnboardingPreferences = {
      campos_relationship: camposRelationship,
      next_trip_timing: tripValues.next_trip_timing,
      next_trip_date: tripValues.next_trip_date,
      interest_categories: interestCategories,
      travel_company: travelCompany,
      location_preference: preservedLocPref,
      location_permission_granted: preservedLocGranted,
      onboarding_step: TOTAL_STEPS,
      onboarding_completed: 1,
    };

    if (isPreRegister) {
      onComplete(undefined, finalPreferences);
      return;
    }

    setIsCompleting(true);
    try {
      const result = await persistStepToBackend(TOTAL_STEPS, finalPreferences, true);
      const updatedUser = result?.user || {
        ...(user || {}),
        ...finalPreferences,
        onboarding_completed: 1,
      };

      onComplete(updatedUser, finalPreferences);
    } finally {
      setIsCompleting(false);
    }
  }, [
    isCompleting,
    isPreRegister,
    buildTripDateValues,
    locationPreference,
    camposRelationship,
    interestCategories,
    travelCompany,
    persistStepToBackend,
    user,
    onComplete,
  ]);

  // Calendar grid helper for Step 2
  const calendarCells = useMemo(() => {
    const { year, monthIndex } = calendarMonth;
    const firstDayOfMonth = new Date(year, monthIndex, 1);
    // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
    const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

    const cells: Array<{ day: number | null; iso: string }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ day: null, iso: `empty-${i}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        iso: toIsoDateString(year, monthIndex, d),
      });
    }
    return cells;
  }, [calendarMonth]);

  const handleSelectCalendarDay = (iso: string) => {
    triggerSubtleHaptic();
    setHasNoDefinedDate(false);

    if (!arrivalDate || (arrivalDate && departureDate && arrivalDate !== departureDate)) {
      setArrivalDate(iso);
      setDepartureDate(iso);
      return;
    }

    if (iso < arrivalDate) {
      setArrivalDate(iso);
      setDepartureDate(arrivalDate);
    } else {
      setDepartureDate(iso);
    }
  };

  const handlePrevMonth = () => {
    triggerSubtleHaptic();
    setCalendarMonth((prev) => {
      if (prev.monthIndex === 0) {
        return { year: prev.year - 1, monthIndex: 11 };
      }
      return { year: prev.year, monthIndex: prev.monthIndex - 1 };
    });
  };

  const handleNextMonth = () => {
    triggerSubtleHaptic();
    setCalendarMonth((prev) => {
      if (prev.monthIndex === 11) {
        return { year: prev.year + 1, monthIndex: 0 };
      }
      return { year: prev.year, monthIndex: prev.monthIndex + 1 };
    });
  };

  const handleToggleInterest = (val: string) => {
    triggerSubtleHaptic();
    setInterestCategories((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val]
    );
  };

  const slideVariants = {
    enter: (dir: number) =>
      prefersReducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: dir > 0 ? 32 : -32, scale: 0.96, filter: 'blur(6px)' },
    center: {
      opacity: 1,
      x: 0,
      scale: 1,
      filter: 'blur(0px)',
    },
    exit: (dir: number) =>
      prefersReducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: dir > 0 ? -32 : 32, scale: 0.96, filter: 'blur(6px)' },
  };

  const tripSummaryLabel = useMemo(() => {
    if (hasNoDefinedDate || !arrivalDate) return '';
    return formatTripPeriodSummary(arrivalDate, departureDate || arrivalDate);
  }, [hasNoDefinedDate, arrivalDate, departureDate]);

  const isStep3Light = step === 3;
  const effectiveDark = isStep3Light ? false : isDark;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98, filter: 'blur(4px)' }}
      animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
      exit={{ opacity: 0, scale: 0.98, filter: 'blur(4px)' }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      className={`fixed inset-0 z-[260] w-full flex flex-col select-none overflow-hidden ${
        effectiveDark ? 'bg-[#000000] text-[#FFFFFF]' : 'bg-[#FFFFFF] text-[#080808]'
      }`}
      style={{
        height: 'var(--app-height, 100dvh)',
        minHeight: 'var(--app-height, 100dvh)',
        backgroundColor: effectiveDark ? '#000000' : '#FFFFFF',
        fontFamily:
          "'SF Pro Display', 'SF Pro Text', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* Top Bar: Back Button + 3 Horizontal Progress Dots */}
      <header
        className={`sticky top-0 z-50 w-full max-w-md mx-auto shrink-0 flex items-center justify-between ${
          isStep3Light ? 'px-5' : 'px-6'
        }`}
        style={{
          paddingTop: isStep3Light
            ? 'max(calc(env(safe-area-inset-top, 0px) + 10px), 18px)'
            : 'max(calc(env(safe-area-inset-top, 0px) + 14px), 24px)',
          paddingBottom: isStep3Light ? '8px' : '12px',
          backgroundColor: effectiveDark
            ? 'rgba(0, 0, 0, 0.78)'
            : isStep3Light
              ? 'rgba(255, 255, 255, 0.94)'
              : 'rgba(255, 255, 255, 0.82)',
        }}
      >
        <div className="w-11 h-11 flex items-center justify-start">
          {step > 1 || Boolean(onExitBack) ? (
            <button
              type="button"
              onClick={handleBack}
              aria-label="Voltar para a etapa anterior"
              className={
                isStep3Light
                  ? '-ml-2 w-11 h-11 rounded-full flex items-center justify-center text-[#0A0A0A] hover:bg-black/[0.04] active:scale-95 transition-all cursor-pointer'
                  : `w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer border ${
                      effectiveDark
                        ? 'bg-[#1C1C1E] border-white/10 text-white hover:bg-[#2C2C2E]'
                        : 'bg-[#F7F7F9] border-black/[0.06] text-[#080808] shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:bg-[#EFEFF2]'
                    }`
              }
            >
              <ChevronLeft className={isStep3Light ? 'w-[26px] h-[26px] stroke-[2.2]' : 'w-5 h-5 stroke-[2.2]'} />
            </button>
          ) : (
            <div className="w-11 h-11" />
          )}
        </div>

        {/* 3 Bolinhas Alinhadas Horizontalmente (Etapa atual em preto, outras em cinza-claro) */}
        <div
          className={`flex items-center justify-center ${isStep3Light ? 'gap-3.5' : 'gap-3'}`}
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={TOTAL_STEPS}
          aria-label={`Etapa ${step} de ${TOTAL_STEPS}`}
        >
          {[1, 2, 3].map((dotIdx) => {
            const isCurrent = dotIdx === step;
            return (
              <motion.span
                key={dotIdx}
                layout
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                className={`block ${isStep3Light ? 'w-[11px] h-[11px]' : 'w-3 h-3'} rounded-full transition-colors duration-300 ${
                  isCurrent
                    ? effectiveDark
                      ? 'bg-[#FFFFFF]'
                      : 'bg-[#0A0A0A]'
                    : effectiveDark
                      ? 'bg-[#2C2C2E]'
                      : isStep3Light
                        ? 'bg-[#D8D8DD]'
                        : 'bg-[#E2E2E7]'
                }`}
              />
            );
          })}
        </div>

        <div className="w-11 h-11" />
      </header>

      {/* Main Step Viewport */}
      <div
        className={`flex-1 w-full max-w-md mx-auto overflow-y-auto scrollbar-none flex flex-col justify-between ${
          isStep3Light ? 'px-5 pt-1' : 'px-6 py-4'
        }`}
        style={{
          paddingBottom: isStep3Light
            ? 'calc(max(16px, env(safe-area-inset-bottom, 0px)) + 16px)'
            : 'calc(max(24px, env(safe-area-inset-bottom, 0px)) + 28px)',
          backgroundColor: effectiveDark ? '#000000' : '#FFFFFF',
        }}
      >
        <AnimatePresence mode="wait" custom={direction}>
          {/* ============================================================== */}
          {/* TELA 1 — RELAÇÃO COM CAMPOS DO JORDÃO                          */}
          {/* ============================================================== */}
          {step === 1 && (
            <motion.div
              key="onboarding-step-1"
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="flex-1 flex flex-col justify-between gap-6"
            >
              <div className="space-y-6">
                <div className="space-y-2.5 pt-2">
                  <h1 className="text-[29px] sm:text-[32px] font-bold tracking-[-0.03em] leading-[1.12]">
                    Qual é a sua relação com Campos do Jordão?
                  </h1>
                  <p
                    className={`text-[15.5px] leading-[1.42] font-normal ${
                      isDark ? 'text-[#8E8E93]' : 'text-[#6E6E73]'
                    }`}
                  >
                    Queremos conhecer você para tornar sua experiência ainda melhor.
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  {CAMPOS_RELATIONSHIP_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    const isSelected = camposRelationship === option.value;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => {
                          setCamposRelationship(option.value);
                          goToStep(2, { campos_relationship: option.value });
                        }}
                        className={`w-full p-4 sm:p-4.5 rounded-[28px] border text-left transition-all duration-200 active:scale-[0.985] cursor-pointer flex items-center justify-between gap-3.5 ${
                          isDark
                            ? isSelected
                              ? 'bg-[#1C1C1E] border-white/25 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.65)]'
                              : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E]'
                            : isSelected
                              ? 'bg-[#F9F9FB] border-black/[0.09] shadow-[0_10px_26px_-10px_rgba(0,0,0,0.08)]'
                              : 'bg-[#FBFBFD] border-black/[0.06] shadow-[0_6px_20px_-10px_rgba(0,0,0,0.05)] hover:bg-[#F5F5F8]'
                        }`}
                      >
                        <div className="flex items-center gap-4 min-w-0">
                          {/* Tactile 3D-Depth Squircle Icon Badge */}
                          <div
                            className={`w-[58px] h-[58px] rounded-[20px] flex items-center justify-center shrink-0 border ${
                              isDark
                                ? 'bg-gradient-to-b from-[#2C2C2E] to-[#1C1C1E] border-white/10 shadow-[0_6px_14px_rgba(0,0,0,0.45)]'
                                : 'bg-gradient-to-b from-[#FFFFFF] to-[#EFEFF4] border-white shadow-[0_6px_14px_rgba(0,0,0,0.07),inset_0_1px_1px_rgba(255,255,255,0.95)]'
                            }`}
                          >
                            <Icon
                              className="w-[26px] h-[26px] stroke-[2.2]"
                              style={{
                                filter: isDark
                                  ? 'drop-shadow(0 2px 3px rgba(0,0,0,0.5))'
                                  : 'drop-shadow(0 2px 3px rgba(0,0,0,0.16))',
                              }}
                            />
                          </div>

                          <div className="min-w-0">
                            <p className="text-[16.5px] font-bold tracking-[-0.02em] leading-snug">
                              {option.label}
                            </p>
                            <p
                              className={`text-[13.5px] mt-0.5 leading-snug ${
                                isDark ? 'text-[#8E8E93]' : 'text-[#6E6E73]'
                              }`}
                            >
                              {option.subtitle}
                            </p>
                          </div>
                        </div>

                        {/* Animated iOS Radio Circle */}
                        <div
                          className={`w-[25px] h-[25px] rounded-full flex items-center justify-center shrink-0 transition-all ${
                            isSelected
                              ? isDark
                                ? 'border-[2px] border-[#FFFFFF]'
                                : 'border-[2px] border-[#080808]'
                              : isDark
                                ? 'border-[1.6px] border-white/20'
                                : 'border-[1.6px] border-[#D1D1D6]'
                          }`}
                        >
                          {isSelected && (
                            <motion.span
                              initial={{ scale: 0.4, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className={`w-[13px] h-[13px] rounded-full ${
                                isDark ? 'bg-[#FFFFFF]' : 'bg-[#080808]'
                              }`}
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TELA 2 — DATA DA VIAGEM (CALENDÁRIO INTERATIVO DE PERÍODO)     */}
          {/* ============================================================== */}
          {step === 2 && (
            <motion.div
              key="onboarding-step-2"
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="flex-1 flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                <div className="space-y-1.5 pt-1">
                  <h1 className="text-[28px] sm:text-[31px] font-bold tracking-[-0.03em] leading-[1.12]">
                    Quando será sua próxima experiência em Campos?
                  </h1>
                  <p
                    className={`text-[15.5px] leading-snug font-normal ${
                      isDark ? 'text-[#8E8E93]' : 'text-[#6E6E73]'
                    }`}
                  >
                    Escolha o período da sua viagem.
                  </p>
                </div>

                {/* Interactive Calendar Card */}
                <div
                  className={`rounded-[30px] p-5 border ${
                    isDark
                      ? 'bg-[#1C1C1E] border-white/10 shadow-[0_12px_30px_-10px_rgba(0,0,0,0.65)]'
                      : 'bg-[#FBFBFD] border-black/[0.05] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.07)]'
                  }`}
                >
                  {/* Month Navigation Header */}
                  <div className="flex items-center justify-between mb-4 px-1">
                    <button
                      type="button"
                      onClick={handlePrevMonth}
                      aria-label="Mês anterior"
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-70 active:scale-95 cursor-pointer ${
                        isDark ? 'text-white' : 'text-[#080808]'
                      }`}
                    >
                      <ChevronLeft className="w-5 h-5 stroke-[2.2]" />
                    </button>

                    <span className="text-[16.5px] font-bold tracking-[-0.02em]">
                      {MONTH_NAMES_PT[calendarMonth.monthIndex]} de {calendarMonth.year}
                    </span>

                    <button
                      type="button"
                      onClick={handleNextMonth}
                      aria-label="Próximo mês"
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-70 active:scale-95 cursor-pointer ${
                        isDark ? 'text-white' : 'text-[#080808]'
                      }`}
                    >
                      <ChevronRight className="w-5 h-5 stroke-[2.2]" />
                    </button>
                  </div>

                  {/* Weekday Labels */}
                  <div className="grid grid-cols-7 text-center mb-2">
                    {WEEKDAYS_PT.map((wd) => (
                      <span
                        key={wd}
                        className={`text-[12.5px] font-medium py-1 ${
                          isDark ? 'text-[#8E8E93]' : 'text-[#8E8E93]'
                        }`}
                      >
                        {wd}
                      </span>
                    ))}
                  </div>

                  {/* Days Grid with Continuous Period Highlight */}
                  <div className="grid grid-cols-7 gap-y-1.5 text-center">
                    {calendarCells.map((cell, idx) => {
                      if (!cell.day) {
                        return <div key={cell.iso} className="h-[40px]" />;
                      }

                      const effectiveEnd = departureDate || arrivalDate;
                      const isRangeActive =
                        !hasNoDefinedDate && Boolean(arrivalDate);
                      const isStart = isRangeActive && cell.iso === arrivalDate;
                      const isEnd = isRangeActive && cell.iso === effectiveEnd;
                      const isInRange =
                        isRangeActive &&
                        cell.iso >= arrivalDate &&
                        cell.iso <= effectiveEnd;
                      const isSingleDay = isStart && isEnd;

                      const colIndex = idx % 7;
                      const isRowStart = colIndex === 0;
                      const isRowEnd = colIndex === 6;

                      const roundLeft = isStart || (isInRange && isRowStart);
                      const roundRight = isEnd || (isInRange && isRowEnd);

                      return (
                        <div
                          key={cell.iso}
                          className="relative h-[40px] flex items-center justify-center"
                        >
                          {/* Continuous Pill Track across Selected Period */}
                          {isInRange && (
                            <div
                              className={`absolute inset-y-[2px] inset-x-0 ${
                                isDark ? 'bg-[#FFFFFF]' : 'bg-[#111113]'
                              } ${
                                isSingleDay
                                  ? 'rounded-full mx-auto w-[38px]'
                                  : `${roundLeft ? 'rounded-l-full left-[2px]' : ''} ${
                                      roundRight ? 'rounded-r-full right-[2px]' : ''
                                    }`
                              }`}
                            />
                          )}

                          <button
                            type="button"
                            onClick={() => handleSelectCalendarDay(cell.iso)}
                            className={`relative z-10 w-[36px] h-[36px] rounded-full text-[15px] font-semibold tracking-[-0.01em] flex items-center justify-center transition-transform active:scale-90 cursor-pointer ${
                              isInRange
                                ? isDark
                                  ? 'text-[#080808] font-bold'
                                  : 'text-[#FFFFFF] font-bold'
                                : isDark
                                  ? 'text-[#FFFFFF] hover:bg-white/10'
                                  : 'text-[#080808] hover:bg-black/[0.05]'
                            }`}
                          >
                            {cell.day}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Trip Summary Card (Matches Image 3) */}
                {tripSummaryLabel && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`rounded-[24px] p-3.5 px-4 border flex items-center justify-between gap-3 ${
                      isDark
                        ? 'bg-[#1C1C1E] border-white/10'
                        : 'bg-[#FBFBFD] border-black/[0.06] shadow-[0_6px_18px_-8px_rgba(0,0,0,0.05)]'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-[50px] h-[50px] rounded-[16px] flex items-center justify-center shrink-0 border ${
                          isDark
                            ? 'bg-gradient-to-b from-[#2C2C2E] to-[#1C1C1E] border-white/10'
                            : 'bg-gradient-to-b from-[#FFFFFF] to-[#EFEFF4] border-white shadow-[0_4px_10px_rgba(0,0,0,0.07)]'
                        }`}
                      >
                        <Calendar className="w-[23px] h-[23px] stroke-[2.1]" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[14.5px] font-bold tracking-[-0.01em]">
                          Sua viagem:
                        </p>
                        <p className="text-[15.5px] font-bold tracking-[-0.02em] truncate">
                          {tripSummaryLabel}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        triggerSubtleHaptic();
                        setArrivalDate('');
                        setDepartureDate('');
                      }}
                      aria-label="Editar datas da viagem"
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-white/10 text-white hover:bg-white/15'
                          : 'bg-[#F2F2F6] text-[#080808] hover:bg-[#E6E6EC]'
                      }`}
                    >
                      <Pencil className="w-4 h-4 stroke-[2.1]" />
                    </button>
                  </motion.div>
                )}
              </div>

              {/* Bottom Action Buttons: "Ainda não tenho uma data" + "Próximo >" */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerSubtleHaptic();
                    setHasNoDefinedDate(true);
                    setArrivalDate('');
                    setDepartureDate('');
                    goToStep(3, {
                      next_trip_timing: 'Ainda não tenho uma data.',
                      next_trip_date: '',
                    });
                  }}
                  className={`w-full h-[52px] rounded-full font-semibold text-[15.5px] tracking-[-0.01em] transition-all active:scale-[0.985] cursor-pointer border ${
                    hasNoDefinedDate
                      ? isDark
                        ? 'bg-white/15 border-white/30 text-white'
                        : 'bg-[#EFEFF4] border-black/15 text-[#080808]'
                      : isDark
                        ? 'bg-[#1C1C1E] border-white/10 text-white hover:bg-[#252528]'
                        : 'bg-[#F9F9FB] border-black/[0.07] text-[#080808] hover:bg-[#F2F2F6]'
                  }`}
                >
                  Ainda não tenho uma data
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const tripVals = buildTripDateValues();
                    goToStep(3, tripVals);
                  }}
                  className={`w-full h-[56px] rounded-full font-semibold text-[16.5px] tracking-[-0.015em] flex items-center justify-center gap-2 transition-all active:scale-[0.985] cursor-pointer ${
                    isDark
                      ? 'bg-[#FFFFFF] text-[#080808] hover:bg-zinc-200'
                      : 'bg-[#080808] text-[#FFFFFF] hover:bg-zinc-900'
                  }`}
                >
                  <span>Próximo</span>
                  <ChevronRight className="w-5 h-5 stroke-[2.4]" />
                </button>
              </div>
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TELA 3 — PREFERÊNCIAS (BARRAS HORIZONTAIS COM ÍCONES 3D E FOTOS) */}
          {/* ============================================================== */}
          {step === 3 && (
            <motion.div
              key="onboarding-step-3"
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="flex-1 flex flex-col justify-between gap-4 [@media(max-height:780px)]:gap-3"
            >
              <div className="flex flex-col">
                <div className="space-y-1.5 pb-4 [@media(max-height:780px)]:pb-3">
                  <h1 className="text-[31px] sm:text-[34px] [@media(max-height:780px)]:text-[28px] font-bold tracking-[-0.032em] leading-[1.08] text-[#0A0A0A]">
                    O que você gosta de
                    <br />
                    descobrir?
                  </h1>
                  <p className="text-[15.5px] sm:text-[16.5px] [@media(max-height:780px)]:text-[14.5px] leading-snug font-medium text-[#6E6E73]">
                    Selecione suas experiências favoritas.
                  </p>
                </div>

                {/* 7 Full-Width Rounded Horizontal Category Bars */}
                <div className="flex flex-col gap-[10px] sm:gap-[11px] [@media(max-height:780px)]:gap-[8px]">
                  {INTEREST_CATEGORY_OPTIONS.map((item) => {
                    const isSelected = interestCategories.includes(item.value);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleToggleInterest(item.value)}
                        className={`group relative w-full h-[66px] sm:h-[72px] [@media(max-height:780px)]:h-[58px] rounded-[24px] sm:rounded-[26px] overflow-hidden text-left bg-[#FFFFFF] border transition-all duration-200 active:scale-[0.985] cursor-pointer ${
                          isSelected
                            ? 'border-[#111111]/30 ring-1 ring-[#111111]/10 shadow-[0_8px_22px_rgba(15,23,42,0.10),0_2px_6px_rgba(15,23,42,0.05)]'
                            : 'border-[#ECECF0] shadow-[0_4px_16px_rgba(15,23,42,0.06),0_1px_3px_rgba(15,23,42,0.03)] hover:border-[#DCDCE2]'
                        }`}
                      >
                        {/* Right-side realistic photograph blended seamlessly with a left-to-right white gradient */}
                        <div
                          className="absolute inset-y-0 right-0 w-[63%] overflow-hidden pointer-events-none"
                          aria-hidden="true"
                        >
                          <img
                            src={item.photo}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            style={{ objectPosition: item.photoPosition }}
                          />
                          {/* Smooth white fade from left to right for crisp text legibility */}
                          <div
                            className="absolute inset-0"
                            style={{
                              background:
                                'linear-gradient(90deg, #FFFFFF 0%, #FFFFFF 12%, rgba(255,255,255,0.92) 24%, rgba(255,255,255,0.52) 44%, rgba(255,255,255,0.12) 62%, rgba(255,255,255,0) 76%)',
                            }}
                          />
                          {/* Subtle far-right scrim so the white selection ring stays legible over bright photo areas */}
                          <div
                            className="absolute inset-y-0 right-0 w-[32%]"
                            style={{
                              background:
                                'linear-gradient(270deg, rgba(0,0,0,0.24) 0%, rgba(0,0,0,0.06) 55%, rgba(0,0,0,0) 100%)',
                            }}
                          />
                        </div>

                        {/* Foreground content: Left 3D illustration + bold black title + right circular selector */}
                        <div className="relative z-10 w-full h-full flex items-center justify-between pl-3 sm:pl-3.5 pr-4 gap-3">
                          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                            <img
                              src={item.icon3d}
                              alt=""
                              aria-hidden="true"
                              className="w-[48px] h-[48px] sm:w-[54px] sm:h-[54px] [@media(max-height:780px)]:w-[42px] [@media(max-height:780px)]:h-[42px] shrink-0 object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.10)]"
                            />
                            <span className="text-[14.5px] sm:text-[15.5px] [@media(max-height:780px)]:text-[14px] font-bold tracking-[-0.022em] leading-[1.16] text-[#111111]">
                              {item.displayLines.map((line, idx) => (
                                <React.Fragment key={line}>
                                  {idx > 0 && <br />}
                                  {line}
                                </React.Fragment>
                              ))}
                            </span>
                          </div>

                          {/* Right circular selection control */}
                          <div
                            className={`w-[25px] h-[25px] sm:w-[26px] sm:h-[26px] rounded-full shrink-0 flex items-center justify-center transition-all duration-200 ${
                              isSelected
                                ? 'border-[2px] border-white bg-[#111111] shadow-[0_2px_8px_rgba(0,0,0,0.28)]'
                                : 'border-[2px] border-white/95 bg-black/15 shadow-[0_1px_4px_rgba(0,0,0,0.22)]'
                            }`}
                          >
                            {isSelected && (
                              <motion.span
                                initial={{ scale: 0.45, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                className="flex items-center justify-center"
                              >
                                <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                              </motion.span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 [@media(max-height:780px)]:pt-1">
                <button
                  type="button"
                  disabled={isCompleting}
                  onClick={handleCompleteOnboarding}
                  className="w-full h-[56px] [@media(max-height:780px)]:h-[52px] rounded-full bg-[#111111] hover:bg-[#000000] text-[#FFFFFF] font-semibold text-[17.5px] tracking-[-0.015em] flex items-center justify-center gap-2 shadow-[0_12px_26px_-10px_rgba(0,0,0,0.38)] transition-all active:scale-[0.985] cursor-pointer disabled:opacity-70"
                >
                  {isCompleting ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <span>
                      {interestCategories.length > 0
                        ? `Continuar (${interestCategories.length})`
                        : 'Continuar'}
                    </span>
                  )}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>


    </motion.div>
  );
};

export default OnboardingFlow;
