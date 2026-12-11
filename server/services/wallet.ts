import { db } from '../db.ts';
import { getUserDailyTotals } from '../security.ts';
import { syncSqliteUserToCloudSql } from './accountRestore.ts';

export interface ServerFinancialConfig {
  minBetFcfa: number;
  minDepositFcfa: number;
  minWithdrawalFcfa: number;
  maxWithdrawalFcfa: number;
  dailyWinCapFcfa: number;
  assistanceFeeFcfa: number;
  minAge: number;
  regulatoryEntity: string;
  regulatoryLicense: string;
  regulatoryAuthority: string;
  regulatoryValidated: boolean;
  apkDownloadUrl: string;
  casinoAuthorized: boolean;
  cashoutEnabled: boolean;
  cashoutMarginPercent: number;
  cashoutRequireAdminApproval: boolean;
  referralRewardFcfa: number;
  minBonusWithdrawalFcfa: number;
  bonusPlayEnabled: boolean;
  requireKycForReferral: boolean;
  manualBettingMode: boolean;
}

export function looksLikeSecretToken(value: string | null | undefined): boolean {
  const v = String(value ?? '').trim();
  if (!v) return false;
  if (/^(AQ\.|AIza|sk-|sk_live_|sk_test_|pk_live_|ghp_|github_pat_|Bearer\s+|eyJ[A-Za-z0-9_-]{12,})/i.test(v)) {
    return true;
  }
  if (!/\s/.test(v) && v.length >= 44 && /[A-Za-z0-9_-]{40,}/.test(v)) {
    return true;
  }
  return false;
}

export function sanitizeRegulatoryText(
  value: unknown,
  fallback: string
): string {
  const v = String(value ?? '').trim();
  if (!v || looksLikeSecretToken(v)) {
    return fallback;
  }
  return v;
}

export function isRealMoneyRegulatoryReady(cfg: ServerFinancialConfig): boolean {
  return (
    Boolean(cfg.regulatoryValidated) &&
    cfg.regulatoryLicense.trim().length >= 3 &&
    !looksLikeSecretToken(cfg.regulatoryLicense) &&
    cfg.regulatoryEntity.trim().length >= 2 &&
    cfg.regulatoryAuthority.trim().length >= 2
  );
}

export function getFinancialConfig(): ServerFinancialConfig {
  const row = db
    .prepare('SELECT * FROM admin_config WHERE id = 1')
    .get() as Record<string, unknown>;

  const regulatoryLicense = sanitizeRegulatoryText(row?.regulatory_license, '');
  const regulatoryValidated =
    Boolean(row?.regulatory_validated) && regulatoryLicense.length >= 3;

  return {
    minBetFcfa: Number(row?.min_bet_fcfa ?? 50),
    minDepositFcfa: Number(row?.min_deposit_fcfa ?? 150),
    minWithdrawalFcfa: Number(row?.min_withdrawal_fcfa ?? 5000),
    maxWithdrawalFcfa: Number(row?.max_withdrawal_fcfa ?? 300000),
    dailyWinCapFcfa: Number(row?.daily_win_cap_fcfa ?? 600000),
    assistanceFeeFcfa: Number(row?.assistance_fee_fcfa ?? 200),
    minAge: Number(row?.min_age ?? 18),
    regulatoryEntity: sanitizeRegulatoryText(
      row?.regulatory_entity,
      'INDUFUKU Gaming SARL'
    ),
    regulatoryLicense,
    regulatoryAuthority: sanitizeRegulatoryText(
      row?.regulatory_authority,
      'Autorité Nationale de Régulation des Jeux'
    ),
    regulatoryValidated,
    apkDownloadUrl: String(row?.apk_download_url ?? ''),
    casinoAuthorized: Boolean(row?.casino_authorized),
    cashoutEnabled: row?.cashout_enabled !== undefined ? Boolean(row.cashout_enabled) : true,
    cashoutMarginPercent: Number(row?.cashout_margin_percent ?? 85),
    cashoutRequireAdminApproval: Boolean(row?.cashout_require_admin_approval),
    referralRewardFcfa: Number(row?.referral_reward_fcfa ?? 50),
    minBonusWithdrawalFcfa: Number(row?.min_bonus_withdrawal_fcfa ?? 3000),
    bonusPlayEnabled:
      row?.bonus_play_enabled !== undefined ? Boolean(row.bonus_play_enabled) : true,
    requireKycForReferral: Boolean(row?.require_kyc_for_referral),
    manualBettingMode:
      row?.manual_betting_mode !== undefined ? Boolean(row.manual_betting_mode) : true,
  };
}

