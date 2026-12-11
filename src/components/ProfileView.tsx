import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Banknote,
  BookOpen,
  CheckCircle2,
  Cloud,
  Copy,
  CreditCard,
  Download,
  Gamepad2,
  Gift,
  HelpCircle,
  Image as ImageIcon,
  Laptop,
  Lock,
  MessageCircle,
  MessageSquare,
  Palette,
  RefreshCw,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Ticket,
  Trophy,
  Upload,
  User as UserIcon,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { THEMES, type ThemeConfig } from '../data/themes';
import type {
  GameScreen,
  ClaimRecord,
  DepositRecord,
  GameSessionRecord,
  LeaderboardEntry,
  OddsAcceptPolicy,
  OddsFormat,
  PlayerTransferRecord,
  ReferralRecord,
  SessionRecord,
  SportsTicket,
  ThemeId,
  UserAccount,
  WithdrawalRecord,
} from '../types/game';
import {
  auth,
  authFetch,
  getGoogleAccessToken,
  googleSignIn,
  loadContactsFromFirestore,
  saveContactsToFirestore,
  syncFirebaseUserProfile,
} from '../lib/firebase';
import { apiRequest } from '../utils/api';
import { calculateGradeOutOf20, formatFcfa } from '../utils/phonetics';
import { OperatorLogo } from './OperatorLogo';

async function compressKycImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1024;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => reject(new Error('Image KYC non prise en charge.'));
    img.src = dataUrl;
  });
}

type ProfileSubTab =
  | 'INFO'
  | 'CONTACTS'
  | 'REFERRALS'
  | 'LEADERBOARD'
  | 'TRANSFER'
  | 'DEPOSITS'
  | 'WITHDRAWALS'
  | 'GAMES_COUPONS';

interface ProfileViewProps {
  theme: ThemeConfig;
  user: UserAccount;
  deposits?: DepositRecord[];
  withdrawals?: WithdrawalRecord[];
  tickets?: SportsTicket[];
  games?: GameSessionRecord[];
  onChangeTheme: (id: ThemeId) => void;
  onUserUpdated: (user: UserAccount) => void;
  onOpenWithdraw: () => void;
  onOpenRecharge?: () => void;
  onNavigate?: (screen: GameScreen) => void;
  onLogout: () => void;
}

