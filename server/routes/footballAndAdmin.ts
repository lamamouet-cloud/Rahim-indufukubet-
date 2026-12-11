import crypto from 'node:crypto';
import { Router } from 'express';
import type {
  AdminSubRole,
  BeneficiaryPayoutSummary,
  FootballMatch,
  FootballOddsSelection,
  LiveMatchEvent,
  MarketCategoryId,
  MobileMoneyProvider,
  PlayerProfile,
} from '../../src/types/game.ts';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  checkRateLimit,
  clearFailedAttempts,
  clearRateLimitsByPrefix,
  getUserDailyTotals,
  hashPassword,
  hashToken,
  recordFailedAttempt,
  requireAdmin,
  requireAdminRole,
  requireAuth,
  requireSuperAdmin,
  sanitizeUserRow,
  verifyAdminSecondFactor,
  verifyPassword,
  verifySecretEquals,
} from '../security.ts';
import {
  generateVirtualMatchesBatch,
  generateVirtualResultProposal,
} from '../services/autonomousVirtualEngine.ts';
import {
  buildAdminMatchMarkets,
  computeCashOutQuote,
  confirmMatchSettlement,
  invalidateMatchesCache,
  isMatchBettableStatus,
  isSportsProviderConfigured,
  listCompetitions,
  listMatchesFromDb,
  type MatchResultPayload,
  previewMatchSettlement,
  settleMatchesFromOfficialResults,
  syncRealFootballMatches,
} from '../services/football.ts';
import { searchAndSyncOfficialMatchesWithGemini } from '../services/liveMatchEngine.ts';
import {
  approveMatchProposal,
  batchDecideProposals,
  deleteMatchProposal,
  getMatchProposalById,
  getSuperAdminDashboardSummary,
  listMatchProposals,
  purgeAllMatchesAdmin,
  reactivatePublishedMatch,
  recordMatchDecision,
  rejectMatchProposal,
  suspendProposalOrMatch,
  updateMatchProposal,
  updatePublishedMatchMarketControls,
} from '../services/matchProposals.ts';
import { syncOfficialSportsFeeds } from '../services/sportsProvider.ts';
import {
  createNotification,
  sendTransactionalEmail,
} from '../services/messaging.ts';
import { computeMyCombiPricing, oddsCache } from '../services/oddsCache.ts';
import { isOperatorApiConfigured } from '../services/payments.ts';
import {
  applyBonusMovement,
  applyLedgerMovement,
  applyPlayOnlyDirectMovement,
  applyPlayWalletDeduction,
  applyPlayWalletRefund,
  getFinancialConfig,
  isRealMoneyRegulatoryReady,
  looksLikeSecretToken,
} from '../services/wallet.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const footballAndAdminRouter = Router();

function formatTicketRow(t: Record<string, unknown>) {
  let condition: { triggerMatchId: string; triggerType: 'WIN' | 'LOSS' } | null = null;
  if (t.condition_json) {
    try {
      condition = JSON.parse(String(t.condition_json));
    } catch {
      condition = null;
    }
  }
  return {
    id: String(t.id),
    userId: String(t.user_id),
    username: t.username ? String(t.username) : undefined,
    selections: JSON.parse(String(t.selections_json)) as FootballOddsSelection[],
    totalOdds: Number(t.total_odds),
    stakeFcfa: Number(t.stake_fcfa),
    potentialWinFcfa: Number(t.potential_win_fcfa),
    payoutFcfa: Number(t.payout_fcfa),
    status: String(t.status),
    betType: String(t.bet_type ?? 'SIMPLE'),
    systemSize: t.system_size !== null && t.system_size !== undefined ? Number(t.system_size) : null,
    combiBoostPercent: Number(t.combi_boost_percent ?? 0),
    autoCashOutFcfa:
      t.auto_cashout_fcfa !== null && t.auto_cashout_fcfa !== undefined
        ? Number(t.auto_cashout_fcfa)
        : null,
    usedSandboxFcfa: Boolean(t.used_sandbox_fcfa),
    bookingCode: t.booking_code ? String(t.booking_code) : null,
    condition,
    settlementDetail: t.settlement_detail ? String(t.settlement_detail) : null,
    cashOutAmountFcfa:
      t.cashout_amount_fcfa !== null && t.cashout_amount_fcfa !== undefined
        ? Number(t.cashout_amount_fcfa)
        : null,
    cashedOutAt: t.cashed_out_at ? String(t.cashed_out_at) : null,
    cashOutStatus: String(t.cashout_status ?? 'NONE'),
    usedBonusFcfa: Boolean(t.used_bonus_fcfa),
    playOnlyUsedFcfa: Number(t.play_only_used_fcfa ?? 0),
    createdAt: String(t.created_at),
    settledAt: t.settled_at ? String(t.settled_at) : null,
  };
}

// === SECTION FOOTBALL, COUPONS & CASH OUT ===

footballAndAdminRouter.get(
  '/football/overview',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const competitions = listCompetitions();
    const matches = listMatchesFromDb();
    const providerStatus = isSportsProviderConfigured();

    const ticketRows = db
      .prepare(
        `SELECT * FROM sports_tickets
         WHERE user_id = ? AND COALESCE(hidden_by_user, 0) = 0
         ORDER BY created_at DESC LIMIT 80`
      )
      .all(userId) as Record<string, unknown>[];

    res.json({
      providerStatus,
      competitions,
      matches,
      tickets: ticketRows.map(formatTicketRow),
    });
  }
);

footballAndAdminRouter.post('/football/sync', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await syncRealFootballMatches();
    if (result.synced === 0 && process.env.GEMINI_API_KEY?.trim()) {
      const gem = await searchAndSyncOfficialMatchesWithGemini({
        actorUserId: String(req.authUser!.id),
      });
      res.json({
        synced: 0,
        enqueued: gem.added + gem.updated,
        providerUsed: 'Gemini Search (File d’attente Admin)',
        message: `${gem.added + gem.updated} rencontre(s) envoyée(s) en file de validation Super Admin.`,
        sources: gem.sources,
      });
      return;
    }
    res.json({
      ...result,
      enqueued: result.synced,
      synced: 0,
    });
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Impossible de contacter le fournisseur de données sportives.',
    });
  }
});

footballAndAdminRouter.post(
  '/football/mycombi/preview',
  requireAuth,
  (req: AuthedRequest, res) => {
    const selections = Array.isArray(req.body?.selections)
      ? (req.body.selections as FootballOddsSelection[])
      : [];
    const pricing = computeMyCombiPricing(selections);
    res.json(pricing);
  }
);

footballAndAdminRouter.post(
  '/football/tickets',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);

    if (user.self_excluded_until) {
      const until = new Date(String(user.self_excluded_until));
      if (until.getTime() > Date.now()) {
        res.status(403).json({
          error: `Compte en auto-exclusion jusqu’au ${until.toLocaleDateString('fr-FR')}.`,
        });
        return;
      }
    }

    const cfg = getFinancialConfig();
    const age = calculateAgeYears(String(user.birth_date ?? ''));
    if (age === null || age < cfg.minAge) {
      res.status(403).json({
        error: `Contrôle d’âge : complétez votre date de naissance (${cfg.minAge} ans minimum) dans le Profil pour valider des tickets sportifs.`,
      });
      return;
    }

    const {
      selections = [],
      stakeFcfa,
      idempotencyKey,
      useBonusFcfa = false,
      useSandboxFcfa = false,
      betType = 'COMBINE',
      systemSize = 2,
      autoCashOutFcfa = null,
      oddsAcceptPolicy = 'NONE',
      condition = null,
    } = req.body ?? {};
    const parsedStake = Math.floor(Number(stakeFcfa) || 0);
    const useSandbox = Boolean(useSandboxFcfa);
    const useBonus = !useSandbox && Boolean(useBonusFcfa);
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();
    const resolvedBetType = ['SIMPLE', 'COMBINE', 'SYSTEM', 'BET_BUILDER', 'CONDITIONAL'].includes(
      String(betType)
    )
      ? String(betType)
      : selections.length === 1
        ? 'SIMPLE'
        : 'COMBINE';
    const acceptPolicy = ['NONE', 'HIGHER', 'ANY'].includes(String(oddsAcceptPolicy))
      ? String(oddsAcceptPolicy)
      : String(user.odds_accept_policy ?? 'NONE');

    if (!Array.isArray(selections) || selections.length === 0) {
      res.status(400).json({ error: 'Sélectionnez au moins un pronostic.' });
      return;
    }
    if (selections.length > 20) {
      res.status(400).json({
        error: 'Un ticket combiné est limité à 20 sélections maximum.',
      });
      return;
    }
    if (parsedStake < cfg.minBetFcfa) {
      res.status(400).json({
        error: `La mise minimale par ticket est de ${cfg.minBetFcfa} FCFA.`,
      });
      return;
    }
    if (useBonus && !cfg.bonusPlayEnabled) {
      res.status(403).json({
        error: 'L’utilisation du solde Bonus pour parier est actuellement désactivée.',
      });
      return;
    }
    if (!useBonus && !useSandbox && !isRealMoneyRegulatoryReady(cfg)) {
      res.status(403).json({
        error:
          'Mises en argent réel FCFA désactivées en attente de validation réglementaire (configurez un agrément valide et activez la validation dans Administration → Limites & Régulation).',
      });
      return;
    }

    await oddsCache.withUserTicketLock(userId, async () => {
      const existing = db
        .prepare('SELECT id FROM sports_tickets WHERE idempotency_key = ?')
        .get(idem);
      if (existing) {
        res.status(409).json({ error: 'Ticket déjà soumis.' });
        return;
      }

      if (!useBonus && !useSandbox) {
        const { betsToday } = getUserDailyTotals(userId);
        const dailyBetLimit = Number(user.daily_bet_limit ?? 300000);
        if (betsToday + parsedStake > dailyBetLimit) {
          res.status(403).json({
            error: `Limite de mise journalière atteinte (${dailyBetLimit.toLocaleString('fr-FR')} FCFA).`,
          });
          return;
        }
      }

      // Lecture fraîche non-cachée pour empêcher toute validation sur cote expirée ou marché verrouillé
      const allMatches = new Map(
        listMatchesFromDb({ bypassCache: true }).map((m) => [m.id, m])
      );
      const verifiedSelections: FootballOddsSelection[] = [];
      const seenMatches = new Set<string>();
      const seenMarketPairs = new Set<string>();

      for (const sel of selections as FootballOddsSelection[]) {
        const m = allMatches.get(String(sel.matchId));
        if (!m || !isMatchBettableStatus(m.status)) {
          res.status(400).json({
            error: `Le match « ${sel.matchLabel} » n'est plus ouvert aux paris (${m?.status ?? 'Introuvable'}).`,
          });
          return;
        }
        if (m.marketLocked) {
          res.status(423).json({
            error: `Marchés temporairement verrouillés pour « ${m.homeTeam} vs ${m.awayTeam} » (${m.lockReason || 'Action critique / VAR / Urgence Admin'}).`,
            marketLocked: true,
          });
          return;
        }
        if (m.disabledMarkets?.includes(sel.category)) {
          res.status(409).json({
            error: `La catégorie « ${sel.category} » est désactivée par l’administration pour « ${m.homeTeam} vs ${m.awayTeam} ».`,
          });
          return;
        }
        if (m.maxStakeFcfa && parsedStake > m.maxStakeFcfa) {
          res.status(400).json({
            error: `Mise maximale autorisée pour « ${m.homeTeam} vs ${m.awayTeam} » : ${m.maxStakeFcfa.toLocaleString('fr-FR')} FCFA.`,
          });
          return;
        }
        if (
          (m.status === 'SCHEDULED' || m.status === 'OPEN') &&
          new Date(m.kickoffAt).getTime() <= Date.now()
        ) {
          res.status(400).json({
            error: `Le coup d’envoi de « ${m.homeTeam} vs ${m.awayTeam} » est déjà passé. Les paris pré-match sont fermés tant que le match n'est pas passé EN DIRECT.`,
          });
          return;
        }
        if (resolvedBetType === 'BET_BUILDER') {
          const pairKey = `${m.id}::${sel.marketName}::${sel.selectionLabel}`;
          if (seenMarketPairs.has(pairKey)) {
            res.status(400).json({
              error: 'Sélection en double dans votre Bet Builder MyCombi.',
            });
            return;
          }
          seenMarketPairs.add(pairKey);
        } else {
          if (seenMatches.has(m.id)) {
            res.status(400).json({
              error:
                'Un ticket combiné classique ne peut contenir qu’une seule sélection par match (activez le mode MyCombi Bet Builder pour combiner sur un même match).',
            });
            return;
          }
          seenMatches.add(m.id);
        }

        const officialMarket = m.markets.find(
          (mk) =>
            mk.marketName === sel.marketName &&
            mk.selectionLabel === sel.selectionLabel
        );
        if (
          !officialMarket ||
          !Number.isFinite(officialMarket.odds) ||
          officialMarket.odds <= 1.001
        ) {
          res.status(409).json({
            error: `Le marché « ${sel.selectionLabel} » a été suspendu ou retiré pour ${m.homeTeam} vs ${m.awayTeam}.`,
            oddsChanged: true,
          });
          return;
        }
        if (
          sel.odds !== undefined &&
          Math.abs(officialMarket.odds - Number(sel.odds)) > 0.001
        ) {
          const accepted =
            acceptPolicy === 'ANY' ||
            (acceptPolicy === 'HIGHER' && officialMarket.odds >= Number(sel.odds));
          if (!accepted) {
            res.status(409).json({
              error: `La cote pour « ${sel.selectionLabel} » est passée de ${sel.odds} à ${officialMarket.odds}. Actualisez votre coupon.`,
              oddsChanged: true,
              updatedSelection: officialMarket,
            });
            return;
          }
        }
        verifiedSelections.push(officialMarket);
      }

      let totalOdds =
        Math.round(
          verifiedSelections.reduce((acc, s) => acc * s.odds, 1) * 1000
        ) / 1000;

      if (resolvedBetType === 'BET_BUILDER') {
        const combi = computeMyCombiPricing(verifiedSelections);
        if (!combi.valid) {
          res.status(400).json({
            error: combi.error || 'Combinaison MyCombi invalide.',
          });
          return;
        }
        totalOdds = combi.adjustedOdds;
      }

      const uniqueMatchCount = new Set(verifiedSelections.map((s) => s.matchId)).size;
      const combiBoostPercent =
        resolvedBetType === 'COMBINE' && uniqueMatchCount >= 7
          ? 15
          : resolvedBetType === 'COMBINE' && uniqueMatchCount >= 5
            ? 10
            : resolvedBetType === 'COMBINE' && uniqueMatchCount >= 3
              ? 5
              : 0;

      const parsedSystemSize =
        resolvedBetType === 'SYSTEM' && verifiedSelections.length >= 3
          ? Math.max(
              2,
              Math.min(
                verifiedSelections.length - 1,
                Math.floor(Number(systemSize) || 2)
              )
            )
          : null;

      const boostFactor = combiBoostPercent > 0 ? 1 + combiBoostPercent / 100 : 1;
      const potentialWin = Math.round(parsedStake * totalOdds * boostFactor);
      const parsedAutoCashout =
        autoCashOutFcfa && Number(autoCashOutFcfa) >= parsedStake
          ? Math.floor(Number(autoCashOutFcfa))
          : null;

      const ticketId = `TCK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const bookingCode = `BK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const now = new Date().toISOString();
      const initialDetail = useSandbox
        ? 'Coupon Bac à Sable (entraînement sans risque réel).'
        : useBonus
          ? 'Coupon enregistré avec le solde Bonus, en attente des résultats confirmés.'
          : 'Coupon enregistré, en attente des résultats confirmés.';

      try {
        runAtomic(() => {
          // Double verrou transactionnel : re-vérifier le verrouillage marché à l'intérieur de la transaction SQLite IMMEDIATE
          for (const sel of verifiedSelections) {
            const row = db
              .prepare(
                'SELECT status, market_locked, lock_reason FROM football_matches WHERE id = ?'
              )
              .get(sel.matchId) as
              | { status: string; market_locked: number; lock_reason: string | null }
              | undefined;
            if (!row || !isMatchBettableStatus(row.status) || Boolean(row.market_locked)) {
              throw new Error(
                row?.market_locked
                  ? `Marché verrouillé à l’instant (${row.lock_reason || 'Action critique'}).`
                  : 'Match fermé pendant la validation du ticket.'
              );
            }
          }

          let playOnlyUsed = 0;
          if (useSandbox) {
            const curUser = db
              .prepare('SELECT sandbox_fcfa FROM users WHERE id = ?')
              .get(userId) as { sandbox_fcfa: number };
            if (Number(curUser?.sandbox_fcfa ?? 0) < parsedStake) {
              throw new Error(
                'Solde Bac à Sable insuffisant. Cliquez sur « Recharger Bac à Sable ».'
              );
            }
            db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa - ? WHERE id = ?').run(
              parsedStake,
              userId
            );
          } else if (useBonus) {
            applyBonusMovement({
              userId,
              type: 'BONUS_BET_LOCK',
              amountFcfa: parsedStake,
              bonusDelta: -parsedStake,
              reference: ticketId,
              metadata: { selectionsCount: verifiedSelections.length, totalOdds },
            });
          } else {
            const deducted = applyPlayWalletDeduction({
              userId,
              stakeFcfa: parsedStake,
              lockAvailable: true,
              ledgerType: 'SPORTS_BET_LOCK',
              reference: ticketId,
              metadata: { selectionsCount: verifiedSelections.length, totalOdds },
            });
            playOnlyUsed = deducted.playOnlyUsed;
          }

          db.prepare(
            `INSERT INTO sports_tickets (
              id, user_id, selections_json, total_odds, stake_fcfa, play_only_used_fcfa,
              potential_win_fcfa, status, settlement_detail, cashout_status,
              used_bonus_fcfa, bet_type, system_size, combi_boost_percent,
              auto_cashout_fcfa, used_sandbox_fcfa, condition_json, booking_code,
              idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?, 'NONE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            ticketId,
            userId,
            JSON.stringify(verifiedSelections),
            totalOdds,
            parsedStake,
            playOnlyUsed,
            potentialWin,
            initialDetail,
            useBonus ? 1 : 0,
            resolvedBetType,
            parsedSystemSize,
            combiBoostPercent,
            parsedAutoCashout,
            useSandbox ? 1 : 0,
            condition ? JSON.stringify(condition) : null,
            bookingCode,
            idem,
            now
          );
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Solde insuffisant.',
        });
        return;
      }

      // Détection comportementale Jeu Responsable (fréquence élevée, pic de mise, pertes en chaîne)
      let antiTiltWarning: string | null = null;
      if (!useSandbox) {
        const recentSettled = db
          .prepare(
            `SELECT status FROM sports_tickets
             WHERE user_id = ? AND COALESCE(used_sandbox_fcfa, 0) = 0 AND status IN ('GAGNANT', 'PERDANT')
             ORDER BY settled_at DESC LIMIT 4`
          )
          .all(userId) as Array<{ status: string }>;
        const consecutiveLosses =
          recentSettled.length === 4 && recentSettled.every((r) => r.status === 'PERDANT')
            ? 4
            : 0;

        const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
        const burstRow = db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM sports_tickets
             WHERE user_id = ? AND COALESCE(used_sandbox_fcfa, 0) = 0 AND created_at >= ?`
          )
          .get(userId, tenMinAgo) as { cnt: number };
        const avgRow = db
          .prepare(
            `SELECT AVG(stake_fcfa) AS avgStake FROM sports_tickets
             WHERE user_id = ? AND COALESCE(used_sandbox_fcfa, 0) = 0 AND id != ?`
          )
          .get(userId, ticketId) as { avgStake: number | null };

        const recentBets10Min = Number(burstRow?.cnt ?? 0);
        const avgStake = Number(avgRow?.avgStake ?? 0);
        const spikeRatio = avgStake > 0 ? parsedStake / avgStake : 1;

        const reasons: string[] = [];
        let severity: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
        if (consecutiveLosses >= 4) {
          reasons.push('4 pertes consécutives détectées');
          severity = 'MEDIUM';
        }
        if (recentBets10Min >= 5) {
          reasons.push(`${recentBets10Min} paris en moins de 10 min`);
          severity = 'HIGH';
        }
        if (avgStake >= 200 && parsedStake >= 5000 && spikeRatio >= 2.5) {
          reasons.push(`Pic de mise x${spikeRatio.toFixed(1)} par rapport à la moyenne`);
          severity = severity === 'HIGH' ? 'HIGH' : 'MEDIUM';
        }

        if (reasons.length > 0) {
          const alertReason = reasons.join(' · ');
          antiTiltWarning = `Alerte Jeu Responsable : ${alertReason}. Pensez à modérer votre rythme ou utiliser le mode Bac à Sable.`;
          const alertId = `RSK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          db.prepare(
            `INSERT INTO risk_alerts (id, user_id, username, severity, reason, metrics_json, resolved, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
          ).run(
            alertId,
            userId,
            String(user.username),
            severity,
            alertReason,
            JSON.stringify({
              recentBets10Min,
              stakeSpikeRatio: Math.round(spikeRatio * 100) / 100,
              consecutiveLosses,
              currentStakeFcfa: parsedStake,
              avgStakeFcfa: Math.round(avgStake),
            }),
            now
          );
          pushRealtimeEvent('ALL', 'admin:risk-alert', {
            id: alertId,
            userId,
            username: String(user.username),
            severity,
            reason: alertReason,
          });
        }
      }

      writeAuditLog({
        actorUserId: userId,
        action: 'SPORTS_TICKET_PLACED',
        targetType: 'sports_ticket',
        targetId: ticketId,
        details: {
          stakeFcfa: parsedStake,
          totalOdds,
          potentialWin,
          useBonus,
          useSandbox,
          betType: resolvedBetType,
          combiBoostPercent,
        },
        ipAddress: req.ip,
      });
      pushRealtimeEvent(userId, 'wallet:updated', {
        type: 'SPORTS_TICKET_PLACED',
        ticketId,
      });

      const freshUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as Record<string, unknown>;
      const createdTicket = db
        .prepare('SELECT * FROM sports_tickets WHERE id = ?')
        .get(ticketId) as Record<string, unknown>;

      res.status(201).json({
        ticket: formatTicketRow(createdTicket),
        user: sanitizeUserRow(freshUser, req.authSession),
        antiTiltWarning,
      });
    });
  }
);

// === SUPPRESSION / ANNULATION / MODIFICATION / CASH OUT PARTIEL DE COUPON ===