export type LedgerMovementType =
  | 'DEPOSIT'
  | 'BET_LOCK'
  | 'BET_WIN'
  | 'BET_LOSS'
  | 'BET_REFUND'
  | 'WITHDRAWAL_LOCK'
  | 'WITHDRAWAL_PAID'
  | 'WITHDRAWAL_REFUND'
  | 'ASSISTANCE_FEE'
  | 'SPORTS_BET_LOCK'
  | 'SPORTS_BET_WIN'
  | 'SPORTS_BET_LOSS'
  | 'SPORTS_BET_REFUND'
  | 'SPORTS_CASHOUT'
  | 'CASINO_BET_LOCK'
  | 'CASINO_BET_WIN'
  | 'CASINO_BET_LOSS'
  | 'PLAYER_TRANSFER_OUT'
  | 'PLAYER_TRANSFER_IN_PLAY_ONLY'
  | 'ADMIN_DIRECT_CREDIT'
  | 'ADMIN_DIRECT_DEBIT'
  | 'ARCADE_BET'
  | 'ARCADE_WIN'
  | 'AD_CAMPAIGN_PAYMENT'
  | 'AD_CAMPAIGN_REFUND';

/**
 * Applique un mouvement comptable atomique sur le portefeuille FCFA réel
 * et enregistre systématiquement une écriture immuable dans ledger_entries.
 * Doit être appelé à l'intérieur d'un bloc runAtomic().
 */
export function applyLedgerMovement(params: {
  userId: string;
  type: LedgerMovementType;
  ledgerAmountFcfa: number;
  availableDelta: number;
  lockedDelta: number;
  reference: string;
  metadata?: Record<string, unknown>;
}): { availableAfter: number; lockedAfter: number } {
  const user = db
    .prepare('SELECT available_fcfa, locked_fcfa FROM users WHERE id = ?')
    .get(params.userId) as
    | { available_fcfa: number; locked_fcfa: number }
    | undefined;

  if (!user) {
    throw new Error('Compte joueur introuvable.');
  }

  const nextAvailable = user.available_fcfa + params.availableDelta;
  const nextLocked = user.locked_fcfa + params.lockedDelta;

  if (nextAvailable < 0) {
    throw new Error('Solde disponible insuffisant pour cette opération.');
  }
  if (nextLocked < 0) {
    throw new Error('Incohérence de solde bloqué détectée.');
  }

  db.prepare(
    'UPDATE users SET available_fcfa = ?, locked_fcfa = ?, updated_at = ? WHERE id = ?'
  ).run(nextAvailable, nextLocked, new Date().toISOString(), params.userId);

  const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO ledger_entries (
      id, user_id, type, amount_fcfa, balance_before, balance_after,
      locked_before, locked_after, reference, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    params.userId,
    params.type,
    params.ledgerAmountFcfa,
    user.available_fcfa,
    nextAvailable,
    user.locked_fcfa,
    nextLocked,
    params.reference,
    JSON.stringify(params.metadata ?? {}),
    new Date().toISOString()
  );

  queueMicrotask(() => syncSqliteUserToCloudSql(params.userId));

  return {
    availableAfter: nextAvailable,
    lockedAfter: nextLocked,
  };
}

/**
 * Consomme en priorité le solde `play_only_fcfa` (utilisable uniquement pour jouer),
 * puis complète si besoin depuis `available_fcfa`.
 * Retourne { playOnlyUsed, availableUsed }.
 * Doit être appelé à l'intérieur d'un bloc runAtomic().
 */
