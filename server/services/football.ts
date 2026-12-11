import type {
  CashOutQuote,
  FootballCompetition,
  FootballMatch,
  FootballOddsSelection,
  LiveMatchEvent,
  MarketCategoryId,
  PlayerProfile,
  SettlementPreviewItem,
  SettlementPreviewResult,
  SportDivision,
  SportsTicketStatus,
} from '../../src/types/game.ts';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';
import { createNotification } from './messaging.ts';
import { upsertMatchProposal } from './matchProposals.ts';
import { oddsCache } from './oddsCache.ts';
import {
  applyBonusMovement,
  applyLedgerMovement,
  applyPlayWalletRefund,
  computeCappedWin,
  getFinancialConfig,
} from './wallet.ts';

const ALL_CATEGORIES: MarketCategoryId[] = [
  'MATCH_RESULT',
  'DOUBLE_CHANCE',
  'GOALS',
  'BTTS',
  'CORNERS',
  'CARDS',
  'PLAYERS',
];

export interface MatchResultPayload {
  status?: FootballMatch['status'];
  statusReason?: string | null;
  resultType?: 'OFFICIAL' | 'VIRTUAL';
  homeScore: number | null;
  awayScore: number | null;
  halfTimeHome?: number | null;
  halfTimeAway?: number | null;
  totalCorners?: number | null;
  homeCorners?: number | null;
  awayCorners?: number | null;
  firstCornerTeam?: 'HOME' | 'AWAY' | 'NONE' | null;
  yellowCards?: number | null;
  redCards?: number | null;
  scorers?: string[];
}

export function isMatchBettableStatus(status: string): boolean {
  return (
    status === 'SCHEDULED' ||
    status === 'OPEN' ||
    status === 'LIVE' ||
    status === 'RUNNING'
  );
}

export function isSportsProviderConfigured(): {
  apiFootball: boolean;
  footballData: boolean;
  theOddsApi: boolean;
  anyConfigured: boolean;
} {
  const apiFootball = Boolean(process.env.API_FOOTBALL_KEY?.trim());
  const footballData = Boolean(process.env.FOOTBALL_DATA_API_KEY?.trim());
  const theOddsApi = Boolean(process.env.THE_ODDS_API_KEY?.trim());
  return {
    apiFootball,
    footballData,
    theOddsApi,
    anyConfigured: apiFootball || footballData || theOddsApi,
  };
}

export function listCompetitions(): FootballCompetition[] {
  const rows = db
    .prepare('SELECT * FROM football_competitions ORDER BY sport_type, region, name')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    country: String(r.country),
    region: String(r.region) as FootballCompetition['region'],
    sportType: String(r.sport_type || 'FOOTBALL') as SportDivision,
    edition: String(r.edition ?? ''),
    matchMode: String(r.match_mode ?? ''),
    externalApiId: Number(r.external_api_id),
    footballDataCode: String(r.football_data_code ?? ''),
    enabled: Boolean(r.enabled),
  }));
}

function buildMissingMarketReasons(
  markets: FootballOddsSelection[],
  defaultReason: string
): Partial<Record<MarketCategoryId, string>> {
  const present = new Set(markets.map((m) => m.category));
  const reasons: Partial<Record<MarketCategoryId, string>> = {};
  for (const cat of ALL_CATEGORIES) {
    if (!present.has(cat)) {
      reasons[cat] = defaultReason;
    }
  }
  return reasons;
}

function mapApiFootballOddsToMarkets(params: {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  competitionName: string;
  kickoffAt: string;
  bets: Array<{
    id?: number;
    name: string;
    values: Array<{ value: string; odd: string }>;
  }>;
  updatedAt: string;
}): FootballOddsSelection[] {
  const markets: FootballOddsSelection[] = [];
  const label = `${params.homeTeam} vs ${params.awayTeam}`;
  const base = {
    matchId: params.matchId,
    matchLabel: label,
    competitionName: params.competitionName,
    kickoffAt: params.kickoffAt,
    updatedAt: params.updatedAt,
  };

  for (const bet of params.bets) {
    const betName = String(bet.name || '');
    const lower = betName.toLowerCase();

    if (lower === 'match winner' || bet.id === 1) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value);
        const selLabel =
          val === 'Home'
            ? `Victoire ${params.homeTeam} (1)`
            : val === 'Draw'
              ? 'Match nul (N)'
              : val === 'Away'
                ? `Victoire ${params.awayTeam} (2)`
                : val;
        markets.push({
          ...base,
          category: 'MATCH_RESULT',
          marketName: 'Résultat final (1N2)',
          selectionLabel: selLabel,
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower === 'double chance' || bet.id === 12) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value);
        const selLabel =
          val === 'Home/Draw'
            ? `1X (${params.homeTeam} ou Nul)`
            : val === 'Home/Away'
              ? '12 (Domicile ou Extérieur)'
              : val === 'Draw/Away'
                ? `X2 (Nul ou ${params.awayTeam})`
                : val;
        markets.push({
          ...base,
          category: 'DOUBLE_CHANCE',
          marketName: 'Double chance',
          selectionLabel: selLabel,
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower.includes('goals over/under') || bet.id === 5) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value);
        const match = /^(Over|Under)\s+(\d+(?:\.\d+)?)$/i.exec(val);
        if (!match) continue;
        const line = match[2];
        if (!['0.5', '1.5', '2.5', '3.5'].includes(line)) continue;
        const frLine = line.replace('.', ',');
        const isOver = match[1].toLowerCase() === 'over';
        markets.push({
          ...base,
          category: 'GOALS',
          marketName: `Total buts (${frLine})`,
          selectionLabel: `${isOver ? 'Plus de' : 'Moins de'} ${frLine} buts`,
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower.includes('both teams score') || bet.id === 8) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value).toLowerCase();
        markets.push({
          ...base,
          category: 'BTTS',
          marketName: 'Les deux équipes marquent',
          selectionLabel: val === 'yes' ? 'Oui (BTTS)' : 'Non',
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower.includes('corners over under')) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value);
        const match = /^(Over|Under)\s+(\d+(?:\.\d+)?)$/i.exec(val);
        if (!match) continue;
        const frLine = match[2].replace('.', ',');
        const isOver = match[1].toLowerCase() === 'over';
        markets.push({
          ...base,
          category: 'CORNERS',
          marketName: `Total des corners (${frLine})`,
          selectionLabel: `${isOver ? 'Plus de' : 'Moins de'} ${frLine} corners`,
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower.includes('cards over/under')) {
      for (const v of bet.values) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        const val = String(v.value);
        const match = /^(Over|Under)\s+(\d+(?:\.\d+)?)$/i.exec(val);
        if (!match) continue;
        const frLine = match[2].replace('.', ',');
        const isOver = match[1].toLowerCase() === 'over';
        markets.push({
          ...base,
          category: 'CARDS',
          marketName: `Total cartons (${frLine})`,
          selectionLabel: `${isOver ? 'Plus de' : 'Moins de'} ${frLine} cartons`,
          odds: Math.round(odd * 100) / 100,
        });
      }
    } else if (lower.includes('anytime goal scorer')) {
      for (const v of bet.values.slice(0, 8)) {
        const odd = Number(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        markets.push({
          ...base,
          category: 'PLAYERS',
          marketName: 'Buteur dans le match',
          selectionLabel: `${String(v.value)} marque`,
          odds: Math.round(odd * 100) / 100,
        });
      }
    }
  }

  return markets;
}

/**
 * Synchronise les rencontres officielles depuis Football-Data.org ou API-Football
 * si une clé API autorisée est configurée dans process.env.
 * En mode contrôle manuel (par défaut), les résultats importés ne règlent jamais silencieusement
 * les tickets tant que l'administrateur n'a pas confirmé l'aperçu de règlement.
 */
