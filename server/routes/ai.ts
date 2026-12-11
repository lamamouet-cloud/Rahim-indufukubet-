import { GoogleGenAI, Type } from '@google/genai';
import { Router } from 'express';
import { db, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  requireAdminRole,
  requireAuth,
} from '../security.ts';
import { listMatchesFromDb } from '../services/football.ts';
import { searchAndSyncOfficialMatchesWithGemini } from '../services/liveMatchEngine.ts';
import {
  getAiAgentConfig,
  getSystemHealthReport,
  listAiAgentRuns,
  syncOfficialSportsFeeds,
  updateAiAgentConfig,
} from '../services/sportsProvider.ts';
import { searchMatchesOnlineKeyless } from '../services/webLookup.ts';

export const aiRouter = Router();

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

// ==========================================
// 0. RECHERCHE WEB SANS CLÉ API (GOOGLE / ESPN / THESPORTSDB)
// ==========================================
aiRouter.get(
  '/admin/web-search',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  async (req, res) => {
    try {
      const q = String(req.query.q ?? '').trim();
      const sport = String(req.query.sport ?? 'ALL').toUpperCase();
      const result = await searchMatchesOnlineKeyless({
        query: q,
        sportType: sport,
        limit: 16,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur recherche web.',
      });
    }
  }
);

aiRouter.get('/ai/web-search', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const sport = String(req.query.sport ?? 'ALL').toUpperCase();
    const result = await searchMatchesOnlineKeyless({
      query: q,
      sportType: sport,
      limit: 10,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erreur recherche web.',
    });
  }
});

