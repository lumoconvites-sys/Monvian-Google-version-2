export type MapModeType = 'explorar' | 'satelite' | 'escuro' | 'animado' | 'transporte' | 'carro';

export type MapWorkflowMode = 'EXPLORE' | 'SELECT' | 'ITINERARY';

export type SpotCategory = 
  | 'hotels'
  | 'restaurants'
  | 'cafes'
  | 'sweets'
  | 'attractions'
  | 'events'
  | 'pharmacies'
  | 'nature' 
  | 'gastronomy' 
  | 'culture' 
  | 'parks' 
  | 'viewpoint' 
  | 'services';

export interface MapsGroundingPlace {
  title: string;
  uri: string;
  address?: string;
  reviewSnippet?: string;
}

export type SpotPublishStatus = 'draft' | 'published';

export type SpotVisitationStatus =
  | 'open'
  | 'temporarily_closed'
  | 'seasonal'
  | 'by_appointment'
  | 'restricted';

export interface SpotGalleryItem {
  url: string;
  source?: string | null;
  rights?: string | null;
  caption?: string | null;
}

export interface Spot {
  id: string;
  name: string;
  popularName?: string | null;
  shortName?: string;
  tagLabel?: string;
  category: SpotCategory | string;
  categoryLabel?: string;
  lat: number;
  lng: number;
  coordinates?: [number, number];
  image: string | null;
  gallery?: string[];
  galleryMetadata?: SpotGalleryItem[];
  imageSource?: string | null;
  imageRights?: string | null;
  description: string | null;
  shortSummary?: string | null;
  historyContext?: string | null;
  touristTip?: string | null;
  visitorRecommendations?: string | null;
  importantNotes?: string | null;
  rating?: number | null;
  reviewCount?: number;
  hours?: string | null;
  openingDays?: string | null;
  address?: string | null;
  neighborhood?: string | null;
  entryFee?: string | null;
  freeEntryInfo?: string | null;
  parkingInfo?: string | null;
  averageVisitDuration?: string | null;
  priceRange?: string | null;
  popularTimes?: string | null;
  visitorsToday?: number;
  badge?: string;
  highlighted?: boolean;
  availableForItinerary?: boolean;
  durationMinutes?: number;
  tags?: string[];
  price?: string | null;
  mapsUrl?: string | null;
  googleRating?: number;
  googleReviewSnippet?: string;
  lastSyncedMaps?: string;
  website?: string | null;
  phone?: string | null;
  instagram?: string | null;
  accessibilityInfo?: string | null;
  visitationStatus?: SpotVisitationStatus | null;
  infoSource?: string | null;
  lastVerifiedAt?: string | null;
  publishStatus?: SpotPublishStatus;
  catalogVersion?: number;
  isFeatured?: boolean;
  isActive?: boolean;
  is_active?: number | boolean;
  isStar?: boolean;
  is_star?: number | boolean;
  isVerified?: boolean;
  is_verified?: number | boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface WeatherInfo {
  temperature: number;
  condition: string;
  humidity: number;
  windSpeed: number;
  altitude: string;
  thermalSensation: number;
  rainChance: number;
  forecast: {
    day: string;
    temp: number;
    icon: string;
  }[];
}

export interface ChatMessage {
  id: string;
  author: string;
  avatar: string;
  text: string;
  time: string;
  location?: string;
  likes: number;
}

export interface WebSource {
  title: string;
  uri: string;
  sourceName?: string;
  snippet?: string;
}

export interface AIChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  time: string;
  groundingPlaces?: MapsGroundingPlace[];
  sources?: WebSource[];
  isSearchingWeb?: boolean;
  showItineraryCards?: boolean;
  openMapSpot?: {
    id?: string;
    name: string;
    lat: number;
    lng: number;
    category?: string;
    categoryLabel?: string;
  };
}

export interface UserPreferences {
  referral_source?: string;
  travel_frequency?: string;
  travel_style?: string;
  main_interests?: string[];
  preferred_season?: string;
  onboarding_completed_at?: string;
}

export interface User {
  id: number;
  name: string;
  email?: string;
  whatsapp?: string;
  role: 'admin' | 'user' | 'creator';
  is_banned?: number;
  avatar_url?: string;
  visits_count?: number;
  last_access?: string;
  created_at?: string;
  onboarding_completed?: boolean;
  onboarding_step?: number;
  referral_source?: string;
  travel_frequency?: string;
  travel_style?: string;
  main_interests?: string[];
  preferred_season?: string;
  onboarding_completed_at?: string;
  map_tutorial_status?: 'pending' | 'completed' | 'skipped';
  map_tutorial_updated_at?: string;
}

