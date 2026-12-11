import crypto from 'node:crypto';
import type {
  AiAgentConfig,
  AiAgentRunRecord,
  FootballCompetition,
  FootballMatch,
  FootballOddsSelection,
  LiveMatchEvent,
  MarketCategoryId,
  SportDivision,
  SystemHealthReport,
} from '../../src/types/game.ts';
import { db, writeAuditLog } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';
import { createNotification } from './messaging.ts';
import { upsertMatchProposal } from './matchProposals.ts';
import {
  invalidateMatchesCache,
  promoteLiveTicketsToInProgress,
  settleMatchesFromOfficialResults,
} from './football.ts';

export interface PublicLeagueDef {
  sportPath: 'soccer' | 'basketball' | 'tennis' | 'hockey';
  code: string;
  id: string;
  name: string;
  country: string;
  region: FootballCompetition['region'];
  sportType: SportDivision;
  edition: string;
  matchMode: string;
  oddsApiKey?: string;
}

export const OFFICIAL_LEAGUES: PublicLeagueDef[] = [
  // FOOTBALL
  {
    sportPath: 'soccer',
    code: 'eng.1',
    id: 'eng-premier-league',
    name: 'Football · Premier League',
    country: 'Angleterre',
    region: 'Europe',
    sportType: 'FOOTBALL',
    edition: 'Saison Officielle',
    matchMode: '11v11',
    oddsApiKey: 'soccer_epl',
  },
  {
    sportPath: 'soccer',
    code: 'fra.1',
    id: 'fra-ligue-1',
    name: 'Football · Ligue 1 McDonald’s',
    country: 'France',
    region: 'Europe',
    sportType: 'FOOTBALL',
    edition: 'Saison Officielle',
    matchMode: '11v11',
    oddsApiKey: 'soccer_france_ligue_one',
  },
  {
    sportPath: 'soccer',
    code: 'esp.1',
    id: 'esp-la-liga',
    name: 'Football · LaLiga EA Sports',
    country: 'Espagne',
    region: 'Europe',
    sportType: 'FOOTBALL',
    edition: 'Saison Officielle',
    matchMode: '11v11',
    oddsApiKey: 'soccer_spain_la_liga',
  },
  {
    sportPath: 'soccer',
    code: 'ita.1',
    id: 'ita-serie-a',
    name: 'Football · Serie A Enilive',
    country: 'Italie',
    region: 'Europe',
    sportType: 'FOOTBALL',
    edition: 'Saison Officielle',
    matchMode: '11v11',
    oddsApiKey: 'soccer_italy_serie_a',
  },
  {
    sportPath: 'soccer',
    code: 'ger.1',
    id: 'ger-bundesliga',
    name: 'Football · Bundesliga',
    country: 'Allemagne',
    region: 'Europe',
    sportType: 'FOOTBALL',
    edition: 'Saison Officielle',
    matchMode: '11v11',
    oddsApiKey: 'soccer_germany_bundesliga',
  },
  {
    sportPath: 'soccer',
    code: 'uefa.champions',
    id: 'uefa-champions-league',
    name: 'Football · UEFA Champions League',
    country: 'Europe',
    region: 'International',
    sportType: 'FOOTBALL',
    edition: 'UEFA Officiel',
    matchMode: '11v11',
    oddsApiKey: 'soccer_uefa_champs_league',
  },
  {
    sportPath: 'soccer',
    code: 'uefa.europa',
    id: 'uefa-europa-league',
    name: 'Football · UEFA Europa League',
    country: 'Europe',
    region: 'International',
    sportType: 'FOOTBALL',
    edition: 'UEFA Officiel',
    matchMode: '11v11',
    oddsApiKey: 'soccer_uefa_europa_league',
  },
  // BASKETBALL
  {
    sportPath: 'basketball',
    code: 'nba',
    id: 'nba-usa',
    name: 'Basketball · NBA',
    country: 'États-Unis',
    region: 'International',
    sportType: 'BASKETBALL',
    edition: 'NBA Officiel',
    matchMode: '5v5',
    oddsApiKey: 'basketball_nba',
  },
  // TENNIS
  {
    sportPath: 'tennis',
    code: 'atp',
    id: 'atp-tour',
    name: 'Tennis · Circuit ATP',
    country: 'International',
    region: 'International',
    sportType: 'TENNIS',
    edition: 'ATP Tour',
    matchMode: 'Simple',
  },
  {
    sportPath: 'tennis',
    code: 'wta',
    id: 'wta-tour',
    name: 'Tennis · Circuit WTA',
    country: 'International',
    region: 'International',
    sportType: 'TENNIS',
    edition: 'WTA Tour',
    matchMode: 'Simple',
  },
  // HOCKEY
  {
    sportPath: 'hockey',
    code: 'nhl',
    id: 'nhl-ice-hockey',
    name: 'Hockey · NHL',
    country: 'Amérique du Nord',
    region: 'International',
    sportType: 'HOCKEY',
    edition: 'NHL Officiel',
    matchMode: 'Glace',
    oddsApiKey: 'icehockey_nhl',
  },
];

function normalizeTeamKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|as|ac|ssc|afc|fk|club|sporting|de|la|du|athletic|racing)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Convertit une cote américaine (+/-) réelle en cote décimale.
 * Retourne null si la valeur source est invalide (aucune cote fabriquée).
 */
function americanMoneylineToDecimal(ml: unknown): number | null {
  const num = Number(ml);
  if (!Number.isFinite(num) || num === 0) return null;
  let dec: number;
  if (num > 0) {
    dec = 1 + num / 100;
  } else {
    dec = 1 + 100 / Math.abs(num);
  }
  if (!Number.isFinite(dec) || dec <= 1.01 || dec > 100) return null;
  return Math.round(dec * 100) / 100;
}