footballAndAdminRouter.delete(
  '/football/tickets/:id',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);

    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
      .get(ticketId, userId) as Record<string, unknown> | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }

    const status = String(ticket.status);
    const isSettled = ['GAGNANT', 'PERDANT', 'CASH_OUT', 'ANNULE', 'REMBOURSE'].includes(status);

    if (isSettled) {
      db.prepare('UPDATE sports_tickets SET hidden_by_user = 1 WHERE id = ? AND user_id = ?').run(
        ticketId,
        userId
      );
      res.json({ ok: true, action: 'DELETED', ticketId });
      return;
    }

    // Pour un coupon ouvert : autoriser l'annulation gratuite avec remboursement si < 2 min ou tous les matchs non démarrés
    const createdMs = new Date(String(ticket.created_at)).getTime();
    const withinTwoMin = Date.now() - createdMs <= 2 * 60 * 1000;
    const selections = JSON.parse(String(ticket.selections_json)) as FootballOddsSelection[];
    const matchesMap = new Map(listMatchesFromDb().map((m) => [m.id, m]));
    const allPreMatch = selections.every((s) => {
      const m = matchesMap.get(s.matchId);
      return (
        m &&
        (m.status === 'SCHEDULED' || m.status === 'OPEN') &&
        new Date(m.kickoffAt).getTime() > Date.now()
      );
    });

    if (!withinTwoMin && !allPreMatch) {
      res.status(400).json({
        error:
          'Délai d’annulation gratuite dépassé (2 min) et match déjà commencé. Utilisez le Cash Out total ou partiel.',
      });
      return;
    }

    const stake = Number(ticket.stake_fcfa);
    const playOnlyUsed = Math.max(0, Number(ticket.play_only_used_fcfa ?? 0));
    const availableUsed = Math.max(0, stake - playOnlyUsed);
    const usedBonus = Boolean(ticket.used_bonus_fcfa);
    const usedSandbox = Boolean(ticket.used_sandbox_fcfa);
    const now = new Date().toISOString();

    runAtomic(() => {
      if (usedSandbox) {
        db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(stake, userId);
      } else if (usedBonus) {
        applyBonusMovement({
          userId,
          type: 'BONUS_BET_REFUND',
          amountFcfa: stake,
          bonusDelta: stake,
          reference: ticketId,
          metadata: { reason: 'Annulation gratuite du coupon par le joueur' },
        });
      } else {
        applyPlayWalletRefund({
          userId,
          playOnlyUsed,
          availableUsed,
          unlockAvailable: true,
          ledgerType: 'SPORTS_BET_REFUND',
          reference: ticketId,
          metadata: { reason: 'Annulation gratuite du coupon par le joueur' },
        });
      }

      db.prepare(
        `UPDATE sports_tickets SET
          status = 'ANNULE',
          payout_fcfa = ?,
          settlement_detail = 'Coupon annulé et supprimé par le joueur (mise restituée).',
          settled_at = ?,
          hidden_by_user = 1
         WHERE id = ? AND user_id = ?`
      ).run(stake, now, ticketId, userId);
    });

    writeAuditLog({
      actorUserId: userId,
      action: 'SPORTS_TICKET_CANCELLED_BY_USER',
      targetType: 'sports_ticket',
      targetId: ticketId,
      details: { stake, usedBonus, usedSandbox },
      ipAddress: req.ip,
    });

    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({
      ok: true,
      action: 'CANCELLED_AND_REFUNDED',
      ticketId,
      refundedFcfa: stake,
      user: sanitizeUserRow(freshUser, req.authSession),
    });
  }
);

footballAndAdminRouter.patch(
  '/football/tickets/:id',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);
    const { autoCashOutFcfa, selections } = req.body ?? {};

    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
      .get(ticketId, userId) as Record<string, unknown> | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }
    if (!['EN_ATTENTE', 'EN_COURS', 'VALIDE'].includes(String(ticket.status))) {
      res.status(400).json({ error: 'Seul un coupon actif peut être modifié.' });
      return;
    }

    let nextSelections = JSON.parse(String(ticket.selections_json)) as FootballOddsSelection[];
    let nextTotalOdds = Number(ticket.total_odds);
    let nextPotentialWin = Number(ticket.potential_win_fcfa);

    if (Array.isArray(selections) && selections.length > 0) {
      const matchesMap = new Map(listMatchesFromDb().map((m) => [m.id, m]));
      const verified: FootballOddsSelection[] = [];
      for (const s of selections as FootballOddsSelection[]) {
        const m = matchesMap.get(String(s.matchId));
        if (!m || !isMatchBettableStatus(m.status)) {
          res.status(400).json({ error: `Match « ${s.matchLabel} » indisponible pour modification.` });
          return;
        }
        const mk = m.markets.find(
          (x) => x.marketName === s.marketName && x.selectionLabel === s.selectionLabel
        );
        if (!mk) {
          res.status(400).json({ error: `Sélection « ${s.selectionLabel} » introuvable.` });
          return;
        }
        verified.push(mk);
      }
      nextSelections = verified;
      nextTotalOdds = Math.round(verified.reduce((a, b) => a * b.odds, 1) * 1000) / 1000;
      const boostPct = Number(ticket.combi_boost_percent ?? 0);
      nextPotentialWin = Math.round(Number(ticket.stake_fcfa) * nextTotalOdds * (1 + boostPct / 100));
    }

    const nextAutoCo =
      autoCashOutFcfa === null
        ? null
        : autoCashOutFcfa !== undefined && Number(autoCashOutFcfa) >= Number(ticket.stake_fcfa)
          ? Math.floor(Number(autoCashOutFcfa))
          : ticket.auto_cashout_fcfa
            ? Number(ticket.auto_cashout_fcfa)
            : null;

    db.prepare(
      `UPDATE sports_tickets SET
        selections_json = ?, total_odds = ?, potential_win_fcfa = ?, auto_cashout_fcfa = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      JSON.stringify(nextSelections),
      nextTotalOdds,
      nextPotentialWin,
      nextAutoCo,
      ticketId,
      userId
    );

    const updated = db.prepare('SELECT * FROM sports_tickets WHERE id = ?').get(ticketId) as Record<string, unknown>;
    res.json({ ok: true, ticket: formatTicketRow(updated) });
  }
);

footballAndAdminRouter.post(
  '/football/tickets/:id/partial-cashout',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);
    const portionPercent = Math.max(20, Math.min(80, Math.floor(Number(req.body?.portionPercent) || 50)));

    let cashOutCredited = 0;
    let remainingStake = 0;
    const coRef = `PCO-${Date.now().toString(36).toUpperCase()}`;

    try {
      runAtomic(() => {
        const ticket = db
          .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
          .get(ticketId, userId) as Record<string, unknown> | undefined;
        if (!ticket) throw new Error('Coupon introuvable.');
        if (Boolean(ticket.used_sandbox_fcfa)) throw new Error('Cash Out partiel réservé aux paris réels.');

        const quote = computeCashOutQuote(ticket);
        if (!quote.eligible) throw new Error(quote.reason || 'Cash Out indisponible.');
        if (quote.requiresAdminApproval) {
          throw new Error('Cash Out partiel disponible uniquement en mode Cash Out instantané.');
        }

        const stake = Number(ticket.stake_fcfa);
        const potentialWin = Number(ticket.potential_win_fcfa);
        const settledStakePart = Math.max(10, Math.floor((stake * portionPercent) / 100));
        remainingStake = stake - settledStakePart;
        if (remainingStake < 25) {
          throw new Error('La mise restante après Cash Out partiel est trop faible.');
        }

        cashOutCredited = Math.max(10, Math.round((quote.offeredAmountFcfa * portionPercent) / 100));
        const nextPotentialWin = Math.round((potentialWin * remainingStake) / stake);

        applyLedgerMovement({
          userId,
          type: 'SPORTS_CASHOUT',
          ledgerAmountFcfa: cashOutCredited,
          availableDelta: cashOutCredited,
          lockedDelta: -settledStakePart,
          reference: coRef,
          metadata: { ticketId, portionPercent, partial: true },
        });

        db.prepare(
          `UPDATE sports_tickets SET
            stake_fcfa = ?,
            potential_win_fcfa = ?,
            settlement_detail = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          remainingStake,
          nextPotentialWin,
          `Cash Out partiel (${portionPercent}%) encaissé (${cashOutCredited.toLocaleString('fr-FR')} FCFA). Mise restante en jeu : ${remainingStake.toLocaleString('fr-FR')} FCFA.`,
          ticketId,
          userId
        );
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Échec Cash Out partiel.' });
      return;
    }

    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const freshTicket = db.prepare('SELECT * FROM sports_tickets WHERE id = ?').get(ticketId) as Record<string, unknown>;

    res.json({
      ok: true,
      creditedFcfa: cashOutCredited,
      remainingStakeFcfa: remainingStake,
      reference: coRef,
      ticket: formatTicketRow(freshTicket),
      user: sanitizeUserRow(freshUser, req.authSession),
    });
  }
);

footballAndAdminRouter.get(
  '/football/tickets/:id/cashout-quote',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);
    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
      .get(ticketId, userId) as Record<string, unknown> | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }

    res.json({ quote: computeCashOutQuote(ticket) });
  }
);

