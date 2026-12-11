import { FormEvent, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Award,
  BarChart3,
  Bot,
  Calendar,
  Copy,
  Dices,
  Flag,
  Gamepad2,
  LayoutGrid,
  Lock,
  MonitorPlay,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Swords,
  Trash2,
  Trophy,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import basketballHeroImg from '../assets/images/basketball_arena_banner_1796840177249.jpg';
import esportsHeroImg from '../assets/images/esports_fifa_arena_1796587465314.jpg';
import stadiumLiveHeroImg from '../assets/images/stadium_live_banner_1796840176028.jpg';
import { ThemeConfig } from '../data/themes';
import {
  AiComboRecommendation,
  AiMatchAnalysis,
  FinancialConfig,
  FootballCompetition,
  FootballMatch,
  FootballOddsSelection,
  GameScreen,
  LotoEntryRecord,
  LotoGridRecord,
  MarketCategoryId,
  MissionRecord,
  OddsFormat,
  PlayerMatchProposalItem,
  PrivateLeagueRecord,
  RoiAnalytics,
  SportDivision,
  SportsTicket,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import {
  calcImpliedProbPercent,
  calcMarketMarginPercent,
  calcQuarterKellyStake,
  formatDisplayOdds,
} from '../utils/odds';
import { formatFcfa } from '../utils/phonetics';
import { CouponPanel } from './CouponPanel';

interface SportsbookPlatformProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  mode: 'HOME' | 'LIVE' | 'SPORTS' | 'FIFA' | 'ESPORTS';
  searchQuery: string;
  slip: FootballOddsSelection[];
  betBuilderMode?: boolean;
  onToggleBetBuilder?: (enabled: boolean) => void;
  onLoadSelections?: (selections: FootballOddsSelection[]) => void;
  onToggleSelection: (sel: FootballOddsSelection) => void;
  onRemoveSelection: (sel: FootballOddsSelection) => void;
  onUpdateSelection: (sel: FootballOddsSelection) => void;
  onClearSlip: () => void;
  onTicketPlaced: (user: UserAccount, ticket: SportsTicket) => void;
  onTicketUpdated?: (user: UserAccount, ticket: SportsTicket) => void;
  onTicketDeleted?: (ticketId: string, updatedUser?: UserAccount) => void;
  onUserUpdated?: (user: UserAccount) => void;
  onLiveCountChange?: (count: number) => void;
  onNavigate: (screen: GameScreen) => void;
  onOpenRecharge: () => void;
  onOpenAiAssistant?: () => void;
}

const MARKET_CATEGORIES: Array<{
  id: MarketCategoryId;
  label: string;
}> = [
  { id: 'MATCH_RESULT', label: '1N2 / Vainqueur' },
  { id: 'DOUBLE_CHANCE', label: 'Double chance' },
  { id: 'GOALS', label: 'Buts & Total points' },
  { id: 'BTTS', label: 'Les 2 marquent' },
  { id: 'CORNERS', label: 'Corners' },
  { id: 'CARDS', label: 'Cartons' },
  { id: 'PLAYERS', label: 'Joueurs' },
];

const REAL_SPORTS: Array<{ id: 'ALL_REAL' | SportDivision; label: string }> = [
  { id: 'ALL_REAL', label: 'Tous les sports' },
  { id: 'FOOTBALL', label: 'Football' },
  { id: 'BASKETBALL', label: 'Basketball' },
  { id: 'TENNIS', label: 'Tennis' },
  { id: 'HOCKEY', label: 'Hockey' },
  { id: 'VOLLEYBALL', label: 'Volleyball' },
];

type PlatformSection = 'MATCHS' | 'LOTO' | 'LEAGUES' | 'ANALYTICS';
type OddsFilter = 'ALL' | 'FAVORITES' | 'SAFE' | 'BALANCED' | 'HIGH' | 'GOALS_25';
type DateFilter = 'ALL' | 'TODAY' | 'TOMORROW';

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getSportLabel(sport: SportDivision): string {
  switch (sport) {
    case 'FOOTBALL':
      return 'Football';
    case 'BASKETBALL':
      return 'Basketball';
    case 'TENNIS':
      return 'Tennis';
    case 'HOCKEY':
      return 'Hockey';
    case 'VOLLEYBALL':
      return 'Volleyball';
    case 'FIFA':
      return 'FIFA';
    case 'ESPORTS':
      return 'Esports';
    default:
      return sport;
  }
}

function TeamCrest({
  name,
  logoUrl,
  size = 'md',
}: {
  name: string;
  logoUrl: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  const sizeClass =
    size === 'lg'
      ? 'w-12 h-12 rounded-2xl text-sm'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg text-[10px]'
        : 'w-9 h-9 rounded-xl text-[11px]';

  if (logoUrl && !imgFailed) {
    return (
      <img
        src={logoUrl}
        alt={`Logo ${name}`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} object-contain bg-white p-1 border border-slate-200 shadow-xs shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} bg-slate-100 text-slate-800 border border-slate-300 flex items-center justify-center font-display font-extrabold shrink-0`}
    >
      {initials || 'FC'}
    </div>
  );
}

function parseElapsedSeconds(
  kickoffAt: string,
  elapsedTime?: string | null
): number {
  if (elapsedTime) {
    const clean = elapsedTime.replace("'", '').trim();
    const minOnly = Number(clean);
    if (!Number.isNaN(minOnly) && minOnly >= 0 && !clean.includes(':')) {
      return Math.round(minOnly * 60);
    }
    const parts = clean.split(':').map((s) => parseInt(s.trim(), 10));
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return parts[0] * 60 + parts[1];
    }
  }
  const diffMs = Date.now() - new Date(kickoffAt).getTime();
  return Math.max(0, Math.floor(diffMs / 1000));
}

function MatchChronometer({
  kickoffAt,
  elapsedTime,
  matchPeriod,
  darkPill = false,
}: {
  kickoffAt: string;
  elapsedTime?: string | null;
  matchPeriod?: string | null;
  darkPill?: boolean;
}) {
  const [seconds, setSeconds] = useState<number>(() =>
    parseElapsedSeconds(kickoffAt, elapsedTime)
  );

  useEffect(() => {
    setSeconds(parseElapsedSeconds(kickoffAt, elapsedTime));
  }, [kickoffAt, elapsedTime]);

  useEffect(() => {
    const p = (matchPeriod || '').toLowerCase();
    if (p.includes('mi-temps') || p === 'ht') return;
    const interval = setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [matchPeriod]);

  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const formatted = elapsedTime && elapsedTime.includes("'")
    ? elapsedTime
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-mono-tabular font-bold text-xs shrink-0 ${
        darkPill
          ? 'bg-[#D91B24] text-[#FFFFFF]'
          : 'bg-[#FEF2F2] border border-[#FECACA] text-[#B9141C]'
      }`}
    >
      <Radio className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{formatted}</span>
    </span>
  );
}

function getMatchStatusLabel(status: FootballMatch['status']): string {
  switch (status) {
    case 'LIVE':
    case 'RUNNING':
      return 'EN DIRECT';
    case 'OPEN':
      return 'OUVERT';
    case 'SCHEDULED':
      return 'À VENIR';
    case 'SUSPENDED':
      return 'SUSPENDU';
    case 'CLOSED':
      return 'FERMÉ';
    case 'FINISHED':
    case 'SETTLED':
      return 'TERMINÉ';
    case 'CANCELLED':
      return 'ANNULÉ';
    case 'POSTPONED':
      return 'REPORTÉ';
    case 'INTERRUPTED':
      return 'INTERROMPU';
    default:
      return status;
  }
}

function LivePitchCanvas({ match }: { match: FootballMatch }) {
  const latestEvent =
    match.liveEvents && match.liveEvents.length > 0
      ? match.liveEvents[match.liveEvents.length - 1]
      : null;

  const ballX =
    latestEvent?.team === 'HOME'
      ? 235
      : latestEvent?.team === 'AWAY'
        ? 85
        : 160;
  const ballY = latestEvent?.type === 'CORNER' ? 28 : 80;
  const isBasketball = match.sportType === 'BASKETBALL';
  const isHockey = match.sportType === 'HOCKEY';

  return (
    <div className="w-full overflow-hidden rounded-xl border border-[#1E293B] bg-[#0B111E]">
      <svg
        viewBox="0 0 320 160"
        className="w-full h-44 sm:h-52 block"
        role="img"
        aria-label={`Terrain live ${match.homeTeam} vs ${match.awayTeam}`}
      >
        <rect
          x="0"
          y="0"
          width="320"
          height="160"
          fill={isBasketball ? '#7c3f1d' : isHockey ? '#e0f2fe' : '#0b4f2c'}
        />
        <rect
          x="8"
          y="8"
          width="304"
          height="144"
          fill="none"
          stroke={isHockey ? '#0369a1' : '#a7f3d0'}
          strokeWidth="1.5"
        />
        <line
          x1="160"
          y1="8"
          x2="160"
          y2="152"
          stroke={isHockey ? '#dc2626' : '#a7f3d0'}
          strokeWidth="1.4"
        />
        <circle
          cx="160"
          cy="80"
          r="24"
          fill="none"
          stroke={isHockey ? '#0369a1' : '#a7f3d0'}
          strokeWidth="1.2"
        />
        <rect
          x="8"
          y="42"
          width="42"
          height="76"
          fill="none"
          stroke={isHockey ? '#0369a1' : '#a7f3d0'}
          strokeWidth="1.2"
        />
        <rect
          x="270"
          y="42"
          width="42"
          height="76"
          fill="none"
          stroke={isHockey ? '#0369a1' : '#a7f3d0'}
          strokeWidth="1.2"
        />

        {latestEvent?.team === 'HOME' && (
          <rect
            x="210"
            y="10"
            width="100"
            height="140"
            fill="rgba(250,204,21,0.2)"
          />
        )}
        {latestEvent?.team === 'AWAY' && (
          <rect
            x="10"
            y="10"
            width="100"
            height="140"
            fill="rgba(56,189,248,0.2)"
          />
        )}

        <text
          x="16"
          y="24"
          fill={isHockey ? '#0f172a' : '#ecfdf5'}
          fontSize="10"
          fontWeight="bold"
        >
          {match.homeTeam.slice(0, 16)}
        </text>
        <text
          x="304"
          y="24"
          textAnchor="end"
          fill={isHockey ? '#0f172a' : '#ecfdf5'}
          fontSize="10"
          fontWeight="bold"
        >
          {match.awayTeam.slice(0, 16)}
        </text>

        <circle cx={ballX} cy={ballY} r="11" fill="rgba(255,255,255,0.28)" />
        <circle
          cx={ballX}
          cy={ballY}
          r="6"
          fill={isBasketball ? '#f97316' : '#ffffff'}
          stroke="#111827"
          strokeWidth="1.2"
        />
      </svg>
    </div>
  );
}

function LiveTvModal({
  match,
  theme,
  slip,
  oddsFormat,
  onToggleSelection,
  onClose,
}: {
  match: FootballMatch;
  theme: ThemeConfig;
  slip: FootballOddsSelection[];
  oddsFormat: OddsFormat;
  onToggleSelection: (sel: FootballOddsSelection) => void;
  onClose: () => void;
}) {
  const mainOdds = match.markets
    .filter((mk) => mk.category === 'MATCH_RESULT')
    .slice(0, 3);
  const events = match.liveEvents ?? [];
  const isLive = match.status === 'LIVE' || match.status === 'RUNNING';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Mode TV ${match.homeTeam} vs ${match.awayTeam}`}
      className="fixed inset-0 z-50 bg-[#090D16] flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-[#1E293B] bg-[#0D1526] text-[#FFFFFF] p-4 sm:p-6 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#1E293B] pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-[11px] font-extrabold uppercase shrink-0">
              <Tv className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mode TV</span>
            </span>
            <span className="text-xs font-semibold text-[#CBD5E1] truncate">
              {getSportLabel(match.sportType)} · {match.competitionName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer Mode TV"
            className="p-2 rounded-xl bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Tableau de score TV */}
        <div className="rounded-2xl bg-[#111827] border border-[#1E293B] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <TeamCrest
              name={match.homeTeam}
              logoUrl={match.homeLogoUrl}
              size="lg"
            />
            <div className="min-w-0">
              <div className="font-display font-bold text-sm sm:text-lg truncate">
                {match.homeTeam}
              </div>
              <div className="text-[11px] text-[#94A3B8]">Domicile</div>
            </div>
          </div>

          <div className="text-center shrink-0 space-y-1">
            {isLive ? (
              <MatchChronometer
                kickoffAt={match.kickoffAt}
                elapsedTime={match.elapsedTime}
                matchPeriod={match.matchPeriod}
                darkPill
              />
            ) : (
              <span className="text-[11px] font-bold uppercase text-[#CBD5E1]">
                {getMatchStatusLabel(match.status)}
              </span>
            )}
            <div className="px-4 py-1.5 rounded-xl bg-[#1E293B] font-mono-tabular text-2xl sm:text-3xl font-extrabold tracking-tight">
              {match.homeScore ?? 0} - {match.awayScore ?? 0}
            </div>
            {match.matchPeriod && (
              <div className="text-[11px] text-[#FACC15] font-semibold">
                {match.matchPeriod}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0 text-right">
            <div className="min-w-0">
              <div className="font-display font-bold text-sm sm:text-lg truncate">
                {match.awayTeam}
              </div>
              <div className="text-[11px] text-[#94A3B8]">Extérieur</div>
            </div>
            <TeamCrest
              name={match.awayTeam}
              logoUrl={match.awayLogoUrl}
              size="lg"
            />
          </div>
        </div>

        {/* Visuel de retransmission terrain/parquet */}
        <LivePitchCanvas match={match} />

        {/* Statistiques Live vérifiées */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-mono-tabular text-xs">
          <div className="rounded-xl bg-[#111827] border border-[#1E293B] p-2.5">
            <div className="text-[#94A3B8] text-[11px]">Mi-temps</div>
            <div className="font-bold mt-0.5">
              {match.halfTimeHome !== null && match.halfTimeAway !== null
                ? `${match.halfTimeHome} - ${match.halfTimeAway}`
                : 'N/D'}
            </div>
          </div>
          <div className="rounded-xl bg-[#111827] border border-[#1E293B] p-2.5">
            <div className="text-[#94A3B8] text-[11px]">Corners</div>
            <div className="font-bold mt-0.5">
              {match.homeCorners !== null && match.awayCorners !== null
                ? `${match.homeCorners} - ${match.awayCorners}`
                : match.totalCorners !== null
                  ? String(match.totalCorners)
                  : 'N/D'}
            </div>
          </div>
          <div className="rounded-xl bg-[#111827] border border-[#1E293B] p-2.5">
            <div className="text-[#94A3B8] text-[11px]">Cartons jaunes</div>
            <div className="font-bold text-[#FACC15] mt-0.5">
              {match.yellowCards !== null ? match.yellowCards : 'N/D'}
            </div>
          </div>
          <div className="rounded-xl bg-[#111827] border border-[#1E293B] p-2.5">
            <div className="text-[#94A3B8] text-[11px]">Cartons rouges</div>
            <div className="font-bold text-[#F87171] mt-0.5">
              {match.redCards !== null ? match.redCards : 'N/D'}
            </div>
          </div>
        </div>

        {/* Chronologie des actions officielles */}
        <div className="rounded-xl bg-[#111827] border border-[#1E293B] p-3.5 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-[#CBD5E1] flex items-center justify-between">
            <span>Fil des actions officielles</span>
            {match.sourceProvider && (
              <span className="font-mono-tabular text-[10px] text-[#94A3B8]">
                Source : {match.sourceProvider}
              </span>
            )}
          </div>
          {events.length === 0 ? (
            <p className="text-xs text-[#CBD5E1]">
              Aucun événement officiel (but, carton) enregistré pour cette
              rencontre pour le moment.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
              {events
                .slice()
                .reverse()
                .map((evt) => (
                  <div
                    key={evt.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#1E293B] px-2.5 py-1.5"
                  >
                    <span className="font-mono-tabular font-bold text-[#FACC15] shrink-0">
                      {evt.minute}&apos;
                    </span>
                    <span className="flex-1 truncate">{evt.detail}</span>
                    <span className="text-[11px] text-[#94A3B8] shrink-0">
                      {evt.teamName}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>

        {/* Paris rapides Mode TV */}
        {mainOdds.length > 0 && isLive && (
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#CBD5E1] flex items-center justify-between">
              <span>Parier en direct (Ajout au coupon)</span>
              {match.marketLocked && (
                <span className="inline-flex items-center gap-1 text-[#F87171]">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Marchés verrouillés</span>
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {mainOdds.map((mk) => {
                const picked = slip.some(
                  (s) =>
                    s.matchId === mk.matchId &&
                    s.marketName === mk.marketName &&
                    s.selectionLabel === mk.selectionLabel
                );
                return (
                  <button
                    key={`tv-${mk.marketName}-${mk.selectionLabel}`}
                    type="button"
                    disabled={Boolean(match.marketLocked)}
                    onClick={() => onToggleSelection(mk)}
                    className={`rounded-xl px-3 py-2.5 text-center transition-all min-h-[48px] ${
                      match.marketLocked
                        ? 'bg-[#1E293B] text-[#94A3B8] border border-[#334155] cursor-not-allowed'
                        : picked
                          ? 'bg-[#D91B24] text-[#FFFFFF] ring-2 ring-[#FACC15] cursor-pointer'
                          : 'bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] font-bold cursor-pointer'
                    }`}
                  >
                    <div className="text-[11px] font-semibold truncate">
                      {mk.selectionLabel}
                    </div>
                    <div className="font-mono-tabular text-base font-extrabold">
                      {match.marketLocked
                        ? 'Verrouillé'
                        : formatDisplayOdds(mk.odds, oddsFormat)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SportsbookPlatform({
  theme,
  user,
  config,
  mode,
  searchQuery,
  slip,
  betBuilderMode = false,
  onToggleBetBuilder,
  onLoadSelections,
  onToggleSelection,
  onRemoveSelection,
  onUpdateSelection,
  onClearSlip,
  onTicketPlaced,
  onTicketUpdated,
  onTicketDeleted,
  onUserUpdated,
  onLiveCountChange,
  onNavigate,
  onOpenRecharge,
  onOpenAiAssistant,
}: SportsbookPlatformProps) {
  const oddsFormat: OddsFormat = user.oddsFormat ?? 'DECIMAL';
  const [section, setSection] = useState<PlatformSection>('MATCHS');
  const [competitions, setCompetitions] = useState<FootballCompetition[]>([]);
  const [matches, setMatches] = useState<FootballMatch[]>([]);
  const [tickets, setTickets] = useState<SportsTicket[]>([]);

  const [selectedSport, setSelectedSport] = useState<'ALL_REAL' | SportDivision>(
    'ALL_REAL'
  );
  const [selectedCompId, setSelectedCompId] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL');
  const [matchTab, setMatchTab] = useState<'UPCOMING' | 'LIVE' | 'FINISHED'>(
    mode === 'LIVE' ? 'LIVE' : 'UPCOMING'
  );
  const [selectedMarketCat, setSelectedMarketCat] =
    useState<MarketCategoryId>('MATCH_RESULT');
  const [proposalModalOpen, setProposalModalOpen] = useState(false);
  const [myProposals, setMyProposals] = useState<PlayerMatchProposalItem[]>([]);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [proposalSport, setProposalSport] = useState<SportDivision>('FOOTBALL');
  const [proposalCompName, setProposalCompName] = useState('Ligue des Champions');
  const [proposalHomeTeam, setProposalHomeTeam] = useState('');
  const [proposalAwayTeam, setProposalAwayTeam] = useState('');
  const [proposalKickoff, setProposalKickoff] = useState(() =>
    new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 16)
  );
  const [proposalHomeOdd, setProposalHomeOdd] = useState('2.10');
  const [proposalDrawOdd, setProposalDrawOdd] = useState('3.20');
  const [proposalAwayOdd, setProposalAwayOdd] = useState('3.10');
  const [proposalCustomMarkets, setProposalCustomMarkets] = useState<
    Array<{ category: MarketCategoryId; marketName: string; selectionLabel: string; odds: string }>
  >([]);

  const loadMyProposals = async () => {
    try {
      const res = await apiRequest<{ proposals: PlayerMatchProposalItem[] }>(
        '/api/proposals/mine'
      );
      setMyProposals(res.proposals ?? []);
    } catch {
      // non-fatal
    }
  };

  const handleOpenProposalModal = () => {
    setProposalModalOpen(true);
    void loadMyProposals();
  };

  const handleSubmitPlayerProposal = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittingProposal(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        '/api/proposals/submit',
        {
          method: 'POST',
          body: {
            sportType: proposalSport,
            competitionName: proposalCompName.trim() || 'Compétition Internationale',
            homeTeam: proposalHomeTeam.trim(),
            awayTeam: proposalAwayTeam.trim(),
            kickoffAt: new Date(proposalKickoff).toISOString(),
            homeOdd: Number(proposalHomeOdd) || undefined,
            drawOdd: Number(proposalDrawOdd) || undefined,
            awayOdd: Number(proposalAwayOdd) || undefined,
            customMarkets: proposalCustomMarkets
              .filter((m) => m.marketName.trim() && m.selectionLabel.trim() && Number(m.odds) > 1.01)
              .map((m) => ({
                category: m.category,
                marketName: m.marketName.trim(),
                selectionLabel: m.selectionLabel.trim(),
                odds: Number(m.odds),
              })),
          },
        }
      );
      setMessage(res.message);
      setProposalHomeTeam('');
      setProposalAwayTeam('');
      setProposalCustomMarkets([]);
      await loadMyProposals();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proposition invalide.');
    } finally {
      setSubmittingProposal(false);
    }
  };
  const [expandedMatchIds, setExpandedMatchIds] = useState<Record<string, boolean>>({});
  const [expandedMarketsMatchIds, setExpandedMarketsMatchIds] = useState<
    Record<string, boolean>
  >({});
  const [tvMatch, setTvMatch] = useState<FootballMatch | null>(null);
  const [multiviewIds, setMultiviewIds] = useState<string[]>([]);
  const [localFilterQuery, setLocalFilterQuery] = useState('');
  const [oddsFilter, setOddsFilter] = useState<OddsFilter>('ALL');
  const [audioMatchId, setAudioMatchId] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Loto Foot, Ligues Privées, Analytics & Missions
  const [lotoGrids, setLotoGrids] = useState<LotoGridRecord[]>([]);
  const [lotoEntries, setLotoEntries] = useState<LotoEntryRecord[]>([]);
  const [lotoPicks, setLotoPicks] = useState<
    Record<string, Record<string, '1' | 'N' | '2'>>
  >({});

  const [leagues, setLeagues] = useState<PrivateLeagueRecord[]>([]);
  const [newLeagueName, setNewLeagueName] = useState('');
  const [newLeagueFee, setNewLeagueFee] = useState('500');
  const [joinInviteCode, setJoinInviteCode] = useState('');

  const [analytics, setAnalytics] = useState<RoiAnalytics | null>(null);
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [kellyOddsInput, setKellyOddsInput] = useState('2.10');
  const [kellyWinProbInput, setKellyWinProbInput] = useState('54');

  // Recommandations IA & Analyse Avant-Match
  const [aiRecommendations, setAiRecommendations] = useState<
    AiComboRecommendation[]
  >([]);
  const [analysisMatch, setAnalysisMatch] = useState<FootballMatch | null>(null);
  const [matchAnalysis, setMatchAnalysis] = useState<AiMatchAnalysis | null>(
    null
  );
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);



  const loadOverview = async () => {
    try {
      const res = await apiRequest<{
        competitions: FootballCompetition[];
        matches: FootballMatch[];
        tickets: SportsTicket[];
      }>('/api/football/overview');
      setCompetitions(res.competitions);
      setMatches(res.matches);
      setTickets(res.tickets);

      const liveTotal = res.matches.filter(
        (m) =>
          (m.status === 'LIVE' || m.status === 'RUNNING') &&
          m.sportType !== 'FIFA' &&
          m.sportType !== 'ESPORTS'
      ).length;
      onLiveCountChange?.(liveTotal);

      setTvMatch((prev) =>
        prev ? res.matches.find((m) => m.id === prev.id) ?? prev : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement paris.');
    }
  };

  const loadSectionData = async (target: PlatformSection) => {
    try {
      if (target === 'LOTO') {
        const res = await apiRequest<{
          grids: LotoGridRecord[];
          entries: LotoEntryRecord[];
        }>('/api/loto-grids');
        setLotoGrids(res.grids);
        setLotoEntries(res.entries);
      } else if (target === 'LEAGUES') {
        const res = await apiRequest<{ leagues: PrivateLeagueRecord[] }>(
          '/api/leagues'
        );
        setLeagues(res.leagues);
      } else if (target === 'ANALYTICS') {
        const [anRes, msRes] = await Promise.all([
          apiRequest<{ analytics: RoiAnalytics }>('/api/me/analytics'),
          apiRequest<{ missions: MissionRecord[] }>('/api/missions'),
        ]);
        setAnalytics(anRes.analytics);
        setMissions(msRes.missions);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur chargement section.'
      );
    }
  };

  useEffect(() => {
    void loadOverview();
    apiRequest<{ recommendations: AiComboRecommendation[] }>(
      '/api/ai/recommendations'
    )
      .then((res) => {
        if (Array.isArray(res.recommendations)) {
          setAiRecommendations(res.recommendations);
        }
      })
      .catch(() => {});
    const timer = setInterval(() => {
      void loadOverview();
    }, 8000);
    const onLiveEvent = () => {
      void loadOverview();
    };
    window.addEventListener('indufuku:matches-updated', onLiveEvent);
    return () => {
      clearInterval(timer);
      window.removeEventListener('indufuku:matches-updated', onLiveEvent);
    };
  }, [mode]);

  const handleOpenMatchAnalysis = async (match: FootballMatch) => {
    setAnalysisMatch(match);
    setMatchAnalysis(null);
    setAnalysisError(null);
    setAnalysisLoading(true);
    try {
      const res = await apiRequest<{ analysis: AiMatchAnalysis }>(
        `/api/ai/match-analysis/${encodeURIComponent(match.id)}`
      );
      setMatchAnalysis(res.analysis);
    } catch (err) {
      setAnalysisError(
        err instanceof Error
          ? err.message
          : 'Impossible de générer l’analyse avant-match.'
      );
    } finally {
      setAnalysisLoading(false);
    }
  };

  useEffect(() => {
    if (section !== 'MATCHS') {
      void loadSectionData(section);
    }
  }, [section]);

  useEffect(() => {
    setSelectedCompId('ALL');
    if (mode === 'LIVE') {
      setMatchTab('LIVE');
      setSection('MATCHS');
    } else if (matchTab === 'LIVE' && mode !== 'HOME') {
      setMatchTab('UPCOMING');
    }
  }, [mode]);

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/football/sync', {
        method: 'POST',
      });
      setMessage(res.message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur synchronisation.');
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleFavorite = async (matchId: string) => {
    const currentFavs = user.favoriteIds ?? [];
    const nextFavs = currentFavs.includes(matchId)
      ? currentFavs.filter((id) => id !== matchId)
      : [...currentFavs, matchId];
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/me/profile', {
        method: 'PATCH',
        body: { favoriteIds: nextFavs },
      });
      onUserUpdated?.(res.user);
    } catch {
      // ignore transient error
    }
  };

  const handleToggleMultiview = (matchId: string) => {
    setMultiviewIds((prev) => {
      if (prev.includes(matchId)) return prev.filter((id) => id !== matchId);
      if (prev.length >= 4) return [...prev.slice(1), matchId];
      return [...prev, matchId];
    });
  };

  const handleToggleAudioCommentary = (match: FootballMatch) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError('Commentaire audio non supporté par ce navigateur.');
      return;
    }
    if (audioMatchId === match.id) {
      window.speechSynthesis.cancel();
      setAudioMatchId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const lastEvt =
      match.liveEvents && match.liveEvents.length > 0
        ? match.liveEvents[match.liveEvents.length - 1].detail
        : 'Suivi direct en cours.';
    const text = `En direct sur INDUFUKUBET : ${match.homeTeam} ${match.homeScore ?? 0}, ${match.awayTeam} ${match.awayScore ?? 0}. ${match.matchPeriod || ''}. ${lastEvt}`;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'fr-FR';
    utter.rate = 1.02;
    utter.onend = () => setAudioMatchId(null);
    setAudioMatchId(match.id);
    window.speechSynthesis.speak(utter);
  };

  const handleEnterLotoGrid = async (grid: LotoGridRecord) => {
    const picks = lotoPicks[grid.id] ?? {};
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        entryId: string;
        user: UserAccount;
      }>(`/api/loto-grids/${grid.id}/enter`, {
        method: 'POST',
        body: { picks },
      });
      onUserUpdated?.(res.user);
      setMessage(`Grille Loto Foot validée (${res.entryId}) !`);
      await loadSectionData('LOTO');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur grille Loto.');
    }
  };

  const handleCreateLeague = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        inviteCode: string;
        user: UserAccount;
      }>('/api/leagues', {
        method: 'POST',
        body: { name: newLeagueName, entryFeeFcfa: Number(newLeagueFee) },
      });
      onUserUpdated?.(res.user);
      setNewLeagueName('');
      setMessage(`Ligue privée créée ! Code d’invitation : ${res.inviteCode}`);
      await loadSectionData('LEAGUES');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création ligue.');
    }
  };

  const handleJoinLeague = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; user: UserAccount }>(
        '/api/leagues/join',
        {
          method: 'POST',
          body: { inviteCode: joinInviteCode },
        }
      );
      onUserUpdated?.(res.user);
      setJoinInviteCode('');
      setMessage('Vous avez rejoint la ligue privée !');
      await loadSectionData('LEAGUES');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code ligue invalide.');
    }
  };

  const handleClaimMission = async (code: string) => {
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        rewardFcfa: number;
        rewardPoints: number;
        user: UserAccount;
      }>(`/api/missions/${code}/claim`, { method: 'POST' });
      onUserUpdated?.(res.user);
      setMessage(
        `Mission validée : +${formatFcfa(res.rewardFcfa)} Bonus et +${res.rewardPoints} pts VIP !`
      );
      await loadSectionData('ANALYTICS');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Réclamation impossible.');
    }
  };

  const isEsportsOrFifa = mode === 'FIFA' || mode === 'ESPORTS';

  const visibleCompetitions = competitions.filter((c) => {
    if (!c.enabled) return false;
    if (mode === 'FIFA') return c.sportType === 'FIFA';
    if (mode === 'ESPORTS') return c.sportType === 'ESPORTS';
    // Séparation stricte des sports réels vs FIFA / Esports
    if (c.sportType === 'FIFA' || c.sportType === 'ESPORTS') return false;
    if (selectedSport !== 'ALL_REAL' && c.sportType !== selectedSport) {
      return false;
    }
    return true;
  });

  const normalizedSearch = (localFilterQuery || searchQuery)
    .trim()
    .toLowerCase();
  const favSet = new Set(user.favoriteIds ?? []);

  const todayKey = toLocalDateKey(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowKey = toLocalDateKey(tomorrowDate);
  const nowMs = Date.now();

  const baseFilteredMatches = matches.filter((m) => {
    // Isolation stricte FIFA/Esports vs Sports réels
    if (mode === 'FIFA') {
      if (m.sportType !== 'FIFA') return false;
    } else if (mode === 'ESPORTS') {
      if (m.sportType !== 'ESPORTS') return false;
    } else {
      if (m.sportType === 'FIFA' || m.sportType === 'ESPORTS' || m.isVirtual) {
        return false;
      }
      if (selectedSport !== 'ALL_REAL' && m.sportType !== selectedSport) {
        return false;
      }
    }

    if (selectedCompId !== 'ALL' && m.competitionId !== selectedCompId) {
      return false;
    }

    if (dateFilter !== 'ALL') {
      const mKey = toLocalDateKey(new Date(m.kickoffAt));
      if (dateFilter === 'TODAY' && mKey !== todayKey) return false;
      if (dateFilter === 'TOMORROW' && mKey !== tomorrowKey) return false;
    }

    if (oddsFilter === 'FAVORITES' && !favSet.has(m.id)) return false;
    if (oddsFilter === 'SAFE') {
      if (!m.markets.some((mk) => mk.category === 'MATCH_RESULT' && mk.odds < 1.8)) {
        return false;
      }
    } else if (oddsFilter === 'BALANCED') {
      if (
        !m.markets.some(
          (mk) =>
            mk.category === 'MATCH_RESULT' && mk.odds >= 1.8 && mk.odds <= 2.6
        )
      ) {
        return false;
      }
    } else if (oddsFilter === 'HIGH') {
      if (!m.markets.some((mk) => mk.category === 'MATCH_RESULT' && mk.odds > 2.6)) {
        return false;
      }
    } else if (oddsFilter === 'GOALS_25') {
      if (
        !m.markets.some((mk) =>
          mk.selectionLabel.toLowerCase().includes('2,5 buts')
        )
      ) {
        return false;
      }
    }

    if (normalizedSearch) {
      const tokens = normalizedSearch.split(/\s+/).filter(Boolean);
      const hay = [
        m.homeTeam,
        m.awayTeam,
        m.competitionName,
        m.sportType,
        m.edition,
        ...m.players,
        ...m.markets.map((mk) => `${mk.marketName} ${mk.selectionLabel}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!tokens.every((tok) => hay.includes(tok))) return false;
    }
    return true;
  });

  // JAMAIS de matchs déjà passés dans Ouverts / À venir
  const upcomingMatches = baseFilteredMatches.filter(
    (m) =>
      (m.status === 'SCHEDULED' || m.status === 'OPEN') &&
      new Date(m.kickoffAt).getTime() > nowMs
  );
  const liveMatches = baseFilteredMatches.filter(
    (m) => m.status === 'RUNNING' || m.status === 'LIVE'
  );
  const finishedMatches = baseFilteredMatches.filter(
    (m) =>
      m.status === 'FINISHED' ||
      m.status === 'CLOSED' ||
      m.status === 'SETTLED' ||
      m.status === 'SUSPENDED' ||
      m.status === 'CANCELLED' ||
      m.status === 'POSTPONED' ||
      m.status === 'INTERRUPTED'
  );

  const effectiveTab = mode === 'LIVE' ? 'LIVE' : matchTab;
  const filteredMatches =
    effectiveTab === 'LIVE'
      ? liveMatches
      : effectiveTab === 'UPCOMING'
        ? upcomingMatches
        : finishedMatches;

  const multiviewMatches = matches.filter((m) => multiviewIds.includes(m.id));
  const isStaff = user.role === 'admin' || user.role === 'developer';

  const kellyBankroll = user.availableFcfa > 0 ? user.availableFcfa : 10000;
  const kellyCalcStake = calcQuarterKellyStake(
    kellyBankroll,
    Number(kellyOddsInput) || 2,
    Number(kellyWinProbInput) || 50
  );

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6">
      {/* Bannière Accueil pure solide */}
      {mode === 'HOME' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 rounded-2xl overflow-hidden border border-[#1E293B] bg-[#0D1526] text-[#FFFFFF] grid grid-cols-1 sm:grid-cols-12">
            <div className="sm:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-[11px] font-extrabold uppercase tracking-wider">
                  <Trophy className="w-3.5 h-3.5 text-[#FACC15]" aria-hidden="true" />
                  <span>INDUFUKUBET · Direct &amp; Mode TV</span>
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
                  Pariez en direct sur les matchs du jour.
                </h1>
                <p className="text-xs sm:text-sm text-[#CBD5E1]">
                  Football, Basketball, Tennis, Hockey en temps réel avec Mode TV,
                  logos officiels et Cash Out instantané en FCFA.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('LIVE')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs sm:text-sm font-extrabold cursor-pointer min-h-[42px]"
                >
                  <Radio className="w-4 h-4" aria-hidden="true" />
                  <span>Direct Live ({liveMatches.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('CASINO')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs sm:text-sm font-extrabold cursor-pointer min-h-[42px]"
                >
                  <Dices className="w-4 h-4" aria-hidden="true" />
                  <span>Aviator &amp; Casino</span>
                </button>
                {onOpenAiAssistant && (
                  <button
                    type="button"
                    onClick={onOpenAiAssistant}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#1E293B] hover:bg-[#334155] text-[#FFFFFF] text-xs sm:text-sm font-bold cursor-pointer min-h-[42px]"
                  >
                    <Bot className="w-4 h-4" aria-hidden="true" />
                    <span>Assistant IA</span>
                  </button>
                )}
              </div>
            </div>

            <div className="sm:col-span-5 min-h-[160px] sm:min-h-full">
              <img
                src={stadiumLiveHeroImg}
                alt="Stade nocturne INDUFUKUBET"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl overflow-hidden border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] flex flex-col justify-between">
            <div className="h-24 w-full overflow-hidden">
              <img
                src={basketballHeroImg}
                alt="Arène Basketball NBA et multi-sports"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#D91B24]">
                  Mon Portefeuille FCFA
                </div>
                <div className="font-mono-tabular text-2xl sm:text-3xl font-extrabold text-[#111827]">
                  {formatFcfa((user.availableFcfa ?? 0) + (user.playOnlyFcfa ?? 0))}
                </div>
                <div className="text-xs text-[#4B5563] font-mono-tabular">
                  Retirable : <strong className="text-[#059669]">{formatFcfa(user.availableFcfa)}</strong>
                  {(user.playOnlyFcfa ?? 0) > 0 && (
                    <>
                      {' '}· Jeu uniq. :{' '}
                      <strong className="text-[#D97706]">{formatFcfa(user.playOnlyFcfa ?? 0)}</strong>
                    </>
                  )}
                  {' '}· Bonus :{' '}
                  <strong className="text-[#111827]">{formatFcfa(user.bonusFcfa)}</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onOpenRecharge}
                  className="px-3 py-2.5 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-xs font-extrabold cursor-pointer text-center"
                >
                  Déposer FCFA
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('LOBBY')}
                  className="px-3 py-2.5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-[#FFFFFF] text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1"
                >
                  <span>Jeux &amp; Duels</span>
                  <Swords className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Bannière FIFA / Esports strictement isolée */}
      {isEsportsOrFifa && (
        <section
          className={`rounded-2xl border overflow-hidden grid grid-cols-1 lg:grid-cols-12 ${theme.cardClass}`}
        >
          <div className="lg:col-span-7 p-4 sm:p-6 space-y-3 flex flex-col justify-center">
            <div
              className={`text-xs font-bold uppercase tracking-wider ${theme.accentTextClass}`}
            >
              Zone Virtuelle Isolée · Séparée des matchs officiels
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
              {mode === 'FIFA'
                ? 'FIFA / EA SPORTS FC 24'
                : 'Tournois Esports & Simulations'}
            </h1>
            <p className={`text-xs sm:text-sm ${theme.textSecondaryClass}`}>
              Compétitions eFootball et tournois Esports en environnement séparé
              des sports réels.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onNavigate('FIFA')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  mode === 'FIFA'
                    ? theme.accentBgClass
                    : theme.buttonSecondaryClass
                }`}
              >
                <Gamepad2 className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
                FIFA / FC 24
              </button>
              <button
                type="button"
                onClick={() => onNavigate('ESPORTS')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  mode === 'ESPORTS'
                    ? theme.accentBgClass
                    : theme.buttonSecondaryClass
                }`}
              >
                Esports
              </button>
            </div>
          </div>
          <div className="lg:col-span-5 relative min-h-[160px]">
            <img
              src={esportsHeroImg}
              alt="Arène FIFA EA SPORTS FC 24 et Esports"
              className="w-full h-full object-cover"
            />
          </div>
        </section>
      )}

      {/* En-tête de section & Bouton Actualisation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight flex items-center gap-2">
            {mode === 'LIVE' && (
              <Radio className="w-5 h-5 text-red-600" aria-hidden="true" />
            )}
            <span>
              {mode === 'LIVE'
                ? 'Matchs en Direct (Live & Mode TV)'
                : mode === 'HOME'
                  ? 'Affiches & Cotes du Jour'
                  : mode === 'SPORTS'
                    ? 'Sports · Football, Basket, Tennis, Hockey'
                    : mode === 'FIFA'
                      ? 'FIFA / EA SPORTS FC 24'
                      : 'Esports'}
            </span>
          </h2>
          <p className={`text-xs mt-0.5 ${theme.textSecondaryClass}`}>
            {filteredMatches.length} rencontre(s) affichée(s) · Heure locale ·
            Format : <strong>{oddsFormat}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenProposalModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-3.5 py-2 text-xs sm:text-sm font-bold cursor-pointer min-h-[40px]"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Proposer un match &amp; cotes</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[40px] disabled:opacity-60 ${theme.buttonSecondaryClass}`}
          >
            <RefreshCw
              className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Actualiser les matchs</span>
          </button>
        </div>
      </div>

      {/* Sous-onglets Sportsbook (Zéro P2P) */}
      {!isEsportsOrFifa && mode !== 'LIVE' && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {(
            [
              ['MATCHS', 'Matchs & Direct'],
              ['LOTO', 'Grilles Loto Foot'],
              ['LEAGUES', 'Ligues Privées'],
              ['ANALYTICS', 'Missions & ROI'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                section === id ? theme.accentBgClass : theme.buttonSecondaryClass
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B9141C]"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${theme.accentSoftClass}`}
        >
          {message}
        </div>
      )}

      {/* Grille 8/4 Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {section === 'MATCHS' && (
            <>
              {/* Filtres Sports réels en pilules solides (Noir actif / Blanc inactif) */}
              {!isEsportsOrFifa && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  {REAL_SPORTS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        setSelectedSport(sp.id);
                        setSelectedCompId('ALL');
                      }}
                      className={`px-3.5 py-2 rounded-full border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] ${
                        selectedSport === sp.id
                          ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                          : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Recherche + Filtres Date (Fuseau horaire local) + Cotes */}
              <div
                className={`rounded-2xl border p-3.5 space-y-2.5 ${theme.cardClass}`}
              >
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search
                      className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 opacity-60"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={localFilterQuery}
                      onChange={(e) => setLocalFilterQuery(e.target.value)}
                      placeholder="Rechercher une équipe, ligue, joueur..."
                      className={`w-full rounded-xl border pl-9 pr-3 py-2 text-xs sm:text-sm ${theme.inputClass}`}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Calendar
                      className="w-4 h-4 opacity-60 hidden sm:block"
                      aria-hidden="true"
                    />
                    {(
                      [
                        ['ALL', 'Toutes dates'],
                        ['TODAY', "Aujourd'hui"],
                        ['TOMORROW', 'Demain'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setDateFilter(id)}
                        className={`px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          dateFilter === id
                            ? theme.accentBgClass
                            : theme.buttonSecondaryClass
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
                  {(
                    [
                      ['ALL', 'Tous'],
                      ['FAVORITES', `Favoris (${favSet.size})`],
                      ['SAFE', 'Cotes < 1.80'],
                      ['BALANCED', '1.80–2.60'],
                      ['HIGH', 'Grosses > 2.60'],
                      ['GOALS_25', '+2,5 buts'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setOddsFilter(id)}
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        oddsFilter === id
                          ? theme.accentBgClass
                          : theme.buttonSecondaryClass
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Filtres Compétitions */}
              {visibleCompetitions.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCompId('ALL')}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedCompId === 'ALL'
                        ? theme.accentBgClass
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    Toutes ligues ({visibleCompetitions.length})
                  </button>
                  {visibleCompetitions.map((comp) => (
                    <button
                      key={comp.id}
                      type="button"
                      onClick={() => setSelectedCompId(comp.id)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCompId === comp.id
                          ? theme.accentBgClass
                          : theme.buttonSecondaryClass
                      }`}
                    >
                      {comp.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Multiview Écran Partagé */}
              {multiviewMatches.length > 0 && (
                <section
                  className={`rounded-2xl border p-4 space-y-3 ${theme.cardClass}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-display font-bold text-sm">
                      <LayoutGrid
                        className="w-4 h-4 text-emerald-600"
                        aria-hidden="true"
                      />
                      <span>
                        Multiview ({multiviewMatches.length}/4 matchs suivis)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMultiviewIds([])}
                      className="text-xs underline text-red-500 font-semibold cursor-pointer"
                    >
                      Fermer
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {multiviewMatches.map((mm) => {
                      const mainOdds = mm.markets
                        .filter((x) => x.category === 'MATCH_RESULT')
                        .slice(0, 3);
                      return (
                        <div
                          key={`mv-${mm.id}`}
                          className={`rounded-xl border p-3 space-y-2 text-xs ${theme.cardMutedClass}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold truncate">
                              {mm.homeTeam} vs {mm.awayTeam}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleMultiview(mm.id)}
                              className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
                            >
                              Retirer
                            </button>
                          </div>
                          <div className="flex items-center justify-between font-mono-tabular">
                            <span>
                              Score :{' '}
                              <strong>
                                {mm.homeScore ?? 0} : {mm.awayScore ?? 0}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => setTvMatch(mm)}
                              className="inline-flex items-center gap-1 underline font-bold cursor-pointer"
                            >
                              <Tv className="w-3 h-3" aria-hidden="true" />
                              Mode TV
                            </button>
                          </div>
                          {mainOdds.length > 0 && (
                            <div className="grid grid-cols-3 gap-1">
                              {mainOdds.map((mk) => (
                                <button
                                  key={`${mk.marketName}-${mk.selectionLabel}`}
                                  type="button"
                                  disabled={Boolean(mm.marketLocked)}
                                  onClick={() => onToggleSelection(mk)}
                                  className={`rounded-lg px-1.5 py-1 text-[11px] font-mono-tabular font-bold truncate ${
                                    mm.marketLocked
                                      ? 'bg-[#E5E7EB] text-[#6B7280] cursor-not-allowed'
                                      : 'bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 cursor-pointer'
                                  }`}
                                >
                                  {mm.marketLocked
                                    ? 'Verrouillé'
                                    : formatDisplayOdds(mk.odds, oddsFormat)}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Sélecteur Ouverts / En direct / Terminés (sauf mode LIVE dédié) */}
              {mode !== 'LIVE' && (
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setMatchTab('UPCOMING')}
                    className={`rounded-xl border p-2.5 sm:p-3 text-center cursor-pointer transition-all ${
                      effectiveTab === 'UPCOMING'
                        ? `${theme.accentBgClass} font-bold shadow-xs`
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    <div className="text-[11px] sm:text-xs uppercase tracking-wider font-semibold">
                      À venir
                    </div>
                    <div className="font-display text-base sm:text-lg font-extrabold font-mono-tabular">
                      {upcomingMatches.length}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchTab('LIVE')}
                    className={`rounded-xl border p-2.5 sm:p-3 text-center cursor-pointer transition-all ${
                      effectiveTab === 'LIVE'
                        ? 'bg-red-600 text-white border-red-600 font-bold shadow-xs'
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    <div className="text-[11px] sm:text-xs uppercase tracking-wider font-semibold">
                      En direct
                    </div>
                    <div className="font-display text-base sm:text-lg font-extrabold font-mono-tabular">
                      {liveMatches.length}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchTab('FINISHED')}
                    className={`rounded-xl border p-2.5 sm:p-3 text-center cursor-pointer transition-all ${
                      effectiveTab === 'FINISHED'
                        ? `${theme.accentBgClass} font-bold shadow-xs`
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    <div className="text-[11px] sm:text-xs uppercase tracking-wider font-semibold">
                      Terminés / Clos
                    </div>
                    <div className="font-display text-base sm:text-lg font-extrabold font-mono-tabular">
                      {finishedMatches.length}
                    </div>
                  </button>
                </div>
              )}

              {/* Catégories de marchés */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {MARKET_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedMarketCat(cat.id)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedMarketCat === cat.id
                        ? theme.accentBgClass
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {betBuilderMode && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-xs font-semibold flex items-center gap-2 text-[#92400E]">
                  <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Mode MyMatch Bet Builder actif : combinez plusieurs marchés
                    sur un même match.
                  </span>
                </div>
              )}

              {aiRecommendations.length > 0 && mode !== 'LIVE' && (
                <section className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-display font-bold text-sm text-[#111827]">
                      <Sparkles
                        className="w-4 h-4 text-[#D91B24]"
                        aria-hidden="true"
                      />
                      <span>Combinés IA personnalisés</span>
                    </div>
                    <span className="text-[11px] font-semibold text-[#4B5563]">
                      Matchs officiels du jour
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {aiRecommendations.map((rec, idx) => (
                      <div
                        key={`airec-${idx}`}
                        className="rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 font-bold text-[#111827]">
                          <span className="truncate">{rec.title}</span>
                          <span className="px-2 py-0.5 rounded bg-[#FACC15] text-[#111827] font-mono-tabular font-extrabold shrink-0">
                            x{rec.combinedOdds.toFixed(2)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#4B5563]">
                          {rec.rationale}
                        </p>
                        <div className="space-y-0.5 text-[11px] text-[#111827]">
                          {rec.selections.map((s, sIdx) => (
                            <div key={sIdx} className="truncate">
                              • {s.matchLabel} : <strong>{s.selectionLabel}</strong> (
                              {formatDisplayOdds(s.odds, oddsFormat)})
                            </div>
                          ))}
                        </div>
                        {onLoadSelections && (
                          <button
                            type="button"
                            onClick={() => {
                              onLoadSelections(rec.selections);
                              setMessage(
                                `Combiné IA « ${rec.title} » chargé dans votre coupon !`
                              );
                            }}
                            className="w-full rounded-lg bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] py-1.5 px-3 font-bold cursor-pointer"
                          >
                            Charger dans le coupon
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {filteredMatches.length === 0 ? (
                <div
                  className={`rounded-2xl border p-6 sm:p-8 text-center space-y-3 ${theme.cardClass}`}
                >
                  <p className="font-display text-lg font-bold">
                    {normalizedSearch
                      ? 'Aucun match ne correspond à votre recherche'
                      : effectiveTab === 'LIVE'
                        ? 'Aucun match en direct validé pour le moment'
                        : effectiveTab === 'FINISHED'
                          ? 'Aucun résultat publié pour le moment'
                          : 'Aucune rencontre disponible actuellement'}
                  </p>
                  <p
                    className={`text-sm max-w-lg mx-auto ${theme.textSecondaryClass}`}
                  >
                    {normalizedSearch
                      ? `Aucun résultat pour « ${localFilterQuery || searchQuery} ». Modifiez votre saisie ou réinitialisez les filtres.`
                      : 'Seules les rencontres vérifiées et approuvées par la supervision INDUFUKUBET sont publiées ici.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {(normalizedSearch ||
                      selectedCompId !== 'ALL' ||
                      selectedSport !== 'ALL_REAL' ||
                      oddsFilter !== 'ALL' ||
                      dateFilter !== 'ALL') && (
                      <button
                        type="button"
                        onClick={() => {
                          setLocalFilterQuery('');
                          setSelectedCompId('ALL');
                          setSelectedSport('ALL_REAL');
                          setOddsFilter('ALL');
                          setDateFilter('ALL');
                        }}
                        className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                      >
                        Réinitialiser les filtres
                      </button>
                    )}
                    {effectiveTab !== 'UPCOMING' && mode !== 'LIVE' && (
                      <button
                        type="button"
                        onClick={() => setMatchTab('UPCOMING')}
                        className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                      >
                        Voir les matchs à venir
                      </button>
                    )}
                    {isStaff && (
                      <button
                        type="button"
                        onClick={() => onNavigate('ADMIN')}
                        className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
                      >
                        Ouvrir la file de validation Super Admin
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredMatches.map((m) => {
                    const isLive = m.status === 'LIVE' || m.status === 'RUNNING';
                    const isFinished =
                      m.status === 'FINISHED' || m.status === 'SETTLED';
                    const preMatchExpired =
                      (m.status === 'SCHEDULED' || m.status === 'OPEN') &&
                      new Date(m.kickoffAt).getTime() <= Date.now();
                    const isBettable =
                      !preMatchExpired &&
                      (m.status === 'SCHEDULED' ||
                        m.status === 'OPEN' ||
                        isLive);

                    const catMarkets = m.markets.filter(
                      (mk) => mk.category === selectedMarketCat
                    );
                    const displayedMarkets = expandedMarketsMatchIds[m.id]
                      ? m.markets
                      : catMarkets;
                    const missingReason =
                      m.marketReasons?.[selectedMarketCat] ||
                      'Cotes officielles non publiées pour ce marché.';
                    const showProfiles = Boolean(
                      expandedMatchIds[m.id] || isEsportsOrFifa
                    );
                    const isFavorite = favSet.has(m.id);
                    const isPinnedMv = multiviewIds.includes(m.id);
                    const isSpeaking = audioMatchId === m.id;

                    const firstMarketName = displayedMarkets[0]?.marketName;
                    const firstGroupOdds = firstMarketName
                      ? displayedMarkets
                          .filter((x) => x.marketName === firstMarketName)
                          .map((x) => x.odds)
                      : [];
                    const marketMargin = calcMarketMarginPercent(firstGroupOdds);

                    // Carte sombre solide Betclic pour matchs EN DIRECT (zéro transparence)
                    const isLocked = Boolean(m.marketLocked);
                    if (isLive) {
                      return (
                        <article
                          key={m.id}
                          className="rounded-2xl border border-[#1E293B] bg-[#0D1526] text-[#FFFFFF] p-4 sm:p-5 space-y-3.5 shadow-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded bg-[#1E293B] text-[10px] font-bold uppercase text-[#FACC15] shrink-0">
                                {getSportLabel(m.sportType)}
                              </span>
                              {m.controlMode === 'MANUAL' && (
                                <span className="px-1.5 py-0.5 rounded bg-[#334155] text-[10px] font-bold text-[#FDE68A] shrink-0">
                                  MANUEL
                                </span>
                              )}
                              <span className="font-semibold text-[#E2E8F0] truncate">
                                {m.competitionName}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <MatchChronometer
                                kickoffAt={m.kickoffAt}
                                elapsedTime={m.elapsedTime}
                                matchPeriod={m.matchPeriod}
                                darkPill
                              />
                              {m.matchPeriod && (
                                <span className="text-[11px] font-bold text-[#F87171]">
                                  {m.matchPeriod}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Équipes avec vrais logos + Pilule Score centrale solide */}
                          <div className="flex items-center justify-between gap-2 sm:gap-4 py-1">
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <TeamCrest
                                name={m.homeTeam}
                                logoUrl={m.homeLogoUrl}
                                size="md"
                              />
                              <span className="font-display text-sm sm:text-base font-bold truncate">
                                {m.homeTeam}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="px-3.5 py-1 rounded-xl bg-[#1E293B] border border-[#334155] font-mono-tabular text-lg sm:text-xl font-extrabold">
                                {m.homeScore ?? 0} - {m.awayScore ?? 0}
                              </div>
                              {m.redCards !== null && m.redCards > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#D91B24] text-[#FFFFFF] text-[10px] font-bold">
                                  {m.redCards}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0 text-right">
                              <span className="font-display text-sm sm:text-base font-bold truncate">
                                {m.awayTeam}
                              </span>
                              <TeamCrest
                                name={m.awayTeam}
                                logoUrl={m.awayLogoUrl}
                                size="md"
                              />
                            </div>
                          </div>

                          {isLocked && (
                            <div className="rounded-xl border border-[#D91B24] bg-[#7F1D1D] px-3.5 py-2 text-xs font-bold text-[#FFFFFF] flex items-center gap-2">
                              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>
                                {m.lockReason ||
                                  'Marchés momentanément verrouillés (action critique en direct).'}
                              </span>
                            </div>
                          )}

                          {/* Boutons de cotes jaune pur #FACC15 */}
                          {displayedMarkets.length === 0 ? (
                            <div className="rounded-xl bg-[#111827] border border-[#1E293B] px-3.5 py-2.5 text-xs text-[#E2E8F0] flex items-center justify-between gap-2">
                              <span>{missingReason}</span>
                              {m.markets.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedMarketsMatchIds((p) => ({
                                      ...p,
                                      [m.id]: !p[m.id],
                                    }))
                                  }
                                  className="underline font-bold text-[#FACC15] cursor-pointer shrink-0"
                                >
                                  Voir ({m.markets.length})
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              {displayedMarkets.map((mk) => {
                                const picked = slip.some(
                                  (s) =>
                                    s.matchId === mk.matchId &&
                                    s.marketName === mk.marketName &&
                                    s.selectionLabel === mk.selectionLabel
                                );
                                return (
                                  <button
                                    key={`${mk.marketName}-${mk.selectionLabel}`}
                                    type="button"
                                    disabled={isLocked}
                                    onClick={() => onToggleSelection(mk)}
                                    className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 transition-colors min-h-[48px] ${
                                      isLocked
                                        ? 'bg-[#1E293B] text-[#94A3B8] border border-[#334155] cursor-not-allowed'
                                        : picked
                                          ? 'bg-[#D91B24] text-[#FFFFFF] ring-2 ring-[#FACC15] cursor-pointer'
                                          : 'bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] cursor-pointer'
                                    }`}
                                  >
                                    <div className="min-w-0 text-left">
                                      <div className="text-[10px] font-bold opacity-80 truncate">
                                        {mk.marketName}
                                      </div>
                                      <div className="text-xs font-extrabold truncate">
                                        {mk.selectionLabel}
                                      </div>
                                    </div>
                                    <span className="font-mono-tabular text-base font-extrabold shrink-0 inline-flex items-center gap-1">
                                      {isLocked ? (
                                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                      ) : (
                                        formatDisplayOdds(mk.odds, oddsFormat)
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Actions Live solides */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setTvMatch(m)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] font-bold cursor-pointer"
                              >
                                <MonitorPlay className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Regarder comme à la télé</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenMatchAnalysis(m)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#FACC15] font-bold cursor-pointer"
                              >
                                <Sparkles className="w-3 h-3" aria-hidden="true" />
                                <span>Analyse IA</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleFavorite(m.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                  isFavorite
                                    ? 'border-[#FACC15] bg-[#FACC15] text-[#111827] font-bold'
                                    : 'border-[#334155] bg-[#1E293B] text-[#E2E8F0] hover:bg-[#334155]'
                                }`}
                              >
                                <Star className="w-3 h-3" aria-hidden="true" />
                                <span>Favori</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleMultiview(m.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                  isPinnedMv
                                    ? 'border-[#10B981] bg-[#065F46] text-[#FFFFFF] font-bold'
                                    : 'border-[#334155] bg-[#1E293B] text-[#E2E8F0] hover:bg-[#334155]'
                                }`}
                              >
                                <LayoutGrid className="w-3 h-3" aria-hidden="true" />
                                <span>{isPinnedMv ? 'Épinglé' : 'Multiview'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleAudioCommentary(m)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#334155] bg-[#1E293B] hover:bg-[#334155] text-[#E2E8F0] cursor-pointer"
                              >
                                {isSpeaking ? (
                                  <VolumeX className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <Volume2 className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>{isSpeaking ? 'Stop' : 'Audio'}</span>
                              </button>
                            </div>
                            <div className="flex items-center gap-2 font-mono-tabular">
                              {m.maxStakeFcfa && m.maxStakeFcfa > 0 && (
                                <span className="text-[#F59E0B] font-bold">
                                  Mise max : {formatFcfa(m.maxStakeFcfa)}
                                </span>
                              )}
                              {m.markets.length > catMarkets.length && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedMarketsMatchIds((p) => ({
                                      ...p,
                                      [m.id]: !p[m.id],
                                    }))
                                  }
                                  className="text-[#FACC15] font-bold underline cursor-pointer"
                                >
                                  {expandedMarketsMatchIds[m.id]
                                    ? 'Réduire marchés'
                                    : `+${m.markets.length} cotes`}
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    }

                    // Carte blanche épurée pour matchs à venir / terminés
                    return (
                      <article
                        key={m.id}
                        className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 ${theme.cardClass}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div
                            className={`text-xs flex flex-wrap items-center gap-1.5 sm:gap-2 ${theme.textSecondaryClass}`}
                          >
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                                m.isVirtual
                                  ? 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]'
                                  : theme.accentSoftClass
                              }`}
                            >
                              {getSportLabel(m.sportType)}
                            </span>
                            <span className="font-semibold">
                              {m.competitionName}
                            </span>
                            <span className="font-mono-tabular">
                              ·{' '}
                              {new Date(m.kickoffAt).toLocaleString('fr-FR', {
                                weekday: 'short',
                                day: '2-digit',
                                month: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${
                                isFinished
                                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                                  : m.status === 'SUSPENDED' ||
                                      m.status === 'CANCELLED'
                                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                                    : theme.cardMutedClass
                              }`}
                            >
                              {getMatchStatusLabel(m.status)}
                            </span>
                            {m.homeScore !== null && m.awayScore !== null && (
                              <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white font-mono-tabular text-sm font-extrabold">
                                {m.homeScore} - {m.awayScore}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 flex-1 min-w-0">
                            <TeamCrest
                              name={m.homeTeam}
                              logoUrl={m.homeLogoUrl}
                              size="md"
                            />
                            <span className="font-display text-sm sm:text-base font-bold break-words">
                              {m.homeTeam}
                            </span>
                          </div>
                          <span
                            className={`text-xs font-bold shrink-0 ${theme.textSecondaryClass}`}
                          >
                            vs
                          </span>
                          <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0 text-right">
                            <span className="font-display text-sm sm:text-base font-bold break-words">
                              {m.awayTeam}
                            </span>
                            <TeamCrest
                              name={m.awayTeam}
                              logoUrl={m.awayLogoUrl}
                              size="md"
                            />
                          </div>
                        </div>

                        {m.statusReason && (
                          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-xs text-[#92400E]">
                            Information : {m.statusReason}
                          </div>
                        )}

                        {!isBettable || isLocked ? (
                          <div
                            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                              isLocked
                                ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B9141C] font-bold'
                                : theme.cardMutedClass
                            }`}
                          >
                            {isLocked && (
                              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {isLocked
                                ? m.lockReason ||
                                  'Marché suspendu temporairement par le contrôle sécurité.'
                                : preMatchExpired
                                  ? 'Coup d’envoi atteint : en attente du statut En Direct.'
                                  : `Paris clôturés (${getMatchStatusLabel(m.status)}).`}
                            </span>
                          </div>
                        ) : displayedMarkets.length === 0 ? (
                          <div
                            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${theme.cardMutedClass}`}
                          >
                            <span>{missingReason}</span>
                            {m.markets.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMarketsMatchIds((p) => ({
                                    ...p,
                                    [m.id]: !p[m.id],
                                  }))
                                }
                                className="underline font-bold cursor-pointer shrink-0"
                              >
                                Voir ({m.markets.length})
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {displayedMarkets.map((mk) => {
                              const picked = slip.some(
                                (s) =>
                                  s.matchId === mk.matchId &&
                                  s.marketName === mk.marketName &&
                                  s.selectionLabel === mk.selectionLabel
                              );
                              return (
                                <button
                                  key={`${mk.marketName}-${mk.selectionLabel}`}
                                  type="button"
                                  onClick={() => onToggleSelection(mk)}
                                  className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors min-h-[48px] ${
                                    picked
                                      ? 'bg-[#D91B24] text-[#FFFFFF] ring-2 ring-[#FACC15]'
                                      : 'bg-[#FACC15] hover:bg-[#EAB308] text-[#111827]'
                                  }`}
                                >
                                  <div className="min-w-0 text-left">
                                    <div className="text-[10px] font-bold opacity-80 truncate">
                                      {mk.marketName}
                                    </div>
                                    <div className="text-xs font-extrabold truncate">
                                      {mk.selectionLabel}
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="font-mono-tabular text-sm sm:text-base font-extrabold block">
                                      {formatDisplayOdds(mk.odds, oddsFormat)}
                                    </span>
                                    <span className="font-mono-tabular text-[10px] opacity-70 block">
                                      {calcImpliedProbPercent(mk.odds)}%
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div
                          className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[11px] ${theme.borderClass} ${theme.textSecondaryClass}`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleToggleFavorite(m.id)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold cursor-pointer ${
                                isFavorite
                                  ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309]'
                                  : theme.buttonSecondaryClass
                              }`}
                            >
                              <Star className="w-3 h-3" aria-hidden="true" />
                              <span>{isFavorite ? 'Favori' : 'Favoris'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setTvMatch(m)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                            >
                              <Tv className="w-3 h-3" aria-hidden="true" />
                              <span>Mode TV / Stats</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOpenMatchAnalysis(m)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#D91B24] font-bold cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" aria-hidden="true" />
                              <span>Analyse IA</span>
                            </button>
                            {m.playerProfiles.length > 0 && !isEsportsOrFifa && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMatchIds((p) => ({
                                    ...p,
                                    [m.id]: !p[m.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 font-semibold underline cursor-pointer"
                              >
                                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {showProfiles
                                    ? 'Masquer joueurs'
                                    : `Joueurs (${m.playerProfiles.length})`}
                                </span>
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2 font-mono-tabular">
                            {m.maxStakeFcfa && m.maxStakeFcfa > 0 && (
                              <span>Mise max : {formatFcfa(m.maxStakeFcfa)}</span>
                            )}
                            {marketMargin !== null && marketMargin > 0 && (
                              <span>· Marge {marketMargin}%</span>
                            )}
                            {m.oddsProvider && <span>· {m.oddsProvider}</span>}
                          </div>
                        </div>

                        {showProfiles && m.playerProfiles.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-1">
                            {m.playerProfiles.map((p) => (
                              <div
                                key={`${m.id}-${p.name}-${p.club}`}
                                className={`rounded-xl border p-2.5 flex items-center gap-2.5 ${theme.cardMutedClass}`}
                              >
                                {p.photoUrl ? (
                                  <img
                                    src={p.photoUrl}
                                    alt={p.name}
                                    referrerPolicy="no-referrer"
                                    className="w-10 h-10 rounded-lg object-cover shrink-0 border border-black/10"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-lg flex items-center justify-center font-display text-xs font-bold border border-current/20 shrink-0">
                                    {p.name.slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0 text-xs">
                                  <div className="font-bold truncate">
                                    {p.name}
                                  </div>
                                  <div className="opacity-80 truncate">
                                    {p.club} · {p.position}
                                  </div>
                                  <div className="font-mono-tabular text-[11px] opacity-70 truncate">
                                    {p.statsLabel}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* SECTION GRILLES LOTO FOOT */}
          {section === 'LOTO' && (
            <div className="space-y-4">
              <section
                className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}
              >
                <div>
                  <h3 className="font-display text-xl font-bold">
                    Grilles Loto Foot (Jackpot Collectif)
                  </h3>
                  <p className={`text-xs mt-1 ${theme.textSecondaryClass}`}>
                    Pronostiquez l’issue (1, N ou 2) de chaque affiche de la
                    grille pour remporter la cagnotte garantie.
                  </p>
                </div>

                {lotoGrids.length === 0 ? (
                  <p className={`text-xs ${theme.textSecondaryClass}`}>
                    Aucune grille Loto Foot ouverte actuellement.
                  </p>
                ) : (
                  lotoGrids.map((g) => {
                    const picks = lotoPicks[g.id] ?? {};
                    const allPicked =
                      g.matches.length > 0 &&
                      g.matches.every((gm) => Boolean(picks[gm.id]));
                    return (
                      <div
                        key={g.id}
                        className={`rounded-2xl border p-4 space-y-3 ${theme.cardMutedClass}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-display font-bold text-base">
                              {g.title}
                            </div>
                            <div className={`text-xs ${theme.textSecondaryClass}`}>
                              {g.description} · Clôture :{' '}
                              {new Date(g.closesAt).toLocaleString('fr-FR')}
                            </div>
                          </div>
                          <div className="text-right font-mono-tabular text-xs">
                            <div className="text-emerald-600 dark:text-emerald-400 font-extrabold text-sm">
                              Jackpot : {formatFcfa(g.jackpotFcfa)}
                            </div>
                            <div>
                              Mise grille :{' '}
                              <strong>{formatFcfa(g.entryFeeFcfa)}</strong>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          {g.matches.map((gm) => (
                            <div
                              key={gm.id}
                              className="rounded-xl border border-current/15 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-semibold">
                                {gm.homeTeam} vs {gm.awayTeam}
                              </span>
                              <div className="flex gap-1.5">
                                {(['1', 'N', '2'] as const).map((choice) => (
                                  <button
                                    key={choice}
                                    type="button"
                                    onClick={() =>
                                      setLotoPicks((p) => ({
                                        ...p,
                                        [g.id]: {
                                          ...(p[g.id] ?? {}),
                                          [gm.id]: choice,
                                        },
                                      }))
                                    }
                                    className={`w-9 h-9 rounded-lg border font-bold cursor-pointer ${
                                      picks[gm.id] === choice
                                        ? theme.accentBgClass
                                        : theme.buttonSecondaryClass
                                    }`}
                                  >
                                    {choice}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>

                        <button
                          type="button"
                          disabled={!allPicked || g.status !== 'OPEN'}
                          onClick={() => void handleEnterLotoGrid(g)}
                          className={`w-full rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer min-h-[42px] disabled:opacity-50 ${theme.accentBgClass}`}
                        >
                          Valider ma grille ({formatFcfa(g.entryFeeFcfa)})
                        </button>
                      </div>
                    );
                  })
                )}

                {lotoEntries.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-current/10 text-xs">
                    <div className="font-bold">Mes participations Loto Foot</div>
                    {lotoEntries.map((ent) => (
                      <div
                        key={ent.id}
                        className={`rounded-xl border p-2.5 flex items-center justify-between ${theme.cardMutedClass}`}
                      >
                        <div>
                          <strong>{ent.gridTitle || ent.gridId}</strong> ·{' '}
                          <span className="font-mono-tabular">{ent.id}</span>
                        </div>
                        <span className="font-mono-tabular font-bold">
                          {formatFcfa(ent.stakeFcfa)} · {ent.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* SECTION LIGUES PRIVÉES ENTRE AMIS */}
          {section === 'LEAGUES' && (
            <div className="space-y-4">
              <section
                className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}
              >
                <div>
                  <h3 className="font-display text-xl font-bold">
                    Ligues Privées de Pronostics entre Amis
                  </h3>
                  <p className={`text-xs mt-1 ${theme.textSecondaryClass}`}>
                    Créez votre ligue privée avec cagnotte ou rejoignez vos amis
                    via leur code d’invitation.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <form
                    onSubmit={handleCreateLeague}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${theme.cardMutedClass}`}
                  >
                    <div className="font-bold">Créer une ligue</div>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newLeagueName}
                      onChange={(e) => setNewLeagueName(e.target.value)}
                      placeholder="Nom (ex. Ligue Abidjan Pro)"
                      className={`w-full rounded-xl border px-3 py-2 ${theme.inputClass}`}
                    />
                    <input
                      type="number"
                      min="0"
                      value={newLeagueFee}
                      onChange={(e) => setNewLeagueFee(e.target.value)}
                      placeholder="Droit d’entrée FCFA (0 = gratuit)"
                      className={`w-full rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
                    />
                    <button
                      type="submit"
                      className={`w-full rounded-xl px-3 py-2 font-bold cursor-pointer min-h-[40px] ${theme.accentBgClass}`}
                    >
                      Créer ma ligue
                    </button>
                  </form>

                  <form
                    onSubmit={handleJoinLeague}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${theme.cardMutedClass}`}
                  >
                    <div className="font-bold">Rejoindre via code</div>
                    <input
                      type="text"
                      required
                      value={joinInviteCode}
                      onChange={(e) => setJoinInviteCode(e.target.value)}
                      placeholder="Code (ex. LDF-LG-A1B2)"
                      className={`w-full rounded-xl border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
                    />
                    <button
                      type="submit"
                      className={`w-full rounded-xl px-3 py-2 font-bold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
                    >
                      Rejoindre la ligue
                    </button>
                  </form>
                </div>

                <div className="space-y-3">
                  {leagues.length === 0 ? (
                    <p className={`text-xs ${theme.textSecondaryClass}`}>
                      Vous n’avez pas encore rejoint de ligue privée.
                    </p>
                  ) : (
                    leagues.map((lg) => (
                      <div
                        key={lg.id}
                        className={`rounded-xl border p-4 space-y-2.5 text-xs ${theme.cardMutedClass}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-display font-bold text-base">
                              {lg.name}
                            </div>
                            <div className="font-mono-tabular opacity-80">
                              Code : <strong>{lg.inviteCode}</strong> · Cagnotte :{' '}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {formatFcfa(lg.potFcfa)}
                              </strong>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(lg.inviteCode);
                              setMessage(`Code ${lg.inviteCode} copié !`);
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                          >
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copier code</span>
                          </button>
                        </div>
                        <div className="divide-y divide-current/10">
                          {lg.members.map((mb, idx) => (
                            <div
                              key={mb.userId}
                              className="py-1.5 flex items-center justify-between"
                            >
                              <span>
                                #{idx + 1} <strong>{mb.username}</strong>
                              </span>
                              <span className="font-mono-tabular">
                                {mb.points} pts ({mb.betsCount} paris)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          )}

          {/* SECTION MISSIONS & ANALYTICS ROI */}
          {section === 'ANALYTICS' && (
            <div className="space-y-4">
              {analytics?.antiTiltWarning && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  {analytics.antiTiltWarning}
                </div>
              )}

              <section
                className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}
              >
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5" aria-hidden="true" />
                  <h3 className="font-display text-xl font-bold">
                    Tableau Analytics ROI &amp; Bankroll
                  </h3>
                </div>

                {analytics && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div
                      className={`rounded-xl border p-3 ${theme.cardMutedClass}`}
                    >
                      <div className="opacity-75">ROI global</div>
                      <div
                        className={`font-mono-tabular text-lg font-extrabold ${
                          analytics.roiPercent >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-500'
                        }`}
                      >
                        {analytics.roiPercent >= 0 ? '+' : ''}
                        {analytics.roiPercent}%
                      </div>
                    </div>
                    <div
                      className={`rounded-xl border p-3 ${theme.cardMutedClass}`}
                    >
                      <div className="opacity-75">Taux de réussite</div>
                      <div className="font-mono-tabular text-lg font-extrabold">
                        {analytics.winRatePercent}%
                      </div>
                    </div>
                    <div
                      className={`rounded-xl border p-3 ${theme.cardMutedClass}`}
                    >
                      <div className="opacity-75">Profit net</div>
                      <div className="font-mono-tabular text-lg font-extrabold">
                        {formatFcfa(analytics.netProfitFcfa)}
                      </div>
                    </div>
                    <div
                      className={`rounded-xl border p-3 ${theme.cardMutedClass}`}
                    >
                      <div className="opacity-75">Cote moyenne</div>
                      <div className="font-mono-tabular text-lg font-extrabold">
                        {analytics.avgOdds.toFixed(2)}
                      </div>
                    </div>
                  </div>
                )}

                <div
                  className={`rounded-xl border p-4 space-y-2.5 text-xs ${theme.cardMutedClass}`}
                >
                  <div className="font-bold">
                    Simulateur de mise prudente (Critère de Kelly 1/4)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 items-end">
                    <div>
                      <label className="block mb-1 opacity-75">
                        Cote décimale
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="1.05"
                        value={kellyOddsInput}
                        onChange={(e) => setKellyOddsInput(e.target.value)}
                        className={`w-full rounded-lg border px-2.5 py-1.5 font-mono-tabular ${theme.inputClass}`}
                      />
                    </div>
                    <div>
                      <label className="block mb-1 opacity-75">
                        Probabilité estimée (%)
                      </label>
                      <input
                        type="number"
                        min="5"
                        max="95"
                        value={kellyWinProbInput}
                        onChange={(e) => setKellyWinProbInput(e.target.value)}
                        className={`w-full rounded-lg border px-2.5 py-1.5 font-mono-tabular ${theme.inputClass}`}
                      />
                    </div>
                    <div className="rounded-lg border border-current/15 px-3 py-2 font-mono-tabular">
                      Mise conseillée :{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {kellyCalcStake > 0
                          ? formatFcfa(kellyCalcStake)
                          : 'Aucune valeur'}
                      </strong>
                    </div>
                  </div>
                </div>
              </section>

              <section
                className={`rounded-2xl border p-5 space-y-3 ${theme.cardClass}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Award
                      className="w-5 h-5 text-amber-500"
                      aria-hidden="true"
                    />
                    <h3 className="font-display text-xl font-bold">
                      Missions &amp; Récompenses VIP
                    </h3>
                  </div>
                  <span className="font-mono-tabular text-xs font-bold">
                    {user.loyaltyPoints ?? 0} pts VIP
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {missions.map((ms) => (
                    <div
                      key={ms.code}
                      className={`rounded-xl border p-3.5 space-y-2 ${theme.cardMutedClass}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm">{ms.title}</div>
                          <div className={theme.textSecondaryClass}>
                            {ms.description}
                          </div>
                        </div>
                        <span className="font-mono-tabular font-bold text-amber-500 shrink-0">
                          +{formatFcfa(ms.rewardFcfa)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="font-mono-tabular">
                          Progression : {ms.progress} / {ms.target}
                        </span>
                        {ms.claimed ? (
                          <span className="text-emerald-600 font-bold">
                            Réclamée ✓
                          </span>
                        ) : ms.readyToClaim ? (
                          <button
                            type="button"
                            onClick={() => void handleClaimMission(ms.code)}
                            className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${theme.accentBgClass}`}
                          >
                            Réclamer
                          </button>
                        ) : (
                          <span className="opacity-65">En cours</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Colonne droite desktop : Coupon sticky */}
        <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-28">
          <CouponPanel
            theme={theme}
            user={user}
            config={config}
            slip={slip}
            tickets={tickets}
            betBuilderMode={betBuilderMode}
            onToggleBetBuilder={onToggleBetBuilder}
            onLoadSelections={onLoadSelections}
            onRemoveSelection={onRemoveSelection}
            onUpdateSelection={onUpdateSelection}
            onClearSlip={onClearSlip}
            onTicketPlaced={(updatedUser, newTicket) => {
              setTickets((prev) => [newTicket, ...prev]);
              onTicketPlaced(updatedUser, newTicket);
            }}
            onTicketUpdated={(updatedUser, updatedTicket) => {
              setTickets((prev) =>
                prev.map((t) => (t.id === updatedTicket.id ? updatedTicket : t))
              );
              onTicketUpdated?.(updatedUser, updatedTicket);
            }}
            onTicketDeleted={(ticketId, updatedUser) => {
              setTickets((prev) => prev.filter((t) => t.id !== ticketId));
              onTicketDeleted?.(ticketId, updatedUser);
            }}
            onUserUpdated={onUserUpdated}
            onOpenRecharge={onOpenRecharge}
          />
        </aside>
      </div>

      {tvMatch && (
        <LiveTvModal
          match={tvMatch}
          theme={theme}
          slip={slip}
          oddsFormat={oddsFormat}
          onToggleSelection={onToggleSelection}
          onClose={() => setTvMatch(null)}
        />
      )}

      {analysisMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Analyse IA ${analysisMatch.homeTeam} vs ${analysisMatch.awayTeam}`}
          className="fixed inset-0 z-50 bg-[#090D16] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase text-[#D91B24]">
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Assistant Statistique &amp; Analyse Avant-Match</span>
                </div>
                <h3 className="font-display text-lg font-extrabold">
                  {analysisMatch.homeTeam} vs {analysisMatch.awayTeam}
                </h3>
                <p className="text-xs text-[#4B5563]">
                  {analysisMatch.competitionName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAnalysisMatch(null)}
                aria-label="Fermer l’analyse IA"
                className="p-2 rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] hover:bg-[#E5E7EB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {analysisLoading ? (
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] p-4 text-xs text-[#4B5563]">
                Calcul des confrontations directes et statistiques officielles...
              </div>
            ) : analysisError ? (
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs font-semibold text-[#B9141C]">
                {analysisError}
              </div>
            ) : matchAnalysis ? (
              <div className="space-y-3 text-xs sm:text-sm">
                <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] p-3.5 leading-relaxed">
                  {matchAnalysis.summary}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3">
                    <div className="font-bold text-[#111827] mb-1">
                      Forme domicile
                    </div>
                    <div className="text-[#4B5563]">
                      {matchAnalysis.homeFormNote}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3">
                    <div className="font-bold text-[#111827] mb-1">
                      Forme extérieure
                    </div>
                    <div className="text-[#4B5563]">
                      {matchAnalysis.awayFormNote}
                    </div>
                  </div>
                </div>

                {matchAnalysis.keyStats.length > 0 && (
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] p-3.5 space-y-1 text-xs">
                    <div className="font-bold text-[#111827]">
                      Points clés vérifiés
                    </div>
                    {matchAnalysis.keyStats.map((st, idx) => (
                      <div key={idx} className="text-[#374151]">
                        • {st}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#6B7280]">
                  <span>{matchAnalysis.disclaimer}</span>
                  <span className="font-bold text-[#111827]">
                    {matchAnalysis.poweredBy}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
      {/* Modal Proposition de Match & Cotes Personnalisées par le Joueur */}
      {proposalModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Proposer un match et des cotes"
          className="fixed inset-0 z-50 bg-[#090D16] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-extrabold">
                  Proposer un match &amp; des cotes à l’Admin
                </h3>
                <p className="text-xs text-[#4B5563]">
                  Votre proposition arrive en statut EN_ATTENTE dans l’espace Super Admin avant publication.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProposalModalOpen(false)}
                aria-label="Fermer"
                className="p-2 rounded-xl border border-[#E5E7EB] bg-[#F4F5F7] hover:bg-[#E5E7EB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPlayerProposal} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={proposalSport}
                  onChange={(e) => setProposalSport(e.target.value as SportDivision)}
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2.5 font-semibold"
                >
                  <option value="FOOTBALL">Football</option>
                  <option value="BASKETBALL">Basketball</option>
                  <option value="TENNIS">Tennis</option>
                  <option value="VOLLEYBALL">Volleyball</option>
                  <option value="HOCKEY">Hockey</option>
                  <option value="ESPORTS">Esports</option>
                  <option value="FIFA">FIFA / FC 24</option>
                </select>
                <input
                  required
                  value={proposalCompName}
                  onChange={(e) => setProposalCompName(e.target.value)}
                  placeholder="Compétition (ex. Ligue 1)"
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2.5"
                />
                <input
                  required
                  value={proposalHomeTeam}
                  onChange={(e) => setProposalHomeTeam(e.target.value)}
                  placeholder="Équipe Domicile"
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2.5"
                />
                <input
                  required
                  value={proposalAwayTeam}
                  onChange={(e) => setProposalAwayTeam(e.target.value)}
                  placeholder="Équipe Extérieure"
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2.5"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  type="datetime-local"
                  required
                  value={proposalKickoff}
                  onChange={(e) => setProposalKickoff(e.target.value)}
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2 font-mono-tabular sm:col-span-2"
                />
                <input
                  type="number"
                  step="0.01"
                  min="1.02"
                  value={proposalHomeOdd}
                  onChange={(e) => setProposalHomeOdd(e.target.value)}
                  placeholder="Cote 1"
                  className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-3 py-2 font-mono-tabular"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="1.02"
                    value={proposalDrawOdd}
                    onChange={(e) => setProposalDrawOdd(e.target.value)}
                    placeholder="Cote N"
                    className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-2.5 py-2 font-mono-tabular"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="1.02"
                    value={proposalAwayOdd}
                    onChange={(e) => setProposalAwayOdd(e.target.value)}
                    placeholder="Cote 2"
                    className="rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] px-2.5 py-2 font-mono-tabular"
                  />
                </div>
              </div>

              {/* Cotes personnalisées illimitées */}
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    Marchés &amp; Cotes personnalisés ({proposalCustomMarkets.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProposalCustomMarkets((prev) => [
                        ...prev,
                        {
                          category: 'GOALS',
                          marketName: 'Total Buts +2.5',
                          selectionLabel: 'Plus de 2.5 buts',
                          odds: '1.85',
                        },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#0F172A] text-[#FFFFFF] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ajouter une cote</span>
                  </button>
                </div>

                {proposalCustomMarkets.map((cm, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                    <select
                      value={cm.category}
                      onChange={(e) =>
                        setProposalCustomMarkets((list) =>
                          list.map((item, i) =>
                            i === idx
                              ? { ...item, category: e.target.value as MarketCategoryId }
                              : item
                          )
                        )
                      }
                      className="sm:col-span-3 rounded-lg border border-[#D1D5DB] bg-[#FFFFFF] px-2 py-1.5"
                    >
                      {MARKET_CATEGORIES.map((mc) => (
                        <option key={mc.id} value={mc.id}>
                          {mc.label}
                        </option>
                      ))}
                    </select>
                    <input
                      value={cm.marketName}
                      onChange={(e) =>
                        setProposalCustomMarkets((list) =>
                          list.map((item, i) =>
                            i === idx ? { ...item, marketName: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Nom marché"
                      className="sm:col-span-4 rounded-lg border border-[#D1D5DB] bg-[#FFFFFF] px-2 py-1.5"
                    />
                    <input
                      value={cm.selectionLabel}
                      onChange={(e) =>
                        setProposalCustomMarkets((list) =>
                          list.map((item, i) =>
                            i === idx ? { ...item, selectionLabel: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Choix"
                      className="sm:col-span-3 rounded-lg border border-[#D1D5DB] bg-[#FFFFFF] px-2 py-1.5"
                    />
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        min="1.02"
                        value={cm.odds}
                        onChange={(e) =>
                          setProposalCustomMarkets((list) =>
                            list.map((item, i) =>
                              i === idx ? { ...item, odds: e.target.value } : item
                            )
                          )
                        }
                        className="w-full rounded-lg border border-[#D1D5DB] bg-[#FFFFFF] px-2 py-1.5 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setProposalCustomMarkets((list) =>
                            list.filter((_, i) => i !== idx)
                          )
                        }
                        aria-label="Retirer la cote"
                        className="p-1.5 rounded bg-[#FEE2E2] text-[#B9141C] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={submittingProposal}
                className="w-full min-h-[44px] rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] font-extrabold cursor-pointer"
              >
                {submittingProposal
                  ? 'Envoi en cours...'
                  : 'Soumettre ma proposition à l’Admin'}
              </button>
            </form>

            {/* Mes propositions */}
            <div className="pt-3 border-t border-[#E5E7EB] space-y-2 text-xs">
              <div className="font-extrabold">
                Mes propositions soumises ({myProposals.length})
              </div>
              {myProposals.length === 0 ? (
                <p className="text-[#4B5563]">
                  Aucune proposition soumise pour le moment.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {myProposals.map((pr) => (
                    <div
                      key={pr.id}
                      className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {pr.homeTeam} vs {pr.awayTeam} ({pr.markets.length} cotes)
                        </div>
                        <div className="text-[11px] text-[#4B5563]">
                          {pr.competitionName}
                          {pr.reviewNote ? ` · Note Admin : ${pr.reviewNote}` : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-bold shrink-0 ${
                          pr.approvalStatus === 'APPROUVE'
                            ? 'bg-[#10B981] text-[#080D1A]'
                            : pr.approvalStatus === 'REFUSE'
                              ? 'bg-[#D91B24] text-[#FFFFFF]'
                              : 'bg-[#F59E0B] text-[#111827]'
                        }`}
                      >
                        {pr.approvalStatus}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