function parseEspnOfficialOdds(params: {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  competitionName: string;
  kickoffAt: string;
  sportType: SportDivision;
  rawOdds: unknown;
  nowIso: string;
}): {
  markets: FootballOddsSelection[];
  providerName: string | null;
} {
  if (!Array.isArray(params.rawOdds) || params.rawOdds.length === 0) {
    return { markets: [], providerName: null };
  }
  const first = params.rawOdds[0] as Record<string, unknown>;
  if (!first || typeof first !== 'object') {
    return { markets: [], providerName: null };
  }

  const providerObj = first.provider as { name?: string } | undefined;
  const providerName = providerObj?.name ? `ESPN · ${String(providerObj.name)}` : 'ESPN Public Odds';

  const homeOddsObj = first.homeTeamOdds as Record<string, unknown> | undefined;
  const awayOddsObj = first.awayTeamOdds as Record<string, unknown> | undefined;
  const drawOddsObj = first.drawOdds as Record<string, unknown> | undefined;

  const odd1 = americanMoneylineToDecimal(homeOddsObj?.moneyLine);
  const odd2 = americanMoneylineToDecimal(awayOddsObj?.moneyLine);
  const oddN = americanMoneylineToDecimal(drawOddsObj?.moneyLine);

  const label = `${params.homeTeam} vs ${params.awayTeam}`;
  const base = {
    matchId: params.matchId,
    matchLabel: label,
    competitionName: params.competitionName,
    kickoffAt: params.kickoffAt,
    updatedAt: params.nowIso,
  };

  const markets: FootballOddsSelection[] = [];
  if (odd1 && odd2) {
    const marketName =
      params.sportType === 'FOOTBALL' ? 'Résultat final (1N2)' : 'Vainqueur du match';
    markets.push({
      ...base,
      category: 'MATCH_RESULT',
      marketName,
      selectionLabel: `Victoire ${params.homeTeam} (1)`,
      odds: odd1,
    });
    if (oddN && params.sportType === 'FOOTBALL') {
      markets.push({
        ...base,
        category: 'MATCH_RESULT',
        marketName,
        selectionLabel: 'Match nul (N)',
        odds: oddN,
      });
    }
    markets.push({
      ...base,
      category: 'MATCH_RESULT',
      marketName,
      selectionLabel: `Victoire ${params.awayTeam} (2)`,
      odds: odd2,
    });
  }

  const totalObj = first.total as {
    over?: { close?: { odds?: string | number }; open?: { odds?: string | number } };
    under?: { close?: { odds?: string | number }; open?: { odds?: string | number } };
  } | undefined;
  const overUnderLine = Number(first.overUnder);
  const overDec = americanMoneylineToDecimal(
    totalObj?.over?.close?.odds ?? totalObj?.over?.open?.odds ?? first.overOdds
  );
  const underDec = americanMoneylineToDecimal(
    totalObj?.under?.close?.odds ?? totalObj?.under?.open?.odds ?? first.underOdds
  );

  if (Number.isFinite(overUnderLine) && overUnderLine > 0 && overDec && underDec) {
    const frLine = String(overUnderLine).replace('.', ',');
    const unit = params.sportType === 'BASKETBALL' ? 'points' : 'buts';
    markets.push({
      ...base,
      category: 'GOALS',
      marketName: `Total ${unit} (${frLine})`,
      selectionLabel: `Plus de ${frLine} ${unit}`,
      odds: overDec,
    });
    markets.push({
      ...base,
      category: 'GOALS',
      marketName: `Total ${unit} (${frLine})`,
      selectionLabel: `Moins de ${frLine} ${unit}`,
      odds: underDec,
    });
  }

  return {
    markets,
    providerName: markets.length > 0 ? providerName : null,
  };
}

function buildMissingReasonsForStatus(
  status: FootballMatch['status'],
  markets: FootballOddsSelection[]
): Partial<Record<MarketCategoryId, string>> {
  const cats: MarketCategoryId[] = [
    'MATCH_RESULT',
    'DOUBLE_CHANCE',
    'GOALS',
    'BTTS',
    'CORNERS',
    'CARDS',
    'PLAYERS',
  ];
  const present = new Set(markets.map((m) => m.category));
  const isBlocked =
    status === 'FINISHED' ||
    status === 'SETTLED' ||
    status === 'POSTPONED' ||
    status === 'CANCELLED' ||
    status === 'SUSPENDED' ||
    status === 'CLOSED';

  const reasonText = isBlocked
    ? `Marché suspendu (${status}).`
    : 'Cotes officielles non disponibles pour ce marché (aucune cote inventée).';

  const reasons: Partial<Record<MarketCategoryId, string>> = {};
  for (const cat of cats) {
    if (isBlocked || !present.has(cat)) {
      reasons[cat] = reasonText;
    }
  }
  return reasons;
}