// ==========================================
// 1. ASSISTANT PARI JOUEUR (AUTHENTIFIÉ, SANS CLÉ REQUISE)
// ==========================================
aiRouter.post('/ai/assistant', requireAuth, async (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { question, prompt: promptField } = req.body ?? {};
  const q = String(question || promptField || '').trim();

  if (!q || q.length > 600) {
    res.status(400).json({
      error: 'Posez une question claire (entre 2 et 600 caractères).',
    });
    return;
  }

  const allMatches = listMatchesFromDb().filter((m) => !m.isVirtual);
  const liveMatches = allMatches.filter(
    (m) => m.status === 'LIVE' || m.status === 'RUNNING'
  );
  const openMatches = allMatches.filter(
    (m) =>
      (m.status === 'SCHEDULED' || m.status === 'OPEN') &&
      new Date(m.kickoffAt).getTime() > Date.now()
  );

  const userTickets = db
    .prepare(
      `SELECT id, status, bet_type, stake_fcfa, potential_win_fcfa, total_odds, settlement_detail, created_at
       FROM sports_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 8`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const lower = q.toLowerCase();
  const ai = getGeminiClient();

  if (ai) {
    try {
      const compactMatches = [...liveMatches.slice(0, 8), ...openMatches.slice(0, 12)].map(
        (m) => ({
          sport: m.sportType,
          competition: m.competitionName,
          match: `${m.homeTeam} vs ${m.awayTeam}`,
          status: m.status,
          score: m.homeScore !== null ? `${m.homeScore}-${m.awayScore}` : null,
          kickoffAt: m.kickoffAt,
          oddsAvailableCount: m.markets.length,
          mainOdds: m.markets
            .filter((mk) => mk.category === 'MATCH_RESULT')
            .map((mk) => `${mk.selectionLabel}: ${mk.odds}`),
        })
      );

      const prompt = `Tu es l'assistant officiel d'INDUFUKUBET (plateforme de paris sportifs et jeux en FCFA).
Réponds en français clair, concis, utile et bienveillant.

CONTEXTE RÉEL VÉRIFIÉ EN BASE DE DONNÉES :
- Matchs en direct actuels (${liveMatches.length}) et à venir (${openMatches.length}) :
${JSON.stringify(compactMatches, null, 2)}
- Derniers coupons du joueur :
${JSON.stringify(userTickets, null, 2)}

RÈGLES STRICTES :
1. N'INVENTE JAMAIS aucun match, aucun score ni aucune cote absente du contexte ci-dessus.
2. Explique clairement les marchés (1N2, Double chance, Plus/Moins, BTTS, Système, Bet Builder, Cash Out, Mini-Jeux, Transferts jeu uniquement).
3. Ne donne jamais de garantie de gain.

Question du joueur : « ${q} »`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });

      const answer = String(response.text || '').trim();
      if (answer) {
        res.json({
          answer,
          reply: answer,
          model: 'INDUFUKUBET IA',
          poweredBy: 'IA Sportive Intégrée',
          liveCount: liveMatches.length,
          openCount: openMatches.length,
        });
        return;
      }
    } catch {
      // Fall through cleanly to integrated web lookup + verified assistant
    }
  }

  let answer = '';
  if (lower.includes('coupon') || lower.includes('ticket') || lower.includes('statut')) {
    if (userTickets.length === 0) {
      answer =
        'Vous n’avez aucun coupon récent. Sélectionnez une cote jaune sur un match ouvert pour constituer votre premier coupon Simple ou Combiné.';
    } else {
      const latest = userTickets[0];
      answer = `Votre dernier coupon (${String(latest.id)}) est au statut « ${String(latest.status)} » (mise ${Number(latest.stake_fcfa).toLocaleString('fr-FR')} FCFA, cote ${Number(latest.total_odds).toFixed(2)}). ${String(latest.settlement_detail || '')}`;
    }
  } else if (lower.includes('transfert') || lower.includes('retirer') || lower.includes('jeu uniquement')) {
    answer =
      'Les transferts entre joueurs créditent le solde « Jeu uniquement » du destinataire : cet argent sert exclusivement à miser sur les paris et mini-jeux (non retirable directement). Les gains générés deviennent retirables vers Mobile Money.';
  } else if (lower.includes('direct') || lower.includes('live') || lower.includes('match') || lower.includes('cherche') || lower.includes('vs')) {
    const sample = [...liveMatches.slice(0, 4), ...openMatches.slice(0, 4)];
    if (sample.length > 0 && !lower.includes('cherche')) {
      answer = `Rencontres actives sur la plateforme : ${sample
        .map(
          (m) =>
            `${m.homeTeam} vs ${m.awayTeam} (${m.competitionName} · ${m.status}${m.homeScore !== null ? ` ${m.homeScore}-${m.awayScore}` : ''})`
        )
        .join(' ; ')}.`;
    } else {
      const webRes = await searchMatchesOnlineKeyless({ query: q, limit: 4 });
      if (webRes.items.length > 0) {
        answer = `Résultats web trouvés (${webRes.sources.join(', ') || 'Sources publiques'}) : ${webRes.items
          .map(
            (w) =>
              `${w.homeTeam} vs ${w.awayTeam} (${w.competitionName}${w.odds ? ` · 1:${w.odds.homeOdd} N:${w.odds.drawOdd} 2:${w.odds.awayOdd}` : ''})`
          )
          .join(' ; ')}. Vous pouvez proposer un match depuis l’espace Sports ou contacter un administrateur.`;
      } else {
        answer =
          'Aucune rencontre active ou trouvée sur cette requête pour le moment. Vous pouvez proposer un match et vos cotes directement via « Proposer un match ».';
      }
    }
  } else if (lower.includes('cash') || lower.includes('builder') || lower.includes('système')) {
    answer =
      '• Bet Builder (MyMatch) : combinez plusieurs sélections d’un même match.\n• Pari Système : gagnez même si toutes les sélections ne passent pas (ex. 2/3).\n• Cash Out : encaissez votre coupon avant la fin des rencontres selon l’offre dynamique disponible.';
  } else {
    answer = `INDUFUKUBET suit actuellement ${liveMatches.length} match(s) en direct et ${openMatches.length} match(s) à venir. Je peux vous informer sur les cotes, vos coupons, les 15 mini-jeux, les transferts joueur-à-joueur ou rechercher un match en ligne (tapez par ex. « cherche Real Madrid »).`;
  }

  res.json({
    answer,
    reply: answer,
    model: 'IA Sportive Intégrée',
    poweredBy: 'Assistant INDUFUKUBET (Web & Base Vérifiée)',
    liveCount: liveMatches.length,
    openCount: openMatches.length,
  });
});

// ==========================================
// 2. CONTRÔLE AGENT IA SPORTIF & SANTÉ ADMIN
// ==========================================
aiRouter.get(
  '/admin/ai-agent/status',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  (_req, res) => {
    const config = getAiAgentConfig();
    const runs = listAiAgentRuns(25);
    const systemHealth = getSystemHealthReport();
    res.json({ config, runs, systemHealth });
  }
);

