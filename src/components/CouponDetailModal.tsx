import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Copy,
  Receipt,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  CashOutQuote,
  OddsFormat,
  SportsTicket,
  SportsTicketStatus,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { calcImpliedProbPercent, formatDisplayOdds } from '../utils/odds';
import { formatFcfa } from '../utils/phonetics';

export function getTicketStatusBadge(status: SportsTicketStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'GAGNANT':
      return {
        label: 'GAGNÉ',
        classes:
          'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      };
    case 'PERDANT':
      return {
        label: 'PERDU',
        classes: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
      };
    case 'EN_COURS':
      return {
        label: 'EN COURS',
        classes: 'border-sky-500/40 bg-sky-500/15 text-sky-600 dark:text-sky-400',
      };
    case 'VALIDE':
      return {
        label: 'VALIDÉ',
        classes: 'border-sky-500/40 bg-sky-500/15 text-sky-600 dark:text-sky-400',
      };
    case 'REMBOURSE':
      return {
        label: 'REMBOURSÉ',
        classes:
          'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400',
      };
    case 'CASH_OUT':
      return {
        label: 'RACHETÉ / CASH OUT',
        classes:
          'border-purple-500/40 bg-purple-500/15 text-purple-600 dark:text-purple-400',
      };
    case 'ANNULE':
      return {
        label: 'ANNULÉ',
        classes:
          'border-slate-500/40 bg-slate-500/15 text-slate-600 dark:text-slate-400',
      };
    case 'EN_VERIFICATION':
      return {
        label: 'EN VÉRIFICATION',
        classes:
          'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400',
      };
    default:
      return {
        label: 'EN ATTENTE',
        classes:
          'border-orange-500/40 bg-orange-500/15 text-orange-600 dark:text-orange-400',
      };
  }
}

export function getTicketStatusDescription(status: string): string {
  switch (status) {
    case 'GAGNE':
    case 'GAGNANT':
      return 'Toutes vos sélections ont été confirmées gagnantes. Vos gains ont été automatiquement crédités sur votre compte.';
    case 'PERDU':
    case 'PERDANT':
      return 'Une ou plusieurs sélections n’ont pas abouti sur ce coupon.';
    case 'EN_COURS':
      return 'Une ou plusieurs rencontres de votre coupon se disputent actuellement en direct.';
    case 'EN_VERIFICATION':
      return 'Les résultats officiels sont en cours de vérification automatique avant confirmation finale.';
    case 'ANNULE':
      return 'Le coupon a été annulé conformément aux règles sportives ou par l’administration. Votre mise a été intégralement restituée.';
    case 'REMBOURSE':
      return 'Rencontre reportée, interrompue ou déclarée nulle : mise remboursée sur votre solde.';
    case 'CASH_OUT':
      return 'Ce coupon a fait l’objet d’un rachat anticipé (Cash Out). Le montant convenu a été immédiatement crédité.';
    case 'EN_ATTENTE':
    default:
      return 'En attente du coup d’envoi officiel des rencontres associées.';
  }
}

function getBetTypeLabel(ticket: SportsTicket): string {
  switch (ticket.betType) {
    case 'SYSTEM':
      return `Système ${ticket.systemSize ?? 2}/${ticket.selections.length}`;
    case 'BET_BUILDER':
      return `MyMatch (${ticket.selections.length})`;
    case 'CONDITIONAL':
      return `Conditionnel (${ticket.selections.length})`;
    case 'SIMPLE':
      return 'Simple';
    case 'COMBINE':
      return `Combiné (${ticket.selections.length})`;
    default:
      return ticket.selections.length === 1
        ? 'Simple'
        : `Combiné (${ticket.selections.length})`;
  }
}

interface CouponDetailModalProps {
  theme: ThemeConfig;
  ticket: SportsTicket;
  oddsFormat?: OddsFormat;
  allowCashOut?: boolean;
  onClose: () => void;
  onCashOutCompleted?: (user: UserAccount, updatedTicket: SportsTicket) => void;
  onTicketDeleted?: (ticketId: string, updatedUser?: UserAccount) => void;
}

