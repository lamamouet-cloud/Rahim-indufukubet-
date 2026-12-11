import crypto from 'node:crypto';
import { Router } from 'express';
import {
  generateRoundRiddles,
  RIDDLE_PAID_PLAY_ENABLED,
  STAGE_RULES,
} from '../../src/data/riddles.ts';
import type {
  Difficulty,
  Language,
  Riddle,
  RiddleCategory,
} from '../../src/types/game.ts';
import {
  calculateGradeOutOf20,
  evaluateAnswer,
  getRankFromRate,
} from '../../src/utils/phonetics.ts';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  getUserDailyTotals,
  requireAuth,
  sanitizeUserRow,
} from '../security.ts';
import {
  applyLedgerMovement,
  applyPlayWalletDeduction,
  applyPlayWalletRefund,
  computeCappedWin,
  getFinancialConfig,
  isRealMoneyRegulatoryReady,
} from '../services/wallet.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const gamesAndSocialRouter = Router();

const FREE_ONLY_MESSAGE = 'Les énigmes et les duels sont disponibles uniquement en mode gratuit.';

function getCustomRiddlesFromDb(): Riddle[] {
  const rows = db
    .prepare('SELECT * FROM custom_riddles WHERE enabled = 1')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    phonetic: String(r.phonetic),
    answer: String(r.answer),
    acceptedAnswers: JSON.parse(String(r.accepted_answers_json || '[]')) as string[],
    language: String(r.language) as Language,
    difficulty: String(r.difficulty) as Difficulty,
    meaning: String(r.meaning),
  }));
}

function getStageRule(_difficulty: Difficulty | 'Mixte', stage: number) {
  return STAGE_RULES.find((rule) => rule.stage === stage) ?? STAGE_RULES[0];
}

gamesAndSocialRouter.get('/riddles/custom', requireAuth, (_req, res) => {
  res.json({ riddles: getCustomRiddlesFromDb() });
});

