import crypto from 'node:crypto';
import { Router } from 'express';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  getUserDailyTotals,
  requireAdminRole,
  requireAuth,
  sanitizeUserRow,
} from '../security.ts';
import {
  applyBonusMovement,
  applyLedgerMovement,
  applyPlayWalletDeduction,
  computeCappedWin,
  getFinancialConfig,
  isRealMoneyRegulatoryReady,
} from '../services/wallet.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const arcadeRouter = Router();

function formatArcadeGame(row: Record<string, unknown>) {
  const wagered = Number(row.total_wagered_fcfa ?? 0);
  const paid = Number(row.total_paid_fcfa ?? 0);
  return {
    id: String(row.id),
    title: String(row.title),
    category: String(row.category),
    description: String(row.description),
    minStakeFcfa: Number(row.min_stake_fcfa),
    maxStakeFcfa: Number(row.max_stake_fcfa),
    houseEdgePercent: Number(row.house_edge_percent),
    maxMultiplier: Number(row.max_multiplier),
    enabled: Boolean(row.enabled),
    playsCount: Number(row.plays_count),
    totalWageredFcfa: wagered,
    totalPaidFcfa: paid,
    ggrFcfa: wagered - paid,
    rtpPercent: wagered > 0 ? Math.round((paid / wagered) * 1000) / 10 : 0,
    updatedAt: String(row.updated_at),
  };
}

function formatArcadeRound(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    gameId: String(row.game_id),
    fundingMode: String(row.funding_mode) as 'REAL' | 'BONUS' | 'FREE',
    stakeFcfa: Number(row.stake_fcfa),
    playOnlyUsedFcfa: Number(row.play_only_used_fcfa ?? 0),
    multiplier: Number(row.multiplier),
    payoutFcfa: Number(row.payout_fcfa),
    netFcfa: Number(row.net_fcfa),
    pointsEarned: Number(row.points_earned ?? 0),
    won: Boolean(row.won),
    choice: JSON.parse(String(row.choice_json || '{}')),
    result: JSON.parse(String(row.result_json || '{}')),
    summary: String(row.summary ?? ''),
    createdAt: String(row.created_at),
  };
}

interface GameOutcome {
  won: boolean;
  multiplier: number;
  summary: string;
  result: Record<string, unknown>;
}

const SPORTS_QUIZ_BANK: Array<{ q: string; options: string[]; answerIdx: number }> = [
  { q: 'Combien de joueurs par équipe composent le 11 de départ au football ?', options: ['10', '11', '12', '9'], answerIdx: 1 },
  { q: 'Combien de minutes dure une mi-temps réglementaire au football ?', options: ['40 min', '45 min', '50 min', '35 min'], answerIdx: 1 },
  { q: 'Combien de points vaut un tir derrière la ligne des 6,75 m en NBA / FIBA ?', options: ['2 pts', '3 pts', '4 pts', '1 pt'], answerIdx: 1 },
  { q: 'Quel score remporte un set classique de tennis (hors tie-break) ?', options: ['5 jeux', '6 jeux', '7 jeux', '4 jeux'], answerIdx: 1 },
  { q: 'Combien de fautes techniques ou personnelles expulsent un joueur NBA ?', options: ['4', '5', '6', '7'], answerIdx: 2 },
  { q: 'En quelle compétition la Côte d’Ivoire a-t-elle remporté sa 3ème CAN ?', options: ['CAN 2021', 'CAN 2023', 'CAN 2019', 'CAN 2017'], answerIdx: 1 },
];

