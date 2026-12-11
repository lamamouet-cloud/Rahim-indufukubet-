import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  CheckCircle2,
  Coins,
  HelpCircle,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import riddlesStudioImg from '../assets/images/african_riddles_studio_1796587466175.jpg';
import {
  CATEGORIES,
  DIFFICULTIES,
  INITIAL_RIDDLES,
  LANGUAGES,
  RIDDLE_PAID_PLAY_ENABLED,
  STAGE_RULES,
} from '../data/riddles';
import { ThemeConfig } from '../data/themes';
import {
  Difficulty,
  FinancialConfig,
  FriendRelation,
  Language,
  Riddle,
  RiddleCategory,
  RoundAnswerRecord,
  ThemeId,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { evaluateAnswer, formatFcfa } from '../utils/phonetics';
import { soundEngine, speakPhoneticText } from '../utils/sound';
import { PWAInstallButton } from './PWAManager';

interface GameArenaProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  mode: 'LOBBY' | 'PLAYING';
  selectedCategory: RiddleCategory;
  selectedDifficulty: Difficulty | 'Mixte';
  selectedStage: number;
  stakeFcfa: number;
  activeSessionId: string | null;
  activePotentialWin: number;
  riddles: Riddle[];
  currentIndex: number;
  soundMuted: boolean;
  friends: FriendRelation[];
  incomingAssistHint: string | null;
  onToggleMute: () => void;
  onChangeTheme: (id: ThemeId) => void;
  onSelectCategory: (cat: RiddleCategory) => void;
  onSelectDifficulty: (diff: Difficulty | 'Mixte') => void;
  onSelectStage: (stage: number) => void;
  onChangeStake: (stake: number) => void;
  onStartOrRegenerate: () => void;
  onCancelSession: () => void;
  onUseHintCost: (cost: number) => void;
  onRecordAnswer: (record: RoundAnswerRecord) => void;
  onNextQuestion: () => void;
  onOpenRecharge: () => void;
  onOpenWithdraw: () => void;
  onOpenDuel: () => void;
  onUserUpdated: (user: UserAccount) => void;
}

