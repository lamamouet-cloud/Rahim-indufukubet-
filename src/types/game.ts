export type Language = 'Français' | 'Anglais' | 'Camfranglais' | 'Nouchi';

export type RiddleCategory = 'Toutes' | Language;

export type Difficulty = 'Facile' | 'Moyen' | 'Difficile' | 'Expert';

export type ThemeId =
  | 'classique'
  | 'savane'
  | 'tropical'
  | 'neon'
  | 'sombre'
  | 'canari'
  | 'champion'
  | 'royal';

export type GameScreen =
  | 'HOME'
  | 'LIVE'
  | 'SPORTS'
  | 'ANALYTICS'
  | 'ESPORTS'
  | 'FIFA'
  | 'CASINO'
  | 'ARCADE'
  | 'COMMUNITY'
  | 'COUPON'
  | 'LOBBY'
  | 'PLAYING'
  | 'SUMMARY'
  | 'DUEL'
  | 'WALLET'
  | 'WITHDRAW'
  | 'REFERRALS'
  | 'HISTORY'
  | 'PROFILE'
  | 'ADMIN';

export type RankTitle = 'Débutant' | 'Déchiffreur' | 'Génie des sons';

export type UserRole = 'player' | 'admin' | 'developer';

export type AccountStatus = 'EN_ATTENTE_EMAIL' | 'ACTIF' | 'SUSPENDU';

export type MobileMoneyProvider =
  | 'Wave'
  | 'Orange Money'
  | 'MTN Mobile Money'
  | 'Moov Money';

export type KycStatus = 'NON_VERIFIE' | 'EN_ATTENTE' | 'VERIFIE' | 'REJETE';

export type DepositStatus =
  | 'EN_ATTENTE'
  | 'EN_ATTENTE_VALIDATION'
  | 'CONFIRME'
  | 'ECHOUE';

export type WithdrawalStatus =
  | 'EN_ATTENTE'
  | 'EN_COURS_VERIFICATION'
  | 'RETRAIT_EFFECTUE'
  | 'REFUSE'
  | 'VALIDE'
  | 'REJETE';

export type SportsTicketStatus =
  | 'EN_ATTENTE'
  | 'EN_COURS'
  | 'VALIDE'
  | 'EN_VERIFICATION'
  | 'GAGNANT'
  | 'PERDANT'
  | 'ANNULE'
  | 'REMBOURSE'
  | 'CASH_OUT';

export type BetType = 'SIMPLE' | 'COMBINE' | 'SYSTEM' | 'BET_BUILDER' | 'CONDITIONAL';
export type OddsFormat = 'DECIMAL' | 'FRACTIONAL' | 'AMERICAN';
export type OddsAcceptPolicy = 'NONE' | 'HIGHER' | 'ANY';

export interface Riddle {
  id: string;
  phonetic: string;
  answer: string;
  acceptedAnswers?: string[];
  language: Language;
  difficulty: Difficulty;
  meaning: string;
  isProcedural?: boolean;
}

export interface RoundAnswerRecord {
  riddle: Riddle;
  userAnswer: string;
  userLanguage: Language | '';
  isCorrect: boolean;
  wordMatched: boolean;
  languageMatched: boolean;
  pointsEarned: number;
  fcfaEarned: number;
  hintsUsed: number;
}

export interface FinancialConfig {
  minBetFcfa: number;
  minDepositFcfa: number;
  minWithdrawalFcfa: number;
  maxWithdrawalFcfa: number;
  dailyWinCapFcfa: number;
  assistanceFeeFcfa: number;
  minAge: number;
  regulatoryEntity: string;
  regulatoryLicense: string;
  regulatoryAuthority: string;
  regulatoryValidated?: boolean;
  apkDownloadUrl: string;
  casinoAuthorized?: boolean;
  cashoutEnabled?: boolean;
  cashoutMarginPercent?: number;
  cashoutRequireAdminApproval?: boolean;
  referralRewardFcfa?: number;
  minBonusWithdrawalFcfa?: number;
  bonusPlayEnabled?: boolean;
  requireKycForReferral?: boolean;
  manualBettingMode?: boolean;
}