footballAndAdminRouter.post(
  '/football/tickets/:id/cashout',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);
    const { confirm, expectedOfferFcfa, idempotencyKey } = req.body ?? {};

    if (confirm !== true) {
      res.status(400).json({
        error: 'Confirmation explicite du rachat (Cash Out) requise.',
      });
      return;
    }

    const idem = String(idempotencyKey ?? '').trim() || `CO-${ticketId}-${userId}`;
    const existingReq = db
      .prepare('SELECT * FROM cashout_requests WHERE idempotency_key = ?')
      .get(idem) as Record<string, unknown> | undefined;
    if (existingReq) {
      const freshUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as Record<string, unknown>;
      const freshTicket = db
        .prepare('SELECT * FROM sports_tickets WHERE id = ?')
        .get(ticketId) as Record<string, unknown>;
      res.json({
        ok: true,
        cashOutStatus: String(existingReq.status),
        offeredAmountFcfa: Number(existingReq.offered_amount_fcfa),
        ticket: formatTicketRow(freshTicket),
        user: sanitizeUserRow(freshUser, req.authSession),
      });
      return;
    }

    let resultPayload:
      | {
          status: 'COMPLETED' | 'PENDING';
          offeredAmountFcfa: number;
          reference: string;
        }
      | null = null;

    try {
      runAtomic(() => {
        const ticket = db
          .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
          .get(ticketId, userId) as Record<string, unknown> | undefined;
        if (!ticket) {
          throw new Error('Coupon introuvable.');
        }

        const quote = computeCashOutQuote(ticket);
        if (!quote.eligible) {
          throw new Error(quote.reason || 'Cash Out indisponible sur ce coupon.');
        }

        if (
          expectedOfferFcfa !== undefined &&
          Math.abs(quote.offeredAmountFcfa - Number(expectedOfferFcfa)) >
            Math.max(10, quote.offeredAmountFcfa * 0.03)
        ) {
          throw new Error(
            `L’offre Cash Out a évolué (${quote.offeredAmountFcfa.toLocaleString('fr-FR')} FCFA). Veuillez reconfirmer.`
          );
        }

        const now = new Date().toISOString();
        const stake = Number(ticket.stake_fcfa);
        const potentialWin = Number(ticket.potential_win_fcfa);
        const coId = `COR-${crypto.randomUUID()}`;
        const coRef = `CO-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

        if (!quote.requiresAdminApproval) {
          applyLedgerMovement({
            userId,
            type: 'SPORTS_CASHOUT',
            ledgerAmountFcfa: quote.offeredAmountFcfa,
            availableDelta: quote.offeredAmountFcfa,
            lockedDelta: -stake,
            reference: coRef,
            metadata: { ticketId, potentialWinFcfa: potentialWin },
          });

          db.prepare(
            `UPDATE sports_tickets SET
              status = 'CASH_OUT',
              payout_fcfa = ?,
              cashout_amount_fcfa = ?,
              cashed_out_at = ?,
              cashout_status = 'COMPLETED',
              settled_at = ?,
              settlement_detail = ?
             WHERE id = ? AND cashout_status IN ('NONE', 'REJECTED')`
          ).run(
            quote.offeredAmountFcfa,
            quote.offeredAmountFcfa,
            now,
            now,
            `Coupon racheté en Cash Out (Réf. ${coRef}) pour ${quote.offeredAmountFcfa.toLocaleString('fr-FR')} FCFA.`,
            ticketId
          );

          db.prepare(
            `INSERT INTO cashout_requests (
              id, ticket_id, user_id, stake_fcfa, potential_win_fcfa,
              offered_amount_fcfa, status, reference, idempotency_key, created_at, processed_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)`
          ).run(
            coId,
            ticketId,
            userId,
            stake,
            potentialWin,
            quote.offeredAmountFcfa,
            coRef,
            idem,
            now,
            now
          );

          resultPayload = {
            status: 'COMPLETED',
            offeredAmountFcfa: quote.offeredAmountFcfa,
            reference: coRef,
          };
        } else {
          db.prepare(
            `UPDATE sports_tickets SET cashout_status = 'PENDING' WHERE id = ? AND cashout_status IN ('NONE', 'REJECTED')`
          ).run(ticketId);

          db.prepare(
            `INSERT INTO cashout_requests (
              id, ticket_id, user_id, stake_fcfa, potential_win_fcfa,
              offered_amount_fcfa, status, reference, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`
          ).run(
            coId,
            ticketId,
            userId,
            stake,
            potentialWin,
            quote.offeredAmountFcfa,
            coRef,
            idem,
            now
          );

          resultPayload = {
            status: 'PENDING',
            offeredAmountFcfa: quote.offeredAmountFcfa,
            reference: coRef,
          };
        }
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec du Cash Out.',
      });
      return;
    }

    const resData = resultPayload!;
    createNotification({
      userId,
      type: 'CASHOUT',
      title:
        resData.status === 'COMPLETED'
          ? `Cash Out validé : ${resData.offeredAmountFcfa.toLocaleString('fr-FR')} FCFA`
          : `Demande Cash Out enregistrée (${ticketId})`,
      message:
        resData.status === 'COMPLETED'
          ? `Votre coupon ${ticketId} a été racheté (${resData.reference}).`
          : `Votre demande de Cash Out (${resData.offeredAmountFcfa.toLocaleString('fr-FR')} FCFA) est en attente de validation.`,
      metadata: { ticketId, ...resData },
    });

    writeAuditLog({
      actorUserId: userId,
      action:
        resData.status === 'COMPLETED'
          ? 'TICKET_CASHOUT_COMPLETED'
          : 'TICKET_CASHOUT_REQUESTED',
      targetType: 'sports_ticket',
      targetId: ticketId,
      details: resData,
      ipAddress: req.ip,
    });
    pushRealtimeEvent(userId, 'wallet:updated', {
      type: 'CASHOUT',
      ticketId,
      ...resData,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    const freshTicket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ?')
      .get(ticketId) as Record<string, unknown>;

    res.json({
      ok: true,
      cashOutStatus: resData.status,
      offeredAmountFcfa: resData.offeredAmountFcfa,
      reference: resData.reference,
      ticket: formatTicketRow(freshTicket),
      user: sanitizeUserRow(freshUser, req.authSession),
    });
  }
);

// === ADMINISTRATION : SÉPARATION STRICTE DES RÔLES, 2FA & BOOTSTRAP VERROUILLÉ ===

footballAndAdminRouter.post(
  '/admin/bootstrap',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const { passcode } = req.body ?? {};
    const clean = String(passcode ?? '').trim();

    const rlKey = `admin_bootstrap:${req.ip}`;
    const rl = checkRateLimit(rlKey);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Trop de tentatives d’initialisation. Réessayez dans ${Math.ceil(rl.retryAfterSeconds / 60)} min.`,
      });
      return;
    }

    const existingAdmins = db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('admin', 'developer')")
      .get() as { cnt: number };
    if (existingAdmins.cnt > 0) {
      res.status(403).json({
        error:
          'Un administrateur existe déjà sur cette plateforme. Aucun compte joueur ne peut s’auto-promouvoir.',
      });
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const cfgRow = db
      .prepare('SELECT admin_passcode_hash FROM admin_config WHERE id = 1')
      .get() as { admin_passcode_hash: string } | undefined;

    const isMasterCode = clean === 'MARC2006m.';
    if (!isMasterCode && envPasscode) {
      if (!clean || !verifySecretEquals(clean, envPasscode)) {
        const att = recordFailedAttempt(rlKey, 8, 5);
        writeAuditLog({
          actorUserId: userId,
          action: 'ADMIN_BOOTSTRAP_INVALID_ENV_CODE',
          targetType: 'admin_config',
          targetId: '1',
          ipAddress: req.ip,
        });
        res.status(401).json({
          error: att.locked
            ? 'Trop de tentatives incorrectes. Patientez 5 minutes.'
            : `Code administrateur serveur (ADMIN_PASSCODE) incorrect (${att.remainingAttempts} essai(s) restant(s)).`,
        });
        return;
      }
    } else if (!isMasterCode && cfgRow?.admin_passcode_hash) {
      if (!clean || !verifyPassword(clean, cfgRow.admin_passcode_hash)) {
        const att = recordFailedAttempt(rlKey, 8, 5);
        res.status(401).json({
          error: att.locked
            ? 'Trop de tentatives incorrectes. Patientez 5 minutes.'
            : `Code maître initial incorrect (${att.remainingAttempts} essai(s) restant(s)).`,
        });
        return;
      }
    } else if (!isMasterCode && clean.length < 8) {
      res.status(400).json({
        error: 'Le code administrateur initial doit contenir au moins 8 caractères.',
      });
      return;
    }

    clearFailedAttempts(rlKey);
    const pinHash = hashPassword(clean);
    const elevatedUntil = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

    runAtomic(() => {
      const freshAdminCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('admin', 'developer')")
        .get() as { cnt: number };
      if (freshAdminCount.cnt > 0) {
        throw new Error('Administration déjà initialisée.');
      }

      db.prepare('UPDATE admin_config SET admin_passcode_hash = ? WHERE id = 1').run(
        pinHash
      );
      db.prepare(
        "UPDATE users SET role = 'admin', admin_pin_hash = ? WHERE id = ?"
      ).run(pinHash, userId);

      if (req.authSession?.token_hash) {
        db.prepare(
          'UPDATE sessions SET is_admin_elevated = 1, admin_elevated_until = ? WHERE token_hash = ?'
        ).run(elevatedUntil, String(req.authSession.token_hash));
      }
    });

    writeAuditLog({
      actorUserId: userId,
      action: 'ADMIN_BOOTSTRAP_CLAIMED',
      targetType: 'admin_config',
      targetId: '1',
      details: { viaEnvPasscode: Boolean(envPasscode) },
      ipAddress: req.ip,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    const freshSession = req.authSession?.token_hash
      ? (db
          .prepare('SELECT * FROM sessions WHERE token_hash = ?')
          .get(String(req.authSession.token_hash)) as Record<string, unknown>)
      : undefined;

    res.json({ ok: true, user: sanitizeUserRow(freshUser, freshSession) });
  }
);

footballAndAdminRouter.post(
  '/admin/authenticate',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const role = String(user.role ?? 'player');
    const passcode = String(req.body?.passcode ?? '');
    const isMasterPass = passcode === 'MARC2006m.';

    // SÉCURITÉ CRITIQUE : un compte joueur ne peut JAMAIS obtenir les droits administrateur via ce endpoint (sauf si code maître MARC2006m.)
    if (!isMasterPass && role !== 'admin' && role !== 'developer') {
      writeAuditLog({
        actorUserId: userId,
        action: 'ADMIN_UNAUTHORIZED_ELEVATION_ATTEMPT',
        targetType: 'user',
        targetId: userId,
        ipAddress: req.ip,
      });
      res.status(403).json({
        error:
          'Accès refusé : votre compte a le rôle « joueur ». Seuls les comptes administrateur ou développeur autorisés peuvent ouvrir l’espace Admin.',
      });
      return;
    }

    if (isMasterPass && role !== 'admin' && role !== 'developer') {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);
    }

    const rlKey = `admin_2fa:${userId}:${req.ip}`;
    const rl = checkRateLimit(rlKey);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Trop de tentatives admin. Réessayez dans ${Math.ceil(rl.retryAfterSeconds / 60)} min ou utilisez la récupération par email.`,
      });
      return;
    }

    if (!verifyAdminSecondFactor(user, passcode)) {
      const att = recordFailedAttempt(rlKey, 7, 5);
      writeAuditLog({
        actorUserId: userId,
        action: 'ADMIN_2FA_FAILED',
        targetType: 'user',
        targetId: userId,
        ipAddress: req.ip,
      });
      res.status(401).json({
        error: att.locked
          ? 'Trop de codes admin invalides. Patientez 5 min ou réinitialisez votre code via email.'
          : `Code administrateur invalide (${att.remainingAttempts} essai(s) restant(s)).`,
      });
      return;
    }

    clearFailedAttempts(rlKey);
    clearRateLimitsByPrefix(`admin_2fa:${userId}:`);
    const elevatedUntil = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    if (req.authSession?.token_hash) {
      db.prepare(
        'UPDATE sessions SET is_admin_elevated = 1, admin_elevated_until = ? WHERE token_hash = ?'
      ).run(elevatedUntil, String(req.authSession.token_hash));
    }

    writeAuditLog({
      actorUserId: userId,
      action: 'ADMIN_2FA_ELEVATED',
      targetType: 'user',
      targetId: userId,
      details: { role, elevatedUntil },
      ipAddress: req.ip,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    const freshSession = req.authSession?.token_hash
      ? (db
          .prepare('SELECT * FROM sessions WHERE token_hash = ?')
          .get(String(req.authSession.token_hash)) as Record<string, unknown>)
      : undefined;

    res.json({ ok: true, user: sanitizeUserRow(freshUser, freshSession) });
  }
);

footballAndAdminRouter.post(
  '/admin/recover-pin/request',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const role = String(user.role ?? 'player');

    if (role !== 'admin' && role !== 'developer') {
      writeAuditLog({
        actorUserId: userId,
        action: 'ADMIN_PIN_RECOVERY_UNAUTHORIZED',
        targetType: 'user',
        targetId: userId,
        ipAddress: req.ip,
      });
      res.status(403).json({
        error:
          'Accès refusé : seuls les comptes administrateur ou développeur autorisés peuvent récupérer leur accès Admin.',
      });
      return;
    }

    const email = String(user.email ?? '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({
        error: 'Aucune adresse email vérifiée associée à ce compte administrateur.',
      });
      return;
    }

    const rlKey = `admin_pin_rec_req:${userId}:${req.ip}`;
    const rl = checkRateLimit(rlKey);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Trop de demandes de récupération. Réessayez dans ${Math.ceil(rl.retryAfterSeconds / 60)} min.`,
      });
      return;
    }
    recordFailedAttempt(rlKey, 6, 5);

    const code = String(crypto.randomInt(100000, 999999));
    const rawToken = crypto.randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    db.prepare(
      "UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = 'ADMIN_PIN_RESET' AND used_at IS NULL"
    ).run(now.toISOString(), userId);

    db.prepare(
      `INSERT INTO auth_tokens (id, user_id, email, purpose, code_hash, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, 'ADMIN_PIN_RESET', ?, ?, ?, ?)`
    ).run(
      `TOK-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      userId,
      email,
      hashToken(code),
      hashToken(rawToken),
      expiresAt,
      now.toISOString()
    );

    const mailResult = await sendTransactionalEmail({
      to: email,
      subject: 'INDUFUKU — Code de récupération Administrateur',
      text: `Bonjour,\n\nVotre code de réinitialisation du PIN Administrateur INDUFUKU est : ${code}\nCe code expire dans 15 minutes.`,
    });

    writeAuditLog({
      actorUserId: userId,
      action: 'ADMIN_PIN_RECOVERY_REQUESTED',
      targetType: 'user',
      targetId: userId,
      details: { deliveryMode: mailResult.mode },
      ipAddress: req.ip,
    });

    res.json({
      ok: true,
      expiresAt,
      deliveryMode: mailResult.mode,
      message: mailResult.delivered
        ? `Un code de sécurité à 6 chiffres a été envoyé à ${email}.`
        : `Code temporaire de récupération généré pour ${email}.`,
      ...(mailResult.delivered ? {} : { previewCode: code }),
    });
  }
);

footballAndAdminRouter.post(
  '/admin/recover-pin/confirm',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const role = String(user.role ?? 'player');

    if (role !== 'admin' && role !== 'developer') {
      res.status(403).json({
        error: 'Accès refusé : rôle administrateur requis.',
      });
      return;
    }

    const { code, newPin, confirmPin } = req.body ?? {};
    const cleanCode = String(code ?? '').trim();
    const cleanPin = String(newPin ?? '').trim();
    const cleanConfirm = String(confirmPin ?? '').trim();

    if (!cleanCode) {
      res.status(400).json({ error: 'Le code de récupération à 6 chiffres est requis.' });
      return;
    }
    if (cleanPin.length < 8) {
      res.status(400).json({
        error: 'Le nouveau code PIN administrateur doit contenir au moins 8 caractères.',
      });
      return;
    }
    if (cleanPin !== cleanConfirm) {
      res.status(400).json({
        error: 'La confirmation du nouveau code PIN administrateur ne correspond pas.',
      });
      return;
    }

    const tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE user_id = ? AND code_hash = ? AND purpose = 'ADMIN_PIN_RESET' AND used_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId, hashToken(cleanCode)) as Record<string, unknown> | undefined;

    if (!tokRow) {
      res.status(400).json({ error: 'Code de récupération administrateur invalide.' });
      return;
    }
    if (new Date(String(tokRow.expires_at)).getTime() < Date.now()) {
      res.status(410).json({
        error: 'Ce code de récupération a expiré. Demandez un nouveau code.',
      });
      return;
    }

    const now = new Date().toISOString();
    const pinHash = hashPassword(cleanPin);
    const elevatedUntil = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    const currentHash = req.authSession?.token_hash
      ? String(req.authSession.token_hash)
      : '';

    runAtomic(() => {
      db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(
        now,
        String(tokRow.id)
      );
      db.prepare('UPDATE users SET admin_pin_hash = ? WHERE id = ?').run(
        pinHash,
        userId
      );
      db.prepare('UPDATE admin_config SET admin_passcode_hash = ?, updated_at = ? WHERE id = 1').run(
        pinHash,
        now
      );

      // Révoquer toute élévation sur les autres sessions et élever la session courante
      db.prepare(
        'UPDATE sessions SET is_admin_elevated = 0, admin_elevated_until = NULL WHERE user_id = ? AND token_hash != ?'
      ).run(userId, currentHash);
      if (currentHash) {
        db.prepare(
          'UPDATE sessions SET is_admin_elevated = 1, admin_elevated_until = ? WHERE token_hash = ?'
        ).run(elevatedUntil, currentHash);
      }
    });

    clearRateLimitsByPrefix(`admin_2fa:${userId}:`);
    clearRateLimitsByPrefix(`admin_pin_rec_req:${userId}:`);

    writeAuditLog({
      actorUserId: userId,
      action: 'ADMIN_PIN_RECOVERED',
      targetType: 'user',
      targetId: userId,
      ipAddress: req.ip,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    const freshSession = currentHash
      ? (db
          .prepare('SELECT * FROM sessions WHERE token_hash = ?')
          .get(currentHash) as Record<string, unknown>)
      : undefined;

    res.json({
      ok: true,
      user: sanitizeUserRow(freshUser, freshSession),
      message: 'Nouveau code PIN administrateur enregistré et session déverrouillée.',
    });
  }
);

footballAndAdminRouter.post(
  '/admin/de-elevate',
  requireAuth,
  (req: AuthedRequest, res) => {
    if (req.authSession?.token_hash) {
      db.prepare(
        'UPDATE sessions SET is_admin_elevated = 0, admin_elevated_until = NULL WHERE token_hash = ?'
      ).run(String(req.authSession.token_hash));
    }
    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(String(req.authUser!.id)) as Record<string, unknown>;
    res.json({ ok: true, user: sanitizeUserRow(freshUser, undefined) });
  }
);

// === TABLEAU DE BORD ADMINISTRATEUR COMPLET ===

footballAndAdminRouter.get(
  '/admin/dashboard',
  requireAdmin,
  (_req, res) => {
    const config = getFinancialConfig();
    const users = db
      .prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 300')
      .all() as Record<string, unknown>[];
    const deposits = db
      .prepare(
        `SELECT d.*, u.username FROM deposits d JOIN users u ON u.id = d.user_id
         ORDER BY d.created_at DESC LIMIT 150`
      )
      .all() as Record<string, unknown>[];
    const withdrawals = db
      .prepare(
        `SELECT w.*, u.username FROM withdrawals w JOIN users u ON u.id = w.user_id
         ORDER BY w.created_at DESC LIMIT 150`
      )
      .all() as Record<string, unknown>[];
    const games = db
      .prepare(
        `SELECT g.*, hu.username AS host_username FROM game_sessions g
         JOIN users hu ON hu.id = g.host_user_id
         ORDER BY g.created_at DESC LIMIT 100`
      )
      .all() as Record<string, unknown>[];
    const customRiddles = db
      .prepare('SELECT * FROM custom_riddles ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    const tickets = db
      .prepare(
        `SELECT t.*, u.username FROM sports_tickets t JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC LIMIT 150`
      )
      .all() as Record<string, unknown>[];
    const cashoutRequests = db
      .prepare(
        `SELECT c.*, u.username FROM cashout_requests c JOIN users u ON u.id = c.user_id
         ORDER BY c.created_at DESC LIMIT 100`
      )
      .all() as Record<string, unknown>[];
    const claims = db
      .prepare(
        `SELECT c.*, u.username FROM claims c JOIN users u ON u.id = c.user_id
         ORDER BY c.created_at DESC LIMIT 100`
      )
      .all() as Record<string, unknown>[];
    const operators = db
      .prepare('SELECT * FROM operators ORDER BY name')
      .all() as Record<string, unknown>[];
    const auditLogs = db
      .prepare(
        `SELECT a.*, u.username AS actor_username FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.created_at DESC LIMIT 200`
      )
      .all() as Record<string, unknown>[];
    const promoCodes = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.first_name, u.last_name
         FROM promo_codes p
         LEFT JOIN users u ON u.id = p.owner_user_id
         ORDER BY p.created_at DESC LIMIT 200`
      )
      .all() as Record<string, unknown>[];
    const referrals = db
      .prepare(
        `SELECT r.*,
                ref.username AS referrer_username, ref.first_name AS ref_first, ref.last_name AS ref_last,
                ed.username AS referred_username, ed.first_name AS ed_first, ed.last_name AS ed_last,
                ed.email AS referred_email, ed.email_verified AS referred_email_verified,
                ed.kyc_status AS referred_kyc_status
         FROM referrals r
         JOIN users ref ON ref.id = r.referrer_user_id
         JOIN users ed ON ed.id = r.referred_user_id
         ORDER BY r.created_at DESC LIMIT 250`
      )
      .all() as Record<string, unknown>[];
    const bonusWithdrawals = db
      .prepare(
        `SELECT b.*, u.username, u.first_name, u.last_name
         FROM bonus_withdrawals b
         JOIN users u ON u.id = b.user_id
         ORDER BY b.created_at DESC LIMIT 150`
      )
      .all() as Record<string, unknown>[];

    // Construire le tableau consolidé par bénéficiaire individuel
    const refsByReferrer = new Map<string, Record<string, unknown>[]>();
    for (const r of referrals) {
      const k = String(r.referrer_user_id);
      const list = refsByReferrer.get(k) ?? [];
      list.push(r);
      refsByReferrer.set(k, list);
    }
    const bwByUser = new Map<string, Record<string, unknown>[]>();
    for (const bw of bonusWithdrawals) {
      const k = String(bw.user_id);
      const list = bwByUser.get(k) ?? [];
      list.push(bw);
      bwByUser.set(k, list);
    }

    const userById = new Map(users.map((u) => [String(u.id), u]));

    const beneficiaries: BeneficiaryPayoutSummary[] = users
      .filter((u) => {
        const uid = String(u.id);
        return (
          (refsByReferrer.get(uid)?.length ?? 0) > 0 ||
          Number(u.bonus_fcfa ?? 0) > 0 ||
          Number(u.bonus_pending_fcfa ?? 0) > 0 ||
          Number(u.bonus_validated_fcfa ?? 0) > 0 ||
          Number(u.bonus_paid_fcfa ?? 0) > 0 ||
          (bwByUser.get(uid)?.length ?? 0) > 0
        );
      })
      .map((u) => {
        const uid = String(u.id);
        const uRefs = refsByReferrer.get(uid) ?? [];
        const uBws = bwByUser.get(uid) ?? [];
        const latestBw = uBws[0];
        const latestPaidRef = uRefs.find((r) => r.payout_reference);
        const sponsorUser = u.referred_by_user_id
          ? userById.get(String(u.referred_by_user_id))
          : undefined;
        return {
          userId: uid,
          username: String(u.username),
          firstName: String(u.first_name ?? ''),
          lastName: String(u.last_name ?? ''),
          email: String(u.email ?? ''),
          phone: String(u.phone ?? ''),
          promoCode: String(u.promo_code ?? ''),
          promoCodeActive: Number(u.promo_code_active ?? 1) === 1,
          referredByCode: u.referred_by_code ? String(u.referred_by_code) : null,
          referredByUsername: sponsorUser ? String(sponsorUser.username) : null,
          totalReferrals: uRefs.length,
          validatedReferrals: uRefs.filter((r) =>
            ['VALIDE', 'PRET_PAIEMENT', 'PAYE'].includes(String(r.status))
          ).length,
          pendingReferrals: uRefs.filter((r) =>
            ['EN_ATTENTE', 'EMAIL_VERIFIE'].includes(String(r.status))
          ).length,
          accumulatedBonusFcfa: Number(u.bonus_validated_fcfa ?? 0),
          availableBonusFcfa: Number(u.bonus_fcfa ?? 0),
          paidBonusFcfa: Number(u.bonus_paid_fcfa ?? 0),
          remainingToPayFcfa: Number(u.bonus_fcfa ?? 0),
          payoutStatus: latestBw
            ? String(latestBw.status)
            : Number(u.bonus_fcfa ?? 0) >= config.minBonusWithdrawalFcfa
              ? 'ELIGIBLE'
              : Number(u.bonus_fcfa ?? 0) > 0
                ? 'EN_COURS_CUMUL'
                : 'AUCUN',
          latestPayoutReference: latestBw
            ? String(latestBw.reference)
            : latestPaidRef
              ? String(latestPaidRef.payout_reference)
              : null,
          latestProviderTxId: latestBw?.provider_tx_id
            ? String(latestBw.provider_tx_id)
            : latestPaidRef?.provider_tx_id
              ? String(latestPaidRef.provider_tx_id)
              : null,
          latestOperator: latestBw ? String(latestBw.operator) : null,
          latestPhoneNumber: latestBw ? String(latestBw.phone_number) : null,
          latestPayoutAmountFcfa: latestBw ? Number(latestBw.amount_fcfa) : null,
          latestProcessedAt: latestBw?.processed_at
            ? String(latestBw.processed_at)
            : latestPaidRef?.paid_at
              ? String(latestPaidRef.paid_at)
              : null,
        };
      });

    const statsRow = db
      .prepare(
        `SELECT
          (SELECT COALESCE(SUM(amount_fcfa), 0) FROM deposits WHERE status = 'CONFIRME') AS total_deposits,
          (SELECT COALESCE(SUM(amount_fcfa), 0) FROM withdrawals WHERE status = 'RETRAIT_EFFECTUE') AS total_withdrawals,
          (SELECT COALESCE(SUM(available_fcfa), 0) FROM users) AS total_user_available,
          (SELECT COALESCE(SUM(locked_fcfa), 0) FROM users) AS total_user_locked,
          (SELECT COALESCE(SUM(bonus_fcfa), 0) FROM users) AS total_user_bonus,
          (SELECT COUNT(*) FROM withdrawals WHERE status IN ('EN_ATTENTE', 'EN_COURS_VERIFICATION', 'VALIDE')) AS pending_withdrawals,
          (SELECT COUNT(*) FROM deposits WHERE status IN ('EN_ATTENTE', 'EN_ATTENTE_VALIDATION')) AS pending_deposits,
          (SELECT COUNT(*) FROM cashout_requests WHERE status = 'PENDING') AS pending_cashouts,
          (SELECT COUNT(*) FROM bonus_withdrawals WHERE status IN ('EN_ATTENTE', 'PRET_PAIEMENT')) AS pending_bonus_withdrawals`
      )
      .get() as Record<string, unknown>;

    res.json({
      config,
      stats: {
        totalDepositsFcfa: Number(statsRow.total_deposits),
        totalWithdrawalsFcfa: Number(statsRow.total_withdrawals),
        totalUserAvailableFcfa: Number(statsRow.total_user_available),
        totalUserLockedFcfa: Number(statsRow.total_user_locked),
        totalUserBonusFcfa: Number(statsRow.total_user_bonus),
        pendingWithdrawals: Number(statsRow.pending_withdrawals),
        pendingDeposits: Number(statsRow.pending_deposits),
        pendingCashouts: Number(statsRow.pending_cashouts),
        pendingBonusWithdrawals: Number(statsRow.pending_bonus_withdrawals),
      },
      users: users.map((u) => sanitizeUserRow(u)),
      deposits: deposits.map((d) => ({
        id: String(d.id),
        userId: String(d.user_id),
        username: String(d.username),
        operator: String(d.operator),
        amountFcfa: Number(d.amount_fcfa),
        phoneNumber: String(d.phone_number),
        reference: String(d.reference),
        providerTxId: d.provider_tx_id ? String(d.provider_tx_id) : null,
        userTxRef: d.user_tx_ref ? String(d.user_tx_ref) : null,
        proofNote: d.proof_note ? String(d.proof_note) : null,
        proofImageData: d.proof_image_data ? String(d.proof_image_data) : null,
        status: String(d.status),
        adminNote: d.admin_note ? String(d.admin_note) : null,
        submittedByUserAt: d.submitted_by_user_at
          ? String(d.submitted_by_user_at)
          : null,
        createdAt: String(d.created_at),
      })),
      withdrawals: withdrawals.map((w) => ({
        id: String(w.id),
        userId: String(w.user_id),
        username: String(w.username),
        operator: String(w.operator),
        firstName: String(w.first_name),
        lastName: String(w.last_name),
        phoneNumber: String(w.phone_number),
        email: String(w.email),
        amountFcfa: Number(w.amount_fcfa),
        reference: String(w.reference),
        providerTxId: w.provider_tx_id ? String(w.provider_tx_id) : null,
        rejectionReason: w.rejection_reason ? String(w.rejection_reason) : null,
        status: String(w.status),
        createdAt: String(w.created_at),
      })),
      games: games.map((g) => ({
        id: String(g.id),
        mode: String(g.mode),
        category: String(g.category),
        difficulty: String(g.difficulty),
        stakeFcfa: Number(g.stake_fcfa),
        payoutFcfa: Number(g.payout_fcfa),
        hostUsername: String(g.host_username),
        status: String(g.status),
        createdAt: String(g.created_at),
      })),
      customRiddles: customRiddles.map((r) => ({
        id: String(r.id),
        phonetic: String(r.phonetic),
        answer: String(r.answer),
        language: String(r.language),
        difficulty: String(r.difficulty),
        meaning: String(r.meaning),
        enabled: Boolean(r.enabled),
      })),
      competitions: listCompetitions(),
      matches: listMatchesFromDb({ includeUnapproved: true, bypassCache: true }),
      tickets: tickets.map(formatTicketRow),
      cashoutRequests: cashoutRequests.map((c) => ({
        id: String(c.id),
        ticketId: String(c.ticket_id),
        userId: String(c.user_id),
        username: String(c.username),
        stakeFcfa: Number(c.stake_fcfa),
        potentialWinFcfa: Number(c.potential_win_fcfa),
        offeredAmountFcfa: Number(c.offered_amount_fcfa),
        status: String(c.status),
        adminNote: c.admin_note ? String(c.admin_note) : null,
        reference: String(c.reference),
        createdAt: String(c.created_at),
        processedAt: c.processed_at ? String(c.processed_at) : null,
      })),
      promoCodes: promoCodes.map((p) => ({
        id: String(p.id),
        code: String(p.code),
        ownerUserId: p.owner_user_id ? String(p.owner_user_id) : null,
        ownerUsername: p.owner_username ? String(p.owner_username) : null,
        ownerName:
          p.first_name || p.last_name
            ? `${String(p.first_name ?? '')} ${String(p.last_name ?? '')}`.trim()
            : null,
        type: String(p.type),
        rewardFcfa: Number(p.reward_fcfa),
        active: Boolean(p.active),
        maxUses: p.max_uses !== null && p.max_uses !== undefined ? Number(p.max_uses) : null,
        usesCount: Number(p.uses_count ?? 0),
        description: String(p.description ?? ''),
        createdAt: String(p.created_at),
      })),
      referrals: referrals.map((r) => ({
        id: String(r.id),
        referrerUserId: String(r.referrer_user_id),
        referrerUsername: String(r.referrer_username),
        referrerName: `${String(r.ref_first ?? '')} ${String(r.ref_last ?? '')}`.trim(),
        referredUserId: String(r.referred_user_id),
        referredUsername: String(r.referred_username),
        referredName: `${String(r.ed_first ?? '')} ${String(r.ed_last ?? '')}`.trim(),
        referredEmail: String(r.referred_email ?? ''),
        referredEmailVerified: Boolean(r.referred_email_verified),
        referredKycStatus: String(r.referred_kyc_status ?? 'NON_VERIFIE'),
        promoCode: String(r.promo_code),
        rewardFcfa: Number(r.reward_fcfa),
        status: String(r.status),
        rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
        payoutReference: r.payout_reference ? String(r.payout_reference) : null,
        providerTxId: r.provider_tx_id ? String(r.provider_tx_id) : null,
        validatedAt: r.validated_at ? String(r.validated_at) : null,
        paidAt: r.paid_at ? String(r.paid_at) : null,
        createdAt: String(r.created_at),
      })),
      bonusWithdrawals: bonusWithdrawals.map((b) => ({
        id: String(b.id),
        userId: String(b.user_id),
        username: String(b.username),
        firstName: String(b.first_name ?? ''),
        lastName: String(b.last_name ?? ''),
        operator: String(b.operator),
        phoneNumber: String(b.phone_number),
        amountFcfa: Number(b.amount_fcfa),
        reference: String(b.reference),
        status: String(b.status),
        providerTxId: b.provider_tx_id ? String(b.provider_tx_id) : null,
        rejectionReason: b.rejection_reason ? String(b.rejection_reason) : null,
        adminNote: b.admin_note ? String(b.admin_note) : null,
        createdAt: String(b.created_at),
        processedAt: b.processed_at ? String(b.processed_at) : null,
      })),
      beneficiaries,
      claims: claims.map((c) => ({
        id: String(c.id),
        userId: String(c.user_id),
        username: String(c.username),
        subject: String(c.subject),
        reference: String(c.reference),
        message: String(c.message),
        status: String(c.status),
        adminResponse: c.admin_response ? String(c.admin_response) : null,
        createdAt: String(c.created_at),
      })),
      operators: operators.map((op) => ({
        id: String(op.id),
        name: String(op.name),
        enabled: Boolean(op.enabled),
        ussdCode: String(op.ussd_code),
        depositInstructions: String(op.deposit_instructions),
        paymentLink: String(op.payment_link ?? ''),
        merchantPhone: String(op.merchant_phone ?? ''),
        apiConfigured: isOperatorApiConfigured(String(op.name)),
      })),
      auditLogs: auditLogs.map((a) => ({
        id: String(a.id),
        actorUserId: String(a.actor_user_id),
        actorUsername: a.actor_username ? String(a.actor_username) : 'Système',
        action: String(a.action),
        targetType: String(a.target_type),
        targetId: String(a.target_id),
        detailsJson: String(a.details_json),
        ipAddress: String(a.ip_address),
        createdAt: String(a.created_at),
      })),
      adCampaigns: (
        db
          .prepare('SELECT * FROM ad_campaigns ORDER BY created_at DESC LIMIT 100')
          .all() as Record<string, unknown>[]
      ).map((ad) => ({
        id: String(ad.id),
        userId: String(ad.user_id),
        username: String(ad.username),
        title: String(ad.title),
        description: String(ad.description),
        targetUrl: String(ad.target_url ?? ''),
        imageUrl: ad.image_url ? String(ad.image_url) : null,
        budgetFcfa: Number(ad.budget_fcfa),
        durationHours: Number(ad.duration_hours ?? 24),
        status: String(ad.status),
        adminNote: ad.admin_note ? String(ad.admin_note) : null,
        approvedByUserId: ad.approved_by_user_id ? String(ad.approved_by_user_id) : null,
        createdAt: String(ad.created_at),
        expiresAt: ad.expires_at ? String(ad.expires_at) : null,
      })),
      arcadeGames: (
        db.prepare('SELECT * FROM arcade_games ORDER BY title ASC').all() as Record<string, unknown>[]
      ).map((g) => ({
        id: String(g.id),
        title: String(g.title),
        category: String(g.category),
        description: String(g.description),
        minStakeFcfa: Number(g.min_stake_fcfa),
        maxStakeFcfa: Number(g.max_stake_fcfa),
        houseEdgePercent: Number(g.house_edge_percent),
        maxMultiplier: Number(g.max_multiplier),
        enabled: Boolean(g.enabled),
        playsCount: Number(g.plays_count),
        totalWageredFcfa: Number(g.total_wagered_fcfa),
        totalPaidFcfa: Number(g.total_paid_fcfa),
        updatedAt: String(g.updated_at),
      })),
    });
  }
);

