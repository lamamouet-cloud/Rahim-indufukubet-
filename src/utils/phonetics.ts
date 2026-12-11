import type { Language, RankTitle, Riddle } from '../types/game.ts';

/**
 * Normalizes a string by removing accents, punctuation, extra whitespace,
 * and converting to lowercase for forgiving phonetic answer matching.
 */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes Levenshtein edit distance between two normalized strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array<number>(n + 1).fill(0)
  );

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }

  return dp[m][n];
}

/**
 * Checks whether the player's text guess matches the target answer or any accepted alias,
 * tolerating accents, spacing variations, and minor typos.
 */
export function isWordMatch(userInput: string, riddle: Riddle): boolean {
  const normalizedGuess = normalizeText(userInput);
  if (!normalizedGuess) return false;

  const compactGuess = normalizedGuess.replace(/\s+/g, '');
  const candidates = [riddle.answer, ...(riddle.acceptedAnswers ?? [])];

  for (const candidate of candidates) {
    const normalizedTarget = normalizeText(candidate);
    const compactTarget = normalizedTarget.replace(/\s+/g, '');

    if (normalizedGuess === normalizedTarget || compactGuess === compactTarget) {
      return true;
    }

    // Allow minor typos proportional to word length
    const maxDistance =
      compactTarget.length >= 9 ? 2 : compactTarget.length >= 4 ? 1 : 0;

    if (
      maxDistance > 0 &&
      (levenshteinDistance(normalizedGuess, normalizedTarget) <= maxDistance ||
        levenshteinDistance(compactGuess, compactTarget) <= maxDistance)
    ) {
      return true;
    }
  }

  return false;
}

export function evaluateAnswer(
  userInput: string,
  userLanguage: Language | '',
  riddle: Riddle
): {
  wordMatched: boolean;
  languageMatched: boolean;
  isCorrect: boolean;
} {
  const wordMatched = isWordMatch(userInput, riddle);
  const languageMatched = userLanguage === riddle.language;
  return {
    wordMatched,
    languageMatched,
    isCorrect: wordMatched && languageMatched,
  };
}

export function calculateGradeOutOf20(correct: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round(((correct / total) * 20) * 10) / 10;
}

export function getRankFromRate(correct: number, total: number): RankTitle {
  if (total <= 0) return 'Débutant';
  const ratio = correct / total;
  if (ratio >= 0.8) return 'Génie des sons';
  if (ratio >= 0.45) return 'Déchiffreur';
  return 'Débutant';
}

export function formatFcfa(amount: number): string {
  return `${amount.toLocaleString('fr-FR')} FCFA`;
}