export function CouponDetailModal({
  theme,
  ticket,
  oddsFormat = 'DECIMAL',
  allowCashOut = true,
  onClose,
  onCashOutCompleted,
  onTicketDeleted,
}: CouponDetailModalProps) {
  const [currentTicket, setCurrentTicket] = useState<SportsTicket>(ticket);
  const [quote, setQuote] = useState<CashOutQuote | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [partialSubmitting, setPartialSubmitting] = useState(false);
  const [autoCoInput, setAutoCoInput] = useState(
    ticket.autoCashOutFcfa ? String(ticket.autoCashOutFcfa) : ''
  );
  const [savingAutoCo, setSavingAutoCo] = useState(false);
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [shareCode, setShareCode] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const handleShareTicket = async () => {
    if (shareCode) return;
    setSharing(true);
    try {
      const res = await apiRequest<{ shareCode: string }>(
        `/api/football/tickets/${currentTicket.id}/share`,
        { method: 'POST' }
      );
      setShareCode(res.shareCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du partage.');
    } finally {
      setSharing(false);
    }
  };

  useEffect(() => {
    setCurrentTicket(ticket);
    setConfirmStep(false);
    setConfirmDeleteStep(false);
    setAutoCoInput(ticket.autoCashOutFcfa ? String(ticket.autoCashOutFcfa) : '');
    setError(null);
    setSuccessMsg(null);
  }, [ticket.id]);

  const isOpenStatus = ['EN_ATTENTE', 'EN_COURS', 'VALIDE'].includes(
    currentTicket.status
  );

  useEffect(() => {
    if (
      !allowCashOut ||
      !isOpenStatus ||
      currentTicket.cashOutStatus === 'PENDING'
    ) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setLoadingQuote(true);
    apiRequest<{ quote: CashOutQuote }>(
      `/api/football/tickets/${currentTicket.id}/cashout-quote`
    )
      .then((res) => {
        if (!cancelled) setQuote(res.quote);
      })
      .catch(() => {
        if (!cancelled) setQuote(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingQuote(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    allowCashOut,
    currentTicket.id,
    currentTicket.status,
    currentTicket.cashOutStatus,
    currentTicket.stakeFcfa,
    isOpenStatus,
  ]);

  const handleConfirmCashOut = async () => {
    if (!quote || !quote.eligible) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        cashOutStatus: 'COMPLETED' | 'PENDING';
        offeredAmountFcfa: number;
        reference: string;
        ticket: SportsTicket;
        user: UserAccount;
      }>(`/api/football/tickets/${currentTicket.id}/cashout`, {
        method: 'POST',
        body: {
          confirm: true,
          expectedOfferFcfa: quote.offeredAmountFcfa,
          idempotencyKey: `CO-${currentTicket.id}-${Date.now()}`,
        },
      });
      setCurrentTicket(res.ticket);
      setConfirmStep(false);
      setQuote(null);
      setSuccessMsg(
        res.cashOutStatus === 'COMPLETED'
          ? `Cash Out exécuté (${res.reference}) : ${formatFcfa(res.offeredAmountFcfa)} crédités.`
          : `Demande Cash Out enregistrée (${res.reference}) pour ${formatFcfa(res.offeredAmountFcfa)}, en attente de validation.`
      );
      onCashOutCompleted?.(res.user, res.ticket);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du Cash Out.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePartialCashOut = async (portionPercent: number) => {
    setPartialSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        creditedFcfa: number;
        remainingStakeFcfa: number;
        reference: string;
        ticket: SportsTicket;
        user: UserAccount;
      }>(`/api/football/tickets/${currentTicket.id}/partial-cashout`, {
        method: 'POST',
        body: { portionPercent },
      });
      setCurrentTicket(res.ticket);
      setSuccessMsg(
        `Cash Out partiel (${portionPercent}%) encaissé : +${formatFcfa(res.creditedFcfa)}. Mise restante en jeu : ${formatFcfa(res.remainingStakeFcfa)}.`
      );
      onCashOutCompleted?.(res.user, res.ticket);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur Cash Out partiel.'
      );
    } finally {
      setPartialSubmitting(false);
    }
  };

  const handleSaveAutoCashOut = async () => {
    setSavingAutoCo(true);
    setError(null);
    setSuccessMsg(null);
    const parsed = autoCoInput.trim() ? Math.floor(Number(autoCoInput)) : null;
    try {
      const res = await apiRequest<{ ok: boolean; ticket: SportsTicket }>(
        `/api/football/tickets/${currentTicket.id}`,
        {
          method: 'PATCH',
          body: { autoCashOutFcfa: parsed },
        }
      );
      setCurrentTicket(res.ticket);
      setSuccessMsg(
        parsed
          ? `Auto Cash Out réglé à ${formatFcfa(parsed)}.`
          : 'Auto Cash Out désactivé.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur modification Auto Cash Out.'
      );
    } finally {
      setSavingAutoCo(false);
    }
  };

  const handleDeleteTicket = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        action: string;
        ticketId: string;
        refundedFcfa?: number;
        user?: UserAccount;
      }>(`/api/football/tickets/${currentTicket.id}`, {
        method: 'DELETE',
      });
      onTicketDeleted?.(currentTicket.id, res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Suppression impossible pour ce coupon.'
      );
      setConfirmDeleteStep(false);
    } finally {
      setDeleting(false);
    }
  };

  const badge = getTicketStatusBadge(currentTicket.status);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="coupon-detail-title"
      className="fixed inset-0 z-50 bg-[#090D16] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border p-5 sm:p-6 space-y-5 shadow-2xl ${theme.cardClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* En-tête */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2
                id="coupon-detail-title"
                className="font-display text-lg sm:text-xl font-extrabold truncate"
              >
                Coupon {currentTicket.id}
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${badge.classes}`}
              >
                {badge.label}
              </span>
              {currentTicket.usedSandboxFcfa && (
                <span className="px-2 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-500 text-[10px] font-bold">
                  BAC À SABLE
                </span>
              )}
              {(currentTicket.combiBoostPercent ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 text-[10px] font-bold">
                  +{currentTicket.combiBoostPercent}% MultiMax
                </span>
              )}
            </div>
            <div
              className={`text-xs flex flex-wrap items-center gap-2 ${theme.textSecondaryClass}`}
            >
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                {new Date(currentTicket.createdAt).toLocaleString('fr-FR')}
              </span>
              {currentTicket.username && (
                <span>· Joueur : {currentTicket.username}</span>
              )}
              <span>
                ·{' '}
                {currentTicket.usedSandboxFcfa
                  ? 'Mode Bac à Sable (virtuel)'
                  : currentTicket.usedBonusFcfa
                    ? 'Solde Bonus Parrainage'
                    : 'Portefeuille Réel FCFA'}
              </span>
              {currentTicket.bookingCode && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(currentTicket.bookingCode || '');
                    setSuccessMsg(`Booking Code ${currentTicket.bookingCode} copié !`);
                  }}
                  className="inline-flex items-center gap-1 font-mono-tabular font-bold underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  <span>{currentTicket.bookingCode}</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le détail du coupon"
            className={`p-2 rounded-xl border cursor-pointer shrink-0 ${theme.buttonSecondaryClass}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Explication claire du statut */}
        <div className={`rounded-xl border p-3 text-xs flex items-center gap-2.5 ${badge.classes}`}>
          <div className="font-semibold leading-relaxed">
            {getTicketStatusDescription(currentTicket.status)}
          </div>
        </div>

        {currentTicket.settlementDetail && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 space-y-0.5">
            <span className="font-bold uppercase tracking-wider text-[10px]">Information de clôture :</span>
            <p className="font-medium">{currentTicket.settlementDetail}</p>
          </div>
        )}

        {/* Rencontres sélectionnées */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider opacity-75">
            Rencontres sélectionnées ({currentTicket.selections.length})
          </h3>
          <div className="space-y-2">
            {currentTicket.selections.map((sel, idx) => (
              <div
                key={`${sel.matchId}-${idx}`}
                className={`rounded-xl border p-3.5 space-y-1 text-xs ${theme.cardMutedClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm break-words">
                      {sel.matchLabel}
                    </div>
                    <div className={`text-[11px] ${theme.textSecondaryClass}`}>
                      {sel.competitionName}
                      {sel.kickoffAt
                        ? ` · ${new Date(sel.kickoffAt).toLocaleString('fr-FR')}`
                        : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-mono-tabular font-extrabold text-sm px-2.5 py-1 rounded-lg border border-current/15 inline-block">
                      {formatDisplayOdds(sel.odds, oddsFormat)}
                    </span>
                    <div className="text-[10px] opacity-65 font-mono-tabular mt-0.5">
                      {calcImpliedProbPercent(sel.odds)}% impl.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-current/10">
                  <span>
                    Marché : <strong>{sel.marketName}</strong>
                  </span>
                  <span>
                    Choix joueur :{' '}
                    <strong className={theme.accentTextClass}>
                      {sel.selectionLabel}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Résumé financier */}
        <dl
          className={`rounded-xl border p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs ${theme.cardMutedClass}`}
        >
          <div>
            <dt className={theme.textSecondaryClass}>Type</dt>
            <dd className="font-bold mt-0.5">{getBetTypeLabel(currentTicket)}</dd>
          </div>
          <div>
            <dt className={theme.textSecondaryClass}>Cote totale</dt>
            <dd className="font-mono-tabular font-bold text-sm mt-0.5">
              {formatDisplayOdds(currentTicket.totalOdds, oddsFormat)}
            </dd>
          </div>
          <div>
            <dt className={theme.textSecondaryClass}>Mise engagée</dt>
            <dd className="font-mono-tabular font-bold text-sm mt-0.5">
              {formatFcfa(currentTicket.stakeFcfa)}
            </dd>
          </div>
          <div>
            <dt className={theme.textSecondaryClass}>
              {currentTicket.status === 'CASH_OUT'
                ? 'Montant racheté'
                : currentTicket.status === 'GAGNANT' ||
                    currentTicket.status === 'REMBOURSE'
                  ? 'Montant réglé'
                  : 'Gain potentiel'}
            </dt>
            <dd className="font-mono-tabular font-extrabold text-sm text-emerald-600 dark:text-emerald-400 mt-0.5">
              {currentTicket.status === 'CASH_OUT'
                ? formatFcfa(
                    currentTicket.cashOutAmountFcfa ?? currentTicket.payoutFcfa
                  )
                : currentTicket.status === 'GAGNANT' ||
                    currentTicket.status === 'REMBOURSE'
                  ? formatFcfa(currentTicket.payoutFcfa)
                  : formatFcfa(currentTicket.potentialWinFcfa)}
            </dd>
          </div>
        </dl>

        {/* Détail du règlement */}
        <div
          className={`rounded-xl border p-3.5 text-xs space-y-1 ${theme.cardMutedClass}`}
        >
          <div className="font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Détail du règlement</span>
          </div>
          <p className={theme.textSecondaryClass}>
            {currentTicket.settlementDetail ||
              (isOpenStatus
                ? 'Coupon enregistré côté serveur. Le règlement interviendra après confirmation officielle du résultat.'
                : 'Règlement final appliqué.')}
          </p>
          {currentTicket.settledAt && (
            <p className="font-mono-tabular text-[11px] opacity-75">
              Traité le {new Date(currentTicket.settledAt).toLocaleString('fr-FR')}
            </p>
          )}
        </div>

        {/* Section Partager Mon Coupon */}
        <div className={`rounded-xl border p-4 space-y-3 ${theme.cardMutedClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-display font-bold text-sm">
              Partager mon coupon
            </span>
            <button
              type="button"
              disabled={sharing}
              onClick={() => void handleShareTicket()}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer min-h-[36px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              {sharing
                ? 'Génération...'
                : shareCode
                  ? 'Code actif'
                  : 'Générer le code de partage'}
            </button>
          </div>
          {shareCode && (
            <div className="space-y-2 pt-2 border-t border-current/10 text-xs">
              <div className="flex items-center justify-between font-mono-tabular">
                <span>
                  Code unique : <strong>{shareCode}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(shareCode);
                    setSuccessMsg('Code de partage copié dans le presse-papier !');
                  }}
                  className="underline font-semibold cursor-pointer"
                >
                  Copier
                </button>
              </div>
              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                  `Regarde mon coupon INDUFUKU ! Code de session : ${shareCode} (Cote x${currentTicket.totalOdds.toFixed(2)})`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="block text-center py-2 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 transition-colors"
              >
                Partager sur WhatsApp
              </a>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400"
          >
            {error}
          </div>
        )}

        {successMsg && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${theme.accentSoftClass}`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Auto Cash Out (réglage seuil sur coupon ouvert) */}
        {allowCashOut && isOpenStatus && !currentTicket.usedSandboxFcfa && (
          <div className={`rounded-xl border p-4 space-y-2.5 text-xs ${theme.cardMutedClass}`}>
            <div className="font-display font-bold text-sm flex items-center gap-1.5">
              <Sliders className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Auto Cash Out</span>
            </div>
            <p className={theme.textSecondaryClass}>
              Définissez un seuil automatique (en FCFA, min.{' '}
              {formatFcfa(currentTicket.stakeFcfa)}) pour sécuriser vos gains.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="number"
                min={currentTicket.stakeFcfa}
                placeholder={`Ex. ${Math.round(currentTicket.potentialWinFcfa * 0.75)}`}
                value={autoCoInput}
                onChange={(e) => setAutoCoInput(e.target.value)}
                className={`flex-1 rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
              />
              <button
                type="button"
                disabled={savingAutoCo}
                onClick={() => void handleSaveAutoCashOut()}
                className={`px-3.5 py-2 rounded-xl font-bold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
              >
                {savingAutoCo ? 'Enregistrement...' : 'Enregistrer Auto Cash Out'}
              </button>
            </div>
          </div>
        )}

        {/* Section Cash Out total & partiel */}
        {allowCashOut && isOpenStatus && (
          <div className={`rounded-xl border p-4 space-y-3 ${theme.cardMutedClass}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <Banknote className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Revente de coupon (Cash Out Total &amp; Partiel)</span>
              </div>
              {currentTicket.cashOutStatus === 'PENDING' && (
                <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[11px] font-bold">
                  DEMANDE EN ATTENTE
                </span>
              )}
            </div>

            {currentTicket.cashOutStatus === 'PENDING' ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Votre demande de Cash Out est déjà en cours de validation.
              </p>
            ) : loadingQuote ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Calcul de l’offre de rachat en cours...
              </p>
            ) : quote && !quote.eligible ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                {quote.reason || 'Cash Out indisponible sur ce coupon.'}
              </p>
            ) : quote && quote.eligible ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs flex items-start gap-2 text-amber-700 dark:text-amber-300">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{quote.warning}</span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Offre Cash Out total :{' '}
                    <strong className="font-mono-tabular text-base text-emerald-600 dark:text-emerald-400">
                      {formatFcfa(quote.offeredAmountFcfa)}
                    </strong>
                  </span>
                  <span className={theme.textSecondaryClass}>
                    (Gain potentiel initial : {formatFcfa(quote.potentialWinFcfa)})
                  </span>
                </div>

                {!quote.requiresAdminApproval && !currentTicket.usedSandboxFcfa && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-semibold">
                      Cash Out partiel instantané (sécuriser une part, laisser le reste en jeu) :
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[25, 50, 75].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          disabled={partialSubmitting}
                          onClick={() => void handlePartialCashOut(pct)}
                          className={`rounded-xl border px-2.5 py-2 text-xs font-bold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
                        >
                          Encaisser {pct}% (
                          {formatFcfa(Math.round((quote.offeredAmountFcfa * pct) / 100))})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!confirmStep ? (
                  <button
                    type="button"
                    onClick={() => setConfirmStep(true)}
                    className={`w-full rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer min-h-[42px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
                  >
                    Revendre tout le coupon (Cash Out : {formatFcfa(quote.offeredAmountFcfa)})
                  </button>
                ) : (
                  <div className="rounded-xl border border-current/20 p-3 space-y-2.5">
                    <p className="text-xs font-semibold">
                      Confirmez-vous le rachat définitif du coupon {currentTicket.id}{' '}
                      pour <strong>{formatFcfa(quote.offeredAmountFcfa)}</strong> ?
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleConfirmCashOut()}
                        className="flex-1 rounded-xl bg-emerald-600 text-white px-3 py-2 text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        {submitting
                          ? 'Traitement...'
                          : `Confirmer le Cash Out (${formatFcfa(quote.offeredAmountFcfa)})`}
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setConfirmStep(false)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Suppression / Annulation du coupon */}
        {allowCashOut && (
          <div className={`rounded-xl border border-red-500/30 p-3.5 space-y-2 text-xs`}>
            {!confirmDeleteStep ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteStep(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs font-bold text-red-600 dark:text-red-400 cursor-pointer min-h-[40px]"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>
                  {isOpenStatus
                    ? 'Supprimer / Annuler ce coupon (remboursement si pré-match ou < 2 min)'
                    : 'Supprimer ce coupon de ma liste'}
                </span>
              </button>
            ) : (
              <div className="space-y-2">
                <p className="font-semibold text-red-600 dark:text-red-400">
                  {isOpenStatus
                    ? 'Confirmer l’annulation et suppression de ce coupon ? Si tous les matchs sont non démarrés (ou < 2 min), votre mise sera intégralement restituée.'
                    : 'Supprimer définitivement ce coupon de votre liste affichée ? (Votre historique financier comptable est conservé).'}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteTicket()}
                    className="flex-1 rounded-xl bg-red-600 text-white px-3 py-2 font-bold cursor-pointer disabled:opacity-60"
                  >
                    {deleting ? 'Suppression...' : 'Confirmer la suppression'}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDeleteStep(false)}
                    className={`px-3 py-2 rounded-xl border font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                  >
                    Garder
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