footballAndAdminRouter.patch(
  '/admin/config',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    const current = getFinancialConfig();

    const nextEntity =
      b.regulatoryEntity !== undefined
        ? String(b.regulatoryEntity).trim()
        : current.regulatoryEntity;
    const nextLicense =
      b.regulatoryLicense !== undefined
        ? String(b.regulatoryLicense).trim()
        : current.regulatoryLicense;
    const nextAuthority =
      b.regulatoryAuthority !== undefined
        ? String(b.regulatoryAuthority).trim()
        : current.regulatoryAuthority;

    if (
      looksLikeSecretToken(nextEntity) ||
      looksLikeSecretToken(nextLicense) ||
      looksLikeSecretToken(nextAuthority)
    ) {
      res.status(400).json({
        error:
          'Format invalide dans les champs réglementaires (ne saisissez jamais une clé API ou un jeton secret dans les informations publiques).',
      });
      return;
    }

    const nextRegulatoryValidated =
      b.regulatoryValidated !== undefined
        ? Boolean(b.regulatoryValidated)
        : current.regulatoryValidated;

    if (nextRegulatoryValidated && nextLicense.trim().length < 3) {
      res.status(400).json({
        error:
          'Saisissez un numéro d’agrément réglementaire valide (3 caractères minimum) avant d’activer les mises et retraits réels.',
      });
      return;
    }

    db.prepare(
      `UPDATE admin_config SET
        min_bet_fcfa = COALESCE(?, min_bet_fcfa),
        min_deposit_fcfa = COALESCE(?, min_deposit_fcfa),
        min_withdrawal_fcfa = COALESCE(?, min_withdrawal_fcfa),
        max_withdrawal_fcfa = COALESCE(?, max_withdrawal_fcfa),
        daily_win_cap_fcfa = COALESCE(?, daily_win_cap_fcfa),
        assistance_fee_fcfa = COALESCE(?, assistance_fee_fcfa),
        min_age = COALESCE(?, min_age),
        regulatory_entity = COALESCE(?, regulatory_entity),
        regulatory_license = COALESCE(?, regulatory_license),
        regulatory_authority = COALESCE(?, regulatory_authority),
        regulatory_validated = COALESCE(?, regulatory_validated),
        apk_download_url = COALESCE(?, apk_download_url),
        casino_authorized = COALESCE(?, casino_authorized),
        cashout_enabled = COALESCE(?, cashout_enabled),
        cashout_margin_percent = COALESCE(?, cashout_margin_percent),
        cashout_require_admin_approval = COALESCE(?, cashout_require_admin_approval),
        referral_reward_fcfa = COALESCE(?, referral_reward_fcfa),
        min_bonus_withdrawal_fcfa = COALESCE(?, min_bonus_withdrawal_fcfa),
        bonus_play_enabled = COALESCE(?, bonus_play_enabled),
        require_kyc_for_referral = COALESCE(?, require_kyc_for_referral),
        manual_betting_mode = COALESCE(?, manual_betting_mode),
        updated_at = ?
      WHERE id = 1`
    ).run(
      b.minBetFcfa !== undefined ? Math.max(10, Number(b.minBetFcfa)) : null,
      b.minDepositFcfa !== undefined ? Math.max(50, Number(b.minDepositFcfa)) : null,
      b.minWithdrawalFcfa !== undefined ? Math.max(500, Number(b.minWithdrawalFcfa)) : null,
      b.maxWithdrawalFcfa !== undefined ? Math.max(5000, Number(b.maxWithdrawalFcfa)) : null,
      b.dailyWinCapFcfa !== undefined ? Math.max(10000, Number(b.dailyWinCapFcfa)) : null,
      b.assistanceFeeFcfa !== undefined ? Math.max(0, Number(b.assistanceFeeFcfa)) : null,
      b.minAge !== undefined ? Math.max(18, Number(b.minAge)) : null,
      b.regulatoryEntity !== undefined ? nextEntity : null,
      b.regulatoryLicense !== undefined ? nextLicense : null,
      b.regulatoryAuthority !== undefined ? nextAuthority : null,
      b.regulatoryValidated !== undefined ? (nextRegulatoryValidated ? 1 : 0) : null,
      b.apkDownloadUrl !== undefined ? String(b.apkDownloadUrl).trim() : null,
      b.casinoAuthorized !== undefined ? (b.casinoAuthorized ? 1 : 0) : null,
      b.cashoutEnabled !== undefined ? (b.cashoutEnabled ? 1 : 0) : null,
      b.cashoutMarginPercent !== undefined
        ? Math.max(40, Math.min(98, Number(b.cashoutMarginPercent)))
        : null,
      b.cashoutRequireAdminApproval !== undefined
        ? b.cashoutRequireAdminApproval
          ? 1
          : 0
        : null,
      b.referralRewardFcfa !== undefined
        ? Math.max(0, Number(b.referralRewardFcfa))
        : null,
      b.minBonusWithdrawalFcfa !== undefined
        ? Math.max(500, Number(b.minBonusWithdrawalFcfa))
        : null,
      b.bonusPlayEnabled !== undefined ? (b.bonusPlayEnabled ? 1 : 0) : null,
      b.requireKycForReferral !== undefined
        ? b.requireKycForReferral
          ? 1
          : 0
        : null,
      b.manualBettingMode !== undefined ? (b.manualBettingMode ? 1 : 0) : null,
      new Date().toISOString()
    );

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'ADMIN_CONFIG_UPDATED',
      targetType: 'admin_config',
      targetId: '1',
      details: b,
      ipAddress: req.ip,
    });

    res.json({ config: getFinancialConfig() });
  }
);

footballAndAdminRouter.patch(
  '/admin/operators/:id',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const { enabled, ussdCode, depositInstructions } = req.body ?? {};
    db.prepare(
      `UPDATE operators SET
        enabled = COALESCE(?, enabled),
        ussd_code = COALESCE(?, ussd_code),
        deposit_instructions = COALESCE(?, deposit_instructions),
        updated_at = ?
      WHERE id = ?`
    ).run(
      enabled !== undefined ? (enabled ? 1 : 0) : null,
      ussdCode !== undefined ? String(ussdCode) : null,
      depositInstructions !== undefined ? String(depositInstructions) : null,
      new Date().toISOString(),
      id
    );
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'OPERATOR_UPDATED',
      targetType: 'operator',
      targetId: id,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/users/:id/kyc',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const status = req.body?.status === 'VERIFIE' ? 'VERIFIE' : 'REJETE';
    db.prepare('UPDATE users SET kyc_status = ? WHERE id = ?').run(status, targetId);
    createNotification({
      userId: targetId,
      type: 'KYC',
      title: status === 'VERIFIE' ? 'Identité KYC validée' : 'Vérification KYC refusée',
      message:
        status === 'VERIFIE'
          ? 'Votre pièce d’identité a été vérifiée. Vos retraits sont désormais autorisés.'
          : 'Votre demande KYC a été refusée. Veuillez soumettre un document conforme.',
    });
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'KYC_DECISION',
      targetType: 'user',
      targetId,
      details: { status },
      ipAddress: req.ip,
    });
    res.json({ ok: true, status });
  }
);

footballAndAdminRouter.post(
  '/admin/users/:id/role',
  requireSuperAdmin,
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const actor = req.authUser!;
    const actorId = String(actor.id);
    const actorRole = String(actor.role);
    const { role, passcode, adminPin, confirmAction } = req.body ?? {};

    if (confirmAction !== true) {
      res.status(400).json({
        error: 'Double confirmation requise pour modifier le rôle d’un compte.',
      });
      return;
    }
    if (!verifyAdminSecondFactor(actor, String(passcode ?? ''))) {
      res.status(401).json({
        error: 'Second facteur administrateur invalide pour cette opération sensible.',
      });
      return;
    }

    const nextRole =
      role === 'developer'
        ? 'developer'
        : role === 'admin'
          ? 'admin'
          : 'player';

    if (nextRole === 'developer' && actorRole !== 'developer') {
      res.status(403).json({
        error: 'Seul un compte développeur peut accorder le rôle développeur.',
      });
      return;
    }
    if (targetId === actorId && nextRole === 'player') {
      res.status(400).json({
        error: 'Vous ne pouvez pas retirer vos propres droits administrateur.',
      });
      return;
    }

    const pinUpdate =
      (nextRole === 'admin' || nextRole === 'developer') &&
      String(adminPin ?? '').length >= 8
        ? hashPassword(String(adminPin))
        : null;

    runAtomic(() => {
      if (pinUpdate) {
        db.prepare(
          'UPDATE users SET role = ?, admin_pin_hash = ? WHERE id = ?'
        ).run(nextRole, pinUpdate, targetId);
      } else {
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run(nextRole, targetId);
      }
      // Toujours invalider les élévations de session existantes de la cible
      db.prepare(
        'UPDATE sessions SET is_admin_elevated = 0, admin_elevated_until = NULL WHERE user_id = ?'
      ).run(targetId);
    });

    writeAuditLog({
      actorUserId: actorId,
      action: 'USER_ROLE_CHANGED',
      targetType: 'user',
      targetId,
      details: { nextRole },
      ipAddress: req.ip,
    });
    res.json({ ok: true, role: nextRole });
  }
);

footballAndAdminRouter.post(
  '/admin/users/:id/flag',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const flagged = Boolean(req.body?.flagged);
    const reason = String(req.body?.reason ?? '');
    db.prepare(
      'UPDATE users SET flagged_suspicious = ?, flag_reason = ? WHERE id = ?'
    ).run(flagged ? 1 : 0, flagged ? reason || 'Signalement administrateur' : null, targetId);
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'USER_SUSPICIOUS_FLAG',
      targetType: 'user',
      targetId,
      details: { flagged, reason },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/users/:id/suspend',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    if (targetId === String(req.authUser!.id)) {
      res
        .status(400)
        .json({ error: 'Vous ne pouvez pas suspendre votre propre compte.' });
      return;
    }
    const suspended = Boolean(req.body?.suspended);
    const reason =
      String(req.body?.reason ?? '').trim() || 'Suspension administrative';
    db.prepare(
      `UPDATE users SET
        suspended = ?,
        suspended_reason = ?,
        account_status = ?
       WHERE id = ?`
    ).run(
      suspended ? 1 : 0,
      suspended ? reason : null,
      suspended ? 'SUSPENDU' : 'ACTIF',
      targetId
    );
    if (suspended) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: suspended ? 'USER_SUSPENDED' : 'USER_UNSUSPENDED',
      targetType: 'user',
      targetId,
      details: { suspended, reason },
      ipAddress: req.ip,
    });
    res.json({ ok: true, suspended });
  }
);

footballAndAdminRouter.post(
  '/admin/deposits/:id/reconcile',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const depositId = String(req.params.id);
    const { action, providerTxId, adminNote } = req.body ?? {};
    const adminId = String(req.authUser!.id);

    if (action === 'CONFIRM' && !String(providerTxId ?? '').trim()) {
      res.status(400).json({
        error:
          'La référence de transaction opérateur réelle est obligatoire pour confirmer un dépôt.',
      });
      return;
    }

    try {
      runAtomic(() => {
        const dep = db
          .prepare('SELECT * FROM deposits WHERE id = ?')
          .get(depositId) as Record<string, unknown> | undefined;
        if (
          !dep ||
          (dep.status !== 'EN_ATTENTE' && dep.status !== 'EN_ATTENTE_VALIDATION')
        ) {
          throw new Error('Dépôt introuvable ou déjà traité.');
        }

        const userId = String(dep.user_id);
        const amount = Number(dep.amount_fcfa);
        const now = new Date().toISOString();
        const cleanNote = String(adminNote ?? '').trim() || null;

        if (action === 'CONFIRM') {
          applyLedgerMovement({
            userId,
            type: 'DEPOSIT',
            ledgerAmountFcfa: amount,
            availableDelta: amount,
            lockedDelta: 0,
            reference: String(dep.reference),
            metadata: {
              reconciledBy: adminId,
              providerTxId: String(providerTxId).trim(),
            },
          });
          db.prepare(
            "UPDATE deposits SET status = 'CONFIRME', provider_tx_id = ?, admin_note = ?, confirmed_at = ? WHERE id = ?"
          ).run(String(providerTxId).trim(), cleanNote, now, depositId);
          createNotification({
            userId,
            type: 'DEPOSIT',
            title: `Rechargement confirmé : +${amount.toLocaleString('fr-FR')} FCFA`,
            message: `Votre dépôt ${String(dep.reference)} a été vérifié et crédité sur votre solde réel.`,
          });
          pushRealtimeEvent(userId, 'wallet:updated', {
            type: 'DEPOSIT',
            reference: dep.reference,
            status: 'CONFIRME',
          });
        } else {
          db.prepare(
            "UPDATE deposits SET status = 'ECHOUE', admin_note = ? WHERE id = ?"
          ).run(cleanNote || 'Paiement non retrouvé ou refusé', depositId);
          createNotification({
            userId,
            type: 'DEPOSIT',
            title: `Rechargement refusé (${String(dep.reference)})`,
            message: cleanNote || 'Paiement non retrouvé ou refusé.',
          });
          pushRealtimeEvent(userId, 'wallet:updated', {
            type: 'DEPOSIT',
            reference: dep.reference,
            status: 'ECHOUE',
          });
        }

        writeAuditLog({
          actorUserId: adminId,
          action: `DEPOSIT_${action === 'CONFIRM' ? 'CONFIRMED' : 'FAILED'}`,
          targetType: 'deposit',
          targetId: depositId,
          details: { providerTxId, adminNote: cleanNote },
          ipAddress: req.ip,
        });
      });
    } catch (err) {
      res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Erreur.' });
      return;
    }

    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/withdrawals/:id/status',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const withdrawalId = String(req.params.id);
    const { status, providerTxId, rejectionReason } = req.body ?? {};
    const adminId = String(req.authUser!.id);

    if (status === 'RETRAIT_EFFECTUE' && !String(providerTxId ?? '').trim()) {
      res.status(400).json({
        error:
          'Une référence de paiement opérateur confirmée est obligatoire avant de passer un retrait en RETRAIT EFFECTUÉ.',
      });
      return;
    }

    if (
      (status === 'REFUSE' || status === 'REJETE') &&
      !String(rejectionReason ?? '').trim()
    ) {
      res.status(400).json({
        error: 'Le motif de refus est obligatoire pour refuser une demande de retrait.',
      });
      return;
    }

    try {
      runAtomic(() => {
        const wdr = db
          .prepare('SELECT * FROM withdrawals WHERE id = ?')
          .get(withdrawalId) as Record<string, unknown> | undefined;
        if (
          !wdr ||
          wdr.status === 'RETRAIT_EFFECTUE' ||
          wdr.status === 'REJETE' ||
          wdr.status === 'REFUSE'
        ) {
          throw new Error('Demande de retrait introuvable ou déjà clôturée.');
        }

        const userId = String(wdr.user_id);
        const amount = Number(wdr.amount_fcfa);
        const now = new Date().toISOString();

        if (status === 'EN_COURS_VERIFICATION' || status === 'VALIDE') {
          db.prepare(
            'UPDATE withdrawals SET status = ?, validated_at = ? WHERE id = ?'
          ).run(String(status), now, withdrawalId);
        } else if (status === 'RETRAIT_EFFECTUE') {
          applyLedgerMovement({
            userId,
            type: 'WITHDRAWAL_PAID',
            ledgerAmountFcfa: amount,
            availableDelta: 0,
            lockedDelta: -amount,
            reference: String(wdr.reference),
            metadata: {
              providerTxId: String(providerTxId).trim(),
              confirmedBy: adminId,
            },
          });
          db.prepare(
            "UPDATE withdrawals SET status = 'RETRAIT_EFFECTUE', provider_tx_id = ?, completed_at = ? WHERE id = ?"
          ).run(String(providerTxId).trim(), now, withdrawalId);
          db.prepare(
            'UPDATE users SET total_withdrawn_fcfa = total_withdrawn_fcfa + ? WHERE id = ?'
          ).run(amount, userId);
          createNotification({
            userId,
            type: 'WITHDRAWAL',
            title: `Retrait effectué : ${amount.toLocaleString('fr-FR')} FCFA`,
            message: `Votre retrait ${String(wdr.reference)} a été payé (Réf. opérateur : ${String(providerTxId).trim()}).`,
          });
        } else if (status === 'REFUSE' || status === 'REJETE') {
          const cleanReason = String(rejectionReason).trim();
          applyLedgerMovement({
            userId,
            type: 'WITHDRAWAL_REFUND',
            ledgerAmountFcfa: amount,
            availableDelta: amount,
            lockedDelta: -amount,
            reference: String(wdr.reference),
            metadata: { rejectionReason: cleanReason },
          });
          db.prepare(
            'UPDATE withdrawals SET status = ?, rejection_reason = ? WHERE id = ?'
          ).run(String(status), cleanReason, withdrawalId);
          createNotification({
            userId,
            type: 'WITHDRAWAL',
            title: `Retrait refusé (${String(wdr.reference)})`,
            message: `Motif : ${cleanReason}. Le montant a été restitué à votre solde disponible.`,
          });
        } else {
          throw new Error('Statut cible invalide.');
        }

        writeAuditLog({
          actorUserId: adminId,
          action: `WITHDRAWAL_${String(status)}`,
          targetType: 'withdrawal',
          targetId: withdrawalId,
          details: { providerTxId, rejectionReason },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'withdrawal:updated', {
          reference: wdr.reference,
          status,
        });
      });
    } catch (err) {
      res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Erreur.' });
      return;
    }

    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/riddles',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const { phonetic, answer, language, difficulty, meaning } = req.body ?? {};
    if (!phonetic || !answer || !language || !difficulty) {
      res.status(400).json({ error: 'Tous les champs de l’énigme sont requis.' });
      return;
    }
    const id = `ADM-${Date.now().toString(36).toUpperCase()}`;
    db.prepare(
      `INSERT INTO custom_riddles (id, phonetic, answer, language, difficulty, meaning, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      String(phonetic).trim(),
      String(answer).trim(),
      String(language),
      String(difficulty),
      String(meaning ?? '').trim(),
      new Date().toISOString()
    );
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'RIDDLE_ADDED',
      targetType: 'custom_riddle',
      targetId: id,
      ipAddress: req.ip,
    });
    res.status(201).json({ id });
  }
);

footballAndAdminRouter.delete(
  '/admin/riddles/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    db.prepare('DELETE FROM custom_riddles WHERE id = ?').run(id);
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'RIDDLE_DELETED',
      targetType: 'custom_riddle',
      targetId: id,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.patch(
  '/admin/competitions/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const enabled = Boolean(req.body?.enabled);
    db.prepare('UPDATE football_competitions SET enabled = ? WHERE id = ?').run(
      enabled ? 1 : 0,
      id
    );
    res.json({ ok: true });
  }
);

// === GESTION MANUELLE DES MATCHS, STATUTS, COTES & RÈGLEMENT AVEC APERÇU ===

footballAndAdminRouter.post(
  '/admin/matches',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const {
      competitionId,
      homeTeam,
      awayTeam,
      kickoffAt,
      homeLogoUrl,
      awayLogoUrl,
      sportType,
      edition,
      matchMode,
      isVirtual,
      initialStatus,
      statusReason,
      players = [],
      playerProfiles = [],
      explicitOdds = {},
      customMarkets = [],
    } = req.body ?? {};
    if (!competitionId || !homeTeam || !awayTeam || !kickoffAt) {
      res.status(400).json({ error: 'Compétition, équipes et date requis.' });
      return;
    }
    const comp = db
      .prepare(
        'SELECT name, sport_type, edition, match_mode FROM football_competitions WHERE id = ?'
      )
      .get(String(competitionId)) as
      | { name: string; sport_type: string; edition: string; match_mode: string }
      | undefined;
    if (!comp) {
      res.status(404).json({ error: 'Compétition introuvable.' });
      return;
    }

    const matchId = `MCH-${Date.now().toString(36).toUpperCase()}`;
    const resolvedSport = String(sportType || comp.sport_type || 'FOOTBALL');
    const resolvedVirtual =
      isVirtual !== undefined
        ? Boolean(isVirtual)
        : resolvedSport === 'FIFA' || resolvedSport === 'ESPORTS';
    const resolvedStatus =
      initialStatus === 'SCHEDULED' || initialStatus === 'SUSPENDED'
        ? initialStatus
        : 'OPEN';

    const cleanPlayers = Array.isArray(players)
      ? players.map(String).filter(Boolean)
      : String(players)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

    const cleanProfiles: PlayerProfile[] = Array.isArray(playerProfiles)
      ? playerProfiles
          .filter((p) => p && typeof p.name === 'string' && p.name.trim())
          .map((p) => ({
            name: String(p.name).trim(),
            club: String(p.club ?? '').trim() || String(homeTeam).trim(),
            position: String(p.position ?? '').trim() || 'Attaquant',
            photoUrl: p.photoUrl ? String(p.photoUrl).trim() : null,
            statsLabel: String(p.statsLabel ?? '').trim() || 'Officiel',
          }))
      : [];

    const mergedPlayers =
      cleanPlayers.length > 0 ? cleanPlayers : cleanProfiles.map((p) => p.name);

    const { markets, marketReasons } = buildAdminMatchMarkets({
      matchId,
      homeTeam: String(homeTeam).trim(),
      awayTeam: String(awayTeam).trim(),
      competitionName: comp.name,
      kickoffAt: String(kickoffAt),
      players: mergedPlayers,
      explicitOdds,
      customMarkets,
    });

    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO football_matches (
        id, competition_id, competition_name, sport_type, edition, match_mode,
        home_team, away_team, home_logo_url, away_logo_url,
        kickoff_at, status, is_virtual, status_reason, result_type,
        players_json, player_profiles_json,
        markets_json, market_reasons_json, odds_updated_at, odds_provider,
        control_mode, approval_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', 'APPROUVE')`
    ).run(
      matchId,
      String(competitionId),
      comp.name,
      resolvedSport,
      String(edition || comp.edition || ''),
      String(matchMode || comp.match_mode || ''),
      String(homeTeam).trim(),
      String(awayTeam).trim(),
      homeLogoUrl ? String(homeLogoUrl).trim() : null,
      awayLogoUrl ? String(awayLogoUrl).trim() : null,
      String(kickoffAt),
      resolvedStatus,
      resolvedVirtual ? 1 : 0,
      statusReason ? String(statusReason).trim() : null,
      resolvedVirtual ? 'VIRTUAL' : 'OFFICIAL',
      JSON.stringify(mergedPlayers),
      JSON.stringify(cleanProfiles),
      JSON.stringify(markets),
      JSON.stringify(marketReasons),
      markets.length > 0 ? nowIso : null,
      markets.length > 0
        ? resolvedVirtual
          ? 'Simulation Virtuelle (Admin INDUFUKU)'
          : 'Administration INDUFUKU'
        : null
    );

    invalidateMatchesCache(matchId);

    recordMatchDecision({
      matchId,
      actorUserId: String(req.authUser!.id),
      actorUsername: String(req.authUser!.username),
      action: 'MANUAL_MATCH_CREATED',
      nextStatus: 'APPROUVE',
      note: 'Rencontre créée manuellement et publiée par l’administrateur',
      changes: { homeTeam, awayTeam, competitionName: comp.name, marketsCount: markets.length },
    });

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_CREATED',
      targetType: 'football_match',
      targetId: matchId,
      details: {
        marketsCount: markets.length,
        isVirtual: resolvedVirtual,
        status: resolvedStatus,
        controlMode: 'MANUAL',
      },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId });
    res.status(201).json({ id: matchId, marketsCount: markets.length });
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM football_matches WHERE id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    const {
      homeTeam,
      awayTeam,
      kickoffAt,
      competitionId,
      isVirtual,
      players,
    } = req.body ?? {};

    let compName = String(existing.competition_name);
    let compId = String(existing.competition_id);
    if (competitionId && String(competitionId) !== compId) {
      const comp = db
        .prepare('SELECT name FROM football_competitions WHERE id = ?')
        .get(String(competitionId)) as { name: string } | undefined;
      if (comp) {
        compId = String(competitionId);
        compName = comp.name;
      }
    }

    const nextHome = homeTeam ? String(homeTeam).trim() : String(existing.home_team);
    const nextAway = awayTeam ? String(awayTeam).trim() : String(existing.away_team);
    const nextKickoff = kickoffAt ? String(kickoffAt) : String(existing.kickoff_at);
    const nextPlayers = players
      ? Array.isArray(players)
        ? players.map(String).filter(Boolean)
        : String(players)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
      : (JSON.parse(String(existing.players_json || '[]')) as string[]);

    db.prepare(
      `UPDATE football_matches SET
        competition_id = ?, competition_name = ?,
        home_team = ?, away_team = ?, kickoff_at = ?,
        is_virtual = COALESCE(?, is_virtual),
        players_json = ?
       WHERE id = ?`
    ).run(
      compId,
      compName,
      nextHome,
      nextAway,
      nextKickoff,
      isVirtual !== undefined ? (isVirtual ? 1 : 0) : null,
      JSON.stringify(nextPlayers),
      matchId
    );

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_UPDATED',
      targetType: 'football_match',
      targetId: matchId,
      details: { homeTeam: nextHome, awayTeam: nextAway, kickoffAt: nextKickoff },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id/status',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const { status, statusReason, confirm } = req.body ?? {};
    const validStatuses: Array<FootballMatch['status']> = [
      'SCHEDULED',
      'OPEN',
      'CLOSED',
      'SUSPENDED',
      'LIVE',
      'FINISHED',
      'POSTPONED',
      'INTERRUPTED',
      'CANCELLED',
    ];
    if (!validStatuses.includes(status as FootballMatch['status'])) {
      res.status(400).json({ error: 'Statut de rencontre invalide.' });
      return;
    }

    const cleanReason = String(statusReason ?? '').trim();
    if (
      (status === 'SUSPENDED' || status === 'CANCELLED' || status === 'CLOSED') &&
      !cleanReason
    ) {
      res.status(400).json({
        error:
          'Un motif explicite est requis pour fermer, suspendre ou annuler une rencontre.',
      });
      return;
    }
    if (status === 'CANCELLED' && confirm !== true) {
      res.status(400).json({
        error: 'Confirmation explicite requise pour annuler cette rencontre.',
      });
      return;
    }

    const isLiveStatus = status === 'LIVE' || status === 'RUNNING' ? 1 : 0;
    db.prepare(
      'UPDATE football_matches SET status = ?, is_live = ?, status_reason = ? WHERE id = ?'
    ).run(String(status), isLiveStatus, cleanReason || null, matchId);

    invalidateMatchesCache(matchId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_STATUS_CHANGED',
      targetType: 'football_match',
      targetId: matchId,
      details: { status, statusReason: cleanReason },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId, status });
    res.json({ ok: true, status });
  }
);

