import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  MapPin,
  Upload,
  CheckCircle2,
  Loader2,
  Star,
  Trash2,
  RefreshCw,
  Globe,
  Phone,
  Instagram,
  Clock,
  Calendar,
  Ticket,
  Accessibility,
  FileText,
  BookOpen,
  ShieldAlert,
  Image as ImageIcon,
} from 'lucide-react';
import { AdminMapPicker } from './AdminMapPicker';
import { SpotPhotoPlaceholder } from '../ui/SpotPhotoPlaceholder';
import { uploadMediaToCloudinary, deleteUploadedMedia } from '../../services/mediaUpload';
import { saveSpotToSupabase } from '../../services/supabaseSpots';
import {
  STANDARD_SPOT_CATEGORIES,
  VISITATION_STATUS_OPTIONS,
  getCategoryLabel,
  normalizeGalleryList,
  normalizeGalleryMetadata,
  removePhotoFromSpot,
  setMainPhoto,
  validateCoordinates,
} from '../../utils/spotSchema';
import type { SpotGalleryItem, SpotPublishStatus, SpotVisitationStatus } from '../../types';

export interface AdminSpotModalProps {
  isOpen: boolean;
  onClose: () => void;
  spotToEdit?: any;
  onSaveSuccess?: (savedSpot: any) => void;
}

interface SpotFormState {
  id: string;
  name: string;
  popular_name: string;
  short_name: string;
  category: string;
  category_label: string;
  short_summary: string;
  description: string;
  history_context: string;
  address: string;
  neighborhood: string;
  lat: string;
  lng: string;
  maps_url: string;
  image: string | null;
  gallery: string[];
  gallery_metadata: SpotGalleryItem[];
  hours: string;
  opening_days: string;
  entry_fee: string;
  free_entry_info: string;
  parking_info: string;
  average_visit_duration: string;
  website: string;
  phone: string;
  instagram: string;
  tourist_tip: string;
  accessibility_info: string;
  visitor_recommendations: string;
  important_notes: string;
  visitation_status: SpotVisitationStatus | '';
  info_source: string;
  last_verified_at: string;
  publish_status: SpotPublishStatus;
  is_active: number;
  updated_at: string | null;
}

const createInitialFormState = (): SpotFormState => ({
  id: '',
  name: '',
  popular_name: '',
  short_name: '',
  category: 'attractions',
  category_label: getCategoryLabel('attractions'),
  short_summary: '',
  description: '',
  history_context: '',
  address: '',
  neighborhood: '',
  lat: '',
  lng: '',
  maps_url: '',
  image: null,
  gallery: [],
  gallery_metadata: [],
  hours: '',
  opening_days: '',
  entry_fee: '',
  free_entry_info: '',
  parking_info: '',
  average_visit_duration: '',
  website: '',
  phone: '',
  instagram: '',
  tourist_tip: '',
  accessibility_info: '',
  visitor_recommendations: '',
  important_notes: '',
  visitation_status: '',
  info_source: '',
  last_verified_at: '',
  publish_status: 'draft',
  is_active: 1,
  updated_at: null,
});