export function applyPlayWalletDeduction(params: {
  userId: string;
  stakeFcfa: number;
  lockAvailable?: boolean;
  ledgerType: LedgerMovementType;
  reference: string;
  metadata?: Record<string, unknown>;
}): { playOnlyUsed: number; availableUsed: number } {
  const stake = Math.max(0, Math.floor(params.stakeFcfa));
  const row = db
    .prepare('SELECT available_fcfa, play_only_fcfa, locked_fcfa FROM users WHERE id = ?')
    .get(params.userId) as
    | { available_fcfa: number; play_only_fcfa: number; locked_fcfa: number }
    | undefined;

  if (!row) {
    throw new Error('Compte joueur introuvable.');
  }

  const playOnlyAvail = Math.max(0, Number(row.play_only_fcfa ?? 0));
  const cashAvail = Math.max(0, Number(row.available_fcfa ?? 0));
  if (playOnlyAvail + cashAvail < stake) {
    throw new Error('Solde jouable insuffisant (Solde principal + Solde jeu uniquement).');
  }

  const playOnlyUsed = Math.min(playOnlyAvail, stake);
  const availableUsed = stake - playOnlyUsed;
  const nextPlayOnly = playOnlyAvail - playOnlyUsed;
  const nextAvailable = cashAvail - availableUsed;
  const lockedBefore = Number(row.locked_fcfa ?? 0);
  const lockedDelta = params.lockAvailable === false ? 0 : availableUsed;
  const nextLocked = lockedBefore + lockedDelta;

  db.prepare(
    'UPDATE users SET available_fcfa = ?, play_only_fcfa = ?, locked_fcfa = ?, updated_at = ? WHERE id = ?'
  ).run(nextAvailable, nextPlayOnly, nextLocked, new Date().toISOString(), params.userId);

  const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO ledger_entries (
      id, user_id, type, amount_fcfa, balance_before, balance_after,
      locked_before, locked_after, reference, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    params.userId,
    params.ledgerType,
    stake,
    cashAvail,
    nextAvailable,
    lockedBefore,
    nextLocked,
    params.reference,
    JSON.stringify({
      ...(params.metadata ?? {}),
      playOnlyUsedFcfa: playOnlyUsed,
      availableUsedFcfa: availableUsed,
      playOnlyAfterFcfa: nextPlayOnly,
    }),
    new Date().toISOString()
  );

  queueMicrotask(() => syncSqliteUserToCloudSql(params.userId));

  return { playOnlyUsed, availableUsed };
}

/**
 * Restitue une mise annulée/remboursée sans jamais convertir `playOnlyUsed` en argent retirable.
 */
export function applyPlayWalletRefund(params: {
  userId: string;
  playOnlyUsed: number;
  availableUsed: number;
  unlockAvailable?: boolean;
  ledgerType: LedgerMovementType;
  reference: string;
  metadata?: Record<string, unknown>;
}): void {
  const pUsed = Math.max(0, Math.floor(params.playOnlyUsed));
  const aUsed = Math.max(0, Math.floor(params.availableUsed));
  const total = pUsed + aUsed;
  if (total <= 0) return;

  const row = db
    .prepare('SELECT available_fcfa, play_only_fcfa, locked_fcfa FROM users WHERE id = ?')
    .get(params.userId) as
    | { available_fcfa: number; play_only_fcfa: number; locked_fcfa: number }
    | undefined;
  if (!row) throw new Error('Compte joueur introuvable.');

  const availBefore = Number(row.available_fcfa ?? 0);
  const playOnlyBefore = Number(row.play_only_fcfa ?? 0);
  const lockedBefore = Number(row.locked_fcfa ?? 0);
  const unlock = params.unlockAvailable === false ? 0 : Math.min(lockedBefore, aUsed);

  const nextAvail = availBefore + aUsed;
  const nextPlayOnly = playOnlyBefore + pUsed;
  const nextLocked = Math.max(0, lockedBefore - unlock);

  db.prepare(
    'UPDATE users SET available_fcfa = ?, play_only_fcfa = ?, locked_fcfa = ?, updated_at = ? WHERE id = ?'
  ).run(nextAvail, nextPlayOnly, nextLocked, new Date().toISOString(), params.userId);

  const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO ledger_entries (
      id, user_id, type, amount_fcfa, balance_before, balance_after,
      locked_before, locked_after, reference, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    params.userId,
    params.ledgerType,
    total,
    availBefore,
    nextAvail,
    lockedBefore,
    nextLocked,
    params.reference,
    JSON.stringify({
      ...(params.metadata ?? {}),
      playOnlyRefundedFcfa: pUsed,
      availableRefundedFcfa: aUsed,
    }),
    new Date().toISOString()
  );

  queueMicrotask(() => syncSqliteUserToCloudSql(params.userId));
}

