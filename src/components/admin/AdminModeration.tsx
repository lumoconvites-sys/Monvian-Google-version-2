import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Search,
  RefreshCw,
  Trash2,
  Heart,
  MessageCircle,
  Eye,
  Image as ImageIcon,
  Film,
  MapPin,
  Clock,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { getFreshAdminAuthHeaders } from '../../utils/adminAuthHeaders';

interface ModeratedPost {
  id: string;
  userId?: string;
  userName: string;
  userUsername?: string;
  userPhoto?: string;
  imageUrl: string;
  caption?: string;
  location?: string;
  likesCount: number;
  commentsCount: number;
  createdAt?: string;
}

interface ModeratedStory {
  id: string;
  userId?: string;
  userName: string;
  userPhoto?: string;
  mediaUrl: string;
  mediaType?: 'image' | 'video';
  caption?: string;
  location?: string;
  viewsCount: number;
  status?: string;
  createdAt?: string;
  expiresAt?: string;
}

export const AdminModeration: React.FC = () => {
  const [subTab, setSubTab] = useState<'posts' | 'stories'>('posts');
  const [posts, setPosts] = useState<ModeratedPost[]>([]);
  const [stories, setStories] = useState<ModeratedStory[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<{ type: 'posts' | 'stories'; id: string; label: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const headers = await getFreshAdminAuthHeaders();
      const [postsRes, storiesRes] = await Promise.all([
        fetch('/api/admin/community/posts', { headers, cache: 'no-store' }),
        fetch('/api/admin/community/stories', { headers, cache: 'no-store' }),
      ]);

      const postsJson = await postsRes.json().catch(() => ({}));
      const storiesJson = await storiesRes.json().catch(() => ({}));

      if (!postsRes.ok && !storiesRes.ok) {
        throw new Error(postsJson?.error || storiesJson?.error || 'Não foi possível carregar os conteúdos da comunidade.');
      }

      if (Array.isArray(postsJson?.posts)) {
        setPosts(postsJson.posts);
      }
      if (Array.isArray(storiesJson?.stories)) {
        setStories(storiesJson.stories);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Erro ao carregar moderação.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleConfirmDelete = async () => {
    if (!confirmItem) return;
    const { type, id } = confirmItem;
    setDeletingId(id);
    setFeedback(null);
    try {
      const headers = await getFreshAdminAuthHeaders();
      const res = await fetch(`/api/admin/community/${type}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Falha ao remover conteúdo.');
      }

      if (type === 'posts') {
        setPosts((prev) => prev.filter((p) => p.id !== id));
      } else {
        setStories((prev) => prev.filter((s) => s.id !== id));
      }
      setFeedback({
        type: 'success',
        message: type === 'posts' ? 'Publicação removida com sucesso.' : 'Story removido com sucesso.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Erro ao excluir registro.' });
    } finally {
      setDeletingId(null);
      setConfirmItem(null);
    }
  };

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return posts;
    return posts.filter((p) =>
      [p.userName, p.userUsername, p.caption, p.location, p.id]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [posts, search]);

  const filteredStories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stories;
    return stories.filter((s) =>
      [s.userName, s.caption, s.location, s.id, s.status]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [stories, search]);

  const formatDate = (raw?: string) => {
    if (!raw) return '—';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.03em] text-[#0D1526] admin-dark:text-white">
            Moderação de Conteúdo
          </h1>
          <p className="text-[14px] text-[#64748B] admin-dark:text-zinc-400 mt-0.5">
            Gerencie publicações e stories da comunidade diretamente no Cloud Firestore.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-white border border-slate-200/80 text-[13.5px] font-semibold text-[#0D1526] hover:bg-slate-50 admin-dark:bg-[#111114] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:hover:bg-[#18181D] transition-colors cursor-pointer self-start sm:self-auto disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl text-[13.5px] font-medium border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 admin-dark:bg-emerald-500/15 admin-dark:text-emerald-300 admin-dark:border-emerald-500/30'
              : 'bg-rose-50 text-rose-800 border-rose-200 admin-dark:bg-rose-500/15 admin-dark:text-rose-300 admin-dark:border-rose-500/30'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Sub-tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white admin-dark:bg-[#111114] p-3.5 rounded-[22px] border border-slate-200/70 admin-dark:border-white/[0.09]">
        <div className="inline-flex bg-[#F2F6FC] admin-dark:bg-[#18181D] p-1 rounded-[15px] gap-1">
          <button
            type="button"
            onClick={() => setSubTab('posts')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-[12px] text-[13.5px] font-semibold transition-all cursor-pointer ${
              subTab === 'posts'
                ? 'bg-white text-[#1668FF] shadow-xs admin-dark:bg-[#1668FF] admin-dark:text-white'
                : 'text-[#475569] hover:text-[#0D1526] admin-dark:text-zinc-400 admin-dark:hover:text-white'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Publicações ({posts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stories')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-[12px] text-[13.5px] font-semibold transition-all cursor-pointer ${
              subTab === 'stories'
                ? 'bg-white text-[#1668FF] shadow-xs admin-dark:bg-[#1668FF] admin-dark:text-white'
                : 'text-[#475569] hover:text-[#0D1526] admin-dark:text-zinc-400 admin-dark:hover:text-white'
            }`}
          >
            <Film className="w-4 h-4" />
            <span>Stories ({stories.length})</span>
          </button>
        </div>

        <div className="relative flex-1 sm:max-w-[320px]">
          <Search className="w-4 h-4 text-[#94A3B8] admin-dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por autor, legenda ou local..."
            className="w-full pl-10 pr-4 py-2.5 rounded-[14px] bg-[#F8FAFC] border border-slate-200/80 text-[13.5px] text-[#0D1526] placeholder:text-[#94A3B8] admin-dark:bg-[#18181D] admin-dark:border-white/[0.10] admin-dark:text-white admin-dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#1668FF]/25"
          />
        </div>
      </div>

      {/* Content Grid */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#64748B] admin-dark:text-zinc-400">
          <RefreshCw className="w-6 h-6 animate-spin text-[#1668FF] admin-dark:text-blue-400" />
          <span className="text-[13.5px] font-medium">Carregando conteúdos da comunidade...</span>
        </div>
      ) : subTab === 'posts' ? (
        filteredPosts.length === 0 ? (
          <div className="bg-white admin-dark:bg-[#111114] rounded-[24px] border border-slate-200/70 admin-dark:border-white/[0.09] p-12 text-center text-[#64748B] admin-dark:text-zinc-400">
            Nenhuma publicação encontrada.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPosts.map((post) => (
              <div
                key={post.id}
                className="bg-white admin-dark:bg-[#111114] rounded-[22px] border border-slate-200/75 admin-dark:border-white/[0.09] overflow-hidden flex flex-col shadow-xs admin-dark:shadow-none"
              >
                <div className="relative aspect-[4/3] bg-slate-100 admin-dark:bg-[#18181D] overflow-hidden">
                  {post.imageUrl ? (
                    <img
                      src={post.imageUrl}
                      alt={post.caption || post.userName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 admin-dark:text-zinc-600">
                      <ImageIcon className="w-8 h-8" />
                    </div>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-bold text-[#0D1526] admin-dark:text-white truncate">
                        {post.userName || 'Explorador'}
                      </span>
                      <span className="text-[11.5px] text-[#64748B] admin-dark:text-zinc-400 shrink-0">
                        {formatDate(post.createdAt)}
                      </span>
                    </div>
                    {post.location && (
                      <div className="flex items-center gap-1 text-[12px] text-[#475569] admin-dark:text-zinc-400">
                        <MapPin className="w-3.5 h-3.5 text-[#1668FF] admin-dark:text-blue-400 shrink-0" />
                        <span className="truncate">{post.location}</span>
                      </div>
                    )}
                    {post.caption && (
                      <p className="text-[13px] text-[#334155] admin-dark:text-zinc-300 line-clamp-2">{post.caption}</p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 admin-dark:border-white/[0.08] flex items-center justify-between">
                    <div className="flex items-center gap-3 text-[12.5px] text-[#64748B] admin-dark:text-zinc-400 font-medium">
                      <span className="inline-flex items-center gap-1">
                        <Heart className="w-3.5 h-3.5 text-rose-500" />
                        {post.likesCount}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageCircle className="w-3.5 h-3.5 text-[#1668FF] admin-dark:text-blue-400" />
                        {post.commentsCount}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={deletingId === post.id}
                      onClick={() =>
                        setConfirmItem({
                          type: 'posts',
                          id: post.id,
                          label: `publicação de ${post.userName || 'Explorador'}`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 admin-dark:bg-rose-500/15 admin-dark:text-rose-400 admin-dark:hover:bg-rose-500/25 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredStories.length === 0 ? (
        <div className="bg-white admin-dark:bg-[#111114] rounded-[24px] border border-slate-200/70 admin-dark:border-white/[0.09] p-12 text-center text-[#64748B] admin-dark:text-zinc-400">
          Nenhum story encontrado.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredStories.map((story) => (
            <div
              key={story.id}
              className="bg-white admin-dark:bg-[#111114] rounded-[22px] border border-slate-200/75 admin-dark:border-white/[0.09] overflow-hidden flex flex-col shadow-xs admin-dark:shadow-none"
            >
              <div className="relative aspect-[4/3] bg-slate-100 admin-dark:bg-[#18181D] overflow-hidden">
                {story.mediaUrl ? (
                  story.mediaType === 'video' ? (
                    <video
                      src={story.mediaUrl}
                      className="w-full h-full object-cover"
                      muted
                      playsInline
                    />
                  ) : (
                    <img
                      src={story.mediaUrl}
                      alt={story.caption || story.userName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400 admin-dark:text-zinc-600">
                    <Film className="w-8 h-8" />
                  </div>
                )}
                {story.status && (
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/65 text-white text-[11px] font-semibold uppercase tracking-wide">
                    {story.status}
                  </span>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-bold text-[#0D1526] admin-dark:text-white truncate">
                      {story.userName || 'Explorador'}
                    </span>
                    <span className="text-[11.5px] text-[#64748B] admin-dark:text-zinc-400 shrink-0 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatDate(story.createdAt)}
                    </span>
                  </div>
                  {story.location && (
                    <div className="flex items-center gap-1 text-[12px] text-[#475569] admin-dark:text-zinc-400">
                      <MapPin className="w-3.5 h-3.5 text-[#1668FF] admin-dark:text-blue-400 shrink-0" />
                      <span className="truncate">{story.location}</span>
                    </div>
                  )}
                  {story.caption && (
                    <p className="text-[13px] text-[#334155] admin-dark:text-zinc-300 line-clamp-2">{story.caption}</p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 admin-dark:border-white/[0.08] flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#64748B] admin-dark:text-zinc-400 font-medium">
                    <Eye className="w-3.5 h-3.5 text-[#1668FF] admin-dark:text-blue-400" />
                    {story.viewsCount} visualizações
                  </span>

                  <button
                    type="button"
                    disabled={deletingId === story.id}
                    onClick={() =>
                      setConfirmItem({
                        type: 'stories',
                        id: story.id,
                        label: `story de ${story.userName || 'Explorador'}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 admin-dark:bg-rose-500/15 admin-dark:text-rose-400 admin-dark:hover:bg-rose-500/25 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remover</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Confirm Deletion Modal */}
      {confirmItem && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-[4px] flex items-center justify-center p-4">
          <div className="bg-white admin-dark:bg-[#111114] rounded-[24px] max-w-md w-full p-6 shadow-xl border border-slate-200/80 admin-dark:border-white/[0.10] space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 admin-dark:bg-rose-500/15 admin-dark:text-rose-400 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-[#0D1526] admin-dark:text-white">Confirmar remoção</h3>
                <p className="text-[13px] text-[#64748B] admin-dark:text-zinc-400">
                  Deseja remover permanentemente esta {confirmItem.label}?
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="px-4 py-2 rounded-xl text-[13.5px] font-semibold text-[#475569] hover:bg-slate-100 admin-dark:text-zinc-300 admin-dark:hover:bg-[#18181D] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-xl text-[13.5px] font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors cursor-pointer disabled:opacity-60"
              >
                {deletingId ? 'Removendo...' : 'Remover'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