export async function syncRealFootballMatches(): Promise<{
  synced: number;
  providerUsed: string | null;
  message: string;
}> {
  const status = isSportsProviderConfigured();
  if (!status.anyConfigured) {
    return {
      synced: 0,
      providerUsed: null,
      message:
        'Flux local et gestion administrative actifs (traitement direct prêt).',
    };
  }

  const cfg = getFinancialConfig();
  let synced = 0;
  const nowIso = new Date().toISOString();

  if (process.env.API_FOOTBALL_KEY?.trim()) {
    const apiKey = process.env.API_FOOTBALL_KEY.trim();
    const comps = listCompetitions().filter(
      (c) => c.enabled && c.externalApiId > 0
    );
    const season = new Date().getUTCFullYear();
    const squadCache = new Map<number, PlayerProfile[]>();

    const fetchSquad = async (
      teamId: number,
      teamName: string
    ): Promise<PlayerProfile[]> => {
      if (squadCache.has(teamId)) return squadCache.get(teamId) ?? [];
      if (squadCache.size >= 8) return [];
      try {
        const sRes = await fetch(
          `https://v3.football.api-sports.io/players/squads?team=${teamId}`,
          { headers: { 'x-apisports-key': apiKey } }
        );
        if (!sRes.ok) return [];
        const sJson = (await sRes.json()) as {
          response?: Array<{
            players?: Array<{
              name: string;
              age?: number;
              number?: number | null;
              position?: string;
              photo?: string;
            }>;
          }>;
        };
        const rawPlayers = sJson.response?.[0]?.players ?? [];
        const profiles: PlayerProfile[] = rawPlayers.slice(0, 6).map((p) => ({
          name: p.name,
          club: teamName,
          position: p.position || 'Joueur',
          photoUrl: p.photo || null,
          statsLabel: p.number
            ? `#${p.number}`
            : p.age
              ? `${p.age} ans`
              : 'Effectif officiel',
        }));
        squadCache.set(teamId, profiles);
        return profiles;
      } catch {
        return [];
      }
    };

    for (const comp of comps.slice(0, 6)) {
      const res = await fetch(
        `https://v3.football.api-sports.io/fixtures?league=${comp.externalApiId}&season=${season}&next=10`,
        {
          headers: { 'x-apisports-key': apiKey },
        }
      );
      if (!res.ok) continue;
      const payload = (await res.json()) as {
        response?: Array<{
          fixture: { id: number; date: string; status: { short: string } };
          teams: {
            home: { id: number; name: string; logo?: string };
            away: { id: number; name: string; logo?: string };
          };
          goals: { home: number | null; away: number | null };
          score: { halftime?: { home: number | null; away: number | null } };
        }>;
      };

      for (const item of payload.response ?? []) {
        const short = item.fixture.status.short;
        const mappedStatus: FootballMatch['status'] =
          short === 'FT' || short === 'AET' || short === 'PEN'
            ? 'FINISHED'
            : ['1H', 'HT', '2H', 'ET', 'LIVE'].includes(short)
              ? 'LIVE'
              : short === 'PST'
                ? 'POSTPONED'
                : short === 'INT' || short === 'SUSP'
                  ? 'INTERRUPTED'
                  : short === 'CANC' || short === 'ABD'
                    ? 'CANCELLED'
                    : 'SCHEDULED';

        const matchId = `af-${item.fixture.id}`;
        const existing = db
          .prepare(
            'SELECT markets_json, market_reasons_json, odds_provider, player_profiles_json, players_json FROM football_matches WHERE id = ?'
          )
          .get(matchId) as
          | {
              markets_json: string;
              market_reasons_json: string;
              odds_provider: string | null;
              player_profiles_json: string;
              players_json: string;
            }
          | undefined;

        let markets: FootballOddsSelection[] = [];
        let oddsProvider: string | null = existing?.odds_provider ?? null;
        let oddsUpdatedAt: string | null = null;

        try {
          const oddsRes = await fetch(
            `https://v3.football.api-sports.io/odds?fixture=${item.fixture.id}`,
            { headers: { 'x-apisports-key': apiKey } }
          );
          if (oddsRes.ok) {
            const oddsData = (await oddsRes.json()) as {
              response?: Array<{
                bookmakers?: Array<{
                  name: string;
                  bets: Array<{
                    id?: number;
                    name: string;
                    values: Array<{ value: string; odd: string }>;
                  }>;
                }>;
              }>;
            };
            const bookmaker = oddsData.response?.[0]?.bookmakers?.[0];
            if (bookmaker?.bets?.length) {
              markets = mapApiFootballOddsToMarkets({
                matchId,
                homeTeam: item.teams.home.name,
                awayTeam: item.teams.away.name,
                competitionName: comp.name,
                kickoffAt: item.fixture.date,
                bets: bookmaker.bets,
                updatedAt: nowIso,
              });
              oddsProvider = `API-Football (${bookmaker.name})`;
              oddsUpdatedAt = nowIso;
            }
          }
        } catch {
          // ignore
        }

        if (markets.length === 0 && existing) {
          markets = JSON.parse(existing.markets_json || '[]') as FootballOddsSelection[];
        }

        const homeProfiles = await fetchSquad(item.teams.home.id, item.teams.home.name);
        const awayProfiles = await fetchSquad(item.teams.away.id, item.teams.away.name);
        const combinedProfiles =
          homeProfiles.length || awayProfiles.length
            ? [...homeProfiles.slice(0, 3), ...awayProfiles.slice(0, 3)]
            : existing
              ? (JSON.parse(existing.player_profiles_json || '[]') as PlayerProfile[])
              : [];

        const players =
          combinedProfiles.length > 0
            ? combinedProfiles.map((p) => p.name)
            : existing
              ? (JSON.parse(existing.players_json || '[]') as string[])
              : [];

        const reasons = buildMissingMarketReasons(
          markets,
          'Cotes non ouvertes par le bookmaker API-Football sur cette rencontre.'
        );

        if (existing) {
          const existingMeta = db
            .prepare('SELECT approval_status, control_mode FROM football_matches WHERE id = ?')
            .get(matchId) as { approval_status?: string; control_mode?: string } | undefined;
          if (
            String(existingMeta?.approval_status || 'APPROUVE') === 'APPROUVE' &&
            String(existingMeta?.control_mode || 'AUTO').toUpperCase() !== 'MANUAL'
          ) {
            db.prepare(
              `UPDATE football_matches SET
                status = ?,
                home_logo_url = COALESCE(?, home_logo_url),
                away_logo_url = COALESCE(?, away_logo_url),
                home_score = ?,
                away_score = ?,
                half_time_home = ?,
                half_time_away = ?,
                players_json = CASE WHEN ? != '[]' THEN ? ELSE players_json END,
                player_profiles_json = CASE WHEN ? != '[]' THEN ? ELSE player_profiles_json END,
                markets_json = CASE WHEN ? != '[]' THEN ? ELSE markets_json END,
                market_reasons_json = CASE WHEN ? != '[]' THEN ? ELSE market_reasons_json END,
                odds_updated_at = COALESCE(?, odds_updated_at),
                odds_provider = COALESCE(?, odds_provider)
               WHERE id = ?`
            ).run(
              mappedStatus,
              item.teams.home.logo || null,
              item.teams.away.logo || null,
              item.goals.home ?? null,
              item.goals.away ?? null,
              item.score.halftime?.home ?? null,
              item.score.halftime?.away ?? null,
              JSON.stringify(players),
              JSON.stringify(players),
              JSON.stringify(combinedProfiles),
              JSON.stringify(combinedProfiles),
              JSON.stringify(markets),
              JSON.stringify(markets),
              JSON.stringify(markets),
              JSON.stringify(reasons),
              oddsUpdatedAt,
              oddsProvider,
              matchId
            );
            synced += 1;
          }
        } else {
          const propRes = upsertMatchProposal({
            externalId: matchId,
            sportType: comp.sportType,
            competitionId: comp.id,
            competitionName: comp.name,
            country: comp.country,
            homeTeam: item.teams.home.name,
            awayTeam: item.teams.away.name,
            homeLogoUrl: item.teams.home.logo || null,
            awayLogoUrl: item.teams.away.logo || null,
            kickoffAt: item.fixture.date,
            matchStatus: mappedStatus,
            sourceProvider: oddsProvider || 'API-Football',
            sourceUrl: 'https://v3.football.api-sports.io',
            markets,
            players,
            playerProfiles: combinedProfiles,
          });
          if (propRes.outcome === 'CREATED_PENDING') synced += 1;
        }
      }
    }

    if (!cfg.manualBettingMode) {
      await settleMatchesFromOfficialResults('SYSTEM_FEED');
    }
    return {
      synced,
      providerUsed: 'api-football',
      message: `${synced} rencontre(s) officielle(s) synchronisée(s) depuis API-Football.${cfg.manualBettingMode ? ' En attente de confirmation administrateur pour le règlement des coupons.' : ''}`,
    };
  }

  if (process.env.FOOTBALL_DATA_API_KEY?.trim()) {
    const fdKey = process.env.FOOTBALL_DATA_API_KEY.trim();
    const comps = listCompetitions().filter(
      (c) => c.enabled && c.footballDataCode
    );
    for (const comp of comps) {
      const res = await fetch(
        `https://api.football-data.org/v4/competitions/${comp.footballDataCode}/matches`,
        {
          headers: { 'X-Auth-Token': fdKey },
        }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        matches?: Array<{
          id: number;
          utcDate: string;
          status: string;
          homeTeam: { name: string; crest?: string | null };
          awayTeam: { name: string; crest?: string | null };
          score?: {
            fullTime?: { home: number | null; away: number | null };
            halfTime?: { home: number | null; away: number | null };
          };
        }>;
      };

      for (const m of (data.matches ?? []).slice(0, 20)) {
        const mappedStatus: FootballMatch['status'] =
          m.status === 'FINISHED'
            ? 'FINISHED'
            : m.status === 'IN_PLAY' || m.status === 'PAUSED'
              ? 'LIVE'
              : m.status === 'POSTPONED'
                ? 'POSTPONED'
                : m.status === 'SUSPENDED'
                  ? 'INTERRUPTED'
                  : m.status === 'CANCELLED'
                    ? 'CANCELLED'
                    : 'SCHEDULED';

        const matchId = `fd-${m.id}`;
        const existing = db
          .prepare(
            'SELECT markets_json, players_json, market_reasons_json, odds_provider, odds_updated_at FROM football_matches WHERE id = ?'
          )
          .get(matchId) as
          | {
              markets_json: string;
              players_json: string;
              market_reasons_json: string;
              odds_provider: string | null;
              odds_updated_at: string | null;
            }
          | undefined;

        const players = existing
          ? (JSON.parse(existing.players_json || '[]') as string[])
          : [];
        const markets = existing
          ? (JSON.parse(existing.markets_json || '[]') as FootballOddsSelection[])
          : [];
        const reasons =
          existing?.market_reasons_json && existing.market_reasons_json !== '{}'
            ? (JSON.parse(existing.market_reasons_json) as Partial<
                Record<MarketCategoryId, string>
              >)
            : buildMissingMarketReasons(
                markets,
                'Cotes non fournies par Football-Data.org : publiez les cotes officielles en Admin.'
              );

        if (existing) {
          const existingMeta = db
            .prepare('SELECT approval_status, control_mode FROM football_matches WHERE id = ?')
            .get(matchId) as { approval_status?: string; control_mode?: string } | undefined;
          if (
            String(existingMeta?.approval_status || 'APPROUVE') === 'APPROUVE' &&
            String(existingMeta?.control_mode || 'AUTO').toUpperCase() !== 'MANUAL'
          ) {
            db.prepare(
              `UPDATE football_matches SET
                status = ?,
                home_logo_url = COALESCE(?, home_logo_url),
                away_logo_url = COALESCE(?, away_logo_url),
                home_score = ?,
                away_score = ?,
                half_time_home = ?,
                half_time_away = ?
               WHERE id = ?`
            ).run(
              mappedStatus,
              m.homeTeam.crest || null,
              m.awayTeam.crest || null,
              m.score?.fullTime?.home ?? null,
              m.score?.fullTime?.away ?? null,
              m.score?.halfTime?.home ?? null,
              m.score?.halfTime?.away ?? null,
              matchId
            );
            synced += 1;
          }
        } else {
          const propRes = upsertMatchProposal({
            externalId: matchId,
            sportType: comp.sportType,
            competitionId: comp.id,
            competitionName: comp.name,
            country: comp.country,
            homeTeam: m.homeTeam.name,
            awayTeam: m.awayTeam.name,
            homeLogoUrl: m.homeTeam.crest || null,
            awayLogoUrl: m.awayTeam.crest || null,
            kickoffAt: m.utcDate,
            matchStatus: mappedStatus,
            sourceProvider: 'Football-Data.org',
            sourceUrl: 'https://api.football-data.org',
            markets: [],
          });
          if (propRes.outcome === 'CREATED_PENDING') synced += 1;
        }
      }
    }

    if (!cfg.manualBettingMode) {
      await settleMatchesFromOfficialResults('SYSTEM_FEED');
    }
    return {
      synced,
      providerUsed: 'football-data.org',
      message: `${synced} rencontre(s) synchronisée(s) depuis Football-Data.org.${cfg.manualBettingMode ? ' Validation administrateur requise avant règlement des coupons.' : ''}`,
    };
  }

  return { synced: 0, providerUsed: null, message: 'Aucune donnée synchronisée.' };
}

