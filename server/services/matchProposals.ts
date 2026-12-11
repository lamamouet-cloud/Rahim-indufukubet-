import crypto from 'node:crypto';
import type {
  DataSourceLink,
  FootballMatch,
  FootballOddsSelection,
  H2HMeetingRecord,
  MarketCategoryId,
  MatchApprovalStatus,
  MatchDecisionHistoryEntry,
  MatchProposalRecord,
  PlayerProfile,
  SportDivision,
  SuperAdminDashboardSummary,
  TeamStatsSummary,
} from '../../src/types/game.ts';
import { db, listDatabaseBackups, runAtomic, writeAuditLog } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';
import { invalidateMatchesCache } from './football.ts';
import { createNotification } from './messaging.ts';
import { getAiAgentConfig } from './sportsProvider.ts';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  try {
    if (!raw || typeof raw !== 'string') return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeMatchKeyPart(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|as|ac|ssc|afc|fk|club|sporting|de|la|du|athletic|racing)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function buildMatchFingerprint(params: {
  sportType: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
}): string {
  const day = String(params.kickoffAt || '').slice(0, 10) || 'undated';
  const sport = String(params.sportType || 'FOOTBALL').toUpperCase();
  const h = normalizeMatchKeyPart(params.homeTeam);
  const a = normalizeMatchKeyPart(params.awayTeam);
  return `${sport}::${day}::${h}::${a}`;
}

function slugifyCompId(name: string): string {
  const clean = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean.slice(0, 48) || `comp-${crypto.randomBytes(3).toString('hex')}`;
}

export function evaluateProposalCoherenceAndReliability(params: {
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  competitionName: string;
  sourceProvider: string;
  homeLogoUrl?: string | null;
  awayLogoUrl?: string | null;
  predictedOutcome?: string | null;
  performanceAnalysis?: string | null;
  dataSources?: DataSourceLink[];
}): {
  warnings: string[];
  score: number;
  label: 'HAUTE' | 'MOYENNE' | 'FAIBLE';
} {
  const warnings: string[] = [];
  let score = 45;

  const hKey = normalizeMatchKeyPart(params.homeTeam);
  const aKey = normalizeMatchKeyPart(params.awayTeam);
  if (!hKey || !aKey || hKey === aKey) {
    warnings.push('Noms des équipes incohérents ou identiques.');
    score -= 30;
  } else {
    score += 15;
  }

  const kickoffDate = new Date(params.kickoffAt);
  if (Number.isNaN(kickoffDate.getTime())) {
    warnings.push('Date et heure de coup d’envoi invalides.');
    score -= 25;
  } else {
    score += 10;
  }

  const providerLower = String(params.sourceProvider || '').toLowerCase();
  if (
    providerLower.includes('espn') ||
    providerLower.includes('api-football') ||
    providerLower.includes('football-data') ||
    providerLower.includes('gemini')
  ) {
    score += 15;
  }

  if (params.homeLogoUrl && params.awayLogoUrl) {
    score += 5;
  }
  if (params.competitionName && params.competitionName.trim().length >= 3) {
    score += 5;
  } else {
    warnings.push('Compétition non normalisée.');
  }

  if (params.performanceAnalysis && params.predictedOutcome) {
    score += 5;
  } else {
    warnings.push('Analyse IA ou résultat prévisionnel à compléter avant publication.');
  }

  if (Array.isArray(params.dataSources) && params.dataSources.length > 0) {
    score += 5;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const label: 'HAUTE' | 'MOYENNE' | 'FAIBLE' =
    clamped >= 80 ? 'HAUTE' : clamped >= 55 ? 'MOYENNE' : 'FAIBLE';
  return { warnings, score: clamped, label };
}

function toNullableInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function mapProposalRow(r: Record<string, unknown>): MatchProposalRecord {
  return {
    id: String(r.id),
    fingerprint: String(r.fingerprint),
    externalId: r.external_id ? String(r.external_id) : null,
    sportType: String(r.sport_type || 'FOOTBALL') as SportDivision,
    competitionId: String(r.competition_id),
    competitionName: String(r.competition_name),
    country: String(r.country || 'International'),
    homeTeam: String(r.home_team),
    awayTeam: String(r.away_team),
    homeLogoUrl: r.home_logo_url ? String(r.home_logo_url) : null,
    awayLogoUrl: r.away_logo_url ? String(r.away_logo_url) : null,
    kickoffAt: String(r.kickoff_at),
    matchStatus: String(r.match_status || 'SCHEDULED'),
    sourceProvider: String(r.source_provider || 'IA Sportive'),
    sourceUrl: r.source_url ? String(r.source_url) : null,
    reliabilityScore: Number(r.reliability_score ?? 50),
    reliabilityLabel: (String(r.reliability_label || 'MOYENNE') as 'HAUTE' | 'MOYENNE' | 'FAIBLE'),
    rawOddsJson: String(r.raw_odds_json || '[]'),
    markets: parseJsonSafe<FootballOddsSelection[]>(r.markets_json, []),
    duplicateOfId: r.duplicate_of_id ? String(r.duplicate_of_id) : null,
    coherenceWarnings: parseJsonSafe<string[]>(r.coherence_warnings_json, []),
    approvalStatus: String(r.approval_status || 'EN_ATTENTE') as MatchApprovalStatus,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    reviewNote: r.review_note ? String(r.review_note) : null,
    publishedMatchId: r.published_match_id ? String(r.published_match_id) : null,
    submittedByUserId: r.submitted_by_user_id ? String(r.submitted_by_user_id) : null,
    submittedByUsername: r.submitted_by_username ? String(r.submitted_by_username) : null,
    // 10 modules de statistiques sportives
    homeScore: toNullableInt(r.home_score),
    awayScore: toNullableInt(r.away_score),
    halfTimeHome: toNullableInt(r.half_time_home),
    halfTimeAway: toNullableInt(r.half_time_away),
    cornersHome: toNullableInt(r.corners_home),
    cornersAway: toNullableInt(r.corners_away),
    yellowCardsHome: toNullableInt(r.yellow_cards_home),
    yellowCardsAway: toNullableInt(r.yellow_cards_away),
    redCardsHome: toNullableInt(r.red_cards_home),
    redCardsAway: toNullableInt(r.red_cards_away),
    possessionHome: toNullableInt(r.possession_home),
    possessionAway: toNullableInt(r.possession_away),
    shotsOnTargetHome: toNullableInt(r.shots_on_target_home),
    shotsOnTargetAway: toNullableInt(r.shots_on_target_away),
    teamStats: parseJsonSafe<{ home: TeamStatsSummary; away: TeamStatsSummary } | null>(r.team_stats_json, null),
    h2hHistory: parseJsonSafe<H2HMeetingRecord[]>(r.h2h_history_json, []),
    // Analyse & Prédiction IA
    performanceAnalysis: r.performance_analysis ? String(r.performance_analysis) : null,
    predictedOutcome: r.predicted_outcome ? String(r.predicted_outcome) : null,
    predictedScore: r.predicted_score ? String(r.predicted_score) : null,
    confidenceLevel: r.confidence_level ? (String(r.confidence_level) as 'HAUTE' | 'MOYENNE' | 'FAIBLE') : null,
    confidencePercent: toNullableInt(r.confidence_percent),
    dataSources: parseJsonSafe<DataSourceLink[]>(r.data_sources_json, []),
    lastRefreshedAt: r.last_refreshed_at ? String(r.last_refreshed_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function recordMatchDecision(params: {
  proposalId?: string | null;
  matchId?: string | null;
  actorUserId: string;
  actorUsername: string;
  action: string;
  previousStatus?: string | null;
  nextStatus?: string | null;
  note?: string | null;
  changes?: Record<string, unknown>;
}): void {
  try {
    db.prepare(
      `INSERT INTO match_decision_history (id, proposal_id, match_id, actor_user_id, actor_username, action, previous_status, next_status, note, changes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    ).run(
      `dec-${crypto.randomBytes(6).toString('hex')}`,
      params.proposalId ?? null,
      params.matchId ?? null,
      params.actorUserId,
      params.actorUsername,
      params.action,
      params.previousStatus ?? null,
      params.nextStatus ?? null,
      params.note ?? null,
      JSON.stringify(params.changes ?? {})
    );
  } catch (err) {
    console.error('Failed to record match decision history:', err);
  }
}

export interface UpsertProposalInput {
  externalId?: string | null;
  sportType: SportDivision;
  competitionId?: string;
  competitionName: string;
  country?: string;
  homeTeam: string;
  awayTeam: string;
  homeLogoUrl?: string | null;
  awayLogoUrl?: string | null;
  kickoffAt: string;
  matchStatus?: string;
  sourceProvider: string;
  sourceUrl?: string | null;
  markets?: FootballOddsSelection[];
  rawOdds?: unknown;
  isVirtual?: boolean;
  edition?: string;
  matchMode?: string;
  players?: string[];
  playerProfiles?: PlayerProfile[];
  homeScore?: number | null;
  awayScore?: number | null;
  halfTimeHome?: number | null;
  halfTimeAway?: number | null;
  cornersHome?: number | null;
  cornersAway?: number | null;
  yellowCardsHome?: number | null;
  yellowCardsAway?: number | null;
  redCardsHome?: number | null;
  redCardsAway?: number | null;
  possessionHome?: number | null;
  possessionAway?: number | null;
  shotsOnTargetHome?: number | null;
  shotsOnTargetAway?: number | null;
  teamStats?: { home?: TeamStatsSummary; away?: TeamStatsSummary } | null;
  h2hHistory?: H2HMeetingRecord[];
  performanceAnalysis?: string | null;
  predictedOutcome?: string | null;
  predictedScore?: string | null;
  confidenceLevel?: 'HAUTE' | 'MOYENNE' | 'FAIBLE' | null;
  confidencePercent?: number | null;
  dataSources?: DataSourceLink[];
  lastRefreshedAt?: string | null;
}

export function upsertMatchProposal(input: UpsertProposalInput): {
  outcome: 'CREATED_PENDING' | 'UPDATED_PENDING' | 'DUPLICATE_SKIPPED';
  proposalId: string;
  duplicate: boolean;
} {
  const nowIso = new Date().toISOString();
  const cleanHome = String(input.homeTeam || '').trim();
  const cleanAway = String(input.awayTeam || '').trim();
  const cleanComp = String(input.competitionName || '').trim() || `${input.sportType} Officiel`;
  const compId = String(input.competitionId || '').trim() || slugifyCompId(cleanComp);
  const fingerprint = buildMatchFingerprint({
    sportType: input.sportType,
    homeTeam: cleanHome,
    awayTeam: cleanAway,
    kickoffAt: input.kickoffAt,
  });

  db.prepare(
    `INSERT OR IGNORE INTO football_competitions (
      id, name, country, region, sport_type, edition, match_mode, external_api_id, football_data_code, enabled
    ) VALUES (?, ?, ?, 'International', ?, ?, ?, 0, '', 1)`
  ).run(
    compId,
    cleanComp,
    String(input.country || 'International'),
    input.sportType,
    String(input.edition || 'Calendrier Officiel'),
    String(input.matchMode || (input.sportType === 'BASKETBALL' ? '5v5' : '11v11'))
  );

  // Vérifier si un match est déjà publié ou suspendu dans football_matches
  const publishedMatch = (input.externalId
    ? db
        .prepare(
          'SELECT id, approval_status FROM football_matches WHERE id = ? OR external_id = ?'
        )
        .get(input.externalId, input.externalId)
    : undefined) as { id: string; approval_status: string } | undefined;

  if (publishedMatch) {
    return {
      outcome: 'DUPLICATE_SKIPPED',
      proposalId: publishedMatch.id,
      duplicate: true,
    };
  }

  // Recherche par empreinte normalisée dans match_proposals
  const existingProposal = db
    .prepare(
      `SELECT * FROM match_proposals
       WHERE fingerprint = ? OR (external_id IS NOT NULL AND external_id = ?)
       LIMIT 1`
    )
    .get(fingerprint, input.externalId ?? null) as Record<string, unknown> | undefined;

  const evalRes = evaluateProposalCoherenceAndReliability({
    homeTeam: cleanHome,
    awayTeam: cleanAway,
    kickoffAt: input.kickoffAt,
    competitionName: cleanComp,
    sourceProvider: input.sourceProvider,
    homeLogoUrl: input.homeLogoUrl,
    awayLogoUrl: input.awayLogoUrl,
    predictedOutcome: input.predictedOutcome,
    performanceAnalysis: input.performanceAnalysis,
    dataSources: input.dataSources,
  });

  const cleanMarkets = Array.isArray(input.markets) ? input.markets : [];
  const dataSourcesJson = JSON.stringify(Array.isArray(input.dataSources) ? input.dataSources : []);
  const teamStatsJson = input.teamStats ? JSON.stringify(input.teamStats) : '{}';
  const h2hJson = JSON.stringify(Array.isArray(input.h2hHistory) ? input.h2hHistory : []);
  const refreshedAt = input.lastRefreshedAt ?? nowIso;

  if (existingProposal) {
    const existingStatus = String(existingProposal.approval_status);
    if (existingStatus === 'REFUSE' || existingStatus === 'APPROUVE' || existingStatus === 'SUSPENDU') {
      return {
        outcome: 'DUPLICATE_SKIPPED',
        proposalId: String(existingProposal.id),
        duplicate: true,
      };
    }

    const existingMarkets = parseJsonSafe<FootballOddsSelection[]>(existingProposal.markets_json, []);
    const mergedMarkets = existingMarkets.length > 0 ? existingMarkets : cleanMarkets;

    db.prepare(
      `UPDATE match_proposals SET
        match_status = ?,
        kickoff_at = ?,
        home_logo_url = COALESCE(?, home_logo_url),
        away_logo_url = COALESCE(?, away_logo_url),
        markets_json = ?,
        raw_odds_json = CASE WHEN ? != 'null' AND ? != '[]' THEN ? ELSE raw_odds_json END,
        reliability_score = ?,
        reliability_label = ?,
        coherence_warnings_json = ?,
        home_score = COALESCE(?, home_score),
        away_score = COALESCE(?, away_score),
        half_time_home = COALESCE(?, half_time_home),
        half_time_away = COALESCE(?, half_time_away),
        corners_home = COALESCE(?, corners_home),
        corners_away = COALESCE(?, corners_away),
        yellow_cards_home = COALESCE(?, yellow_cards_home),
        yellow_cards_away = COALESCE(?, yellow_cards_away),
        red_cards_home = COALESCE(?, red_cards_home),
        red_cards_away = COALESCE(?, red_cards_away),
        possession_home = COALESCE(?, possession_home),
        possession_away = COALESCE(?, possession_away),
        shots_on_target_home = COALESCE(?, shots_on_target_home),
        shots_on_target_away = COALESCE(?, shots_on_target_away),
        team_stats_json = CASE WHEN ? != '{}' THEN ? ELSE team_stats_json END,
        h2h_history_json = CASE WHEN ? != '[]' THEN ? ELSE h2h_history_json END,
        performance_analysis = COALESCE(?, performance_analysis),
        predicted_outcome = COALESCE(?, predicted_outcome),
        predicted_score = COALESCE(?, predicted_score),
        confidence_level = COALESCE(?, confidence_level),
        confidence_percent = COALESCE(?, confidence_percent),
        data_sources_json = CASE WHEN ? != '[]' THEN ? ELSE data_sources_json END,
        last_refreshed_at = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      String(input.matchStatus || existingProposal.match_status || 'SCHEDULED'),
      input.kickoffAt,
      input.homeLogoUrl ?? null,
      input.awayLogoUrl ?? null,
      JSON.stringify(mergedMarkets),
      JSON.stringify(input.rawOdds ?? []),
      JSON.stringify(input.rawOdds ?? []),
      JSON.stringify(input.rawOdds ?? []),
      evalRes.score,
      evalRes.label,
      JSON.stringify(evalRes.warnings),
      toNullableInt(input.homeScore),
      toNullableInt(input.awayScore),
      toNullableInt(input.halfTimeHome),
      toNullableInt(input.halfTimeAway),
      toNullableInt(input.cornersHome),
      toNullableInt(input.cornersAway),
      toNullableInt(input.yellowCardsHome),
      toNullableInt(input.yellowCardsAway),
      toNullableInt(input.redCardsHome),
      toNullableInt(input.redCardsAway),
      toNullableInt(input.possessionHome),
      toNullableInt(input.possessionAway),
      toNullableInt(input.shotsOnTargetHome),
      toNullableInt(input.shotsOnTargetAway),
      teamStatsJson,
      teamStatsJson,
      h2hJson,
      h2hJson,
      input.performanceAnalysis ?? null,
      input.predictedOutcome ?? null,
      input.predictedScore ?? null,
      input.confidenceLevel ?? null,
      toNullableInt(input.confidencePercent),
      dataSourcesJson,
      dataSourcesJson,
      refreshedAt,
      nowIso,
      String(existingProposal.id)
    );

    return {
      outcome: 'UPDATED_PENDING',
      proposalId: String(existingProposal.id),
      duplicate: true,
    };
  }

  // Vérifier si un match publié a la même empreinte équipes+jour
  const dayPrefix = String(input.kickoffAt || '').slice(0, 10);
  const duplicateOfId: string | null = null;
  if (dayPrefix) {
    const sameDayMatches = db
      .prepare('SELECT id, home_team, away_team FROM football_matches WHERE substr(kickoff_at, 1, 10) = ?')
      .all(dayPrefix) as Array<{ id: string; home_team: string; away_team: string }>;
    const matchTarget = sameDayMatches.find(
      (m) =>
        normalizeMatchKeyPart(m.home_team) === normalizeMatchKeyPart(cleanHome) &&
        normalizeMatchKeyPart(m.away_team) === normalizeMatchKeyPart(cleanAway)
    );
    if (matchTarget) {
      return {
        outcome: 'DUPLICATE_SKIPPED',
        proposalId: matchTarget.id,
        duplicate: true,
      };
    }
  }

  const proposalId = `PRP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const normalizedMarkets = cleanMarkets.map((mk) => ({
    ...mk,
    matchId: mk.matchId || input.externalId || proposalId,
  }));

  db.prepare(
    `INSERT INTO match_proposals (
      id, fingerprint, external_id, sport_type, competition_id, competition_name, country,
      home_team, away_team, home_logo_url, away_logo_url, kickoff_at, match_status,
      source_provider, source_url, reliability_score, reliability_label,
      raw_odds_json, markets_json, duplicate_of_id, coherence_warnings_json,
      home_score, away_score, half_time_home, half_time_away,
      corners_home, corners_away, yellow_cards_home, yellow_cards_away,
      red_cards_home, red_cards_away, possession_home, possession_away,
      shots_on_target_home, shots_on_target_away,
      team_stats_json, h2h_history_json,
      performance_analysis, predicted_outcome, predicted_score,
      confidence_level, confidence_percent, data_sources_json, last_refreshed_at,
      approval_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?, ?)`
  ).run(
    proposalId,
    fingerprint,
    input.externalId ?? null,
    input.sportType,
    compId,
    cleanComp,
    String(input.country || 'International'),
    cleanHome,
    cleanAway,
    input.homeLogoUrl ?? null,
    input.awayLogoUrl ?? null,
    input.kickoffAt,
    String(input.matchStatus || 'SCHEDULED'),
    input.sourceProvider,
    input.sourceUrl ?? null,
    evalRes.score,
    evalRes.label,
    JSON.stringify(input.rawOdds ?? []),
    JSON.stringify(normalizedMarkets),
    duplicateOfId,
    JSON.stringify(evalRes.warnings),
    toNullableInt(input.homeScore),
    toNullableInt(input.awayScore),
    toNullableInt(input.halfTimeHome),
    toNullableInt(input.halfTimeAway),
    toNullableInt(input.cornersHome),
    toNullableInt(input.cornersAway),
    toNullableInt(input.yellowCardsHome),
    toNullableInt(input.yellowCardsAway),
    toNullableInt(input.redCardsHome),
    toNullableInt(input.redCardsAway),
    toNullableInt(input.possessionHome),
    toNullableInt(input.possessionAway),
    toNullableInt(input.shotsOnTargetHome),
    toNullableInt(input.shotsOnTargetAway),
    teamStatsJson,
    h2hJson,
    input.performanceAnalysis ?? null,
    input.predictedOutcome ?? null,
    input.predictedScore ?? null,
    input.confidenceLevel ?? null,
    toNullableInt(input.confidencePercent),
    dataSourcesJson,
    refreshedAt,
    nowIso,
    nowIso
  );

  return {
    outcome: 'CREATED_PENDING',
    proposalId,
    duplicate: false,
  };
}

export function listMatchProposals(filters?: {
  status?: string;
  sportType?: string;
  search?: string;
  competitionId?: string;
  limit?: number;
}): MatchProposalRecord[] {
  const clauses: string[] = [];
  const params: Array<string | number | null> = [];

  if (filters?.status && filters.status !== 'ALL') {
    clauses.push('approval_status = ?');
    params.push(filters.status);
  }
  if (filters?.sportType && filters.sportType !== 'ALL') {
    clauses.push('sport_type = ?');
    params.push(filters.sportType);
  }
  if (filters?.competitionId && filters.competitionId !== 'ALL') {
    clauses.push('competition_id = ?');
    params.push(filters.competitionId);
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    clauses.push(
      '(LOWER(home_team) LIKE ? OR LOWER(away_team) LIKE ? OR LOWER(competition_name) LIKE ? OR LOWER(source_provider) LIKE ?)'
    );
    params.push(q, q, q, q);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, filters?.limit ?? 200));

  const rows = db
    .prepare(
      `SELECT * FROM match_proposals ${whereSql}
       ORDER BY CASE approval_status WHEN 'EN_ATTENTE' THEN 0 WHEN 'SUSPENDU' THEN 1 WHEN 'APPROUVE' THEN 2 ELSE 3 END, kickoff_at ASC
       LIMIT ?`
    )
    .all(...params, limit) as Record<string, unknown>[];

  return rows.map(mapProposalRow);
}

export function getMatchProposalById(id: string): MatchProposalRecord | null {
  const row = db
    .prepare('SELECT * FROM match_proposals WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapProposalRow(row) : null;
}

export function updateMatchProposal(
  id: string,
  patch: {
    homeTeam?: string;
    awayTeam?: string;
    competitionId?: string;
    competitionName?: string;
    country?: string;
    sportType?: SportDivision;
    kickoffAt?: string;
    matchStatus?: string;
    homeLogoUrl?: string | null;
    awayLogoUrl?: string | null;
    markets?: FootballOddsSelection[];
    reviewNote?: string | null;
    homeScore?: number | null;
    awayScore?: number | null;
    halfTimeHome?: number | null;
    halfTimeAway?: number | null;
    cornersHome?: number | null;
    cornersAway?: number | null;
    yellowCardsHome?: number | null;
    yellowCardsAway?: number | null;
    redCardsHome?: number | null;
    redCardsAway?: number | null;
    possessionHome?: number | null;
    possessionAway?: number | null;
    shotsOnTargetHome?: number | null;
    shotsOnTargetAway?: number | null;
    teamStats?: { home?: TeamStatsSummary; away?: TeamStatsSummary } | null;
    h2hHistory?: H2HMeetingRecord[];
    performanceAnalysis?: string | null;
    predictedOutcome?: string | null;
    predictedScore?: string | null;
    confidenceLevel?: 'HAUTE' | 'MOYENNE' | 'FAIBLE' | null;
    confidencePercent?: number | null;
    dataSources?: DataSourceLink[];
    lastRefreshedAt?: string | null;
  },
  actor: { id: string; username: string }
): MatchProposalRecord {
  const existing = getMatchProposalById(id);
  if (!existing) {
    throw new Error('Proposition de match introuvable.');
  }

  const nextHome = patch.homeTeam !== undefined ? patch.homeTeam.trim() : existing.homeTeam;
  const nextAway = patch.awayTeam !== undefined ? patch.awayTeam.trim() : existing.awayTeam;
  const nextCompName =
    patch.competitionName !== undefined ? patch.competitionName.trim() : existing.competitionName;
  const nextCompId =
    patch.competitionId !== undefined
      ? patch.competitionId.trim()
      : patch.competitionName !== undefined
        ? slugifyCompId(nextCompName)
        : existing.competitionId;
  const nextSport = patch.sportType ?? existing.sportType;
  const nextKickoff = patch.kickoffAt ?? existing.kickoffAt;
  const nextStatus = patch.matchStatus ?? existing.matchStatus;
  const nextHomeLogo =
    patch.homeLogoUrl !== undefined ? patch.homeLogoUrl : existing.homeLogoUrl;
  const nextAwayLogo =
    patch.awayLogoUrl !== undefined ? patch.awayLogoUrl : existing.awayLogoUrl;
  const nextMarkets = Array.isArray(patch.markets) ? patch.markets : existing.markets;

  const nextHomeScore = patch.homeScore !== undefined ? toNullableInt(patch.homeScore) : (existing.homeScore ?? null);
  const nextAwayScore = patch.awayScore !== undefined ? toNullableInt(patch.awayScore) : (existing.awayScore ?? null);
  const nextHtHome = patch.halfTimeHome !== undefined ? toNullableInt(patch.halfTimeHome) : (existing.halfTimeHome ?? null);
  const nextHtAway = patch.halfTimeAway !== undefined ? toNullableInt(patch.halfTimeAway) : (existing.halfTimeAway ?? null);
  const nextCornersHome = patch.cornersHome !== undefined ? toNullableInt(patch.cornersHome) : (existing.cornersHome ?? null);
  const nextCornersAway = patch.cornersAway !== undefined ? toNullableInt(patch.cornersAway) : (existing.cornersAway ?? null);
  const nextYellowHome = patch.yellowCardsHome !== undefined ? toNullableInt(patch.yellowCardsHome) : (existing.yellowCardsHome ?? null);
  const nextYellowAway = patch.yellowCardsAway !== undefined ? toNullableInt(patch.yellowCardsAway) : (existing.yellowCardsAway ?? null);
  const nextRedHome = patch.redCardsHome !== undefined ? toNullableInt(patch.redCardsHome) : (existing.redCardsHome ?? null);
  const nextRedAway = patch.redCardsAway !== undefined ? toNullableInt(patch.redCardsAway) : (existing.redCardsAway ?? null);
  const nextPossHome = patch.possessionHome !== undefined ? toNullableInt(patch.possessionHome) : (existing.possessionHome ?? null);
  const nextPossAway = patch.possessionAway !== undefined ? toNullableInt(patch.possessionAway) : (existing.possessionAway ?? null);
  const nextShotsHome = patch.shotsOnTargetHome !== undefined ? toNullableInt(patch.shotsOnTargetHome) : (existing.shotsOnTargetHome ?? null);
  const nextShotsAway = patch.shotsOnTargetAway !== undefined ? toNullableInt(patch.shotsOnTargetAway) : (existing.shotsOnTargetAway ?? null);
  const nextTeamStats = patch.teamStats !== undefined ? patch.teamStats : (existing.teamStats ?? null);
  const nextH2h = Array.isArray(patch.h2hHistory) ? patch.h2hHistory : (existing.h2hHistory ?? []);
  const nextAnalysis = patch.performanceAnalysis !== undefined ? patch.performanceAnalysis : (existing.performanceAnalysis ?? null);
  const nextPredictedOutcome = patch.predictedOutcome !== undefined ? patch.predictedOutcome : (existing.predictedOutcome ?? null);
  const nextPredictedScore = patch.predictedScore !== undefined ? patch.predictedScore : (existing.predictedScore ?? null);
  const nextConfidenceLevel = patch.confidenceLevel !== undefined ? patch.confidenceLevel : (existing.confidenceLevel ?? null);
  const nextConfidencePercent = patch.confidencePercent !== undefined ? toNullableInt(patch.confidencePercent) : (existing.confidencePercent ?? null);
  const nextSources = Array.isArray(patch.dataSources) ? patch.dataSources : (existing.dataSources ?? []);
  const nextRefreshedAt = patch.lastRefreshedAt ?? new Date().toISOString();

  const fingerprint = buildMatchFingerprint({
    sportType: nextSport,
    homeTeam: nextHome,
    awayTeam: nextAway,
    kickoffAt: nextKickoff,
  });

  const evalRes = evaluateProposalCoherenceAndReliability({
    homeTeam: nextHome,
    awayTeam: nextAway,
    kickoffAt: nextKickoff,
    competitionName: nextCompName,
    sourceProvider: existing.sourceProvider,
    homeLogoUrl: nextHomeLogo,
    awayLogoUrl: nextAwayLogo,
    predictedOutcome: nextPredictedOutcome,
    performanceAnalysis: nextAnalysis,
    dataSources: nextSources,
  });

  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE match_proposals SET
      fingerprint = ?,
      sport_type = ?,
      competition_id = ?,
      competition_name = ?,
      country = ?,
      home_team = ?,
      away_team = ?,
      home_logo_url = ?,
      away_logo_url = ?,
      kickoff_at = ?,
      match_status = ?,
      markets_json = ?,
      reliability_score = ?,
      reliability_label = ?,
      coherence_warnings_json = ?,
      review_note = COALESCE(?, review_note),
      home_score = ?,
      away_score = ?,
      half_time_home = ?,
      half_time_away = ?,
      corners_home = ?,
      corners_away = ?,
      yellow_cards_home = ?,
      yellow_cards_away = ?,
      red_cards_home = ?,
      red_cards_away = ?,
      possession_home = ?,
      possession_away = ?,
      shots_on_target_home = ?,
      shots_on_target_away = ?,
      team_stats_json = ?,
      h2h_history_json = ?,
      performance_analysis = ?,
      predicted_outcome = ?,
      predicted_score = ?,
      confidence_level = ?,
      confidence_percent = ?,
      data_sources_json = ?,
      last_refreshed_at = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    fingerprint,
    nextSport,
    nextCompId,
    nextCompName,
    patch.country ?? existing.country,
    nextHome,
    nextAway,
    nextHomeLogo,
    nextAwayLogo,
    nextKickoff,
    nextStatus,
    JSON.stringify(nextMarkets),
    evalRes.score,
    evalRes.label,
    JSON.stringify(evalRes.warnings),
    patch.reviewNote ?? null,
    nextHomeScore,
    nextAwayScore,
    nextHtHome,
    nextHtAway,
    nextCornersHome,
    nextCornersAway,
    nextYellowHome,
    nextYellowAway,
    nextRedHome,
    nextRedAway,
    nextPossHome,
    nextPossAway,
    nextShotsHome,
    nextShotsAway,
    JSON.stringify(nextTeamStats ?? {}),
    JSON.stringify(nextH2h),
    nextAnalysis,
    nextPredictedOutcome,
    nextPredictedScore,
    nextConfidenceLevel,
    nextConfidencePercent,
    JSON.stringify(nextSources),
    nextRefreshedAt,
    nowIso,
    id
  );

  recordMatchDecision({
    proposalId: id,
    matchId: existing.publishedMatchId,
    actorUserId: actor.id,
    actorUsername: actor.username,
    action: 'PROPOSAL_EDITED',
    previousStatus: existing.approvalStatus,
    nextStatus: existing.approvalStatus,
    note: patch.reviewNote ?? 'Modification des informations avant publication',
    changes: {
      homeTeam: nextHome,
      awayTeam: nextAway,
      kickoffAt: nextKickoff,
      predictedOutcome: nextPredictedOutcome,
      predictedScore: nextPredictedScore,
    },
  });

  writeAuditLog({
    actorUserId: actor.id,
    action: 'MATCH_PROPOSAL_EDITED',
    targetType: 'match_proposal',
    targetId: id,
    details: { homeTeam: nextHome, awayTeam: nextAway },
  });

  return getMatchProposalById(id)!;
}

export function approveMatchProposal(
  id: string,
  actor: { id: string; username: string },
  note?: string
): { proposal: MatchProposalRecord; matchId: string } {
  const existing = getMatchProposalById(id);
  if (!existing) {
    throw new Error('Proposition introuvable.');
  }

  const nowIso = new Date().toISOString();
  const matchId =
    existing.publishedMatchId ||
    (existing.externalId &&
    (existing.externalId.startsWith('espn-') ||
      existing.externalId.startsWith('af-') ||
      existing.externalId.startsWith('fd-'))
      ? existing.externalId
      : `PUB-${existing.id}`);

  const isVirtual = existing.sportType === 'FIFA' || existing.sportType === 'ESPORTS' ? 1 : 0;
  const resolvedMatchStatus = ['SCHEDULED', 'OPEN', 'LIVE', 'RUNNING', 'FINISHED'].includes(
    existing.matchStatus
  )
    ? existing.matchStatus
    : 'SCHEDULED';

  const normalizedMarkets = existing.markets.map((mk) => ({
    ...mk,
    matchId,
    matchLabel: `${existing.homeTeam} vs ${existing.awayTeam}`,
    competitionName: existing.competitionName,
    kickoffAt: existing.kickoffAt,
  }));

  const cats: MarketCategoryId[] = [
    'MATCH_RESULT',
    'DOUBLE_CHANCE',
    'GOALS',
    'BTTS',
    'CORNERS',
    'CARDS',
    'PLAYERS',
  ];
  const present = new Set(normalizedMarkets.map((m) => m.category));
  const marketReasons: Partial<Record<MarketCategoryId, string>> = {};
  for (const cat of cats) {
    if (!present.has(cat)) {
      marketReasons[cat] = 'Analyse statistique gratuite disponible dans la fiche du match.';
    }
  }

  const totalCorners =
    existing.cornersHome !== null && existing.cornersHome !== undefined &&
    existing.cornersAway !== null && existing.cornersAway !== undefined
      ? existing.cornersHome + existing.cornersAway
      : null;
  const totalYellow =
    existing.yellowCardsHome !== null && existing.yellowCardsHome !== undefined &&
    existing.yellowCardsAway !== null && existing.yellowCardsAway !== undefined
      ? existing.yellowCardsHome + existing.yellowCardsAway
      : null;
  const totalRed =
    existing.redCardsHome !== null && existing.redCardsHome !== undefined &&
    existing.redCardsAway !== null && existing.redCardsAway !== undefined
      ? existing.redCardsHome + existing.redCardsAway
      : null;

  runAtomic(() => {
    db.prepare(
      `INSERT OR IGNORE INTO football_competitions (
        id, name, country, region, sport_type, edition, match_mode, external_api_id, football_data_code, enabled
      ) VALUES (?, ?, ?, 'International', ?, 'Officiel', '11v11', 0, '', 1)`
    ).run(
      existing.competitionId,
      existing.competitionName,
      existing.country || 'International',
      existing.sportType
    );

    db.prepare(
      `INSERT INTO football_matches (
        id, external_id, competition_id, competition_name, sport_type, edition, match_mode,
        home_team, away_team, home_logo_url, away_logo_url, kickoff_at, status,
        is_virtual, is_live, result_type,
        home_score, away_score, half_time_home, half_time_away,
        home_corners, away_corners, total_corners,
        yellow_cards, red_cards, yellow_cards_home, yellow_cards_away, red_cards_home, red_cards_away,
        possession_home, possession_away, shots_on_target_home, shots_on_target_away,
        team_stats_json, h2h_history_json,
        performance_analysis, predicted_outcome, predicted_score,
        confidence_level, confidence_percent, data_sources_json, last_refreshed_at,
        markets_json, market_reasons_json,
        odds_updated_at, odds_provider, data_freshness_at, source_provider,
        control_mode, market_locked, approval_status, source_proposal_id, reliability_score
      ) VALUES (?, ?, ?, ?, ?, 'Officiel', '11v11', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AUTO', 0, 'APPROUVE', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        competition_id = excluded.competition_id,
        competition_name = excluded.competition_name,
        sport_type = excluded.sport_type,
        home_team = excluded.home_team,
        away_team = excluded.away_team,
        home_logo_url = COALESCE(excluded.home_logo_url, football_matches.home_logo_url),
        away_logo_url = COALESCE(excluded.away_logo_url, football_matches.away_logo_url),
        kickoff_at = excluded.kickoff_at,
        status = excluded.status,
        home_score = COALESCE(excluded.home_score, football_matches.home_score),
        away_score = COALESCE(excluded.away_score, football_matches.away_score),
        half_time_home = COALESCE(excluded.half_time_home, football_matches.half_time_home),
        half_time_away = COALESCE(excluded.half_time_away, football_matches.half_time_away),
        home_corners = COALESCE(excluded.home_corners, football_matches.home_corners),
        away_corners = COALESCE(excluded.away_corners, football_matches.away_corners),
        total_corners = COALESCE(excluded.total_corners, football_matches.total_corners),
        yellow_cards = COALESCE(excluded.yellow_cards, football_matches.yellow_cards),
        red_cards = COALESCE(excluded.red_cards, football_matches.red_cards),
        yellow_cards_home = COALESCE(excluded.yellow_cards_home, football_matches.yellow_cards_home),
        yellow_cards_away = COALESCE(excluded.yellow_cards_away, football_matches.yellow_cards_away),
        red_cards_home = COALESCE(excluded.red_cards_home, football_matches.red_cards_home),
        red_cards_away = COALESCE(excluded.red_cards_away, football_matches.red_cards_away),
        possession_home = COALESCE(excluded.possession_home, football_matches.possession_home),
        possession_away = COALESCE(excluded.possession_away, football_matches.possession_away),
        shots_on_target_home = COALESCE(excluded.shots_on_target_home, football_matches.shots_on_target_home),
        shots_on_target_away = COALESCE(excluded.shots_on_target_away, football_matches.shots_on_target_away),
        team_stats_json = CASE WHEN excluded.team_stats_json != '{}' THEN excluded.team_stats_json ELSE football_matches.team_stats_json END,
        h2h_history_json = CASE WHEN excluded.h2h_history_json != '[]' THEN excluded.h2h_history_json ELSE football_matches.h2h_history_json END,
        performance_analysis = COALESCE(excluded.performance_analysis, football_matches.performance_analysis),
        predicted_outcome = COALESCE(excluded.predicted_outcome, football_matches.predicted_outcome),
        predicted_score = COALESCE(excluded.predicted_score, football_matches.predicted_score),
        confidence_level = COALESCE(excluded.confidence_level, football_matches.confidence_level),
        confidence_percent = COALESCE(excluded.confidence_percent, football_matches.confidence_percent),
        data_sources_json = CASE WHEN excluded.data_sources_json != '[]' THEN excluded.data_sources_json ELSE football_matches.data_sources_json END,
        last_refreshed_at = COALESCE(excluded.last_refreshed_at, football_matches.last_refreshed_at),
        market_locked = 0,
        lock_reason = NULL,
        approval_status = 'APPROUVE',
        source_proposal_id = excluded.source_proposal_id,
        reliability_score = excluded.reliability_score`
    ).run(
      matchId,
      existing.externalId ?? matchId,
      existing.competitionId,
      existing.competitionName,
      existing.sportType,
      existing.homeTeam,
      existing.awayTeam,
      existing.homeLogoUrl,
      existing.awayLogoUrl,
      existing.kickoffAt,
      resolvedMatchStatus,
      isVirtual,
      resolvedMatchStatus === 'LIVE' ? 1 : 0,
      isVirtual ? 'VIRTUAL' : 'OFFICIAL',
      existing.homeScore ?? null,
      existing.awayScore ?? null,
      existing.halfTimeHome ?? null,
      existing.halfTimeAway ?? null,
      existing.cornersHome ?? null,
      existing.cornersAway ?? null,
      totalCorners,
      totalYellow,
      totalRed,
      existing.yellowCardsHome ?? null,
      existing.yellowCardsAway ?? null,
      existing.redCardsHome ?? null,
      existing.redCardsAway ?? null,
      existing.possessionHome ?? null,
      existing.possessionAway ?? null,
      existing.shotsOnTargetHome ?? null,
      existing.shotsOnTargetAway ?? null,
      JSON.stringify(existing.teamStats ?? {}),
      JSON.stringify(existing.h2hHistory ?? []),
      existing.performanceAnalysis ?? null,
      existing.predictedOutcome ?? null,
      existing.predictedScore ?? null,
      existing.confidenceLevel ?? null,
      existing.confidencePercent ?? null,
      JSON.stringify(existing.dataSources ?? []),
      existing.lastRefreshedAt ?? nowIso,
      JSON.stringify(normalizedMarkets),
      JSON.stringify(marketReasons),
      nowIso,
      `Validé Admin · ${existing.sourceProvider}`,
      nowIso,
      existing.sourceProvider,
      existing.id,
      existing.reliabilityScore
    );

    db.prepare(
      `UPDATE match_proposals SET
        approval_status = 'APPROUVE',
        reviewed_by = ?,
        reviewed_at = ?,
        review_note = COALESCE(?, review_note),
        published_match_id = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(actor.username, nowIso, note ?? null, matchId, nowIso, id);

    recordMatchDecision({
      proposalId: id,
      matchId,
      actorUserId: actor.id,
      actorUsername: actor.username,
      action: 'APPROVED_AND_PUBLISHED',
      previousStatus: existing.approvalStatus,
      nextStatus: 'APPROUVE',
      note: note ?? 'Proposition approuvée et publiée sur la plateforme publique',
    });

    writeAuditLog({
      actorUserId: actor.id,
      action: 'MATCH_PROPOSAL_APPROVED',
      targetType: 'match_proposal',
      targetId: id,
      details: { matchId, matchLabel: `${existing.homeTeam} vs ${existing.awayTeam}` },
    });

    // Notification de validation (auteur de la proposition ou administrateurs)
    if (existing.submittedByUserId) {
      createNotification({
        userId: existing.submittedByUserId,
        type: 'PROPOSAL_APPROVED',
        title: `Proposition approuvée : ${existing.homeTeam} vs ${existing.awayTeam}`,
        message: `Votre proposition (${existing.competitionName}) a été validée par @${actor.username} et publiée.${note ? ` Note : ${note}` : ''}`,
        metadata: { proposalId: id, matchId },
      });
      pushRealtimeEvent(existing.submittedByUserId, 'notification:new', {
        type: 'PROPOSAL_APPROVED',
        proposalId: id,
        matchId,
      });
    } else {
      const admins = db
        .prepare("SELECT id FROM users WHERE role IN ('admin', 'developer')")
        .all() as Array<{ id: string }>;
      for (const adm of admins) {
        createNotification({
          userId: adm.id,
          type: 'PROPOSAL_APPROVED',
          title: `Analyse IA publiée : ${existing.homeTeam} vs ${existing.awayTeam}`,
          message: `Approuvée et publiée par @${actor.username} (${existing.competitionName}).`,
          metadata: { proposalId: id, matchId },
        });
      }
    }
  });

  invalidateMatchesCache(matchId);
  pushRealtimeEvent('ALL', 'matches:updated', { matchId, approved: true });

  return { proposal: getMatchProposalById(id)!, matchId };
}

export function rejectMatchProposal(
  id: string,
  actor: { id: string; username: string },
  note?: string
): MatchProposalRecord {
  const existing = getMatchProposalById(id);
  if (!existing) {
    throw new Error('Proposition introuvable.');
  }

  const nowIso = new Date().toISOString();
  const reason = note?.trim() || 'Proposition refusée par l’administrateur.';

  runAtomic(() => {
    db.prepare(
      `UPDATE match_proposals SET
        approval_status = 'REFUSE',
        reviewed_by = ?,
        reviewed_at = ?,
        review_note = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(actor.username, nowIso, reason, nowIso, id);

    if (existing.publishedMatchId) {
      db.prepare(
        `UPDATE football_matches SET
          approval_status = 'REFUSE',
          status = 'SUSPENDED',
          is_live = 0,
          market_locked = 1,
          lock_reason = ?
         WHERE id = ?`
      ).run(reason, existing.publishedMatchId);
    }

    recordMatchDecision({
      proposalId: id,
      matchId: existing.publishedMatchId,
      actorUserId: actor.id,
      actorUsername: actor.username,
      action: 'REJECTED',
      previousStatus: existing.approvalStatus,
      nextStatus: 'REFUSE',
      note: reason,
    });

    writeAuditLog({
      actorUserId: actor.id,
      action: 'MATCH_PROPOSAL_REJECTED',
      targetType: 'match_proposal',
      targetId: id,
      details: { reason },
    });

    if (existing.submittedByUserId) {
      createNotification({
        userId: existing.submittedByUserId,
        type: 'PROPOSAL_REJECTED',
        title: `Proposition refusée : ${existing.homeTeam} vs ${existing.awayTeam}`,
        message: `Refusée par @${actor.username}. Motif : ${reason}`,
        metadata: { proposalId: id },
      });
      pushRealtimeEvent(existing.submittedByUserId, 'notification:new', {
        type: 'PROPOSAL_REJECTED',
        proposalId: id,
      });
    } else {
      const admins = db
        .prepare("SELECT id FROM users WHERE role IN ('admin', 'developer')")
        .all() as Array<{ id: string }>;
      for (const adm of admins) {
        createNotification({
          userId: adm.id,
          type: 'PROPOSAL_REJECTED',
          title: `Proposition IA refusée : ${existing.homeTeam} vs ${existing.awayTeam}`,
          message: `Refusée par @${actor.username} — ${reason}`,
          metadata: { proposalId: id },
        });
      }
    }
  });

  invalidateMatchesCache();
  pushRealtimeEvent('ALL', 'matches:updated', { proposalId: id, rejected: true });
  return getMatchProposalById(id)!;
}

export function suspendProposalOrMatch(params: {
  proposalId?: string;
  matchId?: string;
  actor: { id: string; username: string };
  note?: string;
}): void {
  const nowIso = new Date().toISOString();
  const reason =
    params.note?.trim() || 'Match retiré / suspendu par décision Super Admin.';

  runAtomic(() => {
    let resolvedMatchId = params.matchId ?? null;
    let resolvedProposalId = params.proposalId ?? null;

    if (resolvedProposalId) {
      const prop = getMatchProposalById(resolvedProposalId);
      if (!prop) throw new Error('Proposition introuvable.');
      resolvedMatchId = prop.publishedMatchId ?? resolvedMatchId;

      db.prepare(
        `UPDATE match_proposals SET
          approval_status = 'SUSPENDU',
          reviewed_by = ?,
          reviewed_at = ?,
          review_note = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(params.actor.username, nowIso, reason, nowIso, resolvedProposalId);
    }

    if (resolvedMatchId) {
      const matchRow = db
        .prepare('SELECT id, source_proposal_id, approval_status FROM football_matches WHERE id = ?')
        .get(resolvedMatchId) as
        | { id: string; source_proposal_id: string | null; approval_status: string }
        | undefined;
      if (matchRow) {
        if (!resolvedProposalId && matchRow.source_proposal_id) {
          resolvedProposalId = matchRow.source_proposal_id;
          db.prepare(
            `UPDATE match_proposals SET
              approval_status = 'SUSPENDU',
              reviewed_by = ?,
              reviewed_at = ?,
              review_note = ?,
              updated_at = ?
             WHERE id = ?`
          ).run(params.actor.username, nowIso, reason, nowIso, resolvedProposalId);
        }

        db.prepare(
          `UPDATE football_matches SET
            approval_status = 'SUSPENDU',
            status = 'SUSPENDED',
            is_live = 0,
            market_locked = 1,
            lock_reason = ?,
            status_reason = ?
           WHERE id = ?`
        ).run(reason, reason, resolvedMatchId);
      }
    }

    recordMatchDecision({
      proposalId: resolvedProposalId,
      matchId: resolvedMatchId,
      actorUserId: params.actor.id,
      actorUsername: params.actor.username,
      action: 'SUSPENDED',
      nextStatus: 'SUSPENDU',
      note: reason,
    });

    writeAuditLog({
      actorUserId: params.actor.id,
      action: 'MATCH_OR_PROPOSAL_SUSPENDED',
      targetType: resolvedMatchId ? 'football_match' : 'match_proposal',
      targetId: String(resolvedMatchId || resolvedProposalId),
      details: { reason },
    });
  });

  invalidateMatchesCache(params.matchId);
  pushRealtimeEvent('ALL', 'matches:updated', {
    matchId: params.matchId,
    suspended: true,
  });
}

export function reactivatePublishedMatch(
  matchId: string,
  actor: { id: string; username: string },
  note?: string
): void {
  const row = db
    .prepare('SELECT id, source_proposal_id, approval_status, kickoff_at FROM football_matches WHERE id = ?')
    .get(matchId) as
    | { id: string; source_proposal_id: string | null; approval_status: string; kickoff_at: string }
    | undefined;
  if (!row) {
    throw new Error('Rencontre introuvable.');
  }
  const nowIso = new Date().toISOString();
  const nextMatchStatus =
    new Date(row.kickoff_at).getTime() > Date.now() ? 'OPEN' : 'LIVE';

  runAtomic(() => {
    db.prepare(
      `UPDATE football_matches SET
        approval_status = 'APPROUVE',
        status = ?,
        is_live = ?,
        market_locked = 0,
        lock_reason = NULL,
        status_reason = ?
       WHERE id = ?`
    ).run(
      nextMatchStatus,
      nextMatchStatus === 'LIVE' ? 1 : 0,
      note?.trim() || 'Rencontre réactivée par l’administrateur.',
      matchId
    );

    if (row.source_proposal_id) {
      db.prepare(
        `UPDATE match_proposals SET approval_status = 'APPROUVE', reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`
      ).run(actor.username, nowIso, nowIso, row.source_proposal_id);
    }

    recordMatchDecision({
      proposalId: row.source_proposal_id,
      matchId,
      actorUserId: actor.id,
      actorUsername: actor.username,
      action: 'REACTIVATED',
      previousStatus: row.approval_status,
      nextStatus: 'APPROUVE',
      note: note ?? 'Match réactivé et remis en ligne',
    });

    writeAuditLog({
      actorUserId: actor.id,
      action: 'MATCH_REACTIVATED',
      targetType: 'football_match',
      targetId: matchId,
    });
  });

  invalidateMatchesCache(matchId);
  pushRealtimeEvent('ALL', 'matches:updated', { matchId, reactivated: true });
}

export function batchDecideProposals(
  ids: string[],
  decision: 'APPROVE' | 'REJECT' | 'SUSPEND',
  actor: { id: string; username: string },
  note?: string
): { processed: number; failed: Array<{ id: string; error: string }> } {
  let processed = 0;
  const failed: Array<{ id: string; error: string }> = [];

  for (const id of ids) {
    try {
      if (decision === 'APPROVE') {
        approveMatchProposal(id, actor, note);
      } else if (decision === 'REJECT') {
        rejectMatchProposal(id, actor, note);
      } else {
        suspendProposalOrMatch({ proposalId: id, actor, note });
      }
      processed += 1;
    } catch (err) {
      failed.push({
        id,
        error: err instanceof Error ? err.message : 'Erreur de traitement',
      });
    }
  }

  return { processed, failed };
}

export function deleteMatchProposal(
  id: string,
  actor: { id: string; username: string }
): void {
  const prop = getMatchProposalById(id);
  if (!prop) {
    throw new Error('Proposition introuvable.');
  }
  if (prop.publishedMatchId) {
    const bound = db
      .prepare('SELECT COUNT(*) AS cnt FROM user_match_predictions WHERE match_id = ?')
      .get(prop.publishedMatchId) as { cnt: number };
    if (bound.cnt > 0) {
      throw new Error(
        `Suppression impossible : ${bound.cnt} pronostic(s) sont liés à ce match publié. Utilisez « Suspendre ».`
      );
    }
  }
  db.prepare('DELETE FROM match_proposals WHERE id = ?').run(id);
  recordMatchDecision({
    proposalId: id,
    matchId: prop.publishedMatchId,
    actorUserId: actor.id,
    actorUsername: actor.username,
    action: 'PROPOSAL_DELETED',
    previousStatus: prop.approvalStatus,
    nextStatus: 'DELETED',
    note: 'Proposition supprimée par l’administrateur',
  });
  writeAuditLog({
    actorUserId: actor.id,
    action: 'MATCH_PROPOSAL_DELETED',
    targetType: 'match_proposal',
    targetId: id,
  });
}

export function updatePublishedMatchMarketControls(
  matchId: string,
  payload: {
    disabledMarkets?: MarketCategoryId[];
    maxStakeFcfa?: number | null;
    markets?: FootballOddsSelection[];
    oddsProvider?: string | null;
  },
  actor: { id: string; username: string }
): void {
  const existing = db
    .prepare('SELECT id, home_team, away_team, competition_name, kickoff_at FROM football_matches WHERE id = ?')
    .get(matchId) as
    | { id: string; home_team: string; away_team: string; competition_name: string; kickoff_at: string }
    | undefined;
  if (!existing) {
    throw new Error('Rencontre publiée introuvable.');
  }

  const nowIso = new Date().toISOString();
  const validCategories = new Set<MarketCategoryId>([
    'MATCH_RESULT',
    'DOUBLE_CHANCE',
    'GOALS',
    'BTTS',
    'CORNERS',
    'CARDS',
    'PLAYERS',
  ]);

  const cleanDisabled = Array.isArray(payload.disabledMarkets)
    ? payload.disabledMarkets.filter((c) => validCategories.has(c))
    : undefined;

  runAtomic(() => {
    if (cleanDisabled !== undefined) {
      db.prepare('UPDATE football_matches SET disabled_markets_json = ? WHERE id = ?').run(
        JSON.stringify(cleanDisabled),
        matchId
      );
    }
    recordMatchDecision({
      matchId,
      actorUserId: actor.id,
      actorUsername: actor.username,
      action: 'MATCH_MODULES_UPDATED',
      note: 'Paramètres des modules d’analyse mis à jour',
      changes: {
        disabledMarkets: cleanDisabled,
        updatedAt: nowIso,
      },
    });
  });

  invalidateMatchesCache(matchId);
  pushRealtimeEvent('ALL', 'matches:updated', { matchId });
}

export function purgeAllMatchesAdmin(
  actor: { id: string; username: string },
  reason?: string
): { deletedMatches: number; deletedProposals: number } {
  let deletedMatches = 0;
  let deletedProposals = 0;

  runAtomic(() => {
    const mRes = db.prepare('DELETE FROM football_matches').run();
    const pRes = db.prepare('DELETE FROM match_proposals').run();
    db.prepare('DELETE FROM match_decision_history').run();
    db.prepare("DELETE FROM admin_coupons WHERE id LIKE 'cpn-%'").run();
    db.prepare("DELETE FROM loto_grids WHERE id = 'LOTO-UCL-01'").run();

    deletedMatches = Number(mRes.changes ?? 0);
    deletedProposals = Number(pRes.changes ?? 0);

    recordMatchDecision({
      actorUserId: actor.id,
      actorUsername: actor.username,
      action: 'PURGE_ALL_MATCHES',
      note: reason?.trim() || 'Suppression intégrale des matchs et propositions par le Super Admin',
      changes: { deletedMatches, deletedProposals },
    });

    writeAuditLog({
      actorUserId: actor.id,
      action: 'ALL_MATCHES_PURGED_BY_SUPER_ADMIN',
      targetType: 'system',
      targetId: 'football_matches',
      details: { deletedMatches, deletedProposals, reason: reason ?? null },
    });
  });

  invalidateMatchesCache();
  pushRealtimeEvent('ALL', 'matches:updated', { purged: true });
  return { deletedMatches, deletedProposals };
}

export function listMatchDecisionHistory(limit = 80): MatchDecisionHistoryEntry[] {
  const safeLimit = Math.max(1, Math.min(300, limit));
  const decisionRows = db
    .prepare('SELECT * FROM match_decision_history ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit) as Record<string, unknown>[];

  return decisionRows.map((d) => ({
    id: String(d.id),
    proposalId: d.proposal_id ? String(d.proposal_id) : null,
    matchId: d.match_id ? String(d.match_id) : null,
    actorUserId: String(d.actor_user_id),
    actorUsername: String(d.actor_username),
    action: String(d.action),
    previousStatus: d.previous_status ? String(d.previous_status) : null,
    nextStatus: d.next_status ? String(d.next_status) : null,
    note: d.note ? String(d.note) : null,
    changesJson: String(d.changes_json || '{}'),
    createdAt: String(d.created_at),
  }));
}

export function getSuperAdminDashboardSummary(): SuperAdminDashboardSummary {
  const aiCfg = getAiAgentConfig();

  const proposalCounts = db
    .prepare(
      `SELECT
        COUNT(*) AS totalDetected,
        SUM(CASE WHEN approval_status = 'EN_ATTENTE' THEN 1 ELSE 0 END) AS pendingProposals,
        SUM(CASE WHEN approval_status = 'APPROUVE' THEN 1 ELSE 0 END) AS approvedProposals,
        SUM(CASE WHEN approval_status = 'REFUSE' THEN 1 ELSE 0 END) AS refusedProposals,
        SUM(CASE WHEN approval_status = 'SUSPENDU' THEN 1 ELSE 0 END) AS suspendedProposals
       FROM match_proposals`
    )
    .get() as Record<string, unknown>;

  const publishedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM football_matches WHERE COALESCE(approval_status, 'APPROUVE') = 'APPROUVE'`
    )
    .get() as { cnt: number };

  const decWindowRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM football_matches
       WHERE COALESCE(approval_status, 'APPROUVE') = 'APPROUVE'
         AND substr(kickoff_at, 1, 10) >= '2026-12-11'
         AND substr(kickoff_at, 1, 10) <= '2026-12-31'`
    )
    .get() as { cnt: number };

  const predictionsRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM user_match_predictions')
    .get() as { cnt: number };

  const referralsRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM referrals')
    .get() as { cnt: number };

  const compRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM football_competitions WHERE enabled = 1`)
    .get() as { cnt: number };

  const latestRun = db
    .prepare(`SELECT started_at, finished_at FROM ai_agent_runs ORDER BY started_at DESC LIMIT 1`)
    .get() as { started_at?: string; finished_at?: string } | undefined;

  const riskCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM risk_alerts WHERE resolved = 0`)
    .get() as { cnt: number };

  const proposalsByDay: Array<{ day: string; detected: number; approved: number; refused: number }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(Date.now() - offset * 86400 * 1000);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    const row = db
      .prepare(
        `SELECT
          COUNT(*) AS detected,
          SUM(CASE WHEN approval_status = 'APPROUVE' THEN 1 ELSE 0 END) AS approved,
          SUM(CASE WHEN approval_status = 'REFUSE' THEN 1 ELSE 0 END) AS refused
         FROM match_proposals WHERE substr(created_at, 1, 10) = ?`
      )
      .get(isoDay) as Record<string, unknown>;
    proposalsByDay.push({
      day: label,
      detected: Number(row?.detected ?? 0),
      approved: Number(row?.approved ?? 0),
      refused: Number(row?.refused ?? 0),
    });
  }

  const bySportRows = db
    .prepare(
      `SELECT sport_type,
        COUNT(*) AS count,
        SUM(CASE WHEN approval_status = 'APPROUVE' THEN 1 ELSE 0 END) AS published
       FROM match_proposals
       GROUP BY sport_type`
    )
    .all() as Array<{ sport_type: string; count: number; published: number }>;

  const byApprovalStatus: Array<{ status: MatchApprovalStatus; count: number }> = [
    { status: 'EN_ATTENTE', count: Number(proposalCounts?.pendingProposals ?? 0) },
    { status: 'APPROUVE', count: Number(proposalCounts?.approvedProposals ?? 0) },
    { status: 'REFUSE', count: Number(proposalCounts?.refusedProposals ?? 0) },
    { status: 'SUSPENDU', count: Number(proposalCounts?.suspendedProposals ?? 0) },
  ];

  const decisionHistory = listMatchDecisionHistory(60);

  const recentAlerts: SuperAdminDashboardSummary['recentAlerts'] = [];
  const runErrRows = db
    .prepare("SELECT id, summary, status, started_at FROM ai_agent_runs WHERE status IN ('ERROR', 'PARTIAL') ORDER BY started_at DESC LIMIT 4")
    .all() as Array<{ id: string; summary: string; status: string; started_at: string }>;
  for (const run of runErrRows) {
    recentAlerts.push({
      id: run.id,
      severity: run.status === 'ERROR' ? 'CRITICAL' : 'WARNING',
      title: `Collecte IA (${run.status})`,
      detail: run.summary,
      createdAt: run.started_at,
    });
  }

  return {
    kpis: {
      totalDetected: Number(proposalCounts?.totalDetected ?? 0),
      pendingProposals: Number(proposalCounts?.pendingProposals ?? 0),
      approvedProposals: Number(proposalCounts?.approvedProposals ?? 0),
      refusedProposals: Number(proposalCounts?.refusedProposals ?? 0),
      suspendedProposals: Number(proposalCounts?.suspendedProposals ?? 0),
      publishedMatches: Number(publishedRow?.cnt ?? 0),
      monitoredCompetitions: Number(compRow?.cnt ?? 0),
      lastSyncAt: latestRun?.finished_at ?? latestRun?.started_at ?? null,
      searchEngineActive: aiCfg.enabled,
      activeAlertsCount: Number(riskCountRow?.cnt ?? 0),
      decemberWindowMatches: Number(decWindowRow?.cnt ?? 0),
      predictionsCount: Number(predictionsRow?.cnt ?? 0),
      referralsPreservedCount: Number(referralsRow?.cnt ?? 0),
      backupsCount: listDatabaseBackups().length,
    },
    charts: {
      proposalsByDay,
      bySport: bySportRows.map((s) => ({
        sport: s.sport_type,
        count: Number(s.count),
        published: Number(s.published),
      })),
      byApprovalStatus,
    },
    decisionHistory,
    recentAlerts,
  };
}