aiRouter.patch(
  '/admin/ai-agent/config',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const updated = updateAiAgentConfig(req.body ?? {});
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'AI_AGENT_CONFIG_UPDATED',
      targetType: 'ai_agent_config',
      targetId: '1',
      details: updated as unknown as Record<string, unknown>,
      ipAddress: req.ip,
    });
    res.json({
      config: updated,
      message: 'Configuration Agent IA Sportif enregistrée.',
    });
  }
);

aiRouter.post(
  '/admin/ai-agent/run',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    const { queryHint } = req.body ?? {};
    const result = await syncOfficialSportsFeeds({
      actorUserId: String(req.authUser!.id),
      triggerType: 'MANUAL',
    });

    let geminiResult = null;
    const cfg = getAiAgentConfig();
    if (cfg.useGeminiSearch && process.env.GEMINI_API_KEY?.trim()) {
      geminiResult = await searchAndSyncOfficialMatchesWithGemini({
        queryHint: typeof queryHint === 'string' ? queryHint : undefined,
        actorUserId: String(req.authUser!.id),
      });
    }

    const runs = listAiAgentRuns(25);
    res.json({
      ok: true,
      message: result.message || 'Synchronisation Agent IA Sportif terminée.',
      run: runs[0],
      result,
      geminiResult,
      runs,
      systemHealth: getSystemHealthReport(),
    });
  }
);

aiRouter.get(
  '/admin/system-health',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  (_req, res) => {
    res.json(getSystemHealthReport());
  }
);