function resolveArcadeOutcome(
  gameId: string,
  choice: Record<string, unknown>,
  houseEdgePercent: number
): GameOutcome {
  const edgeFactor = Math.max(0.88, Math.min(0.98, 1 - houseEdgePercent / 100));

  switch (gameId) {
    case 'PENALTY_SHOOTOUT': {
      const target = Math.max(0, Math.min(4, Math.floor(Number(choice.zone ?? 0))));
      const keeper1 = crypto.randomInt(0, 5);
      let keeper2 = crypto.randomInt(0, 5);
      while (keeper2 === keeper1) keeper2 = crypto.randomInt(0, 5);
      const hardMode = choice.mode === 'EXPERT';
      const blocked = hardMode ? target === keeper1 || target === keeper2 : target === keeper1;
      const won = !blocked;
      const mult = won ? (hardMode ? 1.62 : 1.22) : 0;
      return {
        won,
        multiplier: mult,
        summary: won
          ? `Tir au But : Lucarne ! (Cible #${target + 1}, Gardien #${keeper1 + 1})`
          : `Tir au But : Arrêt du gardien sur la zone #${target + 1}`,
        result: { target, keeperZones: hardMode ? [keeper1, keeper2] : [keeper1], won },
      };
    }

    case 'DICE_DUEL': {
      const pred = String(choice.prediction ?? 'HIGH').toUpperCase();
      const d1 = crypto.randomInt(1, 7);
      const d2 = crypto.randomInt(1, 7);
      const total = d1 + d2;
      let won = false;
      let mult = 0;
      if (pred === 'HIGH' && total >= 8) {
        won = true;
        mult = 2.25;
      } else if (pred === 'LOW' && total <= 6) {
        won = true;
        mult = 2.25;
      } else if (pred === 'SEVEN' && total === 7) {
        won = true;
        mult = 5.5;
      }
      return {
        won,
        multiplier: mult,
        summary: `Duel de Dés : ${d1} + ${d2} = ${total} (${won ? `Gagné ${mult}x` : 'Perdu'})`,
        result: { d1, d2, total, prediction: pred },
      };
    }

    case 'ROCK_PAPER_SCISSORS': {
      const moves = ['ROCK', 'PAPER', 'SCISSORS'] as const;
      const userMove = moves.includes(String(choice.move).toUpperCase() as (typeof moves)[number])
        ? String(choice.move).toUpperCase()
        : 'ROCK';
      const serverMove = moves[crypto.randomInt(0, 3)];
      const beats: Record<string, string> = {
        ROCK: 'SCISSORS',
        PAPER: 'ROCK',
        SCISSORS: 'PAPER',
      };
      const isDraw = userMove === serverMove;
      const won = beats[userMove] === serverMove;
      const mult = won ? 1.92 : isDraw ? 1 : 0;
      return {
        won: won || isDraw,
        multiplier: mult,
        summary: isDraw
          ? `PFC : Égalité (${userMove} vs ${serverMove}) — Mise rendue`
          : won
            ? `PFC : Victoire (${userMove} bat ${serverMove}) · x1.92`
            : `PFC : Défaite (${serverMove} bat ${userMove})`,
        result: { userMove, serverMove, draw: isDraw },
      };
    }

    case 'COIN_FLIP': {
      const pick = String(choice.side ?? 'PILE').toUpperCase() === 'FACE' ? 'FACE' : 'PILE';
      const outcome = crypto.randomInt(0, 2) === 0 ? 'PILE' : 'FACE';
      const won = pick === outcome;
      return {
        won,
        multiplier: won ? 1.94 : 0,
        summary: `Pile ou Face : Tirage ${outcome} (${won ? 'Gagné x1.94' : 'Perdu'})`,
        result: { pick, outcome },
      };
    }

    case 'PLINKO': {
      const risk = String(choice.risk ?? 'MEDIUM').toUpperCase();
      const tables: Record<string, number[]> = {
        LOW: [0.5, 0.9, 1.1, 1.4, 2.0, 1.4, 1.1, 0.9, 0.5],
        MEDIUM: [0.2, 0.5, 1.0, 1.5, 4.0, 1.5, 1.0, 0.5, 0.2],
        HIGH: [0, 0.2, 0.4, 1.2, 16.0, 1.2, 0.4, 0.2, 0],
      };
      const slots = tables[risk] ?? tables.MEDIUM;
      let rightMoves = 0;
      for (let i = 0; i < 8; i++) {
        rightMoves += crypto.randomInt(0, 2);
      }
      const mult = slots[rightMoves] ?? 0.5;
      const won = mult >= 1;
      return {
        won,
        multiplier: mult,
        summary: `Plinko (${risk}) : Case #${rightMoves + 1} · ${mult}x`,
        result: { risk, slotIndex: rightMoves, multiplier: mult },
      };
    }

    case 'FORTUNE_WHEEL': {
      const segments = [0, 0.5, 1.2, 0, 1.5, 2.0, 0, 3.0, 0.5, 5.0, 0, 10.0];
      const idx = crypto.randomInt(0, segments.length);
      const mult = segments[idx];
      const won = mult >= 1;
      return {
        won,
        multiplier: mult,
        summary: `Roue de la Fortune : Segment #${idx + 1} (${mult}x)`,
        result: { segmentIndex: idx, multiplier: mult },
      };
    }

    case 'KENO': {
      const rawNums = Array.isArray(choice.numbers) ? choice.numbers : [1, 7, 14];
      const picks = Array.from(
        new Set(rawNums.map((n) => Math.floor(Number(n))).filter((n) => n >= 1 && n <= 20))
      ).slice(0, 5);
      const cleanPicks = picks.length > 0 ? picks : [7];
      const pool = Array.from({ length: 20 }, (_, i) => i + 1);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const drawn = pool.slice(0, 5).sort((a, b) => a - b);
      const hits = cleanPicks.filter((n) => drawn.includes(n));
      const baseMultTable: Record<number, number[]> = {
        1: [0, 3.8],
        2: [0, 1.2, 7.5],
        3: [0, 0.5, 3.0, 12.0],
        4: [0, 0, 1.8, 6.0, 16.0],
        5: [0, 0, 1.2, 3.5, 10.0, 20.0],
      };
      const mult = (baseMultTable[cleanPicks.length] ?? [0, 3.8])[hits.length] ?? 0;
      const won = mult >= 1;
      return {
        won,
        multiplier: mult,
        summary: `Kéno Express : ${hits.length}/${cleanPicks.length} numéro(s) trouvé(s) (${mult}x)`,
        result: { picks: cleanPicks, drawn, hits },
      };
    }

    case 'HI_LO': {
      const baseCard = Math.max(2, Math.min(13, Math.floor(Number(choice.baseCard ?? 7))));
      const guess = String(choice.guess ?? 'HI').toUpperCase() === 'LO' ? 'LO' : 'HI';
      const nextCard = crypto.randomInt(1, 14);
      const won = guess === 'HI' ? nextCard > baseCard : nextCard < baseCard;
      const favorable = guess === 'HI' ? Math.max(1, 13 - baseCard) : Math.max(1, baseCard - 1);
      const fairMult = Math.round(((13 / favorable) * edgeFactor) * 100) / 100;
      const mult = won ? Math.max(1.15, Math.min(6, fairMult)) : 0;
      return {
        won,
        multiplier: mult,
        summary: `Plus ou Moins : Base ${baseCard} → Carte ${nextCard} (${won ? `Gagné ${mult}x` : 'Perdu'})`,
        result: { baseCard, nextCard, guess },
      };
    }

    case 'VAULT_HEIST': {
      const doors = Number(choice.doors) === 5 ? 5 : 3;
      const pickedDoor = Math.max(1, Math.min(doors, Math.floor(Number(choice.door ?? 1))));
      const alarmDoor = crypto.randomInt(1, doors + 1);
      const won = pickedDoor !== alarmDoor;
      const mult = won ? (doors === 3 ? 1.44 : 1.2) : 0;
      return {
        won,
        multiplier: mult,
        summary: won
          ? `Braquage Coffre (${doors} portes) : Porte #${pickedDoor} sécurisée (${mult}x)`
          : `Braquage Coffre : Alarme déclenchée sur la porte #${alarmDoor}`,
        result: { doors, pickedDoor, alarmDoor },
      };
    }

    case 'TURBO_RACE': {
      const lane = Math.max(1, Math.min(4, Math.floor(Number(choice.lane ?? 1))));
      const winnerLane = crypto.randomInt(1, 5);
      const won = lane === winnerLane;
      const mult = won ? 3.8 : 0;
      return {
        won,
        multiplier: mult,
        summary: `Course Turbo : Voiture #${winnerLane} vainqueur (${won ? 'Gagné x3.8' : 'Perdu'})`,
        result: { pickedLane: lane, winnerLane },
      };
    }

    case 'LIMBO': {
      const target = Math.max(1.2, Math.min(25, Math.round(Number(choice.targetMultiplier ?? 2) * 100) / 100));
      const draw = crypto.randomInt(1, 10001);
      const roll = Math.max(1.0, Math.min(100, Math.floor((9600 / draw) * 100) / 100));
      const won = roll >= target;
      return {
        won,
        multiplier: won ? target : 0,
        summary: `Limbo Cible (${target}x) : Tirage ${roll.toFixed(2)}x (${won ? 'Gagné' : 'Perdu'})`,
        result: { target, roll },
      };
    }

    case 'TOWER_CLIMB': {
      const targetFloors = Math.max(1, Math.min(5, Math.floor(Number(choice.floors ?? 2))));
      let climbed = 0;
      let bustedFloor: number | null = null;
      for (let f = 1; f <= targetFloors; f++) {
        const bomb = crypto.randomInt(1, 4);
        const pick = crypto.randomInt(1, 4);
        if (bomb === pick) {
          bustedFloor = f;
          break;
        }
        climbed += 1;
      }
      const floorMultipliers = [0, 1.42, 2.1, 3.2, 5.1, 9.5];
      const won = climbed === targetFloors;
      const mult = won ? floorMultipliers[targetFloors] : 0;
      return {
        won,
        multiplier: mult,
        summary: won
          ? `Tour Montante : ${targetFloors} étage(s) grimpé(s) (${mult}x)`
          : `Tour Montante : Piège à l’étage #${bustedFloor}`,
        result: { targetFloors, climbed, bustedFloor },
      };
    }

    case 'SCRATCH_CARD': {
      const symbols = ['⭐', '💎', '⚽', '🏆', '7️⃣'];
      const cells = [
        symbols[crypto.randomInt(0, symbols.length)],
        symbols[crypto.randomInt(0, symbols.length)],
        symbols[crypto.randomInt(0, symbols.length)],
      ];
      let mult = 0;
      if (cells[0] === cells[1] && cells[1] === cells[2]) {
        mult = cells[0] === '7️⃣' ? 12 : cells[0] === '💎' ? 8 : 5;
      } else if (cells[0] === cells[1] || cells[1] === cells[2] || cells[0] === cells[2]) {
        mult = 1.4;
      }
      const won = mult >= 1;
      return {
        won,
        multiplier: mult,
        summary: `Ticket à Gratter [${cells.join(' ')}] ${won ? `· ${mult}x` : '· Perdu'}`,
        result: { cells, multiplier: mult },
      };
    }

    case 'BACCARAT': {
      const pick = ['PLAYER', 'BANKER', 'TIE'].includes(String(choice.side).toUpperCase())
        ? String(choice.side).toUpperCase()
        : 'PLAYER';
      const pScore = (crypto.randomInt(1, 10) + crypto.randomInt(1, 10)) % 10;
      const bScore = (crypto.randomInt(1, 10) + crypto.randomInt(1, 10)) % 10;
      const winner = pScore > bScore ? 'PLAYER' : bScore > pScore ? 'BANKER' : 'TIE';
      const won = pick === winner;
      const mult = won ? (winner === 'TIE' ? 8 : winner === 'BANKER' ? 1.95 : 2) : 0;
      return {
        won,
        multiplier: mult,
        summary: `Baccarat Express : Joueur ${pScore} vs Banque ${bScore} (${won ? `Gagné ${mult}x` : 'Perdu'})`,
        result: { pScore, bScore, winner, pick },
      };
    }

    case 'SPORTS_QUIZ':
    default: {
      const qIdx = Math.max(
        0,
        Math.min(SPORTS_QUIZ_BANK.length - 1, Math.floor(Number(choice.questionIndex ?? 0)))
      );
      const ansIdx = Math.floor(Number(choice.answerIndex ?? -1));
      const item = SPORTS_QUIZ_BANK[qIdx];
      const won = ansIdx === item.answerIdx;
      return {
        won,
        multiplier: won ? 1.85 : 0,
        summary: won
          ? `Quiz Sport : Bonne réponse ! (x1.85)`
          : `Quiz Sport : Réponse attendue « ${item.options[item.answerIdx]} »`,
        result: {
          question: item.q,
          correctIndex: item.answerIdx,
          correctAnswer: item.options[item.answerIdx],
          userAnswerIndex: ansIdx,
        },
      };
    }
  }
}