/**
 * Mouvement direct sur le solde `play_only_fcfa` (crédit/débit Admin ou réception transfert joueur).
 */
export function applyPlayOnlyDirectMovement(params: {
  userId: string;
  type: LedgerMovementType;
  deltaFcfa: number;
  reference: string;
  metadata?: Record<string, unknown>;
}): { playOnlyAfter: number } {
  const row = db
    .prepare('SELECT play_only_fcfa, locked_fcfa FROM users WHERE id = ?')
    .get(params.userId) as { play_only_fcfa: number; locked_fcfa: number } | undefined;
  if (!row) throw new Error('Compte joueur introuvable.');

  const before = Number(row.play_only_fcfa ?? 0);
  const next = before + Math.trunc(params.deltaFcfa);
  if (next < 0) {
    throw new Error('Solde jeu uniquement insuffisant pour ce débit.');
  }

  db.prepare('UPDATE users SET play_only_fcfa = ?, updated_at = ? WHERE id = ?').run(
    next,
    new Date().toISOString(),
    params.userId
  );

  const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO ledger_entries (
      id, user_id, type, amount_fcfa, balance_before, balance_after,
      locked_before, locked_after, reference, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    params.userId,
    params.type,
    Math.abs(Math.trunc(params.deltaFcfa)),
    before,
    next,
    Number(row.locked_fcfa ?? 0),
    Number(row.locked_fcfa ?? 0),
    params.reference,
    JSON.stringify({ walletType: 'PLAY_ONLY', ...(params.metadata ?? {}) }),
    new Date().toISOString()
  );

  queueMicrotask(() => syncSqliteUserToCloudSql(params.userId));

  return { playOnlyAfter: next };
}

/**
 * Transfert atomique joueur -> joueur : débite le solde principal retirable de l'émetteur
 * et crédite le solde `play_only_fcfa` du destinataire (utilisable uniquement pour jouer).
 */
export function transferPlayerToPlayerGameOnly(params: {
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  toUsername: string;
  amountFcfa: number;
  note?: string;
}): { transferId: string; createdAt: string } {
  const amount = Math.floor(params.amountFcfa);
  if (!Number.isFinite(amount) || amount < 50) {
    throw new Error('Le montant minimum de transfert entre joueurs est de 50 FCFA.');
  }
  if (params.fromUserId === params.toUserId) {
    throw new Error('Vous ne pouvez pas transférer vers votre propre compte.');
  }

  const transferId = `TRF-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const createdAt = new Date().toISOString();
  const cleanNote = String(params.note ?? '').trim().slice(0, 140);

  applyLedgerMovement({
    userId: params.fromUserId,
    type: 'PLAYER_TRANSFER_OUT',
    ledgerAmountFcfa: amount,
    availableDelta: -amount,
    lockedDelta: 0,
    reference: transferId,
    metadata: {
      toUserId: params.toUserId,
      toUsername: params.toUsername,
      playOnlyCredit: true,
    },
  });

  applyPlayOnlyDirectMovement({
    userId: params.toUserId,
    type: 'PLAYER_TRANSFER_IN_PLAY_ONLY',
    deltaFcfa: amount,
    reference: transferId,
    metadata: {
      fromUserId: params.fromUserId,
      fromUsername: params.fromUsername,
      playOnlyNotice: 'Utilisable uniquement pour jouer (non retirable)',
    },
  });

  db.prepare(
    `INSERT INTO player_transfers (
      id, from_user_id, from_username, to_user_id, to_username, amount_fcfa, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    transferId,
    params.fromUserId,
    params.fromUsername,
    params.toUserId,
    params.toUsername,
    amount,
    cleanNote,
    createdAt
  );

  return { transferId, createdAt };
}