export const AdminSpotModal: React.FC<AdminSpotModalProps> = ({
  isOpen,
  onClose,
  spotToEdit,
  onSaveSuccess,
}) => {
  const [formData, setFormData] = useState<SpotFormState>(createInitialFormState);
  const [savingMode, setSavingMode] = useState<SpotPublishStatus | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [replacingUrl, setReplacingUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setIsMapPickerOpen(false);
    setReplacingUrl(null);

    if (spotToEdit) {
      const mainImg = spotToEdit.image ? String(spotToEdit.image).trim() : null;
      const gallery = normalizeGalleryList(spotToEdit.gallery, mainImg);
      const resolvedMain = mainImg || gallery[0] || null;
      const galleryMetadata = normalizeGalleryMetadata(
        gallery,
        spotToEdit.galleryMetadata ?? spotToEdit.gallery_metadata,
        resolvedMain,
        spotToEdit.imageSource ?? spotToEdit.image_source,
        spotToEdit.imageRights ?? spotToEdit.image_rights
      );
      const cat = String(spotToEdit.category || 'attractions');
      setFormData({
        id: String(spotToEdit.id || ''),
        name: String(spotToEdit.name || ''),
        popular_name: String(spotToEdit.popularName || spotToEdit.popular_name || ''),
        short_name: String(spotToEdit.shortName || spotToEdit.short_name || ''),
        category: cat,
        category_label: String(spotToEdit.categoryLabel || spotToEdit.category_label || getCategoryLabel(cat)),
        short_summary: String(spotToEdit.shortSummary || spotToEdit.short_summary || ''),
        description: String(spotToEdit.description || ''),
        history_context: String(spotToEdit.historyContext || spotToEdit.history_context || ''),
        address: String(spotToEdit.address || ''),
        neighborhood: String(spotToEdit.neighborhood || ''),
        lat: spotToEdit.lat !== undefined && spotToEdit.lat !== null && Number(spotToEdit.lat) !== 0 ? String(spotToEdit.lat) : '',
        lng: spotToEdit.lng !== undefined && spotToEdit.lng !== null && Number(spotToEdit.lng) !== 0 ? String(spotToEdit.lng) : '',
        maps_url: String(spotToEdit.mapsUrl || spotToEdit.maps_url || ''),
        image: resolvedMain,
        gallery,
        gallery_metadata: galleryMetadata,
        hours: String(spotToEdit.hours || ''),
        opening_days: String(spotToEdit.openingDays || spotToEdit.opening_days || ''),
        entry_fee: String(spotToEdit.entryFee || spotToEdit.entry_fee || spotToEdit.price || ''),
        free_entry_info: String(spotToEdit.freeEntryInfo || spotToEdit.free_entry_info || ''),
        parking_info: String(spotToEdit.parkingInfo || spotToEdit.parking_info || ''),
        average_visit_duration: String(spotToEdit.averageVisitDuration || spotToEdit.average_visit_duration || ''),
        website: String(spotToEdit.website || ''),
        phone: String(spotToEdit.phone || ''),
        instagram: String(spotToEdit.instagram || ''),
        tourist_tip: String(spotToEdit.touristTip || spotToEdit.tourist_tip || ''),
        accessibility_info: String(spotToEdit.accessibilityInfo || spotToEdit.accessibility_info || ''),
        visitor_recommendations: String(spotToEdit.visitorRecommendations || spotToEdit.visitor_recommendations || ''),
        important_notes: String(spotToEdit.importantNotes || spotToEdit.important_notes || ''),
        visitation_status: (spotToEdit.visitationStatus || spotToEdit.visitation_status || '') as SpotVisitationStatus | '',
        info_source: String(spotToEdit.infoSource || spotToEdit.info_source || ''),
        last_verified_at: String(spotToEdit.lastVerifiedAt || spotToEdit.last_verified_at || ''),
        publish_status: (spotToEdit.publishStatus || spotToEdit.publish_status || 'draft') as SpotPublishStatus,
        is_active: spotToEdit.isActive === false || spotToEdit.is_active === 0 ? 0 : 1,
        updated_at: spotToEdit.updatedAt || spotToEdit.updated_at || null,
      });
    } else {
      setFormData(createInitialFormState());
    }
  }, [spotToEdit, isOpen]);

  if (!isOpen) return null;

  const handleFilesUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    setErrorMsg('');

    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) {
          throw new Error(`Arquivo "${file.name}" não é uma imagem válida.`);
        }
        const url = await uploadMediaToCloudinary(file, 'spots', {
          maxDimension: 1440,
          quality: 0.84,
          filename: file.name,
        });
        if (url) uploadedUrls.push(url);
      }

      if (uploadedUrls.length > 0) {
        setFormData((prev) => {
          const nextGallery = [...prev.gallery];
          for (const u of uploadedUrls) {
            if (!nextGallery.includes(u)) nextGallery.push(u);
          }
          const nextMain = prev.image || nextGallery[0] || null;
          const nextMeta = normalizeGalleryMetadata(nextGallery, prev.gallery_metadata, nextMain);
          return {
            ...prev,
            image: nextMain,
            gallery: nextGallery,
            gallery_metadata: nextMeta,
          };
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao enviar fotografia.');
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleReplacePhotoUpload = async (files: FileList | null) => {
    const targetUrl = replaceTargetUrlRef.current;
    if (!files || files.length === 0 || !targetUrl) return;
    const file = files[0];
    setReplacingUrl(targetUrl);
    setErrorMsg('');

    try {
      const newUrl = await uploadMediaToCloudinary(file, 'spots', {
        maxDimension: 1440,
        quality: 0.84,
        filename: file.name,
      });
      if (!newUrl) throw new Error('Falha ao enviar fotografia substituta.');

      setFormData((prev) => {
        const nextGallery = prev.gallery.map((u) => (u === targetUrl ? newUrl : u));
        const nextMain = prev.image === targetUrl ? newUrl : prev.image;
        const nextMeta = prev.gallery_metadata.map((m) =>
          m.url === targetUrl ? { ...m, url: newUrl } : m
        );
        return {
          ...prev,
          image: nextMain,
          gallery: nextGallery,
          gallery_metadata: normalizeGalleryMetadata(nextGallery, nextMeta, nextMain),
        };
      });

      void deleteUploadedMedia(targetUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao substituir fotografia.');
    } finally {
      setReplacingUrl(null);
      replaceTargetUrlRef.current = null;
      if (replaceFileInputRef.current) replaceFileInputRef.current.value = '';
    }
  };

  const handleSetMainPhoto = (url: string) => {
    setFormData((prev) => {
      const updated = setMainPhoto(prev.gallery, prev.gallery_metadata, url);
      return {
        ...prev,
        image: updated.image,
        gallery: updated.gallery,
        gallery_metadata: updated.galleryMetadata,
      };
    });
  };

  const handleRemovePhoto = (url: string) => {
    setFormData((prev) => {
      const updated = removePhotoFromSpot(prev.image, prev.gallery, prev.gallery_metadata, url);
      return {
        ...prev,
        image: updated.image,
        gallery: updated.gallery,
        gallery_metadata: updated.galleryMetadata,
      };
    });
    void deleteUploadedMedia(url);
  };

  const handleUpdatePhotoMeta = (url: string, field: 'source' | 'rights' | 'caption', value: string) => {
    setFormData((prev) => ({
      ...prev,
      gallery_metadata: prev.gallery_metadata.map((item) =>
        item.url === url ? { ...item, [field]: value.trim() ? value : null } : item
      ),
    }));
  };

  const handleSave = async (targetPublishStatus: SpotPublishStatus) => {
    setErrorMsg('');
    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      setErrorMsg('Informe o nome oficial da atração.');
      return;
    }

    const coordCheck = validateCoordinates(formData.lat, formData.lng);
    if (!coordCheck.valid || coordCheck.lat === null || coordCheck.lng === null) {
      setErrorMsg(coordCheck.error || 'Informe latitude e longitude válidas (ou selecione no mapa).');
      return;
    }

    setSavingMode(targetPublishStatus);
    try {
      const mainMeta = formData.image
        ? formData.gallery_metadata.find((m) => m.url === formData.image)
        : undefined;

      const payload = {
        id: formData.id || undefined,
        name: trimmedName,
        popular_name: formData.popular_name.trim() || null,
        short_name: formData.short_name.trim() || trimmedName,
        category: formData.category,
        category_label: getCategoryLabel(formData.category),
        short_summary: formData.short_summary.trim() || null,
        description: formData.description.trim() || null,
        history_context: formData.history_context.trim() || null,
        address: formData.address.trim() || null,
        neighborhood: formData.neighborhood.trim() || null,
        lat: coordCheck.lat,
        lng: coordCheck.lng,
        maps_url: formData.maps_url.trim() || null,
        image: formData.image || null,
        gallery: formData.gallery,
        gallery_metadata: formData.gallery_metadata,
        image_source: mainMeta?.source || null,
        image_rights: mainMeta?.rights || null,
        hours: formData.hours.trim() || null,
        opening_days: formData.opening_days.trim() || null,
        entry_fee: formData.entry_fee.trim() || null,
        free_entry_info: formData.free_entry_info.trim() || null,
        parking_info: formData.parking_info.trim() || null,
        average_visit_duration: formData.average_visit_duration.trim() || null,
        price: formData.entry_fee.trim() || null,
        website: formData.website.trim() || null,
        phone: formData.phone.trim() || null,
        instagram: formData.instagram.trim() || null,
        tourist_tip: formData.tourist_tip.trim() || null,
        accessibility_info: formData.accessibility_info.trim() || null,
        visitor_recommendations: formData.visitor_recommendations.trim() || null,
        important_notes: formData.important_notes.trim() || null,
        visitation_status: formData.visitation_status || null,
        info_source: formData.info_source.trim() || null,
        last_verified_at: formData.last_verified_at.trim() || null,
        publish_status: targetPublishStatus,
        is_active: formData.is_active,
        notifyUsers: false,
      };

      const saved = await saveSpotToSupabase(payload, Boolean(spotToEdit));
      onSaveSuccess?.(saved);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao salvar a atração.');
    } finally {
      setSavingMode(null);
    }
  };

  const parsedLat = Number(formData.lat.replace(',', '.'));
  const parsedLng = Number(formData.lng.replace(',', '.'));
  const pickerLat = Number.isFinite(parsedLat) && parsedLat !== 0 ? parsedLat : -22.7392;
  const pickerLng = Number.isFinite(parsedLng) && parsedLng !== 0 ? parsedLng : -45.5914;

  const inputClass =
    'w-full px-3.5 py-2.5 bg-zinc-50 admin-dark:bg-[#0B0B0E] border border-zinc-200 admin-dark:border-white/[0.12] rounded-xl text-sm text-zinc-900 admin-dark:text-white placeholder-zinc-400 admin-dark:placeholder-zinc-600 focus:outline-none focus:border-blue-500 transition-colors';
  const labelClass =
    'block text-[11px] font-bold uppercase tracking-wider text-zinc-600 admin-dark:text-zinc-400 mb-1.5';
  const sectionClass =
    'p-4 sm:p-5 rounded-2xl border border-zinc-200/80 admin-dark:border-white/[0.08] bg-white admin-dark:bg-[#0D0D10] space-y-4';

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 backdrop-blur-xs p-2 sm:p-5 overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[94vh] bg-zinc-50 admin-dark:bg-[#000000] rounded-3xl border border-zinc-200 admin-dark:border-white/[0.12] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 bg-white admin-dark:bg-[#0A0A0D] border-b border-zinc-200 admin-dark:border-white/[0.08] shrink-0">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg sm:text-xl font-black text-zinc-900 admin-dark:text-white tracking-tight">
                {spotToEdit ? 'Editar Atração Turística' : 'Nova Atração Turística'}
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  formData.publish_status === 'published'
                    ? 'bg-emerald-100 text-emerald-700 admin-dark:bg-emerald-500/20 admin-dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 admin-dark:bg-amber-500/20 admin-dark:text-amber-300'
                }`}
              >
                {formData.publish_status === 'published' ? 'Publicado' : 'Rascunho'}
              </span>
            </div>
            <p className="text-xs text-zinc-500 admin-dark:text-zinc-400 mt-0.5">
              Preencha apenas dados verificados. Campos não confirmados podem permanecer em branco.
              {formData.updated_at && (
                <span className="ml-2 text-zinc-400 admin-dark:text-zinc-500">
                  Última atualização: {new Date(formData.updated_at).toLocaleString('pt-BR')}
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar formulário"
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 admin-dark:text-zinc-400 admin-dark:hover:text-white admin-dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 admin-dark:bg-rose-500/15 border border-rose-200 admin-dark:border-rose-500/30 text-rose-700 admin-dark:text-rose-300 text-xs font-semibold flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. Identificação e Descrição */}
          <section className={sectionClass}>
            <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
              <FileText className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
              <span>1. Identificação e Descrição</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label htmlFor="spot-name" className={labelClass}>
                  Nome oficial da atração *
                </label>
                <input
                  id="spot-name"
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Ex.: Parque Amantikir"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-popular-name" className={labelClass}>
                  Nome popular (opcional)
                </label>
                <input
                  id="spot-popular-name"
                  type="text"
                  value={formData.popular_name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, popular_name: e.target.value }))}
                  placeholder="Ex.: Horto Florestal, Vista Chinesa..."
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-short-name" className={labelClass}>
                  Nome curto (opcional — rótulo no mapa)
                </label>
                <input
                  id="spot-short-name"
                  type="text"
                  value={formData.short_name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, short_name: e.target.value }))}
                  placeholder="Deixe vazio para usar o nome oficial"
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="spot-category" className={labelClass}>
                  Categoria turística *
                </label>
                <select
                  id="spot-category"
                  value={formData.category}
                  onChange={(e) => {
                    const cat = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      category: cat,
                      category_label: getCategoryLabel(cat),
                    }));
                  }}
                  className={inputClass}
                >
                  {STANDARD_SPOT_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label htmlFor="spot-short-summary" className={labelClass}>
                  Resumo curto (opcional)
                </label>
                <input
                  id="spot-short-summary"
                  type="text"
                  maxLength={220}
                  value={formData.short_summary}
                  onChange={(e) => setFormData((prev) => ({ ...prev, short_summary: e.target.value }))}
                  placeholder="Síntese objetiva em 1 frase sobre a atração"
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="spot-description" className={labelClass}>
                  Descrição completa e informativa (opcional)
                </label>
                <textarea
                  id="spot-description"
                  rows={4}
                  value={formData.description}
                  onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Informações reais sobre atrativos e experiência de visitação..."
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="spot-history-context" className={labelClass}>
                  História e contexto verificável (opcional)
                </label>
                <textarea
                  id="spot-history-context"
                  rows={3}
                  value={formData.history_context}
                  onChange={(e) => setFormData((prev) => ({ ...prev, history_context: e.target.value }))}
                  placeholder="Origem histórica, fundação, arquitetura ou relevância cultural verificada..."
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* 2. Localização e Coordenadas Geográficas */}
          <section className={sectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
                <MapPin className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
                <span>2. Localização e Mapa</span>
              </div>
              <button
                type="button"
                onClick={() => setIsMapPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 admin-dark:bg-blue-500/15 admin-dark:hover:bg-blue-500/25 admin-dark:text-blue-300 text-xs font-bold transition-colors cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{isMapPickerOpen ? 'Ocultar mapa' : 'Visualizar / ajustar no mapa'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label htmlFor="spot-address" className={labelClass}>
                  Endereço completo (opcional)
                </label>
                <input
                  id="spot-address"
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData((prev) => ({ ...prev, address: e.target.value }))}
                  placeholder="Rua, número, bairro — Campos do Jordão, SP"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-neighborhood" className={labelClass}>
                  Bairro / Região (opcional)
                </label>
                <input
                  id="spot-neighborhood"
                  type="text"
                  value={formData.neighborhood}
                  onChange={(e) => setFormData((prev) => ({ ...prev, neighborhood: e.target.value }))}
                  placeholder="Ex.: Capivari, Alto da Boa Vista..."
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-lat" className={labelClass}>
                  Latitude *
                </label>
                <input
                  id="spot-lat"
                  type="text"
                  inputMode="decimal"
                  required
                  value={formData.lat}
                  onChange={(e) => setFormData((prev) => ({ ...prev, lat: e.target.value }))}
                  placeholder="-22.739200"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-lng" className={labelClass}>
                  Longitude *
                </label>
                <input
                  id="spot-lng"
                  type="text"
                  inputMode="decimal"
                  required
                  value={formData.lng}
                  onChange={(e) => setFormData((prev) => ({ ...prev, lng: e.target.value }))}
                  placeholder="-45.591400"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-maps-url" className={labelClass}>
                  Link Google Maps (opcional)
                </label>
                <input
                  id="spot-maps-url"
                  type="url"
                  value={formData.maps_url}
                  onChange={(e) => setFormData((prev) => ({ ...prev, maps_url: e.target.value }))}
                  placeholder="https://maps.google.com/..."
                  className={inputClass}
                />
              </div>
            </div>

            {isMapPickerOpen && (
              <div className="pt-2">
                <AdminMapPicker
                  lat={pickerLat}
                  lng={pickerLng}
                  onChange={(newLat, newLng) => {
                    setFormData((prev) => ({
                      ...prev,
                      lat: newLat.toFixed(6),
                      lng: newLng.toFixed(6),
                    }));
                  }}
                />
              </div>
            )}
          </section>

          {/* 3. Fotografias Reais e Galeria */}
          <section className={sectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
                  <ImageIcon className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
                  <span>3. Fotografias Reais da Atração</span>
                </div>
                <p className="text-[11px] text-zinc-500 admin-dark:text-zinc-400 mt-0.5">
                  Envie apenas fotografias reais desta atração. Imagens geradas por IA ou fotos genéricas são proibidas.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFilesUpload(e.target.files)}
                />
                <input
                  ref={replaceFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  className="hidden"
                  onChange={(e) => handleReplacePhotoUpload(e.target.files)}
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  {uploadingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{uploadingImage ? 'Enviando e otimizando...' : 'Enviar fotografias'}</span>
                </button>
              </div>
            </div>

            {formData.gallery.length === 0 ? (
              <div className="rounded-2xl overflow-hidden border border-dashed border-zinc-300 admin-dark:border-white/[0.14]">
                <SpotPhotoPlaceholder
                  variant="hero"
                  className="h-44 w-full"
                  label="Nenhuma fotografia real cadastrada"
                  showSublabel
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {formData.gallery.map((url, idx) => {
                  const isMain = formData.image === url || (!formData.image && idx === 0);
                  const meta = formData.gallery_metadata.find((m) => m.url === url);
                  const isReplacing = replacingUrl === url;

                  return (
                    <div
                      key={url}
                      className={`rounded-2xl border overflow-hidden bg-zinc-50 admin-dark:bg-[#09090C] ${
                        isMain
                          ? 'border-blue-500 ring-1 ring-blue-500/30'
                          : 'border-zinc-200 admin-dark:border-white/[0.10]'
                      }`}
                    >
                      <div className="relative h-40 w-full bg-zinc-200 admin-dark:bg-zinc-900">
                        <img
                          src={url}
                          alt={`Foto ${idx + 1} de ${formData.name || 'atração'}`}
                          className="w-full h-full object-cover"
                        />
                        {isMain && (
                          <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 text-white text-[10px] font-black uppercase shadow-sm">
                            <Star className="w-3 h-3 fill-white" />
                            Principal
                          </span>
                        )}
                        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                          {!isMain && (
                            <button
                              type="button"
                              onClick={() => handleSetMainPhoto(url)}
                              className="px-2 py-1 rounded-lg bg-black/75 hover:bg-blue-600 text-white text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              Definir principal
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isReplacing}
                            onClick={() => {
                              replaceTargetUrlRef.current = url;
                              replaceFileInputRef.current?.click();
                            }}
                            title="Substituir fotografia"
                            aria-label="Substituir fotografia"
                            className="p-1.5 rounded-lg bg-black/75 hover:bg-zinc-900 text-white transition-colors cursor-pointer"
                          >
                            {isReplacing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(url)}
                            title="Excluir fotografia"
                            aria-label="Excluir fotografia"
                            className="p-1.5 rounded-lg bg-black/75 hover:bg-rose-600 text-white transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="p-3 space-y-2">
                        <input
                          type="text"
                          value={meta?.source || ''}
                          onChange={(e) => handleUpdatePhotoMeta(url, 'source', e.target.value)}
                          placeholder="Origem / fonte da foto (opcional)"
                          className="w-full px-2.5 py-1.5 text-xs bg-white admin-dark:bg-[#111115] border border-zinc-200 admin-dark:border-white/[0.10] rounded-lg text-zinc-800 admin-dark:text-zinc-200 placeholder-zinc-400"
                        />
                        <input
                          type="text"
                          value={meta?.rights || ''}
                          onChange={(e) => handleUpdatePhotoMeta(url, 'rights', e.target.value)}
                          placeholder="Direitos de uso / crédito do autor (opcional)"
                          className="w-full px-2.5 py-1.5 text-xs bg-white admin-dark:bg-[#111115] border border-zinc-200 admin-dark:border-white/[0.10] rounded-lg text-zinc-800 admin-dark:text-zinc-200 placeholder-zinc-400"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Funcionamento, Valores e Visitação */}
          <section className={sectionClass}>
            <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
              <Clock className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
              <span>4. Funcionamento e Visitação</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="spot-opening-days" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3" /> Dias de funcionamento (opcional)
                  </span>
                </label>
                <input
                  id="spot-opening-days"
                  type="text"
                  value={formData.opening_days}
                  onChange={(e) => setFormData((prev) => ({ ...prev, opening_days: e.target.value }))}
                  placeholder="Ex.: Quarta a domingo (fechado às terças)"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-hours" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Horário de funcionamento (opcional)
                  </span>
                </label>
                <input
                  id="spot-hours"
                  type="text"
                  value={formData.hours}
                  onChange={(e) => setFormData((prev) => ({ ...prev, hours: e.target.value }))}
                  placeholder="Ex.: 09h00 às 17h00"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-entry-fee" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Ticket className="w-3 h-3" /> Valor de entrada (opcional)
                  </span>
                </label>
                <input
                  id="spot-entry-fee"
                  type="text"
                  value={formData.entry_fee}
                  onChange={(e) => setFormData((prev) => ({ ...prev, entry_fee: e.target.value }))}
                  placeholder="Ex.: Gratuito / R$ 80 inteira (meia R$ 40)"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-free-entry" className={labelClass}>
                  Gratuidade / Meia-entrada (opcional)
                </label>
                <input
                  id="spot-free-entry"
                  type="text"
                  value={formData.free_entry_info}
                  onChange={(e) => setFormData((prev) => ({ ...prev, free_entry_info: e.target.value }))}
                  placeholder="Ex.: Entrada gratuita às quartas / Moradores isentos..."
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-parking" className={labelClass}>
                  Estacionamento (opcional)
                </label>
                <input
                  id="spot-parking"
                  type="text"
                  value={formData.parking_info}
                  onChange={(e) => setFormData((prev) => ({ ...prev, parking_info: e.target.value }))}
                  placeholder="Ex.: Estacionamento pago no local / Vagas na via..."
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-duration" className={labelClass}>
                  Tempo médio de visitação (opcional)
                </label>
                <input
                  id="spot-duration"
                  type="text"
                  value={formData.average_visit_duration}
                  onChange={(e) => setFormData((prev) => ({ ...prev, average_visit_duration: e.target.value }))}
                  placeholder="Ex.: 1h30 a 2h30"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-visitation-status" className={labelClass}>
                  Status de funcionamento / visitação (opcional)
                </label>
                <select
                  id="spot-visitation-status"
                  value={formData.visitation_status}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      visitation_status: e.target.value as SpotVisitationStatus | '',
                    }))
                  }
                  className={inputClass}
                >
                  <option value="">Não informado</option>
                  {VISITATION_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* 5. Contatos Oficiais, Guia e Acessibilidade */}
          <section className={sectionClass}>
            <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
              <Globe className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
              <span>5. Canais Oficiais, Dica do Guia e Acessibilidade</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="spot-website" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Globe className="w-3 h-3" /> Site oficial (opcional)
                  </span>
                </label>
                <input
                  id="spot-website"
                  type="url"
                  value={formData.website}
                  onChange={(e) => setFormData((prev) => ({ ...prev, website: e.target.value }))}
                  placeholder="https://..."
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-phone" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3 h-3" /> Telefone / contato (opcional)
                  </span>
                </label>
                <input
                  id="spot-phone"
                  type="text"
                  value={formData.phone}
                  onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="(12) 3662-0000"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-instagram" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Instagram className="w-3 h-3" /> Instagram oficial (opcional)
                  </span>
                </label>
                <input
                  id="spot-instagram"
                  type="text"
                  value={formData.instagram}
                  onChange={(e) => setFormData((prev) => ({ ...prev, instagram: e.target.value }))}
                  placeholder="@perfiloficial"
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-3">
                <label htmlFor="spot-tourist-tip" className={labelClass}>
                  Dica especial do guia turístico (opcional)
                </label>
                <textarea
                  id="spot-tourist-tip"
                  rows={2}
                  value={formData.tourist_tip}
                  onChange={(e) => setFormData((prev) => ({ ...prev, tourist_tip: e.target.value }))}
                  placeholder="Orientação prática e real para quem visita o local..."
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-3">
                <label htmlFor="spot-accessibility" className={labelClass}>
                  <span className="inline-flex items-center gap-1">
                    <Accessibility className="w-3 h-3" /> Informações de acessibilidade (opcional)
                  </span>
                </label>
                <textarea
                  id="spot-accessibility"
                  rows={2}
                  value={formData.accessibility_info}
                  onChange={(e) => setFormData((prev) => ({ ...prev, accessibility_info: e.target.value }))}
                  placeholder="Rampas, estacionamento acessível, trilhas pavimentadas, banheiros adaptados..."
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-3">
                <label htmlFor="spot-recommendations" className={labelClass}>
                  Recomendações para visitantes (opcional)
                </label>
                <textarea
                  id="spot-recommendations"
                  rows={2}
                  value={formData.visitor_recommendations}
                  onChange={(e) => setFormData((prev) => ({ ...prev, visitor_recommendations: e.target.value }))}
                  placeholder="Calçados recomendados, agasalho, melhor horário, compra antecipada..."
                  className={inputClass}
                />
              </div>

              <div className="md:col-span-3">
                <label htmlFor="spot-important-notes" className={labelClass}>
                  Observações importantes (opcional)
                </label>
                <textarea
                  id="spot-important-notes"
                  rows={2}
                  value={formData.important_notes}
                  onChange={(e) => setFormData((prev) => ({ ...prev, important_notes: e.target.value }))}
                  placeholder="Regras de visitação, avisos sazonais, acesso por estrada de terra, etc."
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* 6. Curadoria, Verificação e Publicação */}
          <section className={sectionClass}>
            <div className="flex items-center gap-2 text-sm font-black text-zinc-900 admin-dark:text-white">
              <BookOpen className="w-4 h-4 text-blue-600 admin-dark:text-blue-400" />
              <span>6. Curadoria, Fonte e Publicação</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="spot-info-source" className={labelClass}>
                  Fonte de referência das informações (opcional)
                </label>
                <input
                  id="spot-info-source"
                  type="text"
                  value={formData.info_source}
                  onChange={(e) => setFormData((prev) => ({ ...prev, info_source: e.target.value }))}
                  placeholder="Ex.: Site oficial / Prefeitura de Campos do Jordão"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="spot-last-verified" className={labelClass}>
                  Data da última verificação (opcional)
                </label>
                <input
                  id="spot-last-verified"
                  type="date"
                  value={formData.last_verified_at ? formData.last_verified_at.slice(0, 10) : ''}
                  onChange={(e) => setFormData((prev) => ({ ...prev, last_verified_at: e.target.value }))}
                  className={inputClass}
                />
              </div>
            </div>
          </section>
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 bg-white admin-dark:bg-[#0A0A0D] border-t border-zinc-200 admin-dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={savingMode !== null}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-zinc-200 admin-dark:border-white/[0.12] text-zinc-700 admin-dark:text-zinc-300 hover:bg-zinc-100 admin-dark:hover:bg-white/10 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
          >
            Cancelar
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={savingMode !== null || uploadingImage}
              onClick={() => handleSave('draft')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 admin-dark:bg-amber-500/20 admin-dark:hover:bg-amber-500/30 admin-dark:text-amber-200 text-xs sm:text-sm font-black transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingMode === 'draft' && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Salvar como Rascunho</span>
            </button>

            <button
              type="button"
              disabled={savingMode !== null || uploadingImage}
              onClick={() => handleSave('published')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-black shadow-lg shadow-blue-600/25 transition-all cursor-pointer disabled:opacity-50"
            >
              {savingMode === 'published' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Salvar e Publicar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