function parseEspnDetailsToEvents(params: {
  details: unknown;
  homeTeamId?: string;
  awayTeamId?: string;
  homeTeam: string;
  awayTeam: string;
  nowIso: string;
}): {
  liveEvents: LiveMatchEvent[];
  scorers: string[];
  yellowCards: number | null;
  redCards: number | null;
} {
  if (!Array.isArray(params.details) || params.details.length === 0) {
    return { liveEvents: [], scorers: [], yellowCards: null, redCards: null };
  }

  const liveEvents: LiveMatchEvent[] = [];
  const scorers: string[] = [];
  let yellows = 0;
  let reds = 0;
  let sawCardInfo = false;

  for (let idx = 0; idx < params.details.length; idx++) {
    const d = params.details[idx] as {
      clock?: { displayValue?: string };
      type?: { text?: string };
      team?: { id?: string };
      scoringPlay?: boolean;
      yellowCard?: boolean;
      redCard?: boolean;
      athletesInvolved?: Array<{ displayName?: string }>;
    };
    const typeText = String(d.type?.text || '').trim();
    const lowerType = typeText.toLowerCase();
    const minuteRaw = String(d.clock?.displayValue || '').replace(/[^0-9]/g, '');
    const minute = minuteRaw ? Math.min(130, parseInt(minuteRaw, 10)) : 0;

    const teamId = d.team?.id ? String(d.team.id) : '';
    const team: 'HOME' | 'AWAY' | 'SYSTEM' =
      teamId && teamId === params.homeTeamId
        ? 'HOME'
        : teamId && teamId === params.awayTeamId
          ? 'AWAY'
          : 'SYSTEM';
    const teamName =
      team === 'HOME'
        ? params.homeTeam
        : team === 'AWAY'
          ? params.awayTeam
          : 'Officiel';

    const playerName = d.athletesInvolved?.[0]?.displayName
      ? String(d.athletesInvolved[0].displayName).trim()
      : undefined;

    let evType: LiveMatchEvent['type'] = 'GOAL';
    if (d.redCard || lowerType.includes('red card') || lowerType.includes('rouge')) {
      evType = 'RED_CARD';
      reds += 1;
      sawCardInfo = true;
    } else if (
      d.yellowCard ||
      lowerType.includes('yellow card') ||
      lowerType.includes('jaune')
    ) {
      evType = 'YELLOW_CARD';
      yellows += 1;
      sawCardInfo = true;
    } else if (d.scoringPlay || lowerType.includes('goal') || lowerType.includes('but')) {
      evType = 'GOAL';
      if (playerName) scorers.push(playerName);
    } else if (lowerType.includes('substitution')) {
      evType = 'SUBSTITUTION';
    } else if (lowerType.includes('halftime') || lowerType.includes('mi-temps')) {
      evType = 'HALFTIME';
    } else {
      continue;
    }

    liveEvents.push({
      id: `espn-ev-${idx}-${minute}`,
      minute,
      type: evType,
      team,
      teamName,
      playerName,
      detail: `${typeText}${playerName ? ` · ${playerName}` : ''}`,
      createdAt: params.nowIso,
    });
  }

  return {
    liveEvents,
    scorers,
    yellowCards: sawCardInfo ? yellows : null,
    redCards: sawCardInfo ? reds : null,
  };
}

export function getAiAgentConfig(): AiAgentConfig {
  const row = db
    .prepare('SELECT * FROM ai_agent_config WHERE id = 1')
    .get() as Record<string, unknown> | undefined;
  let enabledSports: SportDivision[] = ['FOOTBALL', 'BASKETBALL', 'TENNIS', 'HOCKEY'];
  try {
    const parsed = JSON.parse(String(row?.enabled_sports_json || '[]'));
    if (Array.isArray(parsed) && parsed.length > 0) {
      enabledSports = parsed as SportDivision[];
    }
  } catch {
    // keep default
  }
  return {
    enabled: Boolean(row?.enabled ?? 1),
    intervalSeconds: Math.max(30, Math.min(900, Number(row?.interval_seconds ?? 120))),
    batchLimit: Math.max(2, Math.min(30, Number(row?.batch_limit ?? 10))),
    enabledSports,
    useGeminiSearch: Boolean(row?.use_gemini_search ?? 1),
    updatedAt: String(row?.updated_at || new Date().toISOString()),
  };
}

export function updateAiAgentConfig(input: Partial<AiAgentConfig>): AiAgentConfig {
  const current = getAiAgentConfig();
  const next: AiAgentConfig = {
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : current.enabled,
    intervalSeconds:
      input.intervalSeconds !== undefined
        ? Math.max(30, Math.min(900, Math.floor(Number(input.intervalSeconds) || 120)))
        : current.intervalSeconds,
    batchLimit:
      input.batchLimit !== undefined
        ? Math.max(2, Math.min(30, Math.floor(Number(input.batchLimit) || 10)))
        : current.batchLimit,
    enabledSports:
      Array.isArray(input.enabledSports) && input.enabledSports.length > 0
        ? input.enabledSports
        : current.enabledSports,
    useGeminiSearch:
      input.useGeminiSearch !== undefined
        ? Boolean(input.useGeminiSearch)
        : current.useGeminiSearch,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `UPDATE ai_agent_config SET
      enabled = ?,
      interval_seconds = ?,
      batch_limit = ?,
      enabled_sports_json = ?,
      use_gemini_search = ?,
      updated_at = ?
     WHERE id = 1`
  ).run(
    next.enabled ? 1 : 0,
    next.intervalSeconds,
    next.batchLimit,
    JSON.stringify(next.enabledSports),
    next.useGeminiSearch ? 1 : 0,
    next.updatedAt
  );

  return next;
}

export function listAiAgentRuns(limit = 20): AiAgentRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM ai_agent_runs ORDER BY started_at DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
    triggerType: (String(r.trigger_type || 'AUTO') === 'MANUAL' ? 'MANUAL' : 'AUTO'),
    sportsChecked: JSON.parse(String(r.sports_checked_json || '[]')) as string[],
    matchesFound: Number(r.matches_found ?? 0),
    matchesImported: Number(r.matches_imported ?? 0),
    matchesUpdated: Number(r.matches_updated ?? 0),
    matchesRejected: Number(r.matches_rejected ?? 0),
    duplicatesCount: Number(r.duplicates_count ?? 0),
    settledTickets: Number(r.settled_tickets ?? 0),
    sourcesCount: Number(r.sources_count ?? 0),
    errors: JSON.parse(String(r.errors_json || '[]')) as string[],
    status: String(r.status || 'SUCCESS') as AiAgentRunRecord['status'],
    summary: String(r.summary || ''),
  }));
}

export interface SportsSyncResult {
  added: number;
  updated: number;
  duplicates: number;
  finished: number;
  rejected: number;
  settledTickets: number;
  leaguesChecked: number;
  errors: string[];
  message: string;
}

