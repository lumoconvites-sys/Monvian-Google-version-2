import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion, useDragControls } from 'motion/react';
import {
  Users,
  Check,
  Search,
  SlidersHorizontal,
  ChevronRight,
  Zap,
  ArrowUp,
  RefreshCw,
  CheckCircle2,
  Ban,
  UserCheck,
  Eye,
  X,
  Plane,
  Briefcase,
  Heart,
  MapPin,
} from 'lucide-react';
import { useAdminTheme } from './adminTheme';

const CARD_SHADOW =
  '0 6px 22px -6px rgba(15, 23, 42, 0.055), 0 1px 4px rgba(15, 23, 42, 0.025)';
const PILL_SHADOW =
  '0 3px 10px -3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.03)';

const REFERRAL_OPTIONS = [
  { id: 'all', label: 'Todas as Origens' },
  { id: 'direto', label: 'Direto' },
  { id: 'TikTok', label: 'TikTok' },
  { id: 'Instagram', label: 'Instagram' },
  { id: 'Indicação', label: 'Indicação' },
  { id: 'Google', label: 'Google / Pesquisa' },
  { id: 'Outro', label: 'Outro Canal' },
] as const;

const PAGE_BATCH_SIZE = 25;

interface AdminUserAvatarProps {
  user: any;
  sizeClass?: string;
  ringClass?: string;
}

const AdminUserAvatar: React.FC<AdminUserAvatarProps> = ({
  user,
  sizeClass = 'w-[52px] h-[52px]',
  ringClass = 'ring-1 ring-black/[0.04]',
}) => {
  const [imgError, setImgError] = useState(false);

  const resolvedSrc = useMemo(() => {
    const raw = typeof user?.avatar_url === 'string' ? user.avatar_url.trim() : '';
    if (raw && raw !== '/fotoperfil.png' && raw !== 'null' && raw !== 'undefined') {
      return raw;
    }
    if (
      (user?.role === 'admin' || user?.id === 1) &&
      typeof window !== 'undefined'
    ) {
      const localAvatar = localStorage.getItem('monvian_local_avatar');
      if (localAvatar && localAvatar !== '/fotoperfil.png') {
        return localAvatar;
      }
    }
    return '';
  }, [user?.avatar_url, user?.role, user?.id]);

  useEffect(() => {
    setImgError(false);
  }, [resolvedSrc]);

  if (resolvedSrc && !imgError) {
    return (
      <img
        src={resolvedSrc}
        alt={user?.name || 'Avatar do usuário'}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${sizeClass} rounded-full object-cover bg-[#E8EAEE] ${ringClass} shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} rounded-full bg-[#E6E8EC] admin-dark:bg-[#1E1E24] flex items-end justify-center overflow-hidden shrink-0 ${ringClass}`}
    >
      <svg
        viewBox="0 0 48 48"
        className="w-[78%] h-[78%] text-[#BFC5D0] admin-dark:text-zinc-600"
        fill="currentColor"
      >
        <circle cx="24" cy="17" r="9.5" />
        <path d="M8.5 44.5C9.8 35.6 16.2 30.5 24 30.5C31.8 30.5 38.2 35.6 39.5 44.5H8.5Z" />
      </svg>
    </div>
  );
};

const INTERNAL_GPS_PREF_VALUES = new Set(['granted', 'skipped', 'prompted', 'denied', 'true', 'false']);

function parseUserInterests(user: any): string[] {
  const rawSource =
    Array.isArray(user?.interest_categories) && user.interest_categories.length > 0
      ? user.interest_categories
      : Array.isArray(user?.main_interests) && user.main_interests.length > 0
        ? user.main_interests
        : user?.interest_categories || user?.main_interests || [];

  let list: string[] = [];
  if (Array.isArray(rawSource)) {
    list = rawSource.map((item) => String(item || '').trim());
  } else if (typeof rawSource === 'string') {
    const trimmed = rawSource.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          list = parsed.map((item) => String(item || '').trim());
        } else {
          list = trimmed.split(',').map((item) => item.trim());
        }
      } catch {
        list = trimmed.split(',').map((item) => item.trim());
      }
    }
  }

  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of list) {
    const cleanLabel = item.replace(/\.+$/, '').trim();
    if (!cleanLabel) continue;
    const key = cleanLabel.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(cleanLabel);
    }
  }
  return cleaned;
}

function resolveUserOrigin(user: any): string {
  const relationship = String(user?.campos_relationship || '').trim();
  const referral = String(user?.referral_source || '').trim();
  return relationship || referral || 'Direto';
}

function resolveUserVisitFrequency(user: any): string {
  const freq = String(user?.travel_frequency || '').trim();
  const timing = String(user?.next_trip_timing || '').trim();
  const date = String(user?.next_trip_date || '').trim();
  return freq || timing || date || 'Não informado';
}

function resolveUserCompanyStyle(user: any): string {
  const company = String(user?.travel_company || '').trim();
  const style = String(user?.travel_style || '').trim();
  if (company && style && company.toLowerCase() !== style.toLowerCase()) {
    return `${company} • ${style}`;
  }
  return company || style || 'Não informado';
}

function resolveUserRegionPreference(user: any): string {
  const candidates = [
    user?.preferred_region,
    user?.preferred_season,
    user?.location_preference,
  ];
  for (const c of candidates) {
    const val = String(c || '').trim();
    if (!val) continue;
    if (INTERNAL_GPS_PREF_VALUES.has(val.toLowerCase())) continue;
    return val;
  }
  return 'Não informado';
}