arcadeRouter.get('/arcade/games', requireAuth, (_req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM arcade_games ORDER BY title ASC')
    .all() as Record<string, unknown>[];
  res.json({
    games: rows.map(formatArcadeGame),
    quizQuestions: SPORTS_QUIZ_BANK.map((q, idx) => ({
      index: idx,
      question: q.q,
      options: q.options,
    })),
  });
});

arcadeRouter.get('/arcade/history', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare('SELECT * FROM arcade_rounds WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(userId) as Record<string, unknown>[];
  res.json({ rounds: rows.map(formatArcadeRound) });
});

arcadeRouter.post('/arcade/play', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const userId = String(user.id);
  const { gameId, stakeFcfa = 0, fundingMode = 'FREE', choice = {} } = req.body ?? {};
  const cleanGameId = String(gameId ?? '').trim().toUpperCase();
  const mode: 'REAL' | 'BONUS' | 'FREE' = ['REAL', 'BONUS', 'FREE'].includes(String(fundingMode).toUpperCase())
    ? (String(fundingMode).toUpperCase() as 'REAL' | 'BONUS' | 'FREE')
    : 'FREE';

  const gameRow = db
    .prepare('SELECT * FROM arcade_games WHERE id = ?')
    .get(cleanGameId) as Record<string, unknown> | undefined;

  if (!gameRow) {
    res.status(404).json({ error: 'Mini-jeu introuvable.' });
    return;
  }
  if (!Boolean(gameRow.enabled)) {
    res.status(403).json({ error: 'Ce mini-jeu est temporairement désactivé par l’administration.' });
    return;
  }

  const parsedStake = mode === 'FREE' ? 0 : Math.floor(Number(stakeFcfa) || 0);
  const minStake = Number(gameRow.min_stake_fcfa ?? 50);
  const maxStake = Number(gameRow.max_stake_fcfa ?? 100000);
  const cfg = getFinancialConfig();

  if (mode !== 'FREE') {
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
        error: `Contrôle d’âge (${cfg.minAge} ans minimum) requis dans le Profil.`,
      });
      return;
    }
    if (parsedStake < minStake || parsedStake > maxStake) {
      res.status(400).json({
        error: `Mise requise entre ${minStake.toLocaleString('fr-FR')} et ${maxStake.toLocaleString('fr-FR')} FCFA.`,
      });
      return;
    }
    if (mode === 'BONUS' && !cfg.bonusPlayEnabled) {
      res.status(403).json({ error: 'Utilisation du solde Bonus désactivée.' });
      return;
    }
    if (mode === 'REAL') {
      if (!isRealMoneyRegulatoryReady(cfg)) {
        res.status(403).json({
          error: 'Mises en argent réel FCFA en attente de validation réglementaire. Jouez en mode Gratuit.',
        });
        return;
      }
      const { betsToday } = getUserDailyTotals(userId);
      const dailyLimit = Number(user.daily_bet_limit ?? 300000);
      if (betsToday + parsedStake > dailyLimit) {
        res.status(403).json({
          error: `Limite de mise journalière atteinte (${dailyLimit.toLocaleString('fr-FR')} FCFA).`,
        });
        return;
      }
    }
  }

  const outcome = resolveArcadeOutcome(
    cleanGameId,
    typeof choice === 'object' && choice ? (choice as Record<string, unknown>) : {},
    Number(gameRow.house_edge_percent ?? 4)
  );
  const roundId = `ARC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  let playOnlyUsed = 0;
  let payoutFcfa = 0;
  let netFcfa = 0;
  let pointsEarned = 0;

  try {
    runAtomic(() => {
      if (mode === 'FREE') {
        pointsEarned = outcome.won ? Math.max(10, Math.round(15 * Math.max(1, outcome.multiplier))) : 5;
        db.prepare(
          `UPDATE users SET
            free_points = free_points + ?,
            total_games = total_games + 1,
            total_wins = total_wins + ?,
            total_losses = total_losses + ?
           WHERE id = ?`
        ).run(pointsEarned, outcome.won ? 1 : 0, outcome.won ? 0 : 1, userId);
      } else if (mode === 'BONUS') {
        applyBonusMovement({
          userId,
          type: 'BONUS_CASINO_LOCK',
          amountFcfa: parsedStake,
          bonusDelta: -parsedStake,
          reference: roundId,
          metadata: { gameId: cleanGameId },
        });
        payoutFcfa = Math.round(parsedStake * outcome.multiplier);
        netFcfa = payoutFcfa - parsedStake;
        if (payoutFcfa > 0) {
          applyBonusMovement({
            userId,
            type: 'BONUS_CASINO_WIN',
            amountFcfa: payoutFcfa,
            bonusDelta: payoutFcfa,
            reference: roundId,
            metadata: { gameId: cleanGameId, multiplier: outcome.multiplier },
          });
        }
        db.prepare(
          `UPDATE users SET
            total_games = total_games + 1,
            total_wins = total_wins + ?,
            total_losses = total_losses + ?
           WHERE id = ?`
        ).run(outcome.won ? 1 : 0, outcome.won ? 0 : 1, userId);
      } else {
        const deducted = applyPlayWalletDeduction({
          userId,
          stakeFcfa: parsedStake,
          lockAvailable: false,
          ledgerType: 'ARCADE_BET',
          reference: roundId,
          metadata: { gameId: cleanGameId },
        });
        playOnlyUsed = deducted.playOnlyUsed;

        const rawPayout = Math.round(parsedStake * outcome.multiplier);
        if (rawPayout > 0) {
          const rawProfit = Math.max(0, rawPayout - parsedStake);
          const { cappedProfit } = computeCappedWin(userId, rawProfit);
          payoutFcfa = rawPayout >= parsedStake ? parsedStake + cappedProfit : rawPayout;
          applyLedgerMovement({
            userId,
            type: 'ARCADE_WIN',
            ledgerAmountFcfa: payoutFcfa,
            availableDelta: payoutFcfa,
            lockedDelta: 0,
            reference: roundId,
            metadata: { gameId: cleanGameId, multiplier: outcome.multiplier, playOnlyUsed },
          });
        }
        netFcfa = payoutFcfa - parsedStake;
        const winProfit = Math.max(0, netFcfa);
        const lostAmount = payoutFcfa < parsedStake ? parsedStake - payoutFcfa : 0;
        pointsEarned = outcome.won ? Math.max(2, Math.floor(parsedStake / 100)) : 1;
        db.prepare(
          `UPDATE users SET
            loyalty_points = loyalty_points + ?,
            total_games = total_games + 1,
            total_wins = total_wins + ?,
            total_losses = total_losses + ?,
            total_won_fcfa = total_won_fcfa + ?,
            total_lost_fcfa = total_lost_fcfa + ?
           WHERE id = ?`
        ).run(
          pointsEarned,
          outcome.won ? 1 : 0,
          outcome.won ? 0 : 1,
          winProfit,
          lostAmount,
          userId
        );
      }

      db.prepare(
        `UPDATE arcade_games SET
          plays_count = plays_count + 1,
          total_wagered_fcfa = total_wagered_fcfa + ?,
          total_paid_fcfa = total_paid_fcfa + ?,
          updated_at = ?
         WHERE id = ?`
      ).run(mode === 'REAL' ? parsedStake : 0, mode === 'REAL' ? payoutFcfa : 0, now, cleanGameId);

      db.prepare(
        `INSERT INTO arcade_rounds (
          id, user_id, game_id, funding_mode, stake_fcfa, play_only_used_fcfa,
          multiplier, payout_fcfa, net_fcfa, points_earned, won, choice_json, result_json, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        roundId,
        userId,
        cleanGameId,
        mode,
        parsedStake,
        playOnlyUsed,
        outcome.multiplier,
        payoutFcfa,
        netFcfa,
        pointsEarned,
        outcome.won ? 1 : 0,
        JSON.stringify(choice ?? {}),
        JSON.stringify(outcome.result),
        outcome.summary,
        now
      );
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde insuffisant.' });
    return;
  }

  if (mode === 'REAL') {
    pushRealtimeEvent(userId, 'wallet:updated', { type: 'ARCADE_PLAY', gameId: cleanGameId, roundId });
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const freshRound = db.prepare('SELECT * FROM arcade_rounds WHERE id = ?').get(roundId) as Record<string, unknown>;
  const freshGame = db.prepare('SELECT * FROM arcade_games WHERE id = ?').get(cleanGameId) as Record<string, unknown>;

  res.status(201).json({
    round: formatArcadeRound(freshRound),
    gameStats: formatArcadeGame(freshGame),
    user: sanitizeUserRow(freshUser, req.authSession),
  });
});