export interface MapVisualIcon {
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

export interface ItineraryCategory {
  id: string;
  name: string;
  icon: string;
  description?: string;
  isActive: boolean;
  sortOrder: number;
}

export type ItineraryStatus = 'published' | 'draft' | 'hidden';

export interface ItineraryStep {
  id: string;
  itineraryId?: string;
  dayId?: string;
  dayNumber?: number;
  spotId: string;
  stepOrder: number;
  suggestedTime: string;
  durationMinutes: number;
  notes?: string;
  title?: string;
  spotName?: string;
  category?: string;
  categoryLabel?: string;
  description?: string;
  image?: string;
  lat?: number;
  lng?: number;
  travelTimeFromPrev?: string;
  customName?: string;
  customDescription?: string;
  customTip?: string;
  customImage?: string;
  spot?: Spot;
  distanceToNextKm?: number;
  durationToNextMin?: number;
  isPinned?: boolean;
  pinnedAt?: number;
  isCompleted?: boolean;
  completedAt?: string;
}

export interface ItineraryDay {
  id: string;
  itineraryId?: string;
  dayNumber: number;
  title: string;
  theme?: string;
  summary?: string;
  steps: ItineraryStep[];
}

export interface Itinerary {
  id: string;
  title: string;
  description: string;
  coverImage: string;
  videoUrl?: string;
  daysCount: number;
  categories: string[];
  isActive: boolean;
  isRecommended: boolean;
  isFeatured?: boolean;
  isPremium?: boolean;
  price?: string;
  platanosPrice?: number;
  status?: ItineraryStatus;
  badgeText?: string;
  showBadge?: boolean;
  showPrice?: boolean;
  showStopsCount?: boolean;
  tips?: string;
  sortOrder?: number;
  usageCount: number;
  notes?: string;
  days: ItineraryDay[];
  placesCount?: number;
  isUserCreated?: boolean;
  sourceItineraryId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlatanoPackage {
  id: string;
  platanos: number;
  priceCents: number;
  priceBRL: string;
  badge?: string;
  isBestValue?: boolean;
  isActive: boolean;
  sortOrder: number;
}

export type PlatanoTransactionType =
  | 'credit_purchase'
  | 'debit_itinerary'
  | 'refund_debit'
  | 'admin_adjustment';

export type PlatanoTransactionStatus =
  | 'completed'
  | 'pending'
  | 'cancelled'
  | 'failed'
  | 'refunded';

export interface PlatanoTransaction {
  id: string;
  userId: number;
  userEmail: string;
  type: PlatanoTransactionType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  status: PlatanoTransactionStatus;
  description: string;
  referenceType?: string;
  referenceId?: string;
  createdAt: string;
}

export interface PlatanoStripeOrder {
  id: string;
  userId: number;
  userEmail: string;
  packageId: string;
  platanosAmount: number;
  amountCents: number;
  currency: string;
  stripeSessionId: string;
  stripePaymentIntentId?: string | null;
  status: 'pending' | 'paid' | 'cancelled' | 'failed' | 'refunded';
  credited: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlatanoWalletData {
  userId: number;
  userEmail: string;
  balance: number;
  totalCredited: number;
  totalSpent: number;
  unlockedItineraryIds: string[];
  transactions: PlatanoTransaction[];
  orders: PlatanoStripeOrder[];
  packages: PlatanoPackage[];
  itineraryPrices: Record<string, number>;
}

export interface UserItinerary {
  id: string;
  userId?: number;
  sessionId?: string;
  title: string;
  description?: string;
  coverImage?: string;
  daysCount: number;
  tripDate?: string;
  pace: 'Relaxado' | 'Equilibrado' | 'Intenso';
  hasCar: boolean;
  lessWalking: boolean;
  prioritizeFood: boolean;
  prioritizeAttractions: boolean;
  preferencesJson?: string;
  itineraryDataJson?: string;
  days: ItineraryDay[];
  createdAt: string;
  updatedAt?: string;
}

export interface ItineraryPreferences {
  categories: string[];
  selectedSpotIds: string[];
  daysCount: number;
  tripDate?: string;
  pace: 'Relaxado' | 'Equilibrado' | 'Intenso';
  startTime: string;
  endTime: string;
  hasCar: boolean;
  lessWalking: boolean;
  prioritizeFood: boolean;
  prioritizeAttractions: boolean;
}
