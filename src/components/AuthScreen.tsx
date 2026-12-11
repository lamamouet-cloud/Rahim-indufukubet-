import { FormEvent, useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  Mail,
  Phone,
  User as UserIcon,
  X,
} from 'lucide-react';
import { FinancialConfig, ThemeId, UserAccount } from '../types/game';
import { googleSignIn, syncFirebaseUserProfile } from '../lib/firebase';
import { apiRequest, setAuthToken, setCachedUser } from '../utils/api';

interface AuthScreenProps {
  themeId: ThemeId;
  config: FinancialConfig | null;
  onChangeTheme: (id: ThemeId) => void;
  onAuthenticated: (user: UserAccount) => void;
}

type AuthViewMode =
  | 'login'
  | 'register'
  | 'verify-email'
  | 'forgot-password'
  | 'reset-password';

export function AuthScreen({
  themeId,
  config,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthViewMode>('login');
  const [loginMethod, setLoginMethod] = useState<'password' | 'code'>('password');

  // Login states
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [loginCodeEmail, setLoginCodeEmail] = useState('');
  const [loginCodeSent, setLoginCodeSent] = useState(false);
  const [loginCode, setLoginCode] = useState('');
  const [loginCodePreview, setLoginCodePreview] = useState<string | null>(null);

  // Full 8-field Registration states
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegPw, setShowRegPw] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [promoStatus, setPromoStatus] = useState<{
    checked: boolean;
    valid: boolean;
    message: string;
  } | null>(null);

  // Verify email states
  const [pendingEmail, setPendingEmail] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyPreviewCode, setVerifyPreviewCode] = useState<string | null>(null);

  // Forgot / Reset password states
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetPreviewCode, setResetPreviewCode] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [supportNotice, setSupportNotice] = useState(false);

  // Lire ?promo=, ?verifyEmailToken=, ?resetToken= dans l'URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const promo = params.get('promo');
    const verifyTok = params.get('verifyEmailToken');
    const resetTok = params.get('resetToken');

    if (promo) {
      setMode('register');
      setPromoCode(promo.toUpperCase());
    }

    if (verifyTok) {
      setLoading(true);
      apiRequest<{ ok: boolean; token: string; user: UserAccount; message: string }>(
        '/api/auth/verify-email',
        { method: 'POST', body: { token: verifyTok } }
      )
        .then((res) => {
          window.history.replaceState({}, '', window.location.pathname);
          setAuthToken(res.token);
          onAuthenticated(res.user);
        })
        .catch((err) => {
          setMode('verify-email');
          setError(
            err instanceof Error
              ? err.message
              : 'Lien de vérification invalide ou expiré.'
          );
        })
        .finally(() => setLoading(false));
    } else if (resetTok) {
      setResetToken(resetTok);
      setMode('reset-password');
    }
  }, []);

  // Validation dynamique du code promo optionnel
  useEffect(() => {
    const clean = promoCode.trim().toUpperCase();
    if (!clean) {
      setPromoStatus(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{
        valid: boolean;
        code?: string;
        rewardFcfa?: number;
        ownerUsername?: string;
        error?: string;
      }>(`/api/promo/validate?code=${encodeURIComponent(clean)}`)
        .then((res) => {
          if (res.valid) {
            setPromoStatus({
              checked: true,
              valid: true,
              message: `Code valide (${res.ownerUsername || 'INDUFUKUBET'}) · Bonus parrainage ${res.rewardFcfa ?? 50} FCFA après confirmation.`,
            });
          } else {
            setPromoStatus({
              checked: true,
              valid: false,
              message: res.error || 'Code promo invalide.',
            });
          }
        })
        .catch(() => setPromoStatus(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [promoCode]);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      if (loginMethod === 'password') {
        const res = await apiRequest<{ token: string; user: UserAccount }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: { identifier, password },
          }
        );
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (!loginCodeSent) {
        const res = await apiRequest<{
          ok: boolean;
          message: string;
          previewCode?: string;
        }>('/api/auth/login-code/request', {
          method: 'POST',
          body: { email: loginCodeEmail },
        });
        setLoginCodeSent(true);
        setLoginCodePreview(res.previewCode ?? null);
        setInfoMessage(res.message);
      } else {
        const res = await apiRequest<{ token: string; user: UserAccount }>(
          '/api/auth/login-code/verify',
          {
            method: 'POST',
            body: { email: loginCodeEmail, code: loginCode },
          }
        );
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erreur d’authentification.';
      setError(msg);
      if (msg.toLowerCase().includes('confirmer votre adresse email')) {
        if (identifier.includes('@')) setPendingEmail(identifier.trim());
        setMode('verify-email');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (regPassword.length < 8) {
      setError('Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (regPassword !== confirmPassword) {
      setError('La confirmation du mot de passe ne correspond pas.');
      return;
    }
    if (!acceptTerms) {
      setError(
        'Vous devez cocher la case d’acceptation des conditions et règles de jeu responsable.'
      );
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        ok?: boolean;
        requiresEmailVerification?: boolean;
        token?: string;
        user?: UserAccount;
        email: string;
        message: string;
        previewCode?: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: {
          lastName,
          firstName,
          birthDate,
          phone,
          whatsapp,
          email,
          password: regPassword,
          confirmPassword,
          acceptTerms,
          promoCode: promoCode.trim() || undefined,
          preferredTheme: themeId,
        },
      });
      if (res.token && res.user) {
        setAuthToken(res.token);
        setCachedUser(res.user);
        onAuthenticated(res.user);
        return;
      }
      setPendingEmail(res.email);
      setVerifyPreviewCode(res.previewCode ?? null);
      setInfoMessage(res.message);
      setMode('verify-email');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible de créer le compte.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        token: string;
        user: UserAccount;
        message: string;
      }>('/api/auth/verify-email', {
        method: 'POST',
        body: { email: pendingEmail, code: verifyCode },
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code invalide.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerifyEmail = async () => {
    if (!pendingEmail.trim()) {
      setError('Saisissez votre adresse email pour recevoir un nouveau code.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        message: string;
        previewCode?: string;
      }>('/api/auth/resend-verification', {
        method: 'POST',
        body: { email: pendingEmail },
      });
      setVerifyPreviewCode(res.previewCode ?? null);
      setInfoMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur renvoi code.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        message: string;
        previewCode?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: resetEmail },
      });
      setResetPreviewCode(res.previewCode ?? null);
      setInfoMessage(res.message);
      setMode('reset-password');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur envoi.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>(
        '/api/auth/reset-password',
        {
          method: 'POST',
          body: {
            email: resetEmail,
            code: resetCode,
            token: resetToken || undefined,
            newPassword: resetNewPassword,
            confirmPassword: resetConfirmPassword,
          },
        }
      );
      window.history.replaceState({}, '', window.location.pathname);
      setInfoMessage(res.message);
      setResetToken('');
      setResetCode('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setMode('login');
      setLoginMethod('password');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec réinitialisation.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const { user: fbUser, idToken, accessToken } = await googleSignIn();
      const response = await fetch('/api/auth/firebase-google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          displayName: fbUser.displayName ?? '',
          preferredTheme: themeId,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        token?: string;
        user?: UserAccount;
        error?: string;
      };
      if (!response.ok || !data.token || !data.user) {
        throw new Error(
          data.error || 'Échec de connexion avec Google.'
        );
      }
      setAuthToken(data.token);
      void syncFirebaseUserProfile({
        uid: fbUser.uid,
        username: data.user.username,
        email: data.user.email,
        phone: data.user.phone || '',
        preferredTheme: data.user.preferredTheme || themeId,
      }).catch((err) => {
        console.warn('Firestore profile sync warning:', err);
      });

      if (accessToken) {
        void fetch('/api/contacts/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ googleAccessToken: accessToken }),
        }).catch(() => {});
      }

      onAuthenticated(data.user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de finaliser la connexion Google.'
      );
    } finally {
      setLoading(false);
    }
  };

  const solidInputClass =
    'w-full rounded-xl bg-[#F1F2F4] border border-[#E5E7EB] px-4 py-3.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D91B24] focus:border-[#D91B24]';

  const loginCanSubmit =
    loginMethod === 'password'
      ? identifier.trim().length > 0 && password.length > 0
      : !loginCodeSent
        ? loginCodeEmail.trim().length > 0
        : loginCode.trim().length > 0;

  return (
    <div className="min-h-screen bg-[#D91B24] text-[#FFFFFF] flex flex-col justify-between px-4 py-5 sm:py-8">
      {/* En-tête épuré centré sur fond rouge pur */}
      <header className="max-w-lg w-full mx-auto flex items-center justify-between">
        {mode !== 'login' ? (
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setInfoMessage(null);
            }}
            aria-label="Retour à la connexion"
            className="w-10 h-10 rounded-full bg-[#B9141C] hover:bg-[#991B1B] text-[#FFFFFF] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        ) : (
          <div className="w-10" aria-hidden="true" />
        )}

        <div className="bg-[#B9141C] px-3.5 py-1.5 rounded-xl inline-flex items-center gap-2.5 shadow-sm">
          <img
            src="/assets/aistudio/1796900528521_a1c4715b.jpg"
            alt="Logo INDUFUKUBET"
            className="w-8 h-8 rounded-lg object-cover bg-[#090D16] shrink-0"
          />
          <span className="font-display text-xl sm:text-2xl font-extrabold italic tracking-tight text-[#FFFFFF] whitespace-nowrap">
            INDUFUKUBET
          </span>
        </div>

        <div className="w-10" aria-hidden="true" />
      </header>

      {/* Carte blanche 100% opaque centrée */}
      <main
        className={`w-full mx-auto my-6 ${
          mode === 'register' ? 'max-w-lg' : 'max-w-md'
        }`}
      >
        <div className="bg-[#FFFFFF] text-[#111827] rounded-[28px] p-6 sm:p-8 space-y-5 shadow-md">
          <h1 className="font-display text-2xl sm:text-[26px] font-extrabold text-center tracking-tight text-[#111827]">
            {mode === 'login'
              ? 'Connexion'
              : mode === 'register'
                ? 'Inscription'
                : mode === 'verify-email'
                  ? 'Confirmation email'
                  : mode === 'forgot-password'
                    ? 'Mot de passe oublié'
                    : 'Nouveau mot de passe'}
          </h1>

          {infoMessage && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#065F46] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{infoMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#B9141C]"
            >
              {error}
            </div>
          )}

          {/* CONNEXION */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              {loginMethod === 'password' ? (
                <>
                  <div>
                    <label htmlFor="auth-id" className="sr-only">
                      Email ou pseudo
                    </label>
                    <input
                      id="auth-id"
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Email ou pseudo"
                      className={solidInputClass}
                    />
                  </div>

                  <div className="relative">
                    <label htmlFor="auth-pw" className="sr-only">
                      Mot de passe
                    </label>
                    <input
                      id="auth-pw"
                      type={showLoginPw ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mot de passe"
                      className={`${solidInputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPw((v) => !v)}
                      aria-label={
                        showLoginPw
                          ? 'Masquer le mot de passe'
                          : 'Afficher le mot de passe'
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer"
                    >
                      {showLoginPw ? (
                        <EyeOff className="w-5 h-5" aria-hidden="true" />
                      ) : (
                        <Eye className="w-5 h-5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label htmlFor="auth-code-email" className="sr-only">
                      Adresse email du compte
                    </label>
                    <input
                      id="auth-code-email"
                      type="email"
                      required
                      value={loginCodeEmail}
                      onChange={(e) => setLoginCodeEmail(e.target.value)}
                      placeholder="Adresse email du compte"
                      className={solidInputClass}
                    />
                  </div>
                  {loginCodeSent && (
                    <div className="space-y-2">
                      {loginCodePreview && (
                        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1">
                          <div>
                            Code temporaire généré :{' '}
                            <strong className="font-mono-tabular text-sm">
                              {loginCodePreview}
                            </strong>
                          </div>
                          <button
                            type="button"
                            onClick={() => setLoginCode(loginCodePreview)}
                            className="underline font-bold cursor-pointer"
                          >
                            Remplir le code
                          </button>
                        </div>
                      )}
                      <input
                        id="auth-temp-code"
                        type="text"
                        required
                        value={loginCode}
                        onChange={(e) => setLoginCode(e.target.value)}
                        placeholder="Code à 6 chiffres"
                        className={`${solidInputClass} font-mono-tabular`}
                      />
                    </div>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-xl px-5 py-3.5 text-sm sm:text-base font-extrabold transition-colors cursor-pointer min-h-[48px] text-[#FFFFFF] ${
                  loading || !loginCanSubmit
                    ? 'bg-[#F09BA0] hover:bg-[#D91B24]'
                    : 'bg-[#D91B24] hover:bg-[#B9141C]'
                }`}
              >
                {loading
                  ? 'Vérification...'
                  : loginMethod === 'code' && !loginCodeSent
                    ? 'Recevoir un code'
                    : 'Connexion'}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot-password');
                    setResetEmail(identifier.includes('@') ? identifier : '');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className="text-sm font-bold text-[#D91B24] hover:text-[#B9141C] cursor-pointer"
                >
                  Mot de passe oublié ?
                </button>
              </div>

              <div className="flex items-center gap-3 py-1">
                <div className="h-px flex-1 bg-[#E5E7EB]" />
                <span className="text-xs font-bold text-[#4B5563]">Ou</span>
                <div className="h-px flex-1 bg-[#E5E7EB]" />
              </div>

              <button
                type="button"
                onClick={() => {
                  setLoginMethod((m) => (m === 'password' ? 'code' : 'password'));
                  setError(null);
                  setInfoMessage(null);
                }}
                className="w-full rounded-xl bg-[#F1F2F4] hover:bg-[#E5E7EB] border border-[#E5E7EB] px-4 py-3.5 text-sm font-bold text-[#111827] cursor-pointer min-h-[46px]"
              >
                {loginMethod === 'password'
                  ? 'Connexion avec un code email'
                  : 'Connexion avec mot de passe'}
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full rounded-xl bg-[#FFFFFF] hover:bg-[#F8FAFC] border border-[#747775] px-4 py-3 text-sm font-semibold text-[#1F1F1F] inline-flex items-center justify-center gap-3 cursor-pointer min-h-[46px] shadow-xs disabled:opacity-60"
              >
                <svg
                  className="w-5 h-5 shrink-0"
                  viewBox="0 0 48 48"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>Continuer avec Google</span>
              </button>
            </form>
          )}

          {/* INSCRIPTION COMPLÈTE 8 CHAMPS */}
          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="reg-last" className="block text-xs font-bold mb-1 text-[#111827]">
                    Nom *
                  </label>
                  <div className="relative">
                    <UserIcon
                      className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                      aria-hidden="true"
                    />
                    <input
                      id="reg-last"
                      type="text"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Ex. Kouamé"
                      className={`${solidInputClass} pl-9 py-2.5`}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-first" className="block text-xs font-bold mb-1 text-[#111827]">
                    Prénom *
                  </label>
                  <input
                    id="reg-first"
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Ex. Konan"
                    className={`${solidInputClass} py-2.5`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reg-birth" className="block text-xs font-bold mb-1 text-[#111827]">
                  Date de naissance ({config?.minAge ?? 18}+ obligatoire) *
                </label>
                <div className="relative">
                  <Calendar
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                    aria-hidden="true"
                  />
                  <input
                    id="reg-birth"
                    type="date"
                    required
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className={`${solidInputClass} pl-9 py-2.5`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="reg-phone" className="block text-xs font-bold mb-1 text-[#111827]">
                    Téléphone *
                  </label>
                  <div className="relative">
                    <Phone
                      className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                      aria-hidden="true"
                    />
                    <input
                      id="reg-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0700000000"
                      className={`${solidInputClass} pl-9 py-2.5`}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-wa" className="block text-xs font-bold mb-1 text-[#111827]">
                    WhatsApp *
                  </label>
                  <input
                    id="reg-wa"
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="0700000000"
                    className={`${solidInputClass} py-2.5`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reg-email" className="block text-xs font-bold mb-1 text-[#111827]">
                  Adresse email *
                </label>
                <div className="relative">
                  <Mail
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                    aria-hidden="true"
                  />
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nom@exemple.com"
                    className={`${solidInputClass} pl-9 py-2.5`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="relative">
                  <label htmlFor="reg-pw" className="block text-xs font-bold mb-1 text-[#111827]">
                    Mot de passe (8+ car.) *
                  </label>
                  <input
                    id="reg-pw"
                    type={showRegPw ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Min. 8 caractères"
                    className={`${solidInputClass} py-2.5 pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPw((v) => !v)}
                    aria-label="Afficher ou masquer"
                    className="absolute right-2.5 bottom-2.5 text-[#4B5563] cursor-pointer"
                  >
                    {showRegPw ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <div>
                  <label htmlFor="reg-pw2" className="block text-xs font-bold mb-1 text-[#111827]">
                    Confirmer *
                  </label>
                  <input
                    id="reg-pw2"
                    type={showRegPw ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Retapez le mot de passe"
                    className={`${solidInputClass} py-2.5`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reg-promo" className="block text-xs font-bold mb-1 text-[#111827]">
                  Code promo (optionnel)
                </label>
                <div className="relative">
                  <Gift
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                    aria-hidden="true"
                  />
                  <input
                    id="reg-promo"
                    type="text"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    placeholder="Ex. IDF-XXXX"
                    className={`${solidInputClass} pl-9 py-2.5 font-mono-tabular uppercase`}
                  />
                </div>
                {promoStatus && (
                  <p
                    className={`text-xs mt-1 font-semibold ${
                      promoStatus.valid ? 'text-[#047857]' : 'text-[#B9141C]'
                    }`}
                  >
                    {promoStatus.message}
                  </p>
                )}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#374151] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  required
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                  className="mt-0.5 accent-[#D91B24]"
                />
                <span>
                  Je certifie avoir au moins {config?.minAge ?? 18} ans et
                  j’accepte les conditions d’utilisation et de jeu responsable INDUFUKUBET.
                </span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-5 py-3.5 text-sm sm:text-base font-extrabold cursor-pointer min-h-[48px] disabled:bg-[#F09BA0]"
              >
                <span>
                  {loading ? 'Création en cours...' : 'Créer mon compte'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
          )}

          {/* VÉRIFICATION EMAIL OBLIGATOIRE */}
          {mode === 'verify-email' && (
            <form onSubmit={handleVerifyEmailSubmit} className="space-y-4 text-sm">
              <p className="text-xs text-[#4B5563]">
                Saisissez le code à 6 chiffres envoyé à votre adresse email pour activer votre compte.
              </p>

              {verifyPreviewCode && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1">
                  <div>
                    Code de confirmation généré :{' '}
                    <strong className="font-mono-tabular text-sm">
                      {verifyPreviewCode}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVerifyCode(verifyPreviewCode)}
                    className="underline font-bold cursor-pointer"
                  >
                    Utiliser ce code
                  </button>
                </div>
              )}

              <div>
                <label htmlFor="ver-email" className="block text-xs font-bold mb-1">
                  Adresse email
                </label>
                <input
                  id="ver-email"
                  type="email"
                  required
                  value={pendingEmail}
                  onChange={(e) => setPendingEmail(e.target.value)}
                  className={`${solidInputClass} py-2.5`}
                />
              </div>

              <div>
                <label htmlFor="ver-code" className="block text-xs font-bold mb-1">
                  Code de confirmation à 6 chiffres
                </label>
                <input
                  id="ver-code"
                  type="text"
                  required
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Ex. 123456"
                  className={`${solidInputClass} py-2.5 font-mono-tabular`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-4 py-3.5 text-sm font-extrabold cursor-pointer min-h-[46px]"
              >
                {loading ? 'Activation...' : 'Confirmer et activer'}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleResendVerifyEmail()}
                  className="font-bold text-[#D91B24] underline cursor-pointer"
                >
                  Renvoyer le code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className="font-semibold text-[#4B5563] underline cursor-pointer"
                >
                  Retour connexion
                </button>
              </div>
            </form>
          )}

          {/* MOT DE PASSE OUBLIÉ */}
          {mode === 'forgot-password' && (
            <form onSubmit={handleForgotPasswordSubmit} className="space-y-4 text-sm">
              <p className="text-xs text-[#4B5563]">
                Saisissez votre adresse email pour recevoir un code temporaire de réinitialisation.
              </p>
              <input
                id="fg-email"
                type="email"
                required
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="nom@exemple.com"
                className={solidInputClass}
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-4 py-3.5 text-sm font-extrabold cursor-pointer min-h-[46px]"
              >
                {loading ? 'Envoi...' : 'Envoyer le code'}
              </button>
            </form>
          )}

          {/* RÉINITIALISATION MOT DE PASSE */}
          {mode === 'reset-password' && (
            <form onSubmit={handleResetPasswordSubmit} className="space-y-3 text-sm">
              {resetPreviewCode && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1">
                  <div>
                    Code temporaire généré :{' '}
                    <strong className="font-mono-tabular">{resetPreviewCode}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setResetCode(resetPreviewCode)}
                    className="underline font-bold cursor-pointer"
                  >
                    Utiliser ce code
                  </button>
                </div>
              )}

              {!resetToken && (
                <>
                  <input
                    id="rst-email"
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="Email"
                    className={`${solidInputClass} py-2.5`}
                  />
                  <div className="relative">
                    <KeyRound
                      className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                      aria-hidden="true"
                    />
                    <input
                      id="rst-code"
                      type="text"
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="Code à 6 chiffres"
                      className={`${solidInputClass} pl-9 py-2.5 font-mono-tabular`}
                    />
                  </div>
                </>
              )}

              <input
                id="rst-pw1"
                type="password"
                required
                minLength={8}
                value={resetNewPassword}
                onChange={(e) => setResetNewPassword(e.target.value)}
                placeholder="Nouveau mot de passe (min. 8 car.)"
                className={`${solidInputClass} py-2.5`}
              />
              <input
                id="rst-pw2"
                type="password"
                required
                minLength={8}
                value={resetConfirmPassword}
                onChange={(e) => setResetConfirmPassword(e.target.value)}
                placeholder="Confirmer le nouveau mot de passe"
                className={`${solidInputClass} py-2.5`}
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-4 py-3.5 text-sm font-extrabold cursor-pointer min-h-[46px]"
              >
                {loading ? 'Mise à jour...' : 'Enregistrer le mot de passe'}
              </button>
            </form>
          )}
        </div>

        {/* Lien bas hors carte blanche sur fond rouge pur */}
        <div className="text-center mt-6 space-y-2">
          {mode === 'login' ? (
            <>
              <p className="text-sm font-medium text-[#FFFFFF]">
                Tu n&apos;as pas de compte ?
              </p>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setInfoMessage(null);
                }}
                className="text-sm font-extrabold text-[#FFFFFF] underline underline-offset-4 cursor-pointer"
              >
                Inscris-toi
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfoMessage(null);
              }}
              className="text-sm font-extrabold text-[#FFFFFF] underline underline-offset-4 cursor-pointer"
            >
              Déjà inscrit ? Connexion
            </button>
          )}
        </div>
      </main>

      {/* Pied de page rouge solide */}
      <footer className="max-w-lg w-full mx-auto flex flex-col items-center gap-2 pt-2">
        {supportNotice && (
          <div className="w-full rounded-xl bg-[#FFFFFF] text-[#111827] px-4 py-2.5 text-xs font-semibold text-center">
            Support INDUFUKUBET ({config?.regulatoryEntity || 'INDUFUKU Gaming SARL'}) :
            connectez-vous ou écrivez depuis votre espace Profil → Réclamations.
          </div>
        )}
        <div className="w-full flex items-center justify-between gap-3">
          <div className="w-9" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSupportNotice((v) => !v)}
            className="px-4 py-2 rounded-lg bg-[#E4444C] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-bold cursor-pointer"
          >
            Nous contacter
          </button>
          <span className="w-8 h-8 rounded-full bg-[#FFFFFF] text-[#D91B24] text-xs font-extrabold flex items-center justify-center shrink-0">
            -{config?.minAge ?? 18}
          </span>
        </div>
      </footer>
    </div>
  );
}