gamesAndSocialRouter.post(
  '/games/solo/start',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const {
      category = 'Toutes',
      difficulty = 'Mixte',
      stage = 1,
      stakeFcfa = 0,
      seenIds = [],
      seed = 1,
      idempotencyKey,
    } = req.body ?? {};

    const parsedStake = Math.floor(Number(stakeFcfa) || 0);
    if (!RIDDLE_PAID_PLAY_ENABLED && parsedStake !== 0) {
      res.status(403).json({ error: FREE_ONLY_MESSAGE });
      return;
    }

    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();
    const existingSession = db
      .prepare('SELECT * FROM game_sessions WHERE idempotency_key = ? AND host_user_id = ?')
      .get(idem, userId) as Record<string, unknown> | undefined;

    if (existingSession) {
      if (!RIDDLE_PAID_PLAY_ENABLED && Number(existingSession.stake_fcfa) !== 0) {
        res.status(409).json({
          error: 'Cette partie payante ne peut pas reprendre. Annulez-la pour récupérer la mise.',
        });
        return;
      }
      const existingRiddles = JSON.parse(String(existingSession.riddles_json)) as Riddle[];
      const existingDiff = String(existingSession.difficulty) as Difficulty | 'Mixte';
      const existingRule = getStageRule(existingDiff, Number(existingSession.stage));
      res.status(200).json({
        session: {
          id: String(existingSession.id),
          mode: 'SOLO',
          category: String(existingSession.category),
          difficulty: existingDiff,
          stage: Number(existingSession.stage),
          stakeFcfa: Number(existingSession.stake_fcfa),
          potentialWinFcfa: Number(existingSession.potential_win_fcfa),
          rule: {
            ...existingRule,
            questionCount: existingRiddles.length,
          },
        },
        riddles: existingRiddles,
        user: sanitizeUserRow(
          db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>
        ),
      });
      return;
    }

    const parsedStage = Math.max(1, Math.min(3, Number(stage) || 1));
    const diff = (difficulty as Difficulty | 'Mixte') || 'Mixte';
    const cat = (category as RiddleCategory) || 'Toutes';
    const rule = getStageRule(diff, parsedStage);
    const cfg = getFinancialConfig();

    if (parsedStake > 0) {
      if (!isRealMoneyRegulatoryReady(cfg)) {
        res.status(403).json({
          error:
            'Les parties en argent réel FCFA sont désactivées en attente de validation réglementaire. Jouez gratuitement en mode points ou activez l’agrément dans l’espace Administrateur.',
        });
        return;
      }

      if (user.self_excluded_until) {
        const until = new Date(String(user.self_excluded_until));
        if (until.getTime() > Date.now()) {
          res.status(403).json({
            error: `Compte en auto-exclusion jusqu’au ${until.toLocaleDateString('fr-FR')}.`,
          });
          return;
        }
      }

      const age = calculateAgeYears(String(user.birth_date ?? ''));
      if (age === null || age < cfg.minAge) {
        res.status(403).json({
          error: `Contrôle d’âge : veuillez renseigner votre date de naissance (${cfg.minAge} ans minimum) dans votre Profil avant de miser en FCFA.`,
        });
        return;
      }

      if (parsedStake < cfg.minBetFcfa) {
        res.status(400).json({
          error: `La mise minimale par partie est de ${cfg.minBetFcfa} FCFA.`,
        });
        return;
      }

      const { betsToday } = getUserDailyTotals(userId);
      const dailyBetLimit = Number(user.daily_bet_limit ?? 300000);
      if (betsToday + parsedStake > dailyBetLimit) {
        res.status(403).json({
          error: `Limite de mise journalière atteinte (${dailyBetLimit.toLocaleString('fr-FR')} FCFA).`,
        });
        return;
      }
    }

    const { riddles } = generateRoundRiddles({
      category: cat,
      difficulty: diff,
      count: rule.questionCount,
      seenIds: new Set(Array.isArray(seenIds) ? seenIds.map(String) : []),
      generationSeed: Number(seed) || Date.now(),
      extraRiddles: getCustomRiddlesFromDb(),
    });

    const contractRule = {
      ...rule,
      questionCount: riddles.length,
      minCorrectToWin: Math.min(rule.minCorrectToWin, riddles.length),
    };

    const sessionId = `GME-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const potentialWin =
      parsedStake > 0 ? Math.round(parsedStake * contractRule.multiplier) : 0;
    const now = new Date().toISOString();

    try {
      runAtomic(() => {
        let playOnlyUsed = 0;
        if (parsedStake > 0) {
          const deducted = applyPlayWalletDeduction({
            userId,
            stakeFcfa: parsedStake,
            lockAvailable: true,
            ledgerType: 'BET_LOCK',
            reference: sessionId,
            metadata: { mode: 'SOLO', difficulty: diff, stage: parsedStage },
          });
          playOnlyUsed = deducted.playOnlyUsed;
        }

        db.prepare(
          `INSERT INTO game_sessions (
            id, mode, category, difficulty, stage, stake_fcfa, play_only_used_fcfa, potential_win_fcfa,
            host_user_id, riddles_json, status, idempotency_key, created_at
          ) VALUES (?, 'SOLO', ?, ?, ?, ?, ?, ?, ?, ?, 'EN_COURS', ?, ?)`
        ).run(
          sessionId,
          cat,
          diff,
          parsedStage,
          parsedStake,
          playOnlyUsed,
          potentialWin,
          userId,
          JSON.stringify(riddles),
          idem,
          now
        );
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Solde disponible insuffisant pour cette mise.',
      });
      return;
    }

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;

    res.status(201).json({
      session: {
        id: sessionId,
        mode: 'SOLO',
        category: cat,
        difficulty: diff,
        stage: parsedStage,
        stakeFcfa: parsedStake,
        potentialWinFcfa: potentialWin,
        rule: contractRule,
      },
      riddles,
      user: sanitizeUserRow(freshUser),
    });
  }
);

gamesAndSocialRouter.post(
  '/games/solo/:id/finish',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const sessionId = String(req.params.id);
    const { answers = [], hintPenaltyPoints = 0 } = req.body ?? {};

    const session = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!session || String(session.host_user_id) !== userId) {
      res.status(404).json({ error: 'Partie introuvable.' });
      return;
    }
    if (session.status !== 'EN_COURS') {
      res.status(409).json({ error: 'Cette partie est déjà clôturée.' });
      return;
    }

    const stake = Number(session.stake_fcfa);
    if (!RIDDLE_PAID_PLAY_ENABLED && stake !== 0) {
      res.status(409).json({
        error: 'Cette partie payante ne peut pas être évaluée. Annulez-la pour récupérer la mise.',
      });
      return;
    }

    const riddles = JSON.parse(String(session.riddles_json)) as Riddle[];
    const submitted = Array.isArray(answers) ? answers : [];
    const diff = String(session.difficulty) as Difficulty | 'Mixte';
    const stage = Number(session.stage);
    const rule = getStageRule(diff, stage);

    let correctCount = 0;
    const records = riddles.map((riddle, idx) => {
      const entry = submitted[idx] as
        | { userAnswer?: string; userLanguage?: Language | ''; hintsUsed?: number }
        | undefined;
      const uAns = String(entry?.userAnswer ?? '');
      const uLang = (entry?.userLanguage ?? '') as Language | '';
      const evalRes = evaluateAnswer(uAns, uLang, riddle);
      if (evalRes.isCorrect) correctCount += 1;

      return {
        riddle,
        userAnswer: uAns,
        userLanguage: uLang,
        isCorrect: evalRes.isCorrect,
        wordMatched: evalRes.wordMatched,
        languageMatched: evalRes.languageMatched,
        pointsEarned: evalRes.isCorrect ? 10 : 0,
        fcfaEarned: 0,
        hintsUsed: Number(entry?.hintsUsed ?? 0),
      };
    });

    const gradeOutOf20 = calculateGradeOutOf20(correctCount, riddles.length);
    const rank = getRankFromRate(correctCount, riddles.length);
    const won = correctCount >= rule.minCorrectToWin;
    const rawFreePoints = Math.max(
      0,
      correctCount * 10 - Math.max(0, Number(hintPenaltyPoints) || 0)
    );

    let payoutFcfa = 0;
    let netProfitFcfa = 0;
    const now = new Date().toISOString();

    runAtomic(() => {
      const fresh = db
        .prepare('SELECT status FROM game_sessions WHERE id = ?')
        .get(sessionId) as { status: string };
      if (fresh.status !== 'EN_COURS') {
        throw new Error('Partie déjà réglée.');
      }

      if (stake > 0) {
        const playOnlyUsed = Math.max(0, Number(session.play_only_used_fcfa ?? 0));
        const availableUsed = Math.max(0, stake - playOnlyUsed);
        if (won) {
          const potentialTotal = Number(session.potential_win_fcfa);
          const rawNet = Math.max(0, potentialTotal - stake);
          const { cappedProfit } = computeCappedWin(userId, rawNet);
          payoutFcfa = stake + cappedProfit;
          netProfitFcfa = cappedProfit;

          applyLedgerMovement({
            userId,
            type: 'BET_WIN',
            ledgerAmountFcfa: cappedProfit,
            availableDelta: payoutFcfa,
            lockedDelta: -availableUsed,
            reference: sessionId,
            metadata: { correctCount, total: riddles.length, gradeOutOf20, playOnlyUsed },
          });

          db.prepare(
            `UPDATE users SET
              total_wins = total_wins + 1,
              total_won_fcfa = total_won_fcfa + ?
            WHERE id = ?`
          ).run(cappedProfit, userId);
        } else {
          payoutFcfa = 0;
          applyLedgerMovement({
            userId,
            type: 'BET_LOSS',
            ledgerAmountFcfa: stake,
            availableDelta: 0,
            lockedDelta: -availableUsed,
            reference: sessionId,
            metadata: { correctCount, minRequired: rule.minCorrectToWin, playOnlyUsed },
          });

          db.prepare(
            `UPDATE users SET
              total_losses = total_losses + 1,
              total_lost_fcfa = total_lost_fcfa + ?
            WHERE id = ?`
          ).run(stake, userId);
        }
      } else {
        // Partie gratuite : uniquement points gratuits (jamais mélangés aux FCFA)
        if (won) {
          db.prepare('UPDATE users SET total_wins = total_wins + 1 WHERE id = ?').run(userId);
        } else {
          db.prepare('UPDATE users SET total_losses = total_losses + 1 WHERE id = ?').run(userId);
        }
      }

      db.prepare(
        `UPDATE users SET
          free_points = free_points + ?,
          total_games = total_games + 1,
          total_correct = total_correct + ?,
          total_answered = total_answered + ?,
          rank_title = ?
        WHERE id = ?`
      ).run(rawFreePoints, correctCount, riddles.length, rank, userId);

      db.prepare(
        `UPDATE game_sessions SET
          host_answers_json = ?, host_score = ?, payout_fcfa = ?,
          winner_user_id = ?, status = 'TERMINEE', grade_out_of_20 = ?,
          rank_title = ?, finished_at = ?
        WHERE id = ?`
      ).run(
        JSON.stringify(records),
        correctCount,
        payoutFcfa,
        won ? userId : null,
        gradeOutOf20,
        rank,
        now,
        sessionId
      );
    });

    writeAuditLog({
      actorUserId: userId,
      action: 'SOLO_GAME_SETTLED',
      targetType: 'game_session',
      targetId: sessionId,
      details: { stake, won, payoutFcfa, netProfitFcfa, freePointsEarned: rawFreePoints },
      ipAddress: req.ip,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;

    res.json({
      won,
      correctCount,
      totalCount: riddles.length,
      minCorrectToWin: rule.minCorrectToWin,
      gradeOutOf20,
      rank,
      freePointsEarned: rawFreePoints,
      payoutFcfa,
      netProfitFcfa,
      records,
      user: sanitizeUserRow(freshUser),
    });
  }
);

gamesAndSocialRouter.post(
  '/games/solo/:id/cancel',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const sessionId = String(req.params.id);

    const session = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!session || String(session.host_user_id) !== userId) {
      res.status(404).json({ error: 'Partie introuvable.' });
      return;
    }
    if (session.status !== 'EN_COURS') {
      res.status(409).json({ error: 'Partie non annulable.' });
      return;
    }

    const stake = Number(session.stake_fcfa);
    const playOnlyUsed = Math.max(0, Number(session.play_only_used_fcfa ?? 0));
    const availableUsed = Math.max(0, stake - playOnlyUsed);
    runAtomic(() => {
      if (stake > 0) {
        applyPlayWalletRefund({
          userId,
          playOnlyUsed,
          availableUsed,
          unlockAvailable: true,
          ledgerType: 'BET_REFUND',
          reference: sessionId,
          metadata: { reason: 'Annulation technique' },
        });
      }
      db.prepare(
        "UPDATE game_sessions SET status = 'ANNULEE', finished_at = ? WHERE id = ?"
      ).run(new Date().toISOString(), sessionId);
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ refunded: stake, user: sanitizeUserRow(freshUser) });
  }
);

// === AMIS, DUELS ET ASSISTANCE PAYANTE ===

gamesAndSocialRouter.get('/friends', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare(
      `SELECT f.*,
              u1.username AS u1_name, u1.avatar_url AS u1_avatar, u1.rank_title AS u1_rank,
              u2.username AS u2_name, u2.avatar_url AS u2_avatar, u2.rank_title AS u2_rank
       FROM friends f
       JOIN users u1 ON u1.id = f.user_id
       JOIN users u2 ON u2.id = f.friend_id
       WHERE f.user_id = ? OR f.friend_id = ?
       ORDER BY f.created_at DESC`
    )
    .all(userId, userId) as Record<string, unknown>[];

  const friends = rows.map((r) => {
    const isOutgoing = String(r.user_id) === userId;
    return {
      id: String(r.id),
      userId,
      friendId: isOutgoing ? String(r.friend_id) : String(r.user_id),
      friendUsername: isOutgoing ? String(r.u2_name) : String(r.u1_name),
      friendAvatarUrl: isOutgoing
        ? r.u2_avatar
          ? String(r.u2_avatar)
          : null
        : r.u1_avatar
          ? String(r.u1_avatar)
          : null,
      friendRank: isOutgoing ? String(r.u2_rank) : String(r.u1_rank),
      status: String(r.status),
      direction: isOutgoing ? 'OUTGOING' : 'INCOMING',
      createdAt: String(r.created_at),
    };
  });

  res.json({ friends });
});

gamesAndSocialRouter.post(
  '/friends/invite',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const identifier = String(req.body?.identifier ?? '').trim();

    if (!identifier) {
      res.status(400).json({ error: 'Identifiant (LDF-...) ou pseudo requis.' });
      return;
    }

    const target = db
      .prepare('SELECT id, username FROM users WHERE id = ? OR username_key = ?')
      .get(identifier.toUpperCase(), identifier.toLowerCase()) as
      | { id: string; username: string }
      | undefined;

    if (!target) {
      res.status(404).json({ error: 'Aucun joueur trouvé avec cet identifiant.' });
      return;
    }
    if (target.id === userId) {
      res.status(400).json({ error: 'Tu ne peux pas t’ajouter toi-même.' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT id, status FROM friends
         WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`
      )
      .get(userId, target.id, target.id, userId) as
      | { id: string; status: string }
      | undefined;

    if (existing) {
      res.status(409).json({ error: 'Une relation ou invitation existe déjà avec ce joueur.' });
      return;
    }

    const relId = `FR-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO friends (id, user_id, friend_id, status, created_at)
       VALUES (?, ?, ?, 'PENDING', ?)`
    ).run(relId, userId, target.id, new Date().toISOString());

    pushRealtimeEvent(target.id, 'friend:invite', {
      id: relId,
      fromUsername: String(req.authUser!.username),
    });

    res.status(201).json({ id: relId, friendUsername: target.username });
  }
);

