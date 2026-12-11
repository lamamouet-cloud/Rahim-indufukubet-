import crypto from 'node:crypto';
import { Router } from 'express';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  getUserDailyTotals,
  requireAuth,
  sanitizeUserRow,
} from '../security.ts';
import {
  applyBonusMovement,
  applyLedgerMovement,
  applyPlayWalletDeduction,
  applyPlayWalletRefund,
  computeCappedWin,
  getFinancialConfig,
  isRealMoneyRegulatoryReady,
} from '../services/wallet.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const casinoRouter = Router();

interface MinesInternalState {
  minesCount: number;
  bombIndices: number[];
  revealedIndices: number[];
  nextMultiplier: number;
}

interface ShooterInternalState {
  difficulty: 'NORMAL' | 'EXPERT';
  maxRounds: number;
  currentRound: number;
  shots: Array<{
    round: number;
    targetZone: number;
    keeperZones: number[];
    isGoal: boolean;
  }>;
}

const SHOOTER_MULTIPLIERS: Record<'NORMAL' | 'EXPERT', number[]> = {
  NORMAL: [1.2, 1.5, 1.9, 2.4, 3.05],
  EXPERT: [1.6, 2.65, 4.4, 7.35, 12.25],
};

function computeMinesMultiplier(minesCount: number, revealedCount: number): number {
  if (revealedCount <= 0) return 1;
  let m = 0.96;
  for (let i = 0; i < revealedCount; i++) {
    const remainingTotal = 25 - i;
    const remainingSafe = 25 - minesCount - i;
    if (remainingSafe <= 0) break;
    m *= remainingTotal / remainingSafe;
  }
  return Math.round(m * 100) / 100;
}

function drawUniqueIndices(total: number, count: number): number[] {
  const pool = Array.from({ length: total }, (_, idx) => idx);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count).sort((a, b) => a - b);
}

function formatCasinoRound(row: Record<string, unknown>) {
  const status = String(row.status) as 'ACTIVE' | 'WON' | 'LOST';
  const gameType = String(row.game_type) as
    | 'MINES'
    | 'SHOOTER'
    | 'LUCKY_NUMBER'
    | 'SLOT'
    | 'ROULETTE'
    | 'BLACKJACK'
    | 'CRASH';
  const rawState = JSON.parse(
    String(row.state_json || '{}')
  ) as Record<string, unknown>;

  let publicState: Record<string, unknown> = rawState;
  if (gameType === 'MINES' && status === 'ACTIVE') {
    publicState = {
      minesCount: rawState.minesCount,
      revealedIndices: rawState.revealedIndices ?? [],
      nextMultiplier: rawState.nextMultiplier ?? 1,
    };
  } else if (gameType === 'CRASH' && status === 'ACTIVE') {
    publicState = {
      startedAtMs: rawState.startedAtMs,
      autoCashoutMultiplier: rawState.autoCashoutMultiplier ?? null,
    };
  }

  return {
    id: String(row.id),
    userId: String(row.user_id),
    gameType,
    stakeFcfa: Number(row.stake_fcfa),
    multiplier: Number(row.multiplier),
    payoutFcfa: Number(row.payout_fcfa),
    netFcfa: Number(row.net_fcfa),
    status,
    usedBonusFcfa: Boolean(row.used_bonus_fcfa),
    playOnlyUsedFcfa: Number(row.play_only_used_fcfa ?? 0),
    summary: String(row.summary ?? ''),
    state: publicState,
    createdAt: String(row.created_at),
    settledAt: row.settled_at ? String(row.settled_at) : null,
  };
}

function validateCasinoStakeEligibility(
  req: AuthedRequest,
  parsedStake: number,
  useBonus: boolean
): string | null {
  const user = req.authUser!;
  const userId = String(user.id);
  const cfg = getFinancialConfig();

  if (!cfg.casinoAuthorized) {
    return 'La section Casino est actuellement suspendue par l’administration.';
  }
  if (user.self_excluded_until) {
    const until = new Date(String(user.self_excluded_until));
    if (until.getTime() > Date.now()) {
      return `Compte en auto-exclusion jusqu’au ${until.toLocaleDateString('fr-FR')}.`;
    }
  }
  const age = calculateAgeYears(String(user.birth_date ?? ''));
  if (age === null || age < cfg.minAge) {
    return `Contrôle d’âge : complétez votre date de naissance (${cfg.minAge} ans minimum) dans le Profil pour jouer au Casino.`;
  }
  if (!Number.isFinite(parsedStake) || parsedStake < cfg.minBetFcfa) {
    return `La mise minimale au Casino est de ${cfg.minBetFcfa} FCFA.`;
  }
  if (useBonus && !cfg.bonusPlayEnabled) {
    return 'L’utilisation du solde Bonus au Casino est actuellement désactivée.';
  }
  if (!useBonus && !isRealMoneyRegulatoryReady(cfg)) {
    return 'Mises en argent réel FCFA désactivées en attente de validation réglementaire.';
  }
  if (!useBonus) {
    const { betsToday } = getUserDailyTotals(userId);
    const dailyBetLimit = Number(user.daily_bet_limit ?? 300000);
    if (betsToday + parsedStake > dailyBetLimit) {
      return `Limite de mise journalière atteinte (${dailyBetLimit.toLocaleString('fr-FR')} FCFA).`;
    }
  }
  return null;
}

