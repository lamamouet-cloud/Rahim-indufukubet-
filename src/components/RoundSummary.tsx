import {
  Award,
  Banknote,
  CheckCircle2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import { Difficulty, RankTitle, RoundAnswerRecord } from '../types/game';
import { formatFcfa } from '../utils/phonetics';

interface RoundSummaryProps {
  theme: ThemeConfig;
  difficulty: Difficulty | 'Mixte';
  stage: number;
  stakeFcfa: number;
  won: boolean;
  minCorrectToWin: number;
  records: RoundAnswerRecord[];
  gradeOutOf20: number;
  rank: RankTitle;
  freePointsEarned: number;
  payoutFcfa: number;
  netProfitFcfa: number;
  availableFcfa: number;
  onGenerateNewRound: () => void;
  onOpenWithdraw: () => void;
  onBackToLobby: () => void;
}

export function RoundSummary({
  theme,
  difficulty,
  stage,
  stakeFcfa,
  won,
  minCorrectToWin,
  records,
  gradeOutOf20,
  rank,
  freePointsEarned,
  payoutFcfa,
  netProfitFcfa,
  availableFcfa,
  onGenerateNewRound,
  onOpenWithdraw,
  onBackToLobby,
}: RoundSummaryProps) {
  const correctCount = records.filter((r) => r.isCorrect).length;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className={`rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className={`text-sm font-medium ${theme.accentTextClass}`}>
              Niveau {difficulty} · Étape {stage} · Seuil requis : {minCorrectToWin}/
              {records.length}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              {won
                ? stakeFcfa > 0
                  ? 'Victoire — Gain crédité !'
                  : 'Bravo, manche réussie !'
                : stakeFcfa > 0
                  ? 'Manche perdue — Mise comptabilisée'
                  : 'Série terminée !'}
            </h1>
          </div>

          <div className={`rounded-xl border px-4 py-3 text-left sm:text-right ${theme.cardMutedClass}`}>
            <div className={`text-xs font-medium ${theme.textSecondaryClass}`}>
              Rang obtenu
            </div>
            <div className="font-display text-lg font-bold flex items-center sm:justify-end gap-1.5 mt-0.5">
              <Award className={`w-5 h-5 ${theme.accentTextClass}`} aria-hidden="true" />
              <span>{rank}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className={`rounded-xl border p-4 ${theme.cardMutedClass}`}>
            <div className={`text-xs ${theme.textSecondaryClass}`}>Note sur 20</div>
            <div className="font-mono-tabular text-2xl font-bold mt-1">
              {gradeOutOf20} / 20
            </div>
          </div>
          <div className={`rounded-xl border p-4 ${theme.cardMutedClass}`}>
            <div className={`text-xs ${theme.textSecondaryClass}`}>Score</div>
            <div className="font-mono-tabular text-2xl font-bold mt-1">
              {correctCount} / {records.length}
            </div>
          </div>
          <div className={`rounded-xl border p-4 ${theme.cardMutedClass}`}>
            <div className={`text-xs ${theme.textSecondaryClass}`}>
              Règlement FCFA
            </div>
            <div className="font-mono-tabular text-xl font-bold mt-1">
              {stakeFcfa > 0
                ? won
                  ? `+${formatFcfa(netProfitFcfa)}`
                  : `-${formatFcfa(stakeFcfa)}`
                : '0 FCFA (Gratuit)'}
            </div>
          </div>
          <div className={`rounded-xl border p-4 ${theme.cardMutedClass}`}>
            <div className={`text-xs ${theme.textSecondaryClass}`}>
              Points gratuits
            </div>
            <div className="font-mono-tabular text-2xl font-bold mt-1">
              +{freePointsEarned} pts
            </div>
          </div>
        </div>

        {stakeFcfa > 0 && won && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-medium">
            Total restitué au portefeuille disponible :{' '}
            <strong className="font-mono-tabular">{formatFcfa(payoutFcfa)}</strong>{' '}
            (mise + gain net).
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onOpenWithdraw}
            className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm sm:text-base font-bold cursor-pointer min-h-[48px] ${theme.accentBgClass} ${theme.accentHoverClass}`}
          >
            <Banknote className="w-5 h-5" aria-hidden="true" />
            <span>Retirer mes gains ({formatFcfa(availableFcfa)})</span>
          </button>

          <button
            type="button"
            onClick={onGenerateNewRound}
            className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm sm:text-base font-semibold cursor-pointer min-h-[48px] ${theme.buttonSecondaryClass}`}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Générer de nouvelles questions</span>
          </button>

          <button
            type="button"
            onClick={onBackToLobby}
            className={`inline-flex items-center justify-center rounded-xl px-4 py-3.5 text-sm font-medium cursor-pointer min-h-[48px] ${theme.buttonSecondaryClass}`}
          >
            Accueil jeu
          </button>
        </div>
      </section>

      <section className={`rounded-2xl border p-6 space-y-4 ${theme.cardClass}`}>
        <h2 className="font-display text-xl font-bold">
          Correction détaillée
        </h2>
        <div className="divide-y divide-current/10">
          {records.map((rec, idx) => (
            <div
              key={`${rec.riddle.id}-${idx}`}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  {rec.isCorrect ? (
                    <CheckCircle2
                      className="w-4 h-4 text-emerald-500 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="w-4 h-4 text-red-500 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-semibold">
                    « {rec.riddle.phonetic} » → {rec.riddle.answer}
                  </span>
                  <span className={`text-xs ${theme.textSecondaryClass}`}>
                    · {rec.riddle.language}
                  </span>
                </div>
                <p className={`text-xs pl-6 ${theme.textSecondaryClass}`}>
                  {rec.riddle.meaning}
                </p>
              </div>

              <div className="pl-6 sm:pl-0 text-xs sm:text-right shrink-0">
                <div className={theme.textSecondaryClass}>
                  Ta réponse : {rec.userAnswer || '—'} (
                  {rec.userLanguage || 'Aucune langue'})
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