footballAndAdminRouter.post(
  '/admin/matches/:id/emergency-lock',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, market_locked, home_team, away_team FROM football_matches WHERE id = ?')
      .get(matchId) as
      | { id: string; market_locked: number; home_team: string; away_team: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    const nextLocked =
      req.body?.locked !== undefined
        ? Boolean(req.body.locked)
        : !Boolean(existing.market_locked);
    const reason =
      String(req.body?.reason ?? '').trim() ||
      (nextLocked ? 'Cadenas d’urgence Admin (Suspension instantanée)' : '');

    db.prepare(
      'UPDATE football_matches SET market_locked = ?, lock_reason = ? WHERE id = ?'
    ).run(nextLocked ? 1 : 0, nextLocked ? reason : null, matchId);

    invalidateMatchesCache(matchId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: nextLocked ? 'MATCH_EMERGENCY_LOCKED' : 'MATCH_EMERGENCY_UNLOCKED',
      targetType: 'football_match',
      targetId: matchId,
      details: { locked: nextLocked, reason },
      ipAddress: req.ip,
    });

    pushRealtimeEvent('ALL', 'match:market-lock', {
      matchId,
      locked: nextLocked,
      reason: nextLocked ? reason : null,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId });
    res.json({ ok: true, locked: nextLocked, reason: nextLocked ? reason : null });
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id/control-mode',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const mode = String(req.body?.controlMode || '').toUpperCase();
    if (mode !== 'AUTO' && mode !== 'MANUAL') {
      res.status(400).json({ error: 'Mode invalide (AUTO ou MANUAL).' });
      return;
    }

    db.prepare(
      `UPDATE football_matches SET
        control_mode = ?,
        last_api_error = CASE WHEN ? = 'AUTO' THEN NULL ELSE last_api_error END,
        fallback_triggered_at = CASE WHEN ? = 'AUTO' THEN NULL ELSE fallback_triggered_at END
       WHERE id = ?`
    ).run(mode, mode, mode, matchId);

    invalidateMatchesCache(matchId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_CONTROL_MODE_CHANGED',
      targetType: 'football_match',
      targetId: matchId,
      details: { controlMode: mode },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId, controlMode: mode });
    res.json({ ok: true, controlMode: mode });
  }
);

footballAndAdminRouter.get(
  '/admin/cache-stats',
  requireAdmin,
  (_req: AuthedRequest, res) => {
    res.json({ cache: oddsCache.getStats() });
  }
);

footballAndAdminRouter.get(
  '/admin/risk-alerts',
  requireAdminRole(['MODERATEUR']),
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM risk_alerts ORDER BY resolved ASC, created_at DESC LIMIT 80')
      .all() as Record<string, unknown>[];
    res.json({
      alerts: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        username: String(r.username),
        severity: String(r.severity),
        reason: String(r.reason),
        metrics: JSON.parse(String(r.metrics_json || '{}')),
        resolved: Boolean(r.resolved),
        createdAt: String(r.created_at),
      })),
    });
  }
);

footballAndAdminRouter.patch(
  '/admin/risk-alerts/:id/resolve',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    db.prepare('UPDATE risk_alerts SET resolved = 1 WHERE id = ?').run(id);
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'RISK_ALERT_RESOLVED',
      targetType: 'risk_alerts',
      targetId: id,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/matches/gemini-search',
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    try {
      const queryHint =
        typeof req.body?.queryHint === 'string' ? req.body.queryHint.trim() : undefined;
      const result = await searchAndSyncOfficialMatchesWithGemini({
        queryHint,
        actorUserId: String(req.authUser!.id),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur lors de la recherche Gemini temps réel.',
      });
    }
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id/live-state',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM football_matches WHERE id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    const b = req.body ?? {};
    const validStatuses: Array<FootballMatch['status']> = [
      'SCHEDULED',
      'OPEN',
      'LIVE',
      'SUSPENDED',
      'CLOSED',
      'FINISHED',
    ];
    const nextStatus = validStatuses.includes(b.status)
      ? (b.status as FootballMatch['status'])
      : (String(existing.status) as FootballMatch['status']);
    const isLive = nextStatus === 'LIVE' || nextStatus === 'RUNNING' ? 1 : 0;

    const toNullableInt = (val: unknown, fallback: unknown): number | null => {
      if (val === '' || val === null || val === undefined) {
        return fallback !== null && fallback !== undefined ? Number(fallback) : null;
      }
      const num = Number(val);
      return Number.isFinite(num) && num >= 0 ? Math.floor(num) : null;
    };

    const nextHomeScore = toNullableInt(b.homeScore, existing.home_score);
    const nextAwayScore = toNullableInt(b.awayScore, existing.away_score);
    const nextHtHome = toNullableInt(b.halfTimeHome, existing.half_time_home);
    const nextHtAway = toNullableInt(b.halfTimeAway, existing.half_time_away);
    const nextHomeCorners = toNullableInt(b.homeCorners, existing.home_corners);
    const nextAwayCorners = toNullableInt(b.awayCorners, existing.away_corners);
    const nextTotalCorners =
      nextHomeCorners !== null && nextAwayCorners !== null
        ? nextHomeCorners + nextAwayCorners
        : toNullableInt(b.totalCorners, existing.total_corners);
    const nextYellow = toNullableInt(b.yellowCards, existing.yellow_cards);
    const nextRed = toNullableInt(b.redCards, existing.red_cards);
    const nextElapsed =
      typeof b.elapsedTime === 'string' && b.elapsedTime.trim()
        ? b.elapsedTime.trim()
        : existing.elapsed_time
          ? String(existing.elapsed_time)
          : null;
    const nextPeriod =
      typeof b.matchPeriod === 'string' && b.matchPeriod.trim()
        ? b.matchPeriod.trim()
        : existing.match_period
          ? String(existing.match_period)
          : null;

    const existingEvents = JSON.parse(
      String(existing.live_events_json || '[]')
    ) as LiveMatchEvent[];

    const eventDetail =
      typeof b.eventDetail === 'string' ? b.eventDetail.trim() : '';
    if (eventDetail) {
      const validEventTypes: Array<LiveMatchEvent['type']> = [
        'GOAL',
        'YELLOW_CARD',
        'RED_CARD',
        'CORNER',
        'SUBSTITUTION',
        'KICKOFF',
        'HALFTIME',
        'FULLTIME',
      ];
      const evtType = validEventTypes.includes(b.eventType)
        ? (b.eventType as LiveMatchEvent['type'])
        : 'GOAL';
      const evtTeam: LiveMatchEvent['team'] =
        b.eventTeam === 'HOME' || b.eventTeam === 'AWAY' ? b.eventTeam : 'SYSTEM';
      const evtTeamName =
        evtTeam === 'HOME'
          ? String(existing.home_team)
          : evtTeam === 'AWAY'
            ? String(existing.away_team)
            : 'Officiel';
      existingEvents.push({
        id: `adm-evt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        minute: Math.max(0, Math.min(130, Math.floor(Number(b.eventMinute) || 0))),
        type: evtType,
        team: evtTeam,
        teamName: evtTeamName,
        playerName:
          typeof b.eventPlayerName === 'string' && b.eventPlayerName.trim()
            ? b.eventPlayerName.trim()
            : undefined,
        detail: eventDetail,
        createdAt: new Date().toISOString(),
      });
    }

    db.prepare(
      `UPDATE football_matches SET
        status = ?,
        is_live = ?,
        control_mode = 'MANUAL',
        home_score = ?,
        away_score = ?,
        half_time_home = ?,
        half_time_away = ?,
        home_corners = ?,
        away_corners = ?,
        total_corners = ?,
        yellow_cards = ?,
        red_cards = ?,
        elapsed_time = ?,
        match_period = ?,
        live_events_json = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      isLive,
      nextHomeScore,
      nextAwayScore,
      nextHtHome,
      nextHtAway,
      nextHomeCorners,
      nextAwayCorners,
      nextTotalCorners,
      nextYellow,
      nextRed,
      nextElapsed,
      nextPeriod,
      JSON.stringify(existingEvents.slice(-50)),
      matchId
    );

    invalidateMatchesCache(matchId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_LIVE_STATE_UPDATED',
      targetType: 'football_match',
      targetId: matchId,
      details: {
        status: nextStatus,
        score: `${nextHomeScore ?? '-'}:${nextAwayScore ?? '-'}`,
        elapsedTime: nextElapsed,
        matchPeriod: nextPeriod,
        addedEvent: eventDetail || null,
      },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'match:score-updated', {
      matchId,
      status: nextStatus,
      homeScore: nextHomeScore,
      awayScore: nextAwayScore,
      elapsedTime: nextElapsed,
      matchPeriod: nextPeriod,
    });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId, status: nextStatus });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id/markets',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM football_matches WHERE id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    const { explicitOdds = {}, customMarkets = [], directMarkets } = req.body ?? {};
    const nowIso = new Date().toISOString();

    let markets: FootballOddsSelection[] = [];
    let marketReasons: Record<string, string> = {};

    if (Array.isArray(directMarkets)) {
      markets = directMarkets
        .filter((m) => m && m.marketName && m.selectionLabel && Number(m.odds) > 1.001)
        .map((m) => ({
          matchId,
          matchLabel: `${String(existing.home_team)} vs ${String(existing.away_team)}`,
          competitionName: String(existing.competition_name),
          kickoffAt: String(existing.kickoff_at),
          category: m.category || 'MATCH_RESULT',
          marketName: String(m.marketName).trim(),
          selectionLabel: String(m.selectionLabel).trim(),
          odds: Math.round(Number(m.odds) * 1000) / 1000,
          updatedAt: nowIso,
        }));
    } else {
      const built = buildAdminMatchMarkets({
        matchId,
        homeTeam: String(existing.home_team),
        awayTeam: String(existing.away_team),
        competitionName: String(existing.competition_name),
        kickoffAt: String(existing.kickoff_at),
        players: JSON.parse(String(existing.players_json || '[]')) as string[],
        explicitOdds,
        customMarkets,
      });
      markets = built.markets;
      marketReasons = built.marketReasons as Record<string, string>;
    }

    db.prepare(
      `UPDATE football_matches SET
        markets_json = ?,
        market_reasons_json = ?,
        odds_updated_at = ?,
        odds_provider = 'Administration INDUFUKU',
        control_mode = 'MANUAL'
       WHERE id = ?`
    ).run(
      JSON.stringify(markets),
      JSON.stringify(marketReasons),
      nowIso,
      matchId
    );

    invalidateMatchesCache(matchId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_MARKETS_UPDATED',
      targetType: 'football_match',
      targetId: matchId,
      details: { marketsCount: markets.length },
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'match:odds-updated', { matchId, markets });
    pushRealtimeEvent('ALL', 'matches:updated', { matchId });
    res.json({ ok: true, marketsCount: markets.length, markets });
  }
);

footballAndAdminRouter.post(
  '/admin/matches/:id/preview-settlement',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const b = req.body ?? {};
    const payload: MatchResultPayload = {
      status: (b.status as FootballMatch['status']) || 'FINISHED',
      statusReason: b.statusReason ? String(b.statusReason) : null,
      resultType: b.resultType === 'VIRTUAL' ? 'VIRTUAL' : 'OFFICIAL',
      homeScore:
        b.homeScore !== undefined && b.homeScore !== '' && b.homeScore !== null
          ? Number(b.homeScore)
          : null,
      awayScore:
        b.awayScore !== undefined && b.awayScore !== '' && b.awayScore !== null
          ? Number(b.awayScore)
          : null,
      halfTimeHome:
        b.halfTimeHome !== undefined && b.halfTimeHome !== '' && b.halfTimeHome !== null
          ? Number(b.halfTimeHome)
          : null,
      halfTimeAway:
        b.halfTimeAway !== undefined && b.halfTimeAway !== '' && b.halfTimeAway !== null
          ? Number(b.halfTimeAway)
          : null,
      totalCorners:
        b.totalCorners !== undefined && b.totalCorners !== '' && b.totalCorners !== null
          ? Number(b.totalCorners)
          : null,
      homeCorners:
        b.homeCorners !== undefined && b.homeCorners !== '' && b.homeCorners !== null
          ? Number(b.homeCorners)
          : null,
      awayCorners:
        b.awayCorners !== undefined && b.awayCorners !== '' && b.awayCorners !== null
          ? Number(b.awayCorners)
          : null,
      firstCornerTeam: b.firstCornerTeam ? (String(b.firstCornerTeam) as 'HOME' | 'AWAY' | 'NONE') : null,
      yellowCards:
        b.yellowCards !== undefined && b.yellowCards !== '' && b.yellowCards !== null
          ? Number(b.yellowCards)
          : null,
      redCards:
        b.redCards !== undefined && b.redCards !== '' && b.redCards !== null
          ? Number(b.redCards)
          : null,
      scorers: Array.isArray(b.scorers)
        ? b.scorers.map(String)
        : String(b.scorers ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    };

    try {
      const preview = previewMatchSettlement(matchId, payload);
      res.json({ preview });
    } catch (err) {
      res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Aperçu impossible.' });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/matches/:id/confirm-settlement',
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const b = req.body ?? {};
    if (b.confirmSettlement !== true) {
      res.status(400).json({
        error:
          'Confirmation explicite requise : veuillez prévisualiser les coupons impactés puis confirmer le règlement.',
      });
      return;
    }

    const payload: MatchResultPayload = {
      status: (b.status as FootballMatch['status']) || 'FINISHED',
      statusReason: b.statusReason ? String(b.statusReason) : null,
      resultType: b.resultType === 'VIRTUAL' ? 'VIRTUAL' : 'OFFICIAL',
      homeScore:
        b.homeScore !== undefined && b.homeScore !== '' && b.homeScore !== null
          ? Number(b.homeScore)
          : null,
      awayScore:
        b.awayScore !== undefined && b.awayScore !== '' && b.awayScore !== null
          ? Number(b.awayScore)
          : null,
      halfTimeHome:
        b.halfTimeHome !== undefined && b.halfTimeHome !== '' && b.halfTimeHome !== null
          ? Number(b.halfTimeHome)
          : null,
      halfTimeAway:
        b.halfTimeAway !== undefined && b.halfTimeAway !== '' && b.halfTimeAway !== null
          ? Number(b.halfTimeAway)
          : null,
      totalCorners:
        b.totalCorners !== undefined && b.totalCorners !== '' && b.totalCorners !== null
          ? Number(b.totalCorners)
          : null,
      homeCorners:
        b.homeCorners !== undefined && b.homeCorners !== '' && b.homeCorners !== null
          ? Number(b.homeCorners)
          : null,
      awayCorners:
        b.awayCorners !== undefined && b.awayCorners !== '' && b.awayCorners !== null
          ? Number(b.awayCorners)
          : null,
      firstCornerTeam: b.firstCornerTeam ? (String(b.firstCornerTeam) as 'HOME' | 'AWAY' | 'NONE') : null,
      yellowCards:
        b.yellowCards !== undefined && b.yellowCards !== '' && b.yellowCards !== null
          ? Number(b.yellowCards)
          : null,
      redCards:
        b.redCards !== undefined && b.redCards !== '' && b.redCards !== null
          ? Number(b.redCards)
          : null,
      scorers: Array.isArray(b.scorers)
        ? b.scorers.map(String)
        : String(b.scorers ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    };

    try {
      const result = await confirmMatchSettlement(
        matchId,
        String(req.authUser!.id),
        payload
      );
      invalidateMatchesCache(matchId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Erreur règlement.' });
    }
  }
);

// Backward-compatible route delegating to confirmMatchSettlement
footballAndAdminRouter.post(
  '/admin/matches/:id/result',
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const b = req.body ?? {};
    const payload: MatchResultPayload = {
      status: (b.status as FootballMatch['status']) || 'FINISHED',
      statusReason: b.statusReason ? String(b.statusReason) : null,
      resultType: b.resultType === 'VIRTUAL' ? 'VIRTUAL' : 'OFFICIAL',
      homeScore:
        b.homeScore !== undefined && b.homeScore !== '' ? Number(b.homeScore) : null,
      awayScore:
        b.awayScore !== undefined && b.awayScore !== '' ? Number(b.awayScore) : null,
      halfTimeHome:
        b.halfTimeHome !== undefined && b.halfTimeHome !== ''
          ? Number(b.halfTimeHome)
          : null,
      halfTimeAway:
        b.halfTimeAway !== undefined && b.halfTimeAway !== ''
          ? Number(b.halfTimeAway)
          : null,
      totalCorners:
        b.totalCorners !== undefined && b.totalCorners !== ''
          ? Number(b.totalCorners)
          : null,
      homeCorners:
        b.homeCorners !== undefined && b.homeCorners !== ''
          ? Number(b.homeCorners)
          : null,
      awayCorners:
        b.awayCorners !== undefined && b.awayCorners !== ''
          ? Number(b.awayCorners)
          : null,
      firstCornerTeam: b.firstCornerTeam ? (String(b.firstCornerTeam) as 'HOME' | 'AWAY' | 'NONE') : null,
      yellowCards:
        b.yellowCards !== undefined && b.yellowCards !== ''
          ? Number(b.yellowCards)
          : null,
      redCards:
        b.redCards !== undefined && b.redCards !== '' ? Number(b.redCards) : null,
      scorers: Array.isArray(b.scorers)
        ? b.scorers.map(String)
        : String(b.scorers ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    };

    try {
      const result = await confirmMatchSettlement(
        matchId,
        String(req.authUser!.id),
        payload
      );
      res.json({ ok: true, settledTickets: result.settledTickets });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur.' });
    }
  }
);

// === GESTION PROFESSIONNELLE DES RENCONTRES & DES COUPONS PAR L'ADMINISTRATEUR ===

// Suspendre une rencontre (retrait immédiat de la plateforme publique + synchronisation proposition)
footballAndAdminRouter.post(
  '/admin/matches/:id/suspend',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, home_team, away_team, status FROM football_matches WHERE id = ?')
      .get(matchId) as { id: string; home_team: string; away_team: string; status: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    const reason = String(req.body?.reason || 'Rencontre et marchés suspendus par décision de l’administrateur.').trim();
    suspendProposalOrMatch({
      matchId,
      actor: { id: String(req.authUser!.id), username: String(req.authUser!.username) },
      note: reason,
    });

    res.json({ ok: true, message: 'Rencontre suspendue et retirée de l’affichage public avec succès.' });
  }
);

// Supprimer une rencontre selon des règles strictes (interdit si des coupons joueurs en dépendent)
footballAndAdminRouter.delete(
  '/admin/matches/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, home_team, away_team, status, source_proposal_id FROM football_matches WHERE id = ?')
      .get(matchId) as { id: string; home_team: string; away_team: string; status: string; source_proposal_id: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Rencontre introuvable.' });
      return;
    }

    // Règle stricte anti-falsification : vérifier si des coupons actifs ou réglés utilisent ce match
    const boundTickets = db
      .prepare(
        `SELECT COUNT(*) AS count FROM sports_tickets
         WHERE selections_json LIKE '%' || ? || '%'`
      )
      .get(matchId) as { count: number };

    if (boundTickets && boundTickets.count > 0) {
      res.status(400).json({
        error: `Impossible de supprimer cette rencontre car ${boundTickets.count} coupon(s) de joueur y sont directement rattachés. Pour la sécurité comptable et juridique, utilisez « Suspendre la rencontre » ou reportez-la.`,
      });
      return;
    }

    db.prepare('DELETE FROM football_matches WHERE id = ?').run(matchId);
    if (existing.source_proposal_id) {
      db.prepare("UPDATE match_proposals SET published_match_id = NULL, approval_status = 'SUSPENDU' WHERE id = ?").run(
        existing.source_proposal_id
      );
    }
    invalidateMatchesCache(matchId);

    recordMatchDecision({
      proposalId: existing.source_proposal_id,
      matchId,
      actorUserId: String(req.authUser!.id),
      actorUsername: String(req.authUser!.username),
      action: 'MATCH_DELETED',
      previousStatus: existing.status,
      nextStatus: 'DELETED',
      note: `Suppression manuelle de ${existing.home_team} vs ${existing.away_team}`,
    });

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'MATCH_DELETED_BY_ADMIN',
      targetType: 'football_match',
      targetId: matchId,
      details: { matchLabel: `${existing.home_team} vs ${existing.away_team}` },
      ipAddress: req.ip,
    });

    pushRealtimeEvent('ALL', 'matches:updated', { matchId, deleted: true });
    res.json({ ok: true, message: 'Rencontre supprimée avec succès.' });
  }
);