arcadeRouter.get(
  '/admin/arcade/stats',
  requireAdminRole(['ADMIN_MATCHS']),
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM arcade_games ORDER BY plays_count DESC, title ASC')
      .all() as Record<string, unknown>[];
    res.json({ games: rows.map(formatArcadeGame) });
  }
);

arcadeRouter.patch(
  '/admin/arcade/:id',
  requireAdminRole(['ADMIN_MATCHS']),
  (req: AuthedRequest, res) => {
    const gameId = String(req.params.id).trim().toUpperCase();
    const existing = db.prepare('SELECT * FROM arcade_games WHERE id = ?').get(gameId);
    if (!existing) {
      res.status(404).json({ error: 'Mini-jeu introuvable.' });
      return;
    }

    const b = req.body ?? {};
    db.prepare(
      `UPDATE arcade_games SET
        enabled = COALESCE(?, enabled),
        min_stake_fcfa = COALESCE(?, min_stake_fcfa),
        max_stake_fcfa = COALESCE(?, max_stake_fcfa),
        house_edge_percent = COALESCE(?, house_edge_percent),
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : null,
      b.minStakeFcfa !== undefined ? Math.max(25, Math.floor(Number(b.minStakeFcfa))) : null,
      b.maxStakeFcfa !== undefined ? Math.max(100, Math.floor(Number(b.maxStakeFcfa))) : null,
      b.houseEdgePercent !== undefined ? Math.max(1, Math.min(12, Number(b.houseEdgePercent))) : null,
      new Date().toISOString(),
      gameId
    );

    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'ARCADE_GAME_CONFIG_UPDATED',
      targetType: 'arcade_game',
      targetId: gameId,
      details: b,
      ipAddress: req.ip,
    });

    const updated = db.prepare('SELECT * FROM arcade_games WHERE id = ?').get(gameId) as Record<string, unknown>;
    res.json({ ok: true, game: formatArcadeGame(updated) });
  }
);
