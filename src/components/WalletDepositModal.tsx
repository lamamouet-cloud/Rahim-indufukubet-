import { ChangeEvent, FormEvent, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Search,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  DepositRecord,
  FinancialConfig,
  MobileMoneyProvider,
  OperatorConfig,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';
import { OperatorLogo } from './OperatorLogo';

interface WalletDepositModalProps {
  theme: ThemeConfig;
  config: FinancialConfig;
  operators: OperatorConfig[];
  onClose: () => void;
  onDepositCreated: (deposit: DepositRecord) => void;
  onDepositUpdated?: (deposit: DepositRecord) => void;
}

const PRESET_AMOUNTS = [150, 500, 1000, 5000, 10000];

async function resizeProofImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image invalide ou corrompue.'));
      img.onload = () => {
        const maxSide = 960;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function WalletDepositModal({
  theme,
  config,
  operators,
  onClose,
  onDepositCreated,
  onDepositUpdated,
}: WalletDepositModalProps) {
  const enabledOps = operators.filter((o) => o.enabled);
  const [tab, setTab] = useState<'NEW' | 'LOOKUP'>('NEW');
  const [operator, setOperator] = useState<MobileMoneyProvider>(
    enabledOps[0]?.name ?? 'Wave'
  );
  const [phoneNumber, setPhoneNumber] = useState('');
  const [amountStr, setAmountStr] = useState(
    String(Math.max(500, config.minDepositFcfa))
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [lookupRef, setLookupRef] = useState('');
  const [activeDeposit, setActiveDeposit] = useState<{
    deposit: DepositRecord;
    message: string;
  } | null>(null);

  const [userTxRef, setUserTxRef] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofImageData, setProofImageData] = useState<string | null>(null);
  const [proofFileName, setProofFileName] = useState('');

  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const selectedOp = operators.find((o) => o.name === operator);
  const parsedAmount = Math.floor(Number(amountStr) || 0);
  const isWave = operator === 'Wave';
  const isOrange = operator === 'Orange Money';

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copié : ${text}`);
      setTimeout(() => setCopiedMsg(null), 2500);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleInitDeposit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    if (!Number.isFinite(parsedAmount) || parsedAmount < config.minDepositFcfa) {
      setError(`Le dépôt minimum est de ${formatFcfa(config.minDepositFcfa)}.`);
      return;
    }
    if (!isWave && !phoneNumber.trim()) {
      setError('Veuillez saisir votre numéro Mobile Money émetteur.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        deposit: DepositRecord;
        message: string;
      }>('/api/wallet/deposits', {
        method: 'POST',
        body: {
          operator,
          amountFcfa: parsedAmount,
          phoneNumber: phoneNumber.trim(),
          idempotencyKey,
        },
      });
      setActiveDeposit(res);
      setUserTxRef(res.deposit.userTxRef || '');
      setProofNote(res.deposit.proofNote || '');
      setIdempotencyKey(crypto.randomUUID());
      onDepositCreated(res.deposit);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de l’initiation du dépôt.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLookupDeposit = async (e: FormEvent) => {
    e.preventDefault();
    if (!lookupRef.trim()) return;
    setError(null);
    setSuccessNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ deposit: DepositRecord }>(
        `/api/wallet/deposits/lookup?reference=${encodeURIComponent(lookupRef.trim())}`
      );
      setActiveDeposit({
        deposit: res.deposit,
        message:
          'Transaction retrouvée. Vous pouvez compléter ou vérifier la preuve de paiement.',
      });
      setUserTxRef(res.deposit.userTxRef || '');
      setProofNote(res.deposit.proofNote || '');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Transaction introuvable.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await resizeProofImage(file);
      if (dataUrl.length > 470000) {
        setError("L'image est trop lourde même après compression. Choisissez une capture plus petite.");
        return;
      }
      setProofImageData(dataUrl);
      setProofFileName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lecture capture.');
    }
  };

  const handleSubmitProof = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDeposit) return;
    setError(null);
    setSuccessNotice(null);
    if (userTxRef.trim().length < 4) {
      setError(
        'Saisissez la référence de transaction reçue par SMS ou sur votre reçu (4 caractères minimum).'
      );
      return;
    }

    setSubmittingProof(true);
    try {
      const res = await apiRequest<{
        deposit: DepositRecord;
        message: string;
      }>(`/api/wallet/deposits/${activeDeposit.deposit.id}/submit-proof`, {
        method: 'POST',
        body: {
          userTxRef: userTxRef.trim(),
          proofNote: proofNote.trim(),
          proofImageData,
        },
      });
      setActiveDeposit({ deposit: res.deposit, message: res.message });
      setSuccessNotice(res.message);
      onDepositUpdated?.(res.deposit);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la soumission de la preuve.'
      );
    } finally {
      setSubmittingProof(false);
    }
  };

  const waveUrl =
    activeDeposit?.deposit.checkoutUrl ||
    selectedOp?.paymentLink ||
    'https://pay.wave.com/m/M_ci_AZuHMwU5nfB4/c/ci/';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D16] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deposit-modal-title"
    >
      <div
        className={`w-full max-w-lg rounded-2xl border p-5 sm:p-7 space-y-5 max-h-[92vh] overflow-y-auto ${theme.cardClass}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="deposit-modal-title"
              className="font-display text-2xl font-bold tracking-tight"
            >
              Recharger mon compte
            </h2>
            <p className={`text-xs sm:text-sm mt-1 ${theme.textSecondaryClass}`}>
              Minimum : {formatFcfa(config.minDepositFcfa)} · Crédit uniquement
              après vérification réelle du paiement.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className={`p-2 rounded-lg cursor-pointer ${theme.buttonSecondaryClass}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {copiedMsg && (
          <div className={`rounded-xl border px-3 py-2 text-xs font-semibold ${theme.accentSoftClass}`}>
            {copiedMsg}
          </div>
        )}

        {activeDeposit ? (
          <div className="space-y-4">
            <div className={`rounded-xl border p-4 space-y-3 ${theme.cardMutedClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                  <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span className="font-display text-sm sm:text-base font-bold">
                    Statut :{' '}
                    {activeDeposit.deposit.status === 'EN_ATTENTE_VALIDATION'
                      ? 'EN ATTENTE DE VALIDATION'
                      : activeDeposit.deposit.status}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(activeDeposit.deposit.reference, 'Référence')
                  }
                  className="inline-flex items-center gap-1 text-xs font-mono-tabular underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{activeDeposit.deposit.reference}</span>
                </button>
              </div>

              <dl className="grid grid-cols-2 gap-y-1.5 text-sm">
                <dt className={theme.textSecondaryClass}>Opérateur</dt>
                <dd className="font-semibold flex items-center justify-end gap-2">
                  <OperatorLogo operator={activeDeposit.deposit.operator} size="sm" />
                  <span>{activeDeposit.deposit.operator}</span>
                </dd>
                <dt className={theme.textSecondaryClass}>Montant à payer</dt>
                <dd className="font-mono-tabular text-base font-extrabold text-right">
                  {formatFcfa(activeDeposit.deposit.amountFcfa)}
                </dd>
              </dl>

              {activeDeposit.deposit.operator === 'Orange Money' && (
                <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 p-3.5 space-y-1.5 text-xs">
                  <div className="font-bold text-orange-600 dark:text-orange-400">
                    Numéro officiel Orange Money à créditer :
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-lg font-extrabold tracking-wide">
                      0712629007
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('0712629007', 'Numéro OM')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-600 text-white font-semibold cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copier</span>
                    </button>
                  </div>
                  <p>
                    Envoyez exactement{' '}
                    <strong>{formatFcfa(activeDeposit.deposit.amountFcfa)}</strong>{' '}
                    au <strong>0712629007</strong> puis renseignez la référence
                    ci-dessous.
                  </p>
                </div>
              )}

              {activeDeposit.deposit.operator === 'Wave' && (
                <div className="space-y-2 pt-1">
                  <a
                    href={waveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold ${theme.accentBgClass} ${theme.accentHoverClass}`}
                  >
                    <span>
                      Payer {formatFcfa(activeDeposit.deposit.amountFcfa)} sur Wave
                    </span>
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  </a>
                  <p className={`text-[11px] ${theme.textSecondaryClass}`}>
                    Après votre paiement sur Wave, revenez sur INDUFUKU et
                    validez votre référence de transaction ci-dessous.
                  </p>
                </div>
              )}

              <p className={`text-xs ${theme.textSecondaryClass}`}>
                {activeDeposit.deposit.instructions}
              </p>
            </div>

            {activeDeposit.deposit.status !== 'CONFIRME' &&
              activeDeposit.deposit.status !== 'ECHOUE' && (
                <form onSubmit={handleSubmitProof} className="space-y-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="dep-tx-ref"
                      className="block text-xs font-semibold"
                    >
                      Référence de transaction opérateur (SMS / Reçu Wave ou OM)
                    </label>
                    <input
                      id="dep-tx-ref"
                      type="text"
                      required
                      minLength={4}
                      value={userTxRef}
                      onChange={(e) => setUserTxRef(e.target.value)}
                      placeholder="Ex. CI261206.1422.A98312 ou ID Wave"
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm font-mono-tabular ${theme.inputClass}`}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dep-proof-note"
                      className="block text-xs font-semibold"
                    >
                      Note complémentaire (optionnel)
                    </label>
                    <input
                      id="dep-proof-note"
                      type="text"
                      value={proofNote}
                      onChange={(e) => setProofNote(e.target.value)}
                      placeholder="Nom expéditeur ou heure du transfert..."
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm ${theme.inputClass}`}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dep-proof-file"
                      className="block text-xs font-semibold"
                    >
                      Preuve de paiement / Capture d’écran (optionnel)
                    </label>
                    <label
                      htmlFor="dep-proof-file"
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${theme.buttonSecondaryClass}`}
                    >
                      <span className="truncate">
                        {proofFileName || 'Joindre une capture d’écran...'}
                      </span>
                      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </label>
                    <input
                      id="dep-proof-file"
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleFileChange(e)}
                      className="sr-only"
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400"
                    >
                      {error}
                    </div>
                  )}

                  {successNotice && (
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${theme.accentSoftClass}`}
                    >
                      {successNotice}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingProof}
                    className={`w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer min-h-[46px] disabled:opacity-60 ${theme.accentBgClass} ${theme.accentHoverClass}`}
                  >
                    {submittingProof
                      ? 'Envoi pour vérification...'
                      : "J'ai effectué mon paiement"}
                  </button>
                </form>
              )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveDeposit(null);
                  setSuccessNotice(null);
                  setError(null);
                }}
                className={`flex-1 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                Autre dépôt
              </button>
              <button
                type="button"
                onClick={onClose}
                className={`flex-1 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                Fermer
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Switch Nouveau dépôt / Retrouver une transaction */}
            <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl border ${theme.cardMutedClass}`}>
              <button
                type="button"
                onClick={() => {
                  setTab('NEW');
                  setError(null);
                }}
                className={`py-2.5 px-2 rounded-lg text-xs font-bold cursor-pointer min-h-[38px] transition-colors ${
                  tab === 'NEW'
                    ? `${theme.accentBgClass} shadow-sm`
                    : `${theme.textPrimaryClass} hover:bg-current/10`
                }`}
              >
                Nouveau dépôt
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('LOOKUP');
                  setError(null);
                }}
                className={`py-2.5 px-2 rounded-lg text-xs font-bold cursor-pointer min-h-[38px] transition-colors ${
                  tab === 'LOOKUP'
                    ? `${theme.accentBgClass} shadow-sm`
                    : `${theme.textPrimaryClass} hover:bg-current/10`
                }`}
              >
                Retrouver ma transaction
              </button>
            </div>

            {tab === 'LOOKUP' ? (
              <form onSubmit={handleLookupDeposit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="lookup-ref" className="block text-xs font-semibold">
                    Référence INDUFUKU (ex. DEP-...)
                  </label>
                  <div className="relative">
                    <Search
                      className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                      aria-hidden="true"
                    />
                    <input
                      id="lookup-ref"
                      type="text"
                      required
                      value={lookupRef}
                      onChange={(e) => setLookupRef(e.target.value)}
                      placeholder="DEP-..."
                      className={`w-full rounded-xl border pl-10 pr-4 py-3 text-sm font-mono-tabular ${theme.inputClass}`}
                    />
                  </div>
                </div>
                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400"
                  >
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className={`w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
                >
                  {loading ? 'Recherche...' : 'Retrouver mon dépôt'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleInitDeposit} className="space-y-4">
                <div className="space-y-2">
                  <span className="block text-sm font-semibold">
                    1. Moyen de paiement
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {enabledOps.map((op) => {
                      const selected = operator === op.name;
                      return (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => setOperator(op.name)}
                          className={`rounded-xl border p-3 text-left transition-colors cursor-pointer min-h-[60px] flex items-center gap-2.5 ${
                            selected
                              ? `${theme.accentSoftClass} border-2`
                              : theme.buttonSecondaryClass
                          }`}
                        >
                          <OperatorLogo operator={op.name} size="md" />
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold truncate">
                              {op.name}
                            </div>
                            <div className="text-[11px] opacity-75 mt-0.5 truncate">
                              {op.name === 'Wave'
                                ? 'Lien officiel Wave CI'
                                : op.name === 'Orange Money'
                                  ? 'N° 0712629007'
                                  : op.ussdCode}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {isOrange && (
                  <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 p-3 text-xs space-y-1">
                    <div className="font-bold text-orange-600 dark:text-orange-400">
                      Orange Money officiel : 0712629007
                    </div>
                    <p>
                      Vous recevrez votre référence unique puis pourrez joindre
                      votre référence et preuve de transfert.
                    </p>
                  </div>
                )}

                {!isOrange && selectedOp && (
                  <div className={`rounded-xl border p-3 text-xs space-y-1 ${theme.cardMutedClass}`}>
                    <div className="font-semibold">{selectedOp.name}</div>
                    <p>{selectedOp.depositInstructions}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="dep-amount" className="block text-sm font-semibold">
                    2. Montant à recharger (min. {formatFcfa(config.minDepositFcfa)})
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_AMOUNTS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountStr(String(preset))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular font-semibold cursor-pointer ${
                          parsedAmount === preset
                            ? theme.accentBgClass
                            : theme.buttonSecondaryClass
                        }`}
                      >
                        {preset.toLocaleString('fr-FR')} F
                      </button>
                    ))}
                  </div>
                  <input
                    id="dep-amount"
                    type="text"
                    inputMode="numeric"
                    required
                    value={amountStr}
                    onChange={(e) =>
                      setAmountStr(e.target.value.replace(/[^\d]/g, ''))
                    }
                    placeholder="Montant personnalisé en FCFA"
                    className={`w-full rounded-xl border px-4 py-3 text-base font-mono-tabular focus:outline-none focus:ring-2 ${theme.inputClass}`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="dep-phone" className="block text-sm font-semibold">
                    3. Numéro Mobile Money émetteur{' '}
                    {isWave ? '(optionnel pour Wave)' : ''}
                  </label>
                  <div className="relative">
                    <Smartphone
                      className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                      aria-hidden="true"
                    />
                    <input
                      id="dep-phone"
                      type="tel"
                      required={!isWave}
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="Ex. 07 01 02 03 04"
                      className={`w-full rounded-xl border pl-10 pr-4 py-3 text-base focus:outline-none focus:ring-2 ${theme.inputClass}`}
                    />
                  </div>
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
                  disabled={loading}
                  className={`w-full rounded-xl px-5 py-3.5 text-sm font-bold transition-colors cursor-pointer min-h-[48px] disabled:opacity-60 ${theme.accentBgClass} ${theme.accentHoverClass}`}
                >
                  {loading
                    ? 'Initialisation en cours...'
                    : isWave
                      ? `Continuer vers Wave (${formatFcfa(parsedAmount)})`
                      : `Obtenir les instructions (${formatFcfa(parsedAmount)})`}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