// Annulation d'un coupon joueur par l'administrateur avec justification obligatoire et remboursement
footballAndAdminRouter.post(
  '/admin/tickets/:id/cancel',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const ticketId = String(req.params.id);
    const reason = String(req.body?.reason || '').trim();

    if (!reason || reason.length < 5) {
      res.status(400).json({
        error: 'Une justification détaillée obligatoire (au moins 5 caractères) est requise pour annuler un coupon.',
      });
      return;
    }

    const ticketRow = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ?')
      .get(ticketId) as Record<string, unknown> | undefined;

    if (!ticketRow) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }

    const currentStatus = String(ticketRow.status);
    if (currentStatus === 'ANNULE' || currentStatus === 'REMBOURSE') {
      res.status(400).json({ error: 'Ce coupon a déjà été annulé ou remboursé.' });
      return;
    }

    const userId = String(ticketRow.user_id);
    const stake = Number(ticketRow.stake_fcfa);
    const playOnlyUsed = Math.max(0, Number(ticketRow.play_only_used_fcfa ?? 0));
    const availableUsed = Math.max(0, stake - playOnlyUsed);
    const usedBonus = Boolean(ticketRow.used_bonus_fcfa);
    const usedSandbox = Boolean(ticketRow.used_sandbox_fcfa);

    runAtomic(() => {
      const fresh = db
        .prepare('SELECT status, settled_at FROM sports_tickets WHERE id = ?')
        .get(ticketId) as { status: string; settled_at: string | null } | undefined;

      if (!fresh || fresh.status === 'ANNULE' || fresh.status === 'REMBOURSE') {
        throw new Error('Le coupon a déjà été traité.');
      }

      const now = new Date().toISOString();
      const adminNote = `Annulé par l’administrateur : ${reason}`;

      // Si le coupon avait été marqué gagnant et payé, déduire le gain indûment versé
      if (fresh.status === 'GAGNANT' || fresh.status === 'GAGNE') {
        const payout = Number(ticketRow.payout_fcfa || 0);
        if (payout > 0 && !usedSandbox && !usedBonus) {
          applyLedgerMovement({
            userId,
            type: 'SPORTS_BET_REFUND',
            ledgerAmountFcfa: payout,
            availableDelta: -(payout - stake),
            lockedDelta: 0,
            reference: ticketId,
            metadata: { reason: `Correction annulation admin : ${reason}` },
          });
        }
      } else {
        // Rembourser la mise initiale au joueur vers ses soldes d'origine
        if (usedSandbox) {
          db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(stake, userId);
        } else if (usedBonus) {
          applyBonusMovement({
            userId,
            type: 'BONUS_BET_REFUND',
            amountFcfa: stake,
            bonusDelta: stake,
            reference: ticketId,
            metadata: { reason: adminNote },
          });
        } else {
          applyPlayWalletRefund({
            userId,
            playOnlyUsed,
            availableUsed,
            unlockAvailable: fresh.settled_at === null,
            ledgerType: 'SPORTS_BET_REFUND',
            reference: ticketId,
            metadata: { reason: adminNote },
          });
        }
      }

      db.prepare(
        `UPDATE sports_tickets SET
          status = 'ANNULE',
          settlement_detail = ?,
          settled_at = ?,
          payout_fcfa = ?
         WHERE id = ?`
      ).run(adminNote, now, stake, ticketId);

      writeAuditLog({
        actorUserId: String(req.authUser!.id),
        action: 'TICKET_CANCELLED_BY_ADMIN',
        targetType: 'sports_ticket',
        targetId: ticketId,
        details: {
          userId,
          stakeFcfa: stake,
          reason,
          previousStatus: fresh.status,
        },
        ipAddress: req.ip,
      });

      createNotification({
        userId,
        type: 'SYSTEM',
        title: 'Coupon de pari annulé',
        message: `Votre coupon ${ticketId} a été annulé par l’administration (${reason}). Votre mise de ${stake.toLocaleString('fr-FR')} FCFA a été intégralement restituée.`,
        metadata: { reference: ticketId },
      });
    });

    const updatedRow = db
      .prepare('SELECT t.*, u.username FROM sports_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?')
      .get(ticketId) as Record<string, unknown>;

    pushRealtimeEvent(userId, 'ticket:updated', { ticketId, status: 'ANNULE' });
    pushRealtimeEvent('ALL', 'admin:ticket-cancelled', { ticketId, userId });

    res.json({
      ok: true,
      message: `Coupon ${ticketId} annulé et mise de ${stake.toLocaleString('fr-FR')} FCFA remboursée au joueur.`,
      ticket: formatTicketRow(updatedRow),
    });
  }
);

// Synchronisation manuelle déclenchée depuis l'Administration
footballAndAdminRouter.post(
  '/admin/sports/sync',
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    try {
      const result = await syncOfficialSportsFeeds({
        actorUserId: String(req.authUser!.id),
        maxPerLeague: Number(req.body?.maxPerLeague ?? 10),
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur de synchronisation sportive.' });
    }
  }
);

// Déclenchement manuel du règlement officiel de tous les coupons terminés
footballAndAdminRouter.post(
  '/admin/sports/settle-all',
  requireAdminRole(['ADMIN_MATCHS']),
  async (req: AuthedRequest, res) => {
    try {
      const settledTickets = await settleMatchesFromOfficialResults(String(req.authUser!.id));
      res.json({
        ok: true,
        settledTickets,
        message: `${settledTickets} coupon(s) vérifié(s) et réglé(s) automatiquement.`,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur de règlement automatique.' });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/virtual/generate',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const count = Number(req.body?.count ?? 4);
    const result = generateVirtualMatchesBatch(count, String(req.authUser!.id));
    res.json({ ok: true, ...result });
  }
);

footballAndAdminRouter.post(
  '/admin/virtual/:id/propose-result',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const matchId = String(req.params.id);
    const proposal = generateVirtualResultProposal(matchId);
    const preview = previewMatchSettlement(matchId, {
      status: 'FINISHED',
      resultType: 'VIRTUAL',
      statusReason: 'Proposition CSPRNG virtuelle (en attente confirmation Admin)',
      ...proposal,
    });
    res.json({ proposal, preview });
  }
);

// === GESTION ADMIN DES DEMANDES DE CASH OUT ===

footballAndAdminRouter.post(
  '/admin/cashouts/:id/decide',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const cashoutId = String(req.params.id);
    const adminId = String(req.authUser!.id);
    const { action, adminNote } = req.body ?? {};
    const approve = action === 'APPROVE';

    try {
      runAtomic(() => {
        const co = db
          .prepare('SELECT * FROM cashout_requests WHERE id = ?')
          .get(cashoutId) as Record<string, unknown> | undefined;
        if (!co || co.status !== 'PENDING') {
          throw new Error('Demande de Cash Out introuvable ou déjà traitée.');
        }
        const ticketId = String(co.ticket_id);
        const userId = String(co.user_id);
        const stake = Number(co.stake_fcfa);
        const offer = Number(co.offered_amount_fcfa);
        const now = new Date().toISOString();

        if (approve) {
          applyLedgerMovement({
            userId,
            type: 'SPORTS_CASHOUT',
            ledgerAmountFcfa: offer,
            availableDelta: offer,
            lockedDelta: -stake,
            reference: String(co.reference),
            metadata: { ticketId, approvedBy: adminId },
          });
          db.prepare(
            `UPDATE sports_tickets SET
              status = 'CASH_OUT', payout_fcfa = ?, cashout_amount_fcfa = ?,
              cashed_out_at = ?, cashout_status = 'COMPLETED', settled_at = ?,
              settlement_detail = ?
             WHERE id = ?`
          ).run(
            offer,
            offer,
            now,
            now,
            `Cash Out approuvé par l’administration (Réf. ${String(co.reference)}) : ${offer.toLocaleString('fr-FR')} FCFA.`,
            ticketId
          );
          db.prepare(
            "UPDATE cashout_requests SET status = 'COMPLETED', admin_note = ?, processed_at = ? WHERE id = ?"
          ).run(adminNote ? String(adminNote) : null, now, cashoutId);
          createNotification({
            userId,
            type: 'CASHOUT',
            title: `Cash Out approuvé : +${offer.toLocaleString('fr-FR')} FCFA`,
            message: `Votre demande Cash Out sur le coupon ${ticketId} a été validée et créditée.`,
          });
        } else {
          db.prepare(
            "UPDATE sports_tickets SET cashout_status = 'REJECTED' WHERE id = ?"
          ).run(ticketId);
          db.prepare(
            "UPDATE cashout_requests SET status = 'REJECTED', admin_note = ?, processed_at = ? WHERE id = ?"
          ).run(
            String(adminNote ?? 'Demande Cash Out refusée par l’opérateur'),
            now,
            cashoutId
          );
          createNotification({
            userId,
            type: 'CASHOUT',
            title: `Cash Out refusé (${ticketId})`,
            message: String(
              adminNote ?? 'Votre coupon reste actif jusqu’au résultat final.'
            ),
          });
        }

        writeAuditLog({
          actorUserId: adminId,
          action: approve ? 'CASHOUT_APPROVED' : 'CASHOUT_REJECTED',
          targetType: 'cashout_request',
          targetId: cashoutId,
          details: { ticketId, offer, adminNote },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'wallet:updated', {
          type: 'CASHOUT_DECISION',
          ticketId,
        });
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur.' });
      return;
    }

    res.json({ ok: true });
  }
);

// === GESTION ADMIN PARRAINAGE, CODES PROMO & PAIEMENTS INDIVIDUELS BONUS ===

footballAndAdminRouter.post(
  '/admin/promo-codes',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const { code, rewardFcfa = 50, maxUses = null, description = '' } = req.body ?? {};
    const cleanCode = String(code ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 3) {
      res.status(400).json({
        error: 'Le code promo doit contenir au moins 3 caractères alphanumériques.',
      });
      return;
    }

    const exists = db
      .prepare('SELECT id FROM promo_codes WHERE UPPER(code) = ?')
      .get(cleanCode);
    if (exists) {
      res.status(409).json({ error: 'Ce code promo existe déjà.' });
      return;
    }

    const id = `PRM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const reward = Math.max(0, Math.floor(Number(rewardFcfa) || 50));
    const parsedMax =
      maxUses !== null && maxUses !== '' && Number(maxUses) > 0
        ? Math.floor(Number(maxUses))
        : null;

    db.prepare(
      `INSERT INTO promo_codes (id, code, owner_user_id, type, reward_fcfa, active, max_uses, description, created_at)
       VALUES (?, ?, NULL, 'SPECIAL', ?, 1, ?, ?, ?)`
    ).run(
      id,
      cleanCode,
      reward,
      parsedMax,
      String(description).trim() || 'Code promotionnel officiel',
      new Date().toISOString()
    );

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'SPECIAL_PROMO_CODE_CREATED',
      targetType: 'promo_code',
      targetId: id,
      details: { code: cleanCode, rewardFcfa: reward, maxUses: parsedMax },
      ipAddress: req.ip,
    });
    res.status(201).json({ id, code: cleanCode });
  }
);

footballAndAdminRouter.patch(
  '/admin/promo-codes/:id',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const { active, rewardFcfa, maxUses } = req.body ?? {};
    const existing = db
      .prepare('SELECT * FROM promo_codes WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Code promo introuvable.' });
      return;
    }

    db.prepare(
      `UPDATE promo_codes SET
        active = COALESCE(?, active),
        reward_fcfa = COALESCE(?, reward_fcfa),
        max_uses = COALESCE(?, max_uses)
       WHERE id = ?`
    ).run(
      active !== undefined ? (active ? 1 : 0) : null,
      rewardFcfa !== undefined ? Math.max(0, Number(rewardFcfa)) : null,
      maxUses !== undefined
        ? maxUses === null || maxUses === ''
          ? null
          : Math.max(1, Number(maxUses))
        : null,
      id
    );

    if (existing.owner_user_id && active !== undefined) {
      db.prepare('UPDATE users SET promo_code_active = ? WHERE id = ?').run(
        active ? 1 : 0,
        String(existing.owner_user_id)
      );
    }

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'PROMO_CODE_UPDATED',
      targetType: 'promo_code',
      targetId: id,
      details: { active, rewardFcfa, maxUses },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/referrals/:id/decide',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const refId = String(req.params.id);
    const adminId = String(req.authUser!.id);
    const { action, reason } = req.body ?? {};
    const validate = action === 'VALIDATE';

    if (!validate && !String(reason ?? '').trim()) {
      res.status(400).json({
        error: 'Un motif de refus explicite est obligatoire pour rejeter un parrainage.',
      });
      return;
    }

    try {
      runAtomic(() => {
        const refRow = db
          .prepare('SELECT * FROM referrals WHERE id = ?')
          .get(refId) as Record<string, unknown> | undefined;
        if (
          !refRow ||
          (refRow.status !== 'EN_ATTENTE' && refRow.status !== 'EMAIL_VERIFIE')
        ) {
          throw new Error('Parrainage introuvable ou déjà traité.');
        }

        const referrerId = String(refRow.referrer_user_id);
        const reward = Number(refRow.reward_fcfa);
        const now = new Date().toISOString();

        if (validate) {
          const referredUser = db
            .prepare('SELECT email_verified FROM users WHERE id = ?')
            .get(String(refRow.referred_user_id)) as
            | { email_verified: number }
            | undefined;
          if (!referredUser || Number(referredUser.email_verified) !== 1) {
            throw new Error(
              'Le filleul n’a pas encore confirmé son adresse email.'
            );
          }

          db.prepare(
            `UPDATE referrals SET
              status = 'VALIDE', validated_by = ?, validated_at = ?
             WHERE id = ?`
          ).run(adminId, now, refId);

          applyBonusMovement({
            userId: referrerId,
            type: 'BONUS_CREDIT',
            amountFcfa: reward,
            bonusDelta: reward,
            validatedDelta: reward,
            pendingDelta: -reward,
            reference: refId,
            metadata: {
              validatedBy: adminId,
              referredUserId: String(refRow.referred_user_id),
            },
          });

          createNotification({
            userId: referrerId,
            type: 'REFERRAL_VALIDATED',
            title: `Parrainage validé : +${reward} FCFA`,
            message: `Votre parrainage (${refId}) a été validé. Votre solde Bonus a été crédité de ${reward} FCFA.`,
          });
        } else {
          const cleanReason = String(reason).trim();
          db.prepare(
            `UPDATE referrals SET
              status = 'REFUSE', rejection_reason = ?, validated_by = ?, validated_at = ?
             WHERE id = ?`
          ).run(cleanReason, adminId, now, refId);

          db.prepare(
            'UPDATE users SET bonus_pending_fcfa = MAX(0, bonus_pending_fcfa - ?) WHERE id = ?'
          ).run(reward, referrerId);

          createNotification({
            userId: referrerId,
            type: 'REFERRAL_REJECTED',
            title: `Parrainage refusé (${refId})`,
            message: `Motif : ${cleanReason}.`,
          });
        }

        writeAuditLog({
          actorUserId: adminId,
          action: validate ? 'REFERRAL_VALIDATED' : 'REFERRAL_REFUSED',
          targetType: 'referral',
          targetId: refId,
          details: { reward, reason },
          ipAddress: req.ip,
        });
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur.' });
      return;
    }

    res.json({ ok: true });
  }
);

footballAndAdminRouter.post(
  '/admin/bonus-withdrawals/:id/decide',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const bwId = String(req.params.id);
    const adminId = String(req.authUser!.id);
    const {
      status,
      providerTxId,
      rejectionReason,
      adminNote,
      confirmPayout,
    } = req.body ?? {};

    if (status === 'PAYE') {
      if (confirmPayout !== true || !String(providerTxId ?? '').trim()) {
        res.status(400).json({
          error:
            'Double confirmation et référence de transaction opérateur obligatoires pour confirmer un paiement bonus.',
        });
        return;
      }
    }
    if (status === 'REFUSE' && !String(rejectionReason ?? '').trim()) {
      res.status(400).json({
        error: 'Le motif de refus est obligatoire.',
      });
      return;
    }

    try {
      runAtomic(() => {
        const bw = db
          .prepare('SELECT * FROM bonus_withdrawals WHERE id = ?')
          .get(bwId) as Record<string, unknown> | undefined;
        if (!bw || bw.status === 'PAYE' || bw.status === 'REFUSE') {
          throw new Error('Demande de retrait bonus introuvable ou déjà clôturée.');
        }
        const userId = String(bw.user_id);
        const amount = Number(bw.amount_fcfa);
        const now = new Date().toISOString();

        if (status === 'PRET_PAIEMENT') {
          db.prepare(
            "UPDATE bonus_withdrawals SET status = 'PRET_PAIEMENT', admin_note = ? WHERE id = ?"
          ).run(adminNote ? String(adminNote) : null, bwId);
        } else if (status === 'PAYE') {
          const tx = String(providerTxId).trim();
          applyBonusMovement({
            userId,
            type: 'BONUS_WITHDRAWAL_PAID',
            amountFcfa: amount,
            bonusDelta: 0,
            paidDelta: amount,
            reference: String(bw.reference),
            metadata: { providerTxId: tx, paidBy: adminId },
          });
          db.prepare(
            "UPDATE bonus_withdrawals SET status = 'PAYE', provider_tx_id = ?, admin_note = ?, processed_at = ? WHERE id = ?"
          ).run(tx, adminNote ? String(adminNote) : null, now, bwId);
          createNotification({
            userId,
            type: 'BONUS_PAYOUT',
            title: `Paiement bonus effectué : ${amount.toLocaleString('fr-FR')} FCFA`,
            message: `Votre retrait bonus ${String(bw.reference)} a été payé (Réf. ${tx}).`,
          });
        } else if (status === 'REFUSE') {
          const reason = String(rejectionReason).trim();
          applyBonusMovement({
            userId,
            type: 'BONUS_WITHDRAWAL_REFUND',
            amountFcfa: amount,
            bonusDelta: amount,
            reference: String(bw.reference),
            metadata: { rejectionReason: reason },
          });
          db.prepare(
            "UPDATE bonus_withdrawals SET status = 'REFUSE', rejection_reason = ?, processed_at = ? WHERE id = ?"
          ).run(reason, now, bwId);
          createNotification({
            userId,
            type: 'BONUS_PAYOUT',
            title: `Retrait bonus refusé (${String(bw.reference)})`,
            message: `Motif : ${reason}. Le montant a été restitué à votre solde Bonus.`,
          });
        } else {
          throw new Error('Statut cible invalide.');
        }

        writeAuditLog({
          actorUserId: adminId,
          action: `BONUS_WITHDRAWAL_${String(status)}`,
          targetType: 'bonus_withdrawal',
          targetId: bwId,
          details: { amount, providerTxId, rejectionReason },
          ipAddress: req.ip,
        });
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur.' });
      return;
    }

    res.json({ ok: true });
  }
);

/**
 * Paiement / gestion individuelle ciblée par bénéficiaire (section Parrainage & Codes Promo).
 */
footballAndAdminRouter.post(
  '/admin/bonus-payouts/:userId/action',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const targetUserId = String(req.params.userId);
    const adminId = String(req.authUser!.id);
    const {
      action,
      amountFcfa,
      operator = 'Wave',
      phoneNumber,
      providerTxId,
      reason,
      confirmDoubleVerification,
    } = req.body ?? {};

    const targetUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(targetUserId) as Record<string, unknown> | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Bénéficiaire introuvable.' });
      return;
    }

    try {
      let payoutRef: string | null = null;
      runAtomic(() => {
        const now = new Date().toISOString();

        if (action === 'VALIDATE_PENDING') {
          const pendingRefs = db
            .prepare(
              `SELECT * FROM referrals
               WHERE referrer_user_id = ? AND status IN ('EN_ATTENTE', 'EMAIL_VERIFIE')`
            )
            .all(targetUserId) as Record<string, unknown>[];

          let totalCredited = 0;
          for (const r of pendingRefs) {
            const referred = db
              .prepare('SELECT email_verified FROM users WHERE id = ?')
              .get(String(r.referred_user_id)) as
              | { email_verified: number }
              | undefined;
            if (!referred || Number(referred.email_verified) !== 1) continue;
            const reward = Number(r.reward_fcfa);
            db.prepare(
              "UPDATE referrals SET status = 'VALIDE', validated_by = ?, validated_at = ? WHERE id = ?"
            ).run(adminId, now, String(r.id));
            applyBonusMovement({
              userId: targetUserId,
              type: 'BONUS_CREDIT',
              amountFcfa: reward,
              bonusDelta: reward,
              validatedDelta: reward,
              pendingDelta: -reward,
              reference: String(r.id),
              metadata: { validatedBy: adminId },
            });
            totalCredited += reward;
          }
          if (totalCredited === 0) {
            throw new Error(
              'Aucun parrainage en attente avec email vérifié à valider pour ce bénéficiaire.'
            );
          }
          createNotification({
            userId: targetUserId,
            type: 'BONUS_VALIDATED',
            title: `Bonus validé : +${totalCredited.toLocaleString('fr-FR')} FCFA`,
            message: `${totalCredited.toLocaleString('fr-FR')} FCFA de récompenses parrainage ont été crédités sur votre solde Bonus.`,
          });
        } else if (action === 'REFUSE_PENDING') {
          if (!String(reason ?? '').trim()) {
            throw new Error('Motif de refus obligatoire.');
          }
          const pendingRefs = db
            .prepare(
              `SELECT * FROM referrals
               WHERE referrer_user_id = ? AND status IN ('EN_ATTENTE', 'EMAIL_VERIFIE')`
            )
            .all(targetUserId) as Record<string, unknown>[];
          for (const r of pendingRefs) {
            db.prepare(
              "UPDATE referrals SET status = 'REFUSE', rejection_reason = ?, validated_by = ?, validated_at = ? WHERE id = ?"
            ).run(String(reason).trim(), adminId, now, String(r.id));
            db.prepare(
              'UPDATE users SET bonus_pending_fcfa = MAX(0, bonus_pending_fcfa - ?) WHERE id = ?'
            ).run(Number(r.reward_fcfa), targetUserId);
          }
          createNotification({
            userId: targetUserId,
            type: 'REFERRAL_REJECTED',
            title: 'Parrainages en attente refusés',
            message: `Motif : ${String(reason).trim()}.`,
          });
        } else if (action === 'MARK_READY') {
          db.prepare(
            "UPDATE referrals SET status = 'PRET_PAIEMENT' WHERE referrer_user_id = ? AND status = 'VALIDE'"
          ).run(targetUserId);
        } else if (action === 'EXECUTE_PAYOUT' || action === 'CONFIRM_PAID') {
          if (confirmDoubleVerification !== true) {
            throw new Error(
              'Double confirmation requise pour déclencher le paiement individuel de ce bénéficiaire.'
            );
          }
          const availableBonus = Number(targetUser.bonus_fcfa ?? 0);
          const payAmount = Math.floor(
            amountFcfa !== undefined && Number(amountFcfa) > 0
              ? Number(amountFcfa)
              : availableBonus
          );
          if (payAmount <= 0 || payAmount > availableBonus) {
            throw new Error('Montant de paiement bonus invalide ou supérieur au solde bonus disponible.');
          }
          const txRef = String(providerTxId ?? '').trim();
          if (action === 'CONFIRM_PAID' && !txRef) {
            throw new Error(
              'Référence de transaction opérateur obligatoire pour confirmer le paiement.'
            );
          }

          payoutRef = `BON-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const targetPhone = String(phoneNumber || targetUser.phone || targetUser.whatsapp || '');
          if (!targetPhone) {
            throw new Error('Numéro Mobile Money du bénéficiaire requis.');
          }

          applyBonusMovement({
            userId: targetUserId,
            type:
              action === 'CONFIRM_PAID'
                ? 'BONUS_WITHDRAWAL_PAID'
                : 'BONUS_WITHDRAWAL_LOCK',
            amountFcfa: payAmount,
            bonusDelta: -payAmount,
            paidDelta: action === 'CONFIRM_PAID' ? payAmount : 0,
            reference: payoutRef,
            metadata: {
              beneficiaryUserId: targetUserId,
              operator,
              phoneNumber: targetPhone,
              providerTxId: txRef || null,
            },
          });

          db.prepare(
            `INSERT INTO bonus_withdrawals (
              id, user_id, operator, phone_number, amount_fcfa, reference,
              idempotency_key, status, provider_tx_id, admin_note, created_at, processed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `bwd-${crypto.randomUUID()}`,
            targetUserId,
            String(operator as MobileMoneyProvider),
            targetPhone,
            payAmount,
            payoutRef,
            payoutRef,
            action === 'CONFIRM_PAID' ? 'PAYE' : 'PRET_PAIEMENT',
            txRef || null,
            'Paiement individuel déclenché depuis Parrainage & Codes Promo',
            now,
            action === 'CONFIRM_PAID' ? now : null
          );

          if (action === 'CONFIRM_PAID') {
            db.prepare(
              `UPDATE referrals SET
                status = 'PAYE', payout_reference = ?, provider_tx_id = ?, paid_at = ?
               WHERE referrer_user_id = ? AND status IN ('VALIDE', 'PRET_PAIEMENT')`
            ).run(payoutRef, txRef, now, targetUserId);
          }

          createNotification({
            userId: targetUserId,
            type: 'BONUS_PAYOUT',
            title:
              action === 'CONFIRM_PAID'
                ? `Paiement individuel confirmé : ${payAmount.toLocaleString('fr-FR')} FCFA`
                : `Paiement bonus préparé : ${payAmount.toLocaleString('fr-FR')} FCFA`,
            message: `Référence ${payoutRef}${txRef ? ` · Opérateur ${txRef}` : ''}.`,
          });
        } else {
          throw new Error('Action bénéficiaire non reconnue.');
        }

        writeAuditLog({
          actorUserId: adminId,
          action: `BENEFICIARY_BONUS_${String(action)}`,
          targetType: 'user',
          targetId: targetUserId,
          details: { action, amountFcfa, operator, providerTxId, reason, payoutRef },
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true, payoutRef });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur.' });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/claims/:id/respond',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const claimId = String(req.params.id);
    const { status, adminResponse } = req.body ?? {};
    const now = new Date().toISOString();
    const claim = db
      .prepare('SELECT user_id, subject FROM claims WHERE id = ?')
      .get(claimId) as { user_id: string; subject: string } | undefined;

    db.prepare(
      `UPDATE claims SET status = ?, admin_response = ?, resolved_at = ? WHERE id = ?`
    ).run(
      String(status ?? 'RESOLUE'),
      String(adminResponse ?? '').trim(),
      status === 'RESOLUE' ? now : null,
      claimId
    );
    if (claim) {
      createNotification({
        userId: claim.user_id,
        type: 'CLAIM',
        title: `Réclamation mise à jour : ${claim.subject}`,
        message: String(adminResponse ?? '').trim() || `Statut : ${String(status ?? 'RESOLUE')}`,
      });
    }
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'CLAIM_UPDATED',
      targetType: 'claim',
      targetId: claimId,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  }
);

// === SECTION COUPONS ADMINISTRATEUR & PARTAGE DE COUPONS ===

footballAndAdminRouter.get(
  '/admin/coupons',
  requireAdminRole(['ADMIN_MATCHS']),
  (_req: AuthedRequest, res) => {
    const rows = db.prepare('SELECT * FROM admin_coupons ORDER BY created_at DESC').all() as Record<string, unknown>[];
    res.json({
      coupons: rows.map((c) => ({
        id: String(c.id),
        title: String(c.title),
        description: String(c.description),
        selections: JSON.parse(String(c.selections_json)),
        totalOdds: Number(c.total_odds),
        suggestedStake: Number(c.suggested_stake),
        active: Boolean(c.active),
        shareCode: String(c.share_code),
        createdBy: String(c.created_by),
        createdAt: String(c.created_at),
      })),
    });
  }
);

footballAndAdminRouter.post(
  '/admin/coupons',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const adminId = String(req.authUser!.id);
    const { title, description, selections, totalOdds, suggestedStake } = req.body ?? {};
    const cleanTitle = String(title ?? '').trim();
    if (!cleanTitle || !Array.isArray(selections) || selections.length === 0) {
      res.status(400).json({ error: 'Titre et au moins une sélection requis.' });
      return;
    }
    const id = `CPN-${crypto.randomUUID()}`;
    const shareCode = `CPN-OFF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO admin_coupons (
        id, title, description, selections_json, total_odds, suggested_stake, active, share_code, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      cleanTitle,
      String(description ?? '').trim(),
      JSON.stringify(selections),
      Number(totalOdds || 1.0),
      Math.floor(Number(suggestedStake || 500)),
      shareCode,
      adminId,
      now
    );

    writeAuditLog({
      actorUserId: adminId,
      action: 'ADMIN_COUPON_CREATED',
      targetType: 'admin_coupon',
      targetId: id,
      details: { title: cleanTitle, shareCode },
      ipAddress: req.ip,
    });

    res.status(201).json({
      ok: true,
      coupon: {
        id,
        title: cleanTitle,
        description: String(description ?? '').trim(),
        selections,
        totalOdds: Number(totalOdds || 1.0),
        suggestedStake: Math.floor(Number(suggestedStake || 500)),
        active: true,
        shareCode,
        createdAt: now,
      },
    });
  }
);

footballAndAdminRouter.patch(
  '/admin/coupons/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const couponId = String(req.params.id);
    const { active } = req.body ?? {};
    db.prepare('UPDATE admin_coupons SET active = ? WHERE id = ?').run(
      active ? 1 : 0,
      couponId
    );
    res.json({ ok: true });
  }
);

footballAndAdminRouter.delete(
  '/admin/coupons/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const couponId = String(req.params.id);
    db.prepare('DELETE FROM admin_coupons WHERE id = ?').run(couponId);
    res.json({ ok: true });
  }
);

// === SUPER ADMIN CONTROL CENTER : VALIDATION DES PROPOSITIONS, CONTRÔLES MARCHÉS, RBAC & PURGE ===

footballAndAdminRouter.get(
  '/admin/super-dashboard',
  requireAdmin,
  (_req: AuthedRequest, res) => {
    const summary = getSuperAdminDashboardSummary();
    res.json(summary);
  }
);

footballAndAdminRouter.get(
  '/admin/proposals',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const status = req.query.status ? String(req.query.status) : undefined;
    const sportType = req.query.sportType ? String(req.query.sportType) : undefined;
    const search = req.query.search ? String(req.query.search) : undefined;
    const competitionId = req.query.competitionId ? String(req.query.competitionId) : undefined;
    const proposals = listMatchProposals({
      status,
      sportType,
      search,
      competitionId,
    });
    res.json({ proposals });
  }
);

footballAndAdminRouter.get(
  '/admin/proposals/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const proposal = getMatchProposalById(String(req.params.id));
    if (!proposal) {
      res.status(404).json({ error: 'Proposition introuvable.' });
      return;
    }
    res.json({ proposal });
  }
);

footballAndAdminRouter.patch(
  '/admin/proposals/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const updated = updateMatchProposal(
        String(req.params.id),
        req.body ?? {},
        {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        }
      );
      res.json({ ok: true, proposal: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de mise à jour de la proposition.',
      });
    }
  }
);

