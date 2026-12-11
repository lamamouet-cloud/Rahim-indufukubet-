import { FormEvent, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Gift,
  History,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  BonusWithdrawalRecord,
  DepositRecord,
  FinancialConfig,
  GameScreen,
  LedgerEntry,
  MobileMoneyProvider,
  UserAccount,
  WalletSummary,
  WithdrawalRecord,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';
import { OperatorLogo } from './OperatorLogo';

interface WalletViewProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  summary: WalletSummary | null;
  ledger: LedgerEntry[];
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
  bonusWithdrawals?: BonusWithdrawalRecord[];
  onOpenRecharge: () => void;
  onOpenWithdraw: () => void;
  onNavigate: (screen: GameScreen) => void;
  onRefresh: () => void;
  onBonusWithdrawalCreated?: (updatedUser: UserAccount) => void;
}

const LEDGER_LABELS: Record<string, string> = {
  DEPOSIT: 'Dépôt validé',
  WITHDRAWAL_LOCK: 'Retrait en vérification',
  WITHDRAWAL_PAID: 'Retrait effectué',
  WITHDRAWAL_REFUND: 'Remboursement retrait',
  BET_LOCK: 'Mise jeu engagée',
  BET_WIN: 'Gain jeu validé',
  BET_LOSS: 'Mise perdue',
  BET_REFUND: 'Remboursement partie',
  SPORTS_BET_LOCK: 'Pari sportif validé',
  SPORTS_BET_WIN: 'Gain pari sportif',
  SPORTS_BET_LOSS: 'Pari sportif perdu',
  SPORTS_BET_REFUND: 'Remboursement pari',
  SPORTS_CASHOUT: 'Rachat coupon (Cash Out)',
  ASSIST_FEE: 'Assistance ami',
  ASSIST_REFUND: 'Remboursement assistance',
  PLAYER_TRANSFER_OUT: 'Transfert envoyé (Jeu uniquement)',
  PLAYER_TRANSFER_IN_PLAY_ONLY: 'Transfert reçu (Solde jeu)',
  ADMIN_DIRECT_CREDIT: 'Crédit direct administrateur',
  ADMIN_DIRECT_DEBIT: 'Débit direct administrateur',
  ARCADE_BET: 'Mise Mini-Jeu',
  ARCADE_WIN: 'Gain Mini-Jeu',
  AD_CAMPAIGN_PAYMENT: 'Paiement diffusion publicité',
};

