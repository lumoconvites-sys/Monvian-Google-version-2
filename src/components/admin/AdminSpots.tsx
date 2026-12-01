import React, { useState, useEffect } from 'react';
import {
  Plus,
  Search,
  CheckCircle2,
  Trash2,
  Edit,
  MapPin,
  RefreshCw,
  Compass,
  AlertCircle,
  Eye,
  EyeOff,
  BookOpen,
  Calendar,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { AdminSpotModal } from './AdminSpotModal';
import { SpotPhotoPlaceholder } from '../ui/SpotPhotoPlaceholder';
import { getSpotImage } from '../../utils/spotImages';
import {
  fetchSpotsFromSupabase,
  deleteSpotFromSupabase,
  updateSpotPublishStatus,
  subscribeToSpotsChanges,
  SPOTS_CACHE_STORAGE_KEY,
} from '../../services/supabaseSpots';
import { CAMPOS_36_BUILT_SPOTS } from '../../data/campos36Catalog';
import { purgeLegacyFirestoreSpots } from '../../services/firestoreSync';
import { VISITATION_STATUS_LABELS } from '../../utils/spotSchema';
import type { Spot, SpotPublishStatus } from '../../types';

export const AdminSpots: React.FC = () => {
  const [spots, setSpots] = useState<Spot[]>(() => {
    try {
      const cached = localStorage.getItem(SPOTS_CACHE_STORAGE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return CAMPOS_36_BUILT_SPOTS;
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [publishFilter, setPublishFilter] = useState<'all' | SpotPublishStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [spotToEdit, setSpotToEdit] = useState<Spot | null>(null);

  // In-app delete confirmation modal (avoids window.confirm)
  const [spotPendingDelete, setSpotPendingDelete] = useState<Spot | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Toast
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const fetchSpots = async (isBackground = false) => {
    try {
      if (!isBackground && spots.length === 0) {
        setLoading(true);
      }
      setIsRefreshing(true);
      setError(null);
      const spotsData = await fetchSpotsFromSupabase({ throwOnError: true, includeInactive: true });
      setSpots(spotsData);
    } catch (err: any) {
      console.error('[AdminSpots] Erro ao carregar atrações:', err);
      if (spots.length === 0) {
        setError(err?.message || 'Falha ao carregar o catálogo de pontos turísticos.');
      } else {
        showToast('Aviso: Não foi possível atualizar a lista agora.');
      }
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchSpots(false);
    // Silently purge any pre-cleanup legacy Firestore docs using the authenticated admin session
    void purgeLegacyFirestoreSpots();

    const unsubscribe = subscribeToSpotsChanges(
      () => {
        fetchSpots(true);
      },
      { includeDrafts: true }
    );
    return () => unsubscribe();
  }, []);

  const handleTogglePublish = async (spot: Spot, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextStatus: SpotPublishStatus = spot.publishStatus === 'published' ? 'draft' : 'published';
    setBusyId(spot.id);
    try {
      const updated = await updateSpotPublishStatus(spot.id, nextStatus);
      setSpots((prev) =>
        prev.map((s) =>
          s.id === spot.id
            ? { ...(updated || s), publishStatus: nextStatus }
            : s
        )
      );
      showToast(
        nextStatus === 'published'
          ? `"${spot.name}" publicado no aplicativo.`
          : `"${spot.name}" movido para rascunho.`
      );
    } catch (err: any) {
      showToast(err?.message || 'Erro ao alterar status de publicação.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDeleteSpot = async () => {
    if (!spotPendingDelete) return;
    setDeleting(true);
    try {
      await deleteSpotFromSupabase(spotPendingDelete.id);
      setSpots((prev) => prev.filter((s) => s.id !== spotPendingDelete.id));
      showToast(`"${spotPendingDelete.name}" excluído com sucesso.`);
      setSpotPendingDelete(null);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao excluir atração.');
    } finally {
      setDeleting(false);
    }
  };

  const CATEGORY_TABS = [
    { id: 'all', label: 'Todas categorias' },
    { id: 'parks', label: 'Parques e Jardins' },
    { id: 'nature', label: 'Natureza' },
    { id: 'viewpoint', label: 'Mirantes' },
    { id: 'culture', label: 'Cultura e Museus' },
    { id: 'attractions', label: 'Atrações' },
    { id: 'gastronomy', label: 'Gastronomia' },
    { id: 'sweets', label: 'Chocolates e Doces' },
    { id: 'hotels', label: 'Hospedagem' },
    { id: 'services', label: 'Serviços' },
  ];

  const publishedCount = spots.filter((s) => s.publishStatus === 'published').length;
  const draftCount = spots.length - publishedCount;

  const filteredSpots = spots.filter((spot) => {
    if (publishFilter !== 'all' && (spot.publishStatus || 'draft') !== publishFilter) {
      return false;
    }

    const query = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !query ||
      (spot.name && spot.name.toLowerCase().includes(query)) ||
      (spot.popularName && spot.popularName.toLowerCase().includes(query)) ||
      (spot.neighborhood && spot.neighborhood.toLowerCase().includes(query)) ||
      (spot.shortSummary && spot.shortSummary.toLowerCase().includes(query)) ||
      (spot.description && spot.description.toLowerCase().includes(query)) ||
      (spot.categoryLabel && spot.categoryLabel.toLowerCase().includes(query)) ||
      (spot.address && spot.address.toLowerCase().includes(query)) ||
      (spot.infoSource && spot.infoSource.toLowerCase().includes(query));

    if (!matchesSearch) return false;
    if (selectedCategory === 'all') return true;
    return spot.category === selectedCategory;
  });

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-zinc-900 text-white text-xs font-black px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2 border border-zinc-700">
          <CheckCircle2 className="w-4 h-4 text-blue-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-[#1668FF] shrink-0 shadow-[0_0_10px_rgba(22,104,255,0.4)]" />
            <h1 className="text-[28px] sm:text-[34px] font-bold text-[#0D1526] admin-dark:text-white tracking-[-0.03em] leading-tight">
              Pontos Turísticos
            </h1>
          </div>
          <p className="text-sm text-[#5B6B85] admin-dark:text-zinc-400 mt-1 sm:pl-[22px]">
            {spots.length} {spots.length === 1 ? 'atração cadastrada' : 'atrações cadastradas'} ({publishedCount} publicadas · {draftCount} em rascunho) — Catálogo Oficial de Campos do Jordão, SP.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchSpots(false)}
            disabled={isRefreshing}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 admin-dark:bg-[#111114] admin-dark:hover:bg-[#18181D] admin-dark:border-white/[0.10] admin-dark:text-zinc-200 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer"
            title="Sincronizar atrações"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-blue-500' : ''}`} />
            <span className="hidden sm:inline">Sincronizar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSpotToEdit(null);
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs sm:text-sm font-black rounded-xl shadow-lg shadow-blue-600/20 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Atração</span>
          </button>
        </div>
      </div>

      {/* Status Filter + Search */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-zinc-400 admin-dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por nome, endereço, resumo ou fonte de referência..."
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs sm:text-sm text-zinc-900 placeholder-zinc-400 admin-dark:bg-[#111114] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:placeholder-zinc-500 focus:outline-none focus:border-blue-500 shadow-xs"
            />
          </div>

          <div className="inline-flex items-center gap-1.5 bg-white admin-dark:bg-[#111114] p-1 rounded-xl border border-zinc-200 admin-dark:border-white/[0.10] self-start">
            {(
              [
                { id: 'all', label: `Todos (${spots.length})` },
                { id: 'published', label: `Publicados (${publishedCount})` },
                { id: 'draft', label: `Rascunhos (${draftCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPublishFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  publishFilter === tab.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-zinc-600 hover:bg-zinc-100 admin-dark:text-zinc-400 admin-dark:hover:bg-white/[0.06]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="category-carousel-container flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 py-0.5">
          {CATEGORY_TABS.map((cat) => {
            const isSelected = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={(e) => {
                  setSelectedCategory(cat.id);
                  (e.currentTarget as HTMLElement)?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'nearest',
                    inline: 'center',
                  });
                }}
                className={`h-[34px] px-3.5 rounded-full text-xs whitespace-nowrap transition-all duration-200 ease-out cursor-pointer inline-flex items-center gap-1.5 select-none ${
                  isSelected
                    ? 'bg-[#E5E5EA] text-zinc-900 border border-black/[0.06] admin-dark:bg-[#1668FF] admin-dark:text-white admin-dark:border-[#1668FF] font-semibold'
                    : 'bg-white text-zinc-700 border border-zinc-200/90 admin-dark:bg-[#111114] admin-dark:text-zinc-300 admin-dark:border-white/[0.10] admin-dark:hover:bg-[#18181D]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Spots Grid */}
      {loading && spots.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white admin-dark:bg-[#111114] rounded-3xl border border-zinc-200 admin-dark:border-white/[0.09]">
          <RefreshCw className="w-8 h-8 text-blue-600 admin-dark:text-blue-400 animate-spin mb-3" />
          <p className="text-sm font-black text-zinc-600 admin-dark:text-zinc-300">
            Carregando catálogo de atrações...
          </p>
        </div>
      ) : error && spots.length === 0 ? (
        <div className="text-center py-16 bg-white admin-dark:bg-[#111114] rounded-3xl border border-red-200 admin-dark:border-rose-500/30 p-8">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
          <h3 className="text-base font-black text-zinc-800 admin-dark:text-white">
            Não foi possível carregar as atrações
          </h3>
          <p className="text-xs text-zinc-500 admin-dark:text-zinc-400 mt-1 max-w-sm mx-auto">{error}</p>
          <button
            type="button"
            onClick={() => fetchSpots()}
            className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black cursor-pointer inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : filteredSpots.length === 0 ? (
        <div className="text-center py-16 bg-white admin-dark:bg-[#111114] rounded-3xl border border-zinc-200 admin-dark:border-white/[0.09] p-8">
          <Compass className="w-12 h-12 text-zinc-300 admin-dark:text-zinc-600 mx-auto mb-3" />
          <h3 className="text-base font-black text-zinc-800 admin-dark:text-white">
            {spots.length === 0
              ? 'Catálogo limpo e pronto para receber as 36 atrações reais'
              : 'Nenhuma atração corresponde aos filtros atuais'}
          </h3>
          <p className="text-xs text-zinc-500 admin-dark:text-zinc-400 mt-1.5 max-w-md mx-auto leading-relaxed">
            {spots.length === 0
              ? 'Os pontos fictícios e de demonstração foram removidos. Cadastre atrações reais de Campos do Jordão como rascunho ou publique diretamente no aplicativo.'
              : 'Ajuste a busca, a categoria ou o filtro de publicação para visualizar outras atrações.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setSpotToEdit(null);
              setIsModalOpen(true);
            }}
            className="mt-5 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-xs cursor-pointer inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Cadastrar Nova Atração</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredSpots.map((spot) => {
            const photoUrl = getSpotImage(spot);
            const isPublished = spot.publishStatus === 'published';
            const isBusy = busyId === spot.id;

            return (
              <div
                key={spot.id}
                className="bg-white admin-dark:bg-[#111114] rounded-2xl border border-zinc-200/90 admin-dark:border-white/[0.09] shadow-xs hover:shadow-md admin-dark:shadow-none admin-dark:hover:border-white/[0.16] transition-all overflow-hidden flex flex-col group"
              >
                {/* Card Image Banner or Real-Photo Placeholder */}
                <div className="relative h-44 w-full bg-zinc-100 admin-dark:bg-[#18181D] overflow-hidden">
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={spot.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <SpotPhotoPlaceholder
                      variant="card"
                      className="w-full h-full"
                      label="Sem fotografia real"
                    />
                  )}

                  {/* Publish Status Badge + Quick Toggle */}
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-sm ${
                        isPublished
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-500 text-white'
                      }`}
                    >
                      {isPublished ? 'Publicado' : 'Rascunho'}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => handleTogglePublish(spot, e)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 hover:bg-black/90 text-white text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                      title={isPublished ? 'Mover para rascunho' : 'Publicar no aplicativo'}
                    >
                      {isPublished ? (
                        <>
                          <EyeOff className="w-3 h-3" />
                          <span>Despublicar</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3" />
                          <span>Publicar</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Category & Gallery count */}
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-white bg-black/65 px-2.5 py-1 rounded-lg truncate">
                      {spot.categoryLabel || spot.category}
                    </span>
                    {Array.isArray(spot.gallery) && spot.gallery.length > 0 && (
                      <span className="text-[10px] font-bold text-white bg-black/65 px-2 py-1 rounded-lg shrink-0">
                        {spot.gallery.length} {spot.gallery.length === 1 ? 'foto' : 'fotos'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Card Body */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <h3 className="text-base font-black text-zinc-900 admin-dark:text-white group-hover:text-blue-600 admin-dark:group-hover:text-blue-400 transition-colors line-clamp-1">
                      {spot.name}
                    </h3>
                    <p className="text-xs text-zinc-500 admin-dark:text-zinc-400 line-clamp-2 leading-relaxed">
                      {spot.shortSummary || spot.description || 'Descrição ainda não preenchida.'}
                    </p>

                    {spot.visitationStatus && (
                      <div className="text-[11px] font-semibold text-blue-600 admin-dark:text-blue-400">
                        {VISITATION_STATUS_LABELS[spot.visitationStatus]}
                      </div>
                    )}
                  </div>

                  {/* Metadata (coords, source, last update) */}
                  <div className="space-y-1 text-[11px] text-zinc-500 admin-dark:text-zinc-400 pt-2 border-t border-zinc-100 admin-dark:border-white/[0.06]">
                    <div className="flex items-center gap-1.5 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-blue-500" />
                      <span className="truncate">
                        {spot.address || `${Number(spot.lat).toFixed(4)}, ${Number(spot.lng).toFixed(4)}`}
                      </span>
                    </div>
                    {spot.infoSource && (
                      <div className="flex items-center gap-1.5 truncate">
                        <BookOpen className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                        <span className="truncate">Fonte: {spot.infoSource}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 admin-dark:text-zinc-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {spot.updatedAt
                          ? `Atualizado em ${new Date(spot.updatedAt).toLocaleDateString('pt-BR')}`
                          : 'Sem data de atualização'}
                      </span>
                      {spot.lastVerifiedAt && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          Verif. {spot.lastVerifiedAt.slice(0, 10)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="pt-2 border-t border-zinc-100 admin-dark:border-white/[0.08] flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-zinc-400 admin-dark:text-zinc-500">
                      {Number(spot.lat).toFixed(5)}, {Number(spot.lng).toFixed(5)}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSpotToEdit(spot);
                          setIsModalOpen(true);
                        }}
                        aria-label={`Editar ${spot.name}`}
                        className="p-1.5 rounded-lg text-zinc-600 hover:text-blue-600 hover:bg-blue-50 admin-dark:text-zinc-400 admin-dark:hover:text-blue-400 admin-dark:hover:bg-[#1668FF]/15 transition-colors cursor-pointer"
                        title="Editar Atração"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpotPendingDelete(spot)}
                        aria-label={`Excluir ${spot.name}`}
                        className="p-1.5 rounded-lg text-zinc-600 hover:text-rose-600 hover:bg-rose-50 admin-dark:text-zinc-400 admin-dark:hover:text-rose-400 admin-dark:hover:bg-rose-500/15 transition-colors cursor-pointer"
                        title="Excluir Atração"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* In-App Delete Confirmation Modal */}
      {spotPendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-spot-title"
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white admin-dark:bg-[#0D0D10] border border-zinc-200 admin-dark:border-white/[0.12] p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 admin-dark:bg-rose-500/20 text-rose-600 admin-dark:text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="delete-spot-title"
                  className="text-base font-black text-zinc-900 admin-dark:text-white"
                >
                  Confirmar exclusão da atração
                </h3>
                <p className="text-xs text-zinc-600 admin-dark:text-zinc-400 mt-1 leading-relaxed">
                  Tem certeza que deseja excluir <strong>{spotPendingDelete.name}</strong>? Usuários, avaliações, favoritos e roteiros serão preservados.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setSpotPendingDelete(null)}
                className="px-4 py-2 rounded-xl border border-zinc-200 admin-dark:border-white/[0.12] text-zinc-700 admin-dark:text-zinc-300 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDeleteSpot}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Excluindo...' : 'Excluir permanentemente'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spot Create / Edit Modal */}
      <AdminSpotModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSaveSuccess={(savedSpot) => {
          fetchSpots(true);
          if (savedSpot) {
            setSelectedCategory('all');
            setSpots((prev) => {
              const exists = prev.some((s) => s.id === savedSpot.id);
              if (exists) {
                return prev.map((s) => (s.id === savedSpot.id ? savedSpot : s));
              }
              return [savedSpot, ...prev];
            });
          }
          showToast(
            savedSpot?.publishStatus === 'published'
              ? spotToEdit
                ? 'Atração atualizada e publicada!'
                : 'Nova atração cadastrada e publicada!'
              : spotToEdit
                ? 'Rascunho atualizado com sucesso!'
                : 'Atração salva como rascunho!'
          );
        }}
        spotToEdit={spotToEdit}
      />
    </div>
  );
};
