import crypto from 'node:crypto';
import type {
  FootballOddsSelection,
  MarketCategoryId,
  PlayerProfile,
} from '../../src/types/game.ts';
import { db, writeAuditLog } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';
import { upsertMatchProposal } from './matchProposals.ts';

const VIRTUAL_TEAMS: Array<{ name: string; league: string; crest: string }> = [
  { name: 'Abidjan City Esport', league: 'FIFA Virtual 4v4', crest: '🏛️' },
  { name: 'Yopougon Warriors', league: 'FIFA Virtual 4v4', crest: '⚔️' },
  { name: 'Cocody Strikers', league: 'FIFA Virtual 4v4', crest: '⚡' },
  { name: 'Plateau Titans', league: 'FIFA Virtual 4v4', crest: '🦁' },
  { name: 'Paris SG eSports', league: 'eChampions League', crest: '🗼' },
  { name: 'Real Madrid CF eSports', league: 'eChampions League', crest: '👑' },
  { name: 'Manchester City FC Pro', league: 'EA SPORTS FC 24 — FC Pro', crest: '🏙️' },
  { name: 'FC Bayern Munich eSports', league: 'EA SPORTS FC 24 — FC Pro', crest: '🛡️' },
  { name: 'AC Milan Virtual', league: 'eChampions League', crest: '🔴' },
  { name: 'FC Barcelona Pro', league: 'EA SPORTS FC 24 — FC Pro', crest: '🔵' },
  { name: 'Dakar Lions FC', league: 'CAN Virtual Pro', crest: '🦁' },
  { name: 'Accra Black Stars', league: 'CAN Virtual Pro', crest: '⭐' },
  { name: 'Kinshasa Leopards', league: 'CAN Virtual Pro', crest: '🐆' },
  { name: 'Cairo Pharaohs', league: 'CAN Virtual Pro', crest: '🏺' },
];

const VIRTUAL_PLAYERS = [
  'Kouassi Junior',
  'Ibrahim Diallo',
  'Marc N’Guessan',
  'Kevin De Bruyne Jr',
  'Kylian Mbappé Pro',
  'Erling Haaland V',
  'Sadio Mané Elite',
  'Mohamed Salah V',
  'Vinicius Jr Pro',
  'Bellingham V',
];

