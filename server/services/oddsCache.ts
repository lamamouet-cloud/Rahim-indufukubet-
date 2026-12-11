import type { FootballMatch, FootballOddsSelection } from '../../src/types/game.ts';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class InMemoryOddsCache {
  private matchesCache: CacheEntry<FootballMatch[]> | null = null;
  private matchById = new Map<string, CacheEntry<FootballMatch>>();
  private ttlMs = 15_000;
  private hits = 0;
  private misses = 0;
  private invalidations = 0;

  // Mutex applicatif par utilisateur pour sérialiser les créations de tickets
  private userQueues = new Map<string, Promise<unknown>>();

  getMatches(): FootballMatch[] | null {
    if (!this.matchesCache) {
      this.misses += 1;
      return null;
    }
    if (Date.now() > this.matchesCache.expiresAt) {
      this.matchesCache = null;
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return this.matchesCache.value;
  }

  setMatches(matches: FootballMatch[]): void {
    const expiresAt = Date.now() + this.ttlMs;
    this.matchesCache = { value: matches, expiresAt };
    this.matchById.clear();
    for (const m of matches) {
      this.matchById.set(m.id, { value: m, expiresAt });
    }
  }

  getMatch(matchId: string): FootballMatch | null {
    const entry = this.matchById.get(matchId);
    if (!entry || Date.now() > entry.expiresAt) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return entry.value;
  }

  invalidate(matchId?: string): void {
    this.invalidations += 1;
    this.matchesCache = null;
    if (matchId) {
      this.matchById.delete(matchId);
    } else {
      this.matchById.clear();
    }
  }

  getStats() {
    return {
      engine: process.env.REDIS_URL ? 'Memory+Redis-Ready' : 'RAM In-Memory LRU/TTL',
      ttlSeconds: Math.round(this.ttlMs / 1000),
      cachedMatches: this.matchById.size,
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      hitRatePercent:
        this.hits + this.misses > 0
          ? Math.round((this.hits / (this.hits + this.misses)) * 100)
          : 100,
    };
  }

  async withUserTicketLock<T>(userId: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.userQueues.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.userQueues.set(userId, chained);

    try {
      await prev;
      return await fn();
    } finally {
      release();
      if (this.userQueues.get(userId) === chained) {
        this.userQueues.delete(userId);
      }
    }
  }
}

export const oddsCache = new InMemoryOddsCache();

/**
 * Algorithme MyCombi (Bet Builder) : détecte les sélections incompatibles sur un même match
 * et applique un facteur de corrélation réaliste entre marchés d'une même rencontre.
 */
export function computeMyCombiPricing(
  selections: FootballOddsSelection[]
): {
  valid: boolean;
  error?: string;
  rawProduct: number;
  correlationFactor: number;
  adjustedOdds: number;
} {
  if (selections.length === 0) {
    return {
      valid: false,
      error: 'Aucune sélection.',
      rawProduct: 1,
      correlationFactor: 1,
      adjustedOdds: 1,
    };
  }

  const byMatch = new Map<string, FootballOddsSelection[]>();
  for (const s of selections) {
    const list = byMatch.get(s.matchId) ?? [];
    list.push(s);
    byMatch.set(s.matchId, list);
  }

  let totalCorrelationFactor = 1;
  for (const [, legs] of byMatch) {
    if (legs.length <= 1) continue;

    // Vérifier incompatibilités directes sur le même match
    const matchResults = legs.filter((l) => l.category === 'MATCH_RESULT');
    if (matchResults.length > 1) {
      return {
        valid: false,
        error: `MyCombi incompatible sur ${legs[0].matchLabel} : plusieurs résultats 1N2 sélectionnés.`,
        rawProduct: 1,
        correlationFactor: 1,
        adjustedOdds: 1,
      };
    }

    const bttsLegs = legs.filter((l) => l.category === 'BTTS');
    if (bttsLegs.length > 1) {
      return {
        valid: false,
        error: `MyCombi incompatible sur ${legs[0].matchLabel} : sélectionnez Oui OU Non pour BTTS.`,
        rawProduct: 1,
        correlationFactor: 1,
        adjustedOdds: 1,
      };
    }

    const hasExactScore = legs.some((l) => l.marketName === 'Score exact');
    if (legs.filter((l) => l.marketName === 'Score exact').length > 1) {
      return {
        valid: false,
        error: `MyCombi incompatible sur ${legs[0].matchLabel} : un seul Score Exact autorisé.`,
        rawProduct: 1,
        correlationFactor: 1,
        adjustedOdds: 1,
      };
    }
    if (hasExactScore && matchResults.length > 0) {
      totalCorrelationFactor *= 0.78;
    }

    // Corrélation positive (ex: Victoire + Plus de 2.5 buts + BTTS + Buteur)
    const sameMatchExtraLegs = legs.length - 1;
    const perLegFactor = Math.max(0.84, 1 - sameMatchExtraLegs * 0.055);
    totalCorrelationFactor *= Math.pow(perLegFactor, 1);
  }

  const rawProduct = selections.reduce((acc, s) => acc * s.odds, 1);
  const adjustedOdds = Math.max(
    1.05,
    Math.round(rawProduct * totalCorrelationFactor * 1000) / 1000
  );

  return {
    valid: true,
    rawProduct: Math.round(rawProduct * 1000) / 1000,
    correlationFactor: Math.round(totalCorrelationFactor * 1000) / 1000,
    adjustedOdds,
  };
}