aiRouter.post(
  '/admin/ai/diagnostic',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  async (_req: AuthedRequest, res) => {
    const health = getSystemHealthReport();
    const runs = listAiAgentRuns(10);
    const ai = getGeminiClient();

    if (ai) {
      try {
        const prompt = `Tu es l'ingénieur fiabilité IA d'INDUFUKUBET BET. Rédige un rapport exécutif synthétique en français (4 à 6 points maximum) basé EXCLUSIVEMENT sur ces métriques système réelles :
Santé globale : ${health.overallStatus}
Services : ${JSON.stringify(health.services)}
Métriques : ${JSON.stringify(health.metrics)}
Dernières exécutions Agent IA Sportif : ${JSON.stringify(runs.slice(0, 5))}

Indique :
1. L'état des flux sportifs et des cotes vérifiées.
2. Les alertes éventuelles (coupons EN_VERIFICATION, retraits/dépôts en attente, erreurs sources).
3. Les actions recommandées pour l'administrateur.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
        });
        const reportText = String(response.text || '').trim();
        if (reportText) {
          res.json({
            report: reportText,
            diagnostic: reportText,
            model: 'gemini-4-hydrogen',
            generatedAt: new Date().toISOString(),
            poweredBy: 'Gemini AI Diagnostic',
          });
          return;
        }
      } catch {
        // Fallback below
      }
    }

    const fallbackReport = [
      `• État général : ${health.overallStatus} (${health.metrics.totalMatches} matchs réels suivis, dont ${health.metrics.liveMatches} en direct).`,
      `• Cotes vérifiées : ${health.metrics.matchesWithVerifiedOdds} match(s) disposent de cotes publiées ou officielles.`,
      `• Coupons : ${health.metrics.openTickets} coupon(s) ouvert(s), ${health.metrics.pendingVerificationTickets} en attente de vérification manuelle.`,
      `• Finances : ${health.metrics.pendingDeposits} dépôt(s) et ${health.metrics.pendingWithdrawals} retrait(s) en attente de contrôle.`,
    ].join('\n');

    res.json({
      report: fallbackReport,
      diagnostic: fallbackReport,
      model: 'Diagnostic Système Local',
      generatedAt: new Date().toISOString(),
      poweredBy: 'Diagnostic Système Local',
    });
  }
);

// ==========================================
// 3. AIDE À LA COTATION IA POUR L'ADMIN (CREATION MATCH MANUEL)
// ==========================================
function buildCoherentOddsFromProbs(pHome: number, pDraw: number, pAway: number, margin = 1.06) {
  const sum = Math.max(0.01, pHome + pDraw + pAway);
  const nh = pHome / sum;
  const nd = pDraw / sum;
  const na = pAway / sum;
  const r2 = (v: number) => Math.max(1.03, Math.round(v * 100) / 100);

  const homeOdd = r2(1 / (nh * margin));
  const drawOdd = r2(1 / (nd * margin));
  const awayOdd = r2(1 / (na * margin));
  const dc1X = r2(1 / ((nh + nd) * margin));
  const dc12 = r2(1 / ((nh + na) * margin));
  const dcX2 = r2(1 / ((nd + na) * margin));

  // Intensité offensive estimée selon écart entre équipes
  const gap = Math.abs(nh - na);
  const over25Prob = Math.min(0.66, Math.max(0.42, 0.51 + gap * 0.14));
  const over15Prob = Math.min(0.84, over25Prob + 0.24);
  const bttsYesProb = Math.min(0.62, Math.max(0.38, 0.54 - gap * 0.18));

  return {
    homeOdd,
    drawOdd,
    awayOdd,
    dc1X,
    dc12,
    dcX2,
    over15: r2(1 / (over15Prob * margin)),
    under15: r2(1 / ((1 - over15Prob) * margin)),
    over25: r2(1 / (over25Prob * margin)),
    under25: r2(1 / ((1 - over25Prob) * margin)),
    bttsYes: r2(1 / (bttsYesProb * margin)),
    bttsNo: r2(1 / ((1 - bttsYesProb) * margin)),
    exact10: r2(6.5 + (1 - nh) * 5),
    exact21: r2(7.8 + (1 - nh) * 4),
    exact11: r2(5.9 + (0.3 - nd) * 4),
    exact00: r2(8.5 + over25Prob * 4),
    probabilities: {
      homePct: Math.round(nh * 100),
      drawPct: Math.round(nd * 100),
      awayPct: Math.round(na * 100),
      marginPct: Math.round((margin - 1) * 1000) / 10,
    },
  };
}

aiRouter.post(
  '/admin/ai/suggest-odds',
  requireAuth,
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    const homeTeam = String(req.body?.homeTeam || '').trim();
    const awayTeam = String(req.body?.awayTeam || '').trim();
    const competitionName = String(req.body?.competitionName || '').trim();
    const sportType = String(req.body?.sportType || 'FOOTBALL').trim();

    if (!homeTeam || !awayTeam) {
      res.status(400).json({ error: 'Renseignez les deux équipes pour suggérer des cotes.' });
      return;
    }

    const ai = getGeminiClient();
    if (ai) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Tu es un trader sportif senior. Estime les probabilités équilibrées avant-match (somme = 100) pour une rencontre manuelle : ${homeTeam} (domicile) vs ${awayTeam} (extérieur) dans « ${competitionName || sportType} » (${sportType}). Donne aussi une brève justification objective en français.`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                homePct: { type: Type.NUMBER },
                drawPct: { type: Type.NUMBER },
                awayPct: { type: Type.NUMBER },
                rationale: { type: Type.STRING },
              },
              required: ['homePct', 'drawPct', 'awayPct', 'rationale'],
            },
          },
        });
        const parsed = JSON.parse(String(response.text || '{}')) as {
          homePct?: number;
          drawPct?: number;
          awayPct?: number;
          rationale?: string;
        };
        const h = Number(parsed.homePct);
        const d = Number(parsed.drawPct);
        const a = Number(parsed.awayPct);
        if (h > 3 && d >= 0 && a > 3 && h + d + a > 50) {
          const calibrated = buildCoherentOddsFromProbs(h, Math.max(5, d), a);
          res.json({
            suggestion: {
              ...calibrated,
              rationale: String(parsed.rationale || 'Probabilités calibrées avec marge opérateur 6%.'),
            },
            poweredBy: 'Gemini Trader IA',
          });
          return;
        }
      } catch {
        // Fallback calibré déterministe ci-dessous
      }
    }

    // Fallback mathématique cohérent avec avantage domicile classique (~44% / 28% / 28%)
    const calibrated = buildCoherentOddsFromProbs(44, 28, 28);
    res.json({
      suggestion: {
        ...calibrated,
        rationale: `Cotation équilibrée générée pour ${homeTeam} vs ${awayTeam} (avantage domicile modéré, marge bookmaker ${calibrated.probabilities.marginPct}%). Modifiable avant publication.`,
      },
      poweredBy: 'Modèle Mathématique Poisson/Marge 6%',
    });
  }
);