export interface OperatorConfig {
  id: string;
  name: MobileMoneyProvider;
  enabled: boolean;
  ussdCode: string;
  depositInstructions: string;
  paymentLink?: string;
  merchantPhone?: string;
  apiConfigured: boolean;
}

export interface DepositRecord {
  id: string;
  userId: string;
  operator: MobileMoneyProvider;
  amountFcfa: number;
  phoneNumber: string;
  reference: string;
  providerTxId: string | null;
  userTxRef: string | null;
  proofNote: string | null;
  proofImageData: string | null;
  status: DepositStatus;
  instructions: string;
  checkoutUrl: string | null;
  adminNote: string | null;
  createdAt: string;
  submittedByUserAt: string | null;
  confirmedAt: string | null;
}

export interface WithdrawalRecord {
  id: string;
  userId: string;
  operator: MobileMoneyProvider;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  email: string;
  amountFcfa: number;
  reference: string;
  providerTxId: string | null;
  status: WithdrawalStatus;
  rejectionReason: string | null;
  createdAt: string;
  validatedAt: string | null;
  completedAt: string | null;
}

export interface LedgerEntry {
  id: string;
  userId: string;
  type: string;
  amountFcfa: number;
  balanceBefore: number;
  balanceAfter: number;
  lockedBefore: number;
  lockedAfter: number;
  reference: string;
  metadataJson: string;
  createdAt: string;
}

export interface WalletSummary {
  availableFcfa: number;
  playOnlyFcfa?: number;
  pendingFcfa: number;
  lockedFcfa?: number;
  totalDepositedFcfa: number;
  totalWithdrawnFcfa: number;
  totalWonFcfa: number;
  totalLostFcfa: number;
  bonusFcfa: number;
  bonusPendingFcfa: number;
  bonusValidatedFcfa: number;
  bonusPaidFcfa: number;
  bonusWithdrawableFcfa: number;
}

export interface GameSessionRecord {
  id: string;
  mode: 'SOLO' | 'DUEL';
  category: RiddleCategory;
  difficulty: Difficulty | 'Mixte';
  stage: number;
  stakeFcfa: number;
  potentialWinFcfa: number;
  payoutFcfa: number;
  hostUserId: string;
  hostUsername?: string;
  guestUserId: string | null;
  guestUsername?: string | null;
  hostScore: number;
  guestScore: number;
  winnerUserId: string | null;
  status: 'EN_ATTENTE' | 'EN_COURS' | 'TERMINEE' | 'ANNULEE';
  gradeOutOf20: number;
  rank: RankTitle;
  createdAt: string;
  finishedAt: string | null;
}

export interface FriendRelation {
  id: string;
  userId: string;
  friendId: string;
  friendUsername: string;
  friendAvatarUrl: string | null;
  friendRank: RankTitle;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  direction: 'INCOMING' | 'OUTGOING';
  createdAt: string;
}