export function GameArena({
  theme,
  user,
  config,
  mode,
  selectedCategory,
  selectedDifficulty,
  selectedStage,
  stakeFcfa,
  activeSessionId,
  activePotentialWin,
  riddles,
  currentIndex,
  soundMuted,
  friends,
  incomingAssistHint,
  onToggleMute,
  onChangeTheme,
  onSelectCategory,
  onSelectDifficulty,
  onSelectStage,
  onChangeStake,
  onStartOrRegenerate,
  onCancelSession,
  onUseHintCost,
  onRecordAnswer,
  onNextQuestion,
  onOpenRecharge,
  onOpenWithdraw,
  onOpenDuel,
  onUserUpdated,
}: GameArenaProps) {
  const [guess, setGuess] = useState('');
  const [selectedLang, setSelectedLang] = useState<Language | ''>('');
  const [revealedLanguage, setRevealedLanguage] = useState(false);
  const [revealedFirstLetter, setRevealedFirstLetter] = useState(false);
  const [submittedRecord, setSubmittedRecord] =
    useState<RoundAnswerRecord | null>(null);
  const [shakeCard, setShakeCard] = useState(false);

  const [assistOpen, setAssistOpen] = useState(false);
  const [selectedHelperId, setSelectedHelperId] = useState('');
  const [assistStatusMsg, setAssistStatusMsg] = useState<string | null>(null);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistLoading, setAssistLoading] = useState(false);
  const [stakeInput, setStakeInput] = useState(String(stakeFcfa));

  const inputRef = useRef<HTMLInputElement | null>(null);
  const currentRiddle = riddles[currentIndex];
  const acceptedFriends = friends.filter((f) => f.status === 'ACCEPTED');

  useEffect(() => {
    setStakeInput(String(stakeFcfa));
  }, [stakeFcfa]);

  useEffect(() => {
    setGuess('');
    setSelectedLang('');
    setRevealedLanguage(false);
    setRevealedFirstLetter(false);
    setSubmittedRecord(null);
    setShakeCard(false);
    if (mode === 'PLAYING') {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [currentIndex, riddles, mode]);

  const trimmedStake = stakeInput.trim();
  const parsedInputStake =
    trimmedStake === '' ? 0 : Math.floor(Number(trimmedStake) || 0);
  const stakeTooLow =
    trimmedStake !== '' &&
    parsedInputStake > 0 &&
    parsedInputStake < config.minBetFcfa;
  const stakeExceedsBalance = parsedInputStake > user.availableFcfa;
  const stakeInvalid = stakeTooLow || stakeExceedsBalance || trimmedStake === '';

  const activeStageRule =
    STAGE_RULES.find((s) => s.stage === selectedStage) ?? STAGE_RULES[0];
  const previewPotentialWin =
    stakeFcfa > 0 ? Math.round(stakeFcfa * 1.5) : 0;

  const handleRevealLanguageHint = () => {
    if (revealedLanguage || submittedRecord || !currentRiddle) return;
    soundEngine.playHint();
    setRevealedLanguage(true);
    if (!selectedLang) {
      setSelectedLang(currentRiddle.language);
    }
    onUseHintCost(3);
  };

  const handleRevealLetterHint = () => {
    if (revealedFirstLetter || submittedRecord || !currentRiddle) return;
    soundEngine.playHint();
    setRevealedFirstLetter(true);
    onUseHintCost(4);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!currentRiddle || submittedRecord) return;
    if (!guess.trim() || !selectedLang) return;

    const evaluation = evaluateAnswer(guess, selectedLang, currentRiddle);
    const hintsUsed =
      (revealedLanguage ? 1 : 0) + (revealedFirstLetter ? 1 : 0);

    const record: RoundAnswerRecord = {
      riddle: currentRiddle,
      userAnswer: guess.trim(),
      userLanguage: selectedLang,
      isCorrect: evaluation.isCorrect,
      wordMatched: evaluation.wordMatched,
      languageMatched: evaluation.languageMatched,
      pointsEarned: evaluation.isCorrect ? 10 : 0,
      fcfaEarned: 0,
      hintsUsed,
    };

    if (evaluation.isCorrect) {
      soundEngine.playSuccess();
    } else {
      soundEngine.playError();
      setShakeCard(true);
      setTimeout(() => setShakeCard(false), 380);
    }

    setSubmittedRecord(record);
    onRecordAnswer(record);
  };

  const handleInviteAssist = async () => {
    if (!activeSessionId || !selectedHelperId) return;
    setAssistError(null);
    setAssistStatusMsg(null);
    setAssistLoading(true);
    try {
      const res = await apiRequest<{
        id: string;
        feeFcfa: number;
        user: UserAccount;
      }>('/api/assistance/invite', {
        method: 'POST',
        body: {
          gameSessionId: activeSessionId,
          helperId: selectedHelperId,
          idempotencyKey: `${activeSessionId}-${selectedHelperId}-${currentIndex}`,
        },
      });
      onUserUpdated(res.user);
      setAssistStatusMsg(
        `Invitation payée (${formatFcfa(res.feeFcfa)}) envoyée ! En attente de la réponse de ton ami (90s d’assistance dès acceptation).`
      );
      setAssistOpen(false);
    } catch (err) {
      setAssistError(
        err instanceof Error ? err.message : 'Impossible d’inviter cet ami.'
      );
    } finally {
      setAssistLoading(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Barre d'outils de session + thèmes + app */}
      <div
        className={`rounded-2xl border px-4 py-3 sm:px-6 flex flex-wrap items-center justify-between gap-4 ${theme.cardClass}`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span>
            <strong>{user.username}</strong>{' '}
            <span className={`font-mono-tabular text-xs ${theme.textSecondaryClass}`}>
              ({user.id})
            </span>
          </span>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="font-mono-tabular">
            Disponible : <strong>{formatFcfa(user.availableFcfa)}</strong>
          </span>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="font-mono-tabular">
            Bloqué : <strong>{formatFcfa(user.lockedFcfa)}</strong>
          </span>
          <span aria-hidden="true" className="opacity-40 hidden sm:inline">
            ·
          </span>
          <span className={`hidden sm:inline font-mono-tabular ${theme.textSecondaryClass}`}>
            Points gratuits : <strong className={theme.textPrimaryClass}>{user.freePoints}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <PWAInstallButton
            theme={theme}
            apkDownloadUrl={config.apkDownloadUrl}
          />

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={soundMuted ? 'Activer les sons' : 'Couper le son'}
            className={`p-2 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer transition-colors ${theme.buttonSecondaryClass}`}
          >
            {soundMuted ? (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* === ACCUEIL & CONFIGURATION DE PARTIE (LOBBY) === */}
      {mode === 'LOBBY' && (
        <div className="space-y-6">
          {/* Tableau de bord financier & joueur sur l'accueil */}
          <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Solde disponible
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1">
                {formatFcfa(user.availableFcfa)}
              </div>
            </div>
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Solde engagé
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1">
                {formatFcfa(user.lockedFcfa)}
              </div>
            </div>
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Total des gains
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1 text-emerald-600 dark:text-emerald-400">
                {formatFcfa(user.totalWonFcfa)}
              </div>
            </div>
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Total des pertes
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1 text-red-600 dark:text-red-400">
                {formatFcfa(user.totalLostFcfa)}
              </div>
            </div>
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Parties jouées
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1">
                {user.totalGames}
              </div>
            </div>
            <div className={`rounded-xl border p-4 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Victoires
              </div>
              <div className="font-mono-tabular text-lg font-bold mt-1">
                {user.totalWins}
              </div>
            </div>
            <div className={`rounded-xl border p-4 col-span-2 sm:col-span-1 ${theme.cardClass}`}>
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Niveau actuel
              </div>
              <div className="font-display text-base font-bold mt-1 truncate">
                {user.rankTitle}
              </div>
            </div>
          </section>

          {/* Actions rapides portefeuille */}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onOpenRecharge}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-3.5 text-sm sm:text-base font-bold cursor-pointer min-h-[48px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              <Coins className="w-5 h-5" aria-hidden="true" />
              <span>RECHARGER MON COMPTE</span>
            </button>

            <button
              type="button"
              onClick={onOpenWithdraw}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-3.5 text-sm sm:text-base font-semibold cursor-pointer min-h-[48px] ${theme.buttonSecondaryClass}`}
            >
              <Banknote className="w-5 h-5" aria-hidden="true" />
              <span>RETIRER MES GAINS</span>
            </button>

            <button
              type="button"
              onClick={onOpenDuel}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-3.5 text-sm sm:text-base font-semibold cursor-pointer min-h-[48px] ${theme.buttonSecondaryClass}`}
            >
              <span>JOUER AVEC UN AMI (DUEL)</span>
            </button>
          </div>

          {/* Configuration d'une partie */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <section
              className={`lg:col-span-7 rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}
            >
              <div className="rounded-xl overflow-hidden border border-current/10 grid grid-cols-1 sm:grid-cols-12 items-center">
                <div className="sm:col-span-7 p-4 space-y-1">
                  <p className={`text-xs font-bold uppercase tracking-wider ${theme.accentTextClass}`}>
                    {INITIAL_RIDDLES.length} énigmes multilingues
                    {!RIDDLE_PAID_PLAY_ENABLED && ' · Mode gratuit'}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
                    Jeu Phonétique{RIDDLE_PAID_PLAY_ENABLED && ' FCFA'}
                  </h1>
                </div>
                <div className="sm:col-span-5 h-28 sm:h-full">
                  <img
                    src={riddlesStudioImg}
                    alt="Studio des énigmes phonétiques INDUFUKU"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              {/* Catégorie */}
              <div className="space-y-2">
                <span className="block text-sm font-semibold">
                  1. Catégorie linguistique
                </span>
                <div className="flex flex-wrap gap-2">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => onSelectCategory(cat)}
                      className={`px-3.5 py-2 rounded-xl text-sm font-semibold cursor-pointer transition-colors min-h-[40px] ${
                        selectedCategory === cat
                          ? `${theme.accentBgClass}`
                          : `${theme.buttonSecondaryClass}`
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Niveau de difficulté */}
              <div className="space-y-2">
                <span className="block text-sm font-semibold">
                  2. Niveau de difficulté
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(['Mixte', ...DIFFICULTIES] as const).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => onSelectDifficulty(diff)}
                      className={`px-3 py-2.5 rounded-xl text-sm font-semibold cursor-pointer transition-colors min-h-[44px] ${
                        selectedDifficulty === diff
                          ? `${theme.accentBgClass}`
                          : `${theme.buttonSecondaryClass}`
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                </div>
              </div>

              {/* Étapes par niveau */}
              <div className="space-y-2">
                <span className="block text-sm font-semibold">
                  3. Étape du niveau
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {STAGE_RULES.map((st) => (
                    <button
                      key={st.stage}
                      type="button"
                      onClick={() => onSelectStage(st.stage)}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                        selectedStage === st.stage
                          ? `${theme.accentSoftClass} border-2`
                          : `${theme.buttonSecondaryClass}`
                      }`}
                    >
                      <div className="text-sm font-bold">{st.label}</div>
                      <div className="text-xs opacity-80 mt-0.5 font-mono-tabular">
                        {st.questionCount} questions
                        {RIDDLE_PAID_PLAY_ENABLED && ` · x${st.multiplier}`}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Montant de la mise */}
              <fieldset
                className="space-y-2"
                hidden={!RIDDLE_PAID_PLAY_ENABLED}
                disabled={!RIDDLE_PAID_PLAY_ENABLED}
              >
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="solo-stake-input" className="text-sm font-semibold">
                    4. Mise en FCFA (0 = Mode gratuit en points)
                  </label>
                  <span className={`text-xs font-mono-tabular ${theme.textSecondaryClass}`}>
                    Min. {formatFcfa(config.minBetFcfa)} · Dispo :{' '}
                    {formatFcfa(user.availableFcfa)}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[0, 50, 200, 500, 1000, 5000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setStakeInput(String(preset));
                        onChangeStake(preset);
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-semibold cursor-pointer ${
                        parsedInputStake === preset && trimmedStake !== ''
                          ? theme.accentBgClass
                          : theme.buttonSecondaryClass
                      }`}
                    >
                      {preset === 0 ? 'Gratuit (Points)' : formatFcfa(preset)}
                    </button>
                  ))}
                </div>

                <input
                  id="solo-stake-input"
                  type="text"
                  inputMode="numeric"
                  value={stakeInput}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^\d]/g, '');
                    setStakeInput(cleaned);
                    const nextVal =
                      cleaned === '' ? 0 : Math.floor(Number(cleaned) || 0);
                    onChangeStake(nextVal);
                  }}
                  placeholder="0 pour gratuit ou mise en FCFA..."
                  className={`w-full rounded-xl border px-4 py-3 text-base font-mono-tabular ${theme.inputClass}`}
                />

                {trimmedStake === '' && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                    Saisissez 0 pour le mode gratuit ou au moins{' '}
                    {formatFcfa(config.minBetFcfa)} pour une partie rémunérée.
                  </p>
                )}
                {stakeTooLow && (
                  <p className="text-xs text-red-600 dark:text-red-400 font-medium">
                    La mise minimale est de {formatFcfa(config.minBetFcfa)} (ou 0
                    pour jouer gratuitement en points).
                  </p>
                )}
                {stakeExceedsBalance && (
                  <div className="flex items-center justify-between gap-2 text-xs text-red-600 dark:text-red-400 font-medium">
                    <span>
                      Votre solde disponible ({formatFcfa(user.availableFcfa)})
                      est insuffisant pour miser {formatFcfa(parsedInputStake)}.
                    </span>
                    <button
                      type="button"
                      onClick={onOpenRecharge}
                      className="underline font-bold cursor-pointer shrink-0"
                    >
                      Recharger
                    </button>
                  </div>
                )}
                {parsedInputStake > 0 && !config.regulatoryValidated && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                    Les mises en argent réel nécessitent la validation
                    réglementaire dans l’espace Administrateur. Vous pouvez
                    jouer immédiatement en mode gratuit (0 FCFA).
                  </p>
                )}
              </fieldset>

              <button
                type="button"
                disabled={RIDDLE_PAID_PLAY_ENABLED && stakeInvalid}
                onClick={onStartOrRegenerate}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-6 py-4 text-base font-bold transition-colors cursor-pointer min-h-[52px] disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                <span>
                  {RIDDLE_PAID_PLAY_ENABLED && parsedInputStake > 0
                    ? `Bloquer ${formatFcfa(parsedInputStake)} et lancer la partie`
                    : 'Lancer la partie gratuite (Points)'}
                </span>
                <ArrowRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </section>

            {/* Panneau contractuel avant partie (règles, gain potentiel, conditions) */}
            <aside
              className={`lg:col-span-5 rounded-2xl border p-6 sm:p-8 flex flex-col justify-between gap-6 ${theme.cardClass}`}
            >
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold">
                  {RIDDLE_PAID_PLAY_ENABLED ? 'Contrat de partie avant lancement' : 'Règles de la partie gratuite'}
                </h2>

                <dl className={`rounded-xl border p-4 space-y-2.5 text-sm ${theme.cardMutedClass}`}>
                  <div className="flex justify-between gap-2" hidden={!RIDDLE_PAID_PLAY_ENABLED}>
                    <dt className={theme.textSecondaryClass}>Mise engagée</dt>
                    <dd className="font-mono-tabular font-bold">
                      {stakeFcfa > 0 ? formatFcfa(stakeFcfa) : '0 FCFA (Gratuit)'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className={theme.textSecondaryClass}>Questions</dt>
                    <dd className="font-mono-tabular font-semibold">
                      {activeStageRule.questionCount} énigmes ({selectedDifficulty})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2" hidden={!RIDDLE_PAID_PLAY_ENABLED}>
                    <dt className={theme.textSecondaryClass}>Multiplicateur</dt>
                    <dd className="font-mono-tabular font-semibold">
                      x{activeStageRule.multiplier}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 pt-2 border-t border-current/15">
                    <dt className="font-semibold">Gain potentiel</dt>
                    <dd className="font-mono-tabular text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                      {RIDDLE_PAID_PLAY_ENABLED && stakeFcfa > 0
                        ? formatFcfa(previewPotentialWin)
                        : `${activeStageRule.questionCount * 10} pts gratuits`}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2 text-xs leading-relaxed">
                  <p>
                    <strong>Conditions de victoire :</strong> obtenir au moins{' '}
                    <strong>
                      {activeStageRule.minCorrectToWin} bonne(s) réponse(s)
                    </strong>{' '}
                    sur {activeStageRule.questionCount} (mot exact + langue
                    d’origine).
                  </p>
                  <p hidden={!RIDDLE_PAID_PLAY_ENABLED}>
                    <strong>Conditions de perte :</strong> si le score est
                    inférieur à {activeStageRule.minCorrectToWin}/
                    {activeStageRule.questionCount}, la mise engagée est
                    comptabilisée en perte.
                  </p>
                  <p>
                    Les points gratuits ne sont pas convertibles en FCFA.
                  </p>
                </div>
              </div>

              <div
                hidden={!RIDDLE_PAID_PLAY_ENABLED}
                className={`pt-4 border-t text-xs ${theme.borderClass} ${theme.textSecondaryClass}`}
              >
                Plafond de gains journaliers :{' '}
                <strong>{formatFcfa(config.dailyWinCapFcfa)}</strong>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* === JEU ACTIF (PLAYING) === */}
      {mode === 'PLAYING' && currentRiddle && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-mono-tabular font-bold">
                Question {currentIndex + 1} / {riddles.length}
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <span>
                {currentRiddle.difficulty} · Étape {selectedStage}
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <span className="font-mono-tabular">
                {stakeFcfa > 0
                  ? `Mise ${formatFcfa(stakeFcfa)} · Gain visé ${formatFcfa(activePotentialWin)}`
                  : 'Partie gratuite (Points)'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                hidden={!RIDDLE_PAID_PLAY_ENABLED}
                onClick={() => setAssistOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
              >
                <HelpCircle className="w-4 h-4" aria-hidden="true" />
                <span>
                  Inviter un ami pour m’aider ({formatFcfa(config.assistanceFeeFcfa)})
                </span>
              </button>

              {stakeFcfa === 0 ? (
                <button
                  type="button"
                  onClick={onStartOrRegenerate}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[40px] ${theme.buttonSecondaryClass}`}
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Générer de nouvelles questions</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCancelSession}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 px-3.5 py-2 text-xs sm:text-sm font-semibold text-red-600 dark:text-red-400 cursor-pointer min-h-[40px]"
                >
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  <span>Annulation technique (Restituer mise)</span>
                </button>
              )}
            </div>
          </div>

          {RIDDLE_PAID_PLAY_ENABLED && assistOpen && (
            <div className={`rounded-2xl border p-5 space-y-3 ${theme.cardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold">
                  Assistance payante en direct ({formatFcfa(config.assistanceFeeFcfa)})
                </h3>
                <span className={`text-xs ${theme.textSecondaryClass}`}>
                  Durée : 90 secondes après acceptation
                </span>
              </div>
              {acceptedFriends.length === 0 ? (
                <p className={`text-sm ${theme.textSecondaryClass}`}>
                  Tu n’as pas encore d’ami accepté. Ajoute un ami depuis l’onglet
                  « Amis &amp; Duels ».
                </p>
              ) : (
                <div className="flex flex-col sm:flex-row gap-3">
                  <select
                    value={selectedHelperId}
                    onChange={(e) => setSelectedHelperId(e.target.value)}
                    className={`flex-1 rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
                  >
                    <option value="">Choisir un ami...</option>
                    {acceptedFriends.map((f) => (
                      <option key={f.friendId} value={f.friendId}>
                        {f.friendUsername} ({f.friendId})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedHelperId || assistLoading}
                    onClick={handleInviteAssist}
                    className={`px-4 py-2.5 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-50 ${theme.accentBgClass}`}
                  >
                    {assistLoading
                      ? 'Envoi...'
                      : `Payer ${formatFcfa(config.assistanceFeeFcfa)} et inviter`}
                  </button>
                </div>
              )}
              {assistError && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {assistError}
                </p>
              )}
            </div>
          )}

          {assistStatusMsg && (
            <div className={`rounded-xl border px-4 py-3 text-sm ${theme.accentSoftClass}`}>
              {assistStatusMsg}
            </div>
          )}

          {incomingAssistHint && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-semibold">
              Indice reçu de ton ami assistant : {incomingAssistHint}
            </div>
          )}

          <div
            className={`h-2 w-full rounded-full overflow-hidden ${theme.cardMutedClass}`}
          >
            <div
              className={`h-full transition-all duration-200 ${theme.accentBgClass}`}
              style={{
                width: `${((currentIndex + 1) / riddles.length) * 100}%`,
              }}
            />
          </div>

          <section
            className={`rounded-2xl border p-6 sm:p-10 space-y-8 ${theme.cardClass} ${
              shakeCard ? 'animate-shake' : ''
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <p
                  className={`text-xs font-semibold uppercase tracking-wider ${theme.textSecondaryClass}`}
                >
                  Lis à voix haute d’un seul coup
                </p>
                <h1 className="font-display text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight leading-tight text-balance">
                  « {currentRiddle.phonetic} »
                </h1>
              </div>

              <button
                type="button"
                onClick={() => speakPhoneticText(currentRiddle.phonetic)}
                className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 min-h-[44px] ${theme.buttonSecondaryClass}`}
              >
                <Volume2 className="w-4 h-4" aria-hidden="true" />
                <span>Écouter le son</span>
              </button>
            </div>

            {(revealedLanguage || revealedFirstLetter) && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm flex flex-wrap items-center gap-4 ${theme.accentSoftClass}`}
              >
                <Lightbulb className="w-4 h-4 shrink-0" aria-hidden="true" />
                {revealedLanguage && (
                  <span>
                    Langue : <strong>{currentRiddle.language}</strong>
                  </span>
                )}
                {revealedFirstLetter && (
                  <span>
                    Première lettre :{' '}
                    <strong className="font-mono-tabular">
                      {currentRiddle.answer.charAt(0).toUpperCase()}
                    </strong>{' '}
                    ({currentRiddle.answer.replace(/\s+/g, '').length} lettres)
                  </span>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-7 space-y-1.5">
                  <label
                    htmlFor="riddle-answer-input"
                    className="block text-sm font-semibold"
                  >
                    Mot ou expression exacte
                  </label>
                  <input
                    ref={inputRef}
                    id="riddle-answer-input"
                    type="text"
                    required
                    disabled={Boolean(submittedRecord)}
                    value={guess}
                    onChange={(e) => setGuess(e.target.value)}
                    placeholder="Tape ta réponse ici..."
                    className={`w-full rounded-xl border px-4 py-3.5 text-base font-medium focus:outline-none focus:ring-2 disabled:opacity-70 ${theme.inputClass}`}
                  />
                </div>

                <div className="md:col-span-5 space-y-1.5">
                  <label
                    htmlFor="riddle-language-select"
                    className="block text-sm font-semibold"
                  >
                    Langue d’origine
                  </label>
                  <select
                    id="riddle-language-select"
                    required
                    disabled={Boolean(submittedRecord)}
                    value={selectedLang}
                    onChange={(e) => setSelectedLang(e.target.value as Language)}
                    className={`w-full rounded-xl border px-4 py-3.5 text-base font-medium cursor-pointer focus:outline-none focus:ring-2 disabled:opacity-70 ${theme.inputClass}`}
                  >
                    <option value="">Choisir une langue...</option>
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!submittedRecord ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRevealLanguageHint}
                      disabled={revealedLanguage}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold cursor-pointer min-h-[44px] disabled:opacity-45 ${theme.buttonSecondaryClass}`}
                    >
                      <Lightbulb className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {revealedLanguage
                          ? 'Langue révélée'
                          : 'Indice : Langue (-3 pts)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleRevealLetterHint}
                      disabled={revealedFirstLetter}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold cursor-pointer min-h-[44px] disabled:opacity-45 ${theme.buttonSecondaryClass}`}
                    >
                      <Lightbulb className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {revealedFirstLetter
                          ? '1ère lettre révélée'
                          : 'Indice : 1ère lettre (-4 pts)'}
                      </span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={!guess.trim() || !selectedLang}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-base font-bold cursor-pointer min-h-[48px] disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
                  >
                    <span>Valider la réponse</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div
                  className={`rounded-xl border p-5 space-y-4 ${
                    submittedRecord.isCorrect
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-red-500/40 bg-red-500/10'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {submittedRecord.isCorrect ? (
                        <CheckCircle2
                          className="w-6 h-6 text-emerald-500 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="w-6 h-6 text-red-500 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="space-y-1">
                        <div className="font-display text-lg font-bold">
                          {submittedRecord.isCorrect
                            ? 'Exact ! Bonne réponse enregistrée.'
                            : submittedRecord.wordMatched
                              ? `Presque ! Le mot est juste, mais la langue était ${currentRiddle.language}.`
                              : submittedRecord.languageMatched
                                ? `Bonne langue (${currentRiddle.language}), mais le mot attendu était « ${currentRiddle.answer} ».`
                                : `Raté ! La réponse était « ${currentRiddle.answer} » (${currentRiddle.language}).`}
                        </div>
                        <p className={`text-sm ${theme.textSecondaryClass}`}>
                          <strong>{currentRiddle.answer}</strong> (
                          {currentRiddle.language}) : {currentRiddle.meaning}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onNextQuestion}
                      autoFocus
                      className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer whitespace-nowrap shrink-0 min-h-[44px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
                    >
                      <span>
                        {currentIndex + 1 < riddles.length
                          ? 'Question suivante'
                          : 'Clôturer et calculer le gain'}
                      </span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