function settleCasinoWinInTx(params: {
  roundId: string;
  userId: string;
  stake: number;
  playOnlyUsed?: number;
  multiplier: number;
  usedBonus: boolean;
  summary: string;
  stateJson: string;
}): { payout: number; net: number } {
  const now = new Date().toISOString();
  const rawTotalPayout = Math.round(params.stake * params.multiplier);
  const rawProfit = Math.max(0, rawTotalPayout - params.stake);
  const playOnlyUsed = Math.max(0, Number(params.playOnlyUsed ?? 0));
  const availableUsed = Math.max(0, params.stake - playOnlyUsed);

  let payout = rawTotalPayout;
  let net = rawProfit;

  if (params.usedBonus) {
    applyBonusMovement({
      userId: params.userId,
      type: 'BONUS_CASINO_WIN',
      amountFcfa: payout,
      bonusDelta: payout,
      reference: params.roundId,
      metadata: { multiplier: params.multiplier },
    });
    db.prepare(
      'UPDATE users SET total_wins = total_wins + 1, total_games = total_games + 1 WHERE id = ?'
    ).run(params.userId);
  } else {
    const { cappedProfit } = computeCappedWin(params.userId, rawProfit);
    payout = params.stake + cappedProfit;
    net = cappedProfit;
    applyLedgerMovement({
      userId: params.userId,
      type: 'CASINO_BET_WIN',
      ledgerAmountFcfa: cappedProfit,
      availableDelta: payout,
      lockedDelta: -availableUsed,
      reference: params.roundId,
      metadata: { multiplier: params.multiplier, playOnlyUsed },
    });
    db.prepare(
      'UPDATE users SET total_wins = total_wins + 1, total_won_fcfa = total_won_fcfa + ?, total_games = total_games + 1 WHERE id = ?'
    ).run(cappedProfit, params.userId);
  }

  db.prepare(
    `UPDATE casino_rounds SET
      status = 'WON',
      multiplier = ?,
      payout_fcfa = ?,
      net_fcfa = ?,
      summary = ?,
      state_json = ?,
      settled_at = ?
     WHERE id = ? AND status = 'ACTIVE'`
  ).run(
    params.multiplier,
    payout,
    net,
    params.summary,
    params.stateJson,
    now,
    params.roundId
  );

  return { payout, net };
}

function settleCasinoLossInTx(params: {
  roundId: string;
  userId: string;
  stake: number;
  playOnlyUsed?: number;
  usedBonus: boolean;
  summary: string;
  stateJson: string;
}): void {
  const now = new Date().toISOString();
  const playOnlyUsed = Math.max(0, Number(params.playOnlyUsed ?? 0));
  const availableUsed = Math.max(0, params.stake - playOnlyUsed);

  if (params.usedBonus) {
    db.prepare(
      'UPDATE users SET total_losses = total_losses + 1, total_games = total_games + 1 WHERE id = ?'
    ).run(params.userId);
  } else {
    applyLedgerMovement({
      userId: params.userId,
      type: 'CASINO_BET_LOSS',
      ledgerAmountFcfa: params.stake,
      availableDelta: 0,
      lockedDelta: -availableUsed,
      reference: params.roundId,
      metadata: { playOnlyUsed },
    });
    db.prepare(
      'UPDATE users SET total_losses = total_losses + 1, total_lost_fcfa = total_lost_fcfa + ?, total_games = total_games + 1 WHERE id = ?'
    ).run(params.stake, params.userId);
  }

  db.prepare(
    `UPDATE casino_rounds SET
      status = 'LOST',
      multiplier = 0,
      payout_fcfa = 0,
      net_fcfa = ?,
      summary = ?,
      state_json = ?,
      settled_at = ?
     WHERE id = ? AND status = 'ACTIVE'`
  ).run(-params.stake, params.summary, params.stateJson, now, params.roundId);
}

casinoRouter.get('/casino/overview', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare(
      'SELECT * FROM casino_rounds WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
    )
    .all(userId) as Record<string, unknown>[];

  const rounds = rows.map(formatCasinoRound);
  const activeMinesRound =
    rounds.find((r) => r.gameType === 'MINES' && r.status === 'ACTIVE') ?? null;
  const activeShooterRound =
    rounds.find((r) => r.gameType === 'SHOOTER' && r.status === 'ACTIVE') ?? null;
  const activeBlackjackRound =
    rounds.find((r) => r.gameType === 'BLACKJACK' && r.status === 'ACTIVE') ?? null;
  const activeCrashRound =
    rounds.find((r) => r.gameType === 'CRASH' && r.status === 'ACTIVE') ?? null;

  res.json({
    activeMinesRound,
    activeShooterRound,
    activeBlackjackRound,
    activeCrashRound,
    rounds,
  });
});

