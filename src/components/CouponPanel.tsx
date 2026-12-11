import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Coins,
  FlaskConical,
  Gift,
  Sparkles,
  Ticket,
  Trash2,
  Zap,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  BetType,
  FinancialConfig,
  FootballOddsSelection,
  OddsFormat,
  SportsTicket,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import {
  calcImpliedProbPercent,
  calcQuarterKellyStake,
  countCombinations,
  formatDisplayOdds,
} from '../utils/odds';
import { formatFcfa } from '../utils/phonetics';
import { CouponDetailModal, getTicketStatusBadge } from './CouponDetailModal';

export { getTicketStatusBadge };

export function formatOdds(odds: number, format: OddsFormat = 'DECIMAL'): string {
  return formatDisplayOdds(odds, format);
}

interface CouponPanelProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  slip: FootballOddsSelection[];
  tickets: SportsTicket[];
  betBuilderMode?: boolean;
  onToggleBetBuilder?: (enabled: boolean) => void;
  onLoadSelections?: (selections: FootballOddsSelection[]) => void;
  onRemoveSelection: (sel: FootballOddsSelection) => void;
  onUpdateSelection: (updated: FootballOddsSelection) => void;
  onClearSlip: () => void;
  onTicketPlaced: (user: UserAccount, ticket: SportsTicket) => void;
  onTicketUpdated?: (user: UserAccount, ticket: SportsTicket) => void;
  onTicketDeleted?: (ticketId: string, updatedUser?: UserAccount) => void;
  onUserUpdated?: (user: UserAccount) => void;
  onOpenRecharge: () => void;
  fullPage?: boolean;
}

