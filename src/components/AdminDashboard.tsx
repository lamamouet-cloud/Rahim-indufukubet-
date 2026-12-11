import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Lock, Shield, ShieldAlert } from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import { FinancialConfig, UserAccount } from '../types/game';
import { apiRequest } from '../utils/api';
import {
  AdminDashboardData,
  SuperAdminControlCenter,
} from './SuperAdminControlCenter';

interface AdminDashboardProps {
  theme: ThemeConfig;
  user: UserAccount;
  needsAdminBootstrap: boolean;
  envPasscodeConfigured?: boolean;
  onUserUpdated: (user: UserAccount) => void;
  onConfigUpdated: (config: FinancialConfig) => void;
}

export function AdminDashboard({
  theme,
  user,
  needsAdminBootstrap,
  envPasscodeConfigured = false,
  onUserUpdated,
  onConfigUpdated,
}: AdminDashboardProps) {
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverSending, setRecoverSending] = useState(false);
  const [recoverSubmitting, setRecoverSubmitting] = useState(false);
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPin, setRecoverNewPin] = useState('');
  const [recoverConfirmPin, setRecoverConfirmPin] = useState('');
  const [recoverInfo, setRecoverInfo] = useState<string | null>(null);
  const [recoverPreviewCode, setRecoverPreviewCode] = useState<string | null>(null);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [adminCouponsList, setAdminCouponsList] = useState<
    Array<{
      id: string;
      title: string;
      description: string;
      selections: Array<{
        matchLabel: string;
        marketName: string;
        selectionLabel: string;
        odds: number;
      }>;
      totalOdds: number;
      suggestedStake: number;
      active: boolean;
      shareCode: string;
      createdAt: string;
    }>
  >([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isStaff = user.role === 'admin' || user.role === 'developer';
  const isElevated = isStaff && Boolean(user.adminElevated);

  const loadAdminCoupons = useCallback(async () => {
    try {
      const res = await apiRequest<{ coupons: typeof adminCouponsList }>('/api/admin/coupons');
      if (res && Array.isArray(res.coupons)) {
        setAdminCouponsList(res.coupons);
      }
    } catch {
      // ignore for roles without coupon permission
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest<AdminDashboardData>('/api/admin/dashboard');
      setData(res);
      await loadAdminCoupons();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement admin.');
    }
  }, [loadAdminCoupons]);

  useEffect(() => {
    if (isElevated) {
      void loadDashboard();
    }
  }, [isElevated, loadDashboard]);

  const handleBootstrapOrLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const endpoint = needsAdminBootstrap
        ? '/api/admin/bootstrap'
        : '/api/admin/authenticate';
      const res = await apiRequest<{ user: UserAccount }>(endpoint, {
        method: 'POST',
        body: { passcode },
      });
      onUserUpdated(res.user);
      setPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Accès refusé.');
    }
  };

  const handleDeElevate = async () => {
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/admin/de-elevate', {
        method: 'POST',
      });
      onUserUpdated(res.user);
      setData(null);
    } catch {
      // ignore
    }
  };

  const handleRequestPinRecovery = async () => {
    setRecoverError(null);
    setRecoverInfo(null);
    setRecoverPreviewCode(null);
    setRecoverSending(true);
    try {
      const res = await apiRequest<{
        message: string;
        previewCode?: string;
      }>('/api/admin/recover-pin/request', {
        method: 'POST',
        body: {},
      });
      setRecoverInfo(res.message);
      if (res.previewCode) {
        setRecoverPreviewCode(res.previewCode);
      }
    } catch (err) {
      setRecoverError(
        err instanceof Error ? err.message : 'Impossible d’envoyer le code de récupération.'
      );
    } finally {
      setRecoverSending(false);
    }
  };

  const handleConfirmPinRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setRecoverError(null);
    if (recoverNewPin.length < 8) {
      setRecoverError('Le nouveau code PIN doit contenir au moins 8 caractères.');
      return;
    }
    if (recoverNewPin !== recoverConfirmPin) {
      setRecoverError('Les deux saisies du nouveau code PIN ne correspondent pas.');
      return;
    }
    setRecoverSubmitting(true);
    try {
      const res = await apiRequest<{
        message: string;
        user: UserAccount;
      }>('/api/admin/recover-pin/confirm', {
        method: 'POST',
        body: {
          code: recoverCode.trim(),
          newPin: recoverNewPin,
          confirmPin: recoverConfirmPin,
        },
      });
      setRecoverCode('');
      setRecoverNewPin('');
      setRecoverConfirmPin('');
      setRecoverPreviewCode(null);
      setRecoverOpen(false);
      setAuthError(null);
      onUserUpdated(res.user);
    } catch (err) {
      setRecoverError(
        err instanceof Error ? err.message : 'Échec de réinitialisation du PIN.'
      );
    } finally {
      setRecoverSubmitting(false);
    }
  };

  // Bloquer strictement tout compte joueur (sauf bootstrap initial unique si aucun admin)
  if (!isStaff && !needsAdminBootstrap) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className={`rounded-2xl border p-6 sm:p-8 space-y-4 ${theme.cardClass}`}>
          <div className="flex items-center gap-2.5 text-[#D91B24]">
            <ShieldAlert className="w-6 h-6 shrink-0" aria-hidden="true" />
            <h1 className="font-display text-xl sm:text-2xl font-bold">
              Accès Administration Restreint
            </h1>
          </div>
          <p className={`text-sm ${theme.textSecondaryClass}`}>
            Votre compte (<strong>{user.username}</strong>) possède le rôle{' '}
            <strong>joueur</strong>. Pour des raisons de sécurité, aucun joueur ne peut
            s’auto-promouvoir ni accéder au panneau d’administration.
          </p>
          <p className={`text-xs ${theme.textSecondaryClass}`}>
            Seul un compte disposant déjà du rôle <strong>admin</strong> ou{' '}
            <strong>developer</strong> validé côté serveur peut déverrouiller cet espace
            via double authentification.
          </p>
        </div>
      </div>
    );
  }

  if (!isElevated) {
    return (
      <div className="max-w-md mx-auto py-8">
        <div className={`rounded-2xl border p-6 sm:p-8 space-y-5 ${theme.cardClass}`}>
          <div className="flex items-center gap-2.5">
            <Shield className="w-6 h-6 text-[#F59E0B]" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold">
              {needsAdminBootstrap
                ? 'Initialisation Administrateur'
                : 'Authentification 2FA Admin'}
            </h1>
          </div>
          <p className={`text-sm ${theme.textSecondaryClass}`}>
            {needsAdminBootstrap
              ? envPasscodeConfigured
                ? `Aucun compte administrateur n’existe encore sur cette instance. Un code maître serveur est configuré : saisissez-le pour promouvoir « ${user.username} » en premier Administrateur.`
                : `Aucun compte administrateur n’existe encore sur cette instance. Définissez le code maître initial (8 caractères minimum) pour « ${user.username} ».`
              : `Compte autorisé : ${user.username} (${user.role}). Saisissez votre code de sécurité administrateur (2FA) pour ouvrir le Super Admin Control Center.`}
          </p>

          <form onSubmit={handleBootstrapOrLogin} className="space-y-4">
            <div className="relative">
              <Lock
                className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${theme.textSecondaryClass}`}
                aria-hidden="true"
              />
              <input
                type="password"
                required
                minLength={needsAdminBootstrap && !envPasscodeConfigured ? 8 : 1}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={
                  needsAdminBootstrap && envPasscodeConfigured
                    ? 'Code maître serveur (ADMIN_PASSCODE)'
                    : 'Code PIN administrateur'
                }
                className={`w-full rounded-xl border pl-10 pr-4 py-3 text-base ${theme.inputClass}`}
              />
            </div>
            {authError && (
              <div
                role="alert"
                className="rounded-xl border border-[#D91B24] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B9141C]"
              >
                {authError}
              </div>
            )}
            <button
              type="submit"
              className={`w-full rounded-xl px-4 py-3 text-sm font-bold cursor-pointer min-h-[46px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              {needsAdminBootstrap
                ? 'Initialiser le premier compte Admin'
                : 'Déverrouiller la session Admin'}
            </button>
          </form>

          {!needsAdminBootstrap && isStaff && (
            <div className={`pt-3 border-t space-y-3 ${theme.borderClass}`}>
              <button
                type="button"
                onClick={() => {
                  setRecoverOpen((v) => !v);
                  setRecoverError(null);
                }}
                className={`text-xs font-semibold underline cursor-pointer ${theme.accentTextClass}`}
              >
                {recoverOpen
                  ? 'Masquer la récupération du code PIN'
                  : 'Code PIN Admin oublié ? Récupérer par email'}
              </button>

              {recoverOpen && (
                <div className={`rounded-xl border p-4 space-y-3 text-xs ${theme.cardMutedClass}`}>
                  <p className={theme.textSecondaryClass}>
                    Un code à 6 chiffres valable 15 minutes sera envoyé à votre adresse vérifiée (
                    <strong>{user.email}</strong>).
                  </p>
                  <button
                    type="button"
                    disabled={recoverSending}
                    onClick={() => void handleRequestPinRecovery()}
                    className={`w-full rounded-xl px-3.5 py-2.5 font-bold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
                  >
                    {recoverSending
                      ? 'Envoi du code...'
                      : 'Envoyer le code de récupération'}
                  </button>

                  {recoverInfo && (
                    <div className={`rounded-xl border px-3 py-2 font-semibold ${theme.accentSoftClass}`}>
                      <div>{recoverInfo}</div>
                      {recoverPreviewCode && (
                        <div className="mt-1 font-mono-tabular">
                          Code de vérification : <strong>{recoverPreviewCode}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {recoverError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-[#D91B24] bg-[#FEF2F2] px-3 py-2 text-[#B9141C]"
                    >
                      {recoverError}
                    </div>
                  )}

                  <form onSubmit={handleConfirmPinRecovery} className="space-y-2.5">
                    <input
                      type="text"
                      required
                      value={recoverCode}
                      onChange={(e) => setRecoverCode(e.target.value)}
                      placeholder="Code reçu par email (6 chiffres)"
                      className={`w-full rounded-xl border px-3 py-2.5 text-sm font-mono-tabular ${theme.inputClass}`}
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={recoverNewPin}
                      onChange={(e) => setRecoverNewPin(e.target.value)}
                      placeholder="Nouveau code PIN Admin (8+ caractères)"
                      className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={recoverConfirmPin}
                      onChange={(e) => setRecoverConfirmPin(e.target.value)}
                      placeholder="Confirmer le nouveau code PIN Admin"
                      className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                    />
                    <button
                      type="submit"
                      disabled={recoverSubmitting}
                      className={`w-full rounded-xl px-3.5 py-2.5 font-bold cursor-pointer min-h-[42px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
                    >
                      {recoverSubmitting
                        ? 'Validation...'
                        : 'Réinitialiser et déverrouiller Admin'}
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-7xl mx-auto py-8 rounded-2xl border border-[#1E293B] bg-[#080D1A] text-[#FFFFFF] p-6 text-sm">
        Chargement du Super Admin Control Center...
      </div>
    );
  }

  return (
    <SuperAdminControlCenter
      data={data}
      user={user}
      adminCouponsList={adminCouponsList}
      error={error}
      message={message}
      setError={setError}
      setMessage={setMessage}
      onReloadDashboard={loadDashboard}
      onReloadCoupons={loadAdminCoupons}
      onDeElevate={handleDeElevate}
      onConfigUpdated={onConfigUpdated}
    />
  );
}