export function evaluateSelectionOutcome(
  sel: FootballOddsSelection,
  match: FootballMatch
): 'WIN' | 'LOSS' | 'VOID' | 'PENDING' {
  if (
    match.status === 'POSTPONED' ||
    match.status === 'INTERRUPTED' ||
    match.status === 'CANCELLED'
  ) {
    return 'VOID';
  }
  if (
    (match.status !== 'FINISHED' && match.status !== 'SETTLED') ||
    match.homeScore === null ||
    match.awayScore === null
  ) {
    return 'PENDING';
  }

  const h = match.homeScore;
  const a = match.awayScore;
  const total = h + a;
  const label = sel.selectionLabel.trim();

  if (
    sel.category === 'MATCH_RESULT' ||
    sel.marketName.includes('Résultat final') ||
    sel.marketName.includes('Vainqueur') ||
    sel.marketName === '1X2'
  ) {
    if (label === 'V1' || label.includes('(1)')) return h > a ? 'WIN' : 'LOSS';
    if (label === 'X' || label.includes('(N)')) return h === a ? 'WIN' : 'LOSS';
    if (label === 'V2' || label.includes('(2)')) return a > h ? 'WIN' : 'LOSS';
  }
  if (sel.category === 'DOUBLE_CHANCE' || sel.marketName === 'Double chance') {
    if (label.startsWith('1X')) return h >= a ? 'WIN' : 'LOSS';
    if (label.startsWith('12')) return h !== a ? 'WIN' : 'LOSS';
    if (label.startsWith('X2') || label.startsWith('2X')) return a >= h ? 'WIN' : 'LOSS';
  }
  if (sel.marketName === 'Résultat à la mi-temps') {
    if (match.halfTimeHome === null || match.halfTimeAway === null) return 'VOID';
    if (label.includes(match.homeTeam))
      return match.halfTimeHome > match.halfTimeAway ? 'WIN' : 'LOSS';
    if (label.includes('Match nul'))
      return match.halfTimeHome === match.halfTimeAway ? 'WIN' : 'LOSS';
    return match.halfTimeAway > match.halfTimeHome ? 'WIN' : 'LOSS';
  }
  if (
    sel.category === 'GOALS' ||
    sel.marketName.startsWith('Total buts') ||
    sel.marketName.startsWith('Total points') ||
    sel.marketName === 'Total'
  ) {
    const thresholdMatch = /(\d+[.,]\d+)/.exec(label);
    const threshold = thresholdMatch
      ? Number(thresholdMatch[1].replace(',', '.'))
      : 2.5;
    if (label.includes('Plus de')) return total > threshold ? 'WIN' : 'LOSS';
    if (label.includes('Moins de')) return total < threshold ? 'WIN' : 'LOSS';
  }
  if (
    sel.category === 'BTTS' ||
    sel.marketName === 'Les deux équipes marquent' ||
    sel.marketName === 'Deux équipes vont marquer'
  ) {
    if (label.includes('(2)')) {
      const bothTwoPlus = h >= 2 && a >= 2;
      return label.endsWith('Oui')
        ? bothTwoPlus
          ? 'WIN'
          : 'LOSS'
        : !bothTwoPlus
          ? 'WIN'
          : 'LOSS';
    }
    const btts = h > 0 && a > 0;
    return label.startsWith('Oui') ? (btts ? 'WIN' : 'LOSS') : !btts ? 'WIN' : 'LOSS';
  }
  if (sel.marketName === 'Buts par équipe') {
    const thresholdMatch = /(\d+[.,]\d+)/.exec(label);
    const threshold = thresholdMatch ? Number(thresholdMatch[1].replace(',', '.')) : null;
    const targetScore = label.includes(match.homeTeam) ? h : a;
    if (threshold !== null) {
      if (label.includes('Moins')) return targetScore < threshold ? 'WIN' : 'LOSS';
      return targetScore > threshold ? 'WIN' : 'LOSS';
    }
    return targetScore >= 2 ? 'WIN' : 'LOSS';
  }
  if (sel.marketName === 'Score exact' || sel.selectionLabel.startsWith('Score exact')) {
    const exactScoreRegex = new RegExp(`\\b${h}\\s*[-:]\\s*${a}\\b`);
    return exactScoreRegex.test(label) ? 'WIN' : 'LOSS';
  }
  if (
    sel.marketName.toLowerCase().includes('multicorners') ||
    label.toLowerCase().includes('multicorners')
  ) {
    if (match.totalCorners === null && match.homeCorners === null && match.awayCorners === null) {
      return 'VOID';
    }
    const hc = match.homeCorners ?? Math.floor((match.totalCorners ?? 0) / 2);
    const ac = match.awayCorners ?? Math.ceil((match.totalCorners ?? 0) / 2);
    const multiCornersScore = hc * ac;
    const thresholdMatch = /(\d+[.,]\d+)/.exec(label);
    const threshold = thresholdMatch
      ? Number(thresholdMatch[1].replace(',', '.'))
      : 12.5;
    return label.includes('Plus de')
      ? multiCornersScore > threshold
        ? 'WIN'
        : 'LOSS'
      : multiCornersScore < threshold
        ? 'WIN'
        : 'LOSS';
  }
  if (sel.marketName.startsWith('Total des corners') || (sel.category === 'CORNERS' && (label.includes('Plus de') || label.includes('Moins de')))) {
    if (match.totalCorners === null) return 'VOID';
    const thresholdMatch = /(\d+[.,]\d+)/.exec(label);
    const threshold = thresholdMatch
      ? Number(thresholdMatch[1].replace(',', '.'))
      : 8.5;
    return label.includes('Plus de')
      ? match.totalCorners > threshold
        ? 'WIN'
        : 'LOSS'
      : match.totalCorners < threshold
        ? 'WIN'
        : 'LOSS';
  }
  if (sel.marketName === 'Corners par équipe') {
    if (match.homeCorners === null || match.awayCorners === null) return 'VOID';
    if (label.includes(match.homeTeam)) return match.homeCorners > 4.5 ? 'WIN' : 'LOSS';
    return match.awayCorners > 3.5 ? 'WIN' : 'LOSS';
  }
  if (sel.marketName === 'Premier corner') {
    if (!match.firstCornerTeam || match.firstCornerTeam === 'NONE') return 'VOID';
    if (label.includes(match.homeTeam))
      return match.firstCornerTeam === 'HOME' ? 'WIN' : 'LOSS';
    return match.firstCornerTeam === 'AWAY' ? 'WIN' : 'LOSS';
  }
  if (sel.marketName === 'Cartons rouges' || label.toLowerCase().includes('carton rouge')) {
    if (match.redCards === null) return 'VOID';
    const hasRed = match.redCards > 0;
    return label.includes('Oui') ? (hasRed ? 'WIN' : 'LOSS') : !hasRed ? 'WIN' : 'LOSS';
  }
  if (sel.marketName.startsWith('Total cartons') || (sel.category === 'CARDS' && (label.includes('Plus de') || label.includes('Moins de')))) {
    if (match.yellowCards === null) return 'VOID';
    const thresholdMatch = /(\d+[.,]\d+)/.exec(label);
    const threshold = thresholdMatch
      ? Number(thresholdMatch[1].replace(',', '.'))
      : 3.5;
    return label.includes('Plus de')
      ? match.yellowCards > threshold
        ? 'WIN'
        : 'LOSS'
      : match.yellowCards < threshold
        ? 'WIN'
        : 'LOSS';
  }
  if (sel.category === 'PLAYERS') {
    if (total > 0 && match.scorers.length === 0) {
      return 'VOID';
    }
    const normalizePerson = (n: string) =>
      n
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    const playerName = normalizePerson(
      label
        .split(' marque')[0]
        .split(' 1er buteur')[0]
        .split(' +0,5')[0]
    );
    const normalizedScorers = match.scorers.map(normalizePerson);
    if (sel.marketName === 'Buteur dans le match') {
      return normalizedScorers.some((s) => s === playerName || s.includes(playerName))
        ? 'WIN'
        : 'LOSS';
    }
    if (sel.marketName === 'Premier buteur') {
      const firstScorer = normalizedScorers[0] || '';
      return firstScorer === playerName || firstScorer.includes(playerName)
        ? 'WIN'
        : 'LOSS';
    }
    return 'VOID';
  }

  return 'VOID';
}

