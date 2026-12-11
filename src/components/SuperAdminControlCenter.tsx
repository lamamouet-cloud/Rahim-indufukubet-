import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Banknote,
  Bot,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Cpu,
  Edit3,
  ExternalLink,
  Eye,
  Filter,
  Flame,
  Gamepad2,
  Gift,
  History,
  LayoutDashboard,
  ListChecks,
  Lock,
  Menu,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Ticket,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { DIFFICULTIES, LANGUAGES } from '../data/riddles';
import { ThemeConfig } from '../data/themes';
import {
  AdminSubRole,
  AiOddsSuggestion,
  AuditLogEntry,
  BeneficiaryPayoutSummary,
  BonusWithdrawalRecord,
  CashOutRequestRecord,
  ClaimRecord,
  Difficulty,
  FinancialConfig,
  FootballCompetition,
  FootballMatch,
  FootballOddsSelection,
  Language,
  MarketCategoryId,
  MatchApprovalStatus,
  MatchDecisionHistoryEntry,
  MatchProposalRecord,
  MobileMoneyProvider,
  OperatorConfig,
  PromoCodeRecord,
  ReferralRecord,
  Riddle,
  RiskAlertRecord,
  SettlementPreviewResult,
  SportDivision,
  SportsTicket,
  SuperAdminDashboardSummary,
  UserAccount,
  UserRole,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';
import { AdminAiAgentPanel, AdminSystemHealthPanel } from './AdminAiAndHealthPanels';
import { CouponDetailModal, getTicketStatusBadge } from './CouponDetailModal';
import { getWithdrawalStatusBadge } from './WithdrawPage';

export interface AdminDashboardData {
  config: FinancialConfig;
  stats: {
    totalDepositsFcfa: number;
    totalWithdrawalsFcfa: number;
    totalUserAvailableFcfa: number;
    totalUserLockedFcfa: number;
    totalUserBonusFcfa?: number;
    pendingWithdrawals: number;
    pendingDeposits: number;
    pendingCashouts?: number;
    pendingBonusWithdrawals?: number;
  };
  users: UserAccount[];
  deposits: Array<{
    id: string;
    userId: string;
    username: string;
    operator: string;
    amountFcfa: number;
    phoneNumber: string;
    reference: string;
    providerTxId: string | null;
    userTxRef: string | null;
    proofNote: string | null;
    proofImageData: string | null;
    adminNote: string | null;
    submittedByUserAt: string | null;
    status: string;
    createdAt: string;
  }>;
  withdrawals: Array<{
    id: string;
    userId: string;
    username: string;
    operator: string;
    firstName: string;
    lastName: string;
    phoneNumber: string;
    email: string;
    amountFcfa: number;
    reference: string;
    providerTxId: string | null;
    rejectionReason: string | null;
    status:
      | 'EN_ATTENTE'
      | 'EN_COURS_VERIFICATION'
      | 'RETRAIT_EFFECTUE'
      | 'REFUSE'
      | 'VALIDE'
      | 'REJETE';
    createdAt: string;
  }>;
  games: Array<{
    id: string;
    mode: string;
    category: string;
    difficulty: string;
    stakeFcfa: number;
    payoutFcfa: number;
    hostUsername: string;
    status: string;
    createdAt: string;
  }>;
  customRiddles: Array<Riddle & { enabled: boolean }>;
  competitions: FootballCompetition[];
  matches: FootballMatch[];
  tickets: SportsTicket[];
  cashoutRequests?: CashOutRequestRecord[];
  promoCodes?: PromoCodeRecord[];
  referrals?: ReferralRecord[];
  bonusWithdrawals?: BonusWithdrawalRecord[];
  beneficiaries?: BeneficiaryPayoutSummary[];
  claims: ClaimRecord[];
  operators: OperatorConfig[];
  auditLogs: AuditLogEntry[];
}

export type CockpitSection =
  | 'OVERVIEW'
  | 'PROPOSALS'
  | 'PUBLISHED_MATCHES'
  | 'AI_CONTROL'
  | 'USERS_RBAC'
  | 'FINANCES'
  | 'COUPONS_TICKETS'
  | 'SUPPORT_GAMES';

export interface SuperAdminControlCenterProps {
  data: AdminDashboardData;
  user: UserAccount;
  adminCouponsList: Array<{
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
  }>;
  error: string | null;
  message: string | null;
  setError: (val: string | null) => void;
  setMessage: (val: string | null) => void;
  onReloadDashboard: () => Promise<void>;
  onReloadCoupons: () => Promise<void>;
  onDeElevate: () => Promise<void>;
  onConfigUpdated: (config: FinancialConfig) => void;
}

const COCKPIT_THEME: ThemeConfig = {
  id: 'sombre',
  name: 'Cockpit Super Admin',
  isDark: true,
  pageBgClass: 'bg-[#080D1A] text-[#FFFFFF]',
  cardClass: 'bg-[#0F172A] border-[#1E293B] text-[#FFFFFF]',
  cardMutedClass: 'bg-[#0D1526] border-[#1E293B] text-[#E2E8F0]',
  borderClass: 'border-[#1E293B]',
  textPrimaryClass: 'text-[#FFFFFF]',
  textSecondaryClass: 'text-[#94A3B8]',
  accentBgClass: 'bg-[#D91B24] text-[#FFFFFF] border-[#D91B24]',
  accentHoverClass: 'hover:bg-[#B9141C]',
  accentTextClass: 'text-[#F87171]',
  accentSoftClass: 'bg-[#2A0D10] text-[#FCA5A5] border-[#7F1D1D]',
  buttonSecondaryClass:
    'bg-[#1E293B] text-[#FFFFFF] border-[#334155] hover:bg-[#334155]',
  inputClass:
    'bg-[#080D1A] text-[#FFFFFF] border-[#1E293B] placeholder:text-[#64748B]',
};

const ALL_MARKET_CATEGORIES: Array<{ id: MarketCategoryId; label: string }> = [
  { id: 'MATCH_RESULT', label: 'Résultat 1N2' },
  { id: 'DOUBLE_CHANCE', label: 'Double Chance' },
  { id: 'GOALS', label: 'Buts Over/Under & Score Exact' },
  { id: 'BTTS', label: 'Les deux équipes marquent (BTTS)' },
  { id: 'CORNERS', label: 'Corners' },
  { id: 'CARDS', label: 'Cartons' },
  { id: 'PLAYERS', label: 'Buteurs & Joueurs' },
];

const SPORT_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'ALL', label: 'Tous sports' },
  { id: 'FOOTBALL', label: 'Football' },
  { id: 'BASKETBALL', label: 'Basketball' },
  { id: 'TENNIS', label: 'Tennis' },
  { id: 'VOLLEYBALL', label: 'Volleyball' },
  { id: 'HOCKEY', label: 'Hockey' },
  { id: 'ESPORTS', label: 'eSports' },
  { id: 'FIFA', label: 'FIFA' },
];

function getApprovalLabel(status?: MatchApprovalStatus | string): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'APPROUVE':
      return {
        label: 'APPROUVÉ',
        classes: 'border-[#10B981] bg-[#0B291E] text-[#10B981]',
      };
    case 'REFUSE':
      return {
        label: 'REFUSÉ',
        classes: 'border-[#D91B24] bg-[#2A0D10] text-[#F87171]',
      };
    case 'SUSPENDU':
      return {
        label: 'SUSPENDU',
        classes: 'border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24]',
      };
    default:
      return {
        label: 'EN ATTENTE',
        classes: 'border-[#F59E0B] bg-[#2B1B07] text-[#F59E0B]',
      };
  }
}

function getReliabilityBadge(score: number, label: 'HAUTE' | 'MOYENNE' | 'FAIBLE'): string {
  if (label === 'HAUTE' || score >= 80) {
    return 'border-[#10B981] bg-[#0B291E] text-[#10B981]';
  }
  if (label === 'MOYENNE' || score >= 55) {
    return 'border-[#F59E0B] bg-[#2B1B07] text-[#F59E0B]';
  }
  return 'border-[#D91B24] bg-[#2A0D10] text-[#F87171]';
}

function getRbacLabel(role?: AdminSubRole | null): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'SUPER_ADMIN';
    case 'ADMIN_MATCHS':
      return 'ADMIN_MATCHS';
    case 'ADMIN_FINANCES':
      return 'ADMIN_FINANCES';
    case 'MODERATEUR':
      return 'MODÉRATEUR';
    default:
      return 'SUPER_ADMIN';
  }
}