export function ProfileView({
  theme,
  user,
  deposits = [],
  withdrawals = [],
  tickets = [],
  games = [],
  onChangeTheme,
  onUserUpdated,
  onOpenWithdraw,
  onOpenRecharge,
  onNavigate,
  onLogout,
}: ProfileViewProps) {
  const [subTab, setSubTab] = useState<ProfileSubTab>('INFO');

  const [firstName, setFirstName] = useState(user.firstName);
  const [lastName, setLastName] = useState(user.lastName);
  const [email, setEmail] = useState(user.email);
  const [phone, setPhone] = useState(user.phone);
  const [whatsapp, setWhatsapp] = useState(user.whatsapp || user.phone);
  const [birthDate, setBirthDate] = useState(user.birthDate);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl ?? '');
  const [dailyDepositLimit, setDailyDepositLimit] = useState(
    String(user.dailyDepositLimit)
  );
  const [dailyBetLimit, setDailyBetLimit] = useState(
    String(user.dailyBetLimit)
  );

  const [docRef, setDocRef] = useState(user.kycDocumentRef);
  const [docImageData, setDocImageData] = useState<string>(user.kycDocumentImage ?? '');
  const [uploadingKycPhoto, setUploadingKycPhoto] = useState(false);

  const [oddsFormat, setOddsFormat] = useState<OddsFormat>(user.oddsFormat ?? 'DECIMAL');
  const [oddsAcceptPolicy, setOddsAcceptPolicy] = useState<OddsAcceptPolicy>(
    user.oddsAcceptPolicy ?? 'NONE'
  );
  const [convertingPoints, setConvertingPoints] = useState(false);

  const [quizAnswers, setQuizAnswers] = useState<[boolean, boolean, boolean]>([
    false,
    false,
    false,
  ]);
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'general'>(
    'general'
  );
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [claimSubject, setClaimSubject] = useState('');
  const [claimRef, setClaimRef] = useState('');
  const [claimMessage, setClaimMessage] = useState('');

  // WhatsApp verification
  const [waCodeSent, setWaCodeSent] = useState(false);
  const [waCode, setWaCode] = useState('');
  const [waPreviewCode, setWaPreviewCode] = useState<string | null>(null);

  // P2P Transfers (play-only for recipient)
  const [transfers, setTransfers] = useState<PlayerTransferRecord[]>([]);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [transferAmount, setTransferAmount] = useState('500');
  const [transferNote, setTransferNote] = useState('');
  const [transferring, setTransferring] = useState(false);

  // Referrals & Sessions
  const [referralData, setReferralData] = useState<{
    promoCode: string;
    promoCodeActive: boolean;
    shareUrl: string;
    whatsappShareUrl: string;
    summary: {
      totalInvited: number;
      pendingCount: number;
      validatedCount: number;
      paidCount: number;
      bonusFcfa: number;
      bonusPendingFcfa: number;
      bonusValidatedFcfa: number;
      bonusPaidFcfa: number;
      minBonusWithdrawalFcfa: number;
      rewardPerReferralFcfa: number;
    };
    referrals: ReferralRecord[];
  } | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupSyncing, setBackupSyncing] = useState(false);
  const [backupDownloading, setBackupDownloading] = useState(false);
  const [lastBackupSyncAt, setLastBackupSyncAt] = useState<string | null>(null);

  // Google Contacts (People API + Cloud SQL + Firestore)
  const [googleContacts, setGoogleContacts] = useState<
    Array<{
      id: string | number;
      resourceName: string;
      displayName: string;
      email: string;
      phone: string;
      organization: string;
    }>
  >([]);
  const [contactSearch, setContactSearch] = useState('');
  const [contactsLoading, setContactsLoading] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(Boolean(auth.currentUser));
  const [newContactFirst, setNewContactFirst] = useState('');
  const [newContactLast, setNewContactLast] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [confirmCreateContactOpen, setConfirmCreateContactOpen] = useState(false);

  const loadExtras = useCallback(async (p: string) => {
    try {
      const [lbRes, clRes, refRes, sesRes, trRes] = await Promise.all([
        apiRequest<{ entries: LeaderboardEntry[] }>(
          `/api/leaderboard?period=${p}`
        ),
        apiRequest<{ claims: ClaimRecord[] }>('/api/claims/mine'),
        apiRequest<{
          promoCode: string;
          promoCodeActive: boolean;
          shareUrl: string;
          whatsappShareUrl: string;
          summary: NonNullable<typeof referralData>['summary'];
          referrals: ReferralRecord[];
        }>('/api/me/referrals'),
        apiRequest<{ sessions: SessionRecord[] }>('/api/me/sessions'),
        apiRequest<{ transfers: PlayerTransferRecord[] }>('/api/wallet/transfers'),
      ]);
      setLeaderboard(lbRes.entries);
      setClaims(clRes.claims);
      setReferralData(refRes);
      setSessions(sesRes.sessions);
      setTransfers(trRes.transfers ?? []);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadExtras(period);
  }, [loadExtras, period]);

  const loadSyncedContacts = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setGoogleConnected(true);
    try {
      const res = await authFetch('/api/contacts');
      if (res.ok) {
        const data = (await res.json()) as {
          contacts?: Array<{
            id: number | string;
            resourceName: string;
            displayName: string;
            email: string;
            phone: string;
            organization: string;
          }>;
        };
        if (Array.isArray(data.contacts) && data.contacts.length > 0) {
          setGoogleContacts(data.contacts);
          return;
        }
      }
      const fsContacts = await loadContactsFromFirestore(currentUser.uid);
      if (fsContacts.length > 0) {
        setGoogleContacts(fsContacts);
      }
    } catch {
      // ignore transient error until user triggers sync
    }
  }, []);

  useEffect(() => {
    if (subTab === 'CONTACTS' && auth.currentUser) {
      void loadSyncedContacts();
    }
  }, [subTab, loadSyncedContacts]);

  const handleConnectGoogleContacts = async () => {
    setError(null);
    setFeedback(null);
    setContactsLoading(true);
    try {
      const { user: fbUser, accessToken } = await googleSignIn();
      setGoogleConnected(true);
      await syncFirebaseUserProfile({
        uid: fbUser.uid,
        username: user.username,
        email: fbUser.email || user.email,
        phone: user.phone || '',
        preferredTheme: user.preferredTheme || 'classique',
      }).catch(() => {});

      const res = await authFetch('/api/contacts/sync', {
        method: 'POST',
        body: JSON.stringify({ googleAccessToken: accessToken || '' }),
      });
      const data = (await res.json()) as {
        contacts?: Array<{
          id: number | string;
          resourceName: string;
          displayName: string;
          email: string;
          phone: string;
          organization: string;
        }>;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Échec de synchronisation Google Contacts.');
      }
      const list = data.contacts ?? [];
      setGoogleContacts(list);
      if (list.length > 0) {
        await saveContactsToFirestore(fbUser.uid, list).catch(() => {});
      }
      setFeedback(
        `${list.length} contact(s) Google synchronisé(s) et sauvegardé(s).`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de connecter Google Contacts.'
      );
    } finally {
      setContactsLoading(false);
    }
  };

  const handleSyncContactsNow = async () => {
    const token = getGoogleAccessToken();
    if (!auth.currentUser || !token) {
      await handleConnectGoogleContacts();
      return;
    }
    setError(null);
    setFeedback(null);
    setContactsLoading(true);
    try {
      const res = await authFetch('/api/contacts/sync', {
        method: 'POST',
        body: JSON.stringify({ googleAccessToken: token }),
      });
      const data = (await res.json()) as {
        contacts?: Array<{
          id: number | string;
          resourceName: string;
          displayName: string;
          email: string;
          phone: string;
          organization: string;
        }>;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Erreur synchronisation contacts.');
      }
      const list = data.contacts ?? [];
      setGoogleContacts(list);
      if (list.length > 0 && auth.currentUser) {
        await saveContactsToFirestore(auth.currentUser.uid, list).catch(() => {});
      }
      setFeedback(`${list.length} contact(s) synchronisé(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur synchronisation.');
    } finally {
      setContactsLoading(false);
    }
  };

  const handleConfirmCreateGoogleContact = async () => {
    const token = getGoogleAccessToken();
    if (!auth.currentUser || !token) {
      setConfirmCreateContactOpen(false);
      await handleConnectGoogleContacts();
      return;
    }
    setError(null);
    setFeedback(null);
    setContactsLoading(true);
    try {
      const res = await authFetch('/api/contacts/create', {
        method: 'POST',
        body: JSON.stringify({
          googleAccessToken: token,
          givenName: newContactFirst.trim(),
          familyName: newContactLast.trim(),
          email: newContactEmail.trim(),
          phone: newContactPhone.trim(),
          confirmed: true,
        }),
      });
      const data = (await res.json()) as {
        contacts?: Array<{
          id: number | string;
          resourceName: string;
          displayName: string;
          email: string;
          phone: string;
          organization: string;
        }>;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Erreur création contact.');
      }
      const list = data.contacts ?? [];
      setGoogleContacts(list);
      if (list.length > 0 && auth.currentUser) {
        await saveContactsToFirestore(auth.currentUser.uid, list).catch(() => {});
      }
      setNewContactFirst('');
      setNewContactLast('');
      setNewContactEmail('');
      setNewContactPhone('');
      setConfirmCreateContactOpen(false);
      setFeedback('Nouveau contact ajouté dans Google Contacts.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Échec de création du contact.'
      );
    } finally {
      setContactsLoading(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/me/profile', {
        method: 'PATCH',
        body: {
          firstName,
          lastName,
          email,
          phone,
          whatsapp,
          birthDate,
          avatarUrl,
          dailyDepositLimit: Number(dailyDepositLimit),
          dailyBetLimit: Number(dailyBetLimit),
        },
      });
      onUserUpdated(res.user);
      if (auth.currentUser) {
        void syncFirebaseUserProfile({
          uid: auth.currentUser.uid,
          username: res.user.username,
          email: res.user.email,
          phone: res.user.phone || '',
          preferredTheme: res.user.preferredTheme || theme.id,
        }).catch(() => {});
      }
      setFeedback('Profil, limites et sauvegardes Cloud mis à jour.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur profil.');
    }
  };

  const handleSyncPermanentBackup = async () => {
    setError(null);
    setFeedback(null);
    setBackupSyncing(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        updatedAt?: string;
        usersCount?: number;
        sessionsCount?: number;
      }>('/api/me/backup/sync-now', { method: 'POST' });

      if (auth.currentUser) {
        await syncFirebaseUserProfile({
          uid: auth.currentUser.uid,
          username: user.username,
          email: user.email,
          phone: user.phone || '',
          preferredTheme: user.preferredTheme || theme.id,
        }).catch(() => {});
      }

      setLastBackupSyncAt(res.updatedAt || new Date().toISOString());
      setFeedback(
        'Sauvegardes Cloud Run, Cloud SQL et AI Studio Firebase synchronisées avec succès.'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la synchronisation des sauvegardes.'
      );
    } finally {
      setBackupSyncing(false);
    }
  };

  const handleDownloadGitHubBackup = async () => {
    setError(null);
    setFeedback(null);
    setBackupDownloading(true);
    try {
      const data = await apiRequest<Record<string, unknown>>('/api/me/backup');
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `indufuku-sauvegarde-${user.id}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback(
        'Sauvegarde GitHub / JSON exportée (sans mots de passe ni jetons secrets).'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de télécharger la sauvegarde JSON.'
      );
    } finally {
      setBackupDownloading(false);
    }
  };

  const handleKycPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingKycPhoto(true);
    try {
      const compressed = await compressKycImage(file);
      setDocImageData(compressed);
      setFeedback('Photo du justificatif prête pour l’envoi.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible de charger la photo KYC.'
      );
    } finally {
      setUploadingKycPhoto(false);
    }
  };

  const handleSubmitKyc = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/me/kyc', {
        method: 'POST',
        body: {
          firstName,
          lastName,
          birthDate,
          documentRef: docRef,
          documentImageData: docImageData || undefined,
        },
      });
      onUserUpdated(res.user);
      setFeedback(
        docImageData
          ? 'Dossier KYC et photo du document soumis pour validation administrateur.'
          : 'Dossier KYC soumis pour validation administrateur.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur KYC.');
    }
  };

  const handleSaveBettingPrefs = async (
    nextFmt: OddsFormat,
    nextPolicy: OddsAcceptPolicy
  ) => {
    setOddsFormat(nextFmt);
    setOddsAcceptPolicy(nextPolicy);
    setError(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/me/profile', {
        method: 'PATCH',
        body: {
          oddsFormat: nextFmt,
          oddsAcceptPolicy: nextPolicy,
        },
      });
      onUserUpdated(res.user);
      setFeedback('Préférences de cotes enregistrées.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur préférences.');
    }
  };

  const handleConvertLoyalty = async () => {
    const pts = Number(user.loyaltyPoints ?? 0);
    if (pts < 100) return;
    setError(null);
    setFeedback(null);
    setConvertingPoints(true);
    try {
      const res = await apiRequest<{ bonusEarned: number; user: UserAccount }>(
        '/api/me/loyalty/convert',
        {
          method: 'POST',
          body: { points: pts },
        }
      );
      onUserUpdated(res.user);
      setFeedback(
        `${pts} points convertis en ${formatFcfa(res.bonusEarned)} de Bonus !`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur conversion VIP.');
    } finally {
      setConvertingPoints(false);
    }
  };

  const handleRequestWhatsAppCode = async () => {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        message: string;
        previewCode?: string;
      }>('/api/auth/whatsapp/request', {
        method: 'POST',
        body: { whatsapp },
      });
      setWaCodeSent(true);
      setWaPreviewCode(res.previewCode ?? null);
      setFeedback(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur WhatsApp.');
    }
  };

  const handleVerifyWhatsAppCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>(
        '/api/auth/whatsapp/verify',
        { method: 'POST', body: { code: waCode } }
      );
      onUserUpdated(res.user);
      setWaCodeSent(false);
      setWaCode('');
      setWaPreviewCode(null);
      setFeedback('Numéro WhatsApp vérifié avec succès.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code WhatsApp invalide.');
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(`${label} copié dans le presse-papiers.`);
    } catch {
      setFeedback(`${label} : ${text}`);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/me/sessions/${sessionId}`, { method: 'DELETE' });
      setFeedback('Session déconnectée.');
      await loadExtras(period);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur révocation.');
    }
  };

  const handleRevokeOtherSessions = async () => {
    setError(null);
    try {
      await apiRequest('/api/me/sessions/revoke-others', { method: 'POST' });
      setFeedback('Toutes les autres sessions ont été déconnectées.');
      await loadExtras(period);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur révocation.');
    }
  };

  const handleSelfExclude = async (
    duration: '24h' | '7d' | '30d' | 'permanent'
  ) => {
    setError(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>(
        '/api/me/self-exclude',
        {
          method: 'POST',
          body: { duration },
        }
      );
      onUserUpdated(res.user);
      setFeedback('Auto-exclusion activée sur votre compte.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur.');
    }
  };

  const handleSubmitClaim = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/claims', {
        method: 'POST',
        body: {
          subject: claimSubject,
          reference: claimRef,
          message: claimMessage,
        },
      });
      setClaimSubject('');
      setClaimRef('');
      setClaimMessage('');
      setFeedback('Réclamation enregistrée.');
      await loadExtras(period);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réclamation.');
    }
  };

  const handlePlayerTransfer = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const amountFcfa = Math.floor(Number(transferAmount) || 0);
    if (amountFcfa < 50) {
      setError('Le montant minimum de transfert joueur est de 50 FCFA.');
      return;
    }
    if (!recipientQuery.trim()) {
      setError('Indiquez le pseudo, l’ID ou le code promo du destinataire.');
      return;
    }
    setTransferring(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        transfer: PlayerTransferRecord;
        user: UserAccount;
        message: string;
      }>('/api/wallet/transfer', {
        method: 'POST',
        body: {
          recipientQuery: recipientQuery.trim(),
          amountFcfa,
          note: transferNote.trim(),
        },
      });
      onUserUpdated(res.user);
      setTransfers((prev) => [res.transfer, ...prev]);
      setFeedback(res.message);
      setRecipientQuery('');
      setTransferNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfert refusé.');
    } finally {
      setTransferring(false);
    }
  };

  const avgGrade = calculateGradeOutOf20(user.totalCorrect, user.totalAnswered);
  const playOnlyFcfa = user.playOnlyFcfa ?? 0;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Carte Profil Principal (compacte & opaque) */}
      <section className={`rounded-2xl border p-4 sm:p-6 space-y-4 ${theme.cardClass}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.username}
                referrerPolicy="no-referrer"
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border border-[#CBD5E1] shrink-0"
              />
            ) : (
              <div
                className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center font-display text-xl sm:text-2xl font-extrabold shrink-0 ${theme.accentBgClass}`}
              >
                {user.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight truncate">
                  {user.username}
                </h1>
                <span className="px-2 py-0.5 rounded bg-[#10B981] text-[#080D1A] text-[10px] font-black uppercase">
                  {user.accountStatus}
                </span>
              </div>
              <p className={`text-xs sm:text-sm ${theme.textSecondaryClass}`}>
                ID : <strong className="font-mono-tabular">{user.id}</strong> ·
                Rôle : <strong>{user.role}</strong> · KYC :{' '}
                <strong>{user.kycStatus}</strong>
              </p>
              <div className="flex flex-wrap gap-2 mt-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold ${
                    user.emailVerified
                      ? 'bg-[#059669] text-[#FFFFFF]'
                      : 'bg-[#D97706] text-[#FFFFFF]'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  Email {user.emailVerified ? 'vérifié' : 'en attente'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold ${
                    user.whatsappVerified
                      ? 'bg-[#059669] text-[#FFFFFF]'
                      : 'bg-[#D97706] text-[#FFFFFF]'
                  }`}
                >
                  <MessageCircle className="w-3 h-3" aria-hidden="true" />
                  WhatsApp {user.whatsappVerified ? 'vérifié' : 'non vérifié'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {onOpenRecharge && (
              <button
                type="button"
                onClick={onOpenRecharge}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold bg-[#059669] hover:bg-[#047857] text-[#FFFFFF] cursor-pointer whitespace-nowrap"
              >
                <Wallet className="w-4 h-4" aria-hidden="true" />
                <span>Déposer</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWithdraw}
              className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${theme.accentBgClass}`}
            >
              <Banknote className="w-4 h-4" aria-hidden="true" />
              <span>Retirer ({formatFcfa(user.availableFcfa)})</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className={`min-h-[44px] rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${theme.buttonSecondaryClass}`}
            >
              Déconnexion
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Solde retirable
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-extrabold text-[#059669] mt-0.5">
              {formatFcfa(user.availableFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Jeu uniquement
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-extrabold text-[#D97706] mt-0.5">
              {formatFcfa(playOnlyFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Solde Bonus
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-extrabold mt-0.5">
              {formatFcfa(user.bonusFcfa)}
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Parties / Victoires
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold mt-0.5">
              {user.totalGames} ({user.totalWins}V)
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Note moyenne
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold mt-0.5">
              {avgGrade} / 20
            </div>
          </div>
          <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
            <div className={`text-[11px] ${theme.textSecondaryClass}`}>
              Gains cumulés
            </div>
            <div className="font-mono-tabular text-base sm:text-lg font-bold mt-0.5">
              {formatFcfa(user.totalWonFcfa)}
            </div>
          </div>
        </div>
      </section>

      {/* Navigation par Sous-Onglets Individualisés */}
      <nav
        aria-label="Sections du profil"
        className={`rounded-2xl border p-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar ${theme.cardClass}`}
      >
        {(
          [
            ['INFO', 'Infos & Sécurité', UserIcon],
            ['CONTACTS', `Contacts (${googleContacts.length})`, Users],
            ['TRANSFER', 'Transfert Joueur', ArrowLeftRight],
            ['DEPOSITS', `Dépôts (${deposits.length})`, Wallet],
            ['WITHDRAWALS', `Retraits (${withdrawals.length})`, CreditCard],
            ['GAMES_COUPONS', `Jeux & Coupons (${tickets.length + games.length})`, Ticket],
            ['REFERRALS', 'Parrainage', Gift],
            ['LEADERBOARD', 'Classement', Trophy],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === id ? theme.accentBgClass : theme.buttonSecondaryClass
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B9141C]"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${theme.accentSoftClass}`}
        >
          {feedback}
        </div>
      )}

      {/* SUB-TAB 1 : INFOS, KYC, THEME, SESSIONS, VIP, RÉCLAMATIONS, QUIZ/FAQ */}
      {subTab === 'INFO' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Identité & Limites */}
            <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
              <h2 className="font-display text-xl font-bold">
                Identité, WhatsApp &amp; Limites responsables
              </h2>
              <form onSubmit={handleSaveProfile} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Nom"
                    className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                  />
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Prénom"
                    className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="E-mail"
                    className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                  />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Téléphone"
                    className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs mb-1">Numéro WhatsApp</label>
                    <div className="flex gap-1.5">
                      <input
                        type="tel"
                        value={whatsapp}
                        onChange={(e) => setWhatsapp(e.target.value)}
                        placeholder="WhatsApp"
                        className={`flex-1 rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                      />
                      {!user.whatsappVerified && (
                        <button
                          type="button"
                          onClick={() => void handleRequestWhatsAppCode()}
                          className={`px-3 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${theme.buttonSecondaryClass}`}
                        >
                          Vérifier
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs mb-1">Date de naissance (18+)</label>
                    <input
                      type="date"
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                    />
                  </div>
                </div>

                {waCodeSent && !user.whatsappVerified && (
                  <div className={`rounded-xl border p-3 space-y-2 text-xs ${theme.cardMutedClass}`}>
                    {waPreviewCode && (
                      <div>
                        Code WhatsApp généré :{' '}
                        <strong className="font-mono-tabular">{waPreviewCode}</strong>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={waCode}
                        onChange={(e) => setWaCode(e.target.value)}
                        placeholder="Code à 6 chiffres"
                        className={`flex-1 rounded-lg border px-2.5 py-1.5 font-mono-tabular ${theme.inputClass}`}
                      />
                      <button
                        type="button"
                        onClick={(e) => void handleVerifyWhatsAppCode(e)}
                        className="px-3 py-1.5 rounded-lg bg-[#059669] text-[#FFFFFF] font-bold cursor-pointer"
                      >
                        Valider WhatsApp
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs mb-1">URL photo de profil</label>
                  <input
                    type="url"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    placeholder="https://..."
                    className={`w-full rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs mb-1">
                      Limite dépôt / jour (FCFA)
                    </label>
                    <input
                      type="number"
                      value={dailyDepositLimit}
                      onChange={(e) => setDailyDepositLimit(e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm font-mono-tabular ${theme.inputClass}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs mb-1">
                      Limite mise / jour (FCFA)
                    </label>
                    <input
                      type="number"
                      value={dailyBetLimit}
                      onChange={(e) => setDailyBetLimit(e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm font-mono-tabular ${theme.inputClass}`}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className={`w-full min-h-[44px] rounded-xl px-4 py-3 text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
                >
                  Enregistrer mon profil
                </button>
              </form>

              {/* Sélecteur de Thème Pur Opaque */}
              <div className={`pt-4 border-t space-y-2.5 ${theme.borderClass}`}>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Palette className="w-4 h-4" aria-hidden="true" />
                  <span>Thème d’interface (couleurs pures)</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.values(THEMES) as ThemeConfig[]).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onChangeTheme(t.id)}
                      className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer truncate ${
                        theme.id === t.id
                          ? theme.accentBgClass
                          : theme.buttonSecondaryClass
                      }`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* KYC & Sessions */}
            <section className={`rounded-2xl border p-5 sm:p-6 space-y-5 ${theme.cardClass}`}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold">
                  Vérification KYC &amp; Auto-exclusion
                </h2>
              </div>

              <form onSubmit={handleSubmitKyc} className="space-y-3">
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Statut actuel : <strong>{user.kycStatus}</strong>. Nécessaire
                  pour effectuer des retraits Mobile Money.
                </p>
                <input
                  type="text"
                  required
                  value={docRef}
                  onChange={(e) => setDocRef(e.target.value)}
                  placeholder="Numéro CNI / Passeport / Attestation"
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />

                <div className={`rounded-xl border p-3 space-y-2.5 ${theme.cardMutedClass}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold inline-flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4" aria-hidden="true" />
                      Photo de la pièce d’identité
                    </span>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#059669] text-[#FFFFFF] font-bold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {uploadingKycPhoto
                          ? 'Compression...'
                          : docImageData
                            ? 'Changer la photo'
                            : 'Envoyer une photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        capture="environment"
                        onChange={(e) => void handleKycPhotoChange(e)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {docImageData ? (
                    <div className="space-y-1.5">
                      <img
                        src={docImageData}
                        alt="Aperçu du document KYC"
                        className="max-h-44 w-full object-contain rounded-lg border border-[#E5E7EB] bg-[#F1F2F4]"
                      />
                      <div className="flex items-center justify-between text-[11px]">
                        <span>Justificatif photo joint</span>
                        <button
                          type="button"
                          onClick={() => setDocImageData('')}
                          className="underline text-[#D91B24] font-semibold cursor-pointer"
                        >
                          Retirer l’image
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className={`text-[11px] ${theme.textSecondaryClass}`}>
                      Ajoutez une photo nette de votre pièce d’identité (PNG, JPG ou WebP).
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={uploadingKycPhoto}
                  className={`w-full min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer ${theme.accentBgClass}`}
                >
                  Soumettre mon justificatif et sa photo
                </button>
              </form>

              <div className={`pt-4 border-t space-y-2.5 ${theme.borderClass}`}>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                  <span>Outils d’auto-exclusion</span>
                </div>
                {user.selfExcludedUntil && (
                  <p className="text-xs text-[#D91B24] font-bold">
                    Auto-exclusion active jusqu’au{' '}
                    {new Date(user.selfExcludedUntil).toLocaleString('fr-FR')}.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ['24h', 'Pause 24h'],
                      ['7d', '7 jours'],
                      ['30d', '30 jours'],
                      ['permanent', 'Permanente'],
                    ] as const
                  ).map(([dur, label]) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => void handleSelfExclude(dur)}
                      className="px-3 py-2 rounded-xl border border-[#D91B24] bg-[#FEF2F2] text-xs font-bold text-[#B9141C] cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`pt-4 border-t space-y-2.5 ${theme.borderClass}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Laptop className="w-4 h-4" aria-hidden="true" />
                    <span>Sessions actives ({sessions.length})</span>
                  </div>
                  {sessions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeOtherSessions()}
                      className="text-xs underline text-[#D91B24] font-semibold cursor-pointer"
                    >
                      Déconnecter les autres appareils
                    </button>
                  )}
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${theme.cardMutedClass}`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {s.isCurrent ? 'Appareil actuel' : 'Session distante'} ·{' '}
                          {s.deviceInfo.slice(0, 40)}
                        </div>
                        <div className={`font-mono-tabular ${theme.textSecondaryClass}`}>
                          IP {s.ipAddress || '—'} ·{' '}
                          {new Date(s.lastActiveAt).toLocaleString('fr-FR')}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-semibold cursor-pointer shrink-0"
                        >
                          Révoquer
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* Sauvegardes Permanentes (Cloud SQL · Cloud Run · AI Studio · Export GitHub JSON) */}
          <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Cloud className="w-5 h-5 text-[#10B981]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold">
                    Sauvegardes Permanentes &amp; Continuité à Vie
                  </h2>
                  <p className={`text-xs ${theme.textSecondaryClass}`}>
                    Votre compte et vos données restent actifs et synchronisés en permanence entre Cloud SQL, le coffre interne Cloud Run, AI Studio Firebase et votre export GitHub JSON.
                  </p>
                </div>
              </div>
              {lastBackupSyncAt && (
                <span className="text-[11px] font-mono-tabular px-2.5 py-1 rounded-lg bg-[#059669] text-[#FFFFFF] font-bold whitespace-nowrap">
                  Synchro : {new Date(lastBackupSyncAt).toLocaleTimeString('fr-FR')}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className={`rounded-xl border p-3.5 space-y-1 ${theme.cardMutedClass}`}>
                <div className="flex items-center gap-1.5 font-bold text-[#059669]">
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Session à vie active</span>
                </div>
                <p className={theme.textSecondaryClass}>
                  Connexion maintenue en continu sans expiration ni coupure automatique.
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 space-y-1 ${theme.cardMutedClass}`}>
                <div className="flex items-center gap-1.5 font-bold text-[#059669]">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Suppression auto bloquée</span>
                </div>
                <p className={theme.textSecondaryClass}>
                  Protection SQLite &amp; Firestore active : aucun profil ne peut être supprimé automatiquement.
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 space-y-1 ${theme.cardMutedClass}`}>
                <div className="flex items-center gap-1.5 font-bold text-[#2563EB]">
                  <Cloud className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Cloud SQL · Cloud Run · AI Studio</span>
                </div>
                <p className={theme.textSecondaryClass}>
                  Double sauvegarde automatique horodatée et restauration au redémarrage.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={backupSyncing}
                onClick={() => void handleSyncPermanentBackup()}
                className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
              >
                <RefreshCw
                  className={`w-4 h-4 ${backupSyncing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {backupSyncing
                    ? 'Synchronisation...'
                    : 'Synchroniser maintenant'}
                </span>
              </button>

              <button
                type="button"
                disabled={backupDownloading}
                onClick={() => void handleDownloadGitHubBackup()}
                className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>
                  {backupDownloading
                    ? 'Préparation JSON...'
                    : 'Télécharger sauvegarde GitHub / JSON'}
                </span>
              </button>
            </div>
          </section>

          {/* Réclamations */}
          <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
            <div className="flex items-center gap-2">
              <MessageSquare className="w-5 h-5" aria-hidden="true" />
              <h2 className="font-display text-xl font-bold">
                Réclamations &amp; Support
              </h2>
            </div>
            <form onSubmit={handleSubmitClaim} className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={claimSubject}
                  onChange={(e) => setClaimSubject(e.target.value)}
                  placeholder="Objet (ex. Dépôt / Ticket)"
                  className={`rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                />
                <input
                  type="text"
                  value={claimRef}
                  onChange={(e) => setClaimRef(e.target.value)}
                  placeholder="Référence (ex. TCK-...)"
                  className={`rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                />
              </div>
              <textarea
                required
                rows={2}
                value={claimMessage}
                onChange={(e) => setClaimMessage(e.target.value)}
                placeholder="Décrivez votre demande..."
                className={`w-full rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
              />
              <button
                type="submit"
                className={`min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
              >
                Envoyer la réclamation
              </button>
            </form>

            {claims.length > 0 && (
              <div className="space-y-2 pt-2">
                {claims.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-xl border p-3 text-xs ${theme.cardMutedClass}`}
                  >
                    <div className="flex justify-between font-semibold">
                      <span>{c.subject}</span>
                      <span>{c.status}</span>
                    </div>
                    {c.adminResponse && (
                      <div className="mt-1">Réponse admin : {c.adminResponse}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Préférences Paris & FAQ */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5" aria-hidden="true" />
                  <h2 className="font-display text-xl font-bold">
                    Préférences de cotes &amp; Points VIP
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F59E0B] text-[#111827] text-xs font-mono-tabular font-bold">
                  <Award className="w-3.5 h-3.5" aria-hidden="true" />
                  {user.loyaltyPoints ?? 0} pts VIP
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="font-semibold mb-1.5">Format d’affichage des cotes</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ['DECIMAL', 'Décimal (2.10)'],
                        ['FRACTIONAL', 'Fraction (11/10)'],
                        ['AMERICAN', 'Américain (+110)'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => void handleSaveBettingPrefs(id, oddsAcceptPolicy)}
                        className={`px-2.5 py-2 rounded-xl border font-semibold cursor-pointer min-h-[40px] ${
                          oddsFormat === id ? theme.accentBgClass : theme.buttonSecondaryClass
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="font-semibold mb-1.5">
                    Politique d’acceptation automatique des cotes
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        ['NONE', 'Demander confirmation'],
                        ['HIGHER', 'Accepter si hausse'],
                        ['ANY', 'Accepter toute cote'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => void handleSaveBettingPrefs(oddsFormat, id)}
                        className={`px-2.5 py-2 rounded-xl border font-semibold cursor-pointer min-h-[40px] ${
                          oddsAcceptPolicy === id
                            ? theme.accentBgClass
                            : theme.buttonSecondaryClass
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`rounded-xl border p-3.5 space-y-2 ${theme.cardMutedClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold">Programme Fidélité INDUFUKUBET</div>
                      <div className={theme.textSecondaryClass}>
                        100 pts VIP = 500 FCFA de Bonus (1 pt = 5 FCFA)
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={convertingPoints || (user.loyaltyPoints ?? 0) < 100}
                      onClick={() => void handleConvertLoyalty()}
                      className={`px-3 py-2 rounded-xl font-bold cursor-pointer min-h-[40px] ${theme.accentBgClass}`}
                    >
                      {convertingPoints
                        ? 'Conversion...'
                        : `Convertir (${user.loyaltyPoints ?? 0} pts)`}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold">
                  Auto-évaluation &amp; Centre d’aide
                </h2>
              </div>

              <div className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${theme.cardMutedClass}`}>
                <div className="font-bold flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                  <span>Test rapide Jeu Responsable</span>
                </div>
                {[
                  'Avez-vous déjà rejoué uniquement pour tenter de récupérer une perte récente ?',
                  'Avez-vous déjà dépassé le budget que vous aviez fixé pour la semaine ?',
                  'Ressentez-vous de l’agacement lorsque vous ne pouvez pas parier ?',
                ].map((q, idx) => (
                  <label key={idx} className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={quizAnswers[idx]}
                      onChange={(e) => {
                        const next: [boolean, boolean, boolean] = [...quizAnswers];
                        next[idx] = e.target.checked;
                        setQuizAnswers(next);
                      }}
                      className="mt-0.5"
                    />
                    <span>{q}</span>
                  </label>
                ))}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setQuizSubmitted(true)}
                    className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                  >
                    Évaluer mon profil
                  </button>
                  {quizSubmitted && (
                    <span className="font-semibold">
                      {quizAnswers.filter(Boolean).length >= 2
                        ? 'Conseil : activez le mode Bac à Sable ou une pause de 24h.'
                        : 'Votre pratique semble maîtrisée. Restez fidèle à vos limites.'}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                {[
                  [
                    'Comment fonctionne le transfert entre joueurs ?',
                    'Le montant envoyé quitte votre solde retirable et crédite le solde Jeu uniquement du destinataire : il peut parier et jouer immédiatement mais ne peut pas être retiré sans gain réel.',
                  ],
                  [
                    'Qu’est-ce que MyMatch (Bet Builder) et le MultiMax Boost ?',
                    'MyMatch vous permet de combiner plusieurs marchés d’un même match. Le MultiMax ajoute +5% à +15% sur les combinés dès 3 matchs différents.',
                  ],
                  [
                    'Quand puis-je supprimer ou encaisser un coupon ?',
                    'Un coupon ouvert peut être encaissé via Cash Out (hors coupons financés via solde Jeu uniquement).',
                  ],
                ].map(([q, a], idx) => (
                  <div key={idx} className={`rounded-xl border ${theme.cardMutedClass}`}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqIdx(openFaqIdx === idx ? null : idx)}
                      className="w-full px-3 py-2.5 text-left font-semibold flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span>{q}</span>
                      <span>{openFaqIdx === idx ? '−' : '+'}</span>
                    </button>
                    {openFaqIdx === idx && (
                      <div className={`px-3 pb-2.5 ${theme.textSecondaryClass}`}>{a}</div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SUB-TAB 2 : TRANSFERT ENTRE JOUEURS (JEU UNIQUEMENT) */}
      {subTab === 'TRANSFER' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handlePlayerTransfer}
            className={`lg:col-span-5 rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}
          >
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-[#D91B24]" aria-hidden="true" />
              <h2 className="font-display text-lg font-extrabold">
                Envoyer des fonds à un autre joueur
              </h2>
            </div>

            <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] p-3 text-xs font-semibold text-[#92400E]">
              Règle de sécurité : l’argent transféré vers un autre compte joueur est crédité sur son solde{' '}
              <strong>Jeu uniquement</strong>. Il sert exclusivement à parier et jouer (retrait direct impossible).
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1">
                  Destinataire (Pseudo, ID ou Code Promo)
                </label>
                <input
                  type="text"
                  required
                  value={recipientQuery}
                  onChange={(e) => setRecipientQuery(e.target.value)}
                  placeholder="Ex. Didier225 ou USR-..."
                  className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
                />
              </div>

              <div>
                <label className="block font-bold mb-1">
                  Montant à transférer (min 50 FCFA)
                </label>
                <input
                  type="number"
                  min={50}
                  max={user.availableFcfa}
                  required
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2.5 font-mono-tabular ${theme.inputClass}`}
                />
                <div className={`mt-1 font-mono-tabular ${theme.textSecondaryClass}`}>
                  Solde principal retirable disponible :{' '}
                  <strong>{formatFcfa(user.availableFcfa)}</strong>
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1">Note (optionnelle)</label>
                <input
                  type="text"
                  maxLength={120}
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="Bon match ami !"
                  className={`w-full rounded-xl border px-3 py-2.5 ${theme.inputClass}`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={transferring}
              className="w-full min-h-[44px] rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs sm:text-sm font-extrabold cursor-pointer"
            >
              {transferring
                ? 'Transfert en cours...'
                : `Transférer ${formatFcfa(Number(transferAmount || 0))}`}
            </button>
          </form>

          <section className={`lg:col-span-7 rounded-2xl border p-5 space-y-3 ${theme.cardClass}`}>
            <h2 className="font-display text-lg font-extrabold">
              Historique des transferts ({transfers.length})
            </h2>
            {transfers.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun transfert joueur enregistré pour le moment.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {transfers.map((tr) => {
                  const isOutgoing = tr.fromUserId === user.id;
                  return (
                    <div
                      key={tr.id}
                      className={`rounded-xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2 ${theme.cardMutedClass}`}
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold">
                          {isOutgoing
                            ? `Envoyé à ${tr.toUsername}`
                            : `Reçu de ${tr.fromUsername} (Jeu uniquement)`}
                        </div>
                        <div className={theme.textSecondaryClass}>
                          {tr.id} · {new Date(tr.createdAt).toLocaleString('fr-FR')}
                          {tr.note ? ` · « ${tr.note} »` : ''}
                        </div>
                      </div>
                      <span
                        className={`font-mono-tabular font-black text-sm ${
                          isOutgoing ? 'text-[#D91B24]' : 'text-[#059669]'
                        }`}
                      >
                        {isOutgoing ? '−' : '+'}
                        {formatFcfa(tr.amountFcfa)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 3 : DÉPÔTS */}
      {subTab === 'DEPOSITS' && (
        <section className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-extrabold">
                Historique des dépôts Mobile Money ({deposits.length})
              </h2>
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Wave, Orange Money, MTN Mobile Money et Moov Money
              </p>
            </div>
            {onOpenRecharge && (
              <button
                type="button"
                onClick={onOpenRecharge}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-[#FFFFFF] text-xs font-extrabold cursor-pointer"
              >
                + Nouveau dépôt FCFA
              </button>
            )}
          </div>

          {deposits.length === 0 ? (
            <p className={`text-xs ${theme.textSecondaryClass}`}>
              Aucun dépôt enregistré sur votre compte.
            </p>
          ) : (
            <div className="space-y-2.5">
              {deposits.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <OperatorLogo operator={d.operator} size="sm" showLabel />
                    <div className="min-w-0">
                      <div className="font-mono-tabular font-bold truncate">
                        {d.reference}
                      </div>
                      <div className={theme.textSecondaryClass}>
                        {d.phoneNumber} · {new Date(d.createdAt).toLocaleString('fr-FR')}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono-tabular text-sm font-black">
                      {formatFcfa(d.amountFcfa)}
                    </div>
                    <span className="inline-block px-2 py-0.5 rounded bg-[#0F172A] text-[#FFFFFF] text-[10px] font-bold">
                      {d.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 4 : RETRAITS */}
      {subTab === 'WITHDRAWALS' && (
        <section className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-extrabold">
                Retraits Mobile Money ({withdrawals.length})
              </h2>
              <p className={`text-xs font-mono-tabular ${theme.textSecondaryClass}`}>
                Retirable : <strong className="text-[#059669]">{formatFcfa(user.availableFcfa)}</strong>
                {playOnlyFcfa > 0 && (
                  <>
                    {' '}· Non retirable (Jeu uniquement) :{' '}
                    <strong className="text-[#D97706]">{formatFcfa(playOnlyFcfa)}</strong>
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenWithdraw}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${theme.accentBgClass}`}
            >
              Demander un retrait
            </button>
          </div>

          {withdrawals.length === 0 ? (
            <p className={`text-xs ${theme.textSecondaryClass}`}>
              Aucune demande de retrait enregistrée.
            </p>
          ) : (
            <div className="space-y-2.5">
              {withdrawals.map((w) => (
                <div
                  key={w.id}
                  className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <OperatorLogo operator={w.operator} size="sm" showLabel />
                    <div className="min-w-0">
                      <div className="font-mono-tabular font-bold truncate">
                        {w.reference}
                      </div>
                      <div className={theme.textSecondaryClass}>
                        {w.phoneNumber} · {new Date(w.createdAt).toLocaleString('fr-FR')}
                      </div>
                      {w.rejectionReason && (
                        <div className="text-[#D91B24] font-semibold">
                          Motif : {w.rejectionReason}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono-tabular text-sm font-black">
                      {formatFcfa(w.amountFcfa)}
                    </div>
                    <span className="inline-block px-2 py-0.5 rounded bg-[#0F172A] text-[#FFFFFF] text-[10px] font-bold">
                      {w.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 5 : JEUX & COUPONS */}
      {subTab === 'GAMES_COUPONS' && (
        <div className="space-y-5">
          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardClass}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-extrabold flex items-center gap-2">
                <Ticket className="w-5 h-5 text-[#D91B24]" aria-hidden="true" />
                <span>Mes Coupons Sportifs ({tickets.length})</span>
              </h2>
              {onNavigate && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('ARCADE')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${theme.buttonSecondaryClass}`}
                  >
                    <Gamepad2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>15 Mini-Jeux</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('HISTORY')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                  >
                    Historique complet
                  </button>
                </div>
              )}
            </div>

            {tickets.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun coupon sportif validé pour l’instant.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {tickets.slice(0, 25).map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2 ${theme.cardMutedClass}`}
                  >
                    <div className="space-y-0.5">
                      <div className="font-bold">
                        <span className="font-mono-tabular">{t.bookingCode || t.id}</span> ·{' '}
                        {t.selections.length} sél. · Cote x{t.totalOdds.toFixed(2)}
                      </div>
                      <div className={theme.textSecondaryClass}>
                        Mise : {formatFcfa(t.stakeFcfa)}
                        {(t.playOnlyUsedFcfa ?? 0) > 0
                          ? ` (dont ${formatFcfa(t.playOnlyUsedFcfa ?? 0)} Jeu)`
                          : ''}{' '}
                        · Gain pot. : {formatFcfa(t.potentialWinFcfa)}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-[#0F172A] text-[#FFFFFF] font-bold">
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardClass}`}>
            <h2 className="font-display text-lg font-extrabold">
              Parties Solo &amp; Duels ({games.length})
            </h2>
            {games.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucune partie enregistrée.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {games.slice(0, 20).map((g) => (
                  <div
                    key={g.id}
                    className={`rounded-xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2 ${theme.cardMutedClass}`}
                  >
                    <div>
                      <strong>{g.mode}</strong> · {g.category} · Note {g.gradeOutOf20}/20
                    </div>
                    <span className="font-mono-tabular font-bold">
                      Mise {formatFcfa(g.stakeFcfa)} → Gain {formatFcfa(g.payoutFcfa)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 6 : PARRAINAGE */}
      {subTab === 'REFERRALS' && (
        <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Gift className="w-5 h-5 text-[#D97706]" aria-hidden="true" />
              <div>
                <h2 className="font-display text-lg sm:text-xl font-bold">
                  Parrainage &amp; Code Promo Personnel
                </h2>
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Gagnez{' '}
                  <strong>
                    {formatFcfa(referralData?.summary.rewardPerReferralFcfa ?? 50)}
                  </strong>{' '}
                  en Bonus par filleul vérifié. Retirable dès{' '}
                  <strong>
                    {formatFcfa(referralData?.summary.minBonusWithdrawalFcfa ?? 3000)}
                  </strong>
                  .
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                (referralData?.promoCodeActive ?? user.promoCodeActive)
                  ? 'bg-[#059669] text-[#FFFFFF]'
                  : 'bg-[#334155] text-[#FFFFFF]'
              }`}
            >
              {(referralData?.promoCodeActive ?? user.promoCodeActive)
                ? 'Code actif'
                : 'Code en attente'}
            </span>
          </div>

          <div className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${theme.cardMutedClass}`}>
            <div>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Votre code promo à partager
              </div>
              <div className="font-mono-tabular text-2xl font-extrabold tracking-wider">
                {referralData?.promoCode || user.promoCode || '—'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    referralData?.promoCode || user.promoCode,
                    'Code promo'
                  )
                }
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copier le code</span>
              </button>
              {referralData?.shareUrl && (
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(referralData.shareUrl, 'Lien de parrainage')
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                >
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copier le lien</span>
                </button>
              )}
              {referralData?.whatsappShareUrl && (
                <a
                  href={referralData.whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#059669] text-[#FFFFFF]"
                >
                  <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Partager WhatsApp</span>
                </a>
              )}
            </div>
          </div>

          {referralData && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className={theme.textSecondaryClass}>Filleuls inscrits</div>
                  <div className="font-mono-tabular text-lg font-bold">
                    {referralData.summary.totalInvited}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className={theme.textSecondaryClass}>En attente</div>
                  <div className="font-mono-tabular text-lg font-bold">
                    {referralData.summary.pendingCount}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className={theme.textSecondaryClass}>Validés</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#059669]">
                    {referralData.summary.validatedCount}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className={theme.textSecondaryClass}>Bonus disponible</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#D97706]">
                    {formatFcfa(referralData.summary.bonusFcfa)}
                  </div>
                </div>
              </div>

              {referralData.referrals.length > 0 && (
                <div className="divide-y divide-[#CBD5E1] text-xs max-h-60 overflow-y-auto">
                  {referralData.referrals.map((r) => (
                    <div
                      key={r.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{r.referredName || r.referredUsername}</strong> ·{' '}
                        {new Date(r.createdAt).toLocaleDateString('fr-FR')}
                        {r.rejectionReason && (
                          <span className="text-[#D91B24]"> · {r.rejectionReason}</span>
                        )}
                      </div>
                      <div className="font-mono-tabular font-bold">
                        +{formatFcfa(r.rewardFcfa)} · {r.status}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* SUB-TAB 7 : CLASSEMENT */}
      {subTab === 'LEADERBOARD' && (
        <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Trophy className="w-5 h-5" aria-hidden="true" />
              <h2 className="font-display text-xl font-bold">Classement</h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('COMMUNITY')}
                  className="px-3 py-1.5 rounded-lg bg-[#059669] text-[#FFFFFF] text-xs font-bold cursor-pointer mr-2"
                >
                  Espace Communauté
                </button>
              )}
              {(
                [
                  ['daily', 'Journalier'],
                  ['weekly', 'Hebdomadaire'],
                  ['monthly', 'Mensuel'],
                  ['general', 'Général'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPeriod(id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    period === id
                      ? `${theme.accentBgClass}`
                      : `${theme.buttonSecondaryClass}`
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className={`border-b ${theme.borderClass} ${theme.textSecondaryClass}`}>
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Joueur</th>
                  <th className="py-2 pr-3">Rang</th>
                  <th className="py-2 pr-3 text-right">Victoires</th>
                  <th className="py-2 pr-3 text-right">Note moy.</th>
                  <th className="py-2 text-right">Gains FCFA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]">
                {leaderboard.map((row, idx) => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 font-mono-tabular font-bold">{idx + 1}</td>
                    <td className="py-2.5 pr-3 font-semibold">{row.username}</td>
                    <td className="py-2.5 pr-3">{row.rankTitle}</td>
                    <td className="py-2.5 pr-3 text-right font-mono-tabular">
                      {row.wins}/{row.games}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-tabular">
                      {row.avgGrade}/20
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular font-bold">
                      {formatFcfa(row.wonFcfa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SUB-TAB 8 : CONTACTS GOOGLE (PEOPLE API + CLOUD SQL + FIRESTORE) */}
      {subTab === 'CONTACTS' && (
        <div className="space-y-6">
          <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-[#2563EB]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-xl font-bold">
                    Google Contacts &amp; Réseau Joueurs
                  </h2>
                  <p className={`text-xs ${theme.textSecondaryClass}`}>
                    Synchronisez vos contacts Google pour retrouver et parrainer vos amis facilement.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {!googleConnected || !getGoogleAccessToken() ? (
                  <button
                    type="button"
                    disabled={contactsLoading}
                    onClick={() => void handleConnectGoogleContacts()}
                    className="min-h-[44px] rounded-xl bg-[#FFFFFF] hover:bg-[#F8FAFC] border border-[#747775] px-4 py-2 text-xs sm:text-sm font-semibold text-[#1F1F1F] inline-flex items-center gap-2.5 cursor-pointer"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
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
                    <span>
                      {contactsLoading
                        ? 'Connexion...'
                        : 'Connecter Google Contacts'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={contactsLoading}
                    onClick={() => void handleSyncContactsNow()}
                    className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${contactsLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {contactsLoading
                        ? 'Synchronisation...'
                        : 'Synchroniser Google Contacts'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              <input
                type="search"
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
                placeholder="Rechercher un contact par nom, email ou numéro..."
                className={`flex-1 rounded-xl border px-3.5 py-2.5 text-sm ${theme.inputClass}`}
              />
              <span className={`text-xs font-semibold ${theme.textSecondaryClass}`}>
                {googleContacts.length} contact(s) synchronisé(s)
              </span>
            </div>

            {googleContacts.length === 0 ? (
              <div className={`rounded-xl border p-5 text-center text-xs ${theme.cardMutedClass}`}>
                Aucun contact synchronisé pour le moment. Cliquez sur{' '}
                <strong>Connecter Google Contacts</strong> pour importer votre carnet d&apos;adresses Google.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto scroll-container pr-1">
                {googleContacts
                  .filter((c) => {
                    const q = contactSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.displayName.toLowerCase().includes(q) ||
                      c.email.toLowerCase().includes(q) ||
                      c.phone.toLowerCase().includes(q) ||
                      c.organization.toLowerCase().includes(q)
                    );
                  })
                  .map((c) => (
                    <div
                      key={`${c.resourceName}-${c.id}`}
                      className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${theme.cardMutedClass}`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold text-sm truncate">
                          {c.displayName || 'Contact'}
                        </div>
                        {c.email && (
                          <div className={`text-xs truncate ${theme.textSecondaryClass}`}>
                            {c.email}
                          </div>
                        )}
                        {c.phone && (
                          <div className="text-xs font-mono-tabular font-semibold">
                            {c.phone}
                          </div>
                        )}
                        {c.organization && (
                          <div className={`text-[11px] truncate ${theme.textSecondaryClass}`}>
                            {c.organization}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            `Rejoins INDUFUKUBET avec mon code ${user.promoCode} !`,
                            `Invitation pour ${c.displayName}`
                          )
                        }
                        className={`px-3 py-2 rounded-lg text-xs font-bold shrink-0 cursor-pointer ${theme.buttonSecondaryClass}`}
                      >
                        Inviter
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </section>

          {/* Ajouter un contact dans Google Contacts avec confirmation explicite */}
          <section className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}>
            <div className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-[#059669]" aria-hidden="true" />
              <h3 className="font-display text-lg font-bold">
                Ajouter un contact Google
              </h3>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newContactFirst.trim() && !newContactEmail.trim() && !newContactPhone.trim()) {
                  setError('Veuillez saisir au moins un prénom, email ou téléphone.');
                  return;
                }
                setError(null);
                setConfirmCreateContactOpen(true);
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newContactFirst}
                  onChange={(e) => setNewContactFirst(e.target.value)}
                  placeholder="Prénom"
                  className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />
                <input
                  type="text"
                  value={newContactLast}
                  onChange={(e) => setNewContactLast(e.target.value)}
                  placeholder="Nom"
                  className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="email"
                  value={newContactEmail}
                  onChange={(e) => setNewContactEmail(e.target.value)}
                  placeholder="Adresse email"
                  className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />
                <input
                  type="tel"
                  value={newContactPhone}
                  onChange={(e) => setNewContactPhone(e.target.value)}
                  placeholder="Téléphone"
                  className={`rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />
              </div>
              <button
                type="submit"
                disabled={contactsLoading}
                className={`min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
              >
                Préparer l&apos;ajout dans Google Contacts
              </button>
            </form>
          </section>

          {confirmCreateContactOpen && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 bg-[#090D16] flex items-center justify-center p-4"
            >
              <div className={`max-w-md w-full rounded-2xl border p-6 space-y-4 ${theme.cardClass}`}>
                <h3 className="font-display text-lg font-extrabold">
                  Confirmer la création du contact Google
                </h3>
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Voulez-vous vraiment ajouter ce contact à votre compte Google Contacts ?
                </p>
                <div className={`rounded-xl border p-3 text-xs space-y-1 ${theme.cardMutedClass}`}>
                  <div>
                    <strong>Nom complet :</strong>{' '}
                    {`${newContactFirst} ${newContactLast}`.trim() || '—'}
                  </div>
                  <div>
                    <strong>Email :</strong> {newContactEmail || '—'}
                  </div>
                  <div>
                    <strong>Téléphone :</strong> {newContactPhone || '—'}
                  </div>
                </div>
                <div className="flex gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmCreateContactOpen(false)}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={contactsLoading}
                    onClick={() => void handleConfirmCreateGoogleContact()}
                    className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-[#059669] hover:bg-[#047857] text-[#FFFFFF] cursor-pointer"
                  >
                    {contactsLoading ? 'Création...' : 'Confirmer la création'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