gamesAndSocialRouter.post(
  '/friends/:id/respond',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const relId = String(req.params.id);
    const accept = Boolean(req.body?.accept);

    const rel = db
      .prepare('SELECT * FROM friends WHERE id = ?')
      .get(relId) as Record<string, unknown> | undefined;

    if (!rel || String(rel.friend_id) !== userId || rel.status !== 'PENDING') {
      res.status(404).json({ error: 'Invitation introuvable.' });
      return;
    }

    const nextStatus = accept ? 'ACCEPTED' : 'REJECTED';
    db.prepare('UPDATE friends SET status = ? WHERE id = ?').run(nextStatus, relId);

    pushRealtimeEvent(String(rel.user_id), 'friend:updated', {
      id: relId,
      status: nextStatus,
    });

    res.json({ ok: true, status: nextStatus });
  }
);

gamesAndSocialRouter.get('/duels/list', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);

  const rows = db
    .prepare(
      `SELECT DISTINCT g.*, hu.username AS host_username, gu.username AS guest_username
       FROM game_sessions g
       JOIN users hu ON hu.id = g.host_user_id
       LEFT JOIN users gu ON gu.id = g.guest_user_id
       WHERE g.mode = 'DUEL'
         AND (
           g.host_user_id = ?
           OR g.guest_user_id = ?
           OR (g.guest_user_id IS NULL AND g.status = 'EN_ATTENTE')
         )
       ORDER BY g.created_at DESC
       LIMIT 30`
    )
    .all(userId, userId) as Record<string, unknown>[];

  const assistRows = db
    .prepare(
      `SELECT a.*, ru.username AS requester_username, hu.username AS helper_username
       FROM assistance_requests a
       JOIN users ru ON ru.id = a.requester_id
       JOIN users hu ON hu.id = a.helper_id
       WHERE a.requester_id = ? OR a.helper_id = ?
       ORDER BY a.created_at DESC
       LIMIT 20`
    )
    .all(userId, userId) as Record<string, unknown>[];

  res.json({
    duels: rows.map((r) => ({
      id: String(r.id),
      mode: 'DUEL',
      category: String(r.category),
      difficulty: String(r.difficulty),
      stage: Number(r.stage),
      stakeFcfa: Number(r.stake_fcfa),
      potentialWinFcfa: Number(r.potential_win_fcfa),
      payoutFcfa: Number(r.payout_fcfa),
      hostUserId: String(r.host_user_id),
      hostUsername: String(r.host_username),
      guestUserId: r.guest_user_id ? String(r.guest_user_id) : null,
      guestUsername: r.guest_username ? String(r.guest_username) : null,
      hostScore: Number(r.host_score),
      guestScore: Number(r.guest_score),
      winnerUserId: r.winner_user_id ? String(r.winner_user_id) : null,
      status: String(r.status),
      riddles:
        r.status === 'EN_COURS' || r.status === 'TERMINEE'
          ? JSON.parse(String(r.riddles_json))
          : [],
      hostSubmitted: JSON.parse(String(r.host_answers_json)).length > 0,
      guestSubmitted: JSON.parse(String(r.guest_answers_json)).length > 0,
      createdAt: String(r.created_at),
    })),
    assistanceRequests: assistRows.map((a) => ({
      id: String(a.id),
      gameSessionId: String(a.game_session_id),
      requesterId: String(a.requester_id),
      requesterUsername: String(a.requester_username),
      helperId: String(a.helper_id),
      helperUsername: String(a.helper_username),
      feeFcfa: Number(a.fee_fcfa),
      durationSeconds: Number(a.duration_seconds),
      status: String(a.status),
      startedAt: a.started_at ? String(a.started_at) : null,
      expiresAt: a.expires_at ? String(a.expires_at) : null,
      createdAt: String(a.created_at),
    })),
  });
});