export function invalidateMatchesCache(matchId?: string): void {
  oddsCache.invalidate(matchId);
}

export function listMatchesFromDb(options?: {
  bypassCache?: boolean;
  includeUnapproved?: boolean;
}): FootballMatch[] {
  const includeUnapproved = Boolean(options?.includeUnapproved);
  if (!includeUnapproved && !options?.bypassCache) {
    const cached = oddsCache.getMatches();
    if (cached) return cached;
  }

  const rows = (includeUnapproved
    ? db.prepare('SELECT * FROM football_matches ORDER BY kickoff_at ASC').all()
    : db
        .prepare(
          "SELECT * FROM football_matches WHERE COALESCE(approval_status, 'APPROUVE') = 'APPROUVE' ORDER BY kickoff_at ASC"
        )
        .all()) as Record<string, unknown>[];

  const mapped: FootballMatch[] = rows.map((r) => {
    const sportType = String(r.sport_type || 'FOOTBALL') as SportDivision;
    const isVirtual =
      Boolean(r.is_virtual) || sportType === 'FIFA' || sportType === 'ESPORTS';
    const disabledMarkets = (() => {
      try {
        const parsed = JSON.parse(String(r.disabled_markets_json || '[]'));
        return Array.isArray(parsed) ? (parsed as MarketCategoryId[]) : [];
      } catch {
        return [];
      }
    })();
    const disabledSet = new Set(disabledMarkets);
    const allMarkets = JSON.parse(
      String(r.markets_json || '[]')
    ) as FootballOddsSelection[];
    const filteredMarkets = includeUnapproved
      ? allMarkets
      : allMarkets.filter((mk) => !disabledSet.has(mk.category));

    const marketReasons = JSON.parse(
      String(r.market_reasons_json || '{}')
    ) as Partial<Record<MarketCategoryId, string>>;
    if (!includeUnapproved) {
      for (const cat of disabledMarkets) {
        marketReasons[cat] = 'Marché désactivé par l’administration.';
      }
    }

    return {
      id: String(r.id),
      externalId: r.external_id ? String(r.external_id) : null,
      competitionId: String(r.competition_id),
      competitionName: String(r.competition_name),
      sportType,
      edition: String(r.edition ?? ''),
      matchMode: String(r.match_mode ?? ''),
      homeTeam: String(r.home_team),
      awayTeam: String(r.away_team),
      homeLogoUrl: r.home_logo_url ? String(r.home_logo_url) : null,
      awayLogoUrl: r.away_logo_url ? String(r.away_logo_url) : null,
      kickoffAt: String(r.kickoff_at),
      status: String(r.status) as FootballMatch['status'],
      isVirtual,
      isLive: Boolean(r.is_live) || r.status === 'LIVE' || r.status === 'RUNNING',
      elapsedTime: r.elapsed_time ? String(r.elapsed_time) : null,
      matchPeriod: r.match_period ? String(r.match_period) : null,
      statusReason: r.status_reason ? String(r.status_reason) : null,
      resultType: r.result_type
        ? (String(r.result_type) as 'OFFICIAL' | 'VIRTUAL')
        : isVirtual
          ? 'VIRTUAL'
          : 'OFFICIAL',
      homeScore: r.home_score !== null ? Number(r.home_score) : null,
      awayScore: r.away_score !== null ? Number(r.away_score) : null,
      halfTimeHome: r.half_time_home !== null ? Number(r.half_time_home) : null,
      halfTimeAway: r.half_time_away !== null ? Number(r.half_time_away) : null,
      totalCorners: r.total_corners !== null ? Number(r.total_corners) : null,
      homeCorners: r.home_corners !== null ? Number(r.home_corners) : null,
      awayCorners: r.away_corners !== null ? Number(r.away_corners) : null,
      firstCornerTeam: r.first_corner_team
        ? (String(r.first_corner_team) as FootballMatch['firstCornerTeam'])
        : null,
      yellowCards: r.yellow_cards !== null ? Number(r.yellow_cards) : null,
      redCards: r.red_cards !== null ? Number(r.red_cards) : null,
      scorers: JSON.parse(String(r.scorers_json || '[]')) as string[],
      players: JSON.parse(String(r.players_json || '[]')) as string[],
      playerProfiles: JSON.parse(
        String(r.player_profiles_json || '[]')
      ) as PlayerProfile[],
      markets: filteredMarkets,
      marketReasons,
      liveEvents: JSON.parse(
        String(r.live_events_json || '[]')
      ) as LiveMatchEvent[],
      oddsUpdatedAt: r.odds_updated_at ? String(r.odds_updated_at) : null,
      oddsProvider: r.odds_provider ? String(r.odds_provider) : null,
      dataFreshnessAt: r.data_freshness_at ? String(r.data_freshness_at) : null,
      sourceProvider: r.source_provider ? String(r.source_provider) : null,
      controlMode:
        String(r.control_mode || 'AUTO').toUpperCase() === 'MANUAL'
          ? 'MANUAL'
          : 'AUTO',
      marketLocked: Boolean(r.market_locked),
      lockReason: r.lock_reason ? String(r.lock_reason) : null,
      lastApiError: r.last_api_error ? String(r.last_api_error) : null,
      fallbackTriggeredAt: r.fallback_triggered_at
        ? String(r.fallback_triggered_at)
        : null,
      settledAt: r.settled_at ? String(r.settled_at) : null,
      approvalStatus: (String(r.approval_status || 'APPROUVE') as FootballMatch['approvalStatus']),
      sourceProposalId: r.source_proposal_id ? String(r.source_proposal_id) : null,
      maxStakeFcfa:
        r.max_stake_fcfa !== null && r.max_stake_fcfa !== undefined
          ? Number(r.max_stake_fcfa)
          : null,
      disabledMarkets,
      reliabilityScore:
        r.reliability_score !== null && r.reliability_score !== undefined
          ? Number(r.reliability_score)
          : null,
    };
  });

  if (!includeUnapproved) {
    oddsCache.setMatches(mapped);
  }
  return mapped;
}