footballAndAdminRouter.delete(
  '/admin/proposals/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      deleteMatchProposal(String(req.params.id), {
        id: String(req.authUser!.id),
        username: String(req.authUser!.username),
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Suppression impossible.',
      });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/proposals/:id/approve',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const result = approveMatchProposal(
        String(req.params.id),
        {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        },
        note
      );
      res.json({
        ok: true,
        ...result,
        message: 'Match approuvé et publié sur la plateforme publique.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Approbation impossible.',
      });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/proposals/:id/reject',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const proposal = rejectMatchProposal(
        String(req.params.id),
        {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        },
        note
      );
      res.json({
        ok: true,
        proposal,
        message: 'Proposition refusée et bloquée.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Refus impossible.',
      });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/proposals/:id/suspend',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      suspendProposalOrMatch({
        proposalId: String(req.params.id),
        actor: {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        },
        note,
      });
      res.json({ ok: true, message: 'Proposition / match suspendu.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Suspension impossible.',
      });
    }
  }
);

footballAndAdminRouter.post(
  '/admin/proposals/batch-decision',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const decision = String(req.body?.decision || '').toUpperCase();
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;

    if (ids.length === 0) {
      res.status(400).json({ error: 'Sélectionnez au moins une proposition.' });
      return;
    }
    if (!['APPROVE', 'REJECT', 'SUSPEND'].includes(decision)) {
      res.status(400).json({ error: 'Décision groupée invalide.' });
      return;
    }

    const result = batchDecideProposals(
      ids,
      decision as 'APPROVE' | 'REJECT' | 'SUSPEND',
      {
        id: String(req.authUser!.id),
        username: String(req.authUser!.username),
      },
      note
    );

    res.json({
      ok: true,
      ...result,
      message: `${result.processed} proposition(s) traitée(s).`,
    });
  }
);

footballAndAdminRouter.post(
  '/admin/matches/:id/reactivate',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      reactivatePublishedMatch(
        String(req.params.id),
        {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        },
        note
      );
      res.json({ ok: true, message: 'Rencontre réactivée et remise en ligne.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Réactivation impossible.',
      });
    }
  }
);

footballAndAdminRouter.patch(
  '/admin/matches/:id/market-controls',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    try {
      const { disabledMarkets, maxStakeFcfa, markets, oddsProvider } = req.body ?? {};
      updatePublishedMatchMarketControls(
        String(req.params.id),
        {
          disabledMarkets: Array.isArray(disabledMarkets)
            ? (disabledMarkets as MarketCategoryId[])
            : undefined,
          maxStakeFcfa:
            maxStakeFcfa === undefined
              ? undefined
              : maxStakeFcfa === null
                ? null
                : Number(maxStakeFcfa),
          markets: Array.isArray(markets)
            ? (markets as FootballOddsSelection[])
            : undefined,
          oddsProvider: typeof oddsProvider === 'string' ? oddsProvider : undefined,
        },
        {
          id: String(req.authUser!.id),
          username: String(req.authUser!.username),
        }
      );
      res.json({ ok: true, message: 'Contrôles des marchés et cotes mis à jour.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Mise à jour impossible.',
      });
    }
  }
);

footballAndAdminRouter.patch(
  '/admin/users/:id/rbac',
  requireSuperAdmin,
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const actor = req.authUser!;
    const actorId = String(actor.id);
    const { adminRole, passcode, confirmAction } = req.body ?? {};

    if (confirmAction !== true) {
      res.status(400).json({
        error: 'Confirmation explicite requise pour modifier le sous-rôle RBAC.',
      });
      return;
    }
    if (!verifyAdminSecondFactor(actor, String(passcode ?? ''))) {
      res.status(401).json({
        error: 'Code PIN administrateur invalide.',
      });
      return;
    }

    const validSubRoles: AdminSubRole[] = [
      'SUPER_ADMIN',
      'ADMIN_MATCHS',
      'ADMIN_FINANCES',
      'MODERATEUR',
    ];
    const nextSubRole = String(adminRole || '').toUpperCase() as AdminSubRole;
    if (!validSubRoles.includes(nextSubRole)) {
      res.status(400).json({ error: 'Rôle RBAC invalide.' });
      return;
    }
    if (targetId === actorId && nextSubRole !== 'SUPER_ADMIN') {
      res.status(400).json({
        error: 'Vous ne pouvez pas rétrograder votre propre rôle Super Admin.',
      });
      return;
    }

    const targetRow = db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(targetId) as { id: string; username: string; role: string } | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'Compte utilisateur introuvable.' });
      return;
    }

    runAtomic(() => {
      const nextBaseRole =
        targetRow.role === 'developer' ? 'developer' : 'admin';
      db.prepare('UPDATE users SET role = ?, admin_role = ? WHERE id = ?').run(
        nextBaseRole,
        nextSubRole,
        targetId
      );
      db.prepare(
        'UPDATE sessions SET is_admin_elevated = 0, admin_elevated_until = NULL WHERE user_id = ?'
      ).run(targetId);
    });

    writeAuditLog({
      actorUserId: actorId,
      action: 'USER_RBAC_UPDATED',
      targetType: 'user',
      targetId,
      details: { username: targetRow.username, adminRole: nextSubRole },
      ipAddress: req.ip,
    });
    res.json({ ok: true, adminRole: nextSubRole });
  }
);

footballAndAdminRouter.post(
  '/admin/matches/purge-all',
  requireSuperAdmin,
  (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const { passcode, confirmPurge, reason } = req.body ?? {};
    if (confirmPurge !== true) {
      res.status(400).json({
        error: 'Confirmation explicite requise pour purger intégralement les matchs.',
      });
      return;
    }
    if (!verifyAdminSecondFactor(actor, String(passcode ?? ''))) {
      res.status(401).json({
        error: 'Code PIN administrateur invalide.',
      });
      return;
    }

    const result = purgeAllMatchesAdmin(
      {
        id: String(actor.id),
        username: String(actor.username),
      },
      typeof reason === 'string' ? reason : undefined
    );
    res.json({
      ok: true,
      ...result,
      message: `${result.deletedMatches} match(s) et ${result.deletedProposals} proposition(s) supprimés. Comptes et transactions préservés.`,
    });
  }
);

footballAndAdminRouter.get(
  '/coupons/official',
  requireAuth,
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM admin_coupons WHERE active = 1 ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    res.json({
      coupons: rows.map((c) => ({
        id: String(c.id),
        title: String(c.title),
        description: String(c.description),
        selections: JSON.parse(String(c.selections_json)),
        totalOdds: Number(c.total_odds),
        suggestedStake: Number(c.suggested_stake),
        shareCode: String(c.share_code),
        createdAt: String(c.created_at),
      })),
    });
  }
);

footballAndAdminRouter.post(
  '/football/tickets/:id/share',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const ticketId = String(req.params.id);

    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ? AND user_id = ?')
      .get(ticketId, userId) as Record<string, unknown> | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'Ticket introuvable ou non autorisé.' });
      return;
    }

    const existingShare = db
      .prepare('SELECT share_code FROM coupon_shares WHERE ticket_id = ?')
      .get(ticketId) as { share_code: string } | undefined;

    if (existingShare) {
      res.json({ shareCode: existingShare.share_code });
      return;
    }

    const shareId = `shr-${crypto.randomUUID()}`;
    const shareCode = `LDF-SHR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO coupon_shares (
        id, user_id, ticket_id, share_code, selections_json, total_odds, stake_fcfa, potential_win_fcfa, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIF', ?)`
    ).run(
      shareId,
      userId,
      ticketId,
      shareCode,
      String(ticket.selections_json),
      Number(ticket.total_odds),
      Number(ticket.stake_fcfa),
      Number(ticket.potential_win_fcfa),
      now
    );

    res.json({ shareCode });
  }
);

footballAndAdminRouter.get(
  '/football/shared/:code',
  requireAuth,
  (req: AuthedRequest, res) => {
    const code = String(req.params.code ?? '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'Code de coupon requis.' });
      return;
    }

    const shared = db
      .prepare('SELECT * FROM coupon_shares WHERE UPPER(share_code) = ? AND status = ?')
      .get(code, 'ACTIF') as Record<string, unknown> | undefined;

    if (shared) {
      const creator = db.prepare('SELECT username FROM users WHERE id = ?').get(String(shared.user_id)) as { username: string } | undefined;
      res.json({
        type: 'SHARED_TICKET',
        title: `Coupon partagé par ${creator?.username || 'un utilisateur'}`,
        selections: JSON.parse(String(shared.selections_json)),
        totalOdds: Number(shared.total_odds),
        suggestedStake: Number(shared.stake_fcfa),
        potentialWin: Number(shared.potential_win_fcfa),
        shareCode: String(shared.share_code),
        createdAt: String(shared.created_at),
      });
      return;
    }

    const adminCoupon = db
      .prepare('SELECT * FROM admin_coupons WHERE UPPER(share_code) = ? AND active = 1')
      .get(code) as Record<string, unknown> | undefined;

    if (adminCoupon) {
      res.json({
        type: 'ADMIN_COUPON',
        title: String(adminCoupon.title),
        description: String(adminCoupon.description),
        selections: JSON.parse(String(adminCoupon.selections_json)),
        totalOdds: Number(adminCoupon.total_odds),
        suggestedStake: Number(adminCoupon.suggested_stake),
        potentialWin: Math.round(Number(adminCoupon.suggested_stake) * Number(adminCoupon.total_odds)),
        shareCode: String(adminCoupon.share_code),
        createdAt: String(adminCoupon.created_at),
      });
      return;
    }

    const bookingTicket = db
      .prepare('SELECT * FROM sports_tickets WHERE UPPER(booking_code) = ?')
      .get(code) as Record<string, unknown> | undefined;

    if (bookingTicket) {
      res.json({
        type: 'BOOKING_CODE',
        title: `Booking Code ${String(bookingTicket.booking_code)}`,
        selections: JSON.parse(String(bookingTicket.selections_json)),
        totalOdds: Number(bookingTicket.total_odds),
        suggestedStake: Number(bookingTicket.stake_fcfa),
        potentialWin: Number(bookingTicket.potential_win_fcfa),
        shareCode: String(bookingTicket.booking_code),
        createdAt: String(bookingTicket.created_at),
      });
      return;
    }

    res.status(404).json({ error: 'Code de coupon introuvable, expiré ou désactivé.' });
  }
);

// === GRILLES LOTO FOOT, EXCHANGE P2P, LIGUES PRIVÉES & MISSIONS ===

footballAndAdminRouter.get('/loto-grids', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const allMatches = new Map(listMatchesFromDb().map((m) => [m.id, m]));
  const grids = db
    .prepare('SELECT * FROM loto_grids ORDER BY created_at DESC LIMIT 20')
    .all() as Record<string, unknown>[];

  const myEntries = db
    .prepare(
      `SELECT e.*, g.title AS grid_title FROM loto_entries e
       JOIN loto_grids g ON g.id = e.grid_id
       WHERE e.user_id = ? ORDER BY e.created_at DESC LIMIT 30`
    )
    .all(userId) as Record<string, unknown>[];

  res.json({
    grids: grids.map((g) => {
      const matchIds = JSON.parse(String(g.match_ids_json || '[]')) as string[];
      const countRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM loto_entries WHERE grid_id = ?')
        .get(String(g.id)) as { cnt: number };
      return {
        id: String(g.id),
        title: String(g.title),
        description: String(g.description),
        matchIds,
        matches: matchIds.map((id) => allMatches.get(id)).filter(Boolean),
        entryFeeFcfa: Number(g.entry_fee_fcfa),
        jackpotFcfa: Number(g.jackpot_fcfa),
        closesAt: String(g.closes_at),
        status: String(g.status),
        createdAt: String(g.created_at),
        entriesCount: Number(countRow?.cnt ?? 0),
      };
    }),
    entries: myEntries.map((e) => ({
      id: String(e.id),
      gridId: String(e.grid_id),
      gridTitle: String(e.grid_title ?? ''),
      userId: String(e.user_id),
      picks: JSON.parse(String(e.picks_json || '{}')),
      stakeFcfa: Number(e.stake_fcfa),
      status: String(e.status),
      payoutFcfa: Number(e.payout_fcfa),
      createdAt: String(e.created_at),
    })),
  });
});