/**
 * Mouvement atomique strictement isolé sur le portefeuille BONUS (ne modifie jamais available_fcfa).
 */
export function applyBonusMovement(params: {
  userId: string;
  type:
    | 'BONUS_CREDIT'
    | 'BONUS_BET_LOCK'
    | 'BONUS_BET_WIN'
    | 'BONUS_BET_REFUND'
    | 'BONUS_WITHDRAWAL_LOCK'
    | 'BONUS_WITHDRAWAL_PAID'
    | 'BONUS_WITHDRAWAL_REFUND'
    | 'BONUS_CASINO_LOCK'
    | 'BONUS_CASINO_WIN';
  amountFcfa: number;
  bonusDelta: number;
  validatedDelta?: number;
  paidDelta?: number;
  pendingDelta?: number;
  reference: string;
  metadata?: Record<string, unknown>;
}): { bonusAfter: number } {
  const user = db
    .prepare(
      'SELECT bonus_fcfa, bonus_pending_fcfa, bonus_validated_fcfa, bonus_paid_fcfa FROM users WHERE id = ?'
    )
    .get(params.userId) as
    | {
        bonus_fcfa: number;
        bonus_pending_fcfa: number;
        bonus_validated_fcfa: number;
        bonus_paid_fcfa: number;
      }
    | undefined;

  if (!user) {
    throw new Error('Compte joueur introuvable.');
  }

  const nextBonus = Number(user.bonus_fcfa ?? 0) + params.bonusDelta;
  const nextPending = Math.max(
    0,
    Number(user.bonus_pending_fcfa ?? 0) + (params.pendingDelta ?? 0)
  );
  const nextValidated = Math.max(
    0,
    Number(user.bonus_validated_fcfa ?? 0) + (params.validatedDelta ?? 0)
  );
  const nextPaid = Math.max(
    0,
    Number(user.bonus_paid_fcfa ?? 0) + (params.paidDelta ?? 0)
  );

  if (nextBonus < 0) {
    throw new Error('Solde bonus insuffisant pour cette opération.');
  }

  db.prepare(
    `UPDATE users SET
      bonus_fcfa = ?,
      bonus_pending_fcfa = ?,
      bonus_validated_fcfa = ?,
      bonus_paid_fcfa = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(nextBonus, nextPending, nextValidated, nextPaid, new Date().toISOString(), params.userId);

  const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO ledger_entries (
      id, user_id, type, amount_fcfa, balance_before, balance_after,
      locked_before, locked_after, reference, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
  ).run(
    entryId,
    params.userId,
    params.type,
    params.amountFcfa,
    Number(user.bonus_fcfa ?? 0),
    nextBonus,
    params.reference,
    JSON.stringify({ walletType: 'BONUS', ...(params.metadata ?? {}) }),
    new Date().toISOString()
  );

  queueMicrotask(() => syncSqliteUserToCloudSql(params.userId));

  return { bonusAfter: nextBonus };
}

/**
 * Calcule le gain effectif en respectant le plafond de gains journaliers configuré.
 */
export function computeCappedWin(userId: string, rawNetProfitFcfa: number): {
  cappedProfit: number;
  wasCapped: boolean;
} {
  const cfg = getFinancialConfig();
  const { winsToday } = getUserDailyTotals(userId);
  const remainingCap = Math.max(0, cfg.dailyWinCapFcfa - winsToday);
  if (rawNetProfitFcfa > remainingCap) {
    return { cappedProfit: remainingCap, wasCapped: true };
  }
  return { cappedProfit: rawNetProfitFcfa, wasCapped: false };
}