function buildSimulatedMatch(
  existingMatch: FootballMatch,
  payload: MatchResultPayload
): FootballMatch {
  return {
    ...existingMatch,
    status: payload.status ?? 'FINISHED',
    statusReason: payload.statusReason ?? existingMatch.statusReason ?? null,
    resultType:
      payload.resultType ??
      (existingMatch.isVirtual ? 'VIRTUAL' : 'OFFICIAL'),
    homeScore: payload.homeScore,
    awayScore: payload.awayScore,
    halfTimeHome: payload.halfTimeHome ?? existingMatch.halfTimeHome,
    halfTimeAway: payload.halfTimeAway ?? existingMatch.halfTimeAway,
    totalCorners: payload.totalCorners ?? existingMatch.totalCorners,
    homeCorners: payload.homeCorners ?? existingMatch.homeCorners,
    awayCorners: payload.awayCorners ?? existingMatch.awayCorners,
    firstCornerTeam: payload.firstCornerTeam ?? existingMatch.firstCornerTeam,
    yellowCards: payload.yellowCards ?? existingMatch.yellowCards,
    redCards: payload.redCards ?? existingMatch.redCards,
    scorers: payload.scorers ?? existingMatch.scorers,
  };
}

/**
 * Prévisualisation administrative exacte des tickets impactés avant confirmation du résultat.
 * Aucune écriture ni mouvement financier n'est effectué ici.
 */
export function previewMatchSettlement(
  matchId: string,
  resultPayload: MatchResultPayload
): SettlementPreviewResult {
  const matches = listMatchesFromDb({ includeUnapproved: true, bypassCache: true });
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const target = matchMap.get(matchId);
  if (!target) {
    throw new Error('Rencontre introuvable.');
  }

  const simulated = buildSimulatedMatch(target, resultPayload);
  matchMap.set(matchId, simulated);

  const openTickets = db
    .prepare(
      `SELECT t.*, u.username FROM sports_tickets t
       JOIN users u ON u.id = t.user_id
       WHERE t.status IN ('EN_ATTENTE', 'EN_COURS', 'VALIDE')
         AND COALESCE(t.cashout_status, 'NONE') != 'COMPLETED'`
    )
    .all() as Record<string, unknown>[];

  const items: SettlementPreviewItem[] = [];
  let winnersCount = 0;
  let losersCount = 0;
  let refundsCount = 0;
  let totalStakesFcfa = 0;
  let totalProjectedPayoutFcfa = 0;

  for (const t of openTickets) {
    const selections = JSON.parse(
      String(t.selections_json)
    ) as FootballOddsSelection[];
    if (!selections.some((s) => s.matchId === matchId)) continue;

    const stake = Number(t.stake_fcfa);
    const potentialWin = Number(t.potential_win_fcfa);
    const usedBonus = Boolean(t.used_bonus_fcfa);
    const usedSandbox = Boolean(t.used_sandbox_fcfa);
    const betType = String(t.bet_type ?? 'SIMPLE');
    const systemSize = t.system_size ? Number(t.system_size) : 2;
    const combiBoostPct = Number(t.combi_boost_percent ?? 0);
    const outcomes = selections.map((sel) => {
      const m = matchMap.get(sel.matchId);
      if (!m) return 'PENDING' as const;
      return evaluateSelectionOutcome(sel, m);
    });

    let projectedStatus: SportsTicketStatus = 'EN_COURS';
    let projectedPayoutFcfa = 0;

    if (outcomes.includes('LOSS') && betType !== 'SYSTEM') {
      projectedStatus = 'PERDANT';
      losersCount += 1;
    } else if (outcomes.every((o) => o === 'VOID')) {
      projectedStatus = simulated.status === 'CANCELLED' ? 'ANNULE' : 'REMBOURSE';
      projectedPayoutFcfa = stake;
      refundsCount += 1;
    } else if (!outcomes.includes('PENDING')) {
      let rawTotalPayout = 0;
      if (betType === 'SYSTEM' && selections.length >= 3 && systemSize >= 2 && systemSize < selections.length) {
        const combos: Array<Array<{ odds: number; outcome: string }>> = [];
        const walk = (start: number, cur: Array<{ odds: number; outcome: string }>) => {
          if (cur.length === systemSize) {
            combos.push([...cur]);
            return;
          }
          for (let i = start; i < selections.length; i++) {
            cur.push({ odds: selections[i].odds, outcome: outcomes[i] });
            walk(i + 1, cur);
            cur.pop();
          }
        };
        walk(0, []);
        const perStake = stake / combos.length;
        for (const c of combos) {
          if (c.some((x) => x.outcome === 'LOSS')) continue;
          let odd = 1;
          for (const x of c) if (x.outcome === 'WIN') odd *= x.odds;
          rawTotalPayout += perStake * odd;
        }
        rawTotalPayout = Math.round(rawTotalPayout);
      } else {
        let effectiveOdds = 1;
        selections.forEach((s, idx) => {
          if (outcomes[idx] === 'WIN') effectiveOdds *= s.odds;
        });
        const boostFactor = combiBoostPct > 0 ? 1 + combiBoostPct / 100 : 1;
        rawTotalPayout = Math.round(stake * effectiveOdds * boostFactor);
      }

      if (rawTotalPayout <= 0) {
        projectedStatus = 'PERDANT';
        losersCount += 1;
      } else {
        const rawProfit = Math.max(0, rawTotalPayout - stake);
        const { cappedProfit } = usedBonus || usedSandbox
          ? { cappedProfit: rawProfit }
          : computeCappedWin(String(t.user_id), rawProfit);
        projectedStatus = 'GAGNANT';
        projectedPayoutFcfa = rawTotalPayout >= stake ? stake + cappedProfit : rawTotalPayout;
        winnersCount += 1;
      }
    }

    totalStakesFcfa += stake;
    totalProjectedPayoutFcfa += projectedPayoutFcfa;

    items.push({
      ticketId: String(t.id),
      userId: String(t.user_id),
      username: String(t.username),
      stakeFcfa: stake,
      potentialWinFcfa: potentialWin,
      projectedStatus,
      projectedPayoutFcfa,
      usedBonusFcfa: usedBonus,
    });
  }

  return {
    matchId,
    matchLabel: `${target.homeTeam} vs ${target.awayTeam}`,
    resultType: simulated.resultType ?? (target.isVirtual ? 'VIRTUAL' : 'OFFICIAL'),
    ticketsCount: items.length,
    winnersCount,
    losersCount,
    refundsCount,
    totalStakesFcfa,
    totalProjectedPayoutFcfa,
    items,
  };
}

/**
 * Enregistre le résultat confirmé par l'administrateur et règle de façon atomique
 * et idempotente chaque ticket éligible une seule fois.
 */
export async function confirmMatchSettlement(
  matchId: string,
  actorId: string,
  resultPayload: MatchResultPayload
): Promise<{
  settledTickets: number;
  preview: SettlementPreviewResult;
}> {
  const existing = listMatchesFromDb({ includeUnapproved: true, bypassCache: true }).find((m) => m.id === matchId);
  if (!existing) {
    throw new Error('Rencontre introuvable.');
  }

  const nextStatus = resultPayload.status ?? 'FINISHED';
  const resultType =
    resultPayload.resultType ?? (existing.isVirtual ? 'VIRTUAL' : 'OFFICIAL');
  const nowIso = new Date().toISOString();

  const preview = previewMatchSettlement(matchId, resultPayload);

  db.prepare(
    `UPDATE football_matches SET
      status = ?,
      is_live = 0,
      status_reason = ?,
      result_type = ?,
      home_score = ?,
      away_score = ?,
      half_time_home = ?,
      half_time_away = ?,
      total_corners = ?,
      home_corners = ?,
      away_corners = ?,
      first_corner_team = ?,
      yellow_cards = ?,
      red_cards = ?,
      scorers_json = ?,
      settled_at = ?
     WHERE id = ?`
  ).run(
    nextStatus,
    resultPayload.statusReason ??
      (nextStatus === 'CANCELLED'
        ? 'Rencontre annulée par l’administration'
        : resultType === 'VIRTUAL'
          ? 'Résultat virtuel confirmé par l’administration'
          : 'Résultat officiel confirmé par l’administration'),
    resultType,
    resultPayload.homeScore ?? null,
    resultPayload.awayScore ?? null,
    resultPayload.halfTimeHome ?? null,
    resultPayload.halfTimeAway ?? null,
    resultPayload.totalCorners ?? null,
    resultPayload.homeCorners ?? null,
    resultPayload.awayCorners ?? null,
    resultPayload.firstCornerTeam ?? null,
    resultPayload.yellowCards ?? null,
    resultPayload.redCards ?? null,
    JSON.stringify(resultPayload.scorers ?? []),
    nowIso,
    matchId
  );

  const settledTickets = await settleMatchesFromOfficialResults(actorId);

  writeAuditLog({
    actorUserId: actorId,
    action: 'MATCH_SETTLEMENT_CONFIRMED',
    targetType: 'football_match',
    targetId: matchId,
    details: {
      status: nextStatus,
      resultType,
      homeScore: resultPayload.homeScore,
      awayScore: resultPayload.awayScore,
      settledTickets,
      previewSummary: {
        ticketsCount: preview.ticketsCount,
        winnersCount: preview.winnersCount,
        losersCount: preview.losersCount,
        refundsCount: preview.refundsCount,
        totalProjectedPayoutFcfa: preview.totalProjectedPayoutFcfa,
      },
    },
  });

  pushRealtimeEvent('ALL', 'matches:updated', { matchId, status: nextStatus });

  return { settledTickets, preview };
}