// ========================
// 1. DÉMINAGE (MINES)
// ========================
casinoRouter.post('/casino/mines/start', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, minesCount = 5, useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const parsedMines = [3, 5, 7, 10].includes(Number(minesCount))
    ? Number(minesCount)
    : 5;
  const useBonus = Boolean(useBonusFcfa);

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const existingActive = db
    .prepare(
      "SELECT id FROM casino_rounds WHERE user_id = ? AND game_type = 'MINES' AND status = 'ACTIVE'"
    )
    .get(userId);
  if (existingActive) {
    res.status(409).json({ error: 'Une partie de Déminage est déjà en cours.' });
    return;
  }

  const roundId = `CAS-M-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const bombIndices = drawUniqueIndices(25, parsedMines);
  const state: MinesInternalState = {
    minesCount: parsedMines,
    bombIndices,
    revealedIndices: [],
    nextMultiplier: computeMinesMultiplier(parsedMines, 1),
  };

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({
          userId,
          type: 'BONUS_CASINO_LOCK',
          amountFcfa: parsedStake,
          bonusDelta: -parsedStake,
          reference: roundId,
        });
      } else {
        const deducted = applyPlayWalletDeduction({
          userId,
          stakeFcfa: parsedStake,
          lockAvailable: true,
          ledgerType: 'CASINO_BET_LOCK',
          reference: roundId,
        });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'MINES', ?, ?, 1, 0, 0, 'ACTIVE', ?, ?, ?, ?)`
      ).run(
        roundId,
        userId,
        parsedStake,
        playOnlyUsed,
        useBonus ? 1 : 0,
        JSON.stringify(state),
        `Déminage (${parsedMines} mines) — En cours`,
        now
      );
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const created = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;
  res.status(201).json({
    round: formatCasinoRound(created),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/mines/reveal', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId, tileIndex } = req.body ?? {};
  const idx = Number(tileIndex);

  if (!Number.isInteger(idx) || idx < 0 || idx >= 25) {
    res.status(400).json({ error: 'Case invalide.' });
    return;
  }

  let hitBomb = false;
  let autoWon = false;

  try {
    runAtomic(() => {
      const row = db
        .prepare(
          "SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'MINES'"
        )
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Partie de Déminage introuvable ou terminée.');
      }

      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as MinesInternalState;

      if (state.revealedIndices.includes(idx)) {
        throw new Error('Case déjà révélée.');
      }

      if (state.bombIndices.includes(idx)) {
        hitBomb = true;
        const finalState = { ...state, hitBombIndex: idx };
        settleCasinoLossInTx({
          roundId: String(roundId),
          userId,
          stake,
          playOnlyUsed,
          usedBonus,
          summary: `Déminage (${state.minesCount} mines) — Mine touchée`,
          stateJson: JSON.stringify(finalState),
        });
        return;
      }

      state.revealedIndices.push(idx);
      const safeTotal = 25 - state.minesCount;
      if (state.revealedIndices.length >= safeTotal) {
        autoWon = true;
        const multiplier = computeMinesMultiplier(state.minesCount, state.revealedIndices.length);
        settleCasinoWinInTx({
          roundId: String(roundId),
          userId,
          stake,
          playOnlyUsed,
          multiplier,
          usedBonus,
          summary: `Déminage (${state.minesCount} mines) — Grille pleine gagnée (${multiplier}x)`,
          stateJson: JSON.stringify(state),
        });
        return;
      }

      const multiplier = computeMinesMultiplier(state.minesCount, state.revealedIndices.length);
      db.prepare(
        'UPDATE casino_rounds SET multiplier = ?, payout_fcfa = ?, state_json = ? WHERE id = ?'
      ).run(multiplier, Math.round(stake * multiplier), JSON.stringify(state), String(roundId));
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur action déminage.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    hitBomb,
    autoWon,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/mines/cashout', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId } = req.body ?? {};

  try {
    runAtomic(() => {
      const row = db
        .prepare(
          "SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'MINES'"
        )
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Partie introuvable.');
      }
      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as MinesInternalState;
      if (state.revealedIndices.length === 0) {
        throw new Error('Révélez au moins une case avant d’encaisser.');
      }

      const multiplier = computeMinesMultiplier(state.minesCount, state.revealedIndices.length);
      settleCasinoWinInTx({
        roundId: String(roundId),
        userId,
        stake,
        playOnlyUsed,
        multiplier,
        usedBonus,
        summary: `Déminage (${state.minesCount} mines) — Encaissé (${multiplier}x)`,
        stateJson: JSON.stringify(state),
      });
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Encaissement impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 2. JEU DE TIR (SHOOTER)
// ========================
casinoRouter.post('/casino/shooter/start', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, difficulty = 'NORMAL', useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const diff = difficulty === 'EXPERT' ? 'EXPERT' : 'NORMAL';
  const useBonus = Boolean(useBonusFcfa);

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const existingActive = db
    .prepare(
      "SELECT id FROM casino_rounds WHERE user_id = ? AND game_type = 'SHOOTER' AND status = 'ACTIVE'"
    )
    .get(userId);
  if (existingActive) {
    res.status(409).json({ error: 'Une séance de tirs est déjà en cours.' });
    return;
  }

  const roundId = `CAS-S-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const state: ShooterInternalState = {
    difficulty: diff,
    maxRounds: 5,
    currentRound: 0,
    shots: [],
  };

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({ userId, type: 'BONUS_CASINO_LOCK', amountFcfa: parsedStake, bonusDelta: -parsedStake, reference: roundId });
      } else {
        const deducted = applyPlayWalletDeduction({ userId, stakeFcfa: parsedStake, lockAvailable: true, ledgerType: 'CASINO_BET_LOCK', reference: roundId });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'SHOOTER', ?, ?, 1, 0, 0, 'ACTIVE', ?, ?, ?, ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, useBonus ? 1 : 0, JSON.stringify(state), `Jeu de Tir (${diff}) — En cours`, now);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const created = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;

  res.status(201).json({
    round: formatCasinoRound(created),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/shooter/kick', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId, zone } = req.body ?? {};
  const targetZone = Number(zone);

  if (!Number.isInteger(targetZone) || targetZone < 0 || targetZone > 4) {
    res.status(400).json({ error: 'Zone de tir invalide.' });
    return;
  }

  let isGoal = false;
  let keeperZones: number[] = [];
  let finished = false;

  try {
    runAtomic(() => {
      const row = db
        .prepare("SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'SHOOTER'")
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Séance de tir introuvable.');
      }

      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as ShooterInternalState;

      const nextRoundNumber = state.currentRound + 1;
      const keeperCount = state.difficulty === 'EXPERT' ? 2 : 1;
      keeperZones = drawUniqueIndices(5, keeperCount);

      isGoal = !keeperZones.includes(targetZone);
      state.shots.push({
        round: nextRoundNumber,
        targetZone,
        keeperZones,
        isGoal,
      });
      state.currentRound = nextRoundNumber;

      if (!isGoal) {
        finished = true;
        settleCasinoLossInTx({
          roundId: String(roundId),
          userId,
          stake,
          playOnlyUsed,
          usedBonus,
          summary: `Jeu de Tir (${state.difficulty}) — Arrêt du gardien au tir #${nextRoundNumber}`,
          stateJson: JSON.stringify(state),
        });
      } else {
        const multiplier = SHOOTER_MULTIPLIERS[state.difficulty][nextRoundNumber - 1] ?? 1.5;
        if (nextRoundNumber >= state.maxRounds) {
          finished = true;
          settleCasinoWinInTx({
            roundId: String(roundId),
            userId,
            stake,
            playOnlyUsed,
            multiplier,
            usedBonus,
            summary: `Jeu de Tir (${state.difficulty}) — 5/5 buts marqués (${multiplier}x)`,
            stateJson: JSON.stringify(state),
          });
        } else {
          db.prepare('UPDATE casino_rounds SET multiplier = ?, payout_fcfa = ?, state_json = ? WHERE id = ?')
            .run(multiplier, Math.round(stake * multiplier), JSON.stringify(state), String(roundId));
        }
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Tir impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    isGoal,
    keeperZones,
    finished,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/shooter/cashout', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId } = req.body ?? {};

  try {
    runAtomic(() => {
      const row = db
        .prepare("SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'SHOOTER'")
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Séance introuvable.');
      }
      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as ShooterInternalState;
      if (state.currentRound === 0) {
        throw new Error('Marquez au moins 1 but avant d’encaisser.');
      }

      const multiplier = SHOOTER_MULTIPLIERS[state.difficulty][state.currentRound - 1] ?? 1.2;
      settleCasinoWinInTx({
        roundId: String(roundId),
        userId,
        stake,
        playOnlyUsed,
        multiplier,
        usedBonus,
        summary: `Jeu de Tir (${state.difficulty}) — Encaissé après ${state.currentRound} but(s) (${multiplier}x)`,
        stateJson: JSON.stringify(state),
      });
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Encaissement impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 3. LUCKY NUMBER (NUMÉRO CHANCE)
// ========================
casinoRouter.post('/casino/lucky/draw', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, selectedNumbers = [], useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const useBonus = Boolean(useBonusFcfa);

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const cleanNums = Array.isArray(selectedNumbers)
    ? Array.from(new Set(selectedNumbers.map((n) => Math.floor(Number(n))).filter((n) => Number.isInteger(n) && n >= 1 && n <= 36)))
    : [];

  if (cleanNums.length < 1 || cleanNums.length > 5) {
    res.status(400).json({ error: 'Choisissez entre 1 et 5 numéros (de 1 à 36).' });
    return;
  }

  const winningNumber = crypto.randomInt(1, 37);
  const won = cleanNums.includes(winningNumber);
  const multiplier = Math.round((34.56 / cleanNums.length) * 100) / 100;
  const roundId = `CAS-L-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const statePayload = JSON.stringify({ selectedNumbers: cleanNums, winningNumber, multiplier });

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({ userId, type: 'BONUS_CASINO_LOCK', amountFcfa: parsedStake, bonusDelta: -parsedStake, reference: roundId });
      } else {
        const deducted = applyPlayWalletDeduction({ userId, stakeFcfa: parsedStake, lockAvailable: true, ledgerType: 'CASINO_BET_LOCK', reference: roundId });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'LUCKY_NUMBER', ?, ?, ?, 0, 0, 'ACTIVE', ?, ?, '', ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, multiplier, useBonus ? 1 : 0, statePayload, now);

      if (won) {
        settleCasinoWinInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, multiplier, usedBonus: useBonus, summary: `Numéro Chance — N°${winningNumber} GAGNANT (${multiplier}x)`, stateJson: statePayload });
      } else {
        settleCasinoLossInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, usedBonus: useBonus, summary: `Numéro Chance — N°${winningNumber}`, stateJson: statePayload });
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;

  res.status(201).json({
    won,
    winningNumber,
    multiplier,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 4. MACHINE À SOUS (SLOT MACHINE)
// ========================
const SLOT_SYMBOLS = ['🍒', '🍋', '🍊', '🍇', '🔔', '💎', '7️⃣'];
const SLOT_PAYTABLE: Record<string, number> = {
  '7️⃣-7️⃣-7️⃣': 50,
  '💎-💎-💎': 25,
  '🔔-🔔-🔔': 15,
  '🍇-🍇-🍇': 10,
  '🍊-🍊-🍊': 8,
  '🍋-🍋-🍋': 6,
  '🍒-🍒-🍒': 5,
};

casinoRouter.post('/casino/slot/spin', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const useBonus = Boolean(useBonusFcfa);
  const usedBonus = useBonus;

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const reel1 = SLOT_SYMBOLS[crypto.randomInt(0, SLOT_SYMBOLS.length)];
  const reel2 = SLOT_SYMBOLS[crypto.randomInt(0, SLOT_SYMBOLS.length)];
  const reel3 = SLOT_SYMBOLS[crypto.randomInt(0, SLOT_SYMBOLS.length)];
  const comboKey = `${reel1}-${reel2}-${reel3}`;

  let multiplier = 0;
  if (SLOT_PAYTABLE[comboKey]) {
    multiplier = SLOT_PAYTABLE[comboKey];
  } else if (reel1 === reel2 || reel2 === reel3 || reel1 === reel3) {
    multiplier = 1.5; // double match consolation
  }

  const won = multiplier > 0;
  const roundId = `CAS-SL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const statePayload = JSON.stringify({ reels: [reel1, reel2, reel3], multiplier });

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({ userId, type: 'BONUS_CASINO_LOCK', amountFcfa: parsedStake, bonusDelta: -parsedStake, reference: roundId });
      } else {
        const deducted = applyPlayWalletDeduction({ userId, stakeFcfa: parsedStake, lockAvailable: true, ledgerType: 'CASINO_BET_LOCK', reference: roundId });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'SLOT', ?, ?, ?, 0, 0, 'ACTIVE', ?, ?, '', ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, multiplier, useBonus ? 1 : 0, statePayload, now);

      if (won) {
        settleCasinoWinInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, multiplier, usedBonus, summary: `Machine à sous [${comboKey}] — Gagnant (${multiplier}x)`, stateJson: statePayload });
      } else {
        settleCasinoLossInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, usedBonus, summary: `Machine à sous [${comboKey}]`, stateJson: statePayload });
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;

  res.status(201).json({
    reels: [reel1, reel2, reel3],
    won,
    multiplier,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 5. ROULETTE EUROPÉENNE (0-36)
// ========================
const RED_NUMBERS = [1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36];

casinoRouter.post('/casino/roulette/bet', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, betType, betValue, useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const useBonus = Boolean(useBonusFcfa);
  const usedBonus = useBonus;

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const winningNumber = crypto.randomInt(0, 37); // 0 à 36
  let won = false;
  let multiplier = 0;

  if (betType === 'RED') {
    if (winningNumber !== 0 && RED_NUMBERS.includes(winningNumber)) {
      won = true;
      multiplier = 2;
    }
  } else if (betType === 'BLACK') {
    if (winningNumber !== 0 && !RED_NUMBERS.includes(winningNumber)) {
      won = true;
      multiplier = 2;
    }
  } else if (betType === 'GREEN' || betType === 'ZERO') {
    if (winningNumber === 0) {
      won = true;
      multiplier = 35;
    }
  } else if (betType === 'EVEN') {
    if (winningNumber !== 0 && winningNumber % 2 === 0) {
      won = true;
      multiplier = 2;
    }
  } else if (betType === 'ODD') {
    if (winningNumber !== 0 && winningNumber % 2 !== 0) {
      won = true;
      multiplier = 2;
    }
  } else if (betType === 'NUMBER') {
    const targetNum = Number(betValue);
    if (targetNum === winningNumber) {
      won = true;
      multiplier = 35;
    }
  }

  const roundId = `CAS-R-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const statePayload = JSON.stringify({ betType, betValue, winningNumber, multiplier });

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({ userId, type: 'BONUS_CASINO_LOCK', amountFcfa: parsedStake, bonusDelta: -parsedStake, reference: roundId });
      } else {
        const deducted = applyPlayWalletDeduction({ userId, stakeFcfa: parsedStake, lockAvailable: true, ledgerType: 'CASINO_BET_LOCK', reference: roundId });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'ROULETTE', ?, ?, ?, 0, 0, 'ACTIVE', ?, ?, '', ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, multiplier, useBonus ? 1 : 0, statePayload, now);

      if (won) {
        settleCasinoWinInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, multiplier, usedBonus, summary: `Roulette [${betType}] — Sortie n°${winningNumber} (${multiplier}x)`, stateJson: statePayload });
      } else {
        settleCasinoLossInTx({ roundId, userId, stake: parsedStake, playOnlyUsed, usedBonus, summary: `Roulette [${betType}] — Sortie n°${winningNumber}`, stateJson: statePayload });
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;

  res.status(201).json({
    winningNumber,
    won,
    multiplier,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 6. BLACKJACK CONTRE LE CROUPIER
// ========================
interface BlackjackCard {
  suit: '♠' | '♥' | '♦' | '♣';
  value: string;
  numeric: number;
}

function createDeck(): BlackjackCard[] {
  const suits: Array<'♠' | '♥' | '♦' | '♣'> = ['♠', '♥', '♦', '♣'];
  const values = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const deck: BlackjackCard[] = [];
  for (const suit of suits) {
    for (const val of values) {
      let numeric = parseInt(val, 10);
      if (['J', 'Q', 'K'].includes(val)) numeric = 10;
      if (val === 'A') numeric = 11;
      deck.push({ suit, value: val, numeric });
    }
  }
  // Shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function handScore(cards: BlackjackCard[]): number {
  let score = 0;
  let aces = 0;
  for (const c of cards) {
    score += c.numeric;
    if (c.value === 'A') aces++;
  }
  while (score > 21 && aces > 0) {
    score -= 10;
    aces--;
  }
  return score;
}

interface BlackjackInternalState {
  deck: BlackjackCard[];
  playerCards: BlackjackCard[];
  dealerCards: BlackjackCard[];
}

casinoRouter.post('/casino/blackjack/start', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const useBonus = Boolean(useBonusFcfa);

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const existingActive = db
    .prepare("SELECT id FROM casino_rounds WHERE user_id = ? AND game_type = 'BLACKJACK' AND status = 'ACTIVE'")
    .get(userId);
  if (existingActive) {
    res.status(409).json({ error: 'Une partie de Blackjack est déjà en cours.' });
    return;
  }

  const deck = createDeck();
  const playerCards = [deck.pop()!, deck.pop()!];
  const dealerCards = [deck.pop()!, deck.pop()!];

  const roundId = `CAS-BJ-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const state: BlackjackInternalState = { deck, playerCards, dealerCards };

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({ userId, type: 'BONUS_CASINO_LOCK', amountFcfa: parsedStake, bonusDelta: -parsedStake, reference: roundId });
      } else {
        const deducted = applyPlayWalletDeduction({ userId, stakeFcfa: parsedStake, lockAvailable: true, ledgerType: 'CASINO_BET_LOCK', reference: roundId });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'BLACKJACK', ?, ?, 1, 0, 0, 'ACTIVE', ?, ?, 'Blackjack — En cours', ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, useBonus ? 1 : 0, JSON.stringify(state), now);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const created = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;

  res.status(201).json({
    round: formatCasinoRound(created),
    playerScore: handScore(playerCards),
    dealerVisibleCard: dealerCards[0],
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/blackjack/action', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId, action } = req.body ?? {}; // 'HIT' | 'STAND'

  try {
    runAtomic(() => {
      const row = db
        .prepare("SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'BLACKJACK'")
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Partie de Blackjack introuvable.');
      }

      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const availableUsed = Math.max(0, stake - playOnlyUsed);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as BlackjackInternalState;

      if (action === 'HIT') {
        if (state.deck.length > 0) {
          state.playerCards.push(state.deck.pop()!);
        }
        const pScore = handScore(state.playerCards);
        if (pScore > 21) {
          // BUST
          settleCasinoLossInTx({
            roundId: String(roundId),
            userId,
            stake,
            playOnlyUsed,
            usedBonus,
            summary: `Blackjack — Joueur bust (${pScore})`,
            stateJson: JSON.stringify(state),
          });
        } else {
          db.prepare('UPDATE casino_rounds SET state_json = ? WHERE id = ?')
            .run(JSON.stringify(state), String(roundId));
        }
      } else if (action === 'STAND') {
        // Dealer plays (draws until 17)
        let dScore = handScore(state.dealerCards);
        while (dScore < 17 && state.deck.length > 0) {
          state.dealerCards.push(state.deck.pop()!);
          dScore = handScore(state.dealerCards);
        }

        const pScore = handScore(state.playerCards);
        let multiplier = 0;
        let outcomeText = '';

        if (dScore > 21 || pScore > dScore) {
          multiplier = 2;
          outcomeText = `Blackjack — Gagné (${pScore} vs ${dScore})`;
          settleCasinoWinInTx({
            roundId: String(roundId),
            userId,
            stake,
            playOnlyUsed,
            multiplier,
            usedBonus,
            summary: outcomeText,
            stateJson: JSON.stringify(state),
          });
        } else if (pScore === dScore) {
          // Push (refund back to original wallets)
          multiplier = 1;
          outcomeText = `Blackjack — Égalité (Push ${pScore})`;
          if (usedBonus) {
            applyBonusMovement({ userId, type: 'BONUS_CASINO_WIN', amountFcfa: stake, bonusDelta: stake, reference: String(roundId) });
          } else {
            applyPlayWalletRefund({ userId, playOnlyUsed, availableUsed, unlockAvailable: true, ledgerType: 'BET_REFUND', reference: String(roundId) });
          }
          db.prepare(`UPDATE casino_rounds SET status = 'WON', multiplier = 1, payout_fcfa = ?, net_fcfa = 0, summary = ?, state_json = ?, settled_at = ? WHERE id = ?`)
            .run(stake, outcomeText, JSON.stringify(state), new Date().toISOString(), String(roundId));
        } else {
          outcomeText = `Blackjack — Perdu (${pScore} vs ${dScore})`;
          settleCasinoLossInTx({
            roundId: String(roundId),
            userId,
            stake,
            playOnlyUsed,
            usedBonus,
            summary: outcomeText,
            stateJson: JSON.stringify(state),
          });
        }
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Action impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

// ========================
// 7. CRASH / AVIATOR PRO (CSPRNG SERVEUR)
// ========================
function generateCrashPoint(): number {
  // 4% d'avantage maison, distribution à queue lourde plafonnée à 50x
  const draw = crypto.randomInt(1, 10001);
  if (draw <= 400) return 1.0;
  const raw = 9600 / draw;
  return Math.max(1.01, Math.min(50, Math.floor(raw * 100) / 100));
}

function crashMultiplierAtElapsed(elapsedSeconds: number): number {
  const safeSec = Math.max(0, elapsedSeconds);
  const val = Math.exp(0.095 * safeSec);
  return Math.max(1.0, Math.floor(val * 100) / 100);
}

casinoRouter.post('/casino/crash/start', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { stakeFcfa, autoCashoutMultiplier = null, useBonusFcfa = false } = req.body ?? {};
  const parsedStake = Math.floor(Number(stakeFcfa) || 0);
  const useBonus = Boolean(useBonusFcfa);
  const autoTarget =
    autoCashoutMultiplier && Number(autoCashoutMultiplier) >= 1.1
      ? Math.min(50, Math.round(Number(autoCashoutMultiplier) * 100) / 100)
      : null;

  const errMsg = validateCasinoStakeEligibility(req, parsedStake, useBonus);
  if (errMsg) {
    res.status(403).json({ error: errMsg });
    return;
  }

  const existingActive = db
    .prepare("SELECT id FROM casino_rounds WHERE user_id = ? AND game_type = 'CRASH' AND status = 'ACTIVE'")
    .get(userId);
  if (existingActive) {
    res.status(409).json({ error: 'Un vol Aviator / Crash est déjà en cours.' });
    return;
  }

  const roundId = `CAS-CR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const startedAtMs = Date.now();
  const crashPoint = generateCrashPoint();
  const state = {
    startedAtMs,
    crashPoint,
    autoCashoutMultiplier: autoTarget,
  };

  try {
    runAtomic(() => {
      let playOnlyUsed = 0;
      if (useBonus) {
        applyBonusMovement({
          userId,
          type: 'BONUS_CASINO_LOCK',
          amountFcfa: parsedStake,
          bonusDelta: -parsedStake,
          reference: roundId,
        });
      } else {
        const deducted = applyPlayWalletDeduction({
          userId,
          stakeFcfa: parsedStake,
          lockAvailable: true,
          ledgerType: 'CASINO_BET_LOCK',
          reference: roundId,
        });
        playOnlyUsed = deducted.playOnlyUsed;
      }
      db.prepare(
        `INSERT INTO casino_rounds (
          id, user_id, game_type, stake_fcfa, play_only_used_fcfa, multiplier, payout_fcfa, net_fcfa,
          status, used_bonus_fcfa, state_json, summary, created_at
        ) VALUES (?, ?, 'CRASH', ?, ?, 1, 0, 0, 'ACTIVE', ?, ?, 'Aviator Crash — Décollage en cours', ?)`
      ).run(roundId, userId, parsedStake, playOnlyUsed, useBonus ? 1 : 0, JSON.stringify(state), now);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const created = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;
  res.status(201).json({
    round: formatCasinoRound(created),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

casinoRouter.post('/casino/crash/poll', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId } = req.body ?? {};
  const row = db
    .prepare("SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'CRASH'")
    .get(String(roundId), userId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Vol introuvable.' });
    return;
  }

  if (String(row.status) !== 'ACTIVE') {
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({
      crashed: String(row.status) === 'LOST',
      currentMultiplier: Number(row.multiplier),
      round: formatCasinoRound(row),
      user: sanitizeUserRow(freshUser, req.authSession),
    });
    return;
  }

  const state = JSON.parse(String(row.state_json)) as {
    startedAtMs: number;
    crashPoint: number;
    autoCashoutMultiplier: number | null;
  };
  const elapsedSec = (Date.now() - state.startedAtMs) / 1000;
  const currentMultiplier = crashMultiplierAtElapsed(elapsedSec);
  const stake = Number(row.stake_fcfa);
  const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
  const usedBonus = Boolean(row.used_bonus_fcfa);

  if (
    state.autoCashoutMultiplier &&
    currentMultiplier >= state.autoCashoutMultiplier &&
    state.autoCashoutMultiplier <= state.crashPoint
  ) {
    const mult = state.autoCashoutMultiplier;
    runAtomic(() => {
      settleCasinoWinInTx({
        roundId: String(roundId),
        userId,
        stake,
        playOnlyUsed,
        multiplier: mult,
        usedBonus,
        summary: `Aviator Crash — Auto-encaissement à ${mult.toFixed(2)}x (Crash ${state.crashPoint.toFixed(2)}x)`,
        stateJson: JSON.stringify({ ...state, cashedOutMultiplier: mult }),
      });
    });
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;
    res.json({
      crashed: false,
      cashedOut: true,
      currentMultiplier: mult,
      round: formatCasinoRound(freshRound),
      user: sanitizeUserRow(freshUser, req.authSession),
    });
    return;
  }

  if (currentMultiplier >= state.crashPoint) {
    runAtomic(() => {
      settleCasinoLossInTx({
        roundId: String(roundId),
        userId,
        stake,
        playOnlyUsed,
        usedBonus,
        summary: `Aviator Crash — Avion crashé à ${state.crashPoint.toFixed(2)}x`,
        stateJson: JSON.stringify(state),
      });
    });
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;
    res.json({
      crashed: true,
      crashPoint: state.crashPoint,
      currentMultiplier: state.crashPoint,
      round: formatCasinoRound(freshRound),
      user: sanitizeUserRow(freshUser, req.authSession),
    });
    return;
  }

  res.json({
    crashed: false,
    cashedOut: false,
    currentMultiplier,
    round: formatCasinoRound(row),
  });
});

casinoRouter.post('/casino/crash/cashout', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const { roundId } = req.body ?? {};

  let cashedOut = false;
  let crashPoint = 1;

  try {
    runAtomic(() => {
      const row = db
        .prepare("SELECT * FROM casino_rounds WHERE id = ? AND user_id = ? AND game_type = 'CRASH'")
        .get(String(roundId), userId) as Record<string, unknown> | undefined;

      if (!row || String(row.status) !== 'ACTIVE') {
        throw new Error('Vol introuvable ou déjà terminé.');
      }

      const stake = Number(row.stake_fcfa);
      const playOnlyUsed = Number(row.play_only_used_fcfa ?? 0);
      const usedBonus = Boolean(row.used_bonus_fcfa);
      const state = JSON.parse(String(row.state_json)) as {
        startedAtMs: number;
        crashPoint: number;
      };
      crashPoint = state.crashPoint;

      const elapsedSec = (Date.now() - state.startedAtMs) / 1000;
      const serverMultiplier = Math.max(1.01, crashMultiplierAtElapsed(elapsedSec));

      if (serverMultiplier > state.crashPoint) {
        settleCasinoLossInTx({
          roundId: String(roundId),
          userId,
          stake,
          playOnlyUsed,
          usedBonus,
          summary: `Aviator Crash — Trop tard, crashé à ${state.crashPoint.toFixed(2)}x`,
          stateJson: JSON.stringify(state),
        });
      } else {
        cashedOut = true;
        settleCasinoWinInTx({
          roundId: String(roundId),
          userId,
          stake,
          playOnlyUsed,
          multiplier: serverMultiplier,
          usedBonus,
          summary: `Aviator Crash — Encaissé à ${serverMultiplier.toFixed(2)}x (Crash prévu ${state.crashPoint.toFixed(2)}x)`,
          stateJson: JSON.stringify({ ...state, cashedOutMultiplier: serverMultiplier }),
        });
      }
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Encaissement impossible.' });
    return;
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM casino_rounds WHERE id = ?').get(String(roundId)) as Record<string, unknown>;

  res.json({
    cashedOut,
    crashPoint,
    round: formatCasinoRound(freshRound),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

