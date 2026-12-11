import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  FootballMatch,
  LiveMatchEvent,
  MarketCategoryId,
} from '../../src/types/game.ts';
import { db, writeAuditLog } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';
import { syncRealFootballMatches } from './football.ts';
import { upsertMatchProposal } from './matchProposals.ts';
import { getAiAgentConfig, syncOfficialSportsFeeds } from './sportsProvider.ts';

export interface GeminiGroundedSource {
  title: string;
  uri: string;
}

export interface GeminiSearchedMatch {
  competitionName: string;
  country: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAtIso: string;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'POSTPONED' | 'SUSPENDED' | 'CANCELLED';
  elapsedMinute: number | null;
  matchPeriod: string | null;
  homeScore: number | null;
  awayScore: number | null;
  halfTimeHome: number | null;
  halfTimeAway: number | null;
  homeCorners: number | null;
  awayCorners: number | null;
  yellowCards: number | null;
  redCards: number | null;
  scorers: string[];
  events: Array<{
    minute: number;
    type: 'GOAL' | 'YELLOW_CARD' | 'RED_CARD' | 'CORNER' | 'SUBSTITUTION' | 'HALFTIME' | 'FULLTIME';
    teamName: string;
    playerName?: string | null;
    detail: string;
  }>;
}

export interface GeminiLiveSearchResult {
  added: number;
  updated: number;
  matches: GeminiSearchedMatch[];
  sources: GeminiGroundedSource[];
  unavailable: boolean;
  message: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeTeamKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|as|ac|ssc|afc|fk|club|sporting|de|la|du)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function slugifyComp(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean.slice(0, 48) || `comp-${crypto.randomBytes(3).toString('hex')}`;
}