export function promoteLiveTicketsToInProgress(): number {
  const matches = listMatchesFromDb();
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const waiting = db
    .prepare("SELECT id, user_id, selections_json FROM sports_tickets WHERE status = 'EN_ATTENTE'")
    .all() as Array<{ id: string; user_id: string; selections_json: string }>;

  let promoted = 0;
  for (const t of waiting) {
    try {
      const sels = JSON.parse(t.selections_json) as FootballOddsSelection[];
      const hasLive = sels.some((s) => {
        const m = matchMap.get(s.matchId);
        return m && (m.status === 'LIVE' || m.status === 'RUNNING' || m.isLive);
      });
      if (hasLive) {
        db.prepare(
          "UPDATE sports_tickets SET status = 'EN_COURS', settlement_detail = 'Match en cours : suivi en direct actif.' WHERE id = ? AND status = 'EN_ATTENTE'"
        ).run(t.id);
        pushRealtimeEvent(t.user_id, 'ticket:settled', { ticketId: t.id, status: 'EN_COURS' });
        promoted += 1;
      }
    } catch {
      // ignore invalid selection json
    }
  }
  return promoted;
}

/**
 * Règlement atomique et idempotent des tickets sportifs une fois les résultats confirmés.
 */
export async function settleMatchesFromOfficialResults(
  actorId: string
): Promise<number> {
  promoteLiveTicketsToInProgress();
  const matches = listMatchesFromDb({ includeUnapproved: true, bypassCache: true });
  const matchMap = new Map(matches.map((m) => [m.id, m]));

  const pendingTickets = db
    .prepare(
      `SELECT * FROM sports_tickets
       WHERE status IN ('EN_ATTENTE', 'EN_COURS', 'VALIDE', 'EN_VERIFICATION')
         AND settled_at IS NULL
         AND COALESCE(cashout_status, 'NONE') != 'COMPLETED'`
    )
    .all() as Record<string, unknown>[];

  let settledCount = 0;

  const buildCombinations = <T>(arr: T[], k: number): T[][] => {
    const out: T[][] = [];
    const backtrack = (start: number, cur: T[]) => {
      if (cur.length === k) {
        out.push([...cur]);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        cur.push(arr[i]);
        backtrack(i + 1, cur);
        cur.pop();
      }
    };
    backtrack(0, []);
    return out;
  };

  for (const t of pendingTickets) {
    const ticketId = String(t.id);
    const userId = String(t.user_id);
    const stake = Number(t.stake_fcfa);
    const playOnlyUsed = Math.max(0, Number(t.play_only_used_fcfa ?? 0));
    const availableUsed = Math.max(0, stake - playOnlyUsed);
    const usedBonus = Boolean(t.used_bonus_fcfa);
    const usedSandbox = Boolean(t.used_sandbox_fcfa);
    const betType = String(t.bet_type ?? 'SIMPLE');
    const systemSize = t.system_size ? Number(t.system_size) : 2;
    const combiBoostPct = Number(t.combi_boost_percent ?? 0);

    const selections = JSON.parse(
      String(t.selections_json)
    ) as FootballOddsSelection[];

    const outcomes = selections.map((sel) => {
      const m = matchMap.get(sel.matchId);
      if (!m) return 'PENDING' as const;
      return evaluateSelectionOutcome(sel, m);
    });

    const isSystemTicket = betType === 'SYSTEM' && selections.length >= 3 && systemSize >= 2 && systemSize < selections.length;
    const anyLoss = outcomes.includes('LOSS');
    const allVoid = outcomes.every((o) => o === 'VOID');
    const hasPending = outcomes.includes('PENDING');

    if (isSystemTicket) {
      if (hasPending) continue;
    } else if (!anyLoss && !allVoid && hasPending) {
      continue;
    }

    runAtomic(() => {
      const fresh = db
        .prepare(
          'SELECT status, settled_at, cashout_status FROM sports_tickets WHERE id = ?'
        )
        .get(ticketId) as
        | { status: string; settled_at: string | null; cashout_status: string }
        | undefined;
      if (
        !fresh ||
        fresh.settled_at !== null ||
        fresh.cashout_status === 'COMPLETED' ||
        (fresh.status !== 'EN_ATTENTE' &&
          fresh.status !== 'EN_COURS' &&
          fresh.status !== 'VALIDE')
      ) {
        return;
      }

      const now = new Date().toISOString();
      let finalStatus: SportsTicketStatus = 'PERDANT';
      let payout = 0;
      let detail = '';

      if (allVoid) {
        const anyCancelled = selections.some(
          (s) => matchMap.get(s.matchId)?.status === 'CANCELLED'
        );
        finalStatus = anyCancelled ? 'ANNULE' : 'REMBOURSE';
        payout = stake;
        detail = anyCancelled
          ? 'Rencontre annulée : mise intégralement restituée.'
          : 'Rencontre reportée ou interrompue : mise remboursée.';

        if (usedSandbox) {
          db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(stake, userId);
        } else if (usedBonus) {
          applyBonusMovement({
            userId,
            type: 'BONUS_BET_REFUND',
            amountFcfa: stake,
            bonusDelta: stake,
            reference: ticketId,
            metadata: { reason: detail },
          });
        } else {
          applyPlayWalletRefund({
            userId,
            playOnlyUsed,
            availableUsed,
            unlockAvailable: true,
            ledgerType: 'SPORTS_BET_REFUND',
            reference: ticketId,
            metadata: { reason: detail },
          });
        }
      } else if (isSystemTicket) {
        const indexed = selections.map((s, idx) => ({ sel: s, outcome: outcomes[idx] }));
        const combos = buildCombinations(indexed, systemSize);
        const stakePerCombo = stake / combos.length;
        let systemReturn = 0;
        let winningCombos = 0;
        for (const combo of combos) {
          if (combo.some((c) => c.outcome === 'LOSS')) continue;
          let comboOdds = 1;
          for (const c of combo) {
            if (c.outcome === 'WIN') comboOdds *= c.sel.odds;
          }
          systemReturn += stakePerCombo * comboOdds;
          winningCombos += 1;
        }
        const roundedReturn = Math.round(systemReturn);
        if (roundedReturn <= 0) {
          finalStatus = 'PERDANT';
          payout = 0;
          detail = `Pari Système (${systemSize}/${selections.length}) : aucune combinaison gagnante.`;
          if (!usedBonus && !usedSandbox) {
            applyLedgerMovement({
              userId,
              type: 'SPORTS_BET_LOSS',
              ledgerAmountFcfa: stake,
              availableDelta: 0,
              lockedDelta: -availableUsed,
              reference: ticketId,
              metadata: { playOnlyUsed },
            });
            db.prepare('UPDATE users SET total_losses = total_losses + 1, total_lost_fcfa = total_lost_fcfa + ? WHERE id = ?').run(stake, userId);
          }
        } else {
          finalStatus = 'GAGNANT';
          const rawProfit = Math.max(0, roundedReturn - stake);
          const { cappedProfit } = usedBonus || usedSandbox
            ? { cappedProfit: rawProfit }
            : computeCappedWin(userId, rawProfit);
          payout = roundedReturn >= stake ? stake + cappedProfit : roundedReturn;
          detail = `Pari Système (${systemSize}/${selections.length}) : ${winningCombos}/${combos.length} combinaison(s) validée(s) · ${payout.toLocaleString('fr-FR')} FCFA.`;
          if (usedSandbox) {
            db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(payout, userId);
          } else if (usedBonus) {
            applyBonusMovement({
              userId,
              type: 'BONUS_BET_WIN',
              amountFcfa: payout,
              bonusDelta: payout,
              reference: ticketId,
            });
          } else {
            applyLedgerMovement({
              userId,
              type: 'SPORTS_BET_WIN',
              ledgerAmountFcfa: Math.max(0, payout - stake),
              availableDelta: payout,
              lockedDelta: -availableUsed,
              reference: ticketId,
              metadata: { playOnlyUsed },
            });
            db.prepare('UPDATE users SET total_wins = total_wins + 1, total_won_fcfa = total_won_fcfa + ?, loyalty_points = loyalty_points + ? WHERE id = ?').run(
              Math.max(0, payout - stake),
              Math.max(1, Math.floor(stake / 250)),
              userId
            );
          }
        }
      } else if (anyLoss) {
        finalStatus = 'PERDANT';
        payout = 0;
        const lostSel = selections.find((_, idx) => outcomes[idx] === 'LOSS');
        detail = lostSel
          ? `Sélection perdante : ${lostSel.matchLabel} (${lostSel.selectionLabel}).`
          : 'Une ou plusieurs sélections du coupon sont perdantes.';

        if (!usedBonus && !usedSandbox) {
          applyLedgerMovement({
            userId,
            type: 'SPORTS_BET_LOSS',
            ledgerAmountFcfa: stake,
            availableDelta: 0,
            lockedDelta: -availableUsed,
            reference: ticketId,
            metadata: { playOnlyUsed },
          });
          db.prepare(
            'UPDATE users SET total_losses = total_losses + 1, total_lost_fcfa = total_lost_fcfa + ? WHERE id = ?'
          ).run(stake, userId);
        } else if (usedBonus) {
          db.prepare(
            'UPDATE users SET total_losses = total_losses + 1 WHERE id = ?'
          ).run(userId);
        }
      } else {
        let effectiveOdds = 1;
        selections.forEach((s, idx) => {
          if (outcomes[idx] === 'WIN') {
            effectiveOdds *= s.odds;
          }
        });
        const boostFactor = combiBoostPct > 0 ? 1 + combiBoostPct / 100 : 1;
        const rawTotalPayout = Math.round(stake * effectiveOdds * boostFactor);
        const rawProfit = Math.max(0, rawTotalPayout - stake);
        const { cappedProfit, wasCapped } = usedBonus || usedSandbox
          ? { cappedProfit: rawProfit, wasCapped: false }
          : computeCappedWin(userId, rawProfit);
        payout = stake + cappedProfit;
        finalStatus = 'GAGNANT';
        detail = wasCapped
          ? `Toutes les sélections sont gagnantes (plafond journalier appliqué : gain crédité ${payout.toLocaleString('fr-FR')} FCFA).`
          : `Toutes les sélections sont gagnantes${combiBoostPct > 0 ? ` (+${combiBoostPct}% Combi Boost)` : ''}. Gain crédité : ${payout.toLocaleString('fr-FR')} FCFA.`;

        if (usedSandbox) {
          db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(payout, userId);
        } else if (usedBonus) {
          applyBonusMovement({
            userId,
            type: 'BONUS_BET_WIN',
            amountFcfa: payout,
            bonusDelta: payout,
            reference: ticketId,
            metadata: { effectiveOdds, combiBoostPct },
          });
          db.prepare(
            'UPDATE users SET total_wins = total_wins + 1 WHERE id = ?'
          ).run(userId);
        } else {
          applyLedgerMovement({
            userId,
            type: 'SPORTS_BET_WIN',
            ledgerAmountFcfa: cappedProfit,
            availableDelta: payout,
            lockedDelta: -availableUsed,
            reference: ticketId,
            metadata: { effectiveOdds, combiBoostPct, wasCapped, playOnlyUsed },
          });
          db.prepare(
            'UPDATE users SET total_wins = total_wins + 1, total_won_fcfa = total_won_fcfa + ?, loyalty_points = loyalty_points + ? WHERE id = ?'
          ).run(cappedProfit, Math.max(2, Math.floor(stake / 200)), userId);
        }
      }

      db.prepare(
        `UPDATE sports_tickets SET
          status = ?,
          payout_fcfa = ?,
          settlement_detail = ?,
          settled_at = ?
         WHERE id = ?`
      ).run(finalStatus, payout, detail, now, ticketId);

      // Si une demande de Cash Out était en attente, la clôturer automatiquement
      db.prepare(
        `UPDATE cashout_requests SET status = 'REJECTED', admin_note = 'Coupon réglé avant Cash Out', processed_at = ?
         WHERE ticket_id = ? AND status = 'PENDING'`
      ).run(now, ticketId);

      writeAuditLog({
        actorUserId: actorId,
        action: 'SPORTS_TICKET_SETTLED',
        targetType: 'sports_ticket',
        targetId: ticketId,
        details: { finalStatus, payout, usedBonus, detail },
      });

      createNotification({
        userId,
        type: 'COUPON_SETTLED',
        title:
          finalStatus === 'GAGNANT'
            ? `Coupon ${ticketId} gagné !`
            : finalStatus === 'REMBOURSE' || finalStatus === 'ANNULE'
              ? `Coupon ${ticketId} remboursé`
              : `Résultat du coupon ${ticketId}`,
        message: detail,
        metadata: { ticketId, finalStatus, payout },
      });

      pushRealtimeEvent(userId, 'wallet:updated', {
        type: 'SPORTS_TICKET_SETTLED',
        ticketId,
        finalStatus,
        payout,
      });
      settledCount += 1;
    });
  }

  return settledCount;
}