export function WalletView({
  theme,
  user,
  config,
  summary,
  ledger,
  deposits,
  withdrawals,
  bonusWithdrawals = [],
  onOpenRecharge,
  onOpenWithdraw,
  onNavigate,
  onRefresh,
  onBonusWithdrawalCreated,
}: WalletViewProps) {
  const minBonusThreshold = config.minBonusWithdrawalFcfa ?? 3000;
  const availableFcfa = summary?.availableFcfa ?? user.availableFcfa;
  const playOnlyFcfa = summary?.playOnlyFcfa ?? user.playOnlyFcfa ?? 0;
  const pendingFcfa = summary?.pendingFcfa ?? user.lockedFcfa;
  const totalDepositedFcfa =
    summary?.totalDepositedFcfa ??
    deposits
      .filter((d) => d.status === 'CONFIRME')
      .reduce((acc, d) => acc + d.amountFcfa, 0);
  const totalWithdrawnFcfa =
    summary?.totalWithdrawnFcfa ?? user.totalWithdrawnFcfa;
  const totalWonFcfa = summary?.totalWonFcfa ?? user.totalWonFcfa;

  const bonusFcfa = summary?.bonusFcfa ?? user.bonusFcfa ?? 0;
  const bonusPendingFcfa =
    summary?.bonusPendingFcfa ?? user.bonusPendingFcfa ?? 0;
  const bonusValidatedFcfa =
    summary?.bonusValidatedFcfa ?? user.bonusValidatedFcfa ?? 0;
  const bonusPaidFcfa = summary?.bonusPaidFcfa ?? user.bonusPaidFcfa ?? 0;
  const progressPct = Math.min(
    100,
    Math.round((bonusFcfa / Math.max(1, minBonusThreshold)) * 100)
  );

  const [bonusOp, setBonusOp] = useState<MobileMoneyProvider>('Wave');
  const [bonusPhone, setBonusPhone] = useState(user.phone || user.whatsapp || '');
  const [bonusAmountStr, setBonusAmountStr] = useState(
    String(Math.max(minBonusThreshold, bonusFcfa))
  );
  const [bonusLoading, setBonusLoading] = useState(false);
  const [bonusError, setBonusError] = useState<string | null>(null);
  const [bonusSuccess, setBonusSuccess] = useState<string | null>(null);

  const handleBonusWithdraw = async (e: FormEvent) => {
    e.preventDefault();
    setBonusError(null);
    setBonusSuccess(null);
    setBonusLoading(true);
    try {
      const res = await apiRequest<{
        user: UserAccount;
        message: string;
      }>('/api/wallet/bonus-withdrawals', {
        method: 'POST',
        body: {
          operator: bonusOp,
          phoneNumber: bonusPhone,
          amountFcfa: Number(bonusAmountStr),
          idempotencyKey: crypto.randomUUID(),
        },
      });
      setBonusSuccess(res.message);
      onBonusWithdrawalCreated?.(res.user);
      onRefresh();
    } catch (err) {
      setBonusError(
        err instanceof Error ? err.message : 'Impossible de retirer le bonus.'
      );
    } finally {
      setBonusLoading(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p
            className={`text-xs font-bold uppercase tracking-wider ${theme.accentTextClass}`}
          >
            Portefeuille FCFA Sécurisé · Compte {user.id}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
            Mon Portefeuille
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer min-h-[42px] ${theme.buttonSecondaryClass}`}
          >
            Synchroniser
          </button>
          <button
            type="button"
            onClick={onOpenRecharge}
            className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold cursor-pointer min-h-[42px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
          >
            <Coins className="w-4 h-4" aria-hidden="true" />
            <span>Recharger</span>
          </button>
          <button
            type="button"
            onClick={onOpenWithdraw}
            className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer min-h-[42px] ${theme.buttonSecondaryClass}`}
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            <span>Retirer mes gains</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('PROFILE')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer min-h-[42px] ${theme.buttonSecondaryClass}`}
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            <span>Transférer à un joueur</span>
          </button>
        </div>
      </div>

      {/* 6 KPI financiers réels exacts */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}>
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            Solde réel retirable
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold">
            {formatFcfa(availableFcfa)}
          </div>
        </div>
        <div className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}>
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            Solde jeu uniquement
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400">
            {formatFcfa(playOnlyFcfa)}
          </div>
          <div className="text-[10px] opacity-75">
            Jouable · non retirable
          </div>
        </div>
        <div className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}>
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            En attente / bloqué
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400">
            {formatFcfa(pendingFcfa)}
          </div>
        </div>
        <div className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}>
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            Total des dépôts
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold">
            {formatFcfa(totalDepositedFcfa)}
          </div>
        </div>
        <div className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}>
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            Total des retraits
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold">
            {formatFcfa(totalWithdrawnFcfa)}
          </div>
        </div>
        <div
          className={`rounded-2xl border p-4 space-y-1 ${theme.cardClass}`}
        >
          <div className={`text-xs ${theme.textSecondaryClass}`}>
            Gains validés
          </div>
          <div className="font-mono-tabular text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {formatFcfa(totalWonFcfa)}
          </div>
        </div>
      </section>

      {/* Portefeuille Bonus Parrainage strictement séparé */}
      <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Gift className="w-5 h-5 text-amber-500 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold">
                Portefeuille Bonus Parrainage (Séparé du solde réel)
              </h2>
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Code personnel :{' '}
                <strong className="font-mono-tabular">{user.promoCode || '—'}</strong>{' '}
                · Retrait bonus possible dès {formatFcfa(minBonusThreshold)}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('PROFILE')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
          >
            Voir mes filleuls
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={theme.textSecondaryClass}>Bonus disponible</div>
            <div className="font-mono-tabular text-base sm:text-lg font-extrabold text-amber-500 mt-0.5">
              {formatFcfa(bonusFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={theme.textSecondaryClass}>Bonus en attente</div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold mt-0.5">
              {formatFcfa(bonusPendingFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={theme.textSecondaryClass}>Cumulé validé</div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold mt-0.5">
              {formatFcfa(bonusValidatedFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={theme.textSecondaryClass}>Déjà payé</div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {formatFcfa(bonusPaidFcfa)}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-mono-tabular">
            <span>Progression vers seuil de retrait ({formatFcfa(minBonusThreshold)})</span>
            <span>{progressPct}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-current/10 overflow-hidden">
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {bonusError && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400"
          >
            {bonusError}
          </div>
        )}
        {bonusSuccess && (
          <div className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${theme.accentSoftClass}`}>
            {bonusSuccess}
          </div>
        )}

        {bonusFcfa >= minBonusThreshold && (
          <form
            onSubmit={handleBonusWithdraw}
            className={`rounded-xl border p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs ${theme.cardMutedClass}`}
          >
            <div>
              <label className="block font-semibold mb-1">Opérateur</label>
              <div className="flex items-center gap-2">
                <OperatorLogo operator={bonusOp} size="sm" />
                <select
                  value={bonusOp}
                  onChange={(e) => setBonusOp(e.target.value as MobileMoneyProvider)}
                  className={`w-full rounded-xl border px-3 py-2 ${theme.inputClass}`}
                >
                  <option value="Wave">Wave</option>
                  <option value="Orange Money">Orange Money</option>
                  <option value="MTN Mobile Money">MTN Mobile Money</option>
                  <option value="Moov Money">Moov Money</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Téléphone</label>
              <input
                type="tel"
                required
                value={bonusPhone}
                onChange={(e) => setBonusPhone(e.target.value)}
                placeholder="0700000000"
                className={`w-full rounded-xl border px-3 py-2 ${theme.inputClass}`}
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Montant (FCFA)</label>
              <input
                type="number"
                min={minBonusThreshold}
                max={bonusFcfa}
                required
                value={bonusAmountStr}
                onChange={(e) => setBonusAmountStr(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
              />
            </div>
            <button
              type="submit"
              disabled={bonusLoading}
              className={`w-full rounded-xl px-4 py-2.5 font-bold cursor-pointer ${theme.accentBgClass}`}
            >
              {bonusLoading ? 'Envoi...' : 'Retirer mon bonus'}
            </button>
          </form>
        )}

        {bonusWithdrawals.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <h3 className="text-xs font-bold uppercase tracking-wider opacity-75">
              Demandes de retrait bonus ({bonusWithdrawals.length})
            </h3>
            <div className="divide-y divide-current/10 text-xs">
              {bonusWithdrawals.map((bw) => (
                <div key={bw.id} className="py-2 flex flex-wrap justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <OperatorLogo operator={bw.operator} size="sm" />
                    <div>
                      <strong className="font-mono-tabular">{bw.reference}</strong> ·{' '}
                      {bw.operator} ({bw.phoneNumber})
                      {bw.rejectionReason && (
                        <span className="text-red-500"> · Motif : {bw.rejectionReason}</span>
                      )}
                    </div>
                  </div>
                  <div className="font-mono-tabular font-bold">
                    {formatFcfa(bw.amountFcfa)} · {bw.status}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Règles de conformité financières */}
      <section
        className={`rounded-2xl border p-4 text-xs flex flex-wrap items-center justify-between gap-3 ${theme.cardMutedClass}`}
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            Mise min. <strong>{formatFcfa(config.minBetFcfa)}</strong> · Dépôt
            min. <strong>{formatFcfa(config.minDepositFcfa)}</strong> · Retrait
            réel min. <strong>{formatFcfa(config.minWithdrawalFcfa)}</strong>{' '}
            (max. <strong>{formatFcfa(config.maxWithdrawalFcfa)}</strong>) ·
            Plafond gains/jour <strong>{formatFcfa(config.dailyWinCapFcfa)}</strong>.
          </span>
        </div>
        <span className="font-mono-tabular font-semibold">
          Points gratuits : {user.freePoints} pts
        </span>
      </section>

      {/* Historique des opérations réelles (grand livre) */}
      <section className={`rounded-2xl border p-4 sm:p-6 space-y-4 ${theme.cardClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wallet className="w-5 h-5" aria-hidden="true" />
            <h2 className="font-display text-lg sm:text-xl font-bold">
              Grand livre réel FCFA ({ledger.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('HISTORY')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Voir les 6 historiques détaillés</span>
          </button>
        </div>

        {ledger.length === 0 ? (
          <p className={`text-sm ${theme.textSecondaryClass}`}>
            Aucune écriture comptable pour le moment. Rechargez votre compte via
            Wave ou Orange Money pour commencer.
          </p>
        ) : (
          <div className="divide-y divide-current/10 max-h-[460px] overflow-y-auto">
            {ledger.map((entry) => {
              const isCredit =
                entry.balanceAfter >= entry.balanceBefore &&
                (entry.type === 'DEPOSIT' ||
                  entry.type.endsWith('_WIN') ||
                  entry.type.endsWith('_REFUND') ||
                  entry.type === 'SPORTS_CASHOUT');
              return (
                <div
                  key={entry.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                >
                  <div className="flex items-start gap-2.5">
                    {isCredit ? (
                      <ArrowDownLeft
                        className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowUpRight
                        className="w-4 h-4 text-amber-500 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {LEDGER_LABELS[entry.type] || entry.type}
                      </div>
                      <div className={`text-xs ${theme.textSecondaryClass}`}>
                        Réf.{' '}
                        <span className="font-mono-tabular">{entry.reference}</span>{' '}
                        · {new Date(entry.createdAt).toLocaleString('fr-FR')}
                      </div>
                    </div>
                  </div>
                  <div className="sm:text-right font-mono-tabular">
                    <div
                      className={`font-bold ${
                        isCredit
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : ''
                      }`}
                    >
                      {isCredit ? '+' : ''}
                      {formatFcfa(entry.amountFcfa)}
                    </div>
                    <div className={`text-xs ${theme.textSecondaryClass}`}>
                      Solde après : {formatFcfa(entry.balanceAfter)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {withdrawals.some(
          (w) => w.status === 'EN_ATTENTE' || w.status === 'EN_COURS_VERIFICATION'
        ) && (
          <div className={`pt-2 text-xs ${theme.textSecondaryClass}`}>
            Vous avez des demandes de retrait en cours de vérification. Consultez
            le détail dans la page Retraits ou Historique.
          </div>
        )}
      </section>
    </div>
  );
}