// ==========================================
// 4. ASSISTANT DE PARIS & STATISTIQUES AVANT-MATCH IA
// ==========================================
aiRouter.get('/ai/match-analysis/:matchId', requireAuth, async (req: AuthedRequest, res) => {
  const matchId = String(req.params.matchId);
  const allMatches = listMatchesFromDb();
  const match = allMatches.find((m) => m.id === matchId);
  if (!match) {
    res.status(404).json({ error: 'Rencontre introuvable.' });
    return;
  }

  const finishedMatches = allMatches.filter(
    (m) =>
      m.id !== match.id &&
      (m.status === 'FINISHED' || m.status === 'SETTLED') &&
      m.homeScore !== null &&
      m.awayScore !== null
  );

  const summarizeTeamForm = (teamName: string) => {
    const key = teamName.toLowerCase();
    const played = finishedMatches
      .filter(
        (m) =>
          m.homeTeam.toLowerCase() === key || m.awayTeam.toLowerCase() === key
      )
      .slice(-5);
    if (played.length === 0) {
      return `${teamName} : aucun match terminé récent enregistré dans le suivi officiel.`;
    }
    let w = 0;
    let d = 0;
    let l = 0;
    for (const pm of played) {
      const isHome = pm.homeTeam.toLowerCase() === key;
      const gf = isHome ? Number(pm.homeScore) : Number(pm.awayScore);
      const ga = isHome ? Number(pm.awayScore) : Number(pm.homeScore);
      if (gf > ga) w += 1;
      else if (gf === ga) d += 1;
      else l += 1;
    }
    return `${teamName} (${played.length} derniers matchs suivis) : ${w}V · ${d}N · ${l}D.`;
  };

  const h2h = finishedMatches.filter(
    (m) =>
      (m.homeTeam.toLowerCase() === match.homeTeam.toLowerCase() &&
        m.awayTeam.toLowerCase() === match.awayTeam.toLowerCase()) ||
      (m.homeTeam.toLowerCase() === match.awayTeam.toLowerCase() &&
        m.awayTeam.toLowerCase() === match.homeTeam.toLowerCase())
  );

  const homeFormNote = summarizeTeamForm(match.homeTeam);
  const awayFormNote = summarizeTeamForm(match.awayTeam);
  const mainOdds = match.markets.filter((mk) => mk.category === 'MATCH_RESULT');
  const keyStats = [
    `Compétition : ${match.competitionName}`,
    `Mode de pilotage : ${match.controlMode === 'MANUAL' ? 'Manuel Admin' : 'Automatique'}`,
    h2h.length > 0
      ? `Confrontations directes répertoriées (${h2h.length}) : dernier score ${h2h[h2h.length - 1].homeTeam} ${h2h[h2h.length - 1].homeScore}-${h2h[h2h.length - 1].awayScore} ${h2h[h2h.length - 1].awayTeam}`
      : 'Aucune confrontation directe antérieure en historique local.',
    ...(mainOdds.length > 0
      ? [
          `Cotes 1N2 : ${mainOdds.map((o) => `${o.selectionLabel} (${o.odds})`).join(' · ')}`,
        ]
      : ['Cotes officielles en attente de publication.']),
  ];

  const ai = getGeminiClient();
  if (ai) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Rédige une analyse objective et concise (3 à 4 phrases maximum) en français pour ${match.homeTeam} vs ${match.awayTeam} (${match.competitionName}).
Données vérifiées :
- ${homeFormNote}
- ${awayFormNote}
- ${keyStats.join('\n- ')}
Règle : n'invente aucune blessure, aucun joueur absent ni aucun score qui n'est pas fourni ci-dessus.`,
      });
      const text = String(response.text || '').trim();
      if (text) {
        res.json({
          analysis: {
            matchId: match.id,
            matchLabel: `${match.homeTeam} vs ${match.awayTeam}`,
            summary: text,
            homeFormNote,
            awayFormNote,
            keyStats,
            disclaimer:
              'Analyse informative basée uniquement sur les données enregistrées. Aucune garantie de résultat.',
            poweredBy: 'Gemini IA Analyste',
          },
        });
        return;
      }
    } catch {
      // Fallback below
    }
  }

  res.json({
    analysis: {
      matchId: match.id,
      matchLabel: `${match.homeTeam} vs ${match.awayTeam}`,
      summary: `${match.homeTeam} affronte ${match.awayTeam} en ${match.competitionName}. ${homeFormNote} ${awayFormNote} Comparez les probabilités implicites des marchés ouverts avant de valider votre ticket.`,
      homeFormNote,
      awayFormNote,
      keyStats,
      disclaimer:
        'Analyse informative basée uniquement sur les données réelles en base. Pariez de façon responsable.',
      poweredBy: 'Moteur Statistique INDUFUKU',
    },
  });
});

// ==========================================
// 5. RECOMMANDATIONS PERSONNALISÉES DE COMBINÉS
// ==========================================
aiRouter.get('/ai/recommendations', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const userTickets = db
    .prepare(
      `SELECT selections_json FROM sports_tickets
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`
    )
    .all(userId) as Array<{ selections_json: string }>;

  const prefCounts = new Map<string, number>();
  for (const row of userTickets) {
    try {
      const sels = JSON.parse(String(row.selections_json || '[]')) as Array<{
        competitionName?: string;
      }>;
      for (const s of sels) {
        if (s.competitionName) {
          prefCounts.set(s.competitionName, (prefCounts.get(s.competitionName) ?? 0) + 1);
        }
      }
    } catch {
      // ignore
    }
  }

  const nowMs = Date.now();
  const candidates = listMatchesFromDb().filter(
    (m) =>
      !m.marketLocked &&
      (m.status === 'OPEN' || m.status === 'SCHEDULED') &&
      new Date(m.kickoffAt).getTime() > nowMs &&
      m.markets.length > 0
  );

  // Trier par affinité compétition joueur puis horaire
  const sorted = [...candidates].sort((a, b) => {
    const scoreA = prefCounts.get(a.competitionName) ?? 0;
    const scoreB = prefCounts.get(b.competitionName) ?? 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return new Date(a.kickoffAt).getTime() - new Date(b.kickoffAt).getTime();
  });

  const recommendations = [];

  if (sorted.length >= 2) {
    const safePicks = sorted
      .slice(0, 3)
      .map((m) => {
        const dcOrResult = m.markets
          .filter((mk) => mk.category === 'DOUBLE_CHANCE' || mk.category === 'MATCH_RESULT')
          .sort((a, b) => a.odds - b.odds)[0];
        return dcOrResult ?? m.markets[0];
      })
      .filter(Boolean);

    if (safePicks.length >= 2) {
      const combinedOdds =
        Math.round(safePicks.reduce((acc, p) => acc * p.odds, 1) * 100) / 100;
      const topLeague = Array.from(prefCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      recommendations.push({
        title: topLeague
          ? `Combiné Personnalisé · ${topLeague}`
          : 'Combiné Prudence Multi-Matchs',
        rationale: topLeague
          ? `Sélections issues de vos championnats favoris (${topLeague} & matchs ouverts du jour) avec cotes modérées.`
          : 'Sélections réelles à probabilités implicites élevées sur les prochains coups d’envoi.',
        combinedOdds,
        selections: safePicks,
      });
    }
  }

  if (sorted.length >= 3) {
    const valuePicks = sorted
      .slice(0, 4)
      .map((m) => {
        const goalsOrResult =
          m.markets.find((mk) => mk.category === 'GOALS' && mk.odds >= 1.45 && mk.odds <= 2.3) ??
          m.markets.find((mk) => mk.category === 'MATCH_RESULT' && mk.odds >= 1.5 && mk.odds <= 2.8) ??
          m.markets[0];
        return goalsOrResult;
      })
      .filter(Boolean);

    if (valuePicks.length >= 2) {
      const combinedOdds =
        Math.round(valuePicks.reduce((acc, p) => acc * p.odds, 1) * 100) / 100;
      recommendations.push({
        title: 'Combiné Équilibré du Jour (Boost Combi)',
        rationale:
          'Ticket multi-rencontres éligible au MultiMax Boost (+5% dès 3 matchs) sur affiches officielles.',
        combinedOdds,
        selections: valuePicks,
      });
    }
  }

  res.json({ recommendations });
});