export const AdminUsers: React.FC = () => {
  const { isDark } = useAdminTheme();
  const cardShadow = isDark ? 'none' : CARD_SHADOW;
  const pillShadow = isDark ? 'none' : PILL_SHADOW;
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [users, setUsers] = useState<any[]>([]);
  const [stats, setStats] = useState<{
    total: number;
    active?: number;
    banned?: number;
    completedOnboarding: number;
    pendingOnboarding: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'active' | 'banned'>('all');
  const [selectedOnboarding, setSelectedOnboarding] = useState<'all' | 'completed' | 'pending'>('all');
  const [selectedReferral, setSelectedReferral] = useState<string>('all');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_BATCH_SIZE);

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);

  const [selectedUserDetail, setSelectedUserDetail] = useState<any | null>(null);
  const [userToBan, setUserToBan] = useState<any | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const sheetDragControls = useDragControls();

  const fetchUsers = useCallback(async (isManualRefresh = false) => {
    try {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      const url = isManualRefresh ? '/api/admin/users?refresh=1' : '/api/admin/users';
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json();
      if (data.success && Array.isArray(data.users)) {
        setUsers(data.users);
        if (data.stats) {
          setStats({
            total: Number(data.stats.total ?? data.users.length),
            active: data.stats.active,
            banned: data.stats.banned,
            completedOnboarding: Number(
              data.stats.completedOnboarding ??
                data.users.filter((u: any) => Number(u.onboarding_completed) === 1).length
            ),
            pendingOnboarding: Number(
              data.stats.pendingOnboarding ??
                data.users.filter((u: any) => Number(u.onboarding_completed) !== 1).length
            ),
          });
        }
      }
    } catch (err) {
      console.error('[AdminUsers] Erro ao carregar usuários:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers(false);
  }, [fetchUsers]);

  // Reset pagination batch when filters change
  useEffect(() => {
    setVisibleLimit(PAGE_BATCH_SIZE);
  }, [searchQuery, selectedStatus, selectedOnboarding, selectedReferral]);

  // Close origin filter popover on outside click or Escape
  useEffect(() => {
    if (!isFilterOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (filterContainerRef.current && !filterContainerRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFilterOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFilterOpen]);

  // Lock body scroll and close on Escape while profile bottom sheet is open
  useEffect(() => {
    if (!selectedUserDetail) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !userToBan) {
        setSelectedUserDetail(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedUserDetail, userToBan]);

  // Live refresh real onboarding data for the opened user (merges SQLite + Firestore live)
  useEffect(() => {
    const targetId = selectedUserDetail?.id;
    if (!targetId) return;
    let active = true;

    fetch(`/api/admin/users/${encodeURIComponent(String(targetId))}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.success || !data?.user) return;
        setSelectedUserDetail((prev: any) =>
          prev && String(prev.id) === String(targetId) ? { ...prev, ...data.user } : prev
        );
        setUsers((prev) =>
          prev.map((u) => (String(u.id) === String(targetId) ? { ...u, ...data.user } : u))
        );
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [selectedUserDetail?.id]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const handleBan = async () => {
    if (!userToBan) return;
    setIsProcessing(true);
    try {
      const isCurrentlyBanned = Number(userToBan.is_banned) === 1;
      const endpoint = isCurrentlyBanned
        ? `/api/admin/users/${userToBan.id}/unban`
        : `/api/admin/users/${userToBan.id}/ban`;

      const res = await fetch(endpoint, { method: 'POST' });
      const data = await res.json();

      if (data.success) {
        const nextBannedVal = isCurrentlyBanned ? 0 : 1;
        setUsers((prev) =>
          prev.map((u) =>
            u.id === userToBan.id ? { ...u, is_banned: nextBannedVal } : u
          )
        );
        setSelectedUserDetail((prev: any) =>
          prev && prev.id === userToBan.id ? { ...prev, is_banned: nextBannedVal } : prev
        );
        showToast(data.message || (isCurrentlyBanned ? 'Usuário reativado.' : 'Usuário banido.'));
        setUserToBan(null);
      } else if (data.error) {
        showToast(data.error);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsProcessing(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return users.filter((u) => {
      const isBanned = Number(u.is_banned) === 1;
      const isCompleted = Number(u.onboarding_completed) === 1;

      if (selectedStatus === 'active' && isBanned) return false;
      if (selectedStatus === 'banned' && !isBanned) return false;

      if (selectedOnboarding === 'completed' && !isCompleted) return false;
      if (selectedOnboarding === 'pending' && isCompleted) return false;

      if (selectedReferral !== 'all') {
        const src = String(u.referral_source || u.campos_relationship || '').trim().toLowerCase();
        if (selectedReferral === 'direto') {
          if (src && !src.includes('direto')) return false;
        } else if (!src.includes(selectedReferral.toLowerCase())) {
          return false;
        }
      }

      if (q) {
        const nameMatch = String(u.name || '').toLowerCase().includes(q);
        const emailMatch = String(u.email || '').toLowerCase().includes(q);
        const whatsappMatch = String(u.whatsapp || '').toLowerCase().includes(q);
        const idMatch = String(u.id || '').toLowerCase().includes(q);
        const usernameMatch = String(u.username || '').toLowerCase().includes(q);
        if (!nameMatch && !emailMatch && !whatsappMatch && !idMatch && !usernameMatch) {
          return false;
        }
      }

      return true;
    });
  }, [users, searchQuery, selectedStatus, selectedOnboarding, selectedReferral]);

  const visibleUsers = useMemo(
    () => filteredUsers.slice(0, visibleLimit),
    [filteredUsers, visibleLimit]
  );

  const totalUsersCount = stats?.total ?? users.length;
  const completedOnboardingCount =
    stats?.completedOnboarding ??
    users.filter((u) => Number(u.onboarding_completed) === 1).length;

  const hasActiveFilters =
    selectedStatus !== 'all' ||
    selectedOnboarding !== 'all' ||
    selectedReferral !== 'all' ||
    searchQuery.trim().length > 0;

  const clearAllFilters = () => {
    setSearchQuery('');
    setSelectedStatus('all');
    setSelectedOnboarding('all');
    setSelectedReferral('all');
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return dateStr;
    }
  };

  const getReferralBadgeStyle = (source?: string) => {
    if (!source) return 'bg-[#F3F4F6] text-[#4B5563] border-black/[0.05] admin-dark:bg-[#18181D] admin-dark:text-zinc-300 admin-dark:border-white/[0.09]';
    const s = source.toLowerCase();
    if (s.includes('tiktok')) return 'bg-rose-50 text-rose-700 border-rose-200/80 admin-dark:bg-rose-500/15 admin-dark:text-rose-300 admin-dark:border-rose-500/30';
    if (s.includes('instagram')) return 'bg-purple-50 text-purple-700 border-purple-200/80 admin-dark:bg-purple-500/15 admin-dark:text-purple-300 admin-dark:border-purple-500/30';
    if (s.includes('indica') || s.includes('amigo')) return 'bg-blue-50 text-blue-700 border-blue-200/80 admin-dark:bg-[#1668FF]/18 admin-dark:text-[#60A5FA] admin-dark:border-[#1668FF]/30';
    if (s.includes('google')) return 'bg-sky-50 text-sky-700 border-sky-200/80 admin-dark:bg-sky-500/15 admin-dark:text-sky-300 admin-dark:border-sky-500/30';
    return 'bg-[#F3F4F6] text-[#374151] border-black/[0.06] admin-dark:bg-[#18181D] admin-dark:text-zinc-300 admin-dark:border-white/[0.09]';
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Toast Feedback */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.18 }}
            className="fixed bottom-24 md:bottom-6 right-4 sm:right-6 z-[300] bg-[#1C1F26] text-white text-xs font-semibold px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2 border border-white/10"
          >
            <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
            <span>{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clean Minimal Title & Subtitle Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pt-0.5">
        <div className="max-w-xl">
          <h1 className="text-[31px] sm:text-[36px] font-bold text-[#181C23] admin-dark:text-white tracking-[-0.035em] leading-[1.08]">
            Usuários &amp; Comunidade
          </h1>
          <p className="text-[14.5px] sm:text-[15.5px] font-normal text-[#6B7280] admin-dark:text-zinc-400 leading-[1.4] mt-2">
            Gerencie os usuários da plataforma e acompanhe a comunidade.
          </p>
        </div>

        {/* Desktop Refresh & Origin Filter Bar */}
        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          <select
            value={selectedReferral}
            onChange={(e) => setSelectedReferral(e.target.value)}
            aria-label="Filtrar por canal de origem"
            className="h-10 px-3.5 bg-white border border-black/[0.06] rounded-full text-[13px] font-medium text-[#232730] admin-dark:bg-[#111114] admin-dark:border-white/[0.10] admin-dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1C1F26]/15 cursor-pointer"
            style={{ boxShadow: pillShadow }}
          >
            {REFERRAL_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => fetchUsers(true)}
            disabled={refreshing}
            className="h-10 inline-flex items-center gap-2 px-4 rounded-full bg-white border border-black/[0.06] text-[13px] font-semibold text-[#181C23] admin-dark:bg-[#111114] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:hover:bg-[#18181D] cursor-pointer active:scale-[0.97] transition-all disabled:opacity-60"
            style={{ boxShadow: pillShadow }}
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#374151] admin-dark:text-zinc-300 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Atualizando...' : 'Atualizar'}</span>
          </button>
        </div>
      </div>

      {/* Two Side-by-Side Compact KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {/* Card 1: Total Users */}
        <div
          className="rounded-[22px] bg-white border border-black/[0.04] admin-dark:bg-[#111114] admin-dark:border-white/[0.09] p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3.5"
          style={{ boxShadow: cardShadow }}
        >
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-[#F2F3F5] admin-dark:bg-[#18181D] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200">
            <Users className="w-[17px] h-[17px] sm:w-[20px] sm:h-[20px] stroke-[1.9]" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[20px] sm:text-[24px] font-bold text-[#181C23] admin-dark:text-white tracking-[-0.03em] leading-none tabular-nums">
                {loading ? '—' : totalUsersCount.toLocaleString('pt-BR')}
              </span>
              <span
                aria-hidden="true"
                className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] rounded-full bg-[#E9F5EE] text-[#339362] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-400 flex items-center justify-center shrink-0"
              >
                <ArrowUp className="w-3 h-3 stroke-[2.4]" />
              </span>
            </div>
            <p className="text-[10.5px] sm:text-[12.5px] font-medium text-[#6B7280] admin-dark:text-zinc-400 leading-[1.2] mt-1">
              Usuários cadastrados
            </p>
          </div>
        </div>

        {/* Card 2: Completed Onboarding */}
        <div
          className="rounded-[22px] bg-white border border-black/[0.04] admin-dark:bg-[#111114] admin-dark:border-white/[0.09] p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3.5"
          style={{ boxShadow: cardShadow }}
        >
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-[#F2F3F5] admin-dark:bg-[#18181D] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200">
            <Check className="w-[17px] h-[17px] sm:w-[20px] sm:h-[20px] stroke-[2.2]" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[20px] sm:text-[24px] font-bold text-[#181C23] admin-dark:text-white tracking-[-0.03em] leading-none tabular-nums">
                {loading ? '—' : completedOnboardingCount.toLocaleString('pt-BR')}
              </span>
              <span
                aria-hidden="true"
                className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] rounded-full bg-[#E9F5EE] text-[#339362] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-400 flex items-center justify-center shrink-0"
              >
                <ArrowUp className="w-3 h-3 stroke-[2.4]" />
              </span>
            </div>
            <p className="text-[10.5px] sm:text-[12.5px] font-medium text-[#6B7280] admin-dark:text-zinc-400 leading-[1.2] mt-1">
              Onboarding concluído
            </p>
          </div>
        </div>
      </div>

      {/* Search Bar + Independent Filter Button */}
      <div ref={filterContainerRef} className="relative z-20">
        <div className="flex items-center gap-2.5">
          <div
            className="flex-1 h-[48px] rounded-full bg-white border border-black/[0.045] admin-dark:bg-[#111114] admin-dark:border-white/[0.10] px-4 flex items-center gap-2.5 transition-shadow focus-within:ring-2 focus-within:ring-[#1C1F26]/10 admin-dark:focus-within:ring-[#1668FF]/30"
            style={{ boxShadow: cardShadow }}
          >
            <Search className="w-[18px] h-[18px] text-[#374151] admin-dark:text-zinc-400 shrink-0 stroke-[2]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar usuário…"
              aria-label="Buscar usuário"
              className="w-full bg-transparent border-none outline-none text-[14.5px] text-[#181C23] placeholder:text-[#8E95A2] admin-dark:text-white admin-dark:placeholder:text-zinc-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#181C23] hover:bg-[#F3F4F6] admin-dark:text-zinc-400 admin-dark:hover:text-white admin-dark:hover:bg-[#18181D] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsFilterOpen((prev) => !prev)}
            aria-label="Abrir filtros avançados e origem"
            aria-expanded={isFilterOpen}
            className={`relative w-[48px] h-[48px] rounded-full border flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-all ${
              isFilterOpen
                ? 'bg-[#1C1F26] text-white border-[#1C1F26] admin-dark:bg-[#1668FF] admin-dark:border-[#1668FF]'
                : 'bg-white text-[#1F242D] border-black/[0.045] admin-dark:bg-[#111114] admin-dark:text-zinc-200 admin-dark:border-white/[0.10] admin-dark:hover:bg-[#18181D]'
            }`}
            style={{ boxShadow: cardShadow }}
          >
            <SlidersHorizontal className="w-[18px] h-[18px] stroke-[2]" />
            {selectedReferral !== 'all' && !isFilterOpen && (
              <span
                aria-hidden="true"
                className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#1C1F26] ring-2 ring-white admin-dark:bg-[#60A5FA] admin-dark:ring-[#111114]"
              />
            )}
          </button>
        </div>

        {/* Independent Origin & Refresh Filter Popover */}
        <AnimatePresence>
          {isFilterOpen && (
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="absolute right-0 mt-2.5 w-full sm:w-[340px] rounded-[24px] bg-white admin-dark:bg-[#111114] border border-black/[0.06] admin-dark:border-white/[0.10] p-4 z-30"
              style={{
                boxShadow: isDark
                  ? '0 22px 48px -12px rgba(0, 0, 0, 0.85)'
                  : '0 18px 40px -12px rgba(15, 23, 42, 0.16), 0 4px 12px rgba(15, 23, 42, 0.05)',
              }}
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-[13px] font-semibold text-[#181C23] admin-dark:text-white">
                  Origem do Cadastro
                </span>
                <div className="flex items-center gap-2">
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="text-[12px] font-medium text-[#6B7280] hover:text-[#181C23] admin-dark:text-zinc-400 admin-dark:hover:text-white cursor-pointer"
                    >
                      Limpar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fetchUsers(true)}
                    disabled={refreshing}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[11.5px] font-medium text-[#181C23] admin-dark:bg-[#18181D] admin-dark:hover:bg-[#23232A] admin-dark:text-zinc-200 cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                    <span>Atualizar</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {REFERRAL_OPTIONS.map((opt) => {
                  const active = selectedReferral === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSelectedReferral(opt.id);
                        setIsFilterOpen(false);
                      }}
                      className={`h-[34px] px-3.5 rounded-full text-[12.5px] font-medium transition-all cursor-pointer active:scale-[0.97] ${
                        active
                          ? 'bg-[#1C1F26] text-white admin-dark:bg-[#1668FF]'
                          : 'bg-[#F4F5F7] text-[#374151] hover:bg-[#E8EAEE] admin-dark:bg-[#18181D] admin-dark:text-zinc-300 admin-dark:hover:bg-[#23232A]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Horizontal Scrollable Status & Onboarding Filter Pills */}
      <div
        className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 -mx-1 px-1"
        role="group"
        aria-label="Filtros de status e onboarding"
      >
        {/* Status Pills */}
        {(
          [
            { id: 'all', label: 'Todos', aria: 'Status: Todos' },
            { id: 'active', label: 'Ativos', aria: 'Status: Ativos' },
            { id: 'banned', label: 'Banidos', aria: 'Status: Banidos' },
          ] as const
        ).map((item) => {
          const isSelected = selectedStatus === item.id;
          return (
            <button
              key={`status-${item.id}`}
              type="button"
              aria-label={item.aria}
              aria-pressed={isSelected}
              onClick={() => setSelectedStatus(item.id)}
              className={`h-[36px] px-4 rounded-full text-[13px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer select-none active:scale-[0.96] ${
                isSelected
                  ? 'bg-[#1C1F26] text-white border border-[#1C1F26] admin-dark:bg-[#1668FF] admin-dark:border-[#1668FF]'
                  : 'bg-white text-[#232730] border border-black/[0.04] hover:bg-[#FAFAFB] admin-dark:bg-[#111114] admin-dark:text-zinc-300 admin-dark:border-white/[0.10] admin-dark:hover:bg-[#18181D]'
              }`}
              style={!isSelected ? { boxShadow: pillShadow } : undefined}
            >
              {item.label}
            </button>
          );
        })}

        {/* Subtle Vertical Divider */}
        <span
          aria-hidden="true"
          className="w-px h-5 bg-[#D4D8E0] admin-dark:bg-white/[0.14] shrink-0 mx-0.5"
        />

        {/* Onboarding Pills */}
        {(
          [
            { id: 'all', label: 'Todos', aria: 'Onboarding: Todos' },
            { id: 'completed', label: 'Concluídos', aria: 'Onboarding: Concluídos' },
            { id: 'pending', label: 'Pendentes', aria: 'Onboarding: Pendentes' },
          ] as const
        ).map((item) => {
          const isSelected = selectedOnboarding === item.id;
          return (
            <button
              key={`onboarding-${item.id}`}
              type="button"
              aria-label={item.aria}
              aria-pressed={isSelected}
              onClick={() => setSelectedOnboarding(item.id)}
              className={`h-[36px] px-4 rounded-full text-[13px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer select-none active:scale-[0.96] ${
                isSelected
                  ? 'bg-[#1C1F26] text-white border border-[#1C1F26] admin-dark:bg-[#1668FF] admin-dark:border-[#1668FF]'
                  : 'bg-white text-[#232730] border border-black/[0.04] hover:bg-[#FAFAFB] admin-dark:bg-[#111114] admin-dark:text-zinc-300 admin-dark:border-white/[0.10] admin-dark:hover:bg-[#18181D]'
              }`}
              style={!isSelected ? { boxShadow: pillShadow } : undefined}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* MOBILE: Individual User Cards (Replaces horizontal table on mobile) */}
      <div className="md:hidden space-y-3">
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-[24px] bg-white admin-dark:bg-[#111114] border border-black/[0.04] admin-dark:border-white/[0.09] p-4 flex items-center gap-3.5 animate-pulse"
                style={{ boxShadow: cardShadow }}
              >
                <div className="w-[52px] h-[52px] rounded-full bg-[#ECEEF2] admin-dark:bg-[#18181D] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-32 rounded-full bg-[#ECEEF2] admin-dark:bg-[#18181D]" />
                  <div className="h-3 w-48 rounded-full bg-[#F2F4F7] admin-dark:bg-[#18181D]" />
                  <div className="h-3 w-12 rounded-full bg-[#F2F4F7] admin-dark:bg-[#18181D]" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredUsers.length === 0 ? (
          <div
            className="rounded-[24px] bg-white admin-dark:bg-[#111114] border border-black/[0.04] admin-dark:border-white/[0.09] py-10 px-6 text-center"
            style={{ boxShadow: cardShadow }}
          >
            <p className="text-[14px] font-semibold text-[#181C23] admin-dark:text-white">
              Nenhum usuário encontrado
            </p>
            <p className="text-[12.5px] text-[#6B7280] admin-dark:text-zinc-400 mt-1">
              Ajuste a busca ou os filtros aplicados para visualizar os membros.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-4 h-9 px-4 rounded-full bg-[#1C1F26] admin-dark:bg-[#1668FF] text-white text-[12.5px] font-medium cursor-pointer active:scale-[0.97]"
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <>
            {visibleUsers.map((user) => {
              const isBanned = Number(user.is_banned) === 1;
              const isCompleted = Number(user.onboarding_completed) === 1;
              const rawOrigin = String(user.referral_source || user.campos_relationship || '').trim();
              const isDirectOrigin =
                !rawOrigin || rawOrigin.toLowerCase().includes('direto');

              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => setSelectedUserDetail(user)}
                  className="w-full text-left rounded-[24px] bg-white admin-dark:bg-[#111114] border border-black/[0.04] admin-dark:border-white/[0.09] px-4 py-3.5 flex items-center gap-3.5 cursor-pointer active:scale-[0.985] transition-transform"
                  style={{ boxShadow: cardShadow }}
                >
                  <AdminUserAvatar user={user} sizeClass="w-[52px] h-[52px]" />

                  <div className="flex-1 min-w-0">
                    {/* Row 1: Name + Status Pill */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[15.5px] text-[#181C23] admin-dark:text-white tracking-[-0.015em] truncate">
                        {user.name || 'Membro Monvian'}
                      </span>

                      {isBanned ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EFF1F4] text-[#4B5563] admin-dark:bg-[#18181D] admin-dark:text-zinc-400 text-[11.5px] font-medium shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#64748B]" />
                          Banido
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#E7F6EC] text-[#1F7A47] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-300 text-[11.5px] font-medium shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#22A05B]" />
                          Ativo
                        </span>
                      )}
                    </div>

                    {/* Row 2: ID • Email */}
                    <p className="text-[12.5px] text-[#6B7280] admin-dark:text-zinc-400 truncate mt-0.5 tabular-nums">
                      ID: {user.id} <span aria-hidden="true">•</span>{' '}
                      {user.email || user.whatsapp || 'Sem e-mail'}
                    </p>

                    {/* Row 3: Minimalist Origin & Onboarding Symbols ONLY (no borders, no circles, no text) */}
                    {(isDirectOrigin || isCompleted) && (
                      <div className="mt-2 flex items-center gap-2.5">
                        {isDirectOrigin && (
                          <Zap
                            className="w-[14px] h-[14px] text-[#E5AC22] fill-[#E5AC22] shrink-0"
                            aria-label="Cadastro direto"
                          />
                        )}
                        {isCompleted && (
                          <Check
                            className="w-[14px] h-[14px] text-[#2F3540] admin-dark:text-zinc-300 stroke-[2.5] shrink-0"
                            aria-label="Onboarding concluído"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  <ChevronRight className="w-[18px] h-[18px] text-[#374151] admin-dark:text-zinc-500 shrink-0" />
                </button>
              );
            })}

            {filteredUsers.length > visibleUsers.length && (
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_BATCH_SIZE)}
                  className="h-10 px-5 rounded-full bg-white border border-black/[0.05] text-[13px] font-medium text-[#181C23] admin-dark:bg-[#111114] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:hover:bg-[#18181D] cursor-pointer active:scale-[0.97] transition-transform"
                  style={{ boxShadow: pillShadow }}
                >
                  Carregar mais ({filteredUsers.length - visibleUsers.length} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* DESKTOP: Preserved Administrative Table */}
      <div
        className="hidden md:block bg-white admin-dark:bg-[#111114] rounded-[24px] border border-black/[0.05] admin-dark:border-white/[0.09] overflow-hidden"
        style={{ boxShadow: cardShadow }}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 admin-dark:border-white/[0.08] bg-[#FAFBFD] admin-dark:bg-[#16161A] text-[11px] font-semibold text-[#6B7280] admin-dark:text-zinc-400 uppercase tracking-wider">
                <th className="py-3.5 px-6">Usuário</th>
                <th className="py-3.5 px-6">Origem / Onboarding</th>
                <th className="py-3.5 px-6">Status</th>
                <th className="py-3.5 px-6">Cadastro</th>
                <th className="py-3.5 px-6 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 admin-dark:divide-white/[0.07] text-xs sm:text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-[#6B7280] admin-dark:text-zinc-400 font-medium">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-[#1C1F26] admin-dark:text-[#60A5FA]" />
                    Carregando base de usuários...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-[#6B7280] admin-dark:text-zinc-400">
                    Nenhum usuário localizado com os filtros selecionados.
                  </td>
                </tr>
              ) : (
                visibleUsers.map((user) => {
                  const isBanned = Number(user.is_banned) === 1;
                  const isCompleted = Number(user.onboarding_completed) === 1;
                  const rawOrigin = String(user.referral_source || user.campos_relationship || '').trim();
                  const isDirectOrigin =
                    !rawOrigin || rawOrigin.toLowerCase().includes('direto');

                  return (
                    <tr key={user.id} className="hover:bg-[#FAFBFD] admin-dark:hover:bg-[#18181D]/60 transition-colors">
                      {/* Column 1: User details */}
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-3">
                          <AdminUserAvatar user={user} sizeClass="w-10 h-10" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-[#181C23] admin-dark:text-white text-sm truncate">
                                {user.name || 'Membro Monvian'}
                              </span>
                              {user.role === 'admin' && (
                                <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[#F2F3F5] text-[#374151] admin-dark:bg-[#18181D] admin-dark:text-zinc-300">
                                  Gerente
                                </span>
                              )}
                            </div>
                            <span className="text-[12px] text-[#6B7280] admin-dark:text-zinc-400 block tabular-nums">
                              ID: {user.id} • {user.email || user.whatsapp || 'Sem e-mail'}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Column 2: Origin & Onboarding */}
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          {isDirectOrigin ? (
                            <Zap
                              className="w-4 h-4 text-[#E5AC22] fill-[#E5AC22] shrink-0"
                              aria-label="Origem direta"
                            />
                          ) : (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${getReferralBadgeStyle(
                                rawOrigin
                              )}`}
                            >
                              {rawOrigin}
                            </span>
                          )}
                          {isCompleted ? (
                            <Check
                              className="w-4 h-4 text-[#2F3540] admin-dark:text-zinc-300 stroke-[2.5] shrink-0"
                              aria-label="Onboarding concluído"
                            />
                          ) : (
                            <span className="text-[11px] font-medium text-[#6B7280] admin-dark:text-zinc-400">
                              Passo {user.onboarding_step || 1}/5
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Column 3: Status Pill */}
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        {isBanned ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EFF1F4] text-[#4B5563] admin-dark:bg-[#18181D] admin-dark:text-zinc-400 text-[12px] font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#64748B]" />
                            Banido
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E7F6EC] text-[#1F7A47] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-300 text-[12px] font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#22A05B]" />
                            Ativo
                          </span>
                        )}
                      </td>

                      {/* Column 4: Created date */}
                      <td className="py-3.5 px-6 text-[#4B5563] admin-dark:text-zinc-400 font-medium whitespace-nowrap text-xs tabular-nums">
                        {formatDate(user.created_at)}
                      </td>

                      {/* Column 5: Actions */}
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedUserDetail(user)}
                            className="p-2 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F242D] admin-dark:bg-[#18181D] admin-dark:hover:bg-[#23232A] admin-dark:text-zinc-200 transition-colors cursor-pointer"
                            title="Ver Respostas & Perfil"
                            aria-label="Ver detalhes do usuário"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {isBanned ? (
                            <button
                              type="button"
                              onClick={() => setUserToBan(user)}
                              className="px-3.5 py-1.5 rounded-full bg-[#E7F6EC] hover:bg-[#D5EEDF] text-[#1F7A47] admin-dark:bg-emerald-500/15 admin-dark:hover:bg-emerald-500/25 admin-dark:text-emerald-300 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Desbanir
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setUserToBan(user)}
                              className="px-3.5 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 admin-dark:bg-rose-500/15 admin-dark:hover:bg-rose-500/25 admin-dark:text-rose-400 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Banir
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredUsers.length > visibleUsers.length && (
          <div className="py-3.5 px-6 border-t border-slate-100 admin-dark:border-white/[0.08] flex items-center justify-between bg-[#FAFBFD] admin-dark:bg-[#16161A]">
            <span className="text-xs text-[#6B7280] admin-dark:text-zinc-400 tabular-nums">
              Exibindo {visibleUsers.length} de {filteredUsers.length} usuários
            </span>
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + PAGE_BATCH_SIZE)}
              className="h-9 px-4 rounded-full bg-white border border-black/[0.06] text-xs font-semibold text-[#181C23] cursor-pointer hover:bg-[#F3F4F6] admin-dark:bg-[#18181D] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:hover:bg-[#23232A] transition-colors"
            >
              Carregar mais
            </button>
          </div>
        )}
      </div>

      {/* User Preferences Detail Modal */}
      {/* Reformulated Native iOS Bottom Sheet — Perfil do Usuário (Portalized above BottomNavigation) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {selectedUserDetail && (() => {
              const isBanned = Number(selectedUserDetail.is_banned) === 1;
              const isOnboardingDone = Number(selectedUserDetail.onboarding_completed) === 1;
              const originText = resolveUserOrigin(selectedUserDetail);
              const frequencyText = resolveUserVisitFrequency(selectedUserDetail);
              const companyStyleText = resolveUserCompanyStyle(selectedUserDetail);
              const interestsList = parseUserInterests(selectedUserDetail);
              const regionText = resolveUserRegionPreference(selectedUserDetail);
              const registeredAtText = formatDate(selectedUserDetail.created_at);

              return (
                <motion.div
                  key="admin-user-profile-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.1 : 0.22, ease: 'easeOut' }}
                  className={`${isDark ? 'admin-dark' : 'admin-light'} fixed inset-0 z-[9990] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[8px] sm:p-4`}
                  onClick={() => setSelectedUserDetail(null)}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Perfil do Usuário"
                >
                  <motion.div
                    key="admin-user-profile-sheet"
                    initial={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0.12 }
                        : { type: 'spring', stiffness: 360, damping: 36, mass: 0.9 }
                    }
                    drag={prefersReducedMotion ? false : 'y'}
                    dragControls={sheetDragControls}
                    dragListener={false}
                    dragConstraints={{ top: 0, bottom: 0 }}
                    dragElastic={{ top: 0.04, bottom: 0.45 }}
                    onDragEnd={(_, info) => {
                      if (info.offset.y > 110 || info.velocity.y > 500) {
                        setSelectedUserDetail(null);
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full sm:max-w-[460px] h-[91dvh] sm:h-auto sm:max-h-[90dvh] bg-[#FFFFFF] admin-dark:bg-[#111114] rounded-t-[34px] sm:rounded-[34px] shadow-[0_-12px_40px_rgba(0,0,0,0.16)] border border-black/[0.05] admin-dark:border-white/[0.10] flex flex-col overflow-hidden"
                  >
                    {/* Drag Handle & Sheet Top Header */}
                    <div
                      onPointerDown={(e) => sheetDragControls.start(e)}
                      className="shrink-0 touch-none select-none cursor-grab active:cursor-grabbing px-6 pt-3 pb-3"
                    >
                      <div className="w-11 h-[5px] rounded-full bg-[#C7CBD4] admin-dark:bg-white/20 mx-auto mb-3.5" />
                      <div className="flex items-center justify-between gap-3">
                        <h2 className="text-[22px] font-bold text-[#111827] admin-dark:text-white tracking-[-0.025em] leading-tight">
                          Perfil do Usuário
                        </h2>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => setSelectedUserDetail(null)}
                          aria-label="Fechar perfil do usuário"
                          className="w-10 h-10 rounded-full bg-[#F2F3F5] hover:bg-[#E5E7EB] active:scale-95 text-[#374151] admin-dark:bg-[#18181D] admin-dark:hover:bg-[#23232A] admin-dark:text-zinc-300 flex items-center justify-center transition-all cursor-pointer shrink-0"
                        >
                          <X className="w-[18px] h-[18px] stroke-[2]" />
                        </button>
                      </div>
                    </div>

                    {/* Scrollable Sheet Content */}
                    <div className="flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
                      {/* Horizontal Profile Header */}
                      <div className="flex items-center gap-4 pt-2 pb-6">
                        <div className="p-[3px] rounded-full bg-white admin-dark:bg-[#18181D] shadow-[0_6px_20px_rgba(15,23,42,0.11)] ring-1 ring-black/[0.04] admin-dark:ring-white/[0.08] shrink-0">
                          <AdminUserAvatar
                            user={selectedUserDetail}
                            sizeClass="w-[82px] h-[82px]"
                            ringClass="ring-0"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h3 className="text-[21px] font-bold text-[#111827] admin-dark:text-white tracking-[-0.02em] leading-snug truncate">
                              {selectedUserDetail.name || 'Membro Monvian'}
                            </h3>
                            {selectedUserDetail.role === 'admin' && (
                              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[#F2F3F5] text-[#374151] admin-dark:bg-[#18181D] admin-dark:text-zinc-300 shrink-0">
                                Gerente
                              </span>
                            )}
                          </div>

                          <p className="text-[13.5px] text-[#6B7280] admin-dark:text-zinc-400 mt-0.5 truncate tabular-nums">
                            ID: {selectedUserDetail.id} •{' '}
                            {selectedUserDetail.email || selectedUserDetail.whatsapp || 'Sem e-mail'}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 mt-2.5">
                            {isBanned ? (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FCECEC] text-[#B91C1C] admin-dark:bg-rose-500/15 admin-dark:text-rose-400 text-[12.5px] font-semibold leading-none">
                                <span className="w-2 h-2 rounded-full bg-[#DC2626]" />
                                Banido
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E7F6EC] text-[#15803D] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-300 text-[12.5px] font-semibold leading-none">
                                <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                                Ativo
                              </span>
                            )}

                            {isOnboardingDone ? (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F3F5] text-[#1F2937] admin-dark:bg-[#18181D] admin-dark:text-zinc-200 text-[12.5px] font-semibold leading-none">
                                <Check className="w-3.5 h-3.5 text-[#1F2937] admin-dark:text-zinc-200 stroke-[2.4]" />
                                Onboarding concluído
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F3F5] text-[#6B7280] admin-dark:bg-[#18181D] admin-dark:text-zinc-400 text-[12.5px] font-semibold leading-none">
                                Onboarding pendente
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Main Card — Informações da Viagem */}
                      <div
                        className="rounded-[26px] bg-[#FFFFFF] admin-dark:bg-[#18181D] border border-black/[0.05] admin-dark:border-white/[0.08] px-5 py-5"
                        style={{
                          boxShadow: isDark
                            ? 'none'
                            : '0 8px 30px -8px rgba(15, 23, 42, 0.065), 0 1px 4px rgba(15, 23, 42, 0.025)',
                        }}
                      >
                        {/* Card Title */}
                        <div className="flex items-center gap-3.5 mb-5">
                          <div className="w-10 h-10 rounded-full bg-[#F2F3F5] admin-dark:bg-[#23232A] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200">
                            <Plane className="w-[18px] h-[18px] stroke-[1.85]" />
                          </div>
                          <h4 className="text-[17px] font-bold text-[#111827] admin-dark:text-white tracking-[-0.015em]">
                            Informações da Viagem
                          </h4>
                        </div>

                        {/* Row 1: Two-Column Split (Origem | Frequência de Visita) */}
                        <div className="grid grid-cols-2 pb-4 border-b border-[#F0F1F4] admin-dark:border-white/[0.08]">
                          <div className="pr-3.5 border-r border-[#ECEEF2] admin-dark:border-white/[0.08] min-w-0">
                            <span className="text-[13px] font-normal text-[#6B7280] admin-dark:text-zinc-400 block leading-snug">
                              Origem
                            </span>
                            <p className="text-[15px] font-bold text-[#111827] admin-dark:text-white mt-1 leading-snug break-words">
                              {originText}
                            </p>
                          </div>

                          <div className="pl-4 min-w-0">
                            <span className="text-[13px] font-normal text-[#6B7280] admin-dark:text-zinc-400 block leading-snug">
                              Frequência de Visita
                            </span>
                            <p className="text-[15px] font-bold text-[#111827] admin-dark:text-white mt-1 leading-snug break-words">
                              {frequencyText}
                            </p>
                          </div>
                        </div>

                        {/* Row 2: Companhia / Estilo de Viagem */}
                        <div className="flex items-start gap-3.5 py-4 border-b border-[#F0F1F4] admin-dark:border-white/[0.08]">
                          <div className="w-10 h-10 rounded-full bg-[#F2F3F5] admin-dark:bg-[#23232A] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200 mt-0.5">
                            <Briefcase className="w-[18px] h-[18px] stroke-[1.85]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] font-normal text-[#6B7280] admin-dark:text-zinc-400 block leading-snug">
                              Companhia / Estilo de Viagem
                            </span>
                            <p className="text-[15px] font-bold text-[#111827] admin-dark:text-white mt-0.5 leading-snug break-words">
                              {companyStyleText}
                            </p>
                          </div>
                        </div>

                        {/* Row 3: Interesses Principais */}
                        <div className="flex items-start gap-3.5 py-4 border-b border-[#F0F1F4] admin-dark:border-white/[0.08]">
                          <div className="w-10 h-10 rounded-full bg-[#F2F3F5] admin-dark:bg-[#23232A] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200 mt-0.5">
                            <Heart className="w-[18px] h-[18px] stroke-[1.85]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] font-normal text-[#6B7280] admin-dark:text-zinc-400 block leading-snug">
                              Interesses Principais
                            </span>
                            {interestsList.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {interestsList.map((interest, idx) => (
                                  <span
                                    key={`${interest}-${idx}`}
                                    className="px-2.5 py-1 rounded-full bg-[#F2F3F5] text-[#111827] admin-dark:bg-[#23232A] admin-dark:text-zinc-200 text-[12.5px] font-semibold leading-tight"
                                  >
                                    {interest}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[15px] font-bold text-[#111827] admin-dark:text-white mt-0.5 leading-snug">
                                Não informado
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Row 4: Preferência de Região / Cadastro */}
                        <div className="flex items-start gap-3.5 pt-4">
                          <div className="w-10 h-10 rounded-full bg-[#F2F3F5] admin-dark:bg-[#23232A] flex items-center justify-center shrink-0 text-[#1F242D] admin-dark:text-zinc-200 mt-0.5">
                            <MapPin className="w-[18px] h-[18px] stroke-[1.85]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] font-normal text-[#6B7280] admin-dark:text-zinc-400 block leading-snug">
                              Preferência de Região / Cadastro
                            </span>
                            <p className="text-[15px] font-bold text-[#111827] admin-dark:text-white mt-0.5 leading-snug tabular-nums break-words">
                              {regionText} • {registeredAtText}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Fixed Bottom Action Footer */}
                    <div
                      className="shrink-0 bg-[#FFFFFF] admin-dark:bg-[#111114] px-6 pt-3.5 border-t border-black/[0.04] admin-dark:border-white/[0.08]"
                      style={{
                        paddingBottom: 'max(22px, calc(env(safe-area-inset-bottom, 0px) + 14px))',
                      }}
                    >
                      <div className="grid grid-cols-2 gap-3">
                        {isBanned ? (
                          <button
                            type="button"
                            onClick={() => setUserToBan(selectedUserDetail)}
                            className="h-[52px] px-4 rounded-full bg-[#E7F6EC] hover:bg-[#D5EEDF] active:scale-[0.98] text-[#15803D] admin-dark:bg-emerald-500/15 admin-dark:hover:bg-emerald-500/25 admin-dark:text-emerald-300 font-semibold text-[15px] flex items-center justify-center gap-2 transition-all cursor-pointer"
                          >
                            <UserCheck className="w-[18px] h-[18px] stroke-[2]" />
                            <span>Desbanir Usuário</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setUserToBan(selectedUserDetail)}
                            className="h-[52px] px-4 rounded-full bg-[#FCECEC] hover:bg-[#FADADA] active:scale-[0.98] text-[#B91C1C] admin-dark:bg-rose-500/15 admin-dark:hover:bg-rose-500/25 admin-dark:text-rose-400 font-semibold text-[15px] flex items-center justify-center gap-2 transition-all cursor-pointer"
                          >
                            <Ban className="w-[18px] h-[18px] stroke-[2]" />
                            <span>Banir Usuário</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setSelectedUserDetail(null)}
                          className="h-[52px] px-5 rounded-full bg-[#111318] hover:bg-[#1F232B] admin-dark:bg-[#1668FF] admin-dark:hover:bg-[#0F5AE6] active:scale-[0.98] text-white font-semibold text-[15px] flex items-center justify-center transition-all cursor-pointer"
                        >
                          Fechar
                        </button>
                      </div>
                    </div>
                  </motion.div>
                </motion.div>
              );
            })()}
          </AnimatePresence>,
          document.body
        )}

      {/* Ban / Unban Confirmation Modal (Portalized above Profile Bottom Sheet) */}
      {typeof document !== 'undefined' &&
        userToBan &&
        createPortal(
          <div
            className={`${isDark ? 'admin-dark' : 'admin-light'} fixed inset-0 z-[9995] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[4px]`}
            onClick={() => setUserToBan(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white admin-dark:bg-[#111114] rounded-[28px] p-6 shadow-2xl border border-black/[0.06] admin-dark:border-white/[0.10]"
            >
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-4 ${
                  Number(userToBan.is_banned) === 1
                    ? 'bg-[#E7F6EC] text-[#1F7A47] admin-dark:bg-emerald-500/15 admin-dark:text-emerald-400'
                    : 'bg-rose-50 text-rose-600 admin-dark:bg-rose-500/15 admin-dark:text-rose-400'
                }`}
              >
                {Number(userToBan.is_banned) === 1 ? (
                  <UserCheck className="w-6 h-6" />
                ) : (
                  <Ban className="w-6 h-6" />
                )}
              </div>

              <h3 className="text-lg font-bold text-[#181C23] admin-dark:text-white">
                {Number(userToBan.is_banned) === 1 ? 'Desbanir Usuário' : 'Banir Usuário'}
              </h3>

              <p className="text-xs text-[#6B7280] admin-dark:text-zinc-400 mt-2 leading-relaxed">
                {Number(userToBan.is_banned) === 1
                  ? `Deseja restabelecer o acesso do usuário ${userToBan.name || userToBan.email || userToBan.whatsapp}? Ele poderá entrar novamente no aplicativo.`
                  : `Tem certeza que deseja banir o usuário ${userToBan.name || userToBan.email || userToBan.whatsapp}? Suas sessões ativas serão encerradas imediatamente e ele não poderá acessar o Monvian.`}
              </p>

              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setUserToBan(null)}
                  className="h-10 px-4 rounded-full border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] admin-dark:border-white/[0.12] admin-dark:text-zinc-300 admin-dark:hover:bg-[#18181D] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleBan}
                  disabled={isProcessing}
                  className={`h-10 px-5 rounded-full text-xs font-semibold text-white transition-all cursor-pointer disabled:opacity-60 ${
                    Number(userToBan.is_banned) === 1
                      ? 'bg-[#1F7A47] hover:bg-[#19653A]'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isProcessing
                    ? 'Processando...'
                    : Number(userToBan.is_banned) === 1
                    ? 'Confirmar Desbanimento'
                    : 'Confirmar Banimento'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
