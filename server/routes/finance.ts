import crypto from 'node:crypto';
import { Router } from 'express';
import type { MobileMoneyProvider } from '../../src/types/game.ts';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  checkAndFlagSuspicious,
  getUserDailyTotals,
  requireAuth,
  sanitizeUserRow,
} from '../security.ts';
import {
  dispatchOperatorPayout,
  initiateOperatorDeposit,
  verifyWebhookSignature,
} from '../services/payments.ts';
import {
  applyBonusMovement,
  applyLedgerMovement,
  getFinancialConfig,
  isRealMoneyRegulatoryReady,
  transferPlayerToPlayerGameOnly,
} from '../services/wallet.ts';
import { createNotification } from '../services/messaging.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const financeRouter = Router();

const VALID_OPERATORS: MobileMoneyProvider[] = [
  'Wave',
  'Orange Money',
  'MTN Mobile Money',
  'Moov Money',
];

function assertNotExcluded(user: Record<string, unknown>): string | null {
  if (user.self_excluded_until) {
    const until = new Date(String(user.self_excluded_until));
    if (until.getTime() > Date.now()) {
      return `Compte en auto-exclusion jusqu’au ${until.toLocaleDateString('fr-FR')}.`;
    }
  }
  return null;
}

function formatDepositRow(d: Record<string, unknown>) {
  return {
    id: String(d.id),
    userId: String(d.user_id),
    operator: String(d.operator),
    amountFcfa: Number(d.amount_fcfa),
    phoneNumber: String(d.phone_number),
    reference: String(d.reference),
    providerTxId: d.provider_tx_id ? String(d.provider_tx_id) : null,
    userTxRef: d.user_tx_ref ? String(d.user_tx_ref) : null,
    proofNote: d.proof_note ? String(d.proof_note) : null,
    proofImageData: d.proof_image_data ? String(d.proof_image_data) : null,
    status: String(d.status),
    instructions: String(d.instructions),
    checkoutUrl: d.checkout_url ? String(d.checkout_url) : null,
    adminNote: d.admin_note ? String(d.admin_note) : null,
    createdAt: String(d.created_at),
    submittedByUserAt: d.submitted_by_user_at
      ? String(d.submitted_by_user_at)
      : null,
    confirmedAt: d.confirmed_at ? String(d.confirmed_at) : null,
  };
}

financeRouter.get('/wallet/summary', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const userId = String(user.id);

  const depTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'CONFIRME' THEN amount_fcfa ELSE 0 END), 0) AS total_deposited,
        COALESCE(SUM(CASE WHEN status IN ('EN_ATTENTE', 'EN_ATTENTE_VALIDATION') THEN amount_fcfa ELSE 0 END), 0) AS pending_deposits
       FROM deposits WHERE user_id = ?`
    )
    .get(userId) as { total_deposited: number; pending_deposits: number };

  const wdrTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'RETRAIT_EFFECTUE' THEN amount_fcfa ELSE 0 END), 0) AS total_withdrawn,
        COALESCE(SUM(CASE WHEN status IN ('EN_ATTENTE', 'EN_COURS_VERIFICATION', 'VALIDE') THEN amount_fcfa ELSE 0 END), 0) AS pending_withdrawals
       FROM withdrawals WHERE user_id = ?`
    )
    .get(userId) as { total_withdrawn: number; pending_withdrawals: number };

  const cfg = getFinancialConfig();
  const bonusFcfa = Number(user.bonus_fcfa ?? 0);

  res.json({
    availableFcfa: Number(user.available_fcfa ?? 0),
    playOnlyFcfa: Number(user.play_only_fcfa ?? 0),
    pendingFcfa: Number(user.locked_fcfa ?? 0) + Number(depTotals.pending_deposits ?? 0),
    lockedFcfa: Number(user.locked_fcfa ?? 0),
    pendingDepositsFcfa: Number(depTotals.pending_deposits ?? 0),
    pendingWithdrawalsFcfa: Number(wdrTotals.pending_withdrawals ?? 0),
    totalDepositedFcfa: Number(depTotals.total_deposited ?? 0),
    totalWithdrawnFcfa: Number(wdrTotals.total_withdrawn ?? user.total_withdrawn_fcfa ?? 0),
    totalWonFcfa: Number(user.total_won_fcfa ?? 0),
    totalLostFcfa: Number(user.total_lost_fcfa ?? 0),
    bonusFcfa,
    bonusPendingFcfa: Number(user.bonus_pending_fcfa ?? 0),
    bonusValidatedFcfa: Number(user.bonus_validated_fcfa ?? 0),
    bonusPaidFcfa: Number(user.bonus_paid_fcfa ?? 0),
    bonusWithdrawableFcfa: bonusFcfa >= cfg.minBonusWithdrawalFcfa ? bonusFcfa : 0,
  });
});

