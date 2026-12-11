import { useEffect, useRef, useState } from 'react';
import {
  Coins,
  Flame,
  Plane,
  Sparkles,
  Trophy,
} from 'lucide-react';
import crashAviatorImg from '../assets/images/crash_aviator_hero_1796840175582.jpg';
import casinoSlotsImg from '../assets/images/casino_slots_showcase_1796840176457.jpg';
import casinoTableImg from '../assets/images/casino_table_showcase_1796840177212.jpg';
import { ThemeConfig } from '../data/themes';
import { CasinoRoundRecord, FinancialConfig, UserAccount } from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';
import { soundEngine } from '../utils/sound';

interface CasinoHubProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  onUserUpdated: (user: UserAccount) => void;
  onOpenRecharge: () => void;
}

type CasinoTab =
  | 'LOBBY'
  | 'CRASH'
  | 'SLOT'
  | 'ROULETTE'
  | 'BLACKJACK'
  | 'MINES'
  | 'SHOOTER'
  | 'LUCKY_NUMBER';

interface MinesRoundState {
  minesCount: number;
  bombIndices?: number[];
  hitBombIndex?: number;
  revealedIndices: number[];
  nextMultiplier?: number;
}

interface DetailedCasinoRound extends CasinoRoundRecord {
  state: Record<string, unknown>;
}

