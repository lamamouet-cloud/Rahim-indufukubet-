import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ExternalLink,
  Megaphone,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Users,
} from 'lucide-react';
import type { ThemeConfig } from '../data/themes';
import type {
  AdCampaignRecord,
  CommunityChatMessage,
  CommunityOverviewData,
  FootballOddsSelection,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';

interface CommunityHubProps {
  theme: ThemeConfig;
  user: UserAccount;
  onUserUpdated: (u: UserAccount) => void;
  onLoadSelectionsToSlip: (selections: FootballOddsSelection[]) => void;
}

type CommunityTab = 'RANKING_COUPONS' | 'CHAT' | 'ADS';

function safeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function safeImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function CommunityHub({
  theme,
  user,
  onUserUpdated,
  onLoadSelectionsToSlip,
}: CommunityHubProps) {
  const [tab, setTab] = useState<CommunityTab>('RANKING_COUPONS');
  const [overview, setOverview] = useState<CommunityOverviewData | null>(null);
  const [messages, setMessages] = useState<CommunityChatMessage[]>([]);
  const [myCampaigns, setMyCampaigns] = useState<AdCampaignRecord[]>([]);
  const [activeCampaigns, setActiveCampaigns] = useState<AdCampaignRecord[]>([]);
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Chat state
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  // Ad submission state
  const [adTitle, setAdTitle] = useState('');
  const [adDescription, setAdDescription] = useState('');
  const [adTargetUrl, setAdTargetUrl] = useState('');
  const [adImageUrl, setAdImageUrl] = useState('');
  const [adBudget, setAdBudget] = useState('1000');
  const [adDuration, setAdDuration] = useState('24');
  const [submittingAd, setSubmittingAd] = useState(false);

  const isModerator =
    user.role === 'developer' ||
    user.role === 'admin';

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, ch, ads] = await Promise.all([
        apiRequest<CommunityOverviewData>('/api/community/overview'),
        apiRequest<{
          messages: CommunityChatMessage[];
          online: { count: number; users: Array<{ userId: string; username: string; role: string }> };
        }>('/api/chat/messages'),
        apiRequest<{
          myCampaigns: AdCampaignRecord[];
          activeCampaigns: AdCampaignRecord[];
        }>('/api/ads'),
      ]);
      setOverview(ov);
      setMessages(ch.messages ?? []);
      setMyCampaigns(ads.myCampaigns ?? []);
      setActiveCampaigns(ads.activeCampaigns ?? []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger l’espace communauté.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Listen to WebSocket events dispatched by App.tsx
  useEffect(() => {
    const onNewChat = (ev: Event) => {
      const custom = ev as CustomEvent<CommunityChatMessage>;
      if (!custom.detail?.id) return;
      setMessages((prev) =>
        prev.some((m) => m.id === custom.detail.id)
          ? prev
          : [...prev.slice(-79), custom.detail]
      );
    };
    const onDeletedChat = (ev: Event) => {
      const custom = ev as CustomEvent<{ id: string }>;
      if (!custom.detail?.id) return;
      setMessages((prev) => prev.filter((m) => m.id !== custom.detail.id));
    };
    const onAdUpdated = () => {
      void loadAll();
    };

    window.addEventListener('indufuku:chat-message', onNewChat);
    window.addEventListener('indufuku:chat-deleted', onDeletedChat);
    window.addEventListener('indufuku:ads-updated', onAdUpdated);
    return () => {
      window.removeEventListener('indufuku:chat-message', onNewChat);
      window.removeEventListener('indufuku:chat-deleted', onDeletedChat);
      window.removeEventListener('indufuku:ads-updated', onAdUpdated);
    };
  }, [loadAll]);

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean || sendingChat) return;
    setError(null);
    setSendingChat(true);
    try {
      const res = await apiRequest<{ message: CommunityChatMessage }>(
        '/api/chat/messages',
        {
          method: 'POST',
          body: { message: clean },
        }
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id)
          ? prev
          : [...prev.slice(-79), res.message]
      );
      setChatInput('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Envoi du message impossible.'
      );
    } finally {
      setSendingChat(false);
    }
  };

  const handleDeleteChat = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/admin/chat/messages/${id}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Suppression impossible.'
      );
    }
  };

  const handleSubmitAd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const budgetFcfa = Math.floor(Number(adBudget) || 0);
    const durationHours = Math.floor(Number(adDuration) || 24);
    if (budgetFcfa < 500) {
      setError('Le budget minimum de diffusion est de 500 FCFA.');
      return;
    }
    setSubmittingAd(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        user: UserAccount;
        message: string;
      }>('/api/ads', {
        method: 'POST',
        body: {
          title: adTitle.trim(),
          description: adDescription.trim(),
          targetUrl: adTargetUrl.trim(),
          imageUrl: adImageUrl.trim() || null,
          budgetFcfa,
          durationHours,
        },
      });
      onUserUpdated(res.user);
      setFeedback(res.message);
      setAdTitle('');
      setAdDescription('');
      setAdTargetUrl('');
      setAdImageUrl('');
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Soumission publicitaire refusée.'
      );
    } finally {
      setSubmittingAd(false);
    }
  };

  const handleLoadSelections = (
    selections: FootballOddsSelection[],
    label: string
  ) => {
    if (!selections || selections.length === 0) return;
    onLoadSelectionsToSlip(selections);
    setFeedback(`Coupon « ${label} » chargé dans votre ticket !`);
  };

  const onlineUsers = overview?.onlineUsers ?? [];
  const players = overview?.players ?? [];
  const adminCoupons = overview?.adminCoupons ?? [];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header opaque Communauté & Hors-Jeu */}
      <section className={`rounded-2xl border p-4 sm:p-5 ${theme.cardClass}`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] text-[10px] font-black uppercase tracking-wider">
                Espace Hors-Jeu Officiel
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[#10B981] text-[#080D1A] text-[10px] font-black">
                <Users className="w-3 h-3" aria-hidden="true" />
                <span>{overview?.onlineCount ?? onlineUsers.length} en ligne</span>
              </span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold">
              Communauté, Classements, Coupons &amp; Diffusion
            </h1>
            <p className={`text-xs sm:text-sm ${theme.textSecondaryClass}`}>
              Consultez les performances des joueurs validés, chargez les coupons
              officiels en 1 clic, discutez en direct et diffusez vos annonces.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['RANKING_COUPONS', 'Gains & Coupons', Award],
                ['CHAT', `Chat en ligne (${messages.length})`, MessageSquare],
                ['ADS', `Diffusion & Pubs (${activeCampaigns.length})`, Megaphone],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  tab === id ? theme.accentBgClass : theme.buttonSecondaryClass
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Bannière dédiée Diffusion & Publicités visible dès l'accueil Communauté */}
      {tab !== 'ADS' && (
        <div className="rounded-2xl border border-[#F59E0B] bg-[#1E293B] text-[#FFFFFF] p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F59E0B] text-[#111827] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold">
                Espace Diffusion &amp; Publicités (dès 500 FCFA)
              </h2>
              <p className="text-xs text-[#CBD5E1]">
                Promouvez votre canal, groupe de pronostics ou service devant tous les joueurs connectés.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTab('ADS')}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#111827] text-xs font-black whitespace-nowrap cursor-pointer shrink-0"
          >
            Diffuser une publicité
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs sm:text-sm font-semibold text-[#B9141C]"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center gap-2 ${theme.accentSoftClass}`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className={`rounded-2xl border p-8 text-center text-sm font-bold ${theme.cardClass}`}>
          Chargement de la communauté...
        </div>
      ) : null}

      {/* TAB 1 : GAINS, JOUEURS & COUPONS OFFICIELS */}
      {tab === 'RANKING_COUPONS' && overview && (
        <div className="space-y-6">
          {/* Coupons officiels Admin */}
          <section className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${theme.cardClass}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#10B981]" aria-hidden="true" />
                <h2 className="font-display text-base sm:text-lg font-extrabold">
                  Coupons Officiels Proposés par l’Administration ({adminCoupons.length})
                </h2>
              </div>
            </div>

            {adminCoupons.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun coupon officiel publié pour le moment.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {adminCoupons.map((cp) => (
                  <div
                    key={cp.id}
                    className={`rounded-xl border p-4 space-y-3 flex flex-col justify-between ${theme.cardMutedClass}`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#10B981] text-[#080D1A] text-[10px] font-black uppercase">
                          Officiel · {cp.shareCode}
                        </span>
                        <span className="font-mono-tabular text-sm font-black text-[#D91B24]">
                          Cote x{Number(cp.totalOdds).toFixed(2)}
                        </span>
                      </div>
                      <h3 className="font-bold text-sm">{cp.title}</h3>
                      {cp.description && (
                        <p className={`text-xs ${theme.textSecondaryClass}`}>
                          {cp.description}
                        </p>
                      )}
                      <div className="space-y-1 pt-1">
                        {(cp.selections ?? []).slice(0, 5).map((sel, i) => (
                          <div
                            key={`${cp.id}-${i}`}
                            className="text-[11px] flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-1"
                          >
                            <span className="truncate font-semibold">
                              {sel.matchLabel} · {sel.selectionLabel}
                            </span>
                            <span className="font-mono-tabular font-bold shrink-0">
                              {Number(sel.odds).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleLoadSelections(cp.selections, cp.title)}
                      className="w-full min-h-[44px] rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ticket className="w-4 h-4" aria-hidden="true" />
                      <span>Charger dans mon coupon</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Tableau des gains des joueurs validés & leurs statistiques/coupons */}
          <section className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${theme.cardClass}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#F59E0B]" aria-hidden="true" />
                <h2 className="font-display text-base sm:text-lg font-extrabold">
                  Tableau des Gains &amp; Statistiques Joueurs ({players.length})
                </h2>
              </div>
              <span className={`text-xs ${theme.textSecondaryClass}`}>
                Cliquez sur un joueur pour consulter et copier ses coupons récents
              </span>
            </div>

            <div className="space-y-2.5">
              {players.map((p, idx) => {
                const isExpanded = expandedPlayerId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`rounded-xl border p-3.5 space-y-3 ${theme.cardMutedClass}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-[#FACC15] font-mono-tabular font-black text-xs flex items-center justify-center shrink-0">
                          #{idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-sm truncate">
                              {p.username}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-[#0F172A] text-[#FFFFFF] text-[10px] font-bold">
                              {p.rank}
                            </span>
                          </div>
                          <div className={`text-[11px] font-mono-tabular ${theme.textSecondaryClass}`}>
                            {p.totalWins}V / {p.totalLosses}D ({p.winRate}% réussite) ·{' '}
                            {p.loyaltyPoints} pts fidélité · {p.freePoints} pts jeu
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <div className="text-[10px] uppercase font-bold text-[#64748B]">
                            Gains cumulés
                          </div>
                          <div className="font-mono-tabular text-sm font-black text-[#059669]">
                            {formatFcfa(p.totalWonFcfa)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPlayerId(isExpanded ? null : p.id)
                          }
                          className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer whitespace-nowrap ${theme.buttonSecondaryClass}`}
                        >
                          {isExpanded
                            ? 'Masquer coupons'
                            : `Voir coupons (${p.recentCoupons.length})`}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pt-2 border-t border-[#CBD5E1] space-y-2">
                        {p.recentCoupons.length === 0 ? (
                          <p className={`text-xs ${theme.textSecondaryClass}`}>
                            Aucun coupon public récent pour ce joueur.
                          </p>
                        ) : (
                          p.recentCoupons.map((cp) => (
                            <div
                              key={cp.id}
                              className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${theme.cardClass}`}
                            >
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono-tabular font-bold">
                                    {cp.bookingCode || cp.id}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-[#1E293B] text-[#FFFFFF] text-[10px] font-bold">
                                    {cp.status}
                                  </span>
                                  <span className="font-mono-tabular font-extrabold text-[#D91B24]">
                                    Cote x{Number(cp.totalOdds).toFixed(2)}
                                  </span>
                                </div>
                                <div className={theme.textSecondaryClass}>
                                  Mise : {formatFcfa(cp.stakeFcfa)} · Gain pot. :{' '}
                                  {formatFcfa(cp.potentialWinFcfa)}
                                  {cp.payoutFcfa > 0
                                    ? ` · Payé : ${formatFcfa(cp.payoutFcfa)}`
                                    : ''}
                                </div>
                              </div>
                              {cp.selections?.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleLoadSelections(
                                      cp.selections,
                                      `${p.username} (${cp.bookingCode || cp.id})`
                                    )
                                  }
                                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold whitespace-nowrap cursor-pointer shrink-0"
                                >
                                  Charger dans mon coupon
                                </button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2 : CHAT EN LIGNE ENTRE JOUEURS CONNECTÉS */}
      {tab === 'CHAT' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Liste des joueurs réellement en ligne */}
          <aside className={`lg:col-span-4 rounded-2xl border p-4 space-y-3 ${theme.cardClass}`}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-extrabold flex items-center gap-2">
                <Users className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                <span>Utilisateurs connectés ({onlineUsers.length})</span>
              </h2>
              <button
                type="button"
                onClick={() => void loadAll()}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                Actualiser
              </button>
            </div>
            {onlineUsers.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun autre membre connecté sur le WebSocket en ce moment.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-96 overflow-y-auto">
                {onlineUsers.map((ou) => (
                  <div
                    key={ou.userId}
                    className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs ${theme.cardMutedClass}`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] shrink-0" />
                      <span className="font-bold truncate">{ou.username}</span>
                    </div>
                    <span className="text-[10px] font-mono-tabular uppercase px-2 py-0.5 rounded bg-[#0F172A] text-[#FFFFFF]">
                      {ou.role === 'admin' || ou.role === 'developer'
                        ? 'ADMIN'
                        : 'JOUEUR'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </aside>

          {/* Fil de discussion temps réel */}
          <section className={`lg:col-span-8 rounded-2xl border flex flex-col overflow-hidden ${theme.cardClass}`}>
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
              <div className="font-display text-sm font-extrabold flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#D91B24]" aria-hidden="true" />
                <span>Session Chat En Direct INDUFUKUBET</span>
              </div>
              <span className={`text-[11px] ${theme.textSecondaryClass}`}>
                Temps réel authentifié
              </span>
            </div>

            <div className="p-4 space-y-2.5 h-96 overflow-y-auto bg-[#0B1220] text-[#FFFFFF]">
              {messages.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">
                  Aucun message pour l’instant. Lancez la discussion avec la communauté !
                </p>
              ) : (
                messages.map((m) => {
                  const isMine = m.userId === user.id;
                  return (
                    <div
                      key={m.id}
                      className={`rounded-xl border p-3 text-xs space-y-1 ${
                        isMine
                          ? 'bg-[#1E293B] border-[#334155] ml-6'
                          : 'bg-[#111827] border-[#1E293B] mr-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-[#FFFFFF]">
                            {m.username}
                          </span>
                          {m.roleTag === 'ADMIN' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#D91B24] text-[#FFFFFF] text-[9px] font-black">
                              ADMIN
                            </span>
                          )}
                          <span className="text-[10px] font-mono-tabular text-[#94A3B8]">
                            {new Date(m.createdAt).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        {isModerator && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteChat(m.id)}
                            aria-label="Supprimer le message"
                            className="p-1 rounded bg-[#7F1D1D] text-[#FFFFFF] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="text-[#E2E8F0] whitespace-pre-wrap break-words">
                        {m.message}
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3.5 border-t border-[#E5E7EB] flex items-center gap-2"
            >
              <input
                type="text"
                maxLength={400}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Écrire un message à la communauté (max 400 car.)..."
                className={`flex-1 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm ${theme.inputClass}`}
              />
              <button
                type="submit"
                disabled={sendingChat || !chatInput.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:bg-[#F09BA0]"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>Envoyer</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB 3 : DIFFUSION & PUBLICITÉS */}
      {tab === 'ADS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Formulaire de diffusion */}
          <form
            onSubmit={handleSubmitAd}
            className={`lg:col-span-5 rounded-2xl border p-4 sm:p-5 space-y-3.5 ${theme.cardClass}`}
          >
            <div className="flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-[#F59E0B]" aria-hidden="true" />
              <h2 className="font-display text-base font-extrabold">
                Diffuser une publicité
              </h2>
            </div>
            <p className={`text-xs ${theme.textSecondaryClass}`}>
              Votre annonce est vérifiée par l’administration avant publication. En cas de refus, votre budget est intégralement remboursé.
            </p>

            <div className="space-y-2.5 text-xs">
              <input
                required
                minLength={3}
                value={adTitle}
                onChange={(e) => setAdTitle(e.target.value)}
                placeholder="Titre de l’annonce (ex: Canal VIP Pronos)"
                className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
              />
              <textarea
                required
                minLength={6}
                rows={3}
                value={adDescription}
                onChange={(e) => setAdDescription(e.target.value)}
                placeholder="Description claire de votre offre ou événement..."
                className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
              />
              <input
                type="url"
                value={adTargetUrl}
                onChange={(e) => setAdTargetUrl(e.target.value)}
                placeholder="Lien cible optionnel (https://...)"
                className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
              />
              <input
                type="url"
                value={adImageUrl}
                onChange={(e) => setAdImageUrl(e.target.value)}
                placeholder="URL image / bannière optionnelle (https://...)"
                className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-bold">Budget (min 500 F)</span>
                  <input
                    type="number"
                    min={500}
                    step={100}
                    required
                    value={adBudget}
                    onChange={(e) => setAdBudget(e.target.value)}
                    className={`w-full rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-bold">Durée (heures)</span>
                  <select
                    value={adDuration}
                    onChange={(e) => setAdDuration(e.target.value)}
                    className={`w-full rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
                  >
                    <option value="12">12 heures</option>
                    <option value="24">24 heures</option>
                    <option value="72">72 heures</option>
                    <option value="168">7 jours</option>
                  </select>
                </label>
              </div>
            </div>

            <div className={`text-[11px] font-mono-tabular ${theme.textSecondaryClass}`}>
              Solde retirable disponible :{' '}
              <strong>{formatFcfa(user.availableFcfa)}</strong>
            </div>

            <button
              type="submit"
              disabled={submittingAd}
              className="w-full min-h-[44px] rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-extrabold cursor-pointer disabled:bg-[#F09BA0]"
            >
              {submittingAd
                ? 'Soumission en cours...'
                : `Soumettre & Payer (${formatFcfa(Number(adBudget || 0))})`}
            </button>
          </form>

          {/* Annonces Actives & Mes Campagnes */}
          <div className="lg:col-span-7 space-y-5">
            <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${theme.cardClass}`}>
              <h2 className="font-display text-base font-extrabold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                <span>Annonces Diffusées En Ligne ({activeCampaigns.length})</span>
              </h2>
              {activeCampaigns.length === 0 ? (
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Aucune annonce active pour le moment. Soyez le premier à diffuser !
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeCampaigns.map((ad) => {
                    const imgSrc = safeImageSrc(ad.imageUrl);
                    const href = safeExternalUrl(ad.targetUrl);
                    return (
                      <div
                        key={ad.id}
                        className={`rounded-xl border p-3.5 space-y-2 flex flex-col justify-between ${theme.cardMutedClass}`}
                      >
                        <div className="space-y-2">
                          {imgSrc && (
                            <img
                              src={imgSrc}
                              alt={ad.title}
                              className="w-full h-32 object-cover rounded-lg border border-[#E5E7EB]"
                            />
                          )}
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="font-bold uppercase px-2 py-0.5 rounded bg-[#10B981] text-[#080D1A]">
                              Sponsorisé
                            </span>
                            <span className={theme.textSecondaryClass}>
                              par {ad.username}
                            </span>
                          </div>
                          <h3 className="font-extrabold text-sm">{ad.title}</h3>
                          <p className={`text-xs ${theme.textSecondaryClass}`}>
                            {ad.description}
                          </p>
                        </div>
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0F172A] text-[#FFFFFF] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                          >
                            <span>Visiter</span>
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${theme.cardClass}`}>
              <h2 className="font-display text-sm font-extrabold">
                Mes Campagnes Publicitaires ({myCampaigns.length})
              </h2>
              {myCampaigns.length === 0 ? (
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Vous n’avez pas encore soumis d’annonce.
                </p>
              ) : (
                <div className="space-y-2">
                  {myCampaigns.map((ad) => (
                    <div
                      key={ad.id}
                      className={`rounded-xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2 ${theme.cardMutedClass}`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold truncate">{ad.title}</div>
                        <div className={`font-mono-tabular ${theme.textSecondaryClass}`}>
                          Budget : {formatFcfa(ad.budgetFcfa)} · {ad.durationHours}h
                          {ad.adminNote ? ` · Note : ${ad.adminNote}` : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg font-extrabold whitespace-nowrap ${
                          ad.status === 'ACTIVE'
                            ? 'bg-[#10B981] text-[#080D1A]'
                            : ad.status === 'REFUSE'
                              ? 'bg-[#D91B24] text-[#FFFFFF]'
                              : 'bg-[#F59E0B] text-[#111827]'
                        }`}
                      >
                        {ad.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