/**
 * Calcule dynamiquement l'offre de rachat (Cash Out) pour un coupon actif selon
 * les paramètres opérateur configurés dans admin_config.
 */
export function computeCashOutQuote(
  ticketRow: Record<string, unknown>,
  matchMapInput?: Map<string, FootballMatch>
): CashOutQuote {
  const cfg = getFinancialConfig();
  const ticketId = String(ticketRow.id);
  const stake = Number(ticketRow.stake_fcfa);
  const potentialWin = Number(ticketRow.potential_win_fcfa);
  const status = String(ticketRow.status);
  const cashoutStatus = String(ticketRow.cashout_status ?? 'NONE');
  const usedBonus = Boolean(ticketRow.used_bonus_fcfa);
  const marginPercent = Math.max(40, Math.min(98, cfg.cashoutMarginPercent));

  const baseIneligible = (reason: string): CashOutQuote => ({
    ticketId,
    eligible: false,
    reason,
    offeredAmountFcfa: 0,
    potentialWinFcfa: potentialWin,
    stakeFcfa: stake,
    marginPercent,
    requiresAdminApproval: cfg.cashoutRequireAdminApproval,
    warning: '',
  });

  if (!cfg.cashoutEnabled) {
    return baseIneligible('Le service Cash Out est actuellement désactivé par l’opérateur.');
  }
  if (usedBonus) {
    return baseIneligible('Le Cash Out n’est pas disponible pour les paris joués avec le solde Bonus.');
  }
  if (Number(ticketRow.play_only_used_fcfa ?? 0) > 0) {
    return baseIneligible('Le Cash Out n’est pas disponible pour les paris financés par le solde Jeu uniquement.');
  }
  if (cashoutStatus === 'COMPLETED' || status === 'CASH_OUT') {
    return baseIneligible('Ce coupon a déjà été racheté (Cash Out effectué).');
  }
  if (cashoutStatus === 'PENDING') {
    return baseIneligible('Une demande de Cash Out est déjà en attente de validation.');
  }
  if (status !== 'EN_ATTENTE' && status !== 'EN_COURS' && status !== 'VALIDE') {
    return baseIneligible('Ce coupon est déjà clôturé et ne peut plus être racheté.');
  }

  const matchMap =
    matchMapInput ?? new Map(listMatchesFromDb().map((m) => [m.id, m]));
  const selections = JSON.parse(
    String(ticketRow.selections_json)
  ) as FootballOddsSelection[];

  let wonProduct = 1;
  let liveAdjustment = 1;
  let pendingCount = 0;

  for (const sel of selections) {
    const m = matchMap.get(sel.matchId);
    if (!m) {
      pendingCount += 1;
      continue;
    }
    if (m.marketLocked) {
      return baseIneligible(
        `Cash Out temporairement suspendu : marchés verrouillés sur ${m.homeTeam} vs ${m.awayTeam} (${m.lockReason || 'Événement critique / VAR'}).`
      );
    }
    const outcome = evaluateSelectionOutcome(sel, m);
    if (outcome === 'LOSS') {
      return baseIneligible(
        `Au moins une sélection est déjà perdante (${m.homeTeam} vs ${m.awayTeam}).`
      );
    }
    if (outcome === 'WIN') {
      wonProduct *= sel.odds;
    } else if (outcome === 'PENDING') {
      pendingCount += 1;
      // Ajustement temps réel selon cotes live actuelles et temps écoulé
      const currentMarket = m.markets.find(
        (mk) =>
          mk.marketName === sel.marketName &&
          mk.selectionLabel === sel.selectionLabel
      );
      if (currentMarket && currentMarket.odds > 1.01) {
        const ratio = Math.max(0.45, Math.min(1.65, sel.odds / currentMarket.odds));
        liveAdjustment *= ratio;
      }
      if ((m.status === 'LIVE' || m.status === 'RUNNING') && m.homeScore !== null && m.awayScore !== null) {
        const minMatch = /(\d+)/.exec(String(m.elapsedTime || ''));
        const minute = minMatch ? Math.min(90, Math.max(1, Number(minMatch[1]))) : 30;
        const progress = minute / 90;
        if (sel.category === 'MATCH_RESULT') {
          if (sel.selectionLabel.includes('(1)') && m.homeScore > m.awayScore) {
            liveAdjustment *= 1 + progress * 0.28;
          } else if (sel.selectionLabel.includes('(2)') && m.awayScore > m.homeScore) {
            liveAdjustment *= 1 + progress * 0.28;
          } else if (sel.selectionLabel.includes('(N)') && m.homeScore === m.awayScore) {
            liveAdjustment *= 1 + progress * 0.18;
          }
        }
      }
    }
  }

  if (pendingCount === 0) {
    return baseIneligible(
      'Toutes les rencontres du coupon sont terminées ; le règlement officiel est applicable.'
    );
  }

  const rawOffer = Math.round(
    stake *
      wonProduct *
      liveAdjustment *
      (marginPercent / 100) *
      Math.pow(0.96, pendingCount)
  );
  const minOffer = Math.max(10, Math.round(stake * (marginPercent / 100) * 0.65));
  const maxOffer = Math.max(
    minOffer,
    Math.min(potentialWin - 1, Math.round(potentialWin * (marginPercent / 100)))
  );
  const offeredAmountFcfa = Math.max(minOffer, Math.min(maxOffer, rawOffer));

  return {
    ticketId,
    eligible: true,
    offeredAmountFcfa,
    potentialWinFcfa: potentialWin,
    stakeFcfa: stake,
    marginPercent,
    requiresAdminApproval: cfg.cashoutRequireAdminApproval,
    warning: `Offre dynamique en direct : le montant proposé (${offeredAmountFcfa.toLocaleString('fr-FR')} FCFA) tient compte des cotes actuelles et du temps de jeu.`,
  };
}