export function CasinoHub({
  theme,
  user,
  config,
  onUserUpdated,
  onOpenRecharge,
}: CasinoHubProps) {
  const [activeTab, setActiveTab] = useState<CasinoTab>('LOBBY');
  const [stakeFcfa, setStakeFcfa] = useState<number>(
    Math.max(100, config.minBetFcfa || 100)
  );
  const [useBonus, setUseBonus] = useState(false);

  const [rounds, setRounds] = useState<DetailedCasinoRound[]>([]);

  // Crash / Aviator states
  const [activeCrash, setActiveCrash] = useState<DetailedCasinoRound | null>(
    null
  );
  const [crashMultiplier, setCrashMultiplier] = useState<number>(1.0);
  const [autoCashoutInput, setAutoCashoutInput] = useState<string>('2.00');
  const [lastCrashResult, setLastCrashResult] =
    useState<DetailedCasinoRound | null>(null);
  const crashTimerRef = useRef<number | null>(null);

  // Mines / Shooter / Lucky
  const [activeMines, setActiveMines] = useState<DetailedCasinoRound | null>(
    null
  );
  const [lastFinishedMines, setLastFinishedMines] =
    useState<DetailedCasinoRound | null>(null);
  const [minesCount, setMinesCount] = useState<number>(5);

  const [activeShooter, setActiveShooter] =
    useState<DetailedCasinoRound | null>(null);
  const [lastFinishedShooter, setLastFinishedShooter] =
    useState<DetailedCasinoRound | null>(null);

  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([7]);
  const [lastLuckyResult, setLastLuckyResult] =
    useState<DetailedCasinoRound | null>(null);

  // Slot states
  const [slotReels, setSlotReels] = useState<string[]>(['🍒', '🍋', '7️⃣']);
  const [slotSpinning, setSlotSpinning] = useState(false);
  const [lastSlotResult, setLastSlotResult] =
    useState<DetailedCasinoRound | null>(null);

  // Roulette states
  const [rouletteBetType, setRouletteBetType] = useState<string>('RED');
  const [rouletteBetValue, setRouletteBetValue] = useState<string>('17');
  const [rouletteSpinning, setRouletteSpinning] = useState(false);
  const [lastRouletteResult, setLastRouletteResult] =
    useState<DetailedCasinoRound | null>(null);

  // Blackjack states
  const [activeBj, setActiveBj] = useState<DetailedCasinoRound | null>(null);
  const [bjPlayerScore, setBjPlayerScore] = useState<number>(0);
  const [bjDealerCard, setBjDealerCard] = useState<any>(null);
  const [lastBjResult, setLastBjResult] =
    useState<DetailedCasinoRound | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: 'win' | 'loss' | 'info';
    text: string;
  } | null>(null);

  const loadOverview = async () => {
    try {
      const res = await apiRequest<{
        activeMinesRound: DetailedCasinoRound | null;
        activeShooterRound: DetailedCasinoRound | null;
        activeBlackjackRound: DetailedCasinoRound | null;
        activeCrashRound?: DetailedCasinoRound | null;
        rounds: DetailedCasinoRound[];
      }>('/api/casino/overview');
      setActiveMines(res.activeMinesRound);
      setActiveShooter(res.activeShooterRound);
      setActiveBj(res.activeBlackjackRound);
      if (res.activeCrashRound) {
        setActiveCrash(res.activeCrashRound);
      }
      setRounds(res.rounds);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur chargement Casino.'
      );
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  // Boucle temps réel serveur pour Crash / Aviator
  useEffect(() => {
    if (!activeCrash || activeCrash.status !== 'ACTIVE') {
      if (crashTimerRef.current) {
        window.clearInterval(crashTimerRef.current);
        crashTimerRef.current = null;
      }
      return;
    }

    const pollFlight = async () => {
      try {
        const res = await apiRequest<{
          crashed: boolean;
          currentMultiplier: number;
          crashPoint?: number;
          autoCashedOut?: boolean;
          round: DetailedCasinoRound;
          user: UserAccount;
        }>('/api/casino/crash/poll', {
          method: 'POST',
          body: { roundId: activeCrash.id },
        });
        setCrashMultiplier(res.currentMultiplier);

        if (res.crashed) {
          soundEngine.playError();
          setActiveCrash(null);
          setLastCrashResult(res.round);
          onUserUpdated(res.user);
          setBanner({
            type: 'loss',
            text: `Crash à x${Number(res.crashPoint ?? res.currentMultiplier).toFixed(2)} ! Mise perdue.`,
          });
          void loadOverview();
        } else if (res.autoCashedOut) {
          soundEngine.playVictory();
          setActiveCrash(null);
          setLastCrashResult(res.round);
          onUserUpdated(res.user);
          setBanner({
            type: 'win',
            text: `Auto-Encaissement réussi à x${Number(res.round.multiplier).toFixed(2)} ! Gain : ${formatFcfa(res.round.payoutFcfa)}`,
          });
          void loadOverview();
        }
      } catch {
        // ignore transient poll error
      }
    };

    crashTimerRef.current = window.setInterval(() => {
      void pollFlight();
    }, 320);

    return () => {
      if (crashTimerRef.current) {
        window.clearInterval(crashTimerRef.current);
        crashTimerRef.current = null;
      }
    };
  }, [activeCrash?.id, activeCrash?.status]);

  const currentBalance = useBonus
    ? user.bonusFcfa
    : (user.availableFcfa ?? 0) + (user.playOnlyFcfa ?? 0);

  // --- CRASH / AVIATOR HANDLERS ---
  const handleStartCrash = async () => {
    setError(null);
    setBanner(null);
    setLastCrashResult(null);
    setLoading(true);
    try {
      const parsedAuto = Number(autoCashoutInput);
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/crash/start', {
        method: 'POST',
        body: {
          stakeFcfa,
          useBonusFcfa: useBonus,
          autoCashout:
            !Number.isNaN(parsedAuto) && parsedAuto >= 1.1 ? parsedAuto : null,
        },
      });
      soundEngine.playHint();
      setCrashMultiplier(1.0);
      setActiveCrash(res.round);
      onUserUpdated(res.user);
      void loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de lancer le vol Crash.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCashoutCrash = async () => {
    if (!activeCrash || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        crashed: boolean;
        multiplier: number;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/crash/cashout', {
        method: 'POST',
        body: { roundId: activeCrash.id },
      });
      onUserUpdated(res.user);
      setActiveCrash(null);
      setLastCrashResult(res.round);
      if (res.crashed) {
        soundEngine.playError();
        setBanner({
          type: 'loss',
          text: `Trop tard ! L'avion a crashé à x${res.multiplier.toFixed(2)}.`,
        });
      } else {
        soundEngine.playVictory();
        setBanner({
          type: 'win',
          text: `Encaissé à x${res.multiplier.toFixed(2)} ! Gain : ${formatFcfa(res.round.payoutFcfa)}.`,
        });
      }
      void loadOverview();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Encaissement impossible.'
      );
    } finally {
      setLoading(false);
    }
  };

  // --- MINES HANDLERS ---
  const handleStartMines = async () => {
    setError(null);
    setBanner(null);
    setLastFinishedMines(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/mines/start', {
        method: 'POST',
        body: { stakeFcfa, minesCount, useBonusFcfa: useBonus },
      });
      soundEngine.playHint();
      setActiveMines(res.round);
      onUserUpdated(res.user);
      void loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de démarrer le Déminage.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRevealMineTile = async (tileIndex: number) => {
    if (!activeMines || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        hitBomb: boolean;
        autoWon: boolean;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/mines/reveal', {
        method: 'POST',
        body: { roundId: activeMines.id, tileIndex },
      });
      onUserUpdated(res.user);
      if (res.hitBomb) {
        soundEngine.playError();
        setActiveMines(null);
        setLastFinishedMines(res.round);
        setBanner({
          type: 'loss',
          text: `Mine touchée ! Mise perdue (${formatFcfa(res.round.stakeFcfa)}).`,
        });
      } else if (res.autoWon) {
        soundEngine.playVictory();
        setActiveMines(null);
        setLastFinishedMines(res.round);
        setBanner({
          type: 'win',
          text: `Grille gagnée ! Gain : ${formatFcfa(res.round.payoutFcfa)}.`,
        });
      } else {
        soundEngine.playSuccess();
        setActiveMines(res.round);
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur révélation.');
    } finally {
      setLoading(false);
    }
  };

  const handleCashoutMines = async () => {
    if (!activeMines || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/mines/cashout', {
        method: 'POST',
        body: { roundId: activeMines.id },
      });
      soundEngine.playVictory();
      onUserUpdated(res.user);
      setActiveMines(null);
      setLastFinishedMines(res.round);
      setBanner({
        type: 'win',
        text: `Encaissé ! Gain : ${formatFcfa(res.round.payoutFcfa)}.`,
      });
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encaissement impossible.');
    } finally {
      setLoading(false);
    }
  };

  // --- SHOOTER HANDLERS ---
  const handleStartShooter = async () => {
    setError(null);
    setBanner(null);
    setLastFinishedShooter(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/shooter/start', {
        method: 'POST',
        body: { stakeFcfa, difficulty: 'NORMAL', useBonusFcfa: useBonus },
      });
      soundEngine.playHint();
      setActiveShooter(res.round);
      onUserUpdated(res.user);
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur démarrage tir.');
    } finally {
      setLoading(false);
    }
  };

  const handleKickZone = async (zone: number) => {
    if (!activeShooter || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        isGoal: boolean;
        finished: boolean;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/shooter/kick', {
        method: 'POST',
        body: { roundId: activeShooter.id, zone },
      });
      onUserUpdated(res.user);
      if (!res.isGoal) {
        soundEngine.playError();
        setActiveShooter(null);
        setLastFinishedShooter(res.round);
        setBanner({ type: 'loss', text: 'Arrêt du gardien ! Tir perdu.' });
      } else if (res.finished) {
        soundEngine.playVictory();
        setActiveShooter(null);
        setLastFinishedShooter(res.round);
        setBanner({
          type: 'win',
          text: `Séance gagnée ! Gain : ${formatFcfa(res.round.payoutFcfa)}.`,
        });
      } else {
        soundEngine.playSuccess();
        setActiveShooter(res.round);
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur tir.');
    } finally {
      setLoading(false);
    }
  };

  // --- LUCKY NUMBER HANDLERS ---
  const handleDrawLuckyNumber = async () => {
    if (selectedNumbers.length === 0 || loading) return;
    setError(null);
    setBanner(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        won: boolean;
        winningNumber: number;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/lucky/draw', {
        method: 'POST',
        body: { stakeFcfa, selectedNumbers, useBonusFcfa: useBonus },
      });
      onUserUpdated(res.user);
      setLastLuckyResult(res.round);
      if (res.won) {
        soundEngine.playVictory();
        setBanner({
          type: 'win',
          text: `Numéro ${res.winningNumber} tiré ! Gagné ${formatFcfa(res.round.payoutFcfa)}.`,
        });
      } else {
        soundEngine.playError();
        setBanner({
          type: 'loss',
          text: `Numéro ${res.winningNumber} tiré. Perdu.`,
        });
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur tirage.');
    } finally {
      setLoading(false);
    }
  };

  // --- SLOT HANDLERS ---
  const handleSpinSlot = async () => {
    setError(null);
    setBanner(null);
    setSlotSpinning(true);
    setLoading(true);
    try {
      const res = await apiRequest<{
        reels: string[];
        won: boolean;
        multiplier: number;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/slot/spin', {
        method: 'POST',
        body: { stakeFcfa, useBonusFcfa: useBonus },
      });
      setSlotReels(res.reels);
      onUserUpdated(res.user);
      setLastSlotResult(res.round);
      if (res.won) {
        soundEngine.playVictory();
        setBanner({
          type: 'win',
          text: `Machine à sous gagnante ! Gain : ${formatFcfa(res.round.payoutFcfa)} (${res.multiplier}x)`,
        });
      } else {
        soundEngine.playError();
        setBanner({ type: 'loss', text: 'Machine à sous : Raté.' });
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur Spin.');
    } finally {
      setSlotSpinning(false);
      setLoading(false);
    }
  };

  // --- ROULETTE HANDLERS ---
  const handlePlayRoulette = async () => {
    setError(null);
    setBanner(null);
    setRouletteSpinning(true);
    setLoading(true);
    try {
      const res = await apiRequest<{
        winningNumber: number;
        won: boolean;
        multiplier: number;
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/roulette/bet', {
        method: 'POST',
        body: {
          stakeFcfa,
          betType: rouletteBetType,
          betValue: rouletteBetValue,
          useBonusFcfa: useBonus,
        },
      });
      onUserUpdated(res.user);
      setLastRouletteResult(res.round);
      if (res.won) {
        soundEngine.playVictory();
        setBanner({
          type: 'win',
          text: `Roulette : Numéro ${res.winningNumber} ! Gagné ${formatFcfa(res.round.payoutFcfa)}.`,
        });
      } else {
        soundEngine.playError();
        setBanner({
          type: 'loss',
          text: `Roulette : Numéro ${res.winningNumber}. Perdu.`,
        });
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur Roulette.');
    } finally {
      setRouletteSpinning(false);
      setLoading(false);
    }
  };

  // --- BLACKJACK HANDLERS ---
  const handleStartBj = async () => {
    setError(null);
    setBanner(null);
    setLastBjResult(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        playerScore: number;
        dealerVisibleCard: any;
        user: UserAccount;
      }>('/api/casino/blackjack/start', {
        method: 'POST',
        body: { stakeFcfa, useBonusFcfa: useBonus },
      });
      setActiveBj(res.round);
      setBjPlayerScore(res.playerScore);
      setBjDealerCard(res.dealerVisibleCard);
      onUserUpdated(res.user);
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur Blackjack.');
    } finally {
      setLoading(false);
    }
  };

  const handleBjAction = async (action: 'HIT' | 'STAND') => {
    if (!activeBj || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        round: DetailedCasinoRound;
        user: UserAccount;
      }>('/api/casino/blackjack/action', {
        method: 'POST',
        body: { roundId: activeBj.id, action },
      });
      onUserUpdated(res.user);
      if (res.round.status !== 'ACTIVE') {
        setActiveBj(null);
        setLastBjResult(res.round);
        if (res.round.status === 'WON') {
          soundEngine.playVictory();
          setBanner({ type: 'win', text: `Blackjack : ${res.round.summary}` });
        } else {
          soundEngine.playError();
          setBanner({ type: 'loss', text: `Blackjack : ${res.round.summary}` });
        }
      } else {
        setActiveBj(res.round);
      }
      void loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur action.');
    } finally {
      setLoading(false);
    }
  };

  const minesToDisplay = activeMines ?? lastFinishedMines;
  const minesState = (minesToDisplay?.state ?? {}) as Partial<MinesRoundState>;
  const revealedSet = new Set(minesState.revealedIndices ?? []);

  // Courbe visuelle du multiplicateur Crash / Aviator
  const curveRatio = Math.min(1, Math.max(0, (crashMultiplier - 1) / 8));
  const planeX = 24 + curveRatio * 265;
  const planeY = 148 - Math.pow(curveRatio, 0.72) * 118;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p
            className={`text-xs font-bold uppercase tracking-wider ${theme.accentTextClass}`}
          >
            Casino INDUFUKUBET · Crash Aviator &amp; Studios
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
            Espace Casino &amp; Jeux Instantanés
          </h1>
        </div>

        <div
          className={`rounded-2xl border px-4 py-2.5 flex items-center gap-3 ${theme.cardClass}`}
        >
          <div>
            <div
              className={`text-[10px] uppercase font-semibold ${theme.textSecondaryClass}`}
            >
              {useBonus ? 'Solde Bonus' : 'Solde Réel Dispo'}
            </div>
            <div className="font-mono-tabular text-lg font-extrabold">
              {formatFcfa(currentBalance)}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenRecharge}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
          >
            Recharger
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-2xl border p-4 text-sm font-bold flex items-center justify-between ${
            banner.type === 'win'
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
              : banner.type === 'loss'
                ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B9141C]'
                : 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline cursor-pointer"
          >
            Fermer
          </button>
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

      {/* Onglets de catégories Casino en pilules solides */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            ['LOBBY', 'Pour toi'],
            ['CRASH', 'Crash / Aviator'],
            ['SLOT', 'Machine à sous'],
            ['ROULETTE', 'Roulette'],
            ['BLACKJACK', 'Blackjack 21'],
            ['MINES', 'Mines'],
            ['SHOOTER', 'Tir Buts'],
            ['LUCKY_NUMBER', 'Numéro Chance'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-4 py-2 rounded-full border text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === id
                ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* VITRINE "POUR TOI" SOLIDE SANS TRANSPARENCE */}
      {activeTab === 'LOBBY' && (
        <div className="space-y-6">
          {/* Bannière Vedette Aviator Crash solide */}
          <section className="rounded-3xl overflow-hidden border border-[#1E293B] bg-[#141414] text-[#FFFFFF] grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-6 h-56 md:h-auto">
              <img
                src={crashAviatorImg}
                alt="Crash Aviator INDUFUKUBET"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="md:col-span-6 p-6 sm:p-8 flex flex-col justify-center space-y-3 bg-[#141414]">
              <div className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-[11px] font-extrabold uppercase">
                <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                <span>#1 Le Top · Aviator</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
                Prends ton envol maintenant
              </h2>
              <p className="text-xs sm:text-sm text-[#D1D5DB]">
                Vise haut et attrape le multiplicateur idéal avant le crash.
                Encaissement instantané en FCFA à tout moment.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('CRASH')}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-sm font-extrabold cursor-pointer"
              >
                Jouer
              </button>
            </div>
          </section>

          {/* Le Top de la Semaine (cartes 100% opaques) */}
          <section className="space-y-3">
            <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#111827]">
              Le Top de la Semaine
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => setActiveTab('CRASH')}
                className="group relative rounded-2xl overflow-hidden border border-[#E5E7EB] bg-[#111827] text-left cursor-pointer flex flex-col"
              >
                <span className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-xs font-extrabold">
                  #1
                </span>
                <div className="h-40 w-full overflow-hidden">
                  <img
                    src={crashAviatorImg}
                    alt="Aviator Crash"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="p-3.5 bg-[#111827] text-[#FFFFFF] w-full">
                  <div className="font-display text-base font-extrabold">
                    Crash / Aviator
                  </div>
                  <div className="text-xs text-[#CBD5E1]">
                    Multiplicateur x1.00 à x50+
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('SLOT')}
                className="group relative rounded-2xl overflow-hidden border border-[#E5E7EB] bg-[#111827] text-left cursor-pointer flex flex-col"
              >
                <span className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-xs font-extrabold">
                  #2
                </span>
                <div className="h-40 w-full overflow-hidden">
                  <img
                    src={casinoSlotsImg}
                    alt="Machines à sous HD"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="p-3.5 bg-[#111827] text-[#FFFFFF] w-full">
                  <div className="font-display text-base font-extrabold">
                    Machine à sous 3D
                  </div>
                  <div className="text-xs text-[#CBD5E1]">
                    Jackpot jusqu’à x50
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('ROULETTE')}
                className="group relative rounded-2xl overflow-hidden border border-[#E5E7EB] bg-[#111827] text-left cursor-pointer flex flex-col"
              >
                <span className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-md bg-[#D91B24] text-[#FFFFFF] text-xs font-extrabold">
                  #3
                </span>
                <div className="h-40 w-full overflow-hidden">
                  <img
                    src={casinoTableImg}
                    alt="Roulette & Blackjack"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="p-3.5 bg-[#111827] text-[#FFFFFF] w-full">
                  <div className="font-display text-base font-extrabold">
                    Roulette &amp; Blackjack 21
                  </div>
                  <div className="text-xs text-[#CBD5E1]">
                    Tables officielles FCFA
                  </div>
                </div>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Configuration mise commune pour tous les jeux */}
      {activeTab !== 'LOBBY' && (
        <section
          className={`rounded-2xl border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 ${theme.cardClass}`}
        >
          <div className="flex items-center gap-3">
            <Coins
              className="w-5 h-5 text-amber-500 shrink-0"
              aria-hidden="true"
            />
            <div>
              <div className="text-xs font-semibold">Mise (FCFA)</div>
              <div className="flex flex-wrap gap-2 mt-1">
                {[100, 500, 1000, 5000, 10000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStakeFcfa(preset)}
                    className={`px-3 py-1 rounded-lg border text-xs font-mono-tabular font-bold cursor-pointer ${
                      stakeFcfa === preset
                        ? theme.accentBgClass
                        : theme.buttonSecondaryClass
                    }`}
                  >
                    {formatFcfa(preset)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="number"
              min={config.minBetFcfa}
              value={stakeFcfa}
              onChange={(e) =>
                setStakeFcfa(Math.max(0, Number(e.target.value) || 0))
              }
              className={`w-32 rounded-xl border px-3 py-2 text-sm font-mono-tabular ${theme.inputClass}`}
            />
            {config.bonusPlayEnabled && (
              <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={useBonus}
                  onChange={(e) => setUseBonus(e.target.checked)}
                />
                <span>Utiliser Bonus</span>
              </label>
            )}
          </div>
        </section>
      )}

      {/* JEU VEDETTE : CRASH / AVIATOR PRO (SOLIDE SANS TRANSPARENCE) */}
      {activeTab === 'CRASH' && (
        <section className="rounded-2xl border border-[#1E293B] bg-[#0D1526] text-[#FFFFFF] p-5 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#F87171]">
                <Plane className="w-4 h-4" aria-hidden="true" />
                <span>Aviator / Crash · Tirage Serveur CSPRNG</span>
              </div>
              <h2 className="font-display text-2xl font-extrabold">
                Envol &amp; Multiplicateur en Temps Réel
              </h2>
            </div>
            <div className="font-mono-tabular text-right">
              <div className="text-[11px] text-[#CBD5E1]">
                Multiplicateur actuel
              </div>
              <div
                className={`text-3xl sm:text-4xl font-extrabold ${
                  activeCrash
                    ? 'text-[#FACC15]'
                    : lastCrashResult?.status === 'WON'
                      ? 'text-[#34D399]'
                      : 'text-[#F87171]'
                }`}
              >
                x
                {activeCrash
                  ? crashMultiplier.toFixed(2)
                  : lastCrashResult
                    ? Number(lastCrashResult.multiplier || 1).toFixed(2)
                    : '1.00'}
              </div>
            </div>
          </div>

          {/* Radar de vol SVG solide */}
          <div className="rounded-2xl border border-[#1E293B] bg-[#090D16] overflow-hidden relative">
            <svg
              viewBox="0 0 320 170"
              className="w-full h-52 sm:h-64 block"
              role="img"
              aria-label="Trajectoire Aviator Crash"
            >
              <line
                x1="24"
                y1="148"
                x2="305"
                y2="148"
                stroke="#334155"
              />
              <line
                x1="24"
                y1="20"
                x2="24"
                y2="148"
                stroke="#334155"
              />
              <path
                d={`M 24 148 Q ${(24 + planeX) / 2} 148 ${planeX} ${planeY} L ${planeX} 148 Z`}
                fill="#450A0A"
              />
              <path
                d={`M 24 148 Q ${(24 + planeX) / 2} 148 ${planeX} ${planeY}`}
                fill="none"
                stroke="#D91B24"
                strokeWidth="3.5"
              />
              <circle
                cx={planeX}
                cy={planeY}
                r="8"
                fill="#FACC15"
                stroke="#FFFFFF"
                strokeWidth="2"
              />
            </svg>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-[#CBD5E1] mb-1">
                Auto-Encaissement (optionnel, ex. 2.00)
              </label>
              <input
                type="number"
                step="0.1"
                min="1.1"
                disabled={Boolean(activeCrash)}
                value={autoCashoutInput}
                onChange={(e) => setAutoCashoutInput(e.target.value)}
                className="w-full rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2.5 text-sm font-mono-tabular text-[#FFFFFF]"
              />
            </div>

            {!activeCrash ? (
              <button
                type="button"
                disabled={loading || stakeFcfa > currentBalance}
                onClick={() => void handleStartCrash()}
                className="sm:col-span-2 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-6 py-3 text-base font-extrabold cursor-pointer disabled:bg-[#7F1D1D]"
              >
                {loading
                  ? 'Décollage...'
                  : `Décoller (${formatFcfa(stakeFcfa)})`}
              </button>
            ) : (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleCashoutCrash()}
                className="sm:col-span-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] px-6 py-3 text-base font-extrabold cursor-pointer"
              >
                Encaisser maintenant ({formatFcfa(Math.floor(stakeFcfa * crashMultiplier))})
              </button>
            )}
          </div>
        </section>
      )}

      {/* JEU 1 : MACHINE À SOUS */}
      {activeTab === 'SLOT' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 text-center ${theme.cardClass}`}
        >
          <div>
            <h2 className="font-display text-2xl font-extrabold">
              Machine à Sous HD 3D
            </h2>
            <p className={`text-xs mt-1 ${theme.textSecondaryClass}`}>
              Alignez 3 symboles identiques pour remporter jusqu’à x50 !
            </p>
          </div>
          <div className="max-w-md mx-auto rounded-2xl border-4 border-[#F59E0B] bg-[#171717] p-6 flex items-center justify-center gap-4">
            {slotReels.map((sym, idx) => (
              <div
                key={idx}
                className={`w-24 h-28 rounded-xl bg-[#FFFFFF] text-[#111827] text-5xl flex items-center justify-center font-bold ${slotSpinning ? 'animate-bounce' : ''}`}
              >
                {sym}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={slotSpinning || stakeFcfa > currentBalance}
            onClick={() => void handleSpinSlot()}
            className={`max-w-sm mx-auto w-full rounded-2xl px-6 py-4 text-base font-extrabold cursor-pointer disabled:opacity-50 ${theme.accentBgClass}`}
          >
            {slotSpinning
              ? 'Rotation...'
              : `Tirer les rouleaux (${formatFcfa(stakeFcfa)})`}
          </button>
          {lastSlotResult && (
            <div
              className={`rounded-xl border p-4 text-xs font-mono-tabular ${theme.cardMutedClass}`}
            >
              Résultat : <strong>{lastSlotResult.summary}</strong> · Gain :{' '}
              {formatFcfa(lastSlotResult.payoutFcfa)}
            </div>
          )}
        </section>
      )}

      {/* JEU 2 : ROULETTE */}
      {activeTab === 'ROULETTE' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}
        >
          <div>
            <h2 className="font-display text-2xl font-extrabold">
              Roulette Européenne (0-36)
            </h2>
            <p className={`text-xs mt-1 ${theme.textSecondaryClass}`}>
              Misez sur la couleur, pair/impair ou un numéro exact.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mx-auto text-left text-xs">
            <div className="space-y-1">
              <label className="font-semibold">Type de pari</label>
              <select
                value={rouletteBetType}
                onChange={(e) => setRouletteBetType(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
              >
                <option value="RED">Rouge (x2)</option>
                <option value="BLACK">Noir (x2)</option>
                <option value="GREEN">Zéro / Vert (x35)</option>
                <option value="EVEN">Pair (x2)</option>
                <option value="ODD">Impair (x2)</option>
                <option value="NUMBER">Numéro exact (x35)</option>
              </select>
            </div>
            {rouletteBetType === 'NUMBER' && (
              <div className="space-y-1">
                <label className="font-semibold">Numéro (0 à 36)</label>
                <input
                  type="number"
                  min={0}
                  max={36}
                  value={rouletteBetValue}
                  onChange={(e) => setRouletteBetValue(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={rouletteSpinning || stakeFcfa > currentBalance}
            onClick={() => void handlePlayRoulette()}
            className={`max-w-sm mx-auto w-full rounded-2xl px-6 py-4 text-base font-extrabold cursor-pointer disabled:opacity-50 ${theme.accentBgClass}`}
          >
            {rouletteSpinning
              ? 'La bille tourne...'
              : `Lancer la Roulette (${formatFcfa(stakeFcfa)})`}
          </button>
          {lastRouletteResult && (
            <div
              className={`rounded-xl border p-4 text-xs font-mono-tabular max-w-xl mx-auto ${theme.cardMutedClass}`}
            >
              Résultat : <strong>{lastRouletteResult.summary}</strong> · Gain :{' '}
              {formatFcfa(lastRouletteResult.payoutFcfa)}
            </div>
          )}
        </section>
      )}

      {/* JEU 3 : BLACKJACK */}
      {activeTab === 'BLACKJACK' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 text-center ${theme.cardClass}`}
        >
          <div>
            <h2 className="font-display text-2xl font-extrabold">
              Blackjack 21
            </h2>
            <p className={`text-xs mt-1 ${theme.textSecondaryClass}`}>
              Battez le croupier en approchant 21.
            </p>
          </div>
          {!activeBj ? (
            <button
              type="button"
              disabled={stakeFcfa > currentBalance}
              onClick={() => void handleStartBj()}
              className={`max-w-sm mx-auto w-full rounded-2xl px-6 py-4 text-base font-extrabold cursor-pointer ${theme.accentBgClass}`}
            >
              Distribuer les cartes ({formatFcfa(stakeFcfa)})
            </button>
          ) : (
            <div className="space-y-4 max-w-md mx-auto">
              <div
                className={`rounded-xl border p-4 space-y-2 ${theme.cardMutedClass}`}
              >
                <div className="font-bold text-sm">
                  Votre score : {bjPlayerScore}
                </div>
                <div className="text-xs opacity-80">
                  Croupier montre : {bjDealerCard?.value}
                  {bjDealerCard?.suit}
                </div>
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => void handleBjAction('HIT')}
                  className="flex-1 rounded-xl py-3 bg-emerald-600 text-white font-bold cursor-pointer"
                >
                  Tirer (Hit)
                </button>
                <button
                  type="button"
                  onClick={() => void handleBjAction('STAND')}
                  className="flex-1 rounded-xl py-3 bg-amber-600 text-white font-bold cursor-pointer"
                >
                  Rester (Stand)
                </button>
              </div>
            </div>
          )}
          {lastBjResult && (
            <div
              className={`rounded-xl border p-4 text-xs font-mono-tabular ${theme.cardMutedClass}`}
            >
              Fin : <strong>{lastBjResult.summary}</strong> · Gain :{' '}
              {formatFcfa(lastBjResult.payoutFcfa)}
            </div>
          )}
        </section>
      )}

      {/* JEU 4 : MINES */}
      {activeTab === 'MINES' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-xl font-extrabold">
              Déminage Mines
            </h2>
            {!activeMines && (
              <div className="flex items-center gap-2">
                <select
                  value={minesCount}
                  onChange={(e) => setMinesCount(Number(e.target.value))}
                  className={`rounded-xl border px-3 py-2 text-xs ${theme.inputClass}`}
                >
                  <option value={3}>3 Mines</option>
                  <option value={5}>5 Mines</option>
                  <option value={7}>7 Mines</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleStartMines()}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
                >
                  Démarrer
                </button>
              </div>
            )}
          </div>
          {activeMines && (
            <div className="space-y-4 text-center">
              <div className="grid grid-cols-5 gap-2 max-w-xs mx-auto">
                {Array.from({ length: 25 }).map((_, idx) => {
                  const revealed = revealedSet.has(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={loading || revealed}
                      onClick={() => void handleRevealMineTile(idx)}
                      className={`h-12 rounded-xl font-bold text-sm cursor-pointer ${revealed ? 'bg-emerald-600 text-white' : theme.buttonSecondaryClass}`}
                    >
                      {revealed ? '💎' : '?'}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => void handleCashoutMines()}
                className="px-6 py-3 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer"
              >
                Encaisser
              </button>
            </div>
          )}
        </section>
      )}

      {/* JEU 5 : SHOOTER */}
      {activeTab === 'SHOOTER' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 text-center ${theme.cardClass}`}
        >
          <h2 className="font-display text-xl font-extrabold">
            Jeu de Tir Buts
          </h2>
          {!activeShooter ? (
            <button
              type="button"
              onClick={() => void handleStartShooter()}
              className={`max-w-sm mx-auto w-full rounded-2xl px-6 py-3.5 font-bold cursor-pointer ${theme.accentBgClass}`}
            >
              Lancer la séance de tirs
            </button>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              {[0, 1, 2, 3, 4].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => void handleKickZone(z)}
                  className="px-4 py-3 rounded-xl bg-[#0F5132] text-white font-bold cursor-pointer"
                >
                  Tirer zone {z + 1}
                </button>
              ))}
            </div>
          )}
          {lastFinishedShooter && (
            <div
              className={`rounded-xl border p-4 text-xs font-mono-tabular ${theme.cardMutedClass}`}
            >
              {lastFinishedShooter.summary} · Gain :{' '}
              {formatFcfa(lastFinishedShooter.payoutFcfa)}
            </div>
          )}
        </section>
      )}

      {/* JEU 6 : LUCKY NUMBER */}
      {activeTab === 'LUCKY_NUMBER' && (
        <section
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 text-center ${theme.cardClass}`}
        >
          <h2 className="font-display text-xl font-extrabold">
            Numéro Chance (1-36)
          </h2>
          <div className="grid grid-cols-6 sm:grid-cols-9 gap-2 max-w-md mx-auto">
            {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => {
              const selected = selectedNumbers.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() =>
                    setSelectedNumbers((prev) =>
                      prev.includes(n)
                        ? prev.filter((x) => x !== n)
                        : [...prev, n]
                    )
                  }
                  className={`h-10 rounded-lg font-mono-tabular font-bold text-xs cursor-pointer ${selected ? theme.accentBgClass : theme.buttonSecondaryClass}`}
                >
                  {n}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={selectedNumbers.length === 0}
            onClick={() => void handleDrawLuckyNumber()}
            className={`max-w-sm mx-auto w-full rounded-2xl px-6 py-3.5 font-bold cursor-pointer ${theme.accentBgClass}`}
          >
            Tirer
          </button>
          {lastLuckyResult && (
            <div
              className={`rounded-xl border p-4 text-xs font-mono-tabular ${theme.cardMutedClass}`}
            >
              {lastLuckyResult.summary} · Gain :{' '}
              {formatFcfa(lastLuckyResult.payoutFcfa)}
            </div>
          )}
        </section>
      )}

      {/* Historique */}
      <section
        className={`rounded-2xl border p-5 sm:p-6 space-y-3 ${theme.cardClass}`}
      >
        <div className="flex items-center gap-2">
          <Trophy className="w-5 h-5" aria-hidden="true" />
          <h2 className="font-display text-lg font-bold">
            Historique récent Casino
          </h2>
        </div>
        {rounds.length === 0 ? (
          <p className={`text-xs ${theme.textSecondaryClass}`}>
            Aucune manche jouée récemment.
          </p>
        ) : (
          <div className="divide-y divide-current/10 max-h-72 overflow-y-auto text-xs">
            {rounds.map((r) => (
              <div key={r.id} className="py-2.5 flex justify-between gap-2">
                <div>
                  <span className="font-bold inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-amber-500" aria-hidden="true" />
                    {r.gameType}
                  </span>{' '}
                  · <span className="opacity-75">{r.summary}</span>
                </div>
                <div className="font-mono-tabular text-right">
                  <div
                    className={
                      r.status === 'WON'
                        ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                        : 'opacity-80'
                    }
                  >
                    {r.status === 'WON'
                      ? `+${formatFcfa(r.payoutFcfa)}`
                      : `-${formatFcfa(r.stakeFcfa)}`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
