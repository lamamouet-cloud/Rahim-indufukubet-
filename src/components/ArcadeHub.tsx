import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Dices,
  Flame,
  Gamepad2,
  History,
  Play,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Zap,
} from 'lucide-react';
import { ARCADE_GAME_META } from '../data/arcadeGames';
import type { ThemeConfig } from '../data/themes';
import type {
  ArcadeGameConfigRecord,
  ArcadeRoundRecord,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';

interface QuizQuestion {
  index: number;
  question: string;
  options: string[];
}

interface ArcadeHubProps {
  user: UserAccount;
  theme: ThemeConfig;
  onUserUpdated: (user: UserAccount) => void;
  onOpenDeposit: () => void;
}

export const ArcadeHub: React.FC<ArcadeHubProps> = ({
  user,
  onUserUpdated,
  onOpenDeposit,
}) => {
  const [games, setGames] = useState<ArcadeGameConfigRecord[]>([]);
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [history, setHistory] = useState<ArcadeRoundRecord[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>('PENALTY_SHOOTOUT');
  const [fundingMode, setFundingMode] = useState<'REAL' | 'BONUS' | 'FREE'>('REAL');
  const [stakeFcfa, setStakeFcfa] = useState<number>(200);
  const [loading, setLoading] = useState<boolean>(true);
  const [playing, setPlaying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRound, setLastRound] = useState<ArcadeRoundRecord | null>(null);

  // Per-game controls state
  const [penaltyZone, setPenaltyZone] = useState<number>(0);
  const [penaltyMode, setPenaltyMode] = useState<'NORMAL' | 'EXPERT'>('NORMAL');
  const [dicePred, setDicePred] = useState<'HIGH' | 'LOW' | 'SEVEN'>('HIGH');
  const [rpsMove, setRpsMove] = useState<'ROCK' | 'PAPER' | 'SCISSORS'>('ROCK');
  const [coinSide, setCoinSide] = useState<'PILE' | 'FACE'>('PILE');
  const [plinkoRisk, setPlinkoRisk] = useState<'LOW' | 'MEDIUM' | 'HIGH'>('MEDIUM');
  const [kenoPicks, setKenoPicks] = useState<number[]>([3, 7, 14]);
  const [hiloBase, setHiloBase] = useState<number>(7);
  const [hiloGuess, setHiloGuess] = useState<'HI' | 'LO'>('HI');
  const [vaultDoors, setVaultDoors] = useState<3 | 5>(3);
  const [vaultPick, setVaultPick] = useState<number>(1);
  const [raceLane, setRaceLane] = useState<number>(1);
  const [limboTarget, setLimboTarget] = useState<number>(2.0);
  const [towerFloors, setTowerFloors] = useState<number>(2);
  const [baccaratSide, setBaccaratSide] = useState<'PLAYER' | 'BANKER' | 'TIE'>('PLAYER');
  const [quizIdx, setQuizIdx] = useState<number>(0);
  const [quizAns, setQuizAns] = useState<number>(1);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, hRes] = await Promise.all([
        apiRequest<{ games: ArcadeGameConfigRecord[]; quizQuestions: QuizQuestion[] }>('/api/arcade/games'),
        apiRequest<{ rounds: ArcadeRoundRecord[] }>('/api/arcade/history'),
      ]);
      setGames(gRes.games || []);
      setQuizQuestions(gRes.quizQuestions || []);
      setHistory(hRes.rounds || []);
      if (gRes.games?.length && !gRes.games.some((g) => g.id === selectedGameId)) {
        setSelectedGameId(gRes.games[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement mini-jeux.');
    } finally {
      setLoading(false);
    }
  }, [selectedGameId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeGame = games.find((g) => g.id === selectedGameId) ?? games[0] ?? null;
  const playableRealFcfa = (user.availableFcfa ?? 0) + (user.playOnlyFcfa ?? 0);

  const buildChoicePayload = (): Record<string, unknown> => {
    switch (selectedGameId) {
      case 'PENALTY_SHOOTOUT':
        return { zone: penaltyZone, mode: penaltyMode };
      case 'DICE_DUEL':
        return { prediction: dicePred };
      case 'ROCK_PAPER_SCISSORS':
        return { move: rpsMove };
      case 'COIN_FLIP':
        return { side: coinSide };
      case 'PLINKO':
        return { risk: plinkoRisk };
      case 'KENO':
        return { numbers: kenoPicks };
      case 'HI_LO':
        return { baseCard: hiloBase, guess: hiloGuess };
      case 'VAULT_HEIST':
        return { doors: vaultDoors, door: vaultPick };
      case 'TURBO_RACE':
        return { lane: raceLane };
      case 'LIMBO':
        return { targetMultiplier: limboTarget };
      case 'TOWER_CLIMB':
        return { floors: towerFloors };
      case 'BACCARAT':
        return { side: baccaratSide };
      case 'SPORTS_QUIZ':
        return { questionIndex: quizIdx, answerIndex: quizAns };
      default:
        return {};
    }
  };

  const handlePlay = async () => {
    if (!activeGame) return;
    setError(null);
    setPlaying(true);
    try {
      const res = await apiRequest<{
        round: ArcadeRoundRecord;
        gameStats: ArcadeGameConfigRecord;
        user: UserAccount;
      }>('/api/arcade/play', {
        method: 'POST',
        body: {
          gameId: activeGame.id,
          stakeFcfa: fundingMode === 'FREE' ? 0 : stakeFcfa,
          fundingMode,
          choice: buildChoicePayload(),
        },
      });
      setLastRound(res.round);
      onUserUpdated(res.user);
      setHistory((prev) => [res.round, ...prev].slice(0, 50));
      setGames((prev) =>
        prev.map((g) => (g.id === res.gameStats.id ? { ...g, ...res.gameStats } : g))
      );
      if (selectedGameId === 'HI_LO') {
        const nextCardVal = Number(res.round.result?.nextCard ?? 7);
        setHiloBase(nextCardVal);
      }
      if (selectedGameId === 'SPORTS_QUIZ' && quizQuestions.length > 1) {
        setQuizIdx((i) => (i + 1) % quizQuestions.length);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Partie impossible.');
    } finally {
      setPlaying(false);
    }
  };

  const toggleKenoNum = (n: number) => {
    setKenoPicks((prev) => {
      if (prev.includes(n)) {
        return prev.length > 1 ? prev.filter((x) => x !== n) : prev;
      }
      if (prev.length >= 5) return prev;
      return [...prev, n];
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 space-y-5">
      {/* Header Solide Opaque */}
      <div className={`bg-[#0F172A] border border-[#1E293B] rounded-xl p-4 sm:p-5`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
              <Gamepad2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-white tracking-tight">
                15 Mini-Jeux Productifs INDUFUKUBET
              </h1>
              <p className="text-xs text-slate-300">
                Tirages vérifiables par CSPRNG serveur · Jouez avec votre Solde Principal, Jeu uniquement ou Points gratuits.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2">
              <p className="text-[10px] font-bold uppercase text-slate-400 whitespace-nowrap">Jouable FCFA</p>
              <p className="text-sm font-black text-emerald-400 tabular-nums whitespace-nowrap">
                {playableRealFcfa.toLocaleString('fr-FR')} F
              </p>
            </div>
            <div className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2">
              <p className="text-[10px] font-bold uppercase text-slate-400 whitespace-nowrap">Jeu Uniquement</p>
              <p className="text-sm font-black text-amber-400 tabular-nums whitespace-nowrap">
                {(user.playOnlyFcfa ?? 0).toLocaleString('fr-FR')} F
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenDeposit}
              className="min-h-[44px] bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-3 py-2 text-xs font-black whitespace-nowrap"
            >
              + Dépôt FCFA
            </button>
          </div>
        </div>
      </div>

      {/* Grille des 15 Jeux Individuels */}
      {loading ? (
        <div className={`bg-[#0F172A] border border-[#1E293B] rounded-xl p-8 text-center text-slate-300 font-bold`}>
          Chargement des 15 mini-jeux...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Catalogue des 15 Jeux */}
          <div className="lg:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-300">
                Catalogue Officiel ({games.length} Jeux)
              </h2>
              <button
                type="button"
                onClick={loadData}
                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Actualiser
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 max-h-[620px] overflow-y-auto pr-1">
              {games.map((g, idx) => {
                const meta = ARCADE_GAME_META[g.id];
                const isSelected = activeGame?.id === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setSelectedGameId(g.id);
                      setError(null);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors min-h-[58px] flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-slate-800 border-amber-500'
                        : 'bg-[#0F172A] border-[#1E293B] hover:border-slate-500'
                    } ${!g.enabled ? 'opacity-60' : ''}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-lg ${meta?.accent ?? 'bg-slate-700'} text-white font-black text-xs flex items-center justify-center shrink-0 tabular-nums`}
                      >
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-white truncate">
                            {g.title}
                          </span>
                          {!g.enabled && (
                            <span className="px-1.5 py-0.5 rounded bg-red-900 text-red-200 text-[10px] font-bold whitespace-nowrap">
                              Pause
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 truncate">
                          Max x{g.maxMultiplier} · {g.playsCount} partie(s)
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-black uppercase px-2 py-1 rounded bg-slate-900 text-amber-400 border border-slate-700 whitespace-nowrap shrink-0">
                      {meta?.badge ?? g.category}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Console Interactive du Jeu Sélectionné */}
          <div className="lg:col-span-7 space-y-4">
            {activeGame && (
              <div className={`bg-[#0F172A] border border-[#1E293B] rounded-xl p-4 sm:p-5 space-y-4`}>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-black uppercase">
                        {ARCADE_GAME_META[activeGame.id]?.badge ?? activeGame.category}
                      </span>
                      <span className="text-[11px] text-emerald-400 font-bold flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" /> CSPRNG Serveur
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-black text-white mt-1">
                      {activeGame.title}
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {activeGame.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-slate-400 uppercase font-bold">Plafond Gain</p>
                    <p className="text-base font-black text-amber-400 tabular-nums">
                      jusqu’à x{activeGame.maxMultiplier}
                    </p>
                  </div>
                </div>

                {/* Mode de Financement */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'REAL', label: 'FCFA Réel / Jeu', sub: `${playableRealFcfa.toLocaleString('fr-FR')} F` },
                    { id: 'BONUS', label: 'Solde Bonus', sub: `${(user.bonusFcfa ?? 0).toLocaleString('fr-FR')} F` },
                    { id: 'FREE', label: 'Gratuit (Points)', sub: `${(user.freePoints ?? 0).toLocaleString('fr-FR')} pts` },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setFundingMode(m.id as 'REAL' | 'BONUS' | 'FREE')}
                      className={`min-h-[48px] px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        fundingMode === m.id
                          ? 'bg-emerald-700 border-emerald-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <p className="text-[11px] font-black whitespace-nowrap">{m.label}</p>
                      <p className="text-[10px] text-slate-200 tabular-nums whitespace-nowrap">{m.sub}</p>
                    </button>
                  ))}
                </div>

                {/* Contrôles Spécifiques au Jeu */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-3">
                  <p className="text-xs font-bold text-amber-300">
                    {ARCADE_GAME_META[activeGame.id]?.controlHint}
                  </p>

                  {activeGame.id === 'PENALTY_SHOOTOUT' && (
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        {(['NORMAL', 'EXPERT'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPenaltyMode(m)}
                            className={`min-h-[44px] flex-1 rounded-lg font-black text-xs border ${
                              penaltyMode === m ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'
                            }`}
                          >
                            {m === 'NORMAL' ? 'Mode Normal (x1.22)' : 'Mode Expert (x1.62)'}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-5 gap-2">
                        {['Haut G', 'Bas G', 'Centre', 'Haut D', 'Bas D'].map((label, z) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setPenaltyZone(z)}
                            className={`min-h-[44px] rounded-lg text-xs font-black border ${
                              penaltyZone === z ? 'bg-emerald-600 border-emerald-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeGame.id === 'DICE_DUEL' && (
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'LOW', label: '2–6 (Moins) · x2.25' },
                        { id: 'SEVEN', label: 'Exact 7 · x5.50' },
                        { id: 'HIGH', label: '8–12 (Plus) · x2.25' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDicePred(opt.id as 'HIGH' | 'LOW' | 'SEVEN')}
                          className={`min-h-[44px] px-2 rounded-lg text-xs font-black border ${
                            dicePred === opt.id ? 'bg-blue-600 border-blue-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'ROCK_PAPER_SCISSORS' && (
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'ROCK', label: 'Pierre' },
                        { id: 'PAPER', label: 'Feuille' },
                        { id: 'SCISSORS', label: 'Ciseaux' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setRpsMove(opt.id as 'ROCK' | 'PAPER' | 'SCISSORS')}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            rpsMove === opt.id ? 'bg-purple-600 border-purple-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'COIN_FLIP' && (
                    <div className="grid grid-cols-2 gap-3">
                      {(['PILE', 'FACE'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setCoinSide(s)}
                          className={`min-h-[48px] rounded-lg text-sm font-black border ${
                            coinSide === s ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {s} (x1.94)
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'PLINKO' && (
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'LOW', label: 'Risque Bas (Max x2)' },
                        { id: 'MEDIUM', label: 'Risque Moyen (Max x4)' },
                        { id: 'HIGH', label: 'Risque Élevé (Max x16)' },
                      ].map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setPlinkoRisk(r.id as 'LOW' | 'MEDIUM' | 'HIGH')}
                          className={`min-h-[44px] px-2 rounded-lg text-xs font-black border ${
                            plinkoRisk === r.id ? 'bg-pink-600 border-pink-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'KENO' && (
                    <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                      {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => {
                        const active = kenoPicks.includes(n);
                        return (
                          <button
                            key={n}
                            type="button"
                            onClick={() => toggleKenoNum(n)}
                            className={`min-h-[40px] rounded-lg text-xs font-black border tabular-nums ${
                              active ? 'bg-cyan-600 border-cyan-300 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'
                            }`}
                          >
                            {n}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {activeGame.id === 'HI_LO' && (
                    <div className="flex flex-col sm:flex-row items-center gap-3">
                      <div className="px-4 py-2 rounded-xl bg-indigo-950 border border-indigo-500 text-center shrink-0">
                        <p className="text-[10px] font-bold text-indigo-300 uppercase">Carte Actuelle</p>
                        <p className="text-2xl font-black text-white tabular-nums">{hiloBase}</p>
                      </div>
                      <div className="grid grid-cols-2 gap-2 flex-1 w-full">
                        <button
                          type="button"
                          onClick={() => setHiloGuess('HI')}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            hiloGuess === 'HI' ? 'bg-emerald-600 border-emerald-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          PLUS HAUT (&gt; {hiloBase})
                        </button>
                        <button
                          type="button"
                          onClick={() => setHiloGuess('LO')}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            hiloGuess === 'LO' ? 'bg-rose-600 border-rose-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          PLUS BAS (&lt; {hiloBase})
                        </button>
                      </div>
                    </div>
                  )}

                  {activeGame.id === 'VAULT_HEIST' && (
                    <div className="space-y-2.5">
                      <div className="flex gap-2">
                        {([3, 5] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => {
                              setVaultDoors(d);
                              if (vaultPick > d) setVaultPick(1);
                            }}
                            className={`min-h-[40px] flex-1 rounded-lg text-xs font-black border ${
                              vaultDoors === d ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'
                            }`}
                          >
                            {d} Coffres ({d === 3 ? 'x1.44' : 'x1.20'})
                          </button>
                        ))}
                      </div>
                      <div className={`grid gap-2 ${vaultDoors === 3 ? 'grid-cols-3' : 'grid-cols-5'}`}>
                        {Array.from({ length: vaultDoors }, (_, i) => i + 1).map((door) => (
                          <button
                            key={door}
                            type="button"
                            onClick={() => setVaultPick(door)}
                            className={`min-h-[44px] rounded-lg text-xs font-black border ${
                              vaultPick === door ? 'bg-emerald-600 border-emerald-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            Coffre #{door}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeGame.id === 'TURBO_RACE' && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[1, 2, 3, 4].map((lane) => (
                        <button
                          key={lane}
                          type="button"
                          onClick={() => setRaceLane(lane)}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            raceLane === lane ? 'bg-red-600 border-red-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          Bolide #{lane} (x3.8)
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'LIMBO' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-xs font-bold text-slate-300">Cible Multiplicateur :</label>
                      {[1.5, 2.0, 3.5, 5.0, 10.0].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setLimboTarget(v)}
                          className={`min-h-[40px] px-3 rounded-lg text-xs font-black border tabular-nums ${
                            limboTarget === v ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          x{v}
                        </button>
                      ))}
                      <input
                        type="number"
                        step="0.1"
                        min={1.2}
                        max={25}
                        value={limboTarget}
                        onChange={(e) => setLimboTarget(Math.max(1.2, Math.min(25, Number(e.target.value) || 2)))}
                        className="w-24 min-h-[40px] px-2.5 rounded-lg bg-slate-800 border border-slate-600 text-white font-black text-sm tabular-nums"
                      />
                    </div>
                  )}

                  {activeGame.id === 'TOWER_CLIMB' && (
                    <div className="grid grid-cols-5 gap-2">
                      {[1, 2, 3, 4, 5].map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTowerFloors(f)}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            towerFloors === f ? 'bg-lime-600 border-lime-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {f} ét.
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'BACCARAT' && (
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'PLAYER', label: 'Joueur (x2.00)' },
                        { id: 'TIE', label: 'Égalité (x8.00)' },
                        { id: 'BANKER', label: 'Banque (x1.95)' },
                      ].map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setBaccaratSide(b.id as 'PLAYER' | 'BANKER' | 'TIE')}
                          className={`min-h-[44px] rounded-lg text-xs font-black border ${
                            baccaratSide === b.id ? 'bg-rose-600 border-rose-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                          }`}
                        >
                          {b.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeGame.id === 'SPORTS_QUIZ' && quizQuestions[quizIdx] && (
                    <div className="space-y-2.5">
                      <p className="text-sm font-black text-white">
                        {quizQuestions[quizIdx].question}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {quizQuestions[quizIdx].options.map((opt, idx) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setQuizAns(idx)}
                            className={`min-h-[44px] px-3 rounded-lg text-xs font-black border text-left ${
                              quizAns === idx ? 'bg-sky-600 border-sky-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {(activeGame.id === 'FORTUNE_WHEEL' || activeGame.id === 'SCRATCH_CARD') && (
                    <p className="text-xs text-slate-300">
                      {activeGame.id === 'FORTUNE_WHEEL'
                        ? 'Multiplicateurs possibles : 0x, 0.5x, 1.2x, 1.5x, 2x, 3x, 5x, 10x.'
                        : 'Alignez 2 ou 3 symboles identiques instantanément jusqu’à x12.'}
                    </p>
                  )}
                </div>

                {/* Mise & Bouton Jouer */}
                {fundingMode !== 'FREE' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {[50, 100, 200, 500, 1000, 5000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setStakeFcfa(amt)}
                          className={`min-h-[40px] px-3 rounded-lg text-xs font-black border tabular-nums ${
                            stakeFcfa === amt
                              ? 'bg-amber-600 border-amber-400 text-white'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          {amt.toLocaleString('fr-FR')} F
                        </button>
                      ))}
                      <input
                        type="number"
                        min={activeGame.minStakeFcfa}
                        max={activeGame.maxStakeFcfa}
                        value={stakeFcfa}
                        onChange={(e) => setStakeFcfa(Math.max(50, Math.floor(Number(e.target.value) || 0)))}
                        className="w-28 min-h-[40px] px-2.5 rounded-lg bg-slate-900 border border-slate-600 text-white font-black text-sm tabular-nums"
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Mise min {activeGame.minStakeFcfa.toLocaleString('fr-FR')} F · max {activeGame.maxStakeFcfa.toLocaleString('fr-FR')} F · Le solde Jeu uniquement est consommé en priorité.
                    </p>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-lg bg-red-950 border border-red-700 text-xs font-bold text-red-200">
                    {error}
                  </div>
                )}

                <button
                  type="button"
                  disabled={playing || !activeGame.enabled}
                  onClick={handlePlay}
                  className="w-full min-h-[50px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black text-sm flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4" />
                  {playing
                    ? 'Tirage en cours...'
                    : fundingMode === 'FREE'
                      ? `Jouer gratuitement à ${activeGame.title}`
                      : `Lancer la manche (${stakeFcfa.toLocaleString('fr-FR')} FCFA)`}
                </button>

                {/* Résultat de la Dernière Manche */}
                {lastRound && (
                  <div
                    className={`p-3.5 rounded-xl border ${
                      lastRound.won
                        ? 'bg-emerald-950 border-emerald-500 text-emerald-100'
                        : 'bg-slate-900 border-red-700 text-red-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black flex items-center gap-1.5">
                        {lastRound.won ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Flame className="w-4 h-4 text-red-400" />
                        )}
                        {lastRound.summary}
                      </span>
                      <span className="text-sm font-black tabular-nums whitespace-nowrap">
                        {lastRound.fundingMode === 'FREE'
                          ? `+${lastRound.pointsEarned} pts`
                          : lastRound.payoutFcfa > 0
                            ? `+${lastRound.payoutFcfa.toLocaleString('fr-FR')} F`
                            : '0 F'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Historique des Manches */}
            <div className={`bg-[#0F172A] border border-[#1E293B] rounded-xl p-4 space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <History className="w-4 h-4 text-amber-400" /> Dernières Parties Mini-Jeux ({history.length})
                </h3>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <Dices className="w-3.5 h-3.5" />
                  <Coins className="w-3.5 h-3.5" />
                  <Trophy className="w-3.5 h-3.5" />
                  <Zap className="w-3.5 h-3.5" />
                </div>
              </div>
              {history.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  Aucune partie enregistrée pour l’instant. Choisissez un mini-jeu ci-contre !
                </p>
              ) : (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {history.slice(0, 15).map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{r.summary}</p>
                        <p className="text-[10px] text-slate-400">
                          {r.fundingMode} · {new Date(r.createdAt).toLocaleTimeString('fr-FR')}
                        </p>
                      </div>
                      <span
                        className={`font-black tabular-nums whitespace-nowrap ${
                          r.won ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {r.fundingMode === 'FREE'
                          ? `+${r.pointsEarned} pts`
                          : r.payoutFcfa > 0
                            ? `+${r.payoutFcfa.toLocaleString('fr-FR')} F`
                            : `-${r.stakeFcfa.toLocaleString('fr-FR')} F`}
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
};