gamesAndSocialRouter.post(
  '/duels/create',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const {
      category = 'Toutes',
      difficulty = 'Moyen',
      stakeFcfa = 0,
      guestUserId = null,
      idempotencyKey,
    } = req.body ?? {};

    const cleanGuestId = guestUserId ? String(guestUserId).trim() : null;
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();
    const parsedStake = Math.floor(Number(stakeFcfa) || 0);
    if (!RIDDLE_PAID_PLAY_ENABLED && parsedStake !== 0) {
      res.status(403).json({ error: FREE_ONLY_MESSAGE });
      return;
    }
    const cfg = getFinancialConfig();

    if (cleanGuestId === userId) {
      res.status(400).json({ error: 'Tu ne peux pas te défier toi-même.' });
      return;
    }

    // Protection contre les invitations en double via clé d'idempotence ou doublon récent identique
    const existingByIdem = db
      .prepare('SELECT id FROM game_sessions WHERE idempotency_key = ? AND host_user_id = ?')
      .get(idem, userId) as { id: string } | undefined;
    if (existingByIdem) {
      const freshUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as Record<string, unknown>;
      res.status(200).json({
        duelId: existingByIdem.id,
        deduplicated: true,
        user: sanitizeUserRow(freshUser),
      });
      return;
    }

    if (cleanGuestId) {
      const existingPendingInvite = db
        .prepare(
          `SELECT id FROM game_sessions
           WHERE mode = 'DUEL'
             AND status = 'EN_ATTENTE'
             AND host_user_id = ?
             AND guest_user_id = ?
             AND category = ?
             AND difficulty = ?
             AND stake_fcfa = ?`
        )
        .get(userId, cleanGuestId, category, difficulty, parsedStake) as
        | { id: string }
        | undefined;
      if (existingPendingInvite) {
        res.status(409).json({
          error: `Une invitation identique (${existingPendingInvite.id}) est déjà en attente pour ce joueur.`,
        });
        return;
      }
    }

    if (parsedStake > 0) {
      if (!isRealMoneyRegulatoryReady(cfg)) {
        res.status(403).json({
          error:
            'Les duels en argent réel FCFA sont désactivés en attente de validation réglementaire (agrément requis dans Administration).',
        });
        return;
      }
      const age = calculateAgeYears(String(user.birth_date ?? ''));
      if (age === null || age < cfg.minAge) {
        res.status(403).json({
          error: `Âge minimum ${cfg.minAge} ans requis dans le Profil pour un duel payant.`,
        });
        return;
      }
      if (parsedStake < cfg.minBetFcfa) {
        res.status(400).json({
          error: `Mise minimale : ${cfg.minBetFcfa} FCFA.`,
        });
        return;
      }
    }

    const { riddles } = generateRoundRiddles({
      category: category as RiddleCategory,
      difficulty: difficulty as Difficulty | 'Mixte',
      count: 5,
      seenIds: new Set(),
      generationSeed: Date.now(),
      extraRiddles: getCustomRiddlesFromDb(),
    });

    const duelId = `DUEL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    try {
      runAtomic(() => {
        let playOnlyUsed = 0;
        if (parsedStake > 0) {
          const deducted = applyPlayWalletDeduction({
            userId,
            stakeFcfa: parsedStake,
            lockAvailable: true,
            ledgerType: 'BET_LOCK',
            reference: duelId,
            metadata: { mode: 'DUEL' },
          });
          playOnlyUsed = deducted.playOnlyUsed;
        }

        db.prepare(
          `INSERT INTO game_sessions (
            id, mode, category, difficulty, stage, stake_fcfa, play_only_used_fcfa, potential_win_fcfa,
            host_user_id, guest_user_id, riddles_json, status, idempotency_key, created_at
          ) VALUES (?, 'DUEL', ?, ?, 1, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?, ?)`
        ).run(
          duelId,
          category,
          difficulty,
          parsedStake,
          playOnlyUsed,
          parsedStake * 2,
          userId,
          cleanGuestId,
          JSON.stringify(riddles),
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

    if (cleanGuestId) {
      pushRealtimeEvent(cleanGuestId, 'duel:invite', {
        duelId,
        hostUsername: String(user.username),
        stakeFcfa: parsedStake,
        difficulty,
      });
    }

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.status(201).json({ duelId, user: sanitizeUserRow(freshUser) });
  }
);

gamesAndSocialRouter.post(
  '/duels/:id/join',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const duelId = String(req.params.id);

    const duel = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(duelId) as Record<string, unknown> | undefined;

    if (!duel || duel.mode !== 'DUEL' || duel.status !== 'EN_ATTENTE') {
      res.status(404).json({ error: 'Duel introuvable ou déjà démarré.' });
      return;
    }
    if (String(duel.host_user_id) === userId) {
      res.status(400).json({ error: 'Tu es déjà l’hôte de ce duel.' });
      return;
    }
    if (duel.guest_user_id && String(duel.guest_user_id) !== userId) {
      res.status(403).json({ error: 'Ce duel privé est réservé à un autre joueur.' });
      return;
    }

    const stake = Number(duel.stake_fcfa);
    if (!RIDDLE_PAID_PLAY_ENABLED && stake !== 0) {
      res.status(403).json({ error: FREE_ONLY_MESSAGE });
      return;
    }
    const cfg = getFinancialConfig();
    if (stake > 0) {
      if (!isRealMoneyRegulatoryReady(cfg)) {
        res.status(403).json({
          error:
            'Les duels en argent réel FCFA sont désactivés en attente de validation réglementaire.',
        });
        return;
      }
      const age = calculateAgeYears(String(user.birth_date ?? ''));
      if (age === null || age < cfg.minAge) {
        res.status(403).json({
          error: `Âge minimum ${cfg.minAge} ans requis dans le Profil.`,
        });
        return;
      }
    }

    try {
      runAtomic(() => {
        let guestPlayOnlyUsed = 0;
        if (stake > 0) {
          const deducted = applyPlayWalletDeduction({
            userId,
            stakeFcfa: stake,
            lockAvailable: true,
            ledgerType: 'BET_LOCK',
            reference: duelId,
            metadata: { mode: 'DUEL_JOIN' },
          });
          guestPlayOnlyUsed = deducted.playOnlyUsed;
        }
        db.prepare(
          "UPDATE game_sessions SET guest_user_id = ?, guest_play_only_used_fcfa = ?, status = 'EN_COURS' WHERE id = ?"
        ).run(userId, guestPlayOnlyUsed, duelId);
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Solde insuffisant.',
      });
      return;
    }

    pushRealtimeEvent(String(duel.host_user_id), 'duel:started', {
      duelId,
      guestUsername: String(user.username),
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ ok: true, duelId, user: sanitizeUserRow(freshUser) });
  }
);

gamesAndSocialRouter.post(
  '/duels/:id/decline',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const duelId = String(req.params.id);

    const duel = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(duelId) as Record<string, unknown> | undefined;

    if (!duel || duel.status !== 'EN_ATTENTE') {
      res.status(404).json({ error: 'Duel non annulable.' });
      return;
    }
    if (
      String(duel.host_user_id) !== userId &&
      String(duel.guest_user_id ?? '') !== userId
    ) {
      res.status(403).json({ error: 'Non autorisé.' });
      return;
    }

    const stake = Number(duel.stake_fcfa);
    const hostPlayOnlyUsed = Math.max(0, Number(duel.play_only_used_fcfa ?? 0));
    const hostAvailableUsed = Math.max(0, stake - hostPlayOnlyUsed);
    runAtomic(() => {
      if (stake > 0) {
        applyPlayWalletRefund({
          userId: String(duel.host_user_id),
          playOnlyUsed: hostPlayOnlyUsed,
          availableUsed: hostAvailableUsed,
          unlockAvailable: true,
          ledgerType: 'BET_REFUND',
          reference: duelId,
          metadata: { reason: 'Duel refusé ou annulé' },
        });
      }
      db.prepare(
        "UPDATE game_sessions SET status = 'ANNULEE', finished_at = ? WHERE id = ?"
      ).run(new Date().toISOString(), duelId);
    });

    pushRealtimeEvent(String(duel.host_user_id), 'duel:declined', { duelId });
    res.json({ ok: true });
  }
);

gamesAndSocialRouter.post(
  '/duels/:id/submit',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const duelId = String(req.params.id);
    const { answers = [] } = req.body ?? {};

    const duel = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(duelId) as Record<string, unknown> | undefined;

    if (!duel || duel.status !== 'EN_COURS') {
      res.status(404).json({ error: 'Duel non actif.' });
      return;
    }

    const isHost = String(duel.host_user_id) === userId;
    const isGuest = String(duel.guest_user_id) === userId;
    if (!isHost && !isGuest) {
      res.status(403).json({ error: 'Tu ne participes pas à ce duel.' });
      return;
    }

    const riddles = JSON.parse(String(duel.riddles_json)) as Riddle[];
    const submitted = Array.isArray(answers) ? answers : [];
    let score = 0;
    const evaluated = riddles.map((riddle, idx) => {
      const entry = submitted[idx] as
        | { userAnswer?: string; userLanguage?: Language | '' }
        | undefined;
      const evalRes = evaluateAnswer(
        String(entry?.userAnswer ?? ''),
        (entry?.userLanguage ?? '') as Language | '',
        riddle
      );
      if (evalRes.isCorrect) score += 1;
      return {
        phonetic: riddle.phonetic,
        answer: riddle.answer,
        userAnswer: String(entry?.userAnswer ?? ''),
        userLanguage: String(entry?.userLanguage ?? ''),
        isCorrect: evalRes.isCorrect,
      };
    });

    let settled = false;
    let winnerId: string | null = null;

    runAtomic(() => {
      if (isHost) {
        db.prepare(
          'UPDATE game_sessions SET host_answers_json = ?, host_score = ? WHERE id = ?'
        ).run(JSON.stringify(evaluated), score, duelId);
      } else {
        db.prepare(
          'UPDATE game_sessions SET guest_answers_json = ?, guest_score = ? WHERE id = ?'
        ).run(JSON.stringify(evaluated), score, duelId);
      }

      const fresh = db
        .prepare('SELECT * FROM game_sessions WHERE id = ?')
        .get(duelId) as Record<string, unknown>;

      const hostAns = JSON.parse(String(fresh.host_answers_json)) as unknown[];
      const guestAns = JSON.parse(String(fresh.guest_answers_json)) as unknown[];

      if (hostAns.length > 0 && guestAns.length > 0) {
        settled = true;
        const hId = String(fresh.host_user_id);
        const gId = String(fresh.guest_user_id);
        const hScore = Number(fresh.host_score);
        const gScore = Number(fresh.guest_score);
        const stake = Number(fresh.stake_fcfa);
        const pot = stake * 2;
        const now = new Date().toISOString();

        const hPlayOnly = Math.max(0, Number(fresh.play_only_used_fcfa ?? 0));
        const hAvail = Math.max(0, stake - hPlayOnly);
        const gPlayOnly = Math.max(0, Number(fresh.guest_play_only_used_fcfa ?? 0));
        const gAvail = Math.max(0, stake - gPlayOnly);

        if (hScore === gScore) {
          // Match nul : restitution intégrale des mises (avec préservation du solde Jeu uniquement)
          if (stake > 0) {
            applyPlayWalletRefund({
              userId: hId,
              playOnlyUsed: hPlayOnly,
              availableUsed: hAvail,
              unlockAvailable: true,
              ledgerType: 'BET_REFUND',
              reference: duelId,
              metadata: { reason: 'Égalité en duel' },
            });
            applyPlayWalletRefund({
              userId: gId,
              playOnlyUsed: gPlayOnly,
              availableUsed: gAvail,
              unlockAvailable: true,
              ledgerType: 'BET_REFUND',
              reference: duelId,
              metadata: { reason: 'Égalité en duel' },
            });
          }
        } else {
          winnerId = hScore > gScore ? hId : gId;
          const loserId = winnerId === hId ? gId : hId;
          const winnerAvail = winnerId === hId ? hAvail : gAvail;
          const loserAvail = loserId === hId ? hAvail : gAvail;

          if (stake > 0) {
            const { cappedProfit } = computeCappedWin(winnerId, stake);
            const totalPayout = stake + cappedProfit;

            applyLedgerMovement({
              userId: winnerId,
              type: 'BET_WIN',
              ledgerAmountFcfa: cappedProfit,
              availableDelta: totalPayout,
              lockedDelta: -winnerAvail,
              reference: duelId,
              metadata: { duelPot: pot },
            });
            applyLedgerMovement({
              userId: loserId,
              type: 'BET_LOSS',
              ledgerAmountFcfa: stake,
              availableDelta: 0,
              lockedDelta: -loserAvail,
              reference: duelId,
            });
            db.prepare(
              'UPDATE users SET total_wins = total_wins + 1, total_won_fcfa = total_won_fcfa + ?, total_games = total_games + 1 WHERE id = ?'
            ).run(cappedProfit, winnerId);
            db.prepare(
              'UPDATE users SET total_losses = total_losses + 1, total_lost_fcfa = total_lost_fcfa + ?, total_games = total_games + 1 WHERE id = ?'
            ).run(stake, loserId);
          } else {
            db.prepare(
              'UPDATE users SET total_wins = total_wins + 1, free_points = free_points + 25, total_games = total_games + 1 WHERE id = ?'
            ).run(winnerId);
            db.prepare(
              'UPDATE users SET total_losses = total_losses + 1, total_games = total_games + 1 WHERE id = ?'
            ).run(loserId);
          }
        }

        db.prepare(
          "UPDATE game_sessions SET winner_user_id = ?, payout_fcfa = ?, status = 'TERMINEE', finished_at = ? WHERE id = ?"
        ).run(winnerId, winnerId ? pot : stake, now, duelId);
      }
    });

    if (settled) {
      pushRealtimeEvent(String(duel.host_user_id), 'duel:finished', {
        duelId,
        winnerId,
      });
      if (duel.guest_user_id) {
        pushRealtimeEvent(String(duel.guest_user_id), 'duel:finished', {
          duelId,
          winnerId,
        });
      }
    } else {
      const otherId = isHost
        ? String(duel.guest_user_id)
        : String(duel.host_user_id);
      pushRealtimeEvent(otherId, 'duel:answer', { duelId, submittedBy: userId });
    }

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ ok: true, score, settled, winnerId, user: sanitizeUserRow(freshUser) });
  }
);

// === ASSISTANCE PAYANTE : INVITER UN AMI POUR M'AIDER ===

gamesAndSocialRouter.post(
  '/assistance/invite',
  requireAuth,
  (req: AuthedRequest, res) => {
    if (!RIDDLE_PAID_PLAY_ENABLED) {
      res.status(403).json({ error: 'L’assistance payante est indisponible en mode gratuit.' });
      return;
    }
    const userId = String(req.authUser!.id);
    const { gameSessionId, helperId, idempotencyKey } = req.body ?? {};
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();

    if (!gameSessionId || !helperId) {
      res.status(400).json({ error: 'Partie et ami requis.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM assistance_requests WHERE idempotency_key = ?')
      .get(idem) as Record<string, unknown> | undefined;
    if (existing) {
      res.json({ id: String(existing.id), status: String(existing.status) });
      return;
    }

    const session = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(String(gameSessionId)) as Record<string, unknown> | undefined;
    if (!session || session.status !== 'EN_COURS') {
      res.status(404).json({ error: 'Partie active introuvable.' });
      return;
    }

    // Anti-abus : l'assistant ne peut pas être le joueur lui-même ni l'adversaire du duel
    if (
      String(helperId) === userId ||
      String(helperId) === String(session.guest_user_id ?? '') ||
      (String(session.mode) === 'DUEL' && String(helperId) === String(session.host_user_id))
    ) {
      res.status(403).json({
        error: 'Action interdite : un adversaire du duel ne peut pas être assistant.',
      });
      return;
    }

    const cfg = getFinancialConfig();
    const assistId = `AST-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    try {
      runAtomic(() => {
        applyLedgerMovement({
          userId,
          type: 'ASSISTANCE_FEE',
          ledgerAmountFcfa: cfg.assistanceFeeFcfa,
          availableDelta: -cfg.assistanceFeeFcfa,
          lockedDelta: 0,
          reference: assistId,
          metadata: { gameSessionId, helperId },
        });

        db.prepare(
          `INSERT INTO assistance_requests (
            id, game_session_id, requester_id, helper_id, fee_fcfa,
            idempotency_key, duration_seconds, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 90, 'PAID_PENDING', ?)`
        ).run(
          assistId,
          String(gameSessionId),
          userId,
          String(helperId),
          cfg.assistanceFeeFcfa,
          idem,
          now
        );
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Solde insuffisant pour payer l’assistance.',
      });
      return;
    }

    pushRealtimeEvent(String(helperId), 'assist:invite', {
      assistId,
      gameSessionId,
      requesterUsername: String(req.authUser!.username),
      feeFcfa: cfg.assistanceFeeFcfa,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.status(201).json({
      id: assistId,
      feeFcfa: cfg.assistanceFeeFcfa,
      user: sanitizeUserRow(freshUser),
    });
  }
);

gamesAndSocialRouter.post(
  '/assistance/:id/respond',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const assistId = String(req.params.id);
    const accept = Boolean(req.body?.accept);

    const ast = db
      .prepare('SELECT * FROM assistance_requests WHERE id = ?')
      .get(assistId) as Record<string, unknown> | undefined;

    if (!ast || String(ast.helper_id) !== userId || ast.status !== 'PAID_PENDING') {
      res.status(404).json({ error: 'Demande d’assistance introuvable.' });
      return;
    }

    const now = new Date();
    if (accept) {
      const expires = new Date(
        now.getTime() + Number(ast.duration_seconds) * 1000
      );
      db.prepare(
        "UPDATE assistance_requests SET status = 'ACTIVE', started_at = ?, expires_at = ? WHERE id = ?"
      ).run(now.toISOString(), expires.toISOString(), assistId);

      pushRealtimeEvent(String(ast.requester_id), 'assist:accepted', {
        assistId,
        helperUsername: String(req.authUser!.username),
        expiresAt: expires.toISOString(),
      });
      res.json({ ok: true, status: 'ACTIVE', expiresAt: expires.toISOString() });
      return;
    }

    // Refusé : remboursement automatique du tarif payé
    runAtomic(() => {
      applyLedgerMovement({
        userId: String(ast.requester_id),
        type: 'BET_REFUND',
        ledgerAmountFcfa: Number(ast.fee_fcfa),
        availableDelta: Number(ast.fee_fcfa),
        lockedDelta: 0,
        reference: assistId,
        metadata: { reason: 'Assistance refusée par l’ami' },
      });
      db.prepare(
        "UPDATE assistance_requests SET status = 'REFUNDED' WHERE id = ?"
      ).run(assistId);
    });

    pushRealtimeEvent(String(ast.requester_id), 'assist:rejected', { assistId });
    res.json({ ok: true, status: 'REFUNDED' });
  }
);

gamesAndSocialRouter.post(
  '/assistance/:id/suggest',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const assistId = String(req.params.id);
    const hintText = String(req.body?.hint ?? '').trim();

    const ast = db
      .prepare('SELECT * FROM assistance_requests WHERE id = ?')
      .get(assistId) as Record<string, unknown> | undefined;

    if (!ast || String(ast.helper_id) !== userId || ast.status !== 'ACTIVE') {
      res.status(404).json({ error: 'Session d’assistance inactive.' });
      return;
    }
    if (
      ast.expires_at &&
      new Date(String(ast.expires_at)).getTime() < Date.now()
    ) {
      db.prepare(
        "UPDATE assistance_requests SET status = 'COMPLETED' WHERE id = ?"
      ).run(assistId);
      res.status(410).json({ error: 'Temps d’assistance expiré.' });
      return;
    }

    pushRealtimeEvent(String(ast.requester_id), 'assist:hint', {
      assistId,
      from: String(req.authUser!.username),
      hint: hintText,
    });
    res.json({ ok: true });
  }
);