function extractJsonBlock(text: string): unknown {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text) || /```\s*([\s\S]*?)```/.exec(text);
  const raw = fenced ? fenced[1].trim() : text.trim();
  try {
    return JSON.parse(raw);
  } catch {
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(raw.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

const VALID_EVENT_TYPES = new Set([
  'GOAL',
  'YELLOW_CARD',
  'RED_CARD',
  'CORNER',
  'SUBSTITUTION',
  'HALFTIME',
  'FULLTIME',
]);

const VALID_STATUSES = new Set([
  'SCHEDULED',
  'LIVE',
  'FINISHED',
  'POSTPONED',
  'SUSPENDED',
  'CANCELLED',
]);

/**
 * Recherche en temps réel via Gemini (@google/genai + Google Search Grounding)
 * des matchs officiels, scores réels et événements en cours.
 * Aucune donnée fictive n'est jamais inventée : en cas d'incapacité ou absence de résultats,
 * la liste reste vide et l'administrateur gère librement depuis sa session.
 */
export async function searchAndSyncOfficialMatchesWithGemini(params?: {
  queryHint?: string;
  actorUserId?: string;
}): Promise<GeminiLiveSearchResult> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      added: 0,
      updated: 0,
      matches: [],
      sources: [],
      unavailable: false,
      message:
        'Mode gestion manuelle et traitement local actifs. L’administrateur gère librement les rencontres depuis sa session.',
    };
  }

  const now = new Date();
  const todayDate = now.toISOString().slice(0, 10);
  const nowIso = now.toISOString();
  const queryFocus = params?.queryHint?.trim()
    ? `Focus particulier demandé par l'administrateur : « ${params.queryHint.trim()} ».`
    : 'Recherche sur les championnats officiels du jour (UEFA Champions League, Europa League, Premier League, La Liga, Série A, Bundesliga, Ligue 1, Championship, Ligue 1 Lonaci / compétitions africaines et matchs en cours actuellement).';

  const prompt = `Date actuelle UTC : ${todayDate} (Heure exacte UTC : ${nowIso}).
${queryFocus}

Effectue une RECHERCHE WEB EN TEMPS RÉEL (Google Search) sur les calendriers officiels de football du ${todayDate} et les scores en direct actuels.
Retourne UNIQUEMENT un objet JSON valide au format exact suivant (sans commentaire hors JSON) :
{
  "matches": [
    {
      "competitionName": "Football . Nom officiel de la compétition",
      "country": "Pays ou International",
      "homeTeam": "Nom officiel équipe domicile",
      "awayTeam": "Nom officiel équipe extérieure",
      "kickoffAtIso": "YYYY-MM-DDTHH:mm:ssZ",
      "status": "SCHEDULED | LIVE | FINISHED | POSTPONED | SUSPENDED | CANCELLED",
      "elapsedMinute": null,
      "matchPeriod": null,
      "homeScore": null,
      "awayScore": null,
      "halfTimeHome": null,
      "halfTimeAway": null,
      "homeCorners": null,
      "awayCorners": null,
      "yellowCards": null,
      "redCards": null,
      "scorers": [],
      "events": [
        {
          "minute": 12,
          "type": "GOAL | YELLOW_CARD | RED_CARD | CORNER | SUBSTITUTION | HALFTIME | FULLTIME",
          "teamName": "Nom équipe",
          "playerName": "Nom joueur ou null",
          "detail": "Description courte factuelle vérifiée"
        }
      ]
    }
  ]
}

RÈGLES STRICTES ANTI-INVENTION :
1. N'INVENTE JAMAIS aucun match, aucune équipe, aucun score, aucune minute, ni aucune statistique.
2. N'inclus que des rencontres réellement confirmées dans les résultats de recherche Google en temps réel.
3. Si le match est SCHEDULED (à venir), laisse homeScore, awayScore, elapsedMinute à null.
4. Si une statistique (corners, cartons, buteurs) n'est pas explicitement confirmée dans la recherche en temps réel, laisse null ou [].
5. En cas d'incapacité ou si aucun match officiel vérifié n'est trouvé, retourne strictement {"matches": []}.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const rawChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const sources: GeminiGroundedSource[] = [];
    const seenUri = new Set<string>();
    for (const chunk of rawChunks) {
      const web = (chunk as { web?: { uri?: string; title?: string } })?.web;
      if (web?.uri && !seenUri.has(web.uri)) {
        seenUri.add(web.uri);
        sources.push({
          title: String(web.title || web.uri),
          uri: String(web.uri),
        });
      }
    }

    const parsed = extractJsonBlock(response.text ?? '') as {
      matches?: unknown[];
    } | null;

    if (!parsed || !Array.isArray(parsed.matches) || parsed.matches.length === 0) {
      return {
        added: 0,
        updated: 0,
        matches: [],
        sources,
        unavailable: false,
        message:
          'Gemini Search n’a trouvé aucune nouvelle rencontre officielle confirmée en temps réel pour cette requête. L’administrateur garde la gestion libre depuis sa session.',
      };
    }

    const cleanMatches: GeminiSearchedMatch[] = [];
    for (const item of parsed.matches) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const homeTeam = typeof r.homeTeam === 'string' ? r.homeTeam.trim() : '';
      const awayTeam = typeof r.awayTeam === 'string' ? r.awayTeam.trim() : '';
      const competitionName =
        typeof r.competitionName === 'string' ? r.competitionName.trim() : '';
      const kickoffAtIso =
        typeof r.kickoffAtIso === 'string' ? r.kickoffAtIso.trim() : '';

      if (
        !homeTeam ||
        !awayTeam ||
        !competitionName ||
        normalizeTeamKey(homeTeam) === normalizeTeamKey(awayTeam)
      ) {
        continue;
      }

      const kickoffDate = new Date(kickoffAtIso);
      if (isNaN(kickoffDate.getTime())) continue;

      const rawStatus = String(r.status || 'SCHEDULED').toUpperCase();
      const status = (
        VALID_STATUSES.has(rawStatus) ? rawStatus : 'SCHEDULED'
      ) as GeminiSearchedMatch['status'];

      const toNullableInt = (v: unknown): number | null =>
        v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0
          ? Math.floor(Number(v))
          : null;

      const rawEvents = Array.isArray(r.events) ? r.events : [];
      const cleanEvents: GeminiSearchedMatch['events'] = rawEvents
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .filter((e) => VALID_EVENT_TYPES.has(String(e.type || '').toUpperCase()))
        .map((e) => ({
          minute: Math.max(0, Math.min(130, Math.floor(Number(e.minute) || 0))),
          type: String(e.type).toUpperCase() as GeminiSearchedMatch['events'][number]['type'],
          teamName: String(e.teamName || '').trim(),
          playerName: e.playerName ? String(e.playerName).trim() : null,
          detail: String(e.detail || '').trim(),
        }))
        .filter((e) => e.detail.length > 0);

      cleanMatches.push({
        competitionName: competitionName.startsWith('Football')
          ? competitionName
          : `Football . ${competitionName}`,
        country: typeof r.country === 'string' ? r.country.trim() : 'International',
        homeTeam,
        awayTeam,
        kickoffAtIso: kickoffDate.toISOString(),
        status,
        elapsedMinute: toNullableInt(r.elapsedMinute),
        matchPeriod: typeof r.matchPeriod === 'string' ? r.matchPeriod.trim() : null,
        homeScore: toNullableInt(r.homeScore),
        awayScore: toNullableInt(r.awayScore),
        halfTimeHome: toNullableInt(r.halfTimeHome),
        halfTimeAway: toNullableInt(r.halfTimeAway),
        homeCorners: toNullableInt(r.homeCorners),
        awayCorners: toNullableInt(r.awayCorners),
        yellowCards: toNullableInt(r.yellowCards),
        redCards: toNullableInt(r.redCards),
        scorers: Array.isArray(r.scorers)
          ? r.scorers.map((s) => String(s).trim()).filter(Boolean)
          : [],
        events: cleanEvents,
      });
    }

    if (cleanMatches.length === 0) {
      return {
        added: 0,
        updated: 0,
        matches: [],
        sources,
        unavailable: false,
        message:
          'Aucun match officiel exploitable confirmé par Gemini Search. L’administrateur peut ajouter ou mettre à jour les matchs manuellement.',
      };
    }

    const existingRows = db
      .prepare("SELECT id, home_team, away_team, status, control_mode, approval_status FROM football_matches WHERE is_virtual = 0 AND COALESCE(approval_status, 'APPROUVE') = 'APPROUVE'")
      .all() as Array<{
      id: string;
      home_team: string;
      away_team: string;
      status: string;
      control_mode: string;
      approval_status: string;
    }>;

    const existingByPair = new Map<string, (typeof existingRows)[number]>();
    for (const row of existingRows) {
      existingByPair.set(
        `${normalizeTeamKey(row.home_team)}__${normalizeTeamKey(row.away_team)}`,
        row
      );
    }

    let added = 0;
    let updated = 0;

    for (const gm of cleanMatches) {
      const pairKey = `${normalizeTeamKey(gm.homeTeam)}__${normalizeTeamKey(gm.awayTeam)}`;
      const existing = existingByPair.get(pairKey);

      const compId = slugifyComp(gm.competitionName);
      db.prepare(
        `INSERT OR IGNORE INTO football_competitions (
          id, name, country, region, sport_type, edition, match_mode, external_api_id, football_data_code, enabled
        ) VALUES (?, ?, ?, 'International', 'FOOTBALL', 'Officiel', '11v11', 0, '', 1)`
      ).run(compId, gm.competitionName, gm.country || 'International');

      const totalCorners =
        gm.homeCorners !== null && gm.awayCorners !== null
          ? gm.homeCorners + gm.awayCorners
          : null;

      const elapsedFormatted =
        gm.elapsedMinute !== null
          ? `${String(gm.elapsedMinute).padStart(2, '0')} : 00`
          : null;

      const liveEvents: LiveMatchEvent[] = gm.events.map((ev, idx) => ({
        id: `gem-evt-${idx}-${crypto.randomBytes(2).toString('hex')}`,
        minute: ev.minute,
        type: ev.type,
        team:
          normalizeTeamKey(ev.teamName) === normalizeTeamKey(gm.homeTeam)
            ? 'HOME'
            : normalizeTeamKey(ev.teamName) === normalizeTeamKey(gm.awayTeam)
              ? 'AWAY'
              : 'SYSTEM',
        teamName: ev.teamName || 'Officiel',
        playerName: ev.playerName ?? undefined,
        detail: ev.detail,
        createdAt: nowIso,
      }));

      if (existing) {
        if (existing.status === 'SETTLED' || String(existing.control_mode || 'AUTO').toUpperCase() === 'MANUAL') {
          continue;
        }

        db.prepare(
          `UPDATE football_matches SET
            status = ?,
            is_live = ?,
            kickoff_at = ?,
            elapsed_time = COALESCE(?, elapsed_time),
            match_period = COALESCE(?, match_period),
            home_score = COALESCE(?, home_score),
            away_score = COALESCE(?, away_score),
            half_time_home = COALESCE(?, half_time_home),
            half_time_away = COALESCE(?, half_time_away),
            home_corners = COALESCE(?, home_corners),
            away_corners = COALESCE(?, away_corners),
            total_corners = COALESCE(?, total_corners),
            yellow_cards = COALESCE(?, yellow_cards),
            red_cards = COALESCE(?, red_cards),
            scorers_json = CASE WHEN ? != '[]' THEN ? ELSE scorers_json END,
            live_events_json = CASE WHEN ? != '[]' THEN ? ELSE live_events_json END,
            odds_provider = COALESCE(odds_provider, 'Gemini Search (Temps Réel)')
           WHERE id = ?`
        ).run(
          gm.status,
          gm.status === 'LIVE' ? 1 : 0,
          gm.kickoffAtIso,
          elapsedFormatted,
          gm.matchPeriod,
          gm.homeScore,
          gm.awayScore,
          gm.halfTimeHome,
          gm.halfTimeAway,
          gm.homeCorners,
          gm.awayCorners,
          totalCorners,
          gm.yellowCards,
          gm.redCards,
          JSON.stringify(gm.scorers),
          JSON.stringify(gm.scorers),
          JSON.stringify(liveEvents),
          JSON.stringify(liveEvents),
          existing.id
        );
        updated += 1;
      } else {
        const matchId = `gem-${todayDate}-${crypto.randomBytes(3).toString('hex')}`;
        const propRes = upsertMatchProposal({
          externalId: matchId,
          sportType: 'FOOTBALL',
          competitionId: compId,
          competitionName: gm.competitionName,
          country: gm.country || 'International',
          homeTeam: gm.homeTeam,
          awayTeam: gm.awayTeam,
          kickoffAt: gm.kickoffAtIso,
          matchStatus: gm.status,
          sourceProvider: 'Gemini Google Search (Officiel)',
          sourceUrl: sources[0]?.uri ?? null,
          markets: [],
          players: gm.scorers,
        });
        if (propRes.outcome === 'CREATED_PENDING') {
          added += 1;
        }
      }
    }

    if (params?.actorUserId) {
      writeAuditLog({
        actorUserId: params.actorUserId,
        action: 'GEMINI_REALTIME_MATCH_SEARCH',
        targetType: 'football_match',
        targetId: todayDate,
        details: {
          queryHint: params.queryHint ?? null,
          found: cleanMatches.length,
          added,
          updated,
          sourcesCount: sources.length,
        },
      });
    }

    if (added > 0 || updated > 0) {
      pushRealtimeEvent('ALL', 'matches:updated', {
        source: 'GEMINI_GOOGLE_SEARCH',
        added,
        updated,
        ts: nowIso,
      });
    }

    return {
      added,
      updated,
      matches: cleanMatches,
      sources,
      unavailable: false,
      message: `Recherche Gemini temps réel terminée : ${added} match(s) ajouté(s), ${updated} mis à jour depuis les calendriers officiels.`,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erreur de recherche temps réel Gemini.';
    return {
      added: 0,
      updated: 0,
      matches: [],
      sources: [],
      unavailable: true,
      message: `Recherche Gemini indisponible (${msg}). Aucun match fictif généré ; l’administrateur gère les matchs manuellement.`,
    };
  }
}

/**
 * Mise à jour douce du chronomètre d'affichage des matchs LIVE déjà confirmés
 * et verrouillage pré-match lorsque l'heure officielle de coup d'envoi est passée
 * SANS JAMAIS inventer ni modifier fictivement un score, but, carton ou corner.
 */
export function maintainMatchClocksWithoutInvention(): void {
  const nowMs = Date.now();
  const rows = db
    .prepare(
      `SELECT id, status, kickoff_at, elapsed_time, match_period
       FROM football_matches
       WHERE is_virtual = 0 AND status IN ('LIVE', 'RUNNING')`
    )
    .all() as Array<{
    id: string;
    status: FootballMatch['status'];
    kickoff_at: string;
    elapsed_time: string | null;
    match_period: string | null;
  }>;

  let clockChanged = false;
  for (const r of rows) {
    if (r.match_period?.startsWith('Mi-temps') || r.match_period?.startsWith('Terminé')) {
      continue;
    }
    const kickoffMs = new Date(r.kickoff_at).getTime();
    if (!Number.isFinite(kickoffMs)) continue;

    const elapsedSec = Math.max(0, Math.min(90 * 60, Math.floor((nowMs - kickoffMs) / 1000)));
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;
    const formatted = `${String(mins).padStart(2, '0')} : ${String(secs).padStart(2, '0')}`;

    if (formatted !== r.elapsed_time) {
      db.prepare('UPDATE football_matches SET elapsed_time = ? WHERE id = ?').run(
        formatted,
        r.id
      );
      clockChanged = true;
    }
  }

  if (clockChanged) {
    pushRealtimeEvent('ALL', 'matches:updated', { ts: new Date(nowMs).toISOString() });
  }
}

let liveEngineStarted = false;
let lastAutoSyncMs = 0;

export function initLiveMatchEngine(): void {
  if (liveEngineStarted) return;
  liveEngineStarted = true;

  // 1. Synchronisation initiale automatique multi-sports (respecte ai_agent_config)
  const cfg = getAiAgentConfig();
  if (cfg.enabled) {
    lastAutoSyncMs = Date.now();
    void syncOfficialSportsFeeds({ triggerType: 'AUTO' }).catch((err) => {
      console.warn('[LiveMatchEngine] Première synchronisation des flux sportifs :', err);
    });
  }

  // 2. Horloge temps réel des matchs en direct (toutes les 15s)
  setInterval(() => {
    maintainMatchClocksWithoutInvention();
  }, 15000);

  // 3. Scheduler dynamique basé sur ai_agent_config (vérifie toutes les 30s si l'intervalle est écoulé)
  setInterval(() => {
    const cfg = getAiAgentConfig();
    if (!cfg.enabled) return;
    if (Date.now() - lastAutoSyncMs >= cfg.intervalSeconds * 1000) {
      lastAutoSyncMs = Date.now();
      void syncOfficialSportsFeeds({ triggerType: 'AUTO' }).catch(() => {});
    }
  }, 30 * 1000);

  // 4. Recherche approfondie Gemini si configurée et activée (toutes les 10 minutes)
  setInterval(() => {
    const cfg = getAiAgentConfig();
    if (!cfg.enabled) return;
    if (cfg.useGeminiSearch && process.env.GEMINI_API_KEY?.trim()) {
      void searchAndSyncOfficialMatchesWithGemini().catch(() => {});
    } else if (process.env.API_FOOTBALL_KEY?.trim() || process.env.FOOTBALL_DATA_API_KEY?.trim()) {
      void syncRealFootballMatches().catch(() => {});
    }
  }, 10 * 60 * 1000);
}