export interface AdminOddsInput {
  homeOdd?: number | string;
  drawOdd?: number | string;
  awayOdd?: number | string;
  dc1X?: number | string;
  dc12?: number | string;
  dcX2?: number | string;
  over05?: number | string;
  under05?: number | string;
  over15?: number | string;
  under15?: number | string;
  over25?: number | string;
  under25?: number | string;
  over35?: number | string;
  under35?: number | string;
  bttsYes?: number | string;
  bttsNo?: number | string;
  cornersOver85?: number | string;
  cornersUnder85?: number | string;
  cornersOver95?: number | string;
  cornersUnder95?: number | string;
  multicornersOver125?: number | string;
  multicornersUnder125?: number | string;
  cardsOver35?: number | string;
  cardsUnder35?: number | string;
  redCardYes?: number | string;
  redCardNo?: number | string;
  exact10?: number | string;
  exact21?: number | string;
  exact11?: number | string;
  exact00?: number | string;
  scorerOdd?: number | string;
}

export function buildAdminMatchMarkets(params: {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  competitionName: string;
  kickoffAt: string;
  players: string[];
  explicitOdds?: AdminOddsInput;
  customMarkets?: Array<{
    category: MarketCategoryId;
    marketName: string;
    selectionLabel: string;
    odds: number;
  }>;
}): {
  markets: FootballOddsSelection[];
  marketReasons: Partial<Record<MarketCategoryId, string>>;
} {
  const updatedAt = new Date().toISOString();
  const label = `${params.homeTeam} vs ${params.awayTeam}`;
  const base = {
    matchId: params.matchId,
    matchLabel: label,
    competitionName: params.competitionName,
    kickoffAt: params.kickoffAt,
    updatedAt,
  };

  const markets: FootballOddsSelection[] = [];
  const o = params.explicitOdds ?? {};

  const pushIfValid = (
    category: MarketCategoryId,
    marketName: string,
    selectionLabel: string,
    raw: number | string | undefined
  ) => {
    const val = Number(raw);
    if (Number.isFinite(val) && val > 1.001) {
      markets.push({
        ...base,
        category,
        marketName,
        selectionLabel,
        odds: Math.round(val * 1000) / 1000,
      });
    }
  };

  pushIfValid('MATCH_RESULT', 'Résultat final (1N2)', `Victoire ${params.homeTeam} (1)`, o.homeOdd);
  pushIfValid('MATCH_RESULT', 'Résultat final (1N2)', 'Match nul (N)', o.drawOdd);
  pushIfValid('MATCH_RESULT', 'Résultat final (1N2)', `Victoire ${params.awayTeam} (2)`, o.awayOdd);

  pushIfValid('DOUBLE_CHANCE', 'Double chance', `1X (${params.homeTeam} ou Nul)`, o.dc1X);
  pushIfValid('DOUBLE_CHANCE', 'Double chance', '12 (Domicile ou Extérieur)', o.dc12);
  pushIfValid('DOUBLE_CHANCE', 'Double chance', `X2 (Nul ou ${params.awayTeam})`, o.dcX2);

  pushIfValid('GOALS', 'Total buts (0,5)', 'Plus de 0,5 but', o.over05);
  pushIfValid('GOALS', 'Total buts (0,5)', 'Moins de 0,5 but', o.under05);
  pushIfValid('GOALS', 'Total buts (1,5)', 'Plus de 1,5 but', o.over15);
  pushIfValid('GOALS', 'Total buts (1,5)', 'Moins de 1,5 but', o.under15);
  pushIfValid('GOALS', 'Total buts (2,5)', 'Plus de 2,5 buts', o.over25);
  pushIfValid('GOALS', 'Total buts (2,5)', 'Moins de 2,5 buts', o.under25);
  pushIfValid('GOALS', 'Total buts (3,5)', 'Plus de 3,5 buts', o.over35);
  pushIfValid('GOALS', 'Total buts (3,5)', 'Moins de 3,5 buts', o.under35);
  pushIfValid('GOALS', 'Score exact', '1-0', o.exact10);
  pushIfValid('GOALS', 'Score exact', '2-1', o.exact21);
  pushIfValid('GOALS', 'Score exact', '1-1', o.exact11);
  pushIfValid('GOALS', 'Score exact', '0-0', o.exact00);

  pushIfValid('BTTS', 'Les deux équipes marquent', 'Oui (BTTS)', o.bttsYes);
  pushIfValid('BTTS', 'Les deux équipes marquent', 'Non', o.bttsNo);

  pushIfValid('CORNERS', 'Total des corners (8,5)', 'Plus de 8,5 corners', o.cornersOver85);
  pushIfValid('CORNERS', 'Total des corners (8,5)', 'Moins de 8,5 corners', o.cornersUnder85);
  pushIfValid('CORNERS', 'Total des corners (9,5)', 'Plus de 9,5 corners', o.cornersOver95);
  pushIfValid('CORNERS', 'Total des corners (9,5)', 'Moins de 9,5 corners', o.cornersUnder95);
  pushIfValid('CORNERS', 'Multicorners (12,5)', 'Plus de 12,5 multicorners', o.multicornersOver125);
  pushIfValid('CORNERS', 'Multicorners (12,5)', 'Moins de 12,5 multicorners', o.multicornersUnder125);

  pushIfValid('CARDS', 'Total cartons jaunes (3,5)', 'Plus de 3,5 cartons jaunes', o.cardsOver35);
  pushIfValid('CARDS', 'Total cartons jaunes (3,5)', 'Moins de 3,5 cartons jaunes', o.cardsUnder35);
  pushIfValid('CARDS', 'Cartons rouges', 'Carton rouge - Oui', o.redCardYes);
  pushIfValid('CARDS', 'Cartons rouges', 'Carton rouge - Non', o.redCardNo);

  const scorerVal = Number(o.scorerOdd);
  if (Number.isFinite(scorerVal) && scorerVal > 1.001 && params.players.length > 0) {
    for (const player of params.players.slice(0, 6)) {
      markets.push({
        ...base,
        category: 'PLAYERS',
        marketName: 'Buteur dans le match',
        selectionLabel: `${player} marque`,
        odds: Math.round(scorerVal * 1000) / 1000,
      });
    }
  }

  if (Array.isArray(params.customMarkets)) {
    for (const cm of params.customMarkets) {
      const odd = Number(cm.odds);
      if (
        ALL_CATEGORIES.includes(cm.category) &&
        cm.marketName &&
        cm.selectionLabel &&
        Number.isFinite(odd) &&
        odd > 1.001
      ) {
        markets.push({
          ...base,
          category: cm.category,
          marketName: String(cm.marketName).trim(),
          selectionLabel: String(cm.selectionLabel).trim(),
          odds: Math.round(odd * 1000) / 1000,
        });
      }
    }
  }

  const marketReasons = buildMissingMarketReasons(
    markets,
    "Cotes non publiées pour ce marché par l'administrateur."
  );

  return { markets, marketReasons };
}