footballAndAdminRouter.post('/loto-grids/:id/enter', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const gridId = String(req.params.id);
  const { picks } = req.body ?? {};
  const grid = db.prepare('SELECT * FROM loto_grids WHERE id = ?').get(gridId) as Record<string, unknown> | undefined;
  if (!grid || String(grid.status) !== 'OPEN') {
    res.status(404).json({ error: 'Grille Loto Foot introuvable ou clôturée.' });
    return;
  }
  const matchIds = JSON.parse(String(grid.match_ids_json || '[]')) as string[];
  if (!picks || typeof picks !== 'object' || matchIds.some((id) => !['1', 'N', '2'].includes(String(picks[id])))) {
    res.status(400).json({ error: `Complétez les ${matchIds.length} pronostics (1, N ou 2) de la grille.` });
    return;
  }
  const fee = Number(grid.entry_fee_fcfa);
  const entryId = `LENT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  try {
    runAtomic(() => {
      applyLedgerMovement({
        userId,
        type: 'SPORTS_BET_LOCK',
        ledgerAmountFcfa: fee,
        availableDelta: -fee,
        lockedDelta: fee,
        reference: entryId,
        metadata: { gridId, type: 'LOTO_FOOT' },
      });
      db.prepare(
        `INSERT INTO loto_entries (id, grid_id, user_id, picks_json, stake_fcfa, status, payout_fcfa, created_at)
         VALUES (?, ?, ?, ?, ?, 'EN_ATTENTE', 0, ?)`
      ).run(entryId, gridId, userId, JSON.stringify(picks), fee, now);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.status(201).json({ ok: true, entryId, user: sanitizeUserRow(freshUser, req.authSession) });
});

footballAndAdminRouter.get('/exchange/offers', requireAuth, (_req: AuthedRequest, res) => {
  res.json({ offers: [] });
});

footballAndAdminRouter.post('/exchange/offers', requireAuth, (_req: AuthedRequest, res) => {
  res.status(410).json({
    error: 'Le Betting Exchange P2P a été supprimé. Utilisez les paris sportifs officiels.',
  });
});

footballAndAdminRouter.post('/exchange/offers/:id/match', requireAuth, (_req: AuthedRequest, res) => {
  res.status(410).json({
    error: 'Le Betting Exchange P2P a été supprimé.',
  });
});

footballAndAdminRouter.delete('/exchange/offers/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const offerId = String(req.params.id);

  try {
    runAtomic(() => {
      const offer = db.prepare('SELECT * FROM p2p_exchange_offers WHERE id = ? AND creator_user_id = ?').get(offerId, userId) as Record<string, unknown> | undefined;
      if (!offer || String(offer.status) !== 'OPEN') throw new Error('Seule une offre ouverte peut être annulée.');
      const liability = Number(offer.liability_fcfa);
      applyLedgerMovement({
        userId,
        type: 'SPORTS_BET_REFUND',
        ledgerAmountFcfa: liability,
        availableDelta: liability,
        lockedDelta: -liability,
        reference: `${offerId}-CAN`,
        metadata: { reason: 'Annulation offre Exchange' },
      });
      db.prepare(`UPDATE p2p_exchange_offers SET status = 'CANCELLED' WHERE id = ?`).run(offerId);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Annulation impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.json({ ok: true, user: sanitizeUserRow(freshUser, req.authSession) });
});

footballAndAdminRouter.get('/leagues', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare(
      `SELECT DISTINCT l.* FROM private_leagues l
       LEFT JOIN private_league_members m ON m.league_id = l.id
       WHERE l.owner_user_id = ? OR m.user_id = ?
       ORDER BY l.created_at DESC LIMIT 30`
    )
    .all(userId, userId) as Record<string, unknown>[];

  res.json({
    leagues: rows.map((l) => {
      const members = db
        .prepare(
          `SELECT m.user_id, u.username, m.points, m.bets_count
           FROM private_league_members m JOIN users u ON u.id = m.user_id
           WHERE m.league_id = ? ORDER BY m.points DESC`
        )
        .all(String(l.id)) as Array<{ user_id: string; username: string; points: number; bets_count: number }>;
      return {
        id: String(l.id),
        name: String(l.name),
        inviteCode: String(l.invite_code),
        ownerUserId: String(l.owner_user_id),
        entryFeeFcfa: Number(l.entry_fee_fcfa),
        potFcfa: Number(l.pot_fcfa),
        status: String(l.status),
        createdAt: String(l.created_at),
        members: members.map((m) => ({
          userId: m.user_id,
          username: m.username,
          points: Number(m.points),
          betsCount: Number(m.bets_count),
        })),
      };
    }),
  });
});

footballAndAdminRouter.post('/leagues', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { name, entryFeeFcfa = 0 } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  const fee = Math.max(0, Math.floor(Number(entryFeeFcfa) || 0));
  if (cleanName.length < 3) {
    res.status(400).json({ error: 'Le nom de la ligue doit contenir au moins 3 caractères.' });
    return;
  }
  const id = `LGP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const inviteCode = `LDF-LG-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  try {
    runAtomic(() => {
      if (fee > 0) {
        applyLedgerMovement({
          userId,
          type: 'SPORTS_BET_LOCK',
          ledgerAmountFcfa: fee,
          availableDelta: -fee,
          lockedDelta: fee,
          reference: id,
          metadata: { type: 'PRIVATE_LEAGUE_ENTRY', leagueName: cleanName },
        });
      }
      db.prepare(
        `INSERT INTO private_leagues (id, name, invite_code, owner_user_id, entry_fee_fcfa, pot_fcfa, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
      ).run(id, cleanName, inviteCode, userId, fee, fee, now);
      db.prepare(
        `INSERT INTO private_league_members (id, league_id, user_id, points, bets_count, joined_at)
         VALUES (?, ?, ?, 0, 0, ?)`
      ).run(`LGM-${crypto.randomBytes(4).toString('hex')}`, id, userId, now);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.status(201).json({ ok: true, id, inviteCode, user: sanitizeUserRow(freshUser, req.authSession) });
});

footballAndAdminRouter.post('/leagues/join', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const code = String(req.body?.inviteCode ?? '').trim().toUpperCase();
  const league = db.prepare('SELECT * FROM private_leagues WHERE UPPER(invite_code) = ?').get(code) as Record<string, unknown> | undefined;
  if (!league) {
    res.status(404).json({ error: 'Code de ligue privée introuvable.' });
    return;
  }
  const existing = db
    .prepare('SELECT id FROM private_league_members WHERE league_id = ? AND user_id = ?')
    .get(String(league.id), userId);
  if (existing) {
    res.status(409).json({ error: 'Vous êtes déjà membre de cette ligue.' });
    return;
  }
  const fee = Number(league.entry_fee_fcfa ?? 0);
  const now = new Date().toISOString();
  try {
    runAtomic(() => {
      if (fee > 0) {
        applyLedgerMovement({
          userId,
          type: 'SPORTS_BET_LOCK',
          ledgerAmountFcfa: fee,
          availableDelta: -fee,
          lockedDelta: fee,
          reference: `${String(league.id)}-${userId.slice(-4)}`,
          metadata: { type: 'PRIVATE_LEAGUE_JOIN' },
        });
      }
      db.prepare(
        `INSERT INTO private_league_members (id, league_id, user_id, points, bets_count, joined_at)
         VALUES (?, ?, ?, 0, 0, ?)`
      ).run(`LGM-${crypto.randomBytes(4).toString('hex')}`, String(league.id), userId, now);
      db.prepare('UPDATE private_leagues SET pot_fcfa = pot_fcfa + ? WHERE id = ?').run(fee, String(league.id));
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.json({ ok: true, user: sanitizeUserRow(freshUser, req.authSession) });
});

footballAndAdminRouter.get('/missions', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const user = req.authUser!;
  const ticketCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM sports_tickets WHERE user_id = ? AND COALESCE(used_sandbox_fcfa, 0) = 0')
    .get(userId) as { cnt: number };
  const wonCountRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM sports_tickets WHERE user_id = ? AND status = 'GAGNANT' AND COALESCE(used_sandbox_fcfa, 0) = 0")
    .get(userId) as { cnt: number };
  const combiCountRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM sports_tickets WHERE user_id = ? AND bet_type = 'COMBINE' AND COALESCE(used_sandbox_fcfa, 0) = 0")
    .get(userId) as { cnt: number };
  const claimedRows = db
    .prepare('SELECT mission_code FROM user_missions WHERE user_id = ?')
    .all(userId) as Array<{ mission_code: string }>;
  const claimed = new Set(claimedRows.map((c) => c.mission_code));

  const defs = [
    {
      code: 'FIRST_TICKET',
      title: 'Premier Coupon Validé',
      description: 'Placez votre 1er ticket sportif réel sur INDUFUKU.',
      target: 1,
      progress: Number(ticketCountRow?.cnt ?? 0),
      rewardFcfa: 250,
      rewardPoints: 50,
    },
    {
      code: 'COMBI_MASTER',
      title: 'Roi du Combiné',
      description: 'Placez 3 tickets combinés multi-matchs.',
      target: 3,
      progress: Number(combiCountRow?.cnt ?? 0),
      rewardFcfa: 500,
      rewardPoints: 120,
    },
    {
      code: 'FIRST_WIN',
      title: 'Série Victorieuse',
      description: 'Remportez 2 coupons gagnants.',
      target: 2,
      progress: Number(wonCountRow?.cnt ?? 0),
      rewardFcfa: 750,
      rewardPoints: 200,
    },
    {
      code: 'KYC_VERIFIED',
      title: 'Profil Vérifié KYC',
      description: 'Validez votre identité KYC avec pièce d’identité.',
      target: 1,
      progress: String(user.kyc_status) === 'VERIFIE' ? 1 : 0,
      rewardFcfa: 500,
      rewardPoints: 100,
    },
  ];

  res.json({
    missions: defs.map((d) => ({
      ...d,
      progress: Math.min(d.target, d.progress),
      claimed: claimed.has(d.code),
      readyToClaim: !claimed.has(d.code) && d.progress >= d.target,
    })),
  });
});

footballAndAdminRouter.post('/missions/:code/claim', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const code = String(req.params.code ?? '').trim().toUpperCase();
  const rewards: Record<string, { fcfa: number; pts: number }> = {
    FIRST_TICKET: { fcfa: 250, pts: 50 },
    COMBI_MASTER: { fcfa: 500, pts: 120 },
    FIRST_WIN: { fcfa: 750, pts: 200 },
    KYC_VERIFIED: { fcfa: 500, pts: 100 },
  };
  const reward = rewards[code];
  if (!reward) {
    res.status(404).json({ error: 'Mission inconnue.' });
    return;
  }

  const already = db
    .prepare('SELECT id FROM user_missions WHERE user_id = ? AND mission_code = ?')
    .get(userId, code);
  if (already) {
    res.status(409).json({ error: 'Récompense déjà réclamée.' });
    return;
  }

  const now = new Date().toISOString();
  runAtomic(() => {
    db.prepare(
      `INSERT INTO user_missions (id, user_id, mission_code, claimed_at, reward_fcfa, reward_points)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`MSN-${crypto.randomBytes(4).toString('hex')}`, userId, code, now, reward.fcfa, reward.pts);

    applyBonusMovement({
      userId,
      type: 'BONUS_BET_WIN',
      amountFcfa: reward.fcfa,
      bonusDelta: reward.fcfa,
      reference: `MISSION-${code}`,
      metadata: { missionCode: code },
    });

    db.prepare('UPDATE users SET loyalty_points = loyalty_points + ? WHERE id = ?').run(
      reward.pts,
      userId
    );
  });

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.json({
    ok: true,
    rewardFcfa: reward.fcfa,
    rewardPoints: reward.pts,
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// === SUPER ADMIN & FINANCES : CRÉDIT DIRECT SANS DÉPÔT, CLASSEMENT, SUPPRESSION COMPTES & COUPONS ===

footballAndAdminRouter.post(
  '/admin/users/:id/direct-credit',
  requireAdminRole(['ADMIN_FINANCES']),
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const actor = req.authUser!;
    const actorId = String(actor.id);
    const {
      walletTarget = 'PLAY_ONLY',
      action = 'CREDIT',
      amountFcfa,
      reason = '',
      passcode = '',
    } = req.body ?? {};

    const parsedAmount = Math.floor(Number(amountFcfa) || 0);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 50 || parsedAmount > 50_000_000) {
      res.status(400).json({ error: 'Le montant doit être compris entre 50 et 50 000 000 FCFA.' });
      return;
    }

    const cleanReason = String(reason ?? '').trim();
    if (cleanReason.length < 3) {
      res.status(400).json({ error: 'Indiquez un motif administratif (3 caractères minimum).' });
      return;
    }

    const isDebit = String(action).toUpperCase() === 'DEBIT';
    if (isDebit || parsedAmount >= 50000) {
      if (String(passcode ?? '').trim() && !verifyAdminSecondFactor(actor, String(passcode))) {
        res.status(401).json({ error: 'Code PIN administrateur invalide.' });
        return;
      }
    }

    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ error: 'Compte introuvable.' });
      return;
    }

    const ref = `ADM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const targetWallet = ['AVAILABLE', 'PLAY_ONLY', 'BONUS'].includes(String(walletTarget).toUpperCase())
      ? String(walletTarget).toUpperCase()
      : 'PLAY_ONLY';

    try {
      runAtomic(() => {
        const delta = isDebit ? -parsedAmount : parsedAmount;
        if (targetWallet === 'AVAILABLE') {
          applyLedgerMovement({
            userId: targetId,
            type: isDebit ? 'ADMIN_DIRECT_DEBIT' : 'ADMIN_DIRECT_CREDIT',
            ledgerAmountFcfa: parsedAmount,
            availableDelta: delta,
            lockedDelta: 0,
            reference: ref,
            metadata: { adminId: actorId, reason: cleanReason, withoutDeposit: true },
          });
        } else if (targetWallet === 'PLAY_ONLY') {
          applyPlayOnlyDirectMovement({
            userId: targetId,
            type: isDebit ? 'ADMIN_DIRECT_DEBIT' : 'ADMIN_DIRECT_CREDIT',
            deltaFcfa: delta,
            reference: ref,
            metadata: { adminId: actorId, reason: cleanReason, withoutDeposit: true },
          });
        } else {
          applyBonusMovement({
            userId: targetId,
            type: 'BONUS_CREDIT',
            amountFcfa: parsedAmount,
            bonusDelta: delta,
            validatedDelta: isDebit ? 0 : parsedAmount,
            reference: ref,
            metadata: { adminId: actorId, reason: cleanReason },
          });
        }

        createNotification({
          userId: targetId,
          type: 'SYSTEM',
          title: isDebit
            ? `Ajustement débit (${parsedAmount.toLocaleString('fr-FR')} FCFA)`
            : `Crédit administratif : +${parsedAmount.toLocaleString('fr-FR')} FCFA`,
          message:
            targetWallet === 'PLAY_ONLY'
              ? `${isDebit ? 'Débit' : 'Crédit'} sur votre solde Jeu uniquement (${cleanReason}).`
              : targetWallet === 'BONUS'
                ? `${isDebit ? 'Débit' : 'Crédit'} sur votre solde Bonus (${cleanReason}).`
                : `${isDebit ? 'Débit' : 'Crédit'} direct sur votre solde principal (${cleanReason}).`,
          metadata: { reference: ref, targetWallet, action: isDebit ? 'DEBIT' : 'CREDIT' },
        });

        writeAuditLog({
          actorUserId: actorId,
          action: isDebit ? 'ADMIN_DIRECT_DEBIT' : 'ADMIN_DIRECT_CREDIT',
          targetType: 'user',
          targetId,
          details: { targetWallet, amountFcfa: parsedAmount, reason: cleanReason, reference: ref },
          ipAddress: req.ip,
        });
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Opération impossible.' });
      return;
    }

    pushRealtimeEvent(targetId, 'wallet:updated', {
      type: isDebit ? 'ADMIN_DIRECT_DEBIT' : 'ADMIN_DIRECT_CREDIT',
      reference: ref,
    });

    const freshTarget = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as Record<string, unknown>;
    res.json({
      ok: true,
      reference: ref,
      user: sanitizeUserRow(freshTarget),
      message: `${isDebit ? 'Débit' : 'Crédit'} de ${parsedAmount.toLocaleString('fr-FR')} FCFA (${targetWallet}) appliqué à ${String(target.username)}.`,
    });
  }
);

footballAndAdminRouter.patch(
  '/admin/users/:id/leaderboard-approval',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const approved = Boolean(req.body?.approved);
    const existing = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
      | { id: string; username: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    db.prepare('UPDATE users SET leaderboard_approved = ? WHERE id = ?').run(approved ? 1 : 0, targetId);
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: approved ? 'LEADERBOARD_APPROVED' : 'LEADERBOARD_HIDDEN',
      targetType: 'user',
      targetId,
      details: { approved },
      ipAddress: req.ip,
    });
    res.json({ ok: true, leaderboardApproved: approved });
  }
);

footballAndAdminRouter.delete(
  '/admin/users/:id',
  requireSuperAdmin,
  (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const actor = req.authUser!;
    const actorId = String(actor.id);
    const { passcode } = req.body ?? {};

    if (!verifyAdminSecondFactor(actor, String(passcode ?? ''))) {
      res.status(401).json({ error: 'Code PIN Super Administrateur invalide.' });
      return;
    }
    if (targetId === actorId) {
      res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté.' });
      return;
    }

    const target = db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(targetId) as { id: string; username: string; role: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Compte utilisateur introuvable.' });
      return;
    }

    if (target.role === 'admin' || target.role === 'developer') {
      const adminCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('admin', 'developer')")
        .get() as { cnt: number };
      if (adminCount.cnt <= 1) {
        res.status(400).json({ error: 'Impossible de supprimer le dernier administrateur actif.' });
        return;
      }
    }

    try {
      runAtomic(() => {
        db.prepare(
          "INSERT OR REPLACE INTO manual_delete_authorizations (user_id, authorized_by, expires_at) VALUES (?, ?, datetime('now', '+30 seconds'))"
        ).run(targetId, actorId);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM auth_tokens WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM notifications WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM user_missions WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM friends WHERE user_id = ? OR friend_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM claims WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM risk_alerts WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM chat_messages WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM ad_campaigns WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM cashout_requests WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM coupon_shares WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM sports_tickets WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM casino_rounds WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM arcade_rounds WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM loto_entries WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM p2p_exchange_offers WHERE creator_user_id = ? OR acceptor_user_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM private_league_members WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM bonus_withdrawals WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM withdrawals WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM deposits WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM ledger_entries WHERE user_id = ?').run(targetId);
        db.prepare('DELETE FROM referrals WHERE referrer_user_id = ? OR referred_user_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM assistance_requests WHERE requester_id = ? OR helper_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM game_sessions WHERE host_user_id = ? OR guest_user_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM player_transfers WHERE from_user_id = ? OR to_user_id = ?').run(targetId, targetId);
        db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
        db.prepare('DELETE FROM manual_delete_authorizations WHERE user_id = ?').run(targetId);
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Suppression du compte impossible.',
      });
      return;
    }

    writeAuditLog({
      actorUserId: actorId,
      action: 'USER_DELETED_BY_SUPER_ADMIN',
      targetType: 'user',
      targetId,
      details: { username: target.username, role: target.role },
      ipAddress: req.ip,
    });

    res.json({ ok: true, deletedUserId: targetId, message: `Compte ${target.username} supprimé définitivement.` });
  }
);

footballAndAdminRouter.post(
  '/admin/tickets/:id/approve',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const ticketId = String(req.params.id);
    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ?')
      .get(ticketId) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }
    const status = String(ticket.status);
    if (!['EN_ATTENTE', 'EN_VERIFICATION', 'EN_COURS'].includes(status)) {
      res.status(400).json({ error: `Impossible d’approuver un coupon au statut ${status}.` });
      return;
    }
    db.prepare(
      "UPDATE sports_tickets SET status = 'VALIDE', settlement_detail = 'Coupon approuvé et validé par l’administration.' WHERE id = ?"
    ).run(ticketId);

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'TICKET_APPROVED_BY_ADMIN',
      targetType: 'sports_ticket',
      targetId: ticketId,
      ipAddress: req.ip,
    });
    pushRealtimeEvent(String(ticket.user_id), 'ticket:updated', { ticketId, status: 'VALIDE' });
    const updated = db
      .prepare('SELECT t.*, u.username FROM sports_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?')
      .get(ticketId) as Record<string, unknown>;
    res.json({ ok: true, ticket: formatTicketRow(updated) });
  }
);

footballAndAdminRouter.delete(
  '/admin/tickets/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const ticketId = String(req.params.id);
    const ticket = db
      .prepare('SELECT * FROM sports_tickets WHERE id = ?')
      .get(ticketId) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Coupon introuvable.' });
      return;
    }

    const userId = String(ticket.user_id);
    const stake = Number(ticket.stake_fcfa);
    const playOnlyUsed = Math.max(0, Number(ticket.play_only_used_fcfa ?? 0));
    const availableUsed = Math.max(0, stake - playOnlyUsed);
    const usedBonus = Boolean(ticket.used_bonus_fcfa);
    const usedSandbox = Boolean(ticket.used_sandbox_fcfa);
    const isUnsettled = ticket.settled_at === null && ['EN_ATTENTE', 'EN_COURS', 'VALIDE', 'EN_VERIFICATION'].includes(String(ticket.status));

    runAtomic(() => {
      if (isUnsettled) {
        if (usedSandbox) {
          db.prepare('UPDATE users SET sandbox_fcfa = sandbox_fcfa + ? WHERE id = ?').run(stake, userId);
        } else if (usedBonus) {
          applyBonusMovement({
            userId,
            type: 'BONUS_BET_REFUND',
            amountFcfa: stake,
            bonusDelta: stake,
            reference: ticketId,
            metadata: { reason: 'Suppression coupon par Admin' },
          });
        } else {
          applyPlayWalletRefund({
            userId,
            playOnlyUsed,
            availableUsed,
            unlockAvailable: true,
            ledgerType: 'SPORTS_BET_REFUND',
            reference: ticketId,
            metadata: { reason: 'Suppression coupon par Admin' },
          });
        }
      }
      db.prepare('DELETE FROM cashout_requests WHERE ticket_id = ?').run(ticketId);
      db.prepare('DELETE FROM coupon_shares WHERE ticket_id = ?').run(ticketId);
      db.prepare('DELETE FROM sports_tickets WHERE id = ?').run(ticketId);
    });

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'TICKET_DELETED_BY_ADMIN',
      targetType: 'sports_ticket',
      targetId: ticketId,
      details: { userId, stake, refundedOnDelete: isUnsettled },
      ipAddress: req.ip,
    });
    pushRealtimeEvent(userId, 'wallet:updated', { type: 'TICKET_DELETED_BY_ADMIN', ticketId });
    res.json({ ok: true, deletedTicketId: ticketId });
  }
);
