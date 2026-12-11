import { FormEvent, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Mail,
  Smartphone,
  User as UserIcon,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  FinancialConfig,
  MobileMoneyProvider,
  OperatorConfig,
  UserAccount,
  WithdrawalRecord,
  WithdrawalStatus,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';
import { OperatorLogo } from './OperatorLogo';

interface WithdrawPageProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  operators: OperatorConfig[];
  withdrawals: WithdrawalRecord[];
  onBack: () => void;
  onWithdrawalCreated: (user: UserAccount, withdrawal: WithdrawalRecord) => void;
  onGoToProfile: () => void;
}

export function getWithdrawalStatusBadge(status: WithdrawalStatus) {
  if (status === 'EN_ATTENTE') {
    return {
      label: 'EN ATTENTE',
      classes: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
    };
  }
  if (status === 'EN_COURS_VERIFICATION' || status === 'VALIDE') {
    return {
      label: 'EN COURS DE VÉRIFICATION',
      classes:
        'border-orange-500/40 bg-orange-500/15 text-orange-600 dark:text-orange-400',
    };
  }
  if (status === 'RETRAIT_EFFECTUE') {
    return {
      label: 'RETRAIT EFFECTUÉ',
      classes:
        'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    };
  }
  return {
    label: 'REFUSÉ',
    classes: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
  };
}

export function WithdrawPage({
  theme,
  user,
  config,
  operators,
  withdrawals,
  onBack,
  onWithdrawalCreated,
  onGoToProfile,
}: WithdrawPageProps) {
  const [lastName, setLastName] = useState(user.lastName);
  const [firstName, setFirstName] = useState(user.firstName);
  const [phoneNumber, setPhoneNumber] = useState(user.phone);
  const [email, setEmail] = useState(user.email);
  const [operator, setOperator] = useState<MobileMoneyProvider>('Wave');
  const [amountStr, setAmountStr] = useState(String(config.minWithdrawalFcfa));
  const [showReview, setShowReview] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationModalMsg, setConfirmationModalMsg] = useState<string | null>(
    null
  );

  const enabledOps = operators.filter((o) => o.enabled);

  const handleReview = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const amount = Math.floor(Number(amountStr) || 0);
    if (
      !Number.isFinite(amount) ||
      amount < config.minWithdrawalFcfa ||
      amount > config.maxWithdrawalFcfa
    ) {
      setError(
        `Le montant doit être compris entre ${formatFcfa(config.minWithdrawalFcfa)} et ${formatFcfa(config.maxWithdrawalFcfa)}.`
      );
      return;
    }
    if (amount > user.availableFcfa) {
      setError(
        `Solde disponible insuffisant (${formatFcfa(user.availableFcfa)}).`
      );
      return;
    }
    setShowReview(true);
  };

  const handleConfirm = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        withdrawal: WithdrawalRecord;
        user: UserAccount;
        confirmationMessage: string;
      }>('/api/wallet/withdrawals', {
        method: 'POST',
        body: {
          operator,
          firstName,
          lastName,
          phoneNumber,
          email,
          amountFcfa: Math.floor(Number(amountStr)),
          idempotencyKey,
        },
      });

      onWithdrawalCreated(res.user, res.withdrawal);
      setShowReview(false);
      setIdempotencyKey(crypto.randomUUID());
      setConfirmationModalMsg(res.confirmationMessage);
    } catch (err) {
      setShowReview(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la demande de retrait.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer min-h-[44px] ${theme.buttonSecondaryClass}`}
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Retour au portefeuille</span>
        </button>

        <div className="font-mono-tabular text-xs sm:text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Retirable : <strong>{formatFcfa(user.availableFcfa)}</strong>
          </span>
          {(user.playOnlyFcfa ?? 0) > 0 && (
            <span className="text-amber-600 dark:text-amber-400">
              Jeu uniquement (non retirable) :{' '}
              <strong>{formatFcfa(user.playOnlyFcfa ?? 0)}</strong>
            </span>
          )}
          <span>
            En attente : <strong>{formatFcfa(user.lockedFcfa)}</strong>
          </span>
        </div>
      </div>

      {!config.regulatoryValidated && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 flex items-start gap-3">
          <AlertTriangle
            className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="text-xs sm:text-sm">
            <strong>Validation réglementaire requise :</strong> les retraits en
            argent réel sont temporairement verrouillés jusqu’à la confirmation
            de l’agrément officiel par l’administration (Admin → Limites &amp;
            Régulation).
          </div>
        </div>
      )}

      {user.kycStatus !== 'VERIFIE' && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="text-sm">
              <strong>Vérification d’identité (KYC) requise :</strong> votre
              statut actuel est <strong>{user.kycStatus}</strong>. Complétez et
              faites valider votre identité (18+) avant tout retrait Mobile Money.
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToProfile}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold shrink-0 cursor-pointer ${theme.accentBgClass}`}
          >
            Vérifier mon identité
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section
          className={`lg:col-span-7 rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}
        >
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
              Demande de retrait Mobile Money
            </h1>
            <p className={`text-sm mt-1 ${theme.textSecondaryClass}`}>
              Minimum : {formatFcfa(config.minWithdrawalFcfa)} · Maximum :{' '}
              {formatFcfa(config.maxWithdrawalFcfa)} par transaction.
            </p>
          </div>

          {!showReview ? (
            <form onSubmit={handleReview} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="wdr-last" className="block text-sm font-semibold">
                    Nom
                  </label>
                  <div className="relative">
                    <UserIcon
                      className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                      aria-hidden="true"
                    />
                    <input
                      id="wdr-last"
                      type="text"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className={`w-full rounded-xl border pl-10 pr-4 py-3 text-base ${theme.inputClass}`}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="wdr-first" className="block text-sm font-semibold">
                    Prénom
                  </label>
                  <input
                    id="wdr-first"
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className={`w-full rounded-xl border px-4 py-3 text-base ${theme.inputClass}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-sm font-semibold">
                  Opérateur Mobile Money
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {enabledOps.map((op) => {
                    const selected = operator === op.name;
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => setOperator(op.name as MobileMoneyProvider)}
                        className={`flex items-center gap-2 rounded-xl border p-2.5 text-left cursor-pointer min-h-[48px] transition-colors ${
                          selected
                            ? `${theme.accentSoftClass} border-2`
                            : theme.buttonSecondaryClass
                        }`}
                      >
                        <OperatorLogo operator={op.name} size="sm" />
                        <span className="text-xs font-bold leading-tight truncate">
                          {op.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="wdr-op" className="block text-sm font-semibold">
                    Opérateur sélectionné
                  </label>
                  <div className="flex items-center gap-2">
                    <OperatorLogo operator={operator} size="md" />
                    <select
                      id="wdr-op"
                      value={operator}
                      onChange={(e) =>
                        setOperator(e.target.value as MobileMoneyProvider)
                      }
                      className={`w-full rounded-xl border px-4 py-3 text-base cursor-pointer ${theme.inputClass}`}
                    >
                      {enabledOps.map((op) => (
                        <option key={op.id} value={op.name}>
                          {op.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="wdr-phone" className="block text-sm font-semibold">
                    Numéro de compte de paiement
                  </label>
                  <div className="relative">
                    <Smartphone
                      className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                      aria-hidden="true"
                    />
                    <input
                      id="wdr-phone"
                      type="tel"
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+225 07 01 02 03 04"
                      className={`w-full rounded-xl border pl-10 pr-4 py-3 text-base ${theme.inputClass}`}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wdr-email" className="block text-sm font-semibold">
                  Adresse email
                </label>
                <div className="relative">
                  <Mail
                    className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                    aria-hidden="true"
                  />
                  <input
                    id="wdr-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nom@exemple.com"
                    className={`w-full rounded-xl border pl-10 pr-4 py-3 text-base ${theme.inputClass}`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wdr-amount" className="block text-sm font-semibold">
                  Montant demandé (FCFA)
                </label>
                <input
                  id="wdr-amount"
                  type="text"
                  inputMode="numeric"
                  required
                  value={amountStr}
                  onChange={(e) =>
                    setAmountStr(e.target.value.replace(/[^\d]/g, ''))
                  }
                  placeholder={String(config.minWithdrawalFcfa)}
                  className={`w-full rounded-xl border px-4 py-3 text-base font-mono-tabular ${theme.inputClass}`}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-600 dark:text-red-400"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                className={`w-full rounded-xl px-5 py-3.5 text-base font-bold cursor-pointer min-h-[48px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                Vérifier le récapitulatif
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div className={`rounded-xl border p-5 space-y-3 ${theme.cardMutedClass}`}>
                <h2 className="font-display text-lg font-bold">
                  Récapitulatif avant validation
                </h2>
                <dl className="grid grid-cols-2 gap-y-2 text-sm">
                  <dt className={theme.textSecondaryClass}>Nom &amp; prénom</dt>
                  <dd className="font-semibold text-right">
                    {firstName} {lastName}
                  </dd>
                  <dt className={theme.textSecondaryClass}>Opérateur</dt>
                  <dd className="font-semibold text-right">{operator}</dd>
                  <dt className={theme.textSecondaryClass}>Numéro</dt>
                  <dd className="font-mono-tabular font-semibold text-right">
                    {phoneNumber}
                  </dd>
                  <dt className={theme.textSecondaryClass}>E-mail</dt>
                  <dd className="text-right truncate">{email}</dd>
                  <dt className={theme.textSecondaryClass}>Montant demandé</dt>
                  <dd className="font-mono-tabular text-lg font-bold text-right">
                    {formatFcfa(Math.floor(Number(amountStr) || 0))}
                  </dd>
                </dl>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowReview(false)}
                  className={`w-1/3 rounded-xl px-4 py-3 text-sm font-semibold cursor-pointer min-h-[44px] ${theme.buttonSecondaryClass}`}
                >
                  Modifier
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleConfirm}
                  className={`w-2/3 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer min-h-[44px] disabled:opacity-60 ${theme.accentBgClass} ${theme.accentHoverClass}`}
                >
                  {loading
                    ? 'Enregistrement...'
                    : 'Soumettre ma demande de retrait'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Suivi en temps réel des statuts de retraits */}
        <aside
          className={`lg:col-span-5 rounded-2xl border p-6 space-y-4 ${theme.cardClass}`}
        >
          <h2 className="font-display text-xl font-bold">
            Suivi de vos retraits
          </h2>
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="text-red-600 dark:text-red-400">EN ATTENTE</span>
            <span>·</span>
            <span className="text-orange-600 dark:text-orange-400">
              EN COURS DE VÉRIFICATION
            </span>
            <span>·</span>
            <span className="text-emerald-600 dark:text-emerald-400">
              RETRAIT EFFECTUÉ
            </span>
          </div>

          {withdrawals.length === 0 ? (
            <p className={`text-sm ${theme.textSecondaryClass}`}>
              Aucune demande de retrait enregistrée.
            </p>
          ) : (
            <div className="space-y-3 max-h-[440px] overflow-y-auto pr-1">
              {withdrawals.map((w) => {
                const badge = getWithdrawalStatusBadge(w.status);
                return (
                  <div
                    key={w.id}
                    className={`rounded-xl border p-4 space-y-2 ${theme.cardMutedClass}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-bold text-sm">
                        {formatFcfa(w.amountFcfa)}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-bold ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <OperatorLogo operator={w.operator} size="sm" />
                        <span>
                          {w.operator} · {w.phoneNumber}
                        </span>
                      </span>
                      <span className="font-mono-tabular">{w.reference}</span>
                    </div>
                    {w.providerTxId && (
                      <div className="text-xs font-mono-tabular opacity-80">
                        Réf. opérateur : {w.providerTxId}
                      </div>
                    )}
                    {w.rejectionReason && (
                      <div className="text-xs text-red-600 dark:text-red-400 font-medium">
                        Motif : {w.rejectionReason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {confirmationModalMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D16] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className={`w-full max-w-md rounded-2xl border p-6 space-y-5 ${theme.cardClass}`}
          >
            <div className="flex items-start gap-3">
              <Clock
                className="w-6 h-6 text-orange-500 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-2">
                <h2 className="font-display text-lg font-bold">
                  Demande enregistrée
                </h2>
                <p className="text-sm leading-relaxed">{confirmationModalMsg}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setConfirmationModalMsg(null)}
              className={`w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