export function CouponPanel({
  theme,
  user,
  config,
  slip,
  tickets,
  betBuilderMode = false,
  onToggleBetBuilder,
  onLoadSelections,
  onRemoveSelection,
  onUpdateSelection,
  onClearSlip,
  onTicketPlaced,
  onTicketUpdated,
  onTicketDeleted,
  onUserUpdated,
  onOpenRecharge,
  fullPage = false,
}: CouponPanelProps) {
  const oddsFormat: OddsFormat = user.oddsFormat ?? 'DECIMAL';
  const [stakeStr, setStakeStr] = useState(
    String(Math.max(100, config.minBetFcfa))
  );
  const [walletMode, setWalletMode] = useState<'REAL' | 'BONUS' | 'SANDBOX'>('REAL');
  const [betType, setBetType] = useState<BetType>(
    slip.length <= 1 ? 'SIMPLE' : betBuilderMode ? 'BET_BUILDER' : 'COMBINE'
  );
  const [systemSize, setSystemSize] = useState<number>(2);
  const [autoCashOutStr, setAutoCashOutStr] = useState('');
  const [quickBetEnabled, setQuickBetEnabled] = useState(false);

  const [placing, setPlacing] = useState(false);
  const [refillingSandbox, setRefillingSandbox] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [antiTiltWarning, setAntiTiltWarning] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SportsTicket | null>(null);

  const [sessionCodeInput, setSessionCodeInput] = useState('');
  const [sessionCodeResult, setSessionCodeResult] = useState<any | null>(null);
  const [officialCoupons, setOfficialCoupons] = useState<any[]>([]);
  const [myCombiPreview, setMyCombiPreview] = useState<{
    valid: boolean;
    error?: string;
    rawProduct: number;
    correlationFactor: number;
    adjustedOdds: number;
  } | null>(null);
  const [ticketFilter, setTicketFilter] = useState<
    | 'ALL'
    | 'EN_ATTENTE'
    | 'EN_COURS'
    | 'GAGNANT'
    | 'PERDANT'
    | 'ANNULE_REMBOURSE'
    | 'EN_VERIFICATION'
  >('ALL');

  useEffect(() => {
    apiRequest<{ coupons: any[] }>('/api/coupons/official')
      .then((res) => {
        if (res && Array.isArray(res.coupons)) {
          setOfficialCoupons(res.coupons);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (betBuilderMode) {
      setBetType('BET_BUILDER');
    } else if (slip.length <= 1) {
      setBetType('SIMPLE');
    } else if (betType === 'SIMPLE') {
      setBetType('COMBINE');
    }
  }, [slip.length, betBuilderMode]);

  const handleLookupSessionCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = sessionCodeInput.trim();
    if (!code) return;
    setError(null);
    try {
      const res = await apiRequest<any>(
        `/api/football/shared/${encodeURIComponent(code)}`
      );
      setSessionCodeResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coupon introuvable.');
      setSessionCodeResult(null);
    }
  };

  const handleRefillSandbox = async () => {
    setRefillingSandbox(true);
    setError(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/me/sandbox/refill', {
        method: 'POST',
      });
      onUserUpdated?.(res.user);
      setSuccessMsg('Portefeuille Bac à Sable rechargé à 50 000 FCFA virtuels.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur recharge Bac à Sable.');
    } finally {
      setRefillingSandbox(false);
    }
  };

  const handleQuickDeleteTicket = async (
    e: React.MouseEvent,
    ticket: SportsTicket
  ) => {
    e.stopPropagation();
    setSelectedTicket(ticket);
  };

  const canUseBonus = Boolean(config.bonusPlayEnabled) && user.bonusFcfa > 0;
  const activeBonusMode = canUseBonus && walletMode === 'BONUS';
  const activeSandboxMode = walletMode === 'SANDBOX';
  const sandboxBalance = user.sandboxFcfa ?? 50000;
  const realPlayableBalance = (user.availableFcfa ?? 0) + (user.playOnlyFcfa ?? 0);
  const activeBalance = activeSandboxMode
    ? sandboxBalance
    : activeBonusMode
      ? user.bonusFcfa
      : realPlayableBalance;

  const uniqueMatchIds = new Set(slip.map((s) => s.matchId));
  const hasSameMatchMulti = uniqueMatchIds.size < slip.length;
  const effectiveBetType: BetType =
    slip.length <= 1
      ? 'SIMPLE'
      : hasSameMatchMulti || betType === 'BET_BUILDER'
        ? 'BET_BUILDER'
        : betType;

  useEffect(() => {
    if (effectiveBetType !== 'BET_BUILDER' || slip.length < 2) {
      setMyCombiPreview(null);
      return;
    }
    let cancelled = false;
    apiRequest<{
      valid: boolean;
      error?: string;
      rawProduct: number;
      correlationFactor: number;
      adjustedOdds: number;
    }>('/api/football/mycombi/preview', {
      method: 'POST',
      body: { selections: slip },
    })
      .then((res) => {
        if (!cancelled) setMyCombiPreview(res);
      })
      .catch(() => {
        if (!cancelled) setMyCombiPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveBetType, slip]);

  const rawTotalOdds =
    slip.length > 0
      ? Math.round(slip.reduce((acc, s) => acc * s.odds, 1) * 1000) / 1000
      : 0;
  const totalOdds =
    effectiveBetType === 'BET_BUILDER' && myCombiPreview?.valid
      ? myCombiPreview.adjustedOdds
      : rawTotalOdds;

  const combiBoostPercent =
    effectiveBetType === 'COMBINE' && uniqueMatchIds.size >= 7
      ? 15
      : effectiveBetType === 'COMBINE' && uniqueMatchIds.size >= 5
        ? 10
        : effectiveBetType === 'COMBINE' && uniqueMatchIds.size >= 3
          ? 5
          : 0;

  const myCombiBlocked =
    effectiveBetType === 'BET_BUILDER' &&
    myCombiPreview !== null &&
    !myCombiPreview.valid;

  const trimmedStake = stakeStr.trim();
  const parsedStake = trimmedStake === '' ? NaN : Math.floor(Number(trimmedStake));
  const slipTooBig = slip.length > 20;
  const stakeValid =
    !slipTooBig &&
    !myCombiBlocked &&
    Number.isFinite(parsedStake) &&
    parsedStake >= config.minBetFcfa &&
    parsedStake <= activeBalance;

  const boostFactor = combiBoostPercent > 0 ? 1 + combiBoostPercent / 100 : 1;
  const potentialWin =
    Number.isFinite(parsedStake) && parsedStake > 0
      ? Math.round(parsedStake * totalOdds * boostFactor)
      : 0;

  const systemCombosCount =
    effectiveBetType === 'SYSTEM' && slip.length >= 3
      ? countCombinations(
          slip.length,
          Math.max(2, Math.min(slip.length - 1, systemSize))
        )
      : 0;

  const impliedProb = totalOdds > 1 ? calcImpliedProbPercent(totalOdds) : 0;
  const kellySuggested =
    totalOdds > 1.05 && activeBalance >= config.minBetFcfa
      ? calcQuarterKellyStake(
          activeBalance,
          totalOdds,
          Math.min(88, impliedProb + 6)
        )
      : 0;

  const exceedsDailyWinCap =
    !activeBonusMode &&
    !activeSandboxMode &&
    Number.isFinite(parsedStake) &&
    parsedStake > 0 &&
    potentialWin - parsedStake > config.dailyWinCapFcfa;

  let stakeValidationHint: string | null = null;
  if (myCombiBlocked) {
    stakeValidationHint = myCombiPreview?.error || 'Sélections MyCombi incompatibles.';
  } else if (slipTooBig) {
    stakeValidationHint = 'Un coupon combiné est limité à 20 sélections maximum.';
  } else if (trimmedStake === '' || !Number.isFinite(parsedStake)) {
    stakeValidationHint = 'Saisissez un montant de mise valide en FCFA.';
  } else if (parsedStake < config.minBetFcfa) {
    stakeValidationHint = `Mise minimale requise : ${formatFcfa(config.minBetFcfa)}.`;
  } else if (parsedStake > activeBalance) {
    stakeValidationHint = activeSandboxMode
      ? `Solde Bac à Sable insuffisant (${formatFcfa(sandboxBalance)}).`
      : activeBonusMode
        ? `Solde Bonus insuffisant (${formatFcfa(user.bonusFcfa)}).`
        : `Solde jouable insuffisant (${formatFcfa(realPlayableBalance)}).`;
  }

  const placeTicketNow = async () => {
    if (slip.length === 0) return;
    setError(null);
    setSuccessMsg(null);
    setAntiTiltWarning(null);
    if (!stakeValid) {
      setError(stakeValidationHint || 'Montant invalide.');
      return;
    }

    const parsedAutoCo =
      autoCashOutStr.trim() && Number(autoCashOutStr) >= parsedStake
        ? Math.floor(Number(autoCashOutStr))
        : null;

    setPlacing(true);
    try {
      const res = await apiRequest<{
        ticket: SportsTicket;
        user: UserAccount;
        antiTiltWarning?: string | null;
      }>('/api/football/tickets', {
        method: 'POST',
        body: {
          selections: slip,
          stakeFcfa: parsedStake,
          useBonusFcfa: activeBonusMode,
          useSandboxFcfa: activeSandboxMode,
          betType: effectiveBetType,
          systemSize: effectiveBetType === 'SYSTEM' ? systemSize : undefined,
          autoCashOutFcfa: parsedAutoCo,
          oddsAcceptPolicy: user.oddsAcceptPolicy ?? 'NONE',
          idempotencyKey: crypto.randomUUID(),
        },
      });
      onTicketPlaced(res.user, res.ticket);
      onClearSlip();
      onToggleBetBuilder?.(false);
      if (res.antiTiltWarning) {
        setAntiTiltWarning(res.antiTiltWarning);
      }
      setSuccessMsg(
        `Ticket ${res.ticket.id}${res.ticket.bookingCode ? ` (${res.ticket.bookingCode})` : ''} enregistré ! Gain potentiel : ${formatFcfa(res.ticket.potentialWinFcfa)}.`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erreur lors de la validation du coupon.';
      setError(msg);
      try {
        const fresh = await apiRequest<{
          matches: Array<{ id: string; markets: FootballOddsSelection[] }>;
        }>('/api/football/overview');
        for (const s of slip) {
          const match = fresh.matches.find((m) => m.id === s.matchId);
          const mk = match?.markets.find(
            (x) =>
              x.marketName === s.marketName &&
              x.selectionLabel === s.selectionLabel
          );
          if (mk && Math.abs(mk.odds - s.odds) > 0.001) {
            onUpdateSelection(mk);
          }
        }
      } catch {
        // ignore secondary refresh failure
      }
    } finally {
      setPlacing(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await placeTicketNow();
  };

  return (
    <div className={fullPage ? 'max-w-4xl mx-auto space-y-6' : 'space-y-4'}>
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${theme.cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Ticket className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold truncate">
              Coupon de paris ({slip.length})
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQuickBetEnabled((p) => !p)}
              title="Activer la mise rapide 1-clic"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                quickBetEnabled
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : theme.buttonSecondaryClass
              }`}
            >
              <Zap className="w-3 h-3" aria-hidden="true" />
              <span>1-Clic</span>
            </button>
            {slip.length > 0 && (
              <button
                type="button"
                onClick={onClearSlip}
                className="text-xs text-red-600 dark:text-red-400 font-semibold cursor-pointer"
              >
                Vider
              </button>
            )}
          </div>
        </div>

        {/* Sélecteur Portefeuille : Réel / Bonus / Bac à Sable */}
        <div
          className={`rounded-xl border p-2 grid ${
            canUseBonus ? 'grid-cols-3' : 'grid-cols-2'
          } gap-1.5 text-[11px] ${theme.cardMutedClass}`}
        >
          <button
            type="button"
            onClick={() => setWalletMode('REAL')}
            className={`py-2 px-2 rounded-lg font-semibold cursor-pointer truncate ${
              walletMode === 'REAL'
                ? `${theme.accentBgClass} shadow-sm`
                : `${theme.textPrimaryClass} hover:bg-current/10`
            }`}
          >
            Réel ({formatFcfa(realPlayableBalance)})
          </button>
          {canUseBonus && (
            <button
              type="button"
              onClick={() => setWalletMode('BONUS')}
              className={`py-2 px-2 rounded-lg font-semibold cursor-pointer inline-flex items-center justify-center gap-1 truncate ${
                walletMode === 'BONUS'
                  ? `${theme.accentBgClass} shadow-sm`
                  : `${theme.textPrimaryClass} hover:bg-current/10`
              }`}
            >
              <Gift className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">Bonus</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setWalletMode('SANDBOX')}
            className={`py-2 px-2 rounded-lg font-semibold cursor-pointer inline-flex items-center justify-center gap-1 truncate ${
              walletMode === 'SANDBOX'
                ? 'bg-sky-600 text-white shadow-sm'
                : `${theme.textPrimaryClass} hover:bg-current/10`
            }`}
          >
            <FlaskConical className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">Bac à Sable</span>
          </button>
        </div>

        {activeSandboxMode && (
          <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Entraînement sans risque · Solde :{' '}
              <strong className="font-mono-tabular">
                {formatFcfa(sandboxBalance)}
              </strong>
            </span>
            <button
              type="button"
              disabled={refillingSandbox}
              onClick={() => void handleRefillSandbox()}
              className="underline font-bold cursor-pointer"
            >
              {refillingSandbox ? 'Rechargement...' : 'Recharger 50 000 F'}
            </button>
          </div>
        )}

        {onToggleBetBuilder && (
          <label
            className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${theme.cardMutedClass}`}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              <span>Mode MyMatch (Bet Builder même match)</span>
            </span>
            <input
              type="checkbox"
              checked={betBuilderMode}
              onChange={(e) => onToggleBetBuilder(e.target.checked)}
            />
          </label>
        )}

        {!config.regulatoryValidated && !activeBonusMode && !activeSandboxMode && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Mode argent réel en attente de validation réglementaire par
              l’administration (les paris Bonus et Bac à Sable restent actifs).
            </span>
          </div>
        )}

        {antiTiltWarning && (
          <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-semibold text-[#92400E]">
            {antiTiltWarning}
          </div>
        )}

        {myCombiBlocked && (
          <div
            role="alert"
            className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B9141C] flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{myCombiPreview?.error}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B9141C] flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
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

        {slip.length === 0 ? (
          <div className={`text-sm py-3 ${theme.textSecondaryClass}`}>
            Sélectionnez une ou plusieurs cotes dans les onglets Sports, FIFA ou
            Esports pour composer un pari Simple, Combiné, Système ou MyMatch.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* Sélecteur de format de pari si >= 2 sélections */}
            {slip.length >= 2 && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                  {(
                    [
                      ['COMBINE', 'Combiné'],
                      ['SYSTEM', 'Système'],
                      ['BET_BUILDER', 'MyMatch'],
                      ['CONDITIONAL', 'If-Bet'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setBetType(id);
                        onToggleBetBuilder?.(id === 'BET_BUILDER');
                      }}
                      className={`py-1.5 px-2 rounded-lg border font-bold cursor-pointer ${
                        effectiveBetType === id
                          ? theme.accentBgClass
                          : theme.buttonSecondaryClass
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                {effectiveBetType === 'SYSTEM' && slip.length >= 3 && (
                  <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                    <span>Formule système :</span>
                    <div className="flex gap-1.5">
                      {[2, 3]
                        .filter((k) => k < slip.length)
                        .map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setSystemSize(k)}
                            className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                              systemSize === k
                                ? theme.accentBgClass
                                : theme.buttonSecondaryClass
                            }`}
                          >
                            {k}/{slip.length} ({countCombinations(slip.length, k)} grilles)
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {slip.map((s) => (
                <div
                  key={`${s.matchId}-${s.marketName}-${s.selectionLabel}`}
                  className={`rounded-xl border p-3 flex items-start justify-between gap-2 text-xs ${theme.cardMutedClass}`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold break-words">{s.matchLabel}</div>
                    <div className="opacity-80">
                      {s.marketName} · <strong>{s.selectionLabel}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <span className="font-mono-tabular font-bold">
                        {formatOdds(s.odds, oddsFormat)}
                      </span>
                      <div className="text-[10px] opacity-65 font-mono-tabular">
                        {calcImpliedProbPercent(s.odds)}%
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveSelection(s)}
                      aria-label="Retirer cette sélection"
                      className="opacity-70 hover:opacity-100 cursor-pointer p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <label htmlFor="coupon-stake-input" className="font-semibold">
                  Mise (min. {formatFcfa(config.minBetFcfa)})
                </label>
                <span className={`font-mono-tabular ${theme.textSecondaryClass}`}>
                  Dispo : {formatFcfa(activeBalance)}
                  {!activeBonusMode && !activeSandboxMode && (user.playOnlyFcfa ?? 0) > 0
                    ? ` (dont ${formatFcfa(user.playOnlyFcfa ?? 0)} Jeu)`
                    : ''}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[100, 500, 1000, 5000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStakeStr(String(preset))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono-tabular font-semibold cursor-pointer ${
                      parsedStake === preset
                        ? theme.accentBgClass
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    {preset.toLocaleString('fr-FR')} F
                  </button>
                ))}
                {kellySuggested >= config.minBetFcfa && (
                  <button
                    type="button"
                    onClick={() => setStakeStr(String(kellySuggested))}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-mono-tabular font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                    title="Suggestion prudente (critère de Kelly 1/4)"
                  >
                    Kelly : {formatFcfa(kellySuggested)}
                  </button>
                )}
              </div>

              <input
                id="coupon-stake-input"
                type="text"
                inputMode="numeric"
                value={stakeStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^\d]/g, '');
                  setStakeStr(cleaned);
                }}
                placeholder="Ex. 500"
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm font-mono-tabular ${theme.inputClass}`}
              />

              {!activeSandboxMode && (
                <input
                  type="text"
                  inputMode="numeric"
                  value={autoCashOutStr}
                  onChange={(e) =>
                    setAutoCashOutStr(e.target.value.replace(/[^\d]/g, ''))
                  }
                  placeholder="Auto Cash Out optionnel (seuil FCFA, ex. 2500)"
                  className={`w-full rounded-xl border px-3.5 py-2 text-xs font-mono-tabular ${theme.inputClass}`}
                />
              )}

              {stakeValidationHint && (
                <div className="flex items-center justify-between gap-2 text-xs text-red-600 dark:text-red-400">
                  <span>{stakeValidationHint}</span>
                  {!activeBonusMode &&
                    !activeSandboxMode &&
                    parsedStake > realPlayableBalance && (
                      <button
                        type="button"
                        onClick={onOpenRecharge}
                        className="underline font-semibold cursor-pointer shrink-0"
                      >
                        Recharger
                      </button>
                    )}
                </div>
              )}
            </div>

            <dl
              className={`rounded-xl border p-3.5 space-y-1.5 text-sm ${theme.cardMutedClass}`}
            >
              <div className="flex justify-between">
                <dt className={theme.textSecondaryClass}>Type</dt>
                <dd className="font-semibold">
                  {effectiveBetType === 'SYSTEM'
                    ? `Système ${systemSize}/${slip.length} (${systemCombosCount})`
                    : effectiveBetType === 'BET_BUILDER'
                      ? `MyMatch (${slip.length})`
                      : effectiveBetType === 'CONDITIONAL'
                        ? `If-Bet (${slip.length})`
                        : slip.length === 1
                          ? 'Pari Simple'
                          : `Combiné (${slip.length})`}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className={theme.textSecondaryClass}>Cote totale</dt>
                <dd className="font-mono-tabular font-bold">
                  {formatOdds(totalOdds, oddsFormat)}{' '}
                  <span className="text-[11px] opacity-70">({impliedProb}%)</span>
                </dd>
              </div>
              {effectiveBetType === 'BET_BUILDER' &&
                myCombiPreview?.valid &&
                myCombiPreview.correlationFactor < 1 && (
                  <div className="flex justify-between text-xs text-[#1D4ED8] font-bold">
                    <dt>Ajustement corrélation MyCombi</dt>
                    <dd className="font-mono-tabular">
                      x{myCombiPreview.correlationFactor.toFixed(3)}
                    </dd>
                  </div>
                )}
              {combiBoostPercent > 0 && (
                <div className="flex justify-between text-xs text-[#065F46] font-bold">
                  <dt>Bonus MultiMax</dt>
                  <dd>+{combiBoostPercent}%</dd>
                </div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-[#E5E7EB]">
                <dt className="font-semibold">Gain potentiel</dt>
                <dd className="font-mono-tabular font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatFcfa(potentialWin)}
                </dd>
              </div>
            </dl>

            {exceedsDailyWinCap && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                Plafond journalier de gains nets :{' '}
                {formatFcfa(config.dailyWinCapFcfa)}.
              </div>
            )}

            {quickBetEnabled && stakeValid && (
              <button
                type="button"
                disabled={placing}
                onClick={() => void placeTicketNow()}
                className="w-full rounded-xl bg-amber-500 hover:bg-amber-600 text-black px-4 py-2.5 text-xs font-extrabold cursor-pointer min-h-[42px] inline-flex items-center justify-center gap-1.5"
              >
                <Zap className="w-4 h-4" aria-hidden="true" />
                <span>Pari rapide 1-Clic ({formatFcfa(parsedStake)})</span>
              </button>
            )}

            <button
              type="submit"
              disabled={placing || !stakeValid}
              className={`w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer min-h-[44px] disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              {placing
                ? 'Validation serveur...'
                : stakeValid
                  ? `Valider mon pari (${formatFcfa(parsedStake)})`
                  : 'Valider mon pari'}
            </button>
          </form>
        )}
      </section>

      {/* Tickets récents cliquables avec filtres de statut */}
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${theme.cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold">
            Mes coupons ({tickets.length})
          </h3>
          {tickets.length > 0 && (
            <span className={`text-[11px] ${theme.textSecondaryClass}`}>
              Cliquez pour gérer / Cash Out
            </span>
          )}
        </div>
        {tickets.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 text-[11px]">
            {(
              [
                ['ALL', 'Tous'],
                ['EN_ATTENTE', 'En attente'],
                ['EN_COURS', 'En cours'],
                ['GAGNANT', 'Gagnants'],
                ['PERDANT', 'Perdants'],
                ['ANNULE_REMBOURSE', 'Annulés / Remb.'],
                ['EN_VERIFICATION', 'Vérif.'],
              ] as const
            ).map(([fid, label]) => (
              <button
                key={fid}
                type="button"
                onClick={() => setTicketFilter(fid)}
                className={`px-2.5 py-1 rounded-lg border font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  ticketFilter === fid
                    ? theme.accentBgClass
                    : theme.buttonSecondaryClass
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {(() => {
          const filteredTickets = tickets.filter((t) => {
            if (ticketFilter === 'ALL') return true;
            if (ticketFilter === 'ANNULE_REMBOURSE') {
              return t.status === 'ANNULE' || t.status === 'REMBOURSE';
            }
            return t.status === ticketFilter;
          });
          if (filteredTickets.length === 0) {
            return (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun coupon dans cette catégorie.
              </p>
            );
          }
          return (
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {filteredTickets.slice(0, fullPage ? 60 : 16).map((t) => {
                const badge = getTicketStatusBadge(t.status);
                return (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTicket(t)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedTicket(t);
                      }
                    }}
                  className={`w-full text-left rounded-xl border p-3 text-xs space-y-1.5 cursor-pointer transition-colors hover:border-current/35 ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tabular truncate">{t.id}</span>
                      {t.bookingCode && (
                        <span className="text-[10px] font-mono-tabular opacity-75">
                          · {t.bookingCode}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => void handleQuickDeleteTicket(e, t)}
                        aria-label={`Gérer ou supprimer le coupon ${t.id}`}
                        className="p-1 rounded hover:bg-red-500/15 text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <div className={`text-[11px] truncate ${theme.textSecondaryClass}`}>
                    {t.selections.map((s) => s.matchLabel).join(' · ')}
                  </div>
                  <div className="flex items-center justify-between font-mono-tabular pt-0.5">
                    <span>
                      Mise {formatFcfa(t.stakeFcfa)} (x
                      {formatOdds(t.totalOdds, oddsFormat)})
                    </span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      <span>
                        {t.status === 'CASH_OUT'
                          ? `Racheté ${formatFcfa(t.cashOutAmountFcfa ?? t.payoutFcfa)}`
                          : t.status === 'GAGNANT' || t.status === 'REMBOURSE'
                            ? `Payé ${formatFcfa(t.payoutFcfa)}`
                            : `Visé ${formatFcfa(t.potentialWinFcfa)}`}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
                    </span>
                  </div>
                </div>
              );
            })}
            </div>
          );
        })()}
      </section>

      {selectedTicket && (
        <CouponDetailModal
          theme={theme}
          ticket={selectedTicket}
          oddsFormat={oddsFormat}
          onClose={() => setSelectedTicket(null)}
          onCashOutCompleted={(updatedUser, updatedTicket) => {
            setSelectedTicket(updatedTicket);
            onTicketUpdated?.(updatedUser, updatedTicket);
          }}
          onTicketDeleted={(ticketId, updatedUser) => {
            setSelectedTicket(null);
            onTicketDeleted?.(ticketId, updatedUser);
            setSuccessMsg('Coupon supprimé / annulé.');
          }}
        />
      )}

      {/* Session Coupon Code & Coupons Officiels */}
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${theme.cardClass}`}>
        <h3 className="font-display text-base font-bold">
          Booking Code, Partage &amp; Coupons Officiels
        </h3>
        <form onSubmit={handleLookupSessionCode} className="flex gap-2">
          <input
            type="text"
            placeholder="Code (LDF-SHR-..., BK-..., CPN-OFF-...)"
            value={sessionCodeInput}
            onChange={(e) => setSessionCodeInput(e.target.value)}
            className={`flex-1 rounded-xl border px-3.5 py-2 text-xs font-mono-tabular ${theme.inputClass}`}
          />
          <button
            type="submit"
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass} ${theme.accentHoverClass}`}
          >
            Charger
          </button>
        </form>

        {sessionCodeResult && (
          <div className={`rounded-xl border p-3.5 space-y-2 text-xs ${theme.cardMutedClass}`}>
            <div className="flex items-center justify-between font-bold">
              <span>
                {sessionCodeResult.title || sessionCodeResult.id || 'Coupon partagé'}
              </span>
              <span className={`font-mono-tabular ${theme.accentTextClass}`}>
                Cote x{Number(sessionCodeResult.totalOdds || 1).toFixed(2)}
              </span>
            </div>
            {sessionCodeResult.description && (
              <div className={theme.textSecondaryClass}>
                {sessionCodeResult.description}
              </div>
            )}
            <div className="opacity-85 text-[11px] space-y-0.5">
              {Array.isArray(sessionCodeResult.selections) &&
                sessionCodeResult.selections.map((s: any, idx: number) => (
                  <div key={idx}>
                    {s.matchLabel} ({s.marketName} : {s.selectionLabel} @{s.odds})
                  </div>
                ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {sessionCodeResult.suggestedStake && (
                <div className="font-mono-tabular text-[11px]">
                  Mise suggérée : {formatFcfa(sessionCodeResult.suggestedStake)}
                </div>
              )}
              {onLoadSelections &&
                Array.isArray(sessionCodeResult.selections) &&
                sessionCodeResult.selections.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onLoadSelections(sessionCodeResult.selections);
                      setSuccessMsg('Sélections chargées dans votre coupon !');
                    }}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold cursor-pointer ${theme.accentBgClass}`}
                  >
                    <Coins className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Charger dans mon coupon</span>
                  </button>
                )}
            </div>
          </div>
        )}

        {officialCoupons.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-current/10">
            <h4 className="text-xs font-bold uppercase tracking-wider opacity-75">
              Coupons Officiels Administrateur ({officialCoupons.length})
            </h4>
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {officialCoupons.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-xl border p-3 space-y-1.5 text-xs ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>{c.title}</span>
                    <span className="font-mono-tabular text-emerald-600 dark:text-emerald-400">
                      x{Number(c.totalOdds).toFixed(2)}
                    </span>
                  </div>
                  {c.description && (
                    <div className={`text-[11px] ${theme.textSecondaryClass}`}>
                      {c.description}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1 text-[11px] font-mono-tabular">
                    <span className="opacity-75">Code : {c.shareCode}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionCodeInput(c.shareCode);
                        setSessionCodeResult(c);
                      }}
                      className="underline font-bold cursor-pointer"
                    >
                      Consulter &amp; Charger
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