export interface AssistanceRequestRecord {
  id: string;
  gameSessionId: string;
  requesterId: string;
  requesterUsername?: string;
  helperId: string;
  helperUsername?: string;
  feeFcfa: number;
  durationSeconds: number;
  status: 'PAID_PENDING' | 'ACTIVE' | 'COMPLETED' | 'REFUNDED' | 'REJECTED';
  startedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export type SportDivision =
  | 'FOOTBALL'
  | 'BASKETBALL'
  | 'TENNIS'
  | 'VOLLEYBALL'
  | 'HOCKEY'
  | 'ESPORTS'
  | 'FIFA';

export interface FootballCompetition {
  id: string;
  name: string;
  country: string;
  region: 'Europe' | 'Afrique' | 'International';
  sportType: SportDivision;
  edition: string;
  matchMode: string;
  externalApiId: number;
  footballDataCode: string;
  enabled: boolean;
}

export type MarketCategoryId =
  | 'MATCH_RESULT'
  | 'DOUBLE_CHANCE'
  | 'GOALS'
  | 'BTTS'
  | 'CORNERS'
  | 'CARDS'
  | 'PLAYERS';

export interface FootballOddsSelection {
  matchId: string;
  matchLabel: string;
  competitionName: string;
  kickoffAt: string;
  category: MarketCategoryId;
  marketName: string;
  selectionLabel: string;
  odds: number;
  updatedAt?: string;
}

export interface PlayerProfile {
  name: string;
  club: string;
  position: string;
  photoUrl: string | null;
  statsLabel: string;
}

export interface LiveMatchEvent {
  id: string;
  minute: number;
  type: 'GOAL' | 'YELLOW_CARD' | 'RED_CARD' | 'CORNER' | 'SUBSTITUTION' | 'KICKOFF' | 'HALFTIME' | 'FULLTIME';
  team: 'HOME' | 'AWAY' | 'SYSTEM';
  teamName: string;
  playerName?: string;
  detail: string;
  createdAt: string;
}

export interface TeamStatsSummary {
  played: number | null;
  wins: number | null;
  draws: number | null;
  losses: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  avgCorners: number | null;
  avgYellowCards: number | null;
  recentForm: string | null;
}

export interface H2HMeetingRecord {
  date: string;
  competition: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
}

export interface DataSourceLink {
  title: string;
  uri: string;
}

export interface FootballMatch {
  id: string;
  externalId: string | null;
  competitionId: string;
  competitionName: string;
  sportType: SportDivision;
  edition: string;
  matchMode: string;
  homeTeam: string;
  awayTeam: string;
  homeLogoUrl: string | null;
  awayLogoUrl: string | null;
  kickoffAt: string;
  status:
    | 'SCHEDULED'
    | 'OPEN'
    | 'RUNNING'
    | 'SUSPENDED'
    | 'CLOSED'
    | 'LIVE'
    | 'FINISHED'
    | 'SETTLED'
    | 'POSTPONED'
    | 'INTERRUPTED'
    | 'CANCELLED';
  isVirtual?: boolean;
  statusReason?: string | null;
  resultType?: 'OFFICIAL' | 'VIRTUAL' | null;
  isLive?: boolean;
  elapsedTime?: string | null;
  matchPeriod?: string | null;
  homeScore: number | null;
  awayScore: number | null;
  halfTimeHome: number | null;
  halfTimeAway: number | null;
  totalCorners: number | null;
  homeCorners: number | null;
  awayCorners: number | null;
  firstCornerTeam: 'HOME' | 'AWAY' | 'NONE' | null;
  yellowCards: number | null;
  yellowCardsHome?: number | null;
  yellowCardsAway?: number | null;
  redCards: number | null;
  redCardsHome?: number | null;
  redCardsAway?: number | null;
  possessionHome?: number | null;
  possessionAway?: number | null;
  shotsOnTargetHome?: number | null;
  shotsOnTargetAway?: number | null;
  teamStats?: { home: TeamStatsSummary; away: TeamStatsSummary } | null;
  h2hHistory?: H2HMeetingRecord[];
  performanceAnalysis?: string | null;
  predictedOutcome?: string | null;
  predictedScore?: string | null;
  confidenceLevel?: 'HAUTE' | 'MOYENNE' | 'FAIBLE' | null;
  confidencePercent?: number | null;
  dataSources?: DataSourceLink[];
  lastRefreshedAt?: string | null;
  scorers: string[];
  players: string[];
  playerProfiles: PlayerProfile[];
  markets: FootballOddsSelection[];
  marketReasons: Partial<Record<MarketCategoryId, string>>;
  liveEvents?: LiveMatchEvent[];
  oddsUpdatedAt: string | null;
  oddsProvider: string | null;
  dataFreshnessAt?: string | null;
  sourceProvider?: string | null;
  controlMode?: 'AUTO' | 'MANUAL';
  marketLocked?: boolean;
  lockReason?: string | null;
  lastApiError?: string | null;
  fallbackTriggeredAt?: string | null;
  approvalStatus?: MatchApprovalStatus;
  sourceProposalId?: string | null;
  maxStakeFcfa?: number | null;
  disabledMarkets?: MarketCategoryId[];
  reliabilityScore?: number | null;
  settledAt: string | null;
}

export interface CasinoRoundRecord {
  id: string;
  userId: string;
  gameType:
    | 'MINES'
    | 'SHOOTER'
    | 'LUCKY_NUMBER'
    | 'SLOT'
    | 'ROULETTE'
    | 'BLACKJACK'
    | 'CRASH';
  stakeFcfa: number;
  multiplier: number;
  payoutFcfa: number;
  netFcfa: number;
  status: 'ACTIVE' | 'WON' | 'LOST';
  usedBonusFcfa: boolean;
  summary: string;
  createdAt: string;
  settledAt: string | null;
}

export interface AiAgentConfig {
  enabled: boolean;
  intervalSeconds: number;
  batchLimit: number;
  enabledSports: SportDivision[];
  useGeminiSearch: boolean;
  updatedAt: string;
}

export interface AiAgentRunRecord {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  triggerType: 'AUTO' | 'MANUAL';
  sportsChecked: string[];
  matchesFound: number;
  matchesImported: number;
  matchesUpdated: number;
  matchesRejected: number;
  duplicatesCount?: number;
  settledTickets: number;
  sourcesCount: number;
  errors: string[];
  status: 'SUCCESS' | 'PARTIAL' | 'ERROR';
  summary: string;
}

export interface SystemHealthReport {
  checkedAt: string;
  overallStatus: 'OPERATIONAL' | 'DEGRADED' | 'ALERT';
  services: Array<{
    key: string;
    label: string;
    status: 'OK' | 'WARN' | 'ERROR';
    detail: string;
    lastSyncAt?: string | null;
  }>;
  metrics: {
    totalMatches: number;
    liveMatches: number;
    scheduledMatches: number;
    decemberWindowMatches?: number;
    pendingProposals?: number;
    matchesWithVerifiedOdds: number;
    totalPredictions?: number;
    activeUsersCount?: number;
    referralsCount?: number;
    backupsCount?: number;
    openTickets: number;
    pendingVerificationTickets: number;
    pendingDeposits: number;
    pendingWithdrawals: number;
    recentAgentFailures: number;
  };
}

export interface SportsTicket {
  id: string;
  userId: string;
  username?: string;
  selections: FootballOddsSelection[];
  totalOdds: number;
  stakeFcfa: number;
  potentialWinFcfa: number;
  payoutFcfa: number;
  status: SportsTicketStatus;
  betType?: BetType;
  systemSize?: number | null;
  combiBoostPercent?: number;
  autoCashOutFcfa?: number | null;
  usedSandboxFcfa?: boolean;
  bookingCode?: string | null;
  condition?: {
    triggerMatchId: string;
    triggerType: 'WIN' | 'LOSS';
  } | null;
  settlementDetail?: string | null;
  cashOutAmountFcfa?: number | null;
  cashedOutAt?: string | null;
  cashOutStatus?: 'NONE' | 'PENDING' | 'COMPLETED' | 'REJECTED';
  usedBonusFcfa?: boolean;
  playOnlyUsedFcfa?: number;
  createdAt: string;
  settledAt: string | null;
}

export interface LotoGridRecord {
  id: string;
  title: string;
  description: string;
  matchIds: string[];
  matches: FootballMatch[];
  entryFeeFcfa: number;
  jackpotFcfa: number;
  closesAt: string;
  status: 'OPEN' | 'CLOSED' | 'SETTLED';
  createdAt: string;
  entriesCount?: number;
}

export interface LotoEntryRecord {
  id: string;
  gridId: string;
  gridTitle?: string;
  userId: string;
  picks: Record<string, '1' | 'N' | '2'>;
  stakeFcfa: number;
  status: 'EN_ATTENTE' | 'GAGNANT' | 'PERDANT';
  payoutFcfa: number;
  createdAt: string;
}

export interface ExchangeOfferRecord {
  id: string;
  creatorUserId: string;
  creatorUsername?: string;
  acceptorUserId: string | null;
  acceptorUsername?: string | null;
  matchId: string;
  matchLabel: string;
  selectionLabel: string;
  side: 'BACK' | 'LAY';
  odds: number;
  stakeFcfa: number;
  liabilityFcfa: number;
  status: 'OPEN' | 'MATCHED' | 'SETTLED' | 'CANCELLED';
  winnerUserId: string | null;
  createdAt: string;
  matchedAt: string | null;
}

export interface PrivateLeagueRecord {
  id: string;
  name: string;
  inviteCode: string;
  ownerUserId: string;
  entryFeeFcfa: number;
  potFcfa: number;
  status: 'ACTIVE' | 'FINISHED';
  createdAt: string;
  members: Array<{
    userId: string;
    username: string;
    points: number;
    betsCount: number;
  }>;
}

export interface MissionRecord {
  code: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardFcfa: number;
  rewardPoints: number;
  claimed: boolean;
  readyToClaim: boolean;
}

export interface RoiAnalytics {
  totalStakedFcfa: number;
  totalReturnedFcfa: number;
  netProfitFcfa: number;
  roiPercent: number;
  winRatePercent: number;
  avgOdds: number;
  ticketsCount: number;
  wonTicketsCount: number;
  lostTicketsCount: number;
  openExposureFcfa: number;
  loyaltyPoints: number;
  sandboxFcfa: number;
  recentLossesStreak: number;
  antiTiltWarning: string | null;
}

export interface CashOutQuote {
  ticketId: string;
  eligible: boolean;
  reason?: string;
  offeredAmountFcfa: number;
  potentialWinFcfa: number;
  stakeFcfa: number;
  marginPercent: number;
  requiresAdminApproval: boolean;
  warning: string;
}

export interface CashOutRequestRecord {
  id: string;
  ticketId: string;
  userId: string;
  username?: string;
  stakeFcfa: number;
  potentialWinFcfa: number;
  offeredAmountFcfa: number;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED';
  adminNote: string | null;
  reference: string;
  createdAt: string;
  processedAt: string | null;
}

export interface SettlementPreviewItem {
  ticketId: string;
  userId: string;
  username: string;
  stakeFcfa: number;
  potentialWinFcfa: number;
  projectedStatus: SportsTicketStatus;
  projectedPayoutFcfa: number;
  usedBonusFcfa: boolean;
}

export interface SettlementPreviewResult {
  matchId: string;
  matchLabel: string;
  resultType: 'OFFICIAL' | 'VIRTUAL';
  ticketsCount: number;
  winnersCount: number;
  losersCount: number;
  refundsCount: number;
  totalStakesFcfa: number;
  totalProjectedPayoutFcfa: number;
  items: SettlementPreviewItem[];
}

export interface ClaimRecord {
  id: string;
  userId: string;
  username?: string;
  subject: string;
  reference: string;
  message: string;
  status: 'OUVERTE' | 'EN_COURS' | 'RESOLUE';
  adminResponse: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string;
  actorUsername?: string;
  action: string;
  targetType: string;
  targetId: string;
  detailsJson: string;
  ipAddress: string;
  createdAt: string;
}

export interface LeaderboardEntry {
  id: string;
  username: string;
  avatarUrl: string | null;
  rankTitle: RankTitle;
  wins: number;
  games: number;
  wonFcfa: number;
  freePoints: number;
  avgGrade: number;
}

export interface SessionRecord {
  id: string;
  deviceInfo: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
  isAdminElevated: boolean;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  readAt: string | null;
  metadataJson: string;
  createdAt: string;
}

export interface PromoCodeRecord {
  id: string;
  code: string;
  ownerUserId: string | null;
  ownerUsername?: string | null;
  ownerName?: string | null;
  type: 'USER_REFERRAL' | 'SPECIAL';
  rewardFcfa: number;
  active: boolean;
  maxUses: number | null;
  usesCount: number;
  description: string;
  createdAt: string;
}

export interface ReferralRecord {
  id: string;
  referrerUserId: string;
  referrerUsername?: string;
  referrerName?: string;
  referredUserId: string;
  referredUsername?: string;
  referredName?: string;
  referredEmail?: string;
  referredEmailVerified?: boolean;
  referredKycStatus?: KycStatus;
  promoCode: string;
  rewardFcfa: number;
  status: 'EN_ATTENTE' | 'EMAIL_VERIFIE' | 'VALIDE' | 'REFUSE' | 'PRET_PAIEMENT' | 'PAYE';
  rejectionReason: string | null;
  payoutReference: string | null;
  providerTxId: string | null;
  validatedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface BonusWithdrawalRecord {
  id: string;
  userId: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  operator: MobileMoneyProvider;
  phoneNumber: string;
  amountFcfa: number;
  reference: string;
  status: 'EN_ATTENTE' | 'PRET_PAIEMENT' | 'PAYE' | 'REFUSE';
  providerTxId: string | null;
  rejectionReason: string | null;
  adminNote: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface BeneficiaryPayoutSummary {
  userId: string;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  promoCode: string;
  promoCodeActive: boolean;
  referredByCode: string | null;
  referredByUsername?: string | null;
  totalReferrals: number;
  validatedReferrals: number;
  pendingReferrals: number;
  accumulatedBonusFcfa: number;
  availableBonusFcfa: number;
  paidBonusFcfa: number;
  remainingToPayFcfa: number;
  payoutStatus: string;
  latestPayoutReference: string | null;
  latestProviderTxId?: string | null;
  latestOperator?: string | null;
  latestPhoneNumber?: string | null;
  latestPayoutAmountFcfa?: number | null;
  latestProcessedAt?: string | null;
}

export interface UserAccount {
  id: string;
  username: string;
  role: UserRole;
  adminRole?: AdminSubRole | null;
  adminElevated?: boolean;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  whatsapp: string;
  whatsappVerified: boolean;
  acceptedTermsAt?: string | null;
  promoCode: string;
  promoCodeActive: boolean;
  referredByUserId?: string | null;
  referredByCode?: string | null;
  suspended?: boolean;
  suspendedReason?: string | null;
  avatarUrl: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  birthDate: string;
  kycStatus: KycStatus;
  kycDocumentRef: string;
  kycDocumentImage?: string | null;
  sandboxFcfa?: number;
  loyaltyPoints?: number;
  oddsFormat?: OddsFormat;
  oddsAcceptPolicy?: OddsAcceptPolicy;
  favoriteIds?: string[];
  antiTiltUntil?: string | null;
  selfExcludedUntil: string | null;
  dailyDepositLimit: number;
  dailyBetLimit: number;
  availableFcfa: number;
  playOnlyFcfa?: number;
  lockedFcfa: number;
  bonusFcfa: number;
  bonusPendingFcfa: number;
  bonusValidatedFcfa: number;
  bonusPaidFcfa: number;
  freePoints: number;
  totalWins: number;
  totalLosses: number;
  totalGames: number;
  totalWonFcfa: number;
  totalLostFcfa: number;
  totalWithdrawnFcfa: number;
  totalCorrect: number;
  totalAnswered: number;
  bestStreak: number;
  preferredTheme: ThemeId;
  rankTitle: RankTitle;
  leaderboardApproved?: boolean;
  flaggedSuspicious: boolean;
  flagReason: string | null;
  createdAt: string;
}

export interface RiskAlertRecord {
  id: string;
  userId: string;
  username: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  reason: string;
  metrics: {
    recentBets10Min?: number;
    stakeSpikeRatio?: number;
    consecutiveLosses?: number;
    currentStakeFcfa?: number;
    avgStakeFcfa?: number;
  };
  resolved: boolean;
  createdAt: string;
}

export interface AiOddsSuggestion {
  homeOdd: number;
  drawOdd: number;
  awayOdd: number;
  dc1X: number;
  dc12: number;
  dcX2: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  bttsYes: number;
  bttsNo: number;
  exact10: number;
  exact21: number;
  exact11: number;
  exact00: number;
  probabilities: {
    homePct: number;
    drawPct: number;
    awayPct: number;
    marginPct: number;
  };
  rationale: string;
}

export interface AiMatchAnalysis {
  matchId: string;
  matchLabel: string;
  summary: string;
  homeFormNote: string;
  awayFormNote: string;
  keyStats: string[];
  disclaimer: string;
  poweredBy: string;
}

export type AdminSubRole =
  | 'SUPER_ADMIN'
  | 'ADMIN_MATCHS'
  | 'ADMIN_FINANCES'
  | 'MODERATEUR';

export type MatchApprovalStatus =
  | 'EN_ATTENTE'
  | 'APPROUVE'
  | 'REFUSE'
  | 'SUSPENDU';

export interface MatchProposalRecord {
  id: string;
  fingerprint: string;
  externalId: string | null;
  submittedByUserId?: string | null;
  submittedByUsername?: string | null;
  sportType: SportDivision;
  competitionId: string;
  competitionName: string;
  country: string;
  homeTeam: string;
  awayTeam: string;
  homeLogoUrl: string | null;
  awayLogoUrl: string | null;
  kickoffAt: string;
  matchStatus: string;
  sourceProvider: string;
  sourceUrl: string | null;
  reliabilityScore: number;
  reliabilityLabel: 'HAUTE' | 'MOYENNE' | 'FAIBLE';
  rawOddsJson: string;
  markets: FootballOddsSelection[];
  homeScore?: number | null;
  awayScore?: number | null;
  halfTimeHome?: number | null;
  halfTimeAway?: number | null;
  yellowCardsHome?: number | null;
  yellowCardsAway?: number | null;
  redCardsHome?: number | null;
  redCardsAway?: number | null;
  cornersHome?: number | null;
  cornersAway?: number | null;
  possessionHome?: number | null;
  possessionAway?: number | null;
  shotsOnTargetHome?: number | null;
  shotsOnTargetAway?: number | null;
  teamStats?: { home: TeamStatsSummary; away: TeamStatsSummary } | null;
  h2hHistory?: H2HMeetingRecord[];
  performanceAnalysis?: string | null;
  predictedOutcome?: string | null;
  predictedScore?: string | null;
  confidenceLevel?: 'HAUTE' | 'MOYENNE' | 'FAIBLE' | null;
  confidencePercent?: number | null;
  dataSources?: DataSourceLink[];
  lastRefreshedAt?: string | null;
  duplicateOfId: string | null;
  coherenceWarnings: string[];
  approvalStatus: MatchApprovalStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  publishedMatchId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserMatchPrediction {
  id: string;
  userId: string;
  username?: string;
  matchId: string;
  matchLabel: string;
  competitionName: string;
  kickoffAt: string;
  predictedOutcome: 'HOME' | 'DRAW' | 'AWAY';
  predictedScoreHome: number | null;
  predictedScoreAway: number | null;
  predictedTotalCorners: number | null;
  predictedYellowCards: number | null;
  predictedRedCards: number | null;
  predictedHalfTime: 'HOME' | 'DRAW' | 'AWAY' | null;
  note: string;
  status: 'EN_ATTENTE' | 'EXACT' | 'VALIDEE' | 'MANQUEE';
  pointsEarned: number;
  createdAt: string;
  settledAt: string | null;
}

export interface DatabaseBackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  isPreUpdate: boolean;
}

export interface MatchDecisionHistoryEntry {
  id: string;
  proposalId: string | null;
  matchId: string | null;
  actorUserId: string;
  actorUsername: string;
  action: string;
  previousStatus: string | null;
  nextStatus: string | null;
  note: string | null;
  changesJson: string;
  createdAt: string;
}

export interface SuperAdminDashboardSummary {
  kpis: {
    totalDetected: number;
    pendingProposals: number;
    approvedProposals: number;
    refusedProposals: number;
    suspendedProposals: number;
    publishedMatches: number;
    decemberWindowMatches?: number;
    monitoredCompetitions: number;
    predictionsCount?: number;
    referralsPreservedCount?: number;
    backupsCount?: number;
    lastSyncAt: string | null;
    searchEngineActive: boolean;
    activeAlertsCount: number;
  };
  charts: {
    proposalsByDay: Array<{ day: string; detected: number; approved: number; refused: number }>;
    bySport: Array<{ sport: string; count: number; published: number }>;
    byApprovalStatus: Array<{ status: MatchApprovalStatus; count: number }>;
  };
  decisionHistory: MatchDecisionHistoryEntry[];
  recentAlerts: Array<{
    id: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    title: string;
    detail: string;
    createdAt: string;
  }>;
}

export interface AiComboRecommendation {
  title: string;
  rationale: string;
  combinedOdds: number;
  selections: FootballOddsSelection[];
}

export interface PlayerTransferRecord {
  id: string;
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  toUsername: string;
  amountFcfa: number;
  note: string;
  createdAt: string;
}

export interface CommunityChatMessage {
  id: string;
  userId: string;
  username: string;
  roleTag: 'ADMIN' | 'PLAYER';
  avatarUrl: string | null;
  message: string;
  createdAt: string;
}

export interface OnlineCommunityUser {
  userId: string;
  username: string;
  role: string;
}

export interface AdCampaignRecord {
  id: string;
  userId: string;
  username: string;
  title: string;
  description: string;
  targetUrl: string;
  imageUrl: string | null;
  budgetFcfa: number;
  durationHours: number;
  status: 'EN_ATTENTE' | 'ACTIVE' | 'REFUSE';
  adminNote?: string | null;
  createdAt: string;
  expiresAt: string | null;
}

export interface CommunityPlayerCard {
  id: string;
  username: string;
  avatarUrl: string | null;
  rank: string;
  freePoints: number;
  loyaltyPoints: number;
  totalWins: number;
  totalLosses: number;
  totalGames: number;
  winRate: number;
  totalWonFcfa: number;
  recentCoupons: Array<{
    id: string;
    selections: FootballOddsSelection[];
    totalOdds: number;
    stakeFcfa: number;
    potentialWinFcfa: number;
    payoutFcfa: number;
    status: string;
    betType: string;
    bookingCode: string | null;
    createdAt: string;
  }>;
}

export interface CommunityOverviewData {
  players: CommunityPlayerCard[];
  adminCoupons: Array<{
    id: string;
    title: string;
    description: string;
    selections: FootballOddsSelection[];
    totalOdds: number;
    suggestedStake: number;
    active: boolean;
    shareCode: string;
    createdBy: string;
    createdAt: string;
  }>;
  activeAds: AdCampaignRecord[];
  onlineCount: number;
  onlineUsers: OnlineCommunityUser[];
}

export interface PlayerMatchProposalItem {
  id: string;
  sportType: SportDivision;
  competitionName: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  approvalStatus: MatchApprovalStatus;
  reviewNote: string | null;
  markets: FootballOddsSelection[];
  createdAt: string;
}

export type ArcadeGameId =
  | 'PENALTY_SHOOTOUT'
  | 'DICE_DUEL'
  | 'ROCK_PAPER_SCISSORS'
  | 'COIN_FLIP'
  | 'PLINKO'
  | 'FORTUNE_WHEEL'
  | 'KENO'
  | 'HI_LO'
  | 'VAULT_HEIST'
  | 'TURBO_RACE'
  | 'LIMBO'
  | 'TOWER_CLIMB'
  | 'SCRATCH_CARD'
  | 'BACCARAT'
  | 'SPORTS_QUIZ';

export interface ArcadeGameConfigRecord {
  id: ArcadeGameId | string;
  title: string;
  category: string;
  description: string;
  minStakeFcfa: number;
  maxStakeFcfa: number;
  houseEdgePercent: number;
  maxMultiplier: number;
  enabled: boolean;
  playsCount: number;
  totalWageredFcfa: number;
  totalPaidFcfa: number;
  ggrFcfa: number;
  rtpPercent: number;
  updatedAt: string;
}

export interface ArcadeRoundRecord {
  id: string;
  userId: string;
  gameId: ArcadeGameId | string;
  fundingMode: 'REAL' | 'BONUS' | 'FREE';
  stakeFcfa: number;
  playOnlyUsedFcfa: number;
  multiplier: number;
  payoutFcfa: number;
  netFcfa: number;
  pointsEarned: number;
  won: boolean;
  choice: Record<string, unknown>;
  result: Record<string, unknown>;
  summary: string;
  createdAt: string;
}

export interface WebSearchMatchItem {
  homeTeam: string;
  awayTeam: string;
  competitionName: string;
  sportType: SportDivision;
  kickoffAt: string;
  homeLogoUrl?: string | null;
  awayLogoUrl?: string | null;
  odds?: { homeOdd?: number; drawOdd?: number; awayOdd?: number };
  sourceProvider: string;
  sourceUrl?: string;
}