export function SuperAdminControlCenter({
  data,
  user,
  adminCouponsList,
  error,
  message,
  setError,
  setMessage,
  onReloadDashboard,
  onReloadCoupons,
  onDeElevate,
  onConfigUpdated,
}: SuperAdminControlCenterProps) {
  const effectiveAdminRole: AdminSubRole =
    user.adminRole ??
    (user.role === 'admin' || user.role === 'developer' ? 'SUPER_ADMIN' : 'MODERATEUR');

  const [section, setSection] = useState<CockpitSection>('OVERVIEW');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Super Dashboard KPI & Charts
  const [superSummary, setSuperSummary] = useState<SuperAdminDashboardSummary | null>(null);
  const [riskAlerts, setRiskAlerts] = useState<RiskAlertRecord[]>([]);

  // Proposals state
  const [proposals, setProposals] = useState<MatchProposalRecord[]>([]);
  const [proposalsLoading, setProposalsLoading] = useState(false);
  const [proposalStatusFilter, setProposalStatusFilter] = useState<string>('EN_ATTENTE');
  const [proposalSportFilter, setProposalSportFilter] = useState<string>('ALL');
  const [proposalSearch, setProposalSearch] = useState('');
  const [selectedProposalIds, setSelectedProposalIds] = useState<string[]>([]);
  const [batchNote, setBatchNote] = useState('');
  const [inspectProposal, setInspectProposal] = useState<MatchProposalRecord | null>(null);
  const [editProposalForm, setEditProposalForm] = useState<{
    homeTeam: string;
    awayTeam: string;
    competitionName: string;
    country: string;
    sportType: SportDivision;
    kickoffAt: string;
    matchStatus: string;
    homeLogoUrl: string;
    awayLogoUrl: string;
    reviewNote: string;
    markets: FootballOddsSelection[];
  } | null>(null);

  // Manual Match Creation Modal
  const [manualMatchModalOpen, setManualMatchModalOpen] = useState(false);
  const [aiOddsLoading, setAiOddsLoading] = useState(false);
  const [aiOddsInfo, setAiOddsInfo] = useState<{
    rationale: string;
    poweredBy: string;
    probabilities: AiOddsSuggestion['probabilities'];
  } | null>(null);
  const [newMatch, setNewMatch] = useState({
    competitionId: data.competitions[0]?.id || 'ligue-1',
    homeTeam: '',
    awayTeam: '',
    homeLogoUrl: '',
    awayLogoUrl: '',
    kickoffAt: '',
    edition: '',
    matchMode: '',
    isVirtual: false,
    initialStatus: 'OPEN' as 'OPEN' | 'SCHEDULED' | 'SUSPENDED',
    players: '',
    homeOdd: '',
    drawOdd: '',
    awayOdd: '',
    dc1X: '',
    dc12: '',
    dcX2: '',
    over15: '',
    under15: '',
    over25: '',
    under25: '',
    bttsYes: '',
    bttsNo: '',
    exact10: '',
    exact21: '',
    exact11: '',
    exact00: '',
  });

  // Purge All Matches Modal
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purgePin, setPurgePin] = useState('');
  const [purgeReason, setPurgeReason] = useState('');
  const [purgeConfirmCheck, setPurgeConfirmCheck] = useState(false);
  const [purging, setPurging] = useState(false);

  // Published Matches state
  const [matchFilter, setMatchFilter] = useState<string>('ALL');
  const [matchSearch, setMatchSearch] = useState('');
  const [marketControlMatch, setMarketControlMatch] = useState<FootballMatch | null>(null);
  const [marketControlDisabled, setMarketControlDisabled] = useState<MarketCategoryId[]>([]);
  const [marketControlMaxStake, setMarketControlMaxStake] = useState<string>('');
  const [marketControlProvider, setMarketControlProvider] = useState<string>('');
  const [marketControlMarkets, setMarketControlMarkets] = useState<FootballOddsSelection[]>([]);
  const [liveEditMatch, setLiveEditMatch] = useState<FootballMatch | null>(null);
  const [liveEditState, setLiveEditState] = useState({
    status: 'LIVE',
    homeScore: '',
    awayScore: '',
    halfTimeHome: '',
    halfTimeAway: '',
    elapsedTime: '',
    matchPeriod: '1ère mi-temps',
    homeCorners: '',
    awayCorners: '',
    yellowCards: '',
    redCards: '',
    eventType: 'GOAL',
    eventTeam: 'HOME',
    eventMinute: '',
    eventPlayerName: '',
    eventDetail: '',
  });
  const [settlementMatch, setSettlementMatch] = useState<FootballMatch | null>(null);
  const [settlementForm, setSettlementForm] = useState({
    status: 'FINISHED',
    resultType: 'OFFICIAL' as 'OFFICIAL' | 'VIRTUAL',
    homeScore: '',
    awayScore: '',
    halfTimeHome: '',
    halfTimeAway: '',
    totalCorners: '',
    yellowCards: '',
    redCards: '',
    scorers: '',
  });
  const [settlementPreview, setSettlementPreview] = useState<SettlementPreviewResult | null>(null);
  const [previewPayload, setPreviewPayload] = useState<Record<string, unknown> | null>(null);
  const [matchActionReason, setMatchActionReason] = useState<Record<string, string>>({});
  const [syncingSports, setSyncingSports] = useState(false);
  const [settlingSports, setSettlingSports] = useState(false);
  const [virtualGenCount, setVirtualGenCount] = useState('4');

  // AI Control Search state
  const [geminiQueryHint, setGeminiQueryHint] = useState('');
  const [geminiSearching, setGeminiSearching] = useState(false);
  const [geminiSearchResult, setGeminiSearchResult] = useState<{
    message: string;
    added: number;
    updated: number;
    unavailable: boolean;
    sources: Array<{ title: string; uri: string }>;
  } | null>(null);

  // Users / RBAC / KYC state
  const [userSearch, setUserSearch] = useState('');
  const [kycPreview, setKycPreview] = useState<{
    username: string;
    ref: string;
    image: string;
  } | null>(null);
  const [roleTarget, setRoleTarget] = useState<UserAccount | null>(null);
  const [roleChoice, setRoleChoice] = useState<UserRole>('player');
  const [rolePasscode, setRolePasscode] = useState('');
  const [rolePin, setRolePin] = useState('');
  const [roleConfirm, setRoleConfirm] = useState(false);
  const [rbacTarget, setRbacTarget] = useState<UserAccount | null>(null);
  const [rbacChoice, setRbacChoice] = useState<AdminSubRole>('ADMIN_MATCHS');
  const [rbacPin, setRbacPin] = useState('');
  const [rbacConfirm, setRbacConfirm] = useState(false);
  const [securityLogTab, setSecurityLogTab] = useState<'AUDIT' | 'DECISIONS'>('DECISIONS');

  // Finances sub-tabs & forms
  const [financeSubTab, setFinanceSubTab] = useState<
    'DEPOSITS' | 'WITHDRAWALS' | 'REFERRALS_PROMOS' | 'LIMITS_OPERATORS'
  >('DEPOSITS');
  const [txRefMap, setTxRefMap] = useState<Record<string, string>>({});
  const [rejectionMap, setRejectionMap] = useState<Record<string, string>>({});
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [promoSearch, setPromoSearch] = useState('');
  const [newPromo, setNewPromo] = useState({
    code: '',
    rewardFcfa: '50',
    maxUses: '',
    description: '',
  });
  const [payoutModal, setPayoutModal] = useState<{
    beneficiary: BeneficiaryPayoutSummary;
    action: 'EXECUTE_PAYOUT' | 'CONFIRM_PAID' | 'REFUSE_PENDING';
  } | null>(null);
  const [payoutOperator, setPayoutOperator] = useState<MobileMoneyProvider>('Wave');
  const [payoutPhone, setPayoutPhone] = useState('');
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutTxRef, setPayoutTxRef] = useState('');
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutDoubleConfirm, setPayoutDoubleConfirm] = useState(false);
  const [receiptModal, setReceiptModal] = useState<{
    title: string;
    beneficiaryName: string;
    userId: string;
    reference: string;
    providerTxId?: string | null;
    operator?: string | null;
    phoneNumber?: string | null;
    amountFcfa?: number | null;
    status: string;
    processedAt?: string | null;
  } | null>(null);
  const [refRejectTarget, setRefRejectTarget] = useState<ReferralRecord | null>(null);
  const [refRejectReason, setRefRejectReason] = useState('');
  const [limitsForm, setLimitsForm] = useState<FinancialConfig>(data.config);

  useEffect(() => {
    setLimitsForm(data.config);
  }, [data.config]);

  // Coupons & Tickets state
  const [ticketSearchQuery, setTicketSearchQuery] = useState('');
  const [ticketStatusFilter, setTicketStatusFilter] = useState('ALL');
  const [selectedAdminTicket, setSelectedAdminTicket] = useState<SportsTicket | null>(null);
  const [cancelModalTicket, setCancelModalTicket] = useState<SportsTicket | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [cancelingTicket, setCancelingTicket] = useState(false);
  const [newCouponTitle, setNewCouponTitle] = useState('');
  const [newCouponDesc, setNewCouponDesc] = useState('');
  const [newCouponStake, setNewCouponStake] = useState('500');
  const [couponSelections, setCouponSelections] = useState<
    Array<{
      matchLabel: string;
      marketName: string;
      selectionLabel: string;
      odds: number;
    }>
  >([{ matchLabel: 'Match 1', marketName: '1N2', selectionLabel: '1', odds: 1.8 }]);

  // Support & Games state
  const [claimReplyMap, setClaimReplyMap] = useState<Record<string, string>>({});
  const [newRiddle, setNewRiddle] = useState({
    phonetic: '',
    answer: '',
    language: 'Français' as Language,
    difficulty: 'Moyen' as Difficulty,
    meaning: '',
  });

  const loadSuperSummaryAndAlerts = useCallback(async () => {
    try {
      const [summaryRes, alertsRes] = await Promise.allSettled([
        apiRequest<SuperAdminDashboardSummary>('/api/admin/super-dashboard'),
        apiRequest<{ alerts: RiskAlertRecord[] }>('/api/admin/risk-alerts'),
      ]);
      if (summaryRes.status === 'fulfilled') {
        setSuperSummary(summaryRes.value);
      }
      if (alertsRes.status === 'fulfilled') {
        setRiskAlerts(alertsRes.value.alerts ?? []);
      }
    } catch {
      // non-fatal for moderators without all permissions
    }
  }, []);

  const loadProposals = useCallback(
    async (
      statusArg = proposalStatusFilter,
      sportArg = proposalSportFilter,
      searchArg = proposalSearch
    ) => {
      setProposalsLoading(true);
      try {
        const params = new URLSearchParams();
        if (statusArg && statusArg !== 'ALL') params.set('status', statusArg);
        if (sportArg && sportArg !== 'ALL') params.set('sportType', sportArg);
        if (searchArg.trim()) params.set('search', searchArg.trim());
        const res = await apiRequest<{ proposals: MatchProposalRecord[] }>(
          `/api/admin/proposals?${params.toString()}`
        );
        setProposals(res.proposals ?? []);
        setSelectedProposalIds([]);
      } catch {
        setProposals([]);
      } finally {
        setProposalsLoading(false);
      }
    },
    [proposalStatusFilter, proposalSportFilter, proposalSearch]
  );

  useEffect(() => {
    void loadSuperSummaryAndAlerts();
    void loadProposals();
  }, [loadSuperSummaryAndAlerts, loadProposals]);

  const refreshAll = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await Promise.all([
        onReloadDashboard(),
        loadSuperSummaryAndAlerts(),
        loadProposals(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const runAdminAction = async (fn: () => Promise<void>, okMsg: string) => {
    setError(null);
    setMessage(null);
    try {
      await fn();
      setMessage(okMsg);
      await Promise.all([
        onReloadDashboard(),
        loadSuperSummaryAndAlerts(),
        loadProposals(),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur opération Super Admin.');
    }
  };

  const openInspectProposal = (p: MatchProposalRecord) => {
    setInspectProposal(p);
    setEditProposalForm({
      homeTeam: p.homeTeam,
      awayTeam: p.awayTeam,
      competitionName: p.competitionName,
      country: p.country || '',
      sportType: p.sportType,
      kickoffAt: p.kickoffAt.slice(0, 16),
      matchStatus: p.matchStatus,
      homeLogoUrl: p.homeLogoUrl || '',
      awayLogoUrl: p.awayLogoUrl || '',
      reviewNote: p.reviewNote || '',
      markets: (p.markets ?? []).map((m) => ({ ...m })),
    });
  };

  const handleSaveProposalChanges = async (andApprove: boolean) => {
    if (!inspectProposal || !editProposalForm) return;
    await runAdminAction(
      async () => {
        const kickoffIso = editProposalForm.kickoffAt
          ? new Date(editProposalForm.kickoffAt).toISOString()
          : inspectProposal.kickoffAt;
        await apiRequest(`/api/admin/proposals/${inspectProposal.id}`, {
          method: 'PATCH',
          body: {
            homeTeam: editProposalForm.homeTeam.trim(),
            awayTeam: editProposalForm.awayTeam.trim(),
            competitionName: editProposalForm.competitionName.trim(),
            country: editProposalForm.country.trim(),
            sportType: editProposalForm.sportType,
            kickoffAt: kickoffIso,
            matchStatus: editProposalForm.matchStatus,
            homeLogoUrl: editProposalForm.homeLogoUrl.trim() || null,
            awayLogoUrl: editProposalForm.awayLogoUrl.trim() || null,
            reviewNote: editProposalForm.reviewNote.trim() || undefined,
            markets: editProposalForm.markets.map((m) => ({
              ...m,
              odds: Math.max(1.01, Number(m.odds) || 1.01),
            })),
          },
        });
        if (andApprove) {
          await apiRequest(`/api/admin/proposals/${inspectProposal.id}/approve`, {
            method: 'POST',
            body: { note: editProposalForm.reviewNote.trim() || undefined },
          });
        }
        setInspectProposal(null);
        setEditProposalForm(null);
      },
      andApprove
        ? 'Modifications enregistrées et match approuvé / publié !'
        : 'Proposition mise à jour.'
    );
  };

  const handleBatchDecision = async (decision: 'APPROVE' | 'REJECT' | 'SUSPEND') => {
    if (selectedProposalIds.length === 0) return;
    await runAdminAction(
      async () => {
        await apiRequest('/api/admin/proposals/batch-decision', {
          method: 'POST',
          body: {
            ids: selectedProposalIds,
            decision,
            note: batchNote.trim() || undefined,
          },
        });
        setSelectedProposalIds([]);
        setBatchNote('');
      },
      `Action groupée « ${decision} » appliquée à ${selectedProposalIds.length} proposition(s).`
    );
  };

  const openMarketControlDrawer = (m: FootballMatch) => {
    setMarketControlMatch(m);
    setMarketControlDisabled(m.disabledMarkets ? [...m.disabledMarkets] : []);
    setMarketControlMaxStake(m.maxStakeFcfa ? String(m.maxStakeFcfa) : '');
    setMarketControlProvider(m.oddsProvider || '');
    setMarketControlMarkets((m.markets ?? []).map((mk) => ({ ...mk })));
  };

  const handleSaveMarketControls = async () => {
    if (!marketControlMatch) return;
    await runAdminAction(
      async () => {
        await apiRequest(`/api/admin/matches/${marketControlMatch.id}/market-controls`, {
          method: 'PATCH',
          body: {
            disabledMarkets: marketControlDisabled,
            maxStakeFcfa:
              marketControlMaxStake.trim() === ''
                ? null
                : Math.max(50, Math.floor(Number(marketControlMaxStake))),
            oddsProvider: marketControlProvider.trim() || undefined,
            markets: marketControlMarkets.map((mk) => ({
              ...mk,
              odds: Math.max(1.01, Number(mk.odds) || 1.01),
            })),
          },
        });
        setMarketControlMatch(null);
      },
      'Contrôles des marchés, cotes et mise max enregistrés.'
    );
  };

  const openLiveEditDrawer = (m: FootballMatch) => {
    setLiveEditMatch(m);
    setLiveEditState({
      status: m.status === 'OPEN' || m.status === 'SCHEDULED' ? 'LIVE' : m.status,
      homeScore: m.homeScore !== null ? String(m.homeScore) : '0',
      awayScore: m.awayScore !== null ? String(m.awayScore) : '0',
      halfTimeHome: m.halfTimeHome !== null ? String(m.halfTimeHome) : '',
      halfTimeAway: m.halfTimeAway !== null ? String(m.halfTimeAway) : '',
      elapsedTime: m.elapsedTime ?? "1'",
      matchPeriod: m.matchPeriod ?? '1ère mi-temps',
      homeCorners: m.homeCorners !== null ? String(m.homeCorners) : '0',
      awayCorners: m.awayCorners !== null ? String(m.awayCorners) : '0',
      yellowCards: m.yellowCards !== null ? String(m.yellowCards) : '0',
      redCards: m.redCards !== null ? String(m.redCards) : '0',
      eventType: 'GOAL',
      eventTeam: 'HOME',
      eventMinute: (m.elapsedTime ?? '1').replace(/[^0-9]/g, ''),
      eventPlayerName: '',
      eventDetail: '',
    });
  };

  const openSettlementDrawer = (m: FootballMatch) => {
    setSettlementMatch(m);
    setSettlementPreview(null);
    setPreviewPayload(null);
    setSettlementForm({
      status: 'FINISHED',
      resultType: m.isVirtual ? 'VIRTUAL' : 'OFFICIAL',
      homeScore: m.homeScore !== null ? String(m.homeScore) : '',
      awayScore: m.awayScore !== null ? String(m.awayScore) : '',
      halfTimeHome: m.halfTimeHome !== null ? String(m.halfTimeHome) : '',
      halfTimeAway: m.halfTimeAway !== null ? String(m.halfTimeAway) : '',
      totalCorners: m.totalCorners !== null ? String(m.totalCorners) : '',
      yellowCards: m.yellowCards !== null ? String(m.yellowCards) : '',
      redCards: m.redCards !== null ? String(m.redCards) : '',
      scorers: (m.scorers ?? []).join(', '),
    });
  };

  const handleSuggestAiOdds = async () => {
    if (!newMatch.homeTeam.trim() || !newMatch.awayTeam.trim()) {
      setError('Saisissez d’abord l’équipe à domicile et l’équipe à l’extérieur.');
      return;
    }
    const comp = data.competitions.find((c) => c.id === newMatch.competitionId);
    setAiOddsLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        suggestion: AiOddsSuggestion;
        poweredBy: string;
      }>('/api/admin/ai/suggest-odds', {
        method: 'POST',
        body: {
          homeTeam: newMatch.homeTeam.trim(),
          awayTeam: newMatch.awayTeam.trim(),
          competitionName: comp?.name || 'Compétition officielle',
          isVirtual: newMatch.isVirtual,
        },
      });
      const s = res.suggestion;
      setNewMatch((p) => ({
        ...p,
        homeOdd: String(s.homeOdd),
        drawOdd: String(s.drawOdd),
        awayOdd: String(s.awayOdd),
        dc1X: String(s.dc1X),
        dc12: String(s.dc12),
        dcX2: String(s.dcX2),
        over15: String(s.over15),
        under15: String(s.under15),
        over25: String(s.over25),
        under25: String(s.under25),
        bttsYes: String(s.bttsYes),
        bttsNo: String(s.bttsNo),
        exact10: String(s.exact10),
        exact21: String(s.exact21),
        exact11: String(s.exact11),
        exact00: String(s.exact00),
      }));
      setAiOddsInfo({
        rationale: s.rationale,
        poweredBy: res.poweredBy,
        probabilities: s.probabilities,
      });
      setMessage(`Cotes mathématiques calculées (${res.poweredBy}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur calcul cotes IA.');
    } finally {
      setAiOddsLoading(false);
    }
  };

  const handleCreateManualMatch = async (e: FormEvent) => {
    e.preventDefault();
    const explicitOdds: Record<string, number> = {};
    const numKeys = [
      'homeOdd',
      'drawOdd',
      'awayOdd',
      'dc1X',
      'dc12',
      'dcX2',
      'over15',
      'under15',
      'over25',
      'under25',
      'bttsYes',
      'bttsNo',
      'exact10',
      'exact21',
      'exact11',
      'exact00',
    ] as const;
    for (const k of numKeys) {
      const val = Number(newMatch[k]);
      if (Number.isFinite(val) && val > 1) explicitOdds[k] = val;
    }

    await runAdminAction(
      async () => {
        await apiRequest('/api/admin/matches', {
          method: 'POST',
          body: {
            competitionId: newMatch.competitionId,
            homeTeam: newMatch.homeTeam.trim(),
            awayTeam: newMatch.awayTeam.trim(),
            homeLogoUrl: newMatch.homeLogoUrl.trim() || null,
            awayLogoUrl: newMatch.awayLogoUrl.trim() || null,
            kickoffAt: new Date(newMatch.kickoffAt).toISOString(),
            edition: newMatch.edition.trim(),
            matchMode: newMatch.matchMode.trim(),
            isVirtual: newMatch.isVirtual,
            initialStatus: newMatch.initialStatus,
            players: newMatch.players,
            explicitOdds,
          },
        });
        setManualMatchModalOpen(false);
        setNewMatch((p) => ({
          ...p,
          homeTeam: '',
          awayTeam: '',
          homeLogoUrl: '',
          awayLogoUrl: '',
          kickoffAt: '',
          players: '',
        }));
      },
      'Nouvelle rencontre créée et publiée directement sur INDUFUKUBET.'
    );
  };

  const handlePurgeAllMatches = async (e: FormEvent) => {
    e.preventDefault();
    if (!purgeConfirmCheck || !purgePin.trim()) return;
    setPurging(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        deletedMatches: number;
        deletedProposals: number;
      }>('/api/admin/matches/purge-all', {
        method: 'POST',
        body: {
          passcode: purgePin,
          confirmPurge: true,
          reason: purgeReason.trim() || undefined,
        },
      });
      setMessage(res.message);
      setPurgeModalOpen(false);
      setPurgePin('');
      setPurgeReason('');
      setPurgeConfirmCheck(false);
      await Promise.all([
        onReloadDashboard(),
        loadSuperSummaryAndAlerts(),
        loadProposals(),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purge refusée.');
    } finally {
      setPurging(false);
    }
  };

  const filteredMatches = useMemo(() => {
    return data.matches.filter((m) => {
      if (matchFilter === 'LIVE') {
        if (m.status !== 'LIVE' && m.status !== 'RUNNING') return false;
      } else if (matchFilter === 'SUSPENDU') {
        if (m.approvalStatus !== 'SUSPENDU' && m.status !== 'SUSPENDED') return false;
      } else if (matchFilter === 'FINISHED') {
        if (m.status !== 'FINISHED' && m.status !== 'SETTLED') return false;
      } else if (matchFilter === 'APPROUVE') {
        if ((m.approvalStatus ?? 'APPROUVE') !== 'APPROUVE') return false;
      }
      if (matchSearch.trim()) {
        const q = matchSearch.trim().toLowerCase();
        return `${m.id} ${m.homeTeam} ${m.awayTeam} ${m.competitionName} ${m.sportType}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [data.matches, matchFilter, matchSearch]);

  const filteredUsers = useMemo(() => {
    if (!userSearch.trim()) return data.users;
    const q = userSearch.trim().toLowerCase();
    return data.users.filter((u) =>
      `${u.id} ${u.username} ${u.email} ${u.firstName} ${u.lastName} ${u.phone} ${u.role} ${u.adminRole ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [data.users, userSearch]);

  const filteredBeneficiaries = useMemo(() => {
    const list = data.beneficiaries ?? [];
    if (!promoSearch.trim()) return list;
    const q = promoSearch.trim().toLowerCase();
    return list.filter((b) =>
      `${b.userId} ${b.username} ${b.firstName} ${b.lastName} ${b.email} ${b.phone} ${b.promoCode}`
        .toLowerCase()
        .includes(q)
    );
  }, [data.beneficiaries, promoSearch]);

  const filteredReferrals = useMemo(() => {
    const list = data.referrals ?? [];
    if (!promoSearch.trim()) return list;
    const q = promoSearch.trim().toLowerCase();
    return list.filter((r) =>
      `${r.id} ${r.referrerUsername ?? ''} ${r.referredUsername ?? ''} ${r.referredEmail ?? ''} ${r.promoCode}`
        .toLowerCase()
        .includes(q)
    );
  }, [data.referrals, promoSearch]);

  const filteredTickets = useMemo(() => {
    return data.tickets.filter((t) => {
      if (ticketStatusFilter !== 'ALL' && t.status !== ticketStatusFilter) return false;
      if (ticketSearchQuery.trim()) {
        const q = ticketSearchQuery.trim().toLowerCase();
        return `${t.id} ${t.username ?? ''} ${t.userId} ${t.bookingCode ?? ''} ${t.selections
          .map((s) => `${s.matchLabel} ${s.selectionLabel}`)
          .join(' ')}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [data.tickets, ticketStatusFilter, ticketSearchQuery]);

  const navItems: Array<{
    id: CockpitSection;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    { id: 'OVERVIEW', label: 'Vue d’ensemble', icon: LayoutDashboard },
    {
      id: 'PROPOSALS',
      label: 'File Propositions',
      icon: ListChecks,
      badge: superSummary?.kpis.pendingProposals ?? 0,
    },
    {
      id: 'PUBLISHED_MATCHES',
      label: 'Matchs & Marchés',
      icon: Radio,
      badge: data.matches.length,
    },
    { id: 'AI_CONTROL', label: 'Agent IA & Santé', icon: Bot },
    {
      id: 'USERS_RBAC',
      label: 'Utilisateurs & RBAC',
      icon: Shield,
      badge: riskAlerts.filter((a) => !a.resolved).length,
    },
    {
      id: 'FINANCES',
      label: 'Finances & Mobile',
      icon: Banknote,
      badge: data.stats.pendingDeposits + data.stats.pendingWithdrawals,
    },
    {
      id: 'COUPONS_TICKETS',
      label: 'Coupons & Cash Out',
      icon: Ticket,
      badge: data.stats.pendingCashouts ?? 0,
    },
    {
      id: 'SUPPORT_GAMES',
      label: 'Support & Jeux',
      icon: MessageSquare,
      badge: data.claims.filter((c) => c.status !== 'RESOLUE').length,
    },
  ];

  const kpis = superSummary?.kpis ?? {
    totalDetected: proposals.length,
    pendingProposals: proposals.filter((p) => p.approvalStatus === 'EN_ATTENTE').length,
    approvedProposals: proposals.filter((p) => p.approvalStatus === 'APPROUVE').length,
    refusedProposals: proposals.filter((p) => p.approvalStatus === 'REFUSE').length,
    suspendedProposals: proposals.filter((p) => p.approvalStatus === 'SUSPENDU').length,
    publishedMatches: data.matches.filter((m) => (m.approvalStatus ?? 'APPROUVE') === 'APPROUVE').length,
    monitoredCompetitions: data.competitions.filter((c) => c.enabled).length,
    lastSyncAt: null,
    searchEngineActive: false,
    activeAlertsCount: riskAlerts.filter((a) => !a.resolved).length,
  };

  const activeSectionMeta = navItems.find((n) => n.id === section) ?? navItems[0];

  const chartDays = superSummary?.charts.proposalsByDay ?? [];
  const maxDayVal = Math.max(
    1,
    ...chartDays.map((d) => Math.max(d.detected, d.approved + d.refused))
  );
  const sportBreakdown = superSummary?.charts.bySport ?? [];
  const maxSportVal = Math.max(1, ...sportBreakdown.map((s) => s.count));

  return (
    <div className="min-h-[82vh] bg-[#080D1A] text-[#FFFFFF] rounded-2xl border border-[#1E293B] overflow-hidden flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col border-r border-[#1E293B] bg-[#0F172A] shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'w-[74px]' : 'w-[260px]'
        }`}
      >
        <div className="h-16 px-4 border-b border-[#1E293B] flex items-center justify-between gap-2">
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="font-display text-sm font-extrabold tracking-wide text-[#FFFFFF] truncate">
                INDUFUKU COMMAND
              </div>
              <div className="text-[11px] font-mono-tabular text-[#94A3B8] truncate">
                {getRbacLabel(effectiveAdminRole)}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="w-8 h-8 rounded-lg border border-[#1E293B] bg-[#080D1A] hover:border-[#334155] flex items-center justify-center text-[#94A3B8] hover:text-[#FFFFFF] cursor-pointer shrink-0"
            title={sidebarCollapsed ? 'Déplier le menu' : 'Réduire le menu'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                title={item.label}
                className={`w-full rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer transition-colors border ${
                  active
                    ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                    : 'bg-transparent border-transparent text-[#94A3B8] hover:bg-[#1E293B] hover:text-[#FFFFFF]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!sidebarCollapsed && item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-extrabold shrink-0 ${
                      active
                        ? 'bg-[#080D1A] text-[#FFFFFF]'
                        : 'bg-[#1E293B] text-[#F59E0B]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {!sidebarCollapsed && (
          <div className="p-3 border-t border-[#1E293B] space-y-2 text-[11px]">
            <div className="rounded-xl border border-[#1E293B] bg-[#080D1A] p-2.5 space-y-1">
              <div className="text-[#94A3B8]">Opérateur connecté</div>
              <div className="font-bold text-[#FFFFFF] truncate">{user.username}</div>
              <div className="font-mono-tabular text-[#10B981]">Session 2FA active</div>
            </div>
            <button
              type="button"
              onClick={() => void onDeElevate()}
              className="w-full rounded-xl border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] py-2 px-3 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Verrouiller Admin</span>
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 bg-[#060913] lg:hidden flex flex-col">
          <div className="h-16 px-4 border-b border-[#1E293B] bg-[#0F172A] flex items-center justify-between">
            <div>
              <div className="font-display text-sm font-extrabold text-[#FFFFFF]">
                INDUFUKU COMMAND
              </div>
              <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                {user.username} · {getRbacLabel(effectiveAdminRole)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="w-9 h-9 rounded-lg border border-[#334155] bg-[#1E293B] flex items-center justify-center text-[#FFFFFF] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto bg-[#080D1A]">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full rounded-xl px-3.5 py-3 flex items-center justify-between text-sm font-bold border cursor-pointer ${
                    active
                      ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                      : 'bg-[#0F172A] border-[#1E293B] text-[#E2E8F0]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#080D1A] text-[#F59E0B] text-xs font-mono-tabular">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void onDeElevate()}
              className="w-full rounded-xl border border-[#334155] bg-[#1E293B] text-[#FFFFFF] py-3 px-4 font-bold flex items-center justify-center gap-2 mt-4 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>Verrouiller la session Admin</span>
            </button>
          </nav>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Command Header */}
        <header className="min-h-[64px] px-4 sm:px-6 py-3 border-b border-[#1E293B] bg-[#0F172A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden w-9 h-9 rounded-lg border border-[#334155] bg-[#1E293B] flex items-center justify-center text-[#FFFFFF] cursor-pointer shrink-0"
              aria-label="Ouvrir la navigation Super Admin"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] font-mono-tabular text-[#94A3B8] truncate">
                SUPER ADMINISTRATION · {activeSectionMeta.label.toUpperCase()}
              </div>
              <h1 className="font-display text-lg sm:text-xl font-extrabold text-[#FFFFFF] truncate">
                {activeSectionMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded border border-[#334155] bg-[#080D1A] text-[11px] font-mono-tabular font-bold text-[#10B981]">
              {getRbacLabel(effectiveAdminRole)}
            </span>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void refreshAll()}
              className="px-3 py-2 rounded-xl border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
            <button
              type="button"
              onClick={() => setManualMatchModalOpen(true)}
              className="px-3 py-2 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Créer match</span>
            </button>
          </div>
        </header>

        {/* Global Alerts */}
        {(error || message) && (
          <div className="px-4 sm:px-6 pt-4 space-y-2">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#D91B24] bg-[#2A0D10] px-4 py-3 text-sm text-[#FCA5A5] flex items-center justify-between gap-2"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-xs font-bold underline cursor-pointer shrink-0"
                >
                  Fermer
                </button>
              </div>
            )}
            {message && (
              <div className="rounded-xl border border-[#10B981] bg-[#0B291E] px-4 py-3 text-sm text-[#A7F3D0] flex items-center justify-between gap-2">
                <span>{message}</span>
                <button
                  type="button"
                  onClick={() => setMessage(null)}
                  className="text-xs font-bold underline cursor-pointer shrink-0"
                >
                  Fermer
                </button>
              </div>
            )}
          </div>
        )}

        {/* Section Workspace */}
        <main className="flex-1 p-4 sm:p-6 space-y-6 overflow-y-auto">
          {/* 1. OVERVIEW */}
          {section === 'OVERVIEW' && (
            <div className="space-y-6">
              {/* Primary Match & Pipeline KPIs */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">
                    Matchs en attente validation
                  </div>
                  <div className="font-mono-tabular text-2xl font-extrabold text-[#F59E0B]">
                    {kpis.pendingProposals}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProposalStatusFilter('EN_ATTENTE');
                      setSection('PROPOSALS');
                    }}
                    className="text-[11px] font-bold text-[#F59E0B] underline cursor-pointer"
                  >
                    Ouvrir la file
                  </button>
                </div>

                <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">
                    Matchs publiés (Public)
                  </div>
                  <div className="font-mono-tabular text-2xl font-extrabold text-[#10B981]">
                    {kpis.publishedMatches}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                    {kpis.monitoredCompetitions} ligue(s) active(s)
                  </div>
                </div>

                <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">
                    Propositions détectées / refusées
                  </div>
                  <div className="font-mono-tabular text-2xl font-extrabold text-[#FFFFFF]">
                    {kpis.totalDetected}{' '}
                    <span className="text-sm text-[#F87171]">/ {kpis.refusedProposals}</span>
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                    {kpis.suspendedProposals} suspendu(s)
                  </div>
                </div>

                <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">
                    Alertes & Incidents actifs
                  </div>
                  <div
                    className={`font-mono-tabular text-2xl font-extrabold ${
                      kpis.activeAlertsCount > 0 ? 'text-[#D91B24]' : 'text-[#10B981]'
                    }`}
                  >
                    {kpis.activeAlertsCount}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                    Moteur recherche : {kpis.searchEngineActive ? 'ACTIF' : 'VEILLE'}
                  </div>
                </div>
              </div>

              {/* Financial & Platform KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-[#1E293B] bg-[#0D1526] p-4">
                  <div className="text-[11px] text-[#94A3B8]">Solde joueurs disponible</div>
                  <div className="font-mono-tabular text-lg font-extrabold text-[#FFFFFF] mt-1">
                    {formatFcfa(data.stats.totalUserAvailableFcfa)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#0D1526] p-4">
                  <div className="text-[11px] text-[#94A3B8]">Dépôts confirmés</div>
                  <div className="font-mono-tabular text-lg font-extrabold text-[#10B981] mt-1">
                    {formatFcfa(data.stats.totalDepositsFcfa)}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#F59E0B] mt-0.5">
                    {data.stats.pendingDeposits} en attente
                  </div>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#0D1526] p-4">
                  <div className="text-[11px] text-[#94A3B8]">Retraits effectués</div>
                  <div className="font-mono-tabular text-lg font-extrabold text-[#FFFFFF] mt-1">
                    {formatFcfa(data.stats.totalWithdrawalsFcfa)}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#F59E0B] mt-0.5">
                    {data.stats.pendingWithdrawals} en attente
                  </div>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#0D1526] p-4">
                  <div className="text-[11px] text-[#94A3B8]">Comptes / Coupons</div>
                  <div className="font-mono-tabular text-lg font-extrabold text-[#FFFFFF] mt-1">
                    {data.users.length} / {data.tickets.length}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#94A3B8] mt-0.5">
                    {data.stats.pendingCashouts ?? 0} Cash Out à traiter
                  </div>
                </div>
              </div>

              {/* SVG Analytics Charts */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <section className="xl:col-span-2 rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                        Flux de détection & validation (7 derniers jours)
                      </h2>
                      <p className="text-xs text-[#94A3B8]">
                        Détectés · Approuvés · Refusés dans la file humaine
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-mono-tabular">
                      <span className="text-[#94A3B8]">■ Détectés</span>
                      <span className="text-[#10B981]">■ Approuvés</span>
                      <span className="text-[#D91B24]">■ Refusés</span>
                    </div>
                  </div>

                  {chartDays.length === 0 ? (
                    <div className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-6 text-center text-xs text-[#94A3B8]">
                      Aucune proposition enregistrée sur les 7 derniers jours.
                    </div>
                  ) : (
                    <div className="w-full overflow-x-auto">
                      <svg
                        viewBox={`0 0 ${Math.max(420, chartDays.length * 70)} 170`}
                        className="w-full h-44"
                        role="img"
                        aria-label="Graphique activité des propositions sur 7 jours"
                      >
                        {chartDays.map((d, idx) => {
                          const x = 16 + idx * 66;
                          const hDet = Math.round((d.detected / maxDayVal) * 110);
                          const hApp = Math.round((d.approved / maxDayVal) * 110);
                          const hRef = Math.round((d.refused / maxDayVal) * 110);
                          return (
                            <g key={d.day}>
                              <rect
                                x={x}
                                y={130 - hDet}
                                width={14}
                                height={Math.max(2, hDet)}
                                rx={3}
                                fill="#475569"
                              />
                              <rect
                                x={x + 16}
                                y={130 - hApp}
                                width={14}
                                height={Math.max(2, hApp)}
                                rx={3}
                                fill="#10B981"
                              />
                              <rect
                                x={x + 32}
                                y={130 - hRef}
                                width={14}
                                height={Math.max(2, hRef)}
                                rx={3}
                                fill="#D91B24"
                              />
                              <text
                                x={x + 23}
                                y={150}
                                textAnchor="middle"
                                fill="#94A3B8"
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                {d.day.slice(5)}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-4">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Répartition par discipline
                  </h2>
                  {sportBreakdown.length === 0 ? (
                    <div className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-6 text-center text-xs text-[#94A3B8]">
                      Base vierge : aucune rencontre ni proposition.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {sportBreakdown.map((sp) => {
                        const pct = Math.round((sp.count / maxSportVal) * 100);
                        return (
                          <div key={sp.sport} className="space-y-1 text-xs">
                            <div className="flex items-center justify-between font-mono-tabular">
                              <span className="font-bold text-[#FFFFFF]">{sp.sport}</span>
                              <span className="text-[#94A3B8]">
                                {sp.published} publiés / {sp.count} total
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-[#080D1A] border border-[#1E293B] overflow-hidden">
                              <div
                                className="h-full bg-[#10B981]"
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[#1E293B] flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSection('PROPOSALS')}
                      className="px-3 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-xs font-bold text-[#FFFFFF] cursor-pointer"
                    >
                      Valider propositions
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurgeModalOpen(true)}
                      className="px-3 py-1.5 rounded-lg border border-[#D91B24] bg-[#2A0D10] text-xs font-bold text-[#FCA5A5] cursor-pointer"
                    >
                      Purger tous les matchs
                    </button>
                  </div>
                </section>
              </div>

              {/* Alerts & Decision Timeline */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Alertes système & conformité
                    </h2>
                    <button
                      type="button"
                      onClick={() => setSection('USERS_RBAC')}
                      className="text-xs font-bold text-[#94A3B8] hover:text-[#FFFFFF] underline cursor-pointer"
                    >
                      Tout inspecter
                    </button>
                  </div>
                  {(superSummary?.recentAlerts ?? []).length === 0 ? (
                    <div className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-4 text-xs text-[#94A3B8]">
                      Aucune alerte critique active.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {(superSummary?.recentAlerts ?? []).map((a) => (
                        <div
                          key={a.id}
                          className={`rounded-lg border p-3 text-xs space-y-1 ${
                            a.severity === 'CRITICAL'
                              ? 'border-[#D91B24] bg-[#2A0D10]'
                              : a.severity === 'WARNING'
                                ? 'border-[#F59E0B] bg-[#2B1B07]'
                                : 'border-[#1E293B] bg-[#080D1A]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-bold">
                            <span className="text-[#FFFFFF]">{a.title}</span>
                            <span className="font-mono-tabular text-[10px] text-[#94A3B8]">
                              {new Date(a.createdAt).toLocaleString('fr-FR')}
                            </span>
                          </div>
                          <div className="text-[#E2E8F0]">{a.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Historique des décisions matchs
                    </h2>
                    <span className="text-[11px] font-mono-tabular text-[#94A3B8]">
                      Traçabilité complète
                    </span>
                  </div>
                  {(superSummary?.decisionHistory ?? []).length === 0 ? (
                    <div className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-4 text-xs text-[#94A3B8]">
                      Aucune décision enregistrée pour le moment.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {(superSummary?.decisionHistory ?? []).slice(0, 12).map((h) => (
                        <div
                          key={h.id}
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 text-xs flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#FFFFFF]">
                              {h.action}{' '}
                              <span className="text-[#94A3B8] font-normal">
                                par {h.actorUsername}
                              </span>
                            </div>
                            {h.note && <div className="text-[#94A3B8] truncate">{h.note}</div>}
                          </div>
                          <div className="font-mono-tabular text-[10px] text-[#94A3B8] shrink-0">
                            {new Date(h.createdAt).toLocaleString('fr-FR')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* 2. PROPOSALS QUEUE */}
          {section === 'PROPOSALS' && (
            <div className="space-y-4">
              {/* Filter Bar */}
              <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'EN_ATTENTE', label: 'En attente' },
                        { id: 'APPROUVE', label: 'Approuvés' },
                        { id: 'REFUSE', label: 'Refusés' },
                        { id: 'SUSPENDU', label: 'Suspendus' },
                        { id: 'ALL', label: 'Tout voir' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setProposalStatusFilter(st.id);
                          void loadProposals(st.id, proposalSportFilter, proposalSearch);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                          proposalStatusFilter === st.id
                            ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                            : 'bg-[#080D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#FFFFFF]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncingSports}
                      onClick={() => {
                        setSyncingSports(true);
                        void runAdminAction(async () => {
                          await apiRequest('/api/admin/sports/sync', {
                            method: 'POST',
                            body: { maxPerLeague: 8 },
                          });
                        }, 'Détection des rencontres exécutée : les nouvelles propositions attendent validation.').finally(
                          () => setSyncingSports(false)
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-xs font-bold text-[#FFFFFF] cursor-pointer"
                    >
                      {syncingSports ? 'Détection...' : 'Détecter matchs'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurgeModalOpen(true)}
                      className="px-3 py-1.5 rounded-lg border border-[#D91B24] bg-[#2A0D10] hover:bg-[#450A0A] text-xs font-bold text-[#FCA5A5] cursor-pointer"
                    >
                      Purge totale
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div className="relative md:col-span-2">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" />
                    <input
                      type="text"
                      value={proposalSearch}
                      onChange={(e) => setProposalSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          void loadProposals(proposalStatusFilter, proposalSportFilter, proposalSearch);
                        }
                      }}
                      placeholder="Rechercher équipe, ligue, pays, source..."
                      className="w-full rounded-xl border border-[#1E293B] bg-[#080D1A] pl-9 pr-3 py-2 text-xs text-[#FFFFFF]"
                    />
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={proposalSportFilter}
                      onChange={(e) => {
                        setProposalSportFilter(e.target.value);
                        void loadProposals(proposalStatusFilter, e.target.value, proposalSearch);
                      }}
                      className="flex-1 rounded-xl border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs text-[#FFFFFF]"
                    >
                      {SPORT_FILTERS.map((sf) => (
                        <option key={sf.id} value={sf.id}>
                          {sf.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void loadProposals(proposalStatusFilter, proposalSportFilter, proposalSearch)
                      }
                      className="px-3 py-2 rounded-xl border border-[#334155] bg-[#1E293B] text-xs font-bold text-[#FFFFFF] cursor-pointer"
                    >
                      Filtrer
                    </button>
                  </div>
                </div>
              </div>

              {/* Batch Action Toolbar */}
              {selectedProposalIds.length > 0 && (
                <div className="rounded-xl border border-[#F59E0B] bg-[#2B1B07] p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-bold text-[#FDE68A] font-mono-tabular">
                    {selectedProposalIds.length} proposition(s) sélectionnée(s)
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={batchNote}
                      onChange={(e) => setBatchNote(e.target.value)}
                      placeholder="Note de décision groupée (optionnel)"
                      className="rounded-lg border border-[#92400E] bg-[#080D1A] px-2.5 py-1.5 text-xs text-[#FFFFFF]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBatchDecision('APPROVE')}
                      className="px-3 py-1.5 rounded-lg bg-[#10B981] text-[#080D1A] text-xs font-extrabold cursor-pointer"
                    >
                      Approuver lot
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBatchDecision('SUSPEND')}
                      className="px-3 py-1.5 rounded-lg bg-[#F59E0B] text-[#080D1A] text-xs font-extrabold cursor-pointer"
                    >
                      Suspendre lot
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBatchDecision('REJECT')}
                      className="px-3 py-1.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] text-xs font-extrabold cursor-pointer"
                    >
                      Refuser lot
                    </button>
                  </div>
                </div>
              )}

              {/* Proposals Table */}
              <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] overflow-hidden">
                {proposalsLoading ? (
                  <div className="p-8 text-center text-xs text-[#94A3B8]">
                    Chargement de la file de validation...
                  </div>
                ) : proposals.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <div className="font-display text-sm font-bold text-[#FFFFFF]">
                      Aucune proposition trouvée pour ce filtre
                    </div>
                    <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
                      Aucune rencontre ne sera publiée sur le site public tant qu’elle n’aura pas été détectée et approuvée manuellement ici.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#080D1A] border-b border-[#1E293B] text-[#94A3B8] uppercase text-[10px]">
                        <tr>
                          <th className="p-3 w-8">
                            <input
                              type="checkbox"
                              checked={
                                proposals.length > 0 &&
                                selectedProposalIds.length === proposals.length
                              }
                              onChange={(e) =>
                                setSelectedProposalIds(
                                  e.target.checked ? proposals.map((p) => p.id) : []
                                )
                              }
                            />
                          </th>
                          <th className="p-3">Rencontre & Compétition</th>
                          <th className="p-3">Coup d’envoi</th>
                          <th className="p-3">Source & Fiabilité</th>
                          <th className="p-3">Statut</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E293B]">
                        {proposals.map((p) => {
                          const st = getApprovalLabel(p.approvalStatus);
                          const checked = selectedProposalIds.includes(p.id);
                          return (
                            <tr key={p.id} className="hover:bg-[#0D1526]">
                              <td className="p-3 align-top">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setSelectedProposalIds((prev) =>
                                      e.target.checked
                                        ? [...prev, p.id]
                                        : prev.filter((id) => id !== p.id)
                                    )
                                  }
                                />
                              </td>
                              <td className="p-3 align-top space-y-1">
                                <div className="font-bold text-[#FFFFFF] text-sm">
                                  {p.homeTeam} vs {p.awayTeam}
                                </div>
                                <div className="text-[#94A3B8]">
                                  {p.sportType} · {p.competitionName}
                                  {p.country ? ` · ${p.country}` : ''}
                                </div>
                                <div className="font-mono-tabular text-[11px] text-[#64748B]">
                                  {(p.markets ?? []).length} marché(s) · {p.matchStatus}
                                </div>
                                {p.coherenceWarnings.length > 0 && (
                                  <div className="text-[11px] text-[#F59E0B] font-semibold">
                                    ⚠ {p.coherenceWarnings[0]}
                                  </div>
                                )}
                              </td>
                              <td className="p-3 align-top font-mono-tabular text-[#E2E8F0] whitespace-nowrap">
                                {new Date(p.kickoffAt).toLocaleString('fr-FR')}
                              </td>
                              <td className="p-3 align-top space-y-1">
                                <div className="text-[#E2E8F0] font-semibold">
                                  {p.sourceProvider}
                                </div>
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold ${getReliabilityBadge(
                                    p.reliabilityScore,
                                    p.reliabilityLabel
                                  )}`}
                                >
                                  {p.reliabilityScore}% · {p.reliabilityLabel}
                                </span>
                              </td>
                              <td className="p-3 align-top">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold ${st.classes}`}
                                >
                                  {st.label}
                                </span>
                              </td>
                              <td className="p-3 align-top text-right">
                                <div className="flex flex-wrap justify-end gap-1.5">
                                  {p.approvalStatus !== 'APPROUVE' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runAdminAction(
                                          () =>
                                            apiRequest(`/api/admin/proposals/${p.id}/approve`, {
                                              method: 'POST',
                                              body: {},
                                            }),
                                          `${p.homeTeam} vs ${p.awayTeam} approuvé et publié !`
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#080D1A] font-extrabold cursor-pointer"
                                    >
                                      Approuver
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openInspectProposal(p)}
                                    className="px-2.5 py-1 rounded-lg border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] font-bold cursor-pointer"
                                  >
                                    Inspecter
                                  </button>
                                  {p.approvalStatus !== 'REFUSE' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runAdminAction(
                                          () =>
                                            apiRequest(`/api/admin/proposals/${p.id}/reject`, {
                                              method: 'POST',
                                              body: { note: 'Refus manuel Super Admin' },
                                            }),
                                          'Proposition refusée.'
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] font-bold cursor-pointer"
                                    >
                                      Refuser
                                    </button>
                                  )}
                                  {p.approvalStatus !== 'SUSPENDU' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runAdminAction(
                                          () =>
                                            apiRequest(`/api/admin/proposals/${p.id}/suspend`, {
                                              method: 'POST',
                                              body: { note: 'Suspension manuelle' },
                                            }),
                                          'Proposition suspendue.'
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-lg border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] font-bold cursor-pointer"
                                    >
                                      Suspendre
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAdminAction(
                                        () =>
                                          apiRequest(`/api/admin/proposals/${p.id}`, {
                                            method: 'DELETE',
                                          }),
                                        'Proposition supprimée.'
                                      )
                                    }
                                    className="p-1.5 rounded-lg border border-[#334155] bg-[#080D1A] hover:border-[#D91B24] text-[#94A3B8] hover:text-[#F87171] cursor-pointer"
                                    title="Supprimer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. PUBLISHED MATCHES & MARKETS */}
          {section === 'PUBLISHED_MATCHES' && (
            <div className="space-y-5">
              {/* Top Controls */}
              <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `Tous (${data.matches.length})` },
                      { id: 'APPROUVE', label: 'Approuvés' },
                      { id: 'LIVE', label: 'En Direct' },
                      { id: 'SUSPENDU', label: 'Suspendus' },
                      { id: 'FINISHED', label: 'Terminés' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMatchFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                        matchFilter === f.id
                          ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                          : 'bg-[#080D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#FFFFFF]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={matchSearch}
                    onChange={(e) => setMatchSearch(e.target.value)}
                    placeholder="Filtrer équipe / ligue..."
                    className="rounded-xl border border-[#1E293B] bg-[#080D1A] px-3 py-1.5 text-xs text-[#FFFFFF]"
                  />
                  <button
                    type="button"
                    disabled={settlingSports}
                    onClick={() => {
                      setSettlingSports(true);
                      void runAdminAction(async () => {
                        await apiRequest('/api/admin/sports/settle-all', { method: 'POST' });
                      }, 'Vérification et règlement automatique des coupons exécutés.').finally(
                        () => setSettlingSports(false)
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#10B981] bg-[#0B291E] text-[#10B981] text-xs font-bold cursor-pointer"
                  >
                    {settlingSports ? 'Règlement...' : 'Régler coupons terminés'}
                  </button>
                </div>
              </div>

              {/* Match Cards List */}
              {filteredMatches.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-8 text-center space-y-2">
                  <div className="font-display text-sm font-bold text-[#FFFFFF]">
                    Aucun match dans cette vue
                  </div>
                  <p className="text-xs text-[#94A3B8]">
                    Approuvez une proposition depuis « File Propositions » ou créez une rencontre manuelle pour l’afficher ici.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredMatches.map((m) => {
                    const appr = getApprovalLabel(m.approvalStatus ?? 'APPROUVE');
                    const isSuspended =
                      m.approvalStatus === 'SUSPENDU' || m.status === 'SUSPENDED';
                    return (
                      <div
                        key={m.id}
                        className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold ${appr.classes}`}
                              >
                                {appr.label}
                              </span>
                              <span className="font-mono-tabular text-[#94A3B8]">
                                {m.sportType} · {m.competitionName} ·{' '}
                                {new Date(m.kickoffAt).toLocaleString('fr-FR')}
                              </span>
                              {m.marketLocked && (
                                <span className="px-2 py-0.5 rounded border border-[#D91B24] bg-[#2A0D10] text-[#FCA5A5] text-[10px] font-bold">
                                  CADENAS URGENCE
                                </span>
                              )}
                              {m.maxStakeFcfa && (
                                <span className="px-2 py-0.5 rounded border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] text-[10px] font-mono-tabular font-bold">
                                  MAX {formatFcfa(m.maxStakeFcfa)}
                                </span>
                              )}
                            </div>
                            <div className="font-display text-base font-extrabold text-[#FFFFFF]">
                              {m.homeTeam}{' '}
                              <span className="font-mono-tabular text-[#F59E0B] mx-1">
                                {m.homeScore !== null && m.awayScore !== null
                                  ? `${m.homeScore} - ${m.awayScore}`
                                  : 'vs'}
                              </span>{' '}
                              {m.awayTeam}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                              Statut match : <strong className="text-[#FFFFFF]">{m.status}</strong> ·{' '}
                              {(m.markets ?? []).length} cotes ·{' '}
                              {(m.disabledMarkets ?? []).length} catégorie(s) désactivée(s) · Mode{' '}
                              {m.controlMode ?? 'AUTO'}
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => openMarketControlDrawer(m)}
                              className="px-3 py-1.5 rounded-lg bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Sliders className="w-3.5 h-3.5" />
                              <span>Cotes & Marchés</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openLiveEditDrawer(m)}
                              className="px-3 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] text-xs font-bold cursor-pointer"
                            >
                              Live / Score
                            </button>
                            <button
                              type="button"
                              onClick={() => openSettlementDrawer(m)}
                              className="px-3 py-1.5 rounded-lg border border-[#10B981] bg-[#0B291E] text-[#10B981] text-xs font-bold cursor-pointer"
                            >
                              Régler
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runAdminAction(
                                  () =>
                                    apiRequest(`/api/admin/matches/${m.id}/emergency-lock`, {
                                      method: 'POST',
                                      body: { locked: !m.marketLocked },
                                    }),
                                  m.marketLocked
                                    ? 'Marchés déverrouillés.'
                                    : 'Cadenas d’urgence activé.'
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-[#334155] bg-[#080D1A] text-xs font-bold text-[#F59E0B] cursor-pointer"
                            >
                              {m.marketLocked ? 'Déverrouiller' : 'Verrou urgence'}
                            </button>
                            {isSuspended ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/matches/${m.id}/reactivate`, {
                                        method: 'POST',
                                        body: { note: 'Réactivation Super Admin' },
                                      }),
                                    'Rencontre réactivée sur le site public.'
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-[#10B981] text-[#080D1A] text-xs font-extrabold cursor-pointer"
                              >
                                Réactiver
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/matches/${m.id}/suspend`, {
                                        method: 'POST',
                                        body: {
                                          reason:
                                            matchActionReason[m.id] ||
                                            'Suspension administrative',
                                        },
                                      }),
                                    'Rencontre retirée du public (SUSPENDU).'
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] text-xs font-bold cursor-pointer"
                              >
                                Suspendre
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void runAdminAction(
                                  () =>
                                    apiRequest(`/api/admin/matches/${m.id}`, {
                                      method: 'DELETE',
                                    }),
                                  'Match supprimé.'
                                )
                              }
                              className="p-1.5 rounded-lg border border-[#334155] bg-[#080D1A] hover:border-[#D91B24] text-[#94A3B8] hover:text-[#F87171] cursor-pointer"
                              title="Supprimer match"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Competitions & Virtual Generator */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Championnats & Ligues surveillés
                    </h2>
                    <span className="text-[11px] font-mono-tabular text-[#94A3B8]">
                      {data.competitions.filter((c) => c.enabled).length} / {data.competitions.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                    {data.competitions.map((c) => (
                      <label
                        key={c.id}
                        className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[#FFFFFF] truncate">{c.name}</div>
                          <div className="text-[10px] text-[#94A3B8]">
                            {c.sportType} · {c.country}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={c.enabled}
                          onChange={(e) =>
                            void runAdminAction(
                              () =>
                                apiRequest(`/api/admin/competitions/${c.id}`, {
                                  method: 'PATCH',
                                  body: { enabled: e.target.checked },
                                }),
                              `Ligue ${c.name} ${e.target.checked ? 'activée' : 'désactivée'}.`
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Générateur Virtuel (File d’attente uniquement)
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Les matchs virtuels générés passent obligatoirement dans la file « En attente » avant toute publication publique.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={virtualGenCount}
                      onChange={(e) => setVirtualGenCount(e.target.value)}
                      className="w-24 rounded-xl border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs font-mono-tabular text-[#FFFFFF]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void runAdminAction(
                          () =>
                            apiRequest('/api/admin/virtual/generate', {
                              method: 'POST',
                              body: { count: Math.max(1, Number(virtualGenCount) || 4) },
                            }),
                          'Propositions virtuelles ajoutées dans la file de validation.'
                        )
                      }
                      className="px-4 py-2 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-bold cursor-pointer"
                    >
                      Proposer matchs virtuels
                    </button>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* 4. AI CONTROL & HEALTH */}
          {section === 'AI_CONTROL' && (
            <div className="space-y-6">
              {/* Gemini Live Search to Proposal Queue */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Recherche Temps Réel Gemini (Vers File d’attente)
                    </h2>
                    <p className="text-xs text-[#94A3B8]">
                      Détecte les vraies rencontres du jour et les soumet à validation humaine sans publication automatique.
                    </p>
                  </div>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setGeminiSearching(true);
                    setError(null);
                    void apiRequest<{
                      message: string;
                      added: number;
                      updated: number;
                      unavailable: boolean;
                      sources: Array<{ title: string; uri: string }>;
                    }>('/api/admin/matches/gemini-search', {
                      method: 'POST',
                      body: { queryHint: geminiQueryHint.trim() || undefined },
                    })
                      .then(async (res) => {
                        setGeminiSearchResult(res);
                        setMessage(res.message);
                        await Promise.all([loadProposals(), loadSuperSummaryAndAlerts()]);
                      })
                      .catch((err) => {
                        setError(
                          err instanceof Error ? err.message : 'Erreur recherche temps réel.'
                        );
                      })
                      .finally(() => setGeminiSearching(false));
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="text"
                    value={geminiQueryHint}
                    onChange={(e) => setGeminiQueryHint(e.target.value)}
                    placeholder="Ex : Ligue des Champions aujourd'hui, CAN, NBA..."
                    className="flex-1 rounded-xl border border-[#1E293B] bg-[#080D1A] px-3.5 py-2.5 text-xs text-[#FFFFFF]"
                  />
                  <button
                    type="submit"
                    disabled={geminiSearching}
                    className="px-4 py-2.5 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-bold cursor-pointer shrink-0"
                  >
                    {geminiSearching ? 'Recherche en cours...' : 'Lancer la recherche'}
                  </button>
                </form>
                {geminiSearchResult && (
                  <div className="rounded-xl border border-[#1E293B] bg-[#080D1A] p-3 text-xs space-y-2">
                    <div className="font-bold text-[#FFFFFF]">{geminiSearchResult.message}</div>
                    {geminiSearchResult.sources.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {geminiSearchResult.sources.map((s, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {s.title}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              <AdminAiAgentPanel
                theme={COCKPIT_THEME}
                onDashboardRefresh={() => void refreshAll()}
              />
              <AdminSystemHealthPanel theme={COCKPIT_THEME} />
            </div>
          )}

          {/* 5. USERS, RBAC & SECURITY */}
          {section === 'USERS_RBAC' && (
            <div className="space-y-6">
              {/* Risk Alerts */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Alertes Risque & Anti-Fraude ({riskAlerts.filter((a) => !a.resolved).length} actives)
                  </h2>
                </div>
                {riskAlerts.length === 0 ? (
                  <div className="text-xs text-[#94A3B8]">Aucune alerte enregistrée.</div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto">
                    {riskAlerts.map((ra) => (
                      <div
                        key={ra.id}
                        className={`rounded-xl border p-3 text-xs flex items-start justify-between gap-2 ${
                          ra.resolved
                            ? 'border-[#1E293B] bg-[#080D1A] opacity-70'
                            : 'border-[#D91B24] bg-[#2A0D10]'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="font-bold text-[#FFFFFF]">
                            {ra.username} · {ra.severity}
                          </div>
                          <div className="text-[#E2E8F0]">{ra.reason}</div>
                        </div>
                        {!ra.resolved && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                () =>
                                  apiRequest(`/api/admin/risk-alerts/${ra.id}/resolve`, {
                                    method: 'PATCH',
                                  }),
                                'Alerte risque clôturée.'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold shrink-0 cursor-pointer"
                          >
                            Résoudre
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Users Table + RBAC */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Comptes Utilisateurs & Permissions RBAC ({filteredUsers.length})
                  </h2>
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Rechercher pseudo, email, rôle..."
                    className="rounded-xl border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs text-[#FFFFFF] min-w-[220px]"
                  />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#080D1A] border-b border-[#1E293B] text-[#94A3B8] text-[10px] uppercase">
                      <tr>
                        <th className="p-3">Compte</th>
                        <th className="p-3">Solde / Bonus</th>
                        <th className="p-3">KYC / Statut</th>
                        <th className="p-3">Rôle & RBAC</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]">
                      {filteredUsers.map((u) => (
                        <tr key={u.id} className="hover:bg-[#0D1526]">
                          <td className="p-3 align-top">
                            <div className="font-bold text-[#FFFFFF]">{u.username}</div>
                            <div className="text-[#94A3B8]">{u.email}</div>
                            <div className="font-mono-tabular text-[11px] text-[#64748B]">
                              {u.phone || 'Sans téléphone'}
                            </div>
                          </td>
                          <td className="p-3 align-top font-mono-tabular">
                            <div className="font-bold text-[#10B981]">
                              {formatFcfa(u.availableFcfa)}
                            </div>
                            <div className="text-[11px] text-[#94A3B8]">
                              Bonus : {formatFcfa(u.bonusFcfa)}
                            </div>
                          </td>
                          <td className="p-3 align-top space-y-1">
                            <div className="font-mono-tabular text-[11px] text-[#FFFFFF]">
                              KYC : {u.kycStatus}
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#94A3B8]">
                              {u.suspended ? 'SUSPENDU' : u.accountStatus}
                              {u.flaggedSuspicious ? ' · SIGNALÉ' : ''}
                            </div>
                            {u.kycDocumentImage && (
                              <button
                                type="button"
                                onClick={() =>
                                  setKycPreview({
                                    username: u.username,
                                    ref: u.kycDocumentRef || 'Pièce KYC',
                                    image: u.kycDocumentImage!,
                                  })
                                }
                                className="text-[11px] text-[#F59E0B] underline cursor-pointer"
                              >
                                Voir pièce KYC
                              </button>
                            )}
                          </td>
                          <td className="p-3 align-top font-mono-tabular space-y-1">
                            <div className="font-bold text-[#FFFFFF]">
                              {u.role.toUpperCase()}
                            </div>
                            {(u.role === 'admin' || u.role === 'developer') && (
                              <div className="text-[11px] text-[#10B981]">
                                {getRbacLabel(u.adminRole)}
                              </div>
                            )}
                          </td>
                          <td className="p-3 align-top text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {u.kycStatus === 'EN_ATTENTE' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAdminAction(
                                        () =>
                                          apiRequest(`/api/admin/users/${u.id}/kyc`, {
                                            method: 'POST',
                                            body: { status: 'VERIFIE' },
                                          }),
                                        `KYC de ${u.username} validé.`
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg bg-[#10B981] text-[#080D1A] font-bold cursor-pointer"
                                  >
                                    KYC OK
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAdminAction(
                                        () =>
                                          apiRequest(`/api/admin/users/${u.id}/kyc`, {
                                            method: 'POST',
                                            body: { status: 'REJETE' },
                                          }),
                                        `KYC de ${u.username} refusé.`
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                                  >
                                    KYC Rejet
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/users/${u.id}/suspend`, {
                                        method: 'POST',
                                        body: {
                                          suspended: !u.suspended,
                                          reason: u.suspended
                                            ? 'Réactivation Super Admin'
                                            : 'Suspension de sécurité',
                                        },
                                      }),
                                    u.suspended
                                      ? `Compte ${u.username} réactivé.`
                                      : `Compte ${u.username} suspendu.`
                                  )
                                }
                                className="px-2 py-1 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
                              >
                                {u.suspended ? 'Réactiver' : 'Suspendre'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRoleTarget(u);
                                  setRoleChoice(u.role);
                                  setRolePasscode('');
                                  setRolePin('');
                                  setRoleConfirm(false);
                                }}
                                className="px-2 py-1 rounded-lg border border-[#334155] bg-[#080D1A] text-[#E2E8F0] font-bold cursor-pointer"
                              >
                                Rôle
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRbacTarget(u);
                                  setRbacChoice(u.adminRole ?? 'ADMIN_MATCHS');
                                  setRbacPin('');
                                  setRbacConfirm(false);
                                }}
                                className="px-2 py-1 rounded-lg border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] font-bold cursor-pointer"
                              >
                                RBAC
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Audit & Decision Log */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Journaux d’Audit & Décisions Immuables
                  </h2>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSecurityLogTab('DECISIONS')}
                      className={`px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                        securityLogTab === 'DECISIONS'
                          ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                          : 'bg-[#080D1A] border-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      Décisions Matchs
                    </button>
                    <button
                      type="button"
                      onClick={() => setSecurityLogTab('AUDIT')}
                      className={`px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                        securityLogTab === 'AUDIT'
                          ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                          : 'bg-[#080D1A] border-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      Audit Système ({data.auditLogs.length})
                    </button>
                  </div>
                </div>

                {securityLogTab === 'DECISIONS' ? (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {(superSummary?.decisionHistory ?? []).map((d) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <strong className="text-[#FFFFFF]">{d.action}</strong> ·{' '}
                          <span className="text-[#94A3B8]">{d.actorUsername}</span>
                          {d.note && <span className="text-[#E2E8F0]"> — {d.note}</span>}
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                          {new Date(d.createdAt).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {data.auditLogs.slice(0, 60).map((log) => (
                      <div
                        key={log.id}
                        className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <strong className="text-[#FFFFFF]">{log.action}</strong> ·{' '}
                          <span className="text-[#94A3B8]">
                            {log.actorUsername || log.actorUserId} ({log.targetType}:{log.targetId})
                          </span>
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                          {new Date(log.createdAt).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 6. FINANCES & MOBILE MONEY */}
          {section === 'FINANCES' && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'DEPOSITS', label: `Dépôts (${data.stats.pendingDeposits})` },
                    { id: 'WITHDRAWALS', label: `Retraits (${data.stats.pendingWithdrawals})` },
                    { id: 'REFERRALS_PROMOS', label: 'Parrainage & Bonus' },
                    { id: 'LIMITS_OPERATORS', label: 'Limites & Opérateurs' },
                  ] as const
                ).map((ft) => (
                  <button
                    key={ft.id}
                    type="button"
                    onClick={() => setFinanceSubTab(ft.id)}
                    className={`px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                      financeSubTab === ft.id
                        ? 'bg-[#D91B24] border-[#D91B24] text-[#FFFFFF]'
                        : 'bg-[#0F172A] border-[#1E293B] text-[#94A3B8] hover:text-[#FFFFFF]'
                    }`}
                  >
                    {ft.label}
                  </button>
                ))}
              </div>

              {financeSubTab === 'DEPOSITS' && (
                <div className="space-y-3">
                  {data.deposits.map((dep) => {
                    const pending =
                      dep.status === 'EN_ATTENTE' || dep.status === 'EN_ATTENTE_VALIDATION';
                    return (
                      <div
                        key={dep.id}
                        className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-[#FFFFFF]">
                              {dep.username} ·{' '}
                              <span className="font-mono-tabular text-[#10B981]">
                                {formatFcfa(dep.amountFcfa)}
                              </span>
                            </div>
                            <div className="font-mono-tabular text-[#94A3B8]">
                              {dep.operator} ({dep.phoneNumber}) · Réf {dep.reference}
                              {dep.userTxRef ? ` · ID Tx joueur : ${dep.userTxRef}` : ''}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded border font-mono-tabular font-bold ${
                              dep.status === 'CONFIRME'
                                ? 'border-[#10B981] bg-[#0B291E] text-[#10B981]'
                                : dep.status === 'ECHOUE'
                                  ? 'border-[#D91B24] bg-[#2A0D10] text-[#F87171]'
                                  : 'border-[#F59E0B] bg-[#2B1B07] text-[#F59E0B]'
                            }`}
                          >
                            {dep.status}
                          </span>
                        </div>

                        {dep.proofImageData && (
                          <button
                            type="button"
                            onClick={() => setProofPreviewUrl(dep.proofImageData)}
                            className="inline-flex items-center gap-1 text-[#F59E0B] font-bold underline cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspecter la preuve de dépôt</span>
                          </button>
                        )}

                        {pending && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={txRefMap[dep.id] ?? dep.userTxRef ?? ''}
                              onChange={(e) =>
                                setTxRefMap((m) => ({ ...m, [dep.id]: e.target.value }))
                              }
                              placeholder="Référence opérateur réelle (obligatoire)"
                              className="flex-1 min-w-[200px] rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs text-[#FFFFFF]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void runAdminAction(
                                  () =>
                                    apiRequest(`/api/admin/deposits/${dep.id}/reconcile`, {
                                      method: 'POST',
                                      body: {
                                        action: 'CONFIRM',
                                        providerTxId: txRefMap[dep.id] ?? dep.userTxRef ?? '',
                                      },
                                    }),
                                  `Dépôt ${dep.reference} confirmé et crédité.`
                                )
                              }
                              className="px-3.5 py-2 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
                            >
                              Confirmer & Créditer
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runAdminAction(
                                  () =>
                                    apiRequest(`/api/admin/deposits/${dep.id}/reconcile`, {
                                      method: 'POST',
                                      body: {
                                        action: 'FAIL',
                                        adminNote: rejectionMap[dep.id] || 'Paiement non reçu',
                                      },
                                    }),
                                  `Dépôt ${dep.reference} refusé.`
                                )
                              }
                              className="px-3.5 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                            >
                              Refuser
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {financeSubTab === 'WITHDRAWALS' && (
                <div className="space-y-3">
                  {data.withdrawals.map((w) => {
                    const badge = getWithdrawalStatusBadge(w.status);
                    const open =
                      w.status === 'EN_ATTENTE' ||
                      w.status === 'EN_COURS_VERIFICATION' ||
                      w.status === 'VALIDE';
                    return (
                      <div
                        key={w.id}
                        className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-[#FFFFFF]">
                              {w.username} ({w.firstName} {w.lastName}) ·{' '}
                              <span className="font-mono-tabular text-[#F59E0B]">
                                {formatFcfa(w.amountFcfa)}
                              </span>
                            </div>
                            <div className="font-mono-tabular text-[#94A3B8]">
                              {w.operator} · {w.phoneNumber} · Réf {w.reference}
                            </div>
                          </div>
                          <span className={`px-2.5 py-1 rounded border font-bold ${badge.classes}`}>
                            {badge.label}
                          </span>
                        </div>

                        {open && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={txRefMap[w.id] ?? ''}
                                onChange={(e) =>
                                  setTxRefMap((m) => ({ ...m, [w.id]: e.target.value }))
                                }
                                placeholder="Réf. transaction opérateur"
                                className="flex-1 rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs text-[#FFFFFF]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/withdrawals/${w.id}/status`, {
                                        method: 'POST',
                                        body: {
                                          status: 'RETRAIT_EFFECTUE',
                                          providerTxId: txRefMap[w.id] ?? '',
                                        },
                                      }),
                                    `Retrait ${w.reference} marqué payé.`
                                  )
                                }
                                className="px-3 py-2 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer shrink-0"
                              >
                                Payer
                              </button>
                            </div>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={rejectionMap[w.id] ?? ''}
                                onChange={(e) =>
                                  setRejectionMap((m) => ({ ...m, [w.id]: e.target.value }))
                                }
                                placeholder="Motif de refus"
                                className="flex-1 rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-xs text-[#FFFFFF]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/withdrawals/${w.id}/status`, {
                                        method: 'POST',
                                        body: {
                                          status: 'REFUSE',
                                          rejectionReason: rejectionMap[w.id] ?? '',
                                        },
                                      }),
                                    `Retrait ${w.reference} refusé et remboursé.`
                                  )
                                }
                                className="px-3 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer shrink-0"
                              >
                                Refuser
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {financeSubTab === 'REFERRALS_PROMOS' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAdminAction(async () => {
                          await apiRequest('/api/admin/promo-codes', {
                            method: 'POST',
                            body: {
                              code: newPromo.code,
                              rewardFcfa: Number(newPromo.rewardFcfa || 50),
                              maxUses: newPromo.maxUses ? Number(newPromo.maxUses) : null,
                              description: newPromo.description,
                            },
                          });
                          setNewPromo({ code: '', rewardFcfa: '50', maxUses: '', description: '' });
                        }, 'Code promo créé.');
                      }}
                      className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs"
                    >
                      <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                        Créer un code promotionnel officiel
                      </h3>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          required
                          value={newPromo.code}
                          onChange={(e) => setNewPromo((p) => ({ ...p, code: e.target.value }))}
                          placeholder="CODE2026"
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                        />
                        <input
                          type="number"
                          value={newPromo.rewardFcfa}
                          onChange={(e) =>
                            setNewPromo((p) => ({ ...p, rewardFcfa: e.target.value }))
                          }
                          placeholder="Bonus FCFA"
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                        />
                        <input
                          type="number"
                          value={newPromo.maxUses}
                          onChange={(e) => setNewPromo((p) => ({ ...p, maxUses: e.target.value }))}
                          placeholder="Max utilisations"
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                      >
                        Créer code promo
                      </button>
                    </form>

                    <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                          Filtrer bénéficiaires & parrainages
                        </h3>
                        <input
                          type="text"
                          value={promoSearch}
                          onChange={(e) => setPromoSearch(e.target.value)}
                          placeholder="Pseudo, code promo, email..."
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-1.5 text-[#FFFFFF]"
                        />
                      </div>
                      <div className="max-h-40 overflow-y-auto space-y-1.5">
                        {(data.promoCodes ?? []).map((pc) => (
                          <div
                            key={pc.id}
                            className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="font-mono-tabular font-bold text-[#FFFFFF]">
                              {pc.code} · {formatFcfa(pc.rewardFcfa)} ({pc.usesCount} uses)
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void runAdminAction(
                                  () =>
                                    apiRequest(`/api/admin/promo-codes/${pc.id}`, {
                                      method: 'PATCH',
                                      body: { active: !pc.active },
                                    }),
                                  `Code ${pc.code} mis à jour.`
                                )
                              }
                              className="px-2 py-0.5 rounded border border-[#334155] bg-[#1E293B] text-[11px] font-bold cursor-pointer"
                            >
                              {pc.active ? 'Désactiver' : 'Activer'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Beneficiaries & Bonus Withdrawals */}
                  <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
                    <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Bénéficiaires Bonus & Paiements Individuels ({filteredBeneficiaries.length})
                    </h3>
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {filteredBeneficiaries.map((b) => (
                        <div
                          key={b.userId}
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-3 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold text-[#FFFFFF]">
                              {b.username} ({b.promoCode})
                            </div>
                            <div className="font-mono-tabular text-[#94A3B8]">
                              Dispo : {formatFcfa(b.availableBonusFcfa)} · Payé :{' '}
                              {formatFcfa(b.paidBonusFcfa)} · {b.validatedReferrals}/
                              {b.totalReferrals} parrainages
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {b.pendingReferrals > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/bonus-payouts/${b.userId}/action`, {
                                        method: 'POST',
                                        body: { action: 'VALIDATE_PENDING' },
                                      }),
                                    `Bonus validé pour ${b.username}.`
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#10B981] text-[#080D1A] font-bold cursor-pointer"
                              >
                                Valider ({b.pendingReferrals})
                              </button>
                            )}
                            {b.availableBonusFcfa > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayoutModal({ beneficiary: b, action: 'CONFIRM_PAID' });
                                  setPayoutPhone(b.phone || '');
                                  setPayoutAmount(String(b.availableBonusFcfa));
                                  setPayoutTxRef('');
                                  setPayoutReason('');
                                  setPayoutDoubleConfirm(false);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                              >
                                Payer Bonus
                              </button>
                            )}
                            {b.latestPayoutReference && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReceiptModal({
                                    title: 'Reçu paiement bonus',
                                    beneficiaryName: b.username,
                                    userId: b.userId,
                                    reference: b.latestPayoutReference!,
                                    providerTxId: b.latestProviderTxId,
                                    operator: b.latestOperator,
                                    phoneNumber: b.latestPhoneNumber,
                                    amountFcfa: b.latestPayoutAmountFcfa,
                                    status: b.payoutStatus,
                                    processedAt: b.latestProcessedAt,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
                              >
                                Reçu
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {filteredReferrals.length > 0 && (
                    <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-2 text-xs">
                      <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                        Parrainages enregistrés ({filteredReferrals.length})
                      </h3>
                      <div className="space-y-1.5 max-h-56 overflow-y-auto">
                        {filteredReferrals.map((r) => (
                          <div
                            key={r.id}
                            className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <strong>{r.referrerUsername}</strong> → {r.referredUsername} (
                              {r.promoCode}) ·{' '}
                              <span className="font-mono-tabular">{r.status}</span>
                            </div>
                            {(r.status === 'EN_ATTENTE' || r.status === 'EMAIL_VERIFIE') && (
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runAdminAction(
                                      () =>
                                        apiRequest(`/api/admin/referrals/${r.id}/decide`, {
                                          method: 'POST',
                                          body: { action: 'VALIDATE' },
                                        }),
                                      'Parrainage validé.'
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#10B981] text-[#080D1A] font-bold cursor-pointer"
                                >
                                  Valider
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRefRejectTarget(r);
                                    setRefRejectReason('');
                                  }}
                                  className="px-2 py-1 rounded bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                                >
                                  Refuser
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(data.bonusWithdrawals ?? []).length > 0 && (
                    <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-2 text-xs">
                      <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                        Demandes de retrait Bonus ({data.bonusWithdrawals?.length ?? 0})
                      </h3>
                      {(data.bonusWithdrawals ?? []).map((bw) => (
                        <div
                          key={bw.id}
                          className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <strong>{bw.username}</strong> · {formatFcfa(bw.amountFcfa)} ·{' '}
                            {bw.operator} ({bw.phoneNumber}) · {bw.status}
                          </div>
                          {(bw.status === 'EN_ATTENTE' || bw.status === 'PRET_PAIEMENT') && (
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                value={txRefMap[bw.id] ?? ''}
                                onChange={(e) =>
                                  setTxRefMap((m) => ({ ...m, [bw.id]: e.target.value }))
                                }
                                placeholder="Réf. Tx"
                                className="rounded border border-[#1E293B] bg-[#0F172A] px-2 py-1 text-[#FFFFFF]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void runAdminAction(
                                    () =>
                                      apiRequest(`/api/admin/bonus-withdrawals/${bw.id}/decide`, {
                                        method: 'POST',
                                        body: {
                                          status: 'PAYE',
                                          providerTxId: txRefMap[bw.id] || '',
                                          confirmPayout: true,
                                        },
                                      }),
                                    'Retrait bonus payé.'
                                  )
                                }
                                className="px-2.5 py-1 rounded bg-[#10B981] text-[#080D1A] font-bold cursor-pointer"
                              >
                                Payer
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {financeSubTab === 'LIMITS_OPERATORS' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runAdminAction(async () => {
                        const res = await apiRequest<{ config: FinancialConfig }>(
                          '/api/admin/config',
                          { method: 'PATCH', body: limitsForm }
                        );
                        onConfigUpdated(res.config);
                      }, 'Paramètres financiers & réglementaires mis à jour.');
                    }}
                    className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs"
                  >
                    <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Limites financières & Conformité réglementaire
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Mise min (FCFA)</span>
                        <input
                          type="number"
                          value={limitsForm.minBetFcfa}
                          onChange={(e) =>
                            setLimitsForm((f) => ({ ...f, minBetFcfa: Number(e.target.value) }))
                          }
                          className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Dépôt min (FCFA)</span>
                        <input
                          type="number"
                          value={limitsForm.minDepositFcfa}
                          onChange={(e) =>
                            setLimitsForm((f) => ({
                              ...f,
                              minDepositFcfa: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Retrait min (FCFA)</span>
                        <input
                          type="number"
                          value={limitsForm.minWithdrawalFcfa}
                          onChange={(e) =>
                            setLimitsForm((f) => ({
                              ...f,
                              minWithdrawalFcfa: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Retrait max (FCFA)</span>
                        <input
                          type="number"
                          value={limitsForm.maxWithdrawalFcfa}
                          onChange={(e) =>
                            setLimitsForm((f) => ({
                              ...f,
                              maxWithdrawalFcfa: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
                        />
                      </label>
                      <label className="space-y-1 col-span-2">
                        <span className="text-[#94A3B8]">Numéro d’agrément / Licence</span>
                        <input
                          type="text"
                          value={limitsForm.regulatoryLicense}
                          onChange={(e) =>
                            setLimitsForm((f) => ({ ...f, regulatoryLicense: e.target.value }))
                          }
                          className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                        />
                      </label>
                      <label className="flex items-center gap-2 col-span-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(limitsForm.regulatoryValidated)}
                          onChange={(e) =>
                            setLimitsForm((f) => ({
                              ...f,
                              regulatoryValidated: e.target.checked,
                            }))
                          }
                        />
                        <span>Validation réglementaire active (mises & retraits réels)</span>
                      </label>
                      <label className="flex items-center gap-2 col-span-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(limitsForm.cashoutEnabled)}
                          onChange={(e) =>
                            setLimitsForm((f) => ({ ...f, cashoutEnabled: e.target.checked }))
                          }
                        />
                        <span>Cash Out activé sur la plateforme</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                    >
                      Enregistrer la configuration
                    </button>
                  </form>

                  <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
                    <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                      Opérateurs Mobile Money
                    </h3>
                    {data.operators.map((op) => (
                      <div
                        key={op.id}
                        className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#FFFFFF]">{op.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                () =>
                                  apiRequest(`/api/admin/operators/${op.id}`, {
                                    method: 'PATCH',
                                    body: { enabled: !op.enabled },
                                  }),
                                `Opérateur ${op.name} ${!op.enabled ? 'activé' : 'désactivé'}.`
                              )
                            }
                            className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                              op.enabled
                                ? 'bg-[#10B981] text-[#080D1A]'
                                : 'bg-[#1E293B] text-[#94A3B8]'
                            }`}
                          >
                            {op.enabled ? 'Actif' : 'Désactivé'}
                          </button>
                        </div>
                        <div className="font-mono-tabular text-[#94A3B8]">
                          USSD : {op.ussdCode}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 7. COUPONS & TICKETS */}
          {section === 'COUPONS_TICKETS' && (
            <div className="space-y-6">
              {/* Pending Cash Out Requests */}
              {(data.cashoutRequests ?? []).filter((c) => c.status === 'PENDING').length > 0 && (
                <section className="rounded-xl border border-[#F59E0B] bg-[#2B1B07] p-4 space-y-3 text-xs">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Demandes de Cash Out en attente
                  </h2>
                  {(data.cashoutRequests ?? [])
                    .filter((c) => c.status === 'PENDING')
                    .map((co) => (
                      <div
                        key={co.id}
                        className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-[#FFFFFF]">
                            {co.username} · Ticket {co.ticketId} · Offre{' '}
                            <span className="font-mono-tabular text-[#10B981]">
                              {formatFcfa(co.offeredAmountFcfa)}
                            </span>
                          </div>
                          <div className="font-mono-tabular text-[#94A3B8]">
                            Mise : {formatFcfa(co.stakeFcfa)} · Gain potentiel :{' '}
                            {formatFcfa(co.potentialWinFcfa)}
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                () =>
                                  apiRequest(`/api/admin/cashouts/${co.id}/decide`, {
                                    method: 'POST',
                                    body: { action: 'APPROVE' },
                                  }),
                                `Cash Out ${co.reference} approuvé.`
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
                          >
                            Valider
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                () =>
                                  apiRequest(`/api/admin/cashouts/${co.id}/decide`, {
                                    method: 'POST',
                                    body: { action: 'REJECT', adminNote: 'Refus admin' },
                                  }),
                                `Cash Out ${co.reference} refusé.`
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                          >
                            Refuser
                          </button>
                        </div>
                      </div>
                    ))}
                </section>
              )}

              {/* Player Tickets */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Coupons joueurs ({filteredTickets.length})
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={ticketSearchQuery}
                      onChange={(e) => setTicketSearchQuery(e.target.value)}
                      placeholder="ID coupon, code, joueur..."
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-1.5 text-xs text-[#FFFFFF]"
                    />
                    <select
                      value={ticketStatusFilter}
                      onChange={(e) => setTicketStatusFilter(e.target.value)}
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-1.5 text-xs text-[#FFFFFF]"
                    >
                      <option value="ALL">Tous statuts</option>
                      <option value="EN_ATTENTE">En attente</option>
                      <option value="EN_COURS">En cours</option>
                      <option value="GAGNANT">Gagnant</option>
                      <option value="PERDANT">Perdant</option>
                      <option value="ANNULE">Annulé</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {filteredTickets.map((t) => {
                    const badge = getTicketStatusBadge(t.status);
                    return (
                      <div
                        key={t.id}
                        className="rounded-xl border border-[#1E293B] bg-[#080D1A] p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="font-bold text-[#FFFFFF]">
                            {t.username || t.userId} ·{' '}
                            <span className="font-mono-tabular">{t.id}</span>
                          </div>
                          <div className="font-mono-tabular text-[#94A3B8]">
                            Mise : {formatFcfa(t.stakeFcfa)} · Cote x{t.totalOdds.toFixed(2)} · Gain
                            pot. {formatFcfa(t.potentialWinFcfa)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded border font-bold ${badge.classes}`}>
                            {badge.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedAdminTicket(t)}
                            className="px-2.5 py-1 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
                          >
                            Détails
                          </button>
                          {t.status !== 'ANNULE' && t.status !== 'REMBOURSE' && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelModalTicket(t);
                                setCancelReasonInput('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                            >
                              Annuler
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Official Admin Coupons */}
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-4 text-xs">
                <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                  Coupons Officiels Super Admin ({adminCouponsList.length})
                </h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const totalOdds = couponSelections.reduce(
                      (acc, s) => acc * Math.max(1.01, Number(s.odds) || 1.01),
                      1
                    );
                    void runAdminAction(async () => {
                      await apiRequest('/api/admin/coupons', {
                        method: 'POST',
                        body: {
                          title: newCouponTitle,
                          description: newCouponDesc,
                          suggestedStake: Number(newCouponStake || 500),
                          totalOdds: Number(totalOdds.toFixed(2)),
                          selections: couponSelections,
                        },
                      });
                      setNewCouponTitle('');
                      setNewCouponDesc('');
                      await onReloadCoupons();
                    }, 'Coupon officiel publié.');
                  }}
                  className="rounded-xl border border-[#1E293B] bg-[#080D1A] p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      required
                      value={newCouponTitle}
                      onChange={(e) => setNewCouponTitle(e.target.value)}
                      placeholder="Titre du coupon officiel"
                      className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-2 text-[#FFFFFF]"
                    />
                    <input
                      value={newCouponDesc}
                      onChange={(e) => setNewCouponDesc(e.target.value)}
                      placeholder="Description courte"
                      className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-2 text-[#FFFFFF]"
                    />
                    <input
                      type="number"
                      value={newCouponStake}
                      onChange={(e) => setNewCouponStake(e.target.value)}
                      placeholder="Mise suggérée (FCFA)"
                      className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
                    />
                  </div>
                  {couponSelections.map((sel, idx) => (
                    <div key={idx} className="grid grid-cols-4 gap-2">
                      <input
                        value={sel.matchLabel}
                        onChange={(e) =>
                          setCouponSelections((list) =>
                            list.map((item, i) =>
                              i === idx ? { ...item, matchLabel: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Match"
                        className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-2.5 py-1.5 text-[#FFFFFF]"
                      />
                      <input
                        value={sel.marketName}
                        onChange={(e) =>
                          setCouponSelections((list) =>
                            list.map((item, i) =>
                              i === idx ? { ...item, marketName: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Marché"
                        className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-2.5 py-1.5 text-[#FFFFFF]"
                      />
                      <input
                        value={sel.selectionLabel}
                        onChange={(e) =>
                          setCouponSelections((list) =>
                            list.map((item, i) =>
                              i === idx ? { ...item, selectionLabel: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Choix"
                        className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-2.5 py-1.5 text-[#FFFFFF]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={sel.odds}
                        onChange={(e) =>
                          setCouponSelections((list) =>
                            list.map((item, i) =>
                              i === idx ? { ...item, odds: Number(e.target.value) } : item
                            )
                          )
                        }
                        placeholder="Cote"
                        className="rounded-lg border border-[#1E293B] bg-[#0F172A] px-2.5 py-1.5 font-mono-tabular text-[#FFFFFF]"
                      />
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCouponSelections((l) => [
                          ...l,
                          { matchLabel: 'Match', marketName: '1N2', selectionLabel: '1', odds: 1.5 },
                        ])
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
                    >
                      + Sélection
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                    >
                      Publier coupon officiel
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {adminCouponsList.map((cp) => (
                    <div
                      key={cp.id}
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong className="text-[#FFFFFF]">{cp.title}</strong> · Code{' '}
                        <span className="font-mono-tabular text-[#F59E0B]">{cp.shareCode}</span> ·
                        Cote x{cp.totalOdds}
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void runAdminAction(async () => {
                              await apiRequest(`/api/admin/coupons/${cp.id}`, {
                                method: 'PATCH',
                                body: { active: !cp.active },
                              });
                              await onReloadCoupons();
                            }, 'Statut coupon mis à jour.')
                          }
                          className="px-2.5 py-1 rounded border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
                        >
                          {cp.active ? 'Désactiver' : 'Activer'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runAdminAction(async () => {
                              await apiRequest(`/api/admin/coupons/${cp.id}`, {
                                method: 'DELETE',
                              });
                              await onReloadCoupons();
                            }, 'Coupon officiel supprimé.')
                          }
                          className="px-2.5 py-1 rounded bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                        >
                          Supprimer
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 8. SUPPORT & GAMES */}
          {section === 'SUPPORT_GAMES' && (
            <div className="space-y-6">
              <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
                <h2 className="font-display text-sm font-bold text-[#FFFFFF]">
                  Réclamations Clients ({data.claims.length})
                </h2>
                {data.claims.map((cl) => (
                  <div
                    key={cl.id}
                    className="rounded-xl border border-[#1E293B] bg-[#080D1A] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-[#FFFFFF]">{cl.subject}</strong> ·{' '}
                        <span className="text-[#94A3B8]">
                          {cl.username} ({cl.reference})
                        </span>
                      </div>
                      <span className="font-mono-tabular font-bold text-[#F59E0B]">{cl.status}</span>
                    </div>
                    <p className="text-[#E2E8F0]">{cl.message}</p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={claimReplyMap[cl.id] ?? cl.adminResponse ?? ''}
                        onChange={(e) =>
                          setClaimReplyMap((m) => ({ ...m, [cl.id]: e.target.value }))
                        }
                        placeholder="Réponse support client..."
                        className="flex-1 rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-1.5 text-[#FFFFFF]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void runAdminAction(
                            () =>
                              apiRequest(`/api/admin/claims/${cl.id}/respond`, {
                                method: 'POST',
                                body: {
                                  status: 'RESOLUE',
                                  adminResponse: claimReplyMap[cl.id] ?? '',
                                },
                              }),
                            'Réclamation marquée résolue.'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
                      >
                        Résoudre & Répondre
                      </button>
                    </div>
                  </div>
                ))}
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAdminAction(async () => {
                      await apiRequest('/api/admin/riddles', {
                        method: 'POST',
                        body: newRiddle,
                      });
                      setNewRiddle({
                        phonetic: '',
                        answer: '',
                        language: 'Français',
                        difficulty: 'Moyen',
                        meaning: '',
                      });
                    }, 'Énigme ajoutée.');
                  }}
                  className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-2.5"
                >
                  <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Catalogue Énigmes ({data.customRiddles.length} personnalisées)
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={newRiddle.phonetic}
                      onChange={(e) => setNewRiddle((r) => ({ ...r, phonetic: e.target.value }))}
                      placeholder="Phonétique"
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                    />
                    <input
                      required
                      value={newRiddle.answer}
                      onChange={(e) => setNewRiddle((r) => ({ ...r, answer: e.target.value }))}
                      placeholder="Réponse"
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                    />
                    <select
                      value={newRiddle.language}
                      onChange={(e) =>
                        setNewRiddle((r) => ({ ...r, language: e.target.value as Language }))
                      }
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newRiddle.difficulty}
                      onChange={(e) =>
                        setNewRiddle((r) => ({
                          ...r,
                          difficulty: e.target.value as Difficulty,
                        }))
                      }
                      className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
                    >
                      {DIFFICULTIES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
                  >
                    Ajouter énigme
                  </button>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pt-2">
                    {data.customRiddles.map((rd) => (
                      <div
                        key={rd.id}
                        className="rounded border border-[#1E293B] bg-[#080D1A] px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <span>
                          <strong>{rd.phonetic}</strong> → {rd.answer} ({rd.language})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void runAdminAction(
                              () =>
                                apiRequest(`/api/admin/riddles/${rd.id}`, {
                                  method: 'DELETE',
                                }),
                              'Énigme supprimée.'
                            )
                          }
                          className="text-[#F87171] font-bold cursor-pointer"
                        >
                          Suppr.
                        </button>
                      </div>
                    ))}
                  </div>
                </form>

                <section className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                    Dernières parties Solo & Duels ({data.games.length})
                  </h3>
                  <div className="space-y-1.5 max-h-72 overflow-y-auto">
                    {data.games.slice(0, 30).map((g) => (
                      <div
                        key={g.id}
                        className="rounded border border-[#1E293B] bg-[#080D1A] p-2 flex items-center justify-between gap-2"
                      >
                        <div>
                          <strong className="text-[#FFFFFF]">{g.hostUsername}</strong> · {g.mode} (
                          {g.category})
                        </div>
                        <span className="font-mono-tabular text-[#10B981]">
                          {formatFcfa(g.stakeFcfa)} → {formatFcfa(g.payoutFcfa)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* DRAWER 1 : INSPECT / EDIT PROPOSAL */}
      {inspectProposal && editProposalForm && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex justify-end">
          <div className="w-full max-w-2xl bg-[#0F172A] border-l border-[#1E293B] h-full overflow-y-auto p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                  PROPOSITION {inspectProposal.id} · FIABILITÉ {inspectProposal.reliabilityScore}%
                </div>
                <h3 className="font-display text-lg font-extrabold text-[#FFFFFF]">
                  {inspectProposal.homeTeam} vs {inspectProposal.awayTeam}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectProposal(null);
                  setEditProposalForm(null);
                }}
                className="p-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Équipe Domicile</span>
                <input
                  value={editProposalForm.homeTeam}
                  onChange={(e) =>
                    setEditProposalForm((f) => (f ? { ...f, homeTeam: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Équipe Extérieure</span>
                <input
                  value={editProposalForm.awayTeam}
                  onChange={(e) =>
                    setEditProposalForm((f) => (f ? { ...f, awayTeam: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Compétition</span>
                <input
                  value={editProposalForm.competitionName}
                  onChange={(e) =>
                    setEditProposalForm((f) =>
                      f ? { ...f, competitionName: e.target.value } : null
                    )
                  }
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Coup d’envoi</span>
                <input
                  type="datetime-local"
                  value={editProposalForm.kickoffAt}
                  onChange={(e) =>
                    setEditProposalForm((f) => (f ? { ...f, kickoffAt: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[#94A3B8]">Note de révision Super Admin</span>
                <input
                  value={editProposalForm.reviewNote}
                  onChange={(e) =>
                    setEditProposalForm((f) => (f ? { ...f, reviewNote: e.target.value } : null))
                  }
                  placeholder="Justification ou remarque"
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-[#FFFFFF]">
                Cotes proposées ({editProposalForm.markets.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                {editProposalForm.markets.map((mk, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] text-[#94A3B8] truncate">{mk.marketName}</div>
                      <div className="font-bold text-[#FFFFFF] truncate">{mk.selectionLabel}</div>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="1.01"
                      value={mk.odds}
                      onChange={(e) =>
                        setEditProposalForm((f) =>
                          f
                            ? {
                                ...f,
                                markets: f.markets.map((item, i) =>
                                  i === idx ? { ...item, odds: Number(e.target.value) } : item
                                ),
                              }
                            : null
                        )
                      }
                      className="w-20 rounded border border-[#334155] bg-[#0F172A] px-2 py-1 font-mono-tabular text-right text-[#F59E0B] font-bold"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => void handleSaveProposalChanges(false)}
                className="px-4 py-2 rounded-xl border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Enregistrer seulement
              </button>
              <button
                type="button"
                onClick={() => void handleSaveProposalChanges(true)}
                className="px-4 py-2 rounded-xl bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
              >
                Enregistrer & Approuver (Publier)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DRAWER 2 : MARKET CONTROLS & MAX STAKE ON PUBLISHED MATCH */}
      {marketControlMatch && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex justify-end">
          <div className="w-full max-w-2xl bg-[#0F172A] border-l border-[#1E293B] h-full overflow-y-auto p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="text-[11px] font-mono-tabular text-[#94A3B8]">
                  CONTRÔLE MARCHÉS & PLAFOND MISE · {marketControlMatch.id}
                </div>
                <h3 className="font-display text-lg font-extrabold text-[#FFFFFF]">
                  {marketControlMatch.homeTeam} vs {marketControlMatch.awayTeam}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMarketControlMatch(null)}
                className="p-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Mise maximale autorisée (FCFA)</span>
                <input
                  type="number"
                  min="50"
                  value={marketControlMaxStake}
                  onChange={(e) => setMarketControlMaxStake(e.target.value)}
                  placeholder="Illimité (laisser vide)"
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Libellé fournisseur cotes</span>
                <input
                  value={marketControlProvider}
                  onChange={(e) => setMarketControlProvider(e.target.value)}
                  className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-[#FFFFFF]">Activation des marchés de paris</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALL_MARKET_CATEGORIES.map((cat) => {
                  const disabled = marketControlDisabled.includes(cat.id);
                  return (
                    <label
                      key={cat.id}
                      className={`rounded-lg border p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                        disabled
                          ? 'border-[#D91B24] bg-[#2A0D10] text-[#FCA5A5]'
                          : 'border-[#1E293B] bg-[#080D1A] text-[#FFFFFF]'
                      }`}
                    >
                      <span className="font-semibold">{cat.label}</span>
                      <input
                        type="checkbox"
                        checked={!disabled}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setMarketControlDisabled((d) => d.filter((x) => x !== cat.id));
                          } else {
                            setMarketControlDisabled((d) => [...d, cat.id]);
                          }
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-[#FFFFFF]">
                Édition directe des cotes ({marketControlMarkets.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                {marketControlMarkets.map((mk, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] text-[#94A3B8] truncate">{mk.marketName}</div>
                      <div className="font-bold text-[#FFFFFF] truncate">{mk.selectionLabel}</div>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="1.01"
                      value={mk.odds}
                      onChange={(e) =>
                        setMarketControlMarkets((list) =>
                          list.map((item, i) =>
                            i === idx ? { ...item, odds: Number(e.target.value) } : item
                          )
                        )
                      }
                      className="w-20 rounded border border-[#334155] bg-[#0F172A] px-2 py-1 font-mono-tabular text-right text-[#F59E0B] font-bold"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => setMarketControlMatch(null)}
                className="px-4 py-2 rounded-xl border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleSaveMarketControls()}
                className="px-4 py-2 rounded-xl bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Enregistrer contrôles
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DRAWER 3 : LIVE SCORE & CHRONO */}
      {liveEditMatch && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
                Contrôle Direct : {liveEditMatch.homeTeam} vs {liveEditMatch.awayTeam}
              </h3>
              <button
                type="button"
                onClick={() => setLiveEditMatch(null)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={liveEditState.status}
                onChange={(e) => setLiveEditState((s) => ({ ...s, status: e.target.value }))}
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 text-[#FFFFFF]"
              >
                <option value="OPEN">OPEN</option>
                <option value="LIVE">LIVE</option>
                <option value="FINISHED">FINISHED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
              <input
                value={liveEditState.elapsedTime}
                onChange={(e) => setLiveEditState((s) => ({ ...s, elapsedTime: e.target.value }))}
                placeholder="Minute (ex: 42')"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                type="number"
                value={liveEditState.homeScore}
                onChange={(e) => setLiveEditState((s) => ({ ...s, homeScore: e.target.value }))}
                placeholder="Score Domicile"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                type="number"
                value={liveEditState.awayScore}
                onChange={(e) => setLiveEditState((s) => ({ ...s, awayScore: e.target.value }))}
                placeholder="Score Extérieur"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLiveEditMatch(null)}
                className="px-4 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() =>
                  void runAdminAction(async () => {
                    await apiRequest(`/api/admin/matches/${liveEditMatch.id}/live-state`, {
                      method: 'PATCH',
                      body: {
                        status: liveEditState.status,
                        homeScore: Number(liveEditState.homeScore || 0),
                        awayScore: Number(liveEditState.awayScore || 0),
                        elapsedTime: liveEditState.elapsedTime,
                        matchPeriod: liveEditState.matchPeriod,
                      },
                    });
                    setLiveEditMatch(null);
                  }, 'État en direct mis à jour.')
                }
                className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Appliquer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4 : SETTLEMENT PREVIEW & CONFIRM */}
      {settlementMatch && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
                Règlement : {settlementMatch.homeTeam} vs {settlementMatch.awayTeam}
              </h3>
              <button
                type="button"
                onClick={() => setSettlementMatch(null)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                type="number"
                value={settlementForm.homeScore}
                onChange={(e) => setSettlementForm((f) => ({ ...f, homeScore: e.target.value }))}
                placeholder="Score Dom."
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                type="number"
                value={settlementForm.awayScore}
                onChange={(e) => setSettlementForm((f) => ({ ...f, awayScore: e.target.value }))}
                placeholder="Score Ext."
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                type="number"
                value={settlementForm.totalCorners}
                onChange={(e) =>
                  setSettlementForm((f) => ({ ...f, totalCorners: e.target.value }))
                }
                placeholder="Corners"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                type="number"
                value={settlementForm.yellowCards}
                onChange={(e) => setSettlementForm((f) => ({ ...f, yellowCards: e.target.value }))}
                placeholder="Cartons J."
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-2.5 py-2 font-mono-tabular text-[#FFFFFF]"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const payload = { ...settlementForm };
                  void apiRequest<{ preview: SettlementPreviewResult }>(
                    `/api/admin/matches/${settlementMatch.id}/preview-settlement`,
                    { method: 'POST', body: payload }
                  )
                    .then((res) => {
                      setSettlementPreview(res.preview);
                      setPreviewPayload(payload);
                    })
                    .catch((err) =>
                      setError(err instanceof Error ? err.message : 'Aperçu impossible.')
                    );
                }}
                className="px-3.5 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Prévisualiser règlement
              </button>
              {settlementMatch.isVirtual && (
                <button
                  type="button"
                  onClick={() => {
                    void apiRequest<{
                      proposal: Record<string, unknown>;
                      preview: SettlementPreviewResult;
                    }>(`/api/admin/virtual/${settlementMatch.id}/propose-result`, {
                      method: 'POST',
                    })
                      .then((res) => {
                        setSettlementPreview(res.preview);
                        setPreviewPayload({
                          ...res.proposal,
                          status: 'FINISHED',
                          resultType: 'VIRTUAL',
                        });
                      })
                      .catch((err) =>
                        setError(err instanceof Error ? err.message : 'Simulation impossible.')
                      );
                  }}
                  className="px-3.5 py-2 rounded-lg border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] font-bold cursor-pointer"
                >
                  Proposer score CSPRNG
                </button>
              )}
            </div>

            {settlementPreview && (
              <div className="rounded-xl border border-[#10B981] bg-[#0B291E] p-3 space-y-2">
                <div className="font-bold text-[#10B981]">
                  Aperçu : {settlementPreview.ticketsCount} coupon(s) impacté(s) ·{' '}
                  {settlementPreview.winnersCount} gagnant(s) · Paiement total{' '}
                  {formatFcfa(settlementPreview.totalProjectedPayoutFcfa)}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void runAdminAction(async () => {
                      await apiRequest(
                        `/api/admin/matches/${settlementMatch.id}/confirm-settlement`,
                        {
                          method: 'POST',
                          body: { ...(previewPayload ?? {}), confirmSettlement: true },
                        }
                      );
                      setSettlementMatch(null);
                      setSettlementPreview(null);
                    }, 'Règlement définitif exécuté et gains crédités !')
                  }
                  className="px-4 py-2 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
                >
                  Confirmer le règlement définitif
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 5 : MANUAL MATCH CREATION */}
      {manualMatchModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleCreateManualMatch(e)}
            className="w-full max-w-2xl rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-4 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
                Création manuelle de rencontre (Publication directe approuvée)
              </h3>
              <button
                type="button"
                onClick={() => setManualMatchModalOpen(false)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={newMatch.competitionId}
                onChange={(e) => setNewMatch((p) => ({ ...p, competitionId: e.target.value }))}
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
              >
                {data.competitions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.sportType})
                  </option>
                ))}
              </select>
              <input
                type="datetime-local"
                required
                value={newMatch.kickoffAt}
                onChange={(e) => setNewMatch((p) => ({ ...p, kickoffAt: e.target.value }))}
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <input
                required
                value={newMatch.homeTeam}
                onChange={(e) => setNewMatch((p) => ({ ...p, homeTeam: e.target.value }))}
                placeholder="Équipe domicile"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
              />
              <input
                required
                value={newMatch.awayTeam}
                onChange={(e) => setNewMatch((p) => ({ ...p, awayTeam: e.target.value }))}
                placeholder="Équipe extérieure"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
              />
              <input
                type="number"
                step="0.01"
                value={newMatch.homeOdd}
                onChange={(e) => setNewMatch((p) => ({ ...p, homeOdd: e.target.value }))}
                placeholder="Cote 1"
                className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={newMatch.drawOdd}
                  onChange={(e) => setNewMatch((p) => ({ ...p, drawOdd: e.target.value }))}
                  placeholder="Cote N"
                  className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
                />
                <input
                  type="number"
                  step="0.01"
                  value={newMatch.awayOdd}
                  onChange={(e) => setNewMatch((p) => ({ ...p, awayOdd: e.target.value }))}
                  placeholder="Cote 2"
                  className="rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={aiOddsLoading}
                onClick={() => void handleSuggestAiOdds()}
                className="px-3.5 py-2 rounded-lg border border-[#F59E0B] bg-[#2B1B07] text-[#FBBF24] font-bold cursor-pointer"
              >
                {aiOddsLoading ? 'Calcul...' : 'Calculer cotes IA'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Créer et publier
              </button>
            </div>
            {aiOddsInfo && (
              <div className="rounded-lg border border-[#1E293B] bg-[#080D1A] p-2.5 text-[#94A3B8]">
                {aiOddsInfo.rationale}
              </div>
            )}
          </form>
        </div>
      )}

      {/* MODAL 6 : PURGE ALL MATCHES (SUPER ADMIN + PIN) */}
      {purgeModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handlePurgeAllMatches(e)}
            className="w-full max-w-md rounded-2xl border border-[#D91B24] bg-[#0F172A] p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#F87171]">
                Purge Totale des Matchs & Propositions
              </h3>
              <button
                type="button"
                onClick={() => setPurgeModalOpen(false)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[#E2E8F0]">
              Cette action supprime intégralement tous les matchs publiés et toutes les propositions de la base. Les comptes joueurs, soldes, dépôts, retraits, coupons et transactions financières restent strictement intacts.
            </p>
            <input
              type="text"
              value={purgeReason}
              onChange={(e) => setPurgeReason(e.target.value)}
              placeholder="Motif de la purge (audit)"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <input
              type="password"
              required
              value={purgePin}
              onChange={(e) => setPurgePin(e.target.value)}
              placeholder="Code PIN Super Admin"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <label className="flex items-center gap-2 text-[#FCA5A5] cursor-pointer">
              <input
                type="checkbox"
                checked={purgeConfirmCheck}
                onChange={(e) => setPurgeConfirmCheck(e.target.checked)}
              />
              <span>Je confirme vouloir effacer tous les matchs et propositions.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPurgeModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={purging || !purgeConfirmCheck}
                className="px-4 py-2 rounded-lg bg-[#D91B24] disabled:opacity-50 text-[#FFFFFF] font-bold cursor-pointer"
              >
                {purging ? 'Purge...' : 'Exécuter la purge'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 7 : RBAC SUB-ROLE */}
      {rbacTarget && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAdminAction(async () => {
                await apiRequest(`/api/admin/users/${rbacTarget.id}/rbac`, {
                  method: 'PATCH',
                  body: {
                    adminRole: rbacChoice,
                    passcode: rbacPin,
                    confirmAction: rbacConfirm,
                  },
                });
                setRbacTarget(null);
              }, `Sous-rôle RBAC de ${rbacTarget.username} mis à jour (${rbacChoice}).`);
            }}
            className="w-full max-w-md rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
                Sous-rôle RBAC : {rbacTarget.username}
              </h3>
              <button
                type="button"
                onClick={() => setRbacTarget(null)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              value={rbacChoice}
              onChange={(e) => setRbacChoice(e.target.value as AdminSubRole)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            >
              <option value="SUPER_ADMIN">SUPER_ADMIN (Accès intégral + Purge + RBAC)</option>
              <option value="ADMIN_MATCHS">ADMIN_MATCHS (Propositions, Matchs, Cotes, IA)</option>
              <option value="ADMIN_FINANCES">ADMIN_FINANCES (Dépôts, Retraits, Promos, Limites)</option>
              <option value="MODERATEUR">MODERATEUR (Utilisateurs, KYC, Risques, Réclamations)</option>
            </select>
            <input
              type="password"
              required
              value={rbacPin}
              onChange={(e) => setRbacPin(e.target.value)}
              placeholder="Code PIN Super Admin"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rbacConfirm}
                onChange={(e) => setRbacConfirm(e.target.checked)}
              />
              <span>Je confirme l’attribution de ce niveau de privilège RBAC.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRbacTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={!rbacConfirm}
                className="px-4 py-2 rounded-lg bg-[#D91B24] disabled:opacity-50 text-[#FFFFFF] font-bold cursor-pointer"
              >
                Appliquer RBAC
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 8 : BASE ROLE */}
      {roleTarget && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAdminAction(async () => {
                await apiRequest(`/api/admin/users/${roleTarget.id}/role`, {
                  method: 'POST',
                  body: {
                    role: roleChoice,
                    passcode: rolePasscode,
                    adminPin: rolePin || undefined,
                    confirmAction: roleConfirm,
                  },
                });
                setRoleTarget(null);
              }, `Rôle de ${roleTarget.username} mis à jour (${roleChoice}).`);
            }}
            className="w-full max-w-md rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
                Rôle compte : {roleTarget.username}
              </h3>
              <button
                type="button"
                onClick={() => setRoleTarget(null)}
                className="p-1.5 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              value={roleChoice}
              onChange={(e) => setRoleChoice(e.target.value as UserRole)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            >
              <option value="player">Joueur</option>
              <option value="admin">Administrateur</option>
              {user.role === 'developer' && <option value="developer">Développeur</option>}
            </select>
            {(roleChoice === 'admin' || roleChoice === 'developer') && (
              <input
                type="password"
                value={rolePin}
                onChange={(e) => setRolePin(e.target.value)}
                placeholder="Définir un PIN Admin (8+ caractères, optionnel)"
                className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
              />
            )}
            <input
              type="password"
              required
              value={rolePasscode}
              onChange={(e) => setRolePasscode(e.target.value)}
              placeholder="Votre PIN Super Admin"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={roleConfirm}
                onChange={(e) => setRoleConfirm(e.target.checked)}
              />
              <span>Confirmer ce changement de rôle.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRoleTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={!roleConfirm}
                className="px-4 py-2 rounded-lg bg-[#D91B24] disabled:opacity-50 text-[#FFFFFF] font-bold cursor-pointer"
              >
                Valider
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 9 : CANCEL & REFUND TICKET */}
      {cancelModalTicket && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#D91B24] bg-[#0F172A] p-5 space-y-4 text-xs">
            <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
              Annuler et rembourser {cancelModalTicket.id}
            </h3>
            <p className="text-[#94A3B8]">
              La mise de {formatFcfa(cancelModalTicket.stakeFcfa)} sera restituée au joueur.
            </p>
            <input
              type="text"
              value={cancelReasonInput}
              onChange={(e) => setCancelReasonInput(e.target.value)}
              placeholder="Motif obligatoire (5+ caractères)"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelModalTicket(null)}
                className="px-4 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Fermer
              </button>
              <button
                type="button"
                disabled={cancelingTicket || cancelReasonInput.trim().length < 5}
                onClick={() => {
                  setCancelingTicket(true);
                  void runAdminAction(async () => {
                    await apiRequest(`/api/admin/tickets/${cancelModalTicket.id}/cancel`, {
                      method: 'POST',
                      body: { reason: cancelReasonInput.trim() },
                    });
                    setCancelModalTicket(null);
                  }, `Coupon ${cancelModalTicket.id} annulé et remboursé.`).finally(() =>
                    setCancelingTicket(false)
                  );
                }}
                className="px-4 py-2 rounded-lg bg-[#D91B24] disabled:opacity-50 text-[#FFFFFF] font-bold cursor-pointer"
              >
                Confirmer annulation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 10 : BENEFICIARY PAYOUT / REFERRAL REJECT / RECEIPT / KYC / PROOF */}
      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1E293B] bg-[#0F172A] p-5 space-y-3 text-xs">
            <h3 className="font-display text-base font-extrabold text-[#FFFFFF]">
              Paiement Bonus : {payoutModal.beneficiary.username}
            </h3>
            <select
              value={payoutOperator}
              onChange={(e) => setPayoutOperator(e.target.value as MobileMoneyProvider)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            >
              <option value="Wave">Wave</option>
              <option value="Orange Money">Orange Money</option>
              <option value="MTN Mobile Money">MTN Mobile Money</option>
              <option value="Moov Money">Moov Money</option>
            </select>
            <input
              value={payoutPhone}
              onChange={(e) => setPayoutPhone(e.target.value)}
              placeholder="Téléphone Mobile Money"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <input
              type="number"
              value={payoutAmount}
              onChange={(e) => setPayoutAmount(e.target.value)}
              placeholder="Montant FCFA"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 font-mono-tabular text-[#FFFFFF]"
            />
            <input
              value={payoutTxRef}
              onChange={(e) => setPayoutTxRef(e.target.value)}
              placeholder="Référence opérateur réelle"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={payoutDoubleConfirm}
                onChange={(e) => setPayoutDoubleConfirm(e.target.checked)}
              />
              <span>Double confirmation paiement individuel</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayoutModal(null)}
                className="px-3 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!payoutDoubleConfirm}
                onClick={() =>
                  void runAdminAction(async () => {
                    await apiRequest(
                      `/api/admin/bonus-payouts/${payoutModal.beneficiary.userId}/action`,
                      {
                        method: 'POST',
                        body: {
                          action: payoutModal.action,
                          operator: payoutOperator,
                          phoneNumber: payoutPhone,
                          amountFcfa: Number(payoutAmount),
                          providerTxId: payoutTxRef,
                          reason: payoutReason,
                          confirmDoubleVerification: payoutDoubleConfirm,
                        },
                      }
                    );
                    setPayoutModal(null);
                  }, 'Paiement bonus exécuté.')
                }
                className="px-4 py-2 rounded-lg bg-[#10B981] text-[#080D1A] font-extrabold cursor-pointer"
              >
                Confirmer paiement
              </button>
            </div>
          </div>
        </div>
      )}

      {refRejectTarget && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#D91B24] bg-[#0F172A] p-5 space-y-3 text-xs">
            <h3 className="font-display text-base font-bold text-[#FFFFFF]">
              Refuser le parrainage {refRejectTarget.id}
            </h3>
            <input
              value={refRejectReason}
              onChange={(e) => setRefRejectReason(e.target.value)}
              placeholder="Motif obligatoire"
              className="w-full rounded-lg border border-[#1E293B] bg-[#080D1A] px-3 py-2 text-[#FFFFFF]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefRejectTarget(null)}
                className="px-3 py-2 rounded-lg border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() =>
                  void runAdminAction(async () => {
                    await apiRequest(`/api/admin/referrals/${refRejectTarget.id}/decide`, {
                      method: 'POST',
                      body: { action: 'REJECT', reason: refRejectReason },
                    });
                    setRefRejectTarget(null);
                  }, 'Parrainage refusé.')
                }
                className="px-4 py-2 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold cursor-pointer"
              >
                Confirmer refus
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptModal && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#10B981] bg-[#0F172A] p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#FFFFFF]">
                {receiptModal.title}
              </h3>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="p-1.5 rounded border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1 font-mono-tabular text-[#E2E8F0]">
              <div>Bénéficiaire : {receiptModal.beneficiaryName}</div>
              <div>Référence : {receiptModal.reference}</div>
              <div>Opérateur : {receiptModal.operator || '-'}</div>
              <div>Téléphone : {receiptModal.phoneNumber || '-'}</div>
              <div>Montant : {formatFcfa(receiptModal.amountFcfa ?? 0)}</div>
              <div>Statut : {receiptModal.status}</div>
            </div>
          </div>
        </div>
      )}

      {kycPreview && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#FFFFFF]">
                Document KYC · {kycPreview.username} ({kycPreview.ref})
              </span>
              <button
                type="button"
                onClick={() => setKycPreview(null)}
                className="p-1.5 rounded border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={kycPreview.image}
              alt={`KYC ${kycPreview.username}`}
              className="w-full max-h-[65vh] object-contain rounded-lg border border-[#1E293B]"
            />
          </div>
        </div>
      )}

      {proofPreviewUrl && (
        <div className="fixed inset-0 z-50 bg-[#060913] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0F172A] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#FFFFFF]">Preuve de paiement dépôt</span>
              <button
                type="button"
                onClick={() => setProofPreviewUrl(null)}
                className="p-1.5 rounded border border-[#334155] bg-[#1E293B] text-[#FFFFFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={proofPreviewUrl}
              alt="Preuve dépôt"
              className="w-full max-h-[65vh] object-contain rounded-lg border border-[#1E293B]"
            />
          </div>
        </div>
      )}

      {selectedAdminTicket && (
        <CouponDetailModal
          theme={COCKPIT_THEME}
          ticket={selectedAdminTicket}
          allowCashOut={false}
          onClose={() => setSelectedAdminTicket(null)}
        />
      )}
    </div>
  );
}