async function fetchTheOddsApiForLeague(
  oddsApiKey: string,
  apiKey: string
): Promise<
  Array<{
    home_team: string;
    away_team: string;
    bookmakers?: Array<{
      title: string;
      markets?: Array<{
        key: string;
        outcomes?: Array<{ name: string; price: number; point?: number }>;
      }>;
    }>;
  }>
> {
  try {
    const url = `https://api.the-odds-api.com/v4/sports/${encodeURIComponent(oddsApiKey)}/odds/?apiKey=${encodeURIComponent(apiKey)}&regions=eu&markets=h2h,totals&oddsFormat=decimal`;
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/**
 * Agent IA Sportif Autonome Multi-Sports (Football, Basketball, Tennis, Hockey).
 * Règle stricte : n'invente JAMAIS aucun match, score, événement ni cote.
 */
export async function syncOfficialSportsFeeds(options?: {
  actorUserId?: string;
  maxPerLeague?: number;
  triggerType?: 'AUTO' | 'MANUAL';
}): Promise<SportsSyncResult> {
  const cfg = getAiAgentConfig();
  const triggerType = options?.triggerType ?? (options?.actorUserId ? 'MANUAL' : 'AUTO');

  if (triggerType === 'AUTO' && !cfg.enabled) {
    return {
      added: 0,
      updated: 0,
      duplicates: 0,
      finished: 0,
      rejected: 0,
      settledTickets: 0,
      leaguesChecked: 0,
      errors: [],
      message: 'Agent IA Sportif en pause par l’administrateur.',
    };
  }

  const runId = `AIR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const startedAt = new Date().toISOString();
  const maxPerLeague = options?.maxPerLeague ?? cfg.batchLimit;
  const theOddsApiKey = process.env.THE_ODDS_API_KEY?.trim() || '';

  let totalFound = 0;
  let totalAdded = 0;
  let totalUpdated = 0;
  let totalDuplicates = 0;
  let totalFinished = 0;
  let totalRejected = 0;
  let leaguesChecked = 0;
  let sourcesCount = 0;
  const errors: string[] = [];
  const sportsChecked = new Set<string>();

  const leaguesToSync = OFFICIAL_LEAGUES.filter((l) =>
    cfg.enabledSports.includes(l.sportType)
  );

  for (const league of leaguesToSync) {
    try {
      leaguesChecked += 1;
      sportsChecked.add(league.sportType);

      db.prepare(
        `INSERT INTO football_competitions (
          id, name, country, region, sport_type, edition, match_mode, external_api_id, football_data_code, enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1)
        ON CONFLICT(id) DO UPDATE SET enabled = 1, name = excluded.name, sport_type = excluded.sport_type`
      ).run(
        league.id,
        league.name,
        league.country,
        league.region,
        league.sportType,
        league.edition,
        league.matchMode,
        league.code
      );

      const url = `https://site.api.espn.com/apis/site/v2/sports/${league.sportPath}/${league.code}/scoreboard`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'INDUFUKUBET-SportsAI/4.0' },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        errors.push(`${league.name}: HTTP ${res.status}`);
        continue;
      }
      sourcesCount += 1;

      const payload = (await res.json()) as {
        events?: Array<Record<string, unknown>>;
      };

      const oddsApiMatches =
        theOddsApiKey && league.oddsApiKey
          ? await fetchTheOddsApiForLeague(league.oddsApiKey, theOddsApiKey)
          : [];

      const rawEvents = Array.isArray(payload.events) ? payload.events : [];
      const extractedComps: Array<{
        eventId: string;
        date: string;
        statusObj: Record<string, unknown>;
        comp: Record<string, unknown>;
        compLabelSuffix?: string;
      }> = [];

      for (const ev of rawEvents) {
        if (Array.isArray(ev.groupings)) {
          // Format Tennis (ATP/WTA) : events[].groupings[].competitions[]
          for (const grp of ev.groupings as Array<Record<string, unknown>>) {
            const grpName =
              ((grp.grouping as Record<string, unknown> | undefined)?.displayName as string) || '';
            const comps = Array.isArray(grp.competitions)
              ? (grp.competitions as Array<Record<string, unknown>>)
              : [];
            for (const c of comps) {
              extractedComps.push({
                eventId: String(c.id || ev.id || ''),
                date: String(c.date || ev.date || startedAt),
                statusObj: (c.status as Record<string, unknown>) || (ev.status as Record<string, unknown>) || {},
                comp: c,
                compLabelSuffix: grpName || undefined,
              });
            }
          }
        } else if (Array.isArray(ev.competitions) && ev.competitions[0]) {
          extractedComps.push({
            eventId: String(ev.id || ''),
            date: String(ev.date || startedAt),
            statusObj: (ev.status as Record<string, unknown>) || {},
            comp: ev.competitions[0] as Record<string, unknown>,
          });
        }
      }

      let leagueAdded = 0;

      for (const item of extractedComps) {
        totalFound += 1;
        const comp = item.comp;
        const competitors = Array.isArray(comp.competitors)
          ? (comp.competitors as Array<Record<string, unknown>>)
          : [];
        if (competitors.length < 2) {
          totalRejected += 1;
          continue;
        }

        const homeComp =
          competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
        const awayComp =
          competitors.find((c) => c.homeAway === 'away') ?? competitors[1];

        const getCompName = (c: Record<string, unknown>): string => {
          const team = c.team as Record<string, unknown> | undefined;
          const athlete = c.athlete as Record<string, unknown> | undefined;
          return String(
            team?.displayName ||
              team?.name ||
              athlete?.displayName ||
              athlete?.fullName ||
              ''
          ).trim();
        };
        const getCompLogo = (c: Record<string, unknown>): string | null => {
          const team = c.team as Record<string, unknown> | undefined;
          const athlete = c.athlete as Record<string, unknown> | undefined;
          const flag = athlete?.flag as Record<string, unknown> | undefined;
          return team?.logo
            ? String(team.logo)
            : flag?.href
              ? String(flag.href)
              : null;
        };
        const getCompId = (c: Record<string, unknown>): string => {
          const team = c.team as Record<string, unknown> | undefined;
          return String(team?.id || c.id || '');
        };

        const homeTeam = getCompName(homeComp);
        const awayTeam = getCompName(awayComp);
        if (!homeTeam || !awayTeam || normalizeTeamKey(homeTeam) === normalizeTeamKey(awayTeam)) {
          totalRejected += 1;
          continue;
        }

        const homeLogo = getCompLogo(homeComp);
        const awayLogo = getCompLogo(awayComp);
        const kickoffDate = new Date(item.date);
        if (isNaN(kickoffDate.getTime())) {
          totalRejected += 1;
          continue;
        }
        const kickoffTime = kickoffDate.toISOString();

        const statusObj = item.statusObj as {
          displayClock?: string;
          period?: number;
          type?: { name?: string; state?: string; description?: string; detail?: string };
        };
        const state = statusObj?.type?.state;
        const typeName = String(statusObj?.type?.name || '').toUpperCase();

        let status: FootballMatch['status'] = 'SCHEDULED';
        let isLive = false;
        let statusReason: string | null = null;

        if (typeName.includes('POSTPONED')) {
          status = 'POSTPONED';
          statusReason = 'Rencontre officiellement reportée.';
        } else if (typeName.includes('CANCEL') || typeName.includes('ABANDON')) {
          status = 'CANCELLED';
          statusReason = 'Rencontre officiellement annulée.';
        } else if (typeName.includes('SUSPEND')) {
          status = 'SUSPENDED';
          statusReason = 'Rencontre interrompue / suspendue.';
        } else if (state === 'in') {
          status = 'LIVE';
          isLive = true;
        } else if (state === 'post' || typeName.includes('FINAL')) {
          status = 'FINISHED';
        } else if (kickoffDate.getTime() <= Date.now()) {
          // Coup d'envoi dépassé sans confirmation LIVE officielle : verrouiller le pré-match sans inventer un statut LIVE
          status = 'SUSPENDED';
          statusReason = 'Heure de coup d’envoi dépassée — en attente de confirmation officielle du direct.';
        } else {
          status = 'SCHEDULED';
        }

        const parseScore = (raw: unknown): number | null => {
          if (raw === undefined || raw === null || raw === '') return null;
          const n = parseInt(String(raw), 10);
          return Number.isFinite(n) && n >= 0 ? n : null;
        };

        const homeScore = parseScore(homeComp.score);
        const awayScore = parseScore(awayComp.score);

        const elapsedTime = statusObj?.displayClock
          ? `${String(statusObj.displayClock).replace("'", '')} : 00`
          : null;

        const matchPeriod =
          statusObj?.type?.description ||
          statusObj?.type?.detail ||
          (status === 'FINISHED' ? 'Terminé (Officiel)' : null);

        const parsedDetails = parseEspnDetailsToEvents({
          details: comp.details,
          homeTeamId: getCompId(homeComp),
          awayTeamId: getCompId(awayComp),
          homeTeam,
          awayTeam,
          nowIso: startedAt,
        });

        const matchId = `espn-${league.code}-${item.eventId}`;
        const competitionLabel = item.compLabelSuffix
          ? `${league.name} · ${item.compLabelSuffix}`
          : league.name;

        // Extraction stricte de cotes RÉELLES uniquement (ESPN Public Odds ou The Odds API)
        let extractedMarkets: FootballOddsSelection[] = [];
        let oddsProvider: string | null = null;

        const espnOdds = parseEspnOfficialOdds({
          matchId,
          homeTeam,
          awayTeam,
          competitionName: competitionLabel,
          kickoffAt: kickoffTime,
          sportType: league.sportType,
          rawOdds: comp.odds,
          nowIso: startedAt,
        });
        if (espnOdds.markets.length > 0) {
          extractedMarkets = espnOdds.markets;
          oddsProvider = espnOdds.providerName;
        } else if (oddsApiMatches.length > 0) {
          const hKey = normalizeTeamKey(homeTeam);
          const aKey = normalizeTeamKey(awayTeam);
          const oddsRow = oddsApiMatches.find(
            (om) =>
              (normalizeTeamKey(om.home_team).includes(hKey) ||
                hKey.includes(normalizeTeamKey(om.home_team))) &&
              (normalizeTeamKey(om.away_team).includes(aKey) ||
                aKey.includes(normalizeTeamKey(om.away_team)))
          );
          const bm = oddsRow?.bookmakers?.[0];
          if (bm?.markets) {
            const label = `${homeTeam} vs ${awayTeam}`;
            const base = {
              matchId,
              matchLabel: label,
              competitionName: competitionLabel,
              kickoffAt: kickoffTime,
              updatedAt: startedAt,
            };
            const h2h = bm.markets.find((m) => m.key === 'h2h');
            if (h2h?.outcomes) {
              for (const oc of h2h.outcomes) {
                if (!Number.isFinite(oc.price) || oc.price <= 1.01) continue;
                const ocKey = normalizeTeamKey(oc.name);
                const selLabel =
                  oc.name.toLowerCase() === 'draw'
                    ? 'Match nul (N)'
                    : ocKey.includes(hKey) || hKey.includes(ocKey)
                      ? `Victoire ${homeTeam} (1)`
                      : `Victoire ${awayTeam} (2)`;
                extractedMarkets.push({
                  ...base,
                  category: 'MATCH_RESULT',
                  marketName:
                    league.sportType === 'FOOTBALL'
                      ? 'Résultat final (1N2)'
                      : 'Vainqueur du match',
                  selectionLabel: selLabel,
                  odds: Math.round(oc.price * 100) / 100,
                });
              }
            }
            const totals = bm.markets.find((m) => m.key === 'totals');
            if (totals?.outcomes) {
              for (const oc of totals.outcomes) {
                if (!Number.isFinite(oc.price) || oc.price <= 1.01 || !oc.point) continue;
                const frLine = String(oc.point).replace('.', ',');
                const unit = league.sportType === 'BASKETBALL' ? 'points' : 'buts';
                const isOver = oc.name.toLowerCase() === 'over';
                extractedMarkets.push({
                  ...base,
                  category: 'GOALS',
                  marketName: `Total ${unit} (${frLine})`,
                  selectionLabel: `${isOver ? 'Plus de' : 'Moins de'} ${frLine} ${unit}`,
                  odds: Math.round(oc.price * 100) / 100,
                });
              }
            }
            if (extractedMarkets.length > 0) {
              oddsProvider = `The Odds API · ${bm.title}`;
            }
          }
        }

        const existing = db
          .prepare(
            'SELECT id, status, markets_json, odds_provider, control_mode, approval_status, red_cards, home_score, away_score FROM football_matches WHERE id = ? OR external_id = ?'
          )
          .get(matchId, matchId) as
          | {
              id: string;
              status: string;
              markets_json: string;
              odds_provider: string | null;
              control_mode?: string;
              approval_status?: string;
              red_cards: number | null;
              home_score: number | null;
              away_score: number | null;
            }
          | undefined;

        if (existing) {
          if (existing.status === 'SETTLED') continue;
          // Ne jamais modifier un match non approuvé ou piloté manuellement par l'admin
          if (
            String(existing.approval_status || 'APPROUVE') !== 'APPROUVE' ||
            String(existing.control_mode || 'AUTO').toUpperCase() === 'MANUAL'
          ) {
            continue;
          }
          const justFinished = existing.status !== 'FINISHED' && status === 'FINISHED';

          // Détection événement critique en direct -> Suspension automatique des marchés
          const prevGoals = (existing.home_score ?? 0) + (existing.away_score ?? 0);
          const nextGoals = (homeScore ?? 0) + (awayScore ?? 0);
          const redIncreased =
            parsedDetails.redCards !== null &&
            parsedDetails.redCards > (existing.red_cards ?? 0);
          const scoreChanged =
            isLive &&
            existing.home_score !== null &&
            homeScore !== null &&
            nextGoals > prevGoals;
          const criticalEventText = parsedDetails.liveEvents
            .slice(-3)
            .map((e) => e.detail.toLowerCase())
            .join(' ');
          const hasPenaltyOrVar =
            isLive &&
            (criticalEventText.includes('penalty') ||
              criticalEventText.includes('pénalty') ||
              criticalEventText.includes('var'));
          const criticalAutoLock =
            isLive && (redIncreased || scoreChanged || hasPenaltyOrVar);
          const criticalLockReason = redIncreased
            ? 'Carton rouge détecté (Suspension auto)'
            : hasPenaltyOrVar
              ? 'VAR / Penalty en cours (Suspension auto)'
              : scoreChanged
                ? 'But inscrit — Réajustement des cotes'
                : null;

          const existingMarkets = JSON.parse(existing.markets_json || '[]') as FootballOddsSelection[];
          const finalMarkets =
            extractedMarkets.length > 0 && status === 'SCHEDULED'
              ? extractedMarkets
              : existingMarkets;
          const reasons = buildMissingReasonsForStatus(status, finalMarkets);

          db.prepare(
            `UPDATE football_matches SET
              status = ?,
              status_reason = COALESCE(?, status_reason),
              is_live = ?,
              kickoff_at = ?,
              elapsed_time = COALESCE(?, elapsed_time),
              match_period = COALESCE(?, match_period),
              home_score = COALESCE(?, home_score),
              away_score = COALESCE(?, away_score),
              home_logo_url = COALESCE(?, home_logo_url),
              away_logo_url = COALESCE(?, away_logo_url),
              yellow_cards = COALESCE(?, yellow_cards),
              red_cards = COALESCE(?, red_cards),
              scorers_json = CASE WHEN ? != '[]' THEN ? ELSE scorers_json END,
              live_events_json = CASE WHEN ? != '[]' THEN ? ELSE live_events_json END,
              markets_json = ?,
              market_reasons_json = ?,
              odds_provider = COALESCE(?, odds_provider),
              odds_updated_at = ?,
              data_freshness_at = ?,
              source_provider = ?,
              market_locked = CASE WHEN ? = 1 THEN 1 ELSE 0 END,
              lock_reason = CASE WHEN ? = 1 THEN ? ELSE NULL END,
              api_error_count = 0,
              last_api_error = NULL
             WHERE id = ?`
          ).run(
            status,
            statusReason,
            isLive ? 1 : 0,
            kickoffTime,
            elapsedTime,
            matchPeriod,
            homeScore,
            awayScore,
            homeLogo,
            awayLogo,
            parsedDetails.yellowCards,
            parsedDetails.redCards,
            JSON.stringify(parsedDetails.scorers),
            JSON.stringify(parsedDetails.scorers),
            JSON.stringify(parsedDetails.liveEvents),
            JSON.stringify(parsedDetails.liveEvents),
            JSON.stringify(finalMarkets),
            JSON.stringify(reasons),
            oddsProvider,
            startedAt,
            startedAt,
            'ESPN Public Sports Feed',
            criticalAutoLock ? 1 : 0,
            criticalAutoLock ? 1 : 0,
            criticalLockReason,
            existing.id
          );

          if (criticalAutoLock) {
            pushRealtimeEvent('ALL', 'match:market-lock', {
              matchId: existing.id,
              locked: true,
              reason: criticalLockReason,
            });
          } else if (isLive) {
            pushRealtimeEvent('ALL', 'match:score-updated', {
              matchId: existing.id,
              homeScore,
              awayScore,
              elapsedTime,
              matchPeriod,
            });
          }

          if (justFinished) totalFinished += 1;
          totalUpdated += 1;
        } else {
          if (leagueAdded >= maxPerLeague) continue;
          if (status === 'FINISHED' && leagueAdded > 0) continue;

          // Toute nouvelle détection passe obligatoirement par la file de validation Admin (EN_ATTENTE)
          const propRes = upsertMatchProposal({
            externalId: matchId,
            sportType: league.sportType,
            competitionId: league.id,
            competitionName: competitionLabel,
            country: league.country,
            homeTeam,
            awayTeam,
            homeLogoUrl: homeLogo,
            awayLogoUrl: awayLogo,
            kickoffAt: kickoffTime,
            matchStatus: status,
            sourceProvider: oddsProvider || 'ESPN Public Sports Feed',
            sourceUrl: url,
            markets: extractedMarkets,
            rawOdds: comp.odds ?? [],
            edition: league.edition,
            matchMode: league.matchMode,
          });

          if (propRes.outcome === 'CREATED_PENDING') {
            leagueAdded += 1;
            totalAdded += 1;
          } else {
            totalDuplicates += 1;
          }
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erreur réseau';
      errors.push(`${league.name}: ${errMsg}`);
      // Basculement Automatique -> Mode Manuel (Fallback) pour les matchs actifs de la compétition sans faire planter la plateforme
      const fallbackNow = new Date().toISOString();
      const affected = db
        .prepare(
          `SELECT id, home_team, away_team FROM football_matches
           WHERE competition_id = ? AND is_virtual = 0 AND control_mode = 'AUTO'
             AND status IN ('LIVE', 'RUNNING', 'OPEN', 'SCHEDULED')`
        )
        .all(league.id) as Array<{ id: string; home_team: string; away_team: string }>;
      if (affected.length > 0) {
        db.prepare(
          `UPDATE football_matches SET
            control_mode = 'MANUAL',
            api_error_count = COALESCE(api_error_count, 0) + 1,
            last_api_error = ?,
            fallback_triggered_at = ?
           WHERE competition_id = ? AND is_virtual = 0 AND control_mode = 'AUTO'
             AND status IN ('LIVE', 'RUNNING', 'OPEN', 'SCHEDULED')`
        ).run(errMsg, fallbackNow, league.id);
        pushRealtimeEvent('ALL', 'match:fallback-manual', {
          competitionId: league.id,
          leagueName: league.name,
          affectedCount: affected.length,
          reason: errMsg,
          ts: fallbackNow,
        });
      }
    }
  }

  invalidateMatchesCache();

  let settledTickets = 0;
  try {
    promoteLiveTicketsToInProgress();
    settledTickets = await settleMatchesFromOfficialResults('AI_SPORTS_AGENT');
  } catch (settleErr) {
    errors.push(
      `Règlement: ${settleErr instanceof Error ? settleErr.message : 'Erreur'}`
    );
  }

  const finishedAt = new Date().toISOString();
  const runStatus: AiAgentRunRecord['status'] =
    errors.length === 0 ? 'SUCCESS' : sourcesCount > 0 ? 'PARTIAL' : 'ERROR';

  const summary = `Agent IA Propositions : ${totalFound} analysés, ${totalAdded} nouvelle(s) proposition(s) EN ATTENTE, ${totalDuplicates} doublon(s) ignoré(s), ${totalUpdated} match(s) publiés mis à jour, ${settledTickets} coupon(s) réglés.`;

  db.prepare(
    `INSERT INTO ai_agent_runs (
      id, started_at, finished_at, trigger_type, sports_checked_json,
      matches_found, matches_imported, matches_updated, matches_rejected, duplicates_count,
      settled_tickets, sources_count, errors_json, status, summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    runId,
    startedAt,
    finishedAt,
    triggerType,
    JSON.stringify(Array.from(sportsChecked)),
    totalFound,
    totalAdded,
    totalUpdated,
    totalRejected,
    totalDuplicates,
    settledTickets,
    sourcesCount,
    JSON.stringify(errors.slice(0, 15)),
    runStatus,
    summary
  );

  if (runStatus === 'ERROR') {
    const admins = db
      .prepare("SELECT id FROM users WHERE role IN ('admin', 'developer')")
      .all() as Array<{ id: string }>;
    for (const adm of admins) {
      createNotification({
        userId: adm.id,
        type: 'ADMIN_SYSTEM_ALERT',
        title: 'Alerte Agent IA Sportif',
        message: `Échec de synchronisation des flux sportifs (${errors[0] || 'Sources inaccessibles'}).`,
        metadata: { runId, errors },
      });
    }
  }

  if (totalAdded > 0 || totalUpdated > 0 || settledTickets > 0) {
    pushRealtimeEvent('ALL', 'matches:updated', {
      source: 'AI_SPORTS_AGENT',
      proposalsAdded: totalAdded,
      updated: totalUpdated,
      finished: totalFinished,
      settledTickets,
      ts: finishedAt,
    });
  }

  if (options?.actorUserId) {
    writeAuditLog({
      actorUserId: options.actorUserId,
      action: 'AI_SPORTS_AGENT_RUN',
      targetType: 'ai_agent_runs',
      targetId: runId,
      details: { totalAdded, totalUpdated, totalDuplicates, totalRejected, settledTickets, errors },
    });
  }

  return {
    added: totalAdded,
    updated: totalUpdated,
    duplicates: totalDuplicates,
    finished: totalFinished,
    rejected: totalRejected,
    settledTickets,
    leaguesChecked,
    errors,
    message: summary,
  };
}

export function getSystemHealthReport(): SystemHealthReport {
  const checkedAt = new Date().toISOString();
  const cfg = getAiAgentConfig();
  const recentRuns = listAiAgentRuns(5);
  const latestRun = recentRuns[0];

  const matchCounts = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status IN ('LIVE','RUNNING') THEN 1 ELSE 0 END) AS liveCount,
        SUM(CASE WHEN status IN ('SCHEDULED','OPEN') THEN 1 ELSE 0 END) AS schedCount,
        SUM(CASE WHEN markets_json IS NOT NULL AND markets_json != '[]' THEN 1 ELSE 0 END) AS oddsCount,
        MAX(data_freshness_at) AS lastFresh
       FROM football_matches WHERE is_virtual = 0 AND COALESCE(approval_status, 'APPROUVE') = 'APPROUVE'`
    )
    .get() as Record<string, unknown>;

  const proposalCounts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN approval_status = 'EN_ATTENTE' THEN 1 ELSE 0 END) AS pendingProposals
       FROM match_proposals`
    )
    .get() as Record<string, unknown>;

  const ticketCounts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status IN ('EN_ATTENTE','EN_COURS','VALIDE') THEN 1 ELSE 0 END) AS openTickets,
        SUM(CASE WHEN status = 'EN_VERIFICATION' THEN 1 ELSE 0 END) AS verifTickets
       FROM sports_tickets`
    )
    .get() as Record<string, unknown>;

  const financeCounts = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM deposits WHERE status IN ('EN_ATTENTE','EN_ATTENTE_VALIDATION')) AS pendingDeposits,
        (SELECT COUNT(*) FROM withdrawals WHERE status IN ('EN_ATTENTE','EN_COURS_VERIFICATION')) AS pendingWithdrawals`
    )
    .get() as Record<string, unknown>;

  const recentAgentFailures = recentRuns.filter((r) => r.status === 'ERROR').length;
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const oddsApiConfigured = Boolean(process.env.THE_ODDS_API_KEY?.trim());
  const apiFootballConfigured = Boolean(process.env.API_FOOTBALL_KEY?.trim());

  const verifCount = Number(ticketCounts.verifTickets ?? 0);
  const matchesWithOdds = Number(matchCounts.oddsCount ?? 0);

  const services: SystemHealthReport['services'] = [
    {
      key: 'database',
      label: 'Base de données SQLite & Grand Livre',
      status: 'OK',
      detail: 'Connectée · Mode WAL actif · Transactions atomiques opérationnelles.',
      lastSyncAt: checkedAt,
    },
    {
      key: 'ai_agent',
      label: 'Agent IA Sportif Autonome',
      status: !cfg.enabled
        ? 'WARN'
        : recentAgentFailures >= 3
          ? 'ERROR'
          : latestRun?.status === 'PARTIAL'
            ? 'WARN'
            : 'OK',
      detail: !cfg.enabled
        ? 'Agent mis en pause manuellement par l’administrateur.'
        : latestRun
          ? `${latestRun.summary} · ${Number(proposalCounts?.pendingProposals ?? 0)} proposition(s) en attente (Intervalle : ${cfg.intervalSeconds}s)`
          : 'En attente de première exécution (Propositions envoyées en file EN_ATTENTE).',
      lastSyncAt: latestRun?.finishedAt ?? latestRun?.startedAt ?? null,
    },
    {
      key: 'odds_provider',
      label: 'Flux Cotes Vérifiées (Sans invention)',
      status: matchesWithOdds > 0 || oddsApiConfigured || apiFootballConfigured ? 'OK' : 'WARN',
      detail: oddsApiConfigured || apiFootballConfigured
        ? `Fournisseurs configurés (${[apiFootballConfigured && 'API-Football', oddsApiConfigured && 'The Odds API'].filter(Boolean).join(' + ')}) · ${matchesWithOdds} matchs cotés.`
        : `Flux publics actifs · ${matchesWithOdds} match(s) avec cotes vérifiées ou publiées par l’admin.`,
      lastSyncAt: matchCounts.lastFresh ? String(matchCounts.lastFresh) : null,
    },
    {
      key: 'coupon_engine',
      label: 'Moteur de Coupons & Règlements',
      status: verifCount > 0 ? 'WARN' : 'OK',
      detail:
        verifCount > 0
          ? `${verifCount} coupon(s) en vérification manuelle requise.`
          : `${Number(ticketCounts.openTickets ?? 0)} coupon(s) actif(s) · Zéro anomalie.`,
      lastSyncAt: checkedAt,
    },
    {
      key: 'gemini_ai',
      label: 'Intelligence Artificielle Gemini (@google/genai)',
      status: geminiConfigured ? 'OK' : 'WARN',
      detail: geminiConfigured
        ? 'Clé serveur GEMINI_API_KEY active (Search Grounding + Assistant + Diagnostics).'
        : 'GEMINI_API_KEY non renseignée côté serveur : assistant local déterministe actif sans blocage.',
    },
    {
      key: 'payments',
      label: 'Passerelle Dépôts / Retraits Mobile Money',
      status: 'OK',
      detail: `${Number(financeCounts.pendingDeposits ?? 0)} dépôt(s) et ${Number(financeCounts.pendingWithdrawals ?? 0)} retrait(s) en file d’attente.`,
    },
  ];

  const hasError = services.some((s) => s.status === 'ERROR');
  const hasWarn = services.some((s) => s.status === 'WARN');

  return {
    checkedAt,
    overallStatus: hasError ? 'ALERT' : hasWarn ? 'DEGRADED' : 'OPERATIONAL',
    services,
    metrics: {
      totalMatches: Number(matchCounts.total ?? 0),
      liveMatches: Number(matchCounts.liveCount ?? 0),
      scheduledMatches: Number(matchCounts.schedCount ?? 0),
      matchesWithVerifiedOdds: matchesWithOdds,
      openTickets: Number(ticketCounts.openTickets ?? 0),
      pendingVerificationTickets: verifCount,
      pendingDeposits: Number(financeCounts.pendingDeposits ?? 0),
      pendingWithdrawals: Number(financeCounts.pendingWithdrawals ?? 0),
      recentAgentFailures,
    },
  };
}