function generateCsprngMatchMarkets(params: {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  competitionName: string;
  kickoffAt: string;
  players: string[];
  rngSeed: Buffer;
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

  const b1 = (params.rngSeed[0] % 35) + 125; // 1.25 to 1.59
  const b2 = (params.rngSeed[1] % 45) + 245; // 2.45 to 2.89
  const b3 = (params.rngSeed[2] % 40) + 185; // 1.85 to 2.24

  const homeOdd = b1 / 100;
  const drawOdd = b2 / 100;
  const awayOdd = b3 / 100;

  const markets: FootballOddsSelection[] = [
    {
      ...base,
      category: 'MATCH_RESULT',
      marketName: 'Résultat final (1N2)',
      selectionLabel: `Victoire ${params.homeTeam} (1)`,
      odds: homeOdd,
    },
    {
      ...base,
      category: 'MATCH_RESULT',
      marketName: 'Résultat final (1N2)',
      selectionLabel: 'Match nul (N)',
      odds: drawOdd,
    },
    {
      ...base,
      category: 'MATCH_RESULT',
      marketName: 'Résultat final (1N2)',
      selectionLabel: `Victoire ${params.awayTeam} (2)`,
      odds: awayOdd,
    },
    {
      ...base,
      category: 'DOUBLE_CHANCE',
      marketName: 'Double chance',
      selectionLabel: `1X (${params.homeTeam} ou Nul)`,
      odds: 1.25,
    },
    {
      ...base,
      category: 'DOUBLE_CHANCE',
      marketName: 'Double chance',
      selectionLabel: '12 (Domicile ou Extérieur)',
      odds: 1.32,
    },
    {
      ...base,
      category: 'DOUBLE_CHANCE',
      marketName: 'Double chance',
      selectionLabel: `X2 (Nul ou ${params.awayTeam})`,
      odds: 1.45,
    },
    {
      ...base,
      category: 'GOALS',
      marketName: 'Total buts (2,5)',
      selectionLabel: 'Plus de 2,5 buts',
      odds: 1.85,
    },
    {
      ...base,
      category: 'GOALS',
      marketName: 'Total buts (2,5)',
      selectionLabel: 'Moins de 2,5 buts',
      odds: 1.92,
    },
    {
      ...base,
      category: 'BTTS',
      marketName: 'Les deux équipes marquent',
      selectionLabel: 'Oui (BTTS)',
      odds: 1.72,
    },
    {
      ...base,
      category: 'BTTS',
      marketName: 'Les deux équipes marquent',
      selectionLabel: 'Non',
      odds: 2.05,
    },
    {
      ...base,
      category: 'CORNERS',
      marketName: 'Total des corners (8,5)',
      selectionLabel: 'Plus de 8,5 corners',
      odds: 1.8,
    },
    {
      ...base,
      category: 'CARDS',
      marketName: 'Total cartons jaunes (3,5)',
      selectionLabel: 'Plus de 3,5 cartons jaunes',
      odds: 1.9,
    },
  ];

  if (params.players.length > 0) {
    markets.push({
      ...base,
      category: 'PLAYERS',
      marketName: 'Buteur dans le match',
      selectionLabel: `${params.players[0]} marque`,
      odds: 2.45,
    });
  }

  return {
    markets,
    marketReasons: {},
  };
}

/**
 * Génère des propositions de rencontres virtuelles en attente de validation Admin (`EN_ATTENTE`).
 * Aucune publication automatique directe vers l'espace public n'est autorisée.
 */
export function generateVirtualMatchesBatch(
  count = 4,
  actorUserId = 'SYSTEM_CATALOG'
): { createdIds: string[] } {
  const competitions = db
    .prepare(
      "SELECT * FROM football_competitions WHERE sport_type IN ('FIFA', 'ESPORTS') AND enabled = 1"
    )
    .all() as Array<{
    id: string;
    name: string;
    edition: string;
    match_mode: string;
    sport_type: string;
  }>;

  if (competitions.length === 0) return { createdIds: [] };

  const now = Date.now();
  const createdIds: string[] = [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));

  for (let i = 0; i < safeCount; i++) {
    const comp = competitions[i % competitions.length];
    const shuffledTeams = [...VIRTUAL_TEAMS].sort(() => Math.random() - 0.5);
    const home = shuffledTeams[0];
    const away = shuffledTeams[1];

    const matchId = `VIR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const kickoffTime = new Date(now + (i + 1) * 30 * 60 * 1000);
    const seed = crypto.randomBytes(32);

    const players = VIRTUAL_PLAYERS.slice(0, 4);
    const profiles: PlayerProfile[] = players.map((name) => ({
      name,
      club: home.name,
      position: 'Attaquant Pro',
      photoUrl: null,
      statsLabel: 'Simulation Virtuelle',
    }));

    const { markets } = generateCsprngMatchMarkets({
      matchId,
      homeTeam: home.name,
      awayTeam: away.name,
      competitionName: comp.name,
      kickoffAt: kickoffTime.toISOString(),
      players,
      rngSeed: seed,
    });

    const res = upsertMatchProposal({
      externalId: matchId,
      sportType: (comp.sport_type === 'ESPORTS' ? 'ESPORTS' : 'FIFA'),
      competitionId: comp.id,
      competitionName: comp.name,
      country: 'Virtuel',
      homeTeam: home.name,
      awayTeam: away.name,
      homeLogoUrl: home.crest,
      awayLogoUrl: away.crest,
      kickoffAt: kickoffTime.toISOString(),
      matchStatus: 'OPEN',
      sourceProvider: 'Générateur Virtuel (Validation Admin Requise)',
      markets,
      isVirtual: true,
      edition: comp.edition,
      matchMode: comp.match_mode,
      players,
      playerProfiles: profiles,
    });

    if (res.outcome !== 'DUPLICATE_SKIPPED') {
      createdIds.push(res.proposalId);
    }
  }

  if (createdIds.length > 0 && actorUserId !== 'SYSTEM_CATALOG') {
    writeAuditLog({
      actorUserId,
      action: 'VIRTUAL_PROPOSALS_ENQUEUED',
      targetType: 'match_proposal',
      targetId: createdIds.join(','),
      details: { count: createdIds.length },
    });
    pushRealtimeEvent('ALL', 'proposals:updated', {
      createdCount: createdIds.length,
    });
  }

  return { createdIds };
}

/**
 * Génère une proposition de score CSPRNG pour un match virtuel sans jamais
 * régler automatiquement les tickets sans validation et confirmation Admin.
 */
export function generateVirtualResultProposal(matchId: string): {
  homeScore: number;
  awayScore: number;
  halfTimeHome: number;
  halfTimeAway: number;
  totalCorners: number;
  yellowCards: number;
  redCards: number;
  scorers: string[];
  proof: string;
} {
  const row = db
    .prepare('SELECT players_json FROM football_matches WHERE id = ?')
    .get(matchId) as { players_json?: string } | undefined;
  const players = row?.players_json
    ? (JSON.parse(String(row.players_json)) as string[])
    : [];

  const roundSeed = crypto.randomBytes(32);
  const homeScore = roundSeed[0] % 4;
  const awayScore = roundSeed[1] % 4;
  const halfTimeHome = Math.floor(homeScore / 2);
  const halfTimeAway = Math.floor(awayScore / 2);
  const totalCorners = (roundSeed[2] % 7) + 6;
  const yellowCards = roundSeed[3] % 6;
  const redCards = roundSeed[4] > 240 ? 1 : 0;

  const scorers: string[] = [];
  if (homeScore > 0 && players.length > 0) scorers.push(players[0]);
  if (awayScore > 0 && players.length > 1) scorers.push(players[1]);

  const proof = crypto.createHash('sha256').update(roundSeed).digest('hex');

  return {
    homeScore,
    awayScore,
    halfTimeHome,
    halfTimeAway,
    totalCorners,
    yellowCards,
    redCards,
    scorers,
    proof,
  };
}

export function initAutonomousVirtualEngine(): void {
  // Aucune génération automatique de matchs fictifs au démarrage :
  // l'administrateur crée ou génère explicitement les matchs depuis sa session.
}