financeRouter.get('/wallet/history', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);

  const deposits = db
    .prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(userId) as Record<string, unknown>[];

  const withdrawals = db
    .prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(userId) as Record<string, unknown>[];

  const ledger = db
    .prepare('SELECT * FROM ledger_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(userId) as Record<string, unknown>[];

  const games = db
    .prepare(
      `SELECT g.*, hu.username AS host_username, gu.username AS guest_username
       FROM game_sessions g
       LEFT JOIN users hu ON hu.id = g.host_user_id
       LEFT JOIN users gu ON gu.id = g.guest_user_id
       WHERE g.host_user_id = ? OR g.guest_user_id = ?
       ORDER BY g.created_at DESC LIMIT 100`
    )
    .all(userId, userId) as Record<string, unknown>[];

  const tickets = db
    .prepare('SELECT * FROM sports_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(userId) as Record<string, unknown>[];

  const cashoutRequests = db
    .prepare('SELECT * FROM cashout_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(userId) as Record<string, unknown>[];

  const bonusWithdrawals = db
    .prepare('SELECT * FROM bonus_withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(userId) as Record<string, unknown>[];

  res.json({
    deposits: deposits.map(formatDepositRow),
    withdrawals: withdrawals.map((w) => ({
      id: String(w.id),
      userId: String(w.user_id),
      operator: String(w.operator),
      firstName: String(w.first_name),
      lastName: String(w.last_name),
      phoneNumber: String(w.phone_number),
      email: String(w.email),
      amountFcfa: Number(w.amount_fcfa),
      reference: String(w.reference),
      providerTxId: w.provider_tx_id ? String(w.provider_tx_id) : null,
      status: String(w.status),
      rejectionReason: w.rejection_reason ? String(w.rejection_reason) : null,
      createdAt: String(w.created_at),
      validatedAt: w.validated_at ? String(w.validated_at) : null,
      completedAt: w.completed_at ? String(w.completed_at) : null,
    })),
    ledger: ledger.map((l) => ({
      id: String(l.id),
      userId: String(l.user_id),
      type: String(l.type),
      amountFcfa: Number(l.amount_fcfa),
      balanceBefore: Number(l.balance_before),
      balanceAfter: Number(l.balance_after),
      lockedBefore: Number(l.locked_before),
      lockedAfter: Number(l.locked_after),
      reference: String(l.reference),
      metadataJson: String(l.metadata_json),
      createdAt: String(l.created_at),
    })),
    games: games.map((g) => ({
      id: String(g.id),
      mode: String(g.mode),
      category: String(g.category),
      difficulty: String(g.difficulty),
      stage: Number(g.stage),
      stakeFcfa: Number(g.stake_fcfa),
      potentialWinFcfa: Number(g.potential_win_fcfa),
      payoutFcfa: Number(g.payout_fcfa),
      hostUserId: String(g.host_user_id),
      hostUsername: g.host_username ? String(g.host_username) : '',
      guestUserId: g.guest_user_id ? String(g.guest_user_id) : null,
      guestUsername: g.guest_username ? String(g.guest_username) : null,
      hostScore: Number(g.host_score),
      guestScore: Number(g.guest_score),
      winnerUserId: g.winner_user_id ? String(g.winner_user_id) : null,
      status: String(g.status),
      gradeOutOf20: Number(g.grade_out_of_20),
      rank: String(g.rank_title),
      createdAt: String(g.created_at),
      finishedAt: g.finished_at ? String(g.finished_at) : null,
    })),
    tickets: tickets.map((t) => ({
      id: String(t.id),
      userId: String(t.user_id),
      selections: JSON.parse(String(t.selections_json)),
      totalOdds: Number(t.total_odds),
      stakeFcfa: Number(t.stake_fcfa),
      potentialWinFcfa: Number(t.potential_win_fcfa),
      payoutFcfa: Number(t.payout_fcfa),
      status: String(t.status),
      settlementDetail: t.settlement_detail ? String(t.settlement_detail) : null,
      cashOutAmountFcfa:
        t.cashout_amount_fcfa !== null && t.cashout_amount_fcfa !== undefined
          ? Number(t.cashout_amount_fcfa)
          : null,
      cashedOutAt: t.cashed_out_at ? String(t.cashed_out_at) : null,
      cashOutStatus: String(t.cashout_status ?? 'NONE'),
      usedBonusFcfa: Boolean(t.used_bonus_fcfa),
      createdAt: String(t.created_at),
      settledAt: t.settled_at ? String(t.settled_at) : null,
    })),
    cashoutRequests: cashoutRequests.map((c) => ({
      id: String(c.id),
      ticketId: String(c.ticket_id),
      userId: String(c.user_id),
      stakeFcfa: Number(c.stake_fcfa),
      potentialWinFcfa: Number(c.potential_win_fcfa),
      offeredAmountFcfa: Number(c.offered_amount_fcfa),
      status: String(c.status),
      adminNote: c.admin_note ? String(c.admin_note) : null,
      reference: String(c.reference),
      createdAt: String(c.created_at),
      processedAt: c.processed_at ? String(c.processed_at) : null,
    })),
    bonusWithdrawals: bonusWithdrawals.map((b) => ({
      id: String(b.id),
      userId: String(b.user_id),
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
  });
});

financeRouter.post(
  '/wallet/deposits',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const exclusionErr = assertNotExcluded(user);
    if (exclusionErr) {
      res.status(403).json({ error: exclusionErr });
      return;
    }

    const { operator, amountFcfa, phoneNumber, idempotencyKey } = req.body ?? {};
    const parsedAmount = Math.floor(Number(amountFcfa));
    const cleanPhone = String(phoneNumber ?? '').trim();
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();

    if (!VALID_OPERATORS.includes(operator as MobileMoneyProvider)) {
      res.status(400).json({ error: 'Opérateur Mobile Money non reconnu.' });
      return;
    }

    const opRow = db
      .prepare('SELECT enabled, deposit_instructions FROM operators WHERE name = ?')
      .get(operator) as { enabled: number; deposit_instructions: string } | undefined;

    if (!opRow || !opRow.enabled) {
      res.status(403).json({ error: `${operator} est actuellement désactivé.` });
      return;
    }

    const cfg = getFinancialConfig();
    if (!Number.isFinite(parsedAmount) || parsedAmount < cfg.minDepositFcfa) {
      res.status(400).json({
        error: `Le dépôt minimal est de ${cfg.minDepositFcfa.toLocaleString('fr-FR')} FCFA.`,
      });
      return;
    }

    const normalizedDigits = cleanPhone.replace(/\s+/g, '');
    if (operator !== 'Wave') {
      if (!/^\+?\d{8,15}$/.test(normalizedDigits)) {
        res.status(400).json({
          error: 'Numéro Mobile Money invalide (8 à 15 chiffres requis).',
        });
        return;
      }
    } else if (normalizedDigits && !/^\+?\d{8,15}$/.test(normalizedDigits)) {
      res.status(400).json({
        error: 'Numéro Wave invalide (8 à 15 chiffres requis ou laissez vide pour le lien marchand).',
      });
      return;
    }
    const storedPhone = normalizedDigits || 'Paiement Wave';

    // Protection contre les doubles paiements via clé d'idempotence
    const existing = db
      .prepare('SELECT * FROM deposits WHERE idempotency_key = ?')
      .get(idem) as Record<string, unknown> | undefined;
    if (existing) {
      res.json({
        deposit: formatDepositRow(existing),
        message: 'Demande de dépôt déjà enregistrée.',
      });
      return;
    }

    const { depositsToday } = getUserDailyTotals(userId);
    const dailyLimit = Number(user.daily_deposit_limit ?? 500000);
    if (depositsToday + parsedAmount > dailyLimit) {
      res.status(403).json({
        error: `Limite de dépôt journalière atteinte (${dailyLimit.toLocaleString('fr-FR')} FCFA).`,
      });
      return;
    }

    const reference = `DEP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const appUrl =
      process.env.APP_URL || `${req.protocol}://${req.get('host')}`;

    let providerResult;
    try {
      providerResult = await initiateOperatorDeposit({
        operator: operator as MobileMoneyProvider,
        amountFcfa: parsedAmount,
        phoneNumber: storedPhone,
        reference,
        appUrl,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur lors de la communication avec l’opérateur.',
      });
      return;
    }

    const depositId = `dep-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO deposits (
        id, user_id, operator, amount_fcfa, phone_number, reference,
        idempotency_key, provider_tx_id, status, instructions, checkout_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?, ?, ?)`
    ).run(
      depositId,
      userId,
      operator,
      parsedAmount,
      storedPhone,
      reference,
      idem,
      providerResult.providerTxId,
      opRow.deposit_instructions,
      providerResult.checkoutUrl,
      now
    );

    checkAndFlagSuspicious(userId);
    writeAuditLog({
      actorUserId: userId,
      action: 'DEPOSIT_INITIATED',
      targetType: 'deposit',
      targetId: depositId,
      details: {
        operator,
        amountFcfa: parsedAmount,
        reference,
        providerMode: providerResult.mode,
      },
      ipAddress: req.ip,
    });

    createNotification({
      userId,
      type: 'DEPOSIT',
      title: `Dépôt initié (${reference})`,
      message: `Demande de ${parsedAmount.toLocaleString('fr-FR')} FCFA via ${operator} enregistrée en attente de paiement/confirmation.`,
      metadata: { depositId, reference, operator, amountFcfa: parsedAmount },
    });

    const createdRow = db
      .prepare('SELECT * FROM deposits WHERE id = ?')
      .get(depositId) as Record<string, unknown>;

    res.status(201).json({
      deposit: formatDepositRow(createdRow),
      providerMode: providerResult.mode,
      message: providerResult.message,
    });
  }
);

financeRouter.get('/wallet/deposits/lookup', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const reference = String(req.query.reference ?? '').trim().toUpperCase();
  if (!reference) {
    res.status(400).json({ error: 'Référence de dépôt requise.' });
    return;
  }
  const row = db
    .prepare('SELECT * FROM deposits WHERE user_id = ? AND UPPER(reference) = ?')
    .get(userId, reference) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Aucune transaction trouvée avec cette référence.' });
    return;
  }
  res.json({ deposit: formatDepositRow(row) });
});

financeRouter.post(
  '/wallet/deposits/:id/submit-proof',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const depositId = String(req.params.id);
    const { userTxRef, proofNote, proofImageData } = req.body ?? {};

    const dep = db
      .prepare('SELECT * FROM deposits WHERE id = ? AND user_id = ?')
      .get(depositId, userId) as Record<string, unknown> | undefined;

    if (!dep) {
      res.status(404).json({ error: 'Transaction de rechargement introuvable.' });
      return;
    }
    if (dep.status === 'CONFIRME') {
      res.status(409).json({ error: 'Ce dépôt est déjà confirmé et crédité.' });
      return;
    }
    if (dep.status === 'ECHOUE') {
      res.status(409).json({ error: 'Ce dépôt a été refusé. Veuillez initier une nouvelle demande.' });
      return;
    }

    const cleanRef = String(userTxRef ?? '').trim();
    const cleanNote = String(proofNote ?? '').trim().slice(0, 500);
    const cleanImage = proofImageData ? String(proofImageData).trim() : '';

    if (cleanRef.length < 4 && !cleanImage) {
      res.status(400).json({
        error:
          'Veuillez saisir la référence de transaction reçue par SMS/application ou joindre une capture de preuve.',
      });
      return;
    }

    if (cleanImage) {
      const validDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(
        cleanImage
      );
      if (!validDataUrl || cleanImage.length > 480000) {
        res.status(400).json({
          error: 'Image de preuve invalide ou trop volumineuse (PNG/JPG/WebP, max 350 Ko).',
        });
        return;
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE deposits SET
        user_tx_ref = ?,
        proof_note = ?,
        proof_image_data = COALESCE(NULLIF(?, ''), proof_image_data),
        status = 'EN_ATTENTE_VALIDATION',
        submitted_by_user_at = ?
      WHERE id = ?`
    ).run(cleanRef || null, cleanNote || null, cleanImage, now, depositId);

    writeAuditLog({
      actorUserId: userId,
      action: 'DEPOSIT_PROOF_SUBMITTED',
      targetType: 'deposit',
      targetId: depositId,
      details: {
        operator: dep.operator,
        reference: dep.reference,
        userTxRef: cleanRef,
        hasProofImage: Boolean(cleanImage),
      },
      ipAddress: req.ip,
    });

    createNotification({
      userId,
      type: 'DEPOSIT',
      title: `Preuve transmise (${String(dep.reference)})`,
      message: `Votre justificatif (${cleanRef || 'capture jointe'}) est en attente de vérification réelle avant crédit.`,
      metadata: { depositId, reference: dep.reference },
    });
    const staffRows = db
      .prepare("SELECT id FROM users WHERE role IN ('admin', 'developer')")
      .all() as Array<{ id: string }>;
    for (const staff of staffRows) {
      createNotification({
        userId: String(staff.id),
        type: 'ADMIN_DEPOSIT_PROOF',
        title: `Preuve dépôt à vérifier (${String(dep.reference)})`,
        message: `${Number(dep.amount_fcfa).toLocaleString('fr-FR')} FCFA via ${String(dep.operator)} — Réf. opérateur : ${cleanRef || 'Capture'}`,
      });
      pushRealtimeEvent(String(staff.id), 'notification:new', {
        type: 'ADMIN_DEPOSIT_PROOF',
        depositId,
      });
    }

    const updated = db
      .prepare('SELECT * FROM deposits WHERE id = ?')
      .get(depositId) as Record<string, unknown>;

    res.json({
      deposit: formatDepositRow(updated),
      message:
        'Preuve de paiement enregistrée. Votre rechargement est en attente de validation réelle avant crédit du portefeuille.',
    });
  }
);

financeRouter.post(
  '/wallet/withdrawals',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);

    const exclusionErr = assertNotExcluded(user);
    if (exclusionErr) {
      res.status(403).json({ error: exclusionErr });
      return;
    }

    const cfg = getFinancialConfig();
    if (!isRealMoneyRegulatoryReady(cfg)) {
      res.status(403).json({
        error:
          'Retraits en argent réel désactivés en attente de validation réglementaire (agrément requis dans Administration → Limites & Régulation).',
      });
      return;
    }

    const age = calculateAgeYears(String(user.birth_date ?? ''));
    if (age === null || age < cfg.minAge) {
      res.status(403).json({
        error: `Contrôle d’âge et d’identité requis : veuillez compléter votre profil et vérification KYC (${cfg.minAge} ans minimum) avant de retirer.`,
      });
      return;
    }

    if (String(user.kyc_status) !== 'VERIFIE') {
      res.status(403).json({
        error:
          'Vérification d’identité (KYC) requise : soumettez votre pièce d’identité dans votre Profil et attendez la validation avant tout retrait.',
      });
      return;
    }

    const {
      operator,
      firstName,
      lastName,
      phoneNumber,
      email,
      amountFcfa,
      idempotencyKey,
    } = req.body ?? {};

    if (!VALID_OPERATORS.includes(operator as MobileMoneyProvider)) {
      res.status(400).json({ error: 'Opérateur Mobile Money invalide.' });
      return;
    }

    const cleanFirst = String(firstName ?? '').trim();
    const cleanLast = String(lastName ?? '').trim();
    const cleanPhone = String(phoneNumber ?? '').trim();
    const cleanEmail = String(email ?? '').trim();
    const parsedAmount = Math.floor(Number(amountFcfa));
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();

    if (!cleanFirst || !cleanLast || !cleanPhone || !cleanEmail) {
      res.status(400).json({
        error:
          'Tous les champs obligatoires (Nom, Prénom, Numéro Mobile Money, Opérateur, E-mail, Montant) doivent être renseignés.',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Adresse e-mail invalide.' });
      return;
    }
    if (!/^\+?\d{8,15}$/.test(cleanPhone.replace(/\s+/g, ''))) {
      res.status(400).json({ error: 'Numéro Mobile Money invalide.' });
      return;
    }

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < cfg.minWithdrawalFcfa ||
      parsedAmount > cfg.maxWithdrawalFcfa
    ) {
      res.status(400).json({
        error: `Le montant doit être compris entre ${cfg.minWithdrawalFcfa.toLocaleString('fr-FR')} FCFA et ${cfg.maxWithdrawalFcfa.toLocaleString('fr-FR')} FCFA.`,
      });
      return;
    }

    const withdrawableAvail = Number(user.available_fcfa ?? 0);
    const playOnlyBalance = Number(user.play_only_fcfa ?? 0);
    if (withdrawableAvail < parsedAmount) {
      if (withdrawableAvail + playOnlyBalance >= parsedAmount) {
        res.status(400).json({
          error: `Solde principal retirable insuffisant (${withdrawableAvail.toLocaleString('fr-FR')} FCFA). Vos ${playOnlyBalance.toLocaleString('fr-FR')} FCFA de solde « Jeu uniquement » (transferts joueurs / crédits de jeu) ne peuvent pas être retirés directement : vous devez les miser pour générer des gains retirables.`,
        });
        return;
      }
      res.status(400).json({
        error: `Solde retirable insuffisant (${withdrawableAvail.toLocaleString('fr-FR')} FCFA disponibles).`,
      });
      return;
    }

    // Protection contre les doubles retraits via clé d'idempotence
    const existing = db
      .prepare('SELECT * FROM withdrawals WHERE idempotency_key = ?')
      .get(idem) as Record<string, unknown> | undefined;

    if (existing) {
      res.json({
        withdrawal: {
          id: String(existing.id),
          reference: String(existing.reference),
          status: String(existing.status),
          amountFcfa: Number(existing.amount_fcfa),
        },
        user: sanitizeUserRow(
          db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
            string,
            unknown
          >
        ),
        confirmationMessage:
          'Votre demande de retrait a bien été enregistrée. Elle est en attente de vérification. Vous serez informé dès sa validation.',
      });
      return;
    }

    const withdrawalId = `wdr-${crypto.randomUUID()}`;
    const reference = `WDR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    try {
      runAtomic(() => {
        applyLedgerMovement({
          userId,
          type: 'WITHDRAWAL_LOCK',
          ledgerAmountFcfa: parsedAmount,
          availableDelta: -parsedAmount,
          lockedDelta: parsedAmount,
          reference,
          metadata: { operator, phoneNumber: cleanPhone },
        });

        db.prepare(
          `INSERT INTO withdrawals (
            id, user_id, operator, first_name, last_name, phone_number, email,
            amount_fcfa, reference, idempotency_key, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?)`
        ).run(
          withdrawalId,
          userId,
          operator,
          cleanFirst,
          cleanLast,
          cleanPhone,
          cleanEmail,
          parsedAmount,
          reference,
          idem,
          now
        );
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Solde insuffisant pour ce retrait.',
      });
      return;
    }

    checkAndFlagSuspicious(userId);

    // Envoi au fournisseur réel uniquement si clés serveur configurées (jamais de simulation de succès)
    let dispatchNote = '';
    try {
      const dispatch = await dispatchOperatorPayout({
        operator: operator as MobileMoneyProvider,
        amountFcfa: parsedAmount,
        phoneNumber: cleanPhone,
        reference,
        recipientName: `${cleanFirst} ${cleanLast}`,
      });
      dispatchNote = dispatch.statusMessage;
      if (dispatch.providerTxId) {
        db.prepare('UPDATE withdrawals SET provider_tx_id = ? WHERE id = ?').run(
          dispatch.providerTxId,
          withdrawalId
        );
      }
    } catch (err) {
      dispatchNote =
        err instanceof Error
          ? err.message
          : 'Demande conservée en attente suite à une erreur temporaire opérateur.';
    }

    writeAuditLog({
      actorUserId: userId,
      action: 'WITHDRAWAL_REQUESTED',
      targetType: 'withdrawal',
      targetId: withdrawalId,
      details: { operator, amountFcfa: parsedAmount, reference, dispatchNote },
      ipAddress: req.ip,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;

    res.status(201).json({
      withdrawal: {
        id: withdrawalId,
        userId,
        operator,
        firstName: cleanFirst,
        lastName: cleanLast,
        phoneNumber: cleanPhone,
        email: cleanEmail,
        amountFcfa: parsedAmount,
        reference,
        providerTxId: null,
        status: 'EN_ATTENTE',
        rejectionReason: null,
        createdAt: now,
        validatedAt: null,
        completedAt: null,
      },
      user: sanitizeUserRow(freshUser),
      dispatchNote,
      confirmationMessage:
        'Votre demande de retrait a bien été enregistrée. Elle est en attente de vérification. Vous serez informé dès sa validation.',
    });
  }
);

/**
 * Webhook signé des opérateurs Mobile Money pour confirmer un dépôt ou un retrait réel.
 */
financeRouter.post('/webhooks/mobile-money/:provider', (req, res) => {
  const provider = String(req.params.provider);
  const sig = req.header('Wave-Signature') || req.header('X-Signature');
  const rawBody =
    (req as typeof req & { rawBody?: string }).rawBody ??
    JSON.stringify(req.body ?? {});

  if (!verifyWebhookSignature(provider, sig, rawBody)) {
    res.status(401).json({ error: 'Signature webhook invalide.' });
    return;
  }

  const { reference, status, providerTxId } = req.body ?? {};
  const cleanRef = String(reference ?? '').trim();
  const normalizedStatus = String(status ?? '').trim().toUpperCase();
  if (!cleanRef) {
    res.status(400).json({ error: 'Référence requise.' });
    return;
  }

  const isSuccess =
    normalizedStatus === 'SUCCEEDED' ||
    normalizedStatus === 'SUCCESSFUL' ||
    normalizedStatus === 'CONFIRME' ||
    normalizedStatus === 'RETRAIT_EFFECTUE';
  const isFailure =
    normalizedStatus === 'FAILED' ||
    normalizedStatus === 'ECHOUE' ||
    normalizedStatus === 'REJECTED' ||
    normalizedStatus === 'REFUSE';

  if (cleanRef.startsWith('DEP-')) {
    runAtomic(() => {
      const dep = db
        .prepare('SELECT * FROM deposits WHERE reference = ?')
        .get(cleanRef) as Record<string, unknown> | undefined;
      if (!dep || (dep.status !== 'EN_ATTENTE' && dep.status !== 'EN_ATTENTE_VALIDATION')) return;

      const userId = String(dep.user_id);
      const amount = Number(dep.amount_fcfa);
      const now = new Date().toISOString();

      if (isSuccess) {
        applyLedgerMovement({
          userId,
          type: 'DEPOSIT',
          ledgerAmountFcfa: amount,
          availableDelta: amount,
          lockedDelta: 0,
          reference: cleanRef,
          metadata: { provider, providerTxId: providerTxId ?? null },
        });
        db.prepare(
          "UPDATE deposits SET status = 'CONFIRME', provider_tx_id = COALESCE(?, provider_tx_id), confirmed_at = ? WHERE id = ?"
        ).run(providerTxId ? String(providerTxId) : null, now, String(dep.id));
        createNotification({
          userId,
          type: 'DEPOSIT',
          title: `Rechargement confirmé : +${amount.toLocaleString('fr-FR')} FCFA`,
          message: `Votre dépôt ${cleanRef} via ${String(dep.operator)} a été confirmé par l’opérateur.`,
          metadata: { reference: cleanRef, provider, providerTxId: providerTxId ?? null },
        });
        writeAuditLog({
          actorUserId: `WEBHOOK:${provider}`,
          action: 'WEBHOOK_DEPOSIT_CONFIRMED',
          targetType: 'deposit',
          targetId: String(dep.id),
          details: { reference: cleanRef, providerTxId: providerTxId ?? null },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'wallet:updated', { type: 'DEPOSIT', reference: cleanRef });
      } else if (isFailure) {
        db.prepare("UPDATE deposits SET status = 'ECHOUE', admin_note = ? WHERE id = ?").run(
          `Échec signalé par opérateur (${provider})`,
          String(dep.id)
        );
        createNotification({
          userId,
          type: 'DEPOSIT',
          title: `Rechargement échoué (${cleanRef})`,
          message: `L’opérateur ${String(dep.operator)} n’a pas validé la transaction ${cleanRef}.`,
        });
        writeAuditLog({
          actorUserId: `WEBHOOK:${provider}`,
          action: 'WEBHOOK_DEPOSIT_FAILED',
          targetType: 'deposit',
          targetId: String(dep.id),
          details: { reference: cleanRef },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'wallet:updated', { type: 'DEPOSIT', reference: cleanRef, status: 'ECHOUE' });
      }
    });
  } else if (cleanRef.startsWith('WDR-')) {
    runAtomic(() => {
      const wdr = db
        .prepare('SELECT * FROM withdrawals WHERE reference = ?')
        .get(cleanRef) as Record<string, unknown> | undefined;
      if (
        !wdr ||
        wdr.status === 'RETRAIT_EFFECTUE' ||
        wdr.status === 'REJETE' ||
        wdr.status === 'REFUSE'
      ) {
        return;
      }
      const userId = String(wdr.user_id);
      const amount = Number(wdr.amount_fcfa);
      const now = new Date().toISOString();

      if (isSuccess) {
        applyLedgerMovement({
          userId,
          type: 'WITHDRAWAL_PAID',
          ledgerAmountFcfa: amount,
          availableDelta: 0,
          lockedDelta: -amount,
          reference: cleanRef,
          metadata: { provider, providerTxId: providerTxId ?? null },
        });
        db.prepare(
          "UPDATE withdrawals SET status = 'RETRAIT_EFFECTUE', provider_tx_id = COALESCE(?, provider_tx_id), completed_at = ? WHERE id = ?"
        ).run(providerTxId ? String(providerTxId) : null, now, String(wdr.id));
        db.prepare(
          'UPDATE users SET total_withdrawn_fcfa = total_withdrawn_fcfa + ? WHERE id = ?'
        ).run(amount, userId);
        createNotification({
          userId,
          type: 'WITHDRAWAL',
          title: `Retrait effectué : ${amount.toLocaleString('fr-FR')} FCFA`,
          message: `Votre retrait ${cleanRef} a été confirmé par l’opérateur (${provider}).`,
        });
        writeAuditLog({
          actorUserId: `WEBHOOK:${provider}`,
          action: 'WEBHOOK_WITHDRAWAL_PAID',
          targetType: 'withdrawal',
          targetId: String(wdr.id),
          details: { reference: cleanRef, providerTxId: providerTxId ?? null },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'withdrawal:updated', {
          reference: cleanRef,
          status: 'RETRAIT_EFFECTUE',
        });
      } else if (isFailure) {
        applyLedgerMovement({
          userId,
          type: 'WITHDRAWAL_REFUND',
          ledgerAmountFcfa: amount,
          availableDelta: amount,
          lockedDelta: -amount,
          reference: cleanRef,
          metadata: { provider, webhookFailure: normalizedStatus },
        });
        db.prepare(
          "UPDATE withdrawals SET status = 'REFUSE', rejection_reason = ? WHERE id = ?"
        ).run(`Refusé par l’opérateur (${provider})`, String(wdr.id));
        createNotification({
          userId,
          type: 'WITHDRAWAL',
          title: `Retrait échoué (${cleanRef})`,
          message: `Le transfert opérateur (${provider}) a échoué. Les ${amount.toLocaleString('fr-FR')} FCFA ont été recrédités sur votre solde disponible.`,
        });
        writeAuditLog({
          actorUserId: `WEBHOOK:${provider}`,
          action: 'WEBHOOK_WITHDRAWAL_FAILED_REFUNDED',
          targetType: 'withdrawal',
          targetId: String(wdr.id),
          details: { reference: cleanRef },
          ipAddress: req.ip,
        });
        pushRealtimeEvent(userId, 'withdrawal:updated', {
          reference: cleanRef,
          status: 'REFUSE',
        });
      }
    });
  }

  res.json({ received: true });
});

financeRouter.post(
  '/wallet/bonus-withdrawals',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const exclusionErr = assertNotExcluded(user);
    if (exclusionErr) {
      res.status(403).json({ error: exclusionErr });
      return;
    }

    const cfg = getFinancialConfig();
    if (cfg.requireKycForReferral && String(user.kyc_status) !== 'VERIFIE') {
      res.status(403).json({
        error:
          'Vérification KYC requise pour retirer les récompenses parrainage selon les conditions promotionnelles actives.',
      });
      return;
    }

    const { operator, phoneNumber, amountFcfa, idempotencyKey } = req.body ?? {};
    const parsedAmount = Math.floor(Number(amountFcfa) || 0);
    const cleanPhone = String(phoneNumber ?? '').trim().replace(/\s+/g, '');
    const idem = String(idempotencyKey ?? '').trim() || crypto.randomUUID();

    if (!VALID_OPERATORS.includes(operator as MobileMoneyProvider)) {
      res.status(400).json({ error: 'Opérateur Mobile Money invalide.' });
      return;
    }
    if (!/^\+?\d{8,15}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'Numéro Mobile Money invalide.' });
      return;
    }
    if (parsedAmount < cfg.minBonusWithdrawalFcfa) {
      res.status(400).json({
        error: `Le retrait du bonus parrainage est autorisé à partir de ${cfg.minBonusWithdrawalFcfa.toLocaleString('fr-FR')} FCFA.`,
      });
      return;
    }
    if (parsedAmount > Number(user.bonus_fcfa ?? 0)) {
      res.status(400).json({
        error: 'Solde bonus disponible insuffisant pour ce retrait.',
      });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM bonus_withdrawals WHERE idempotency_key = ?')
      .get(idem) as Record<string, unknown> | undefined;
    if (existing) {
      res.json({
        bonusWithdrawal: existing,
        user: sanitizeUserRow(
          db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>
        ),
      });
      return;
    }

    const bwId = `bwd-${crypto.randomUUID()}`;
    const reference = `BWD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    try {
      runAtomic(() => {
        applyBonusMovement({
          userId,
          type: 'BONUS_WITHDRAWAL_LOCK',
          amountFcfa: parsedAmount,
          bonusDelta: -parsedAmount,
          reference,
          metadata: { operator, phoneNumber: cleanPhone },
        });
        db.prepare(
          `INSERT INTO bonus_withdrawals (
            id, user_id, operator, phone_number, amount_fcfa, reference, idempotency_key, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?)`
        ).run(bwId, userId, operator, cleanPhone, parsedAmount, reference, idem, now);
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible d’enregistrer le retrait bonus.',
      });
      return;
    }

    writeAuditLog({
      actorUserId: userId,
      action: 'BONUS_WITHDRAWAL_REQUESTED',
      targetType: 'bonus_withdrawal',
      targetId: bwId,
      details: { operator, amountFcfa: parsedAmount, reference },
      ipAddress: req.ip,
    });

    createNotification({
      userId,
      type: 'BONUS_PAYOUT',
      title: `Demande de retrait bonus (${reference})`,
      message: `Votre demande de retrait bonus de ${parsedAmount.toLocaleString('fr-FR')} FCFA via ${operator} est enregistrée et en attente de validation.`,
      metadata: { reference, amountFcfa: parsedAmount },
    });
    pushRealtimeEvent(userId, 'notification:new', {
      type: 'BONUS_PAYOUT',
      reference,
    });

    const freshUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.status(201).json({
      bonusWithdrawal: {
        id: bwId,
        userId,
        operator,
        phoneNumber: cleanPhone,
        amountFcfa: parsedAmount,
        reference,
        status: 'EN_ATTENTE',
        createdAt: now,
      },
      user: sanitizeUserRow(freshUser, req.authSession),
      message: 'Demande de retrait du solde bonus enregistrée et en attente de validation.',
    });
  }
);

financeRouter.get('/wallet/transfers', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare(
      `SELECT * FROM player_transfers
       WHERE from_user_id = ? OR to_user_id = ?
       ORDER BY created_at DESC LIMIT 80`
    )
    .all(userId, userId) as Record<string, unknown>[];

  res.json({
    transfers: rows.map((r) => ({
      id: String(r.id),
      fromUserId: String(r.from_user_id),
      fromUsername: String(r.from_username),
      toUserId: String(r.to_user_id),
      toUsername: String(r.to_username),
      amountFcfa: Number(r.amount_fcfa),
      note: String(r.note ?? ''),
      createdAt: String(r.created_at),
    })),
  });
});

financeRouter.post('/wallet/transfer', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const userId = String(user.id);
  const exclusionErr = assertNotExcluded(user);
  if (exclusionErr) {
    res.status(403).json({ error: exclusionErr });
    return;
  }

  const { recipientQuery, amountFcfa, note } = req.body ?? {};
  const cleanRecipient = String(recipientQuery ?? '').trim();
  const parsedAmount = Math.floor(Number(amountFcfa) || 0);

  if (!cleanRecipient) {
    res.status(400).json({ error: 'Saisissez le pseudo, l’ID (LDF-...) ou le téléphone du joueur destinataire.' });
    return;
  }
  if (!Number.isFinite(parsedAmount) || parsedAmount < 50) {
    res.status(400).json({ error: 'Le montant minimum d’un transfert joueur est de 50 FCFA.' });
    return;
  }

  const phoneDigits = cleanRecipient.replace(/\s+/g, '');
  const target = db
    .prepare(
      `SELECT id, username, suspended, account_status
       FROM users
       WHERE id = ? OR username_key = ? OR REPLACE(phone, ' ', '') = ?
       LIMIT 1`
    )
    .get(cleanRecipient.toUpperCase(), cleanRecipient.toLowerCase(), phoneDigits) as
    | { id: string; username: string; suspended: number; account_status: string }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Aucun joueur trouvé avec cet identifiant, pseudo ou numéro.' });
    return;
  }
  if (target.id === userId) {
    res.status(400).json({ error: 'Vous ne pouvez pas vous transférer de l’argent à vous-même.' });
    return;
  }
  if (Boolean(target.suspended) || String(target.account_status) !== 'ACTIF') {
    res.status(403).json({ error: 'Le compte du destinataire est suspendu ou inactif.' });
    return;
  }

  let transferResult: { transferId: string; createdAt: string };
  try {
    transferResult = runAtomic(() =>
      transferPlayerToPlayerGameOnly({
        fromUserId: userId,
        fromUsername: String(user.username),
        toUserId: target.id,
        toUsername: target.username,
        amountFcfa: parsedAmount,
        note: typeof note === 'string' ? note : '',
      })
    );
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Solde principal insuffisant pour ce transfert.',
    });
    return;
  }

  writeAuditLog({
    actorUserId: userId,
    action: 'PLAYER_P2P_GAME_ONLY_TRANSFER',
    targetType: 'player_transfer',
    targetId: transferResult.transferId,
    details: {
      toUserId: target.id,
      toUsername: target.username,
      amountFcfa: parsedAmount,
    },
    ipAddress: req.ip,
  });

  createNotification({
    userId: target.id,
    type: 'SYSTEM',
    title: `Transfert reçu : +${parsedAmount.toLocaleString('fr-FR')} FCFA (Jeu uniquement)`,
    message: `${String(user.username)} vous a transféré ${parsedAmount.toLocaleString('fr-FR')} FCFA. Ce montant est utilisable uniquement pour jouer (non retirable directement).`,
    metadata: { transferId: transferResult.transferId, fromUserId: userId },
  });

  pushRealtimeEvent(target.id, 'wallet:updated', {
    type: 'PLAYER_TRANSFER_IN',
    amountFcfa: parsedAmount,
    transferId: transferResult.transferId,
  });

  const freshUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown>;

  res.status(201).json({
    ok: true,
    transfer: {
      id: transferResult.transferId,
      fromUserId: userId,
      fromUsername: String(user.username),
      toUserId: target.id,
      toUsername: target.username,
      amountFcfa: parsedAmount,
      note: typeof note === 'string' ? note.trim().slice(0, 140) : '',
      createdAt: transferResult.createdAt,
    },
    user: sanitizeUserRow(freshUser, req.authSession),
    message: `${parsedAmount.toLocaleString('fr-FR')} FCFA transférés à ${target.username} (solde jeu uniquement).`,
  });
});

