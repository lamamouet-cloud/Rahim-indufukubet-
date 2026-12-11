import crypto from 'node:crypto';
import { Router } from 'express';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  calculateAgeYears,
  checkRateLimit,
  clearFailedAttempts,
  clearLoginRateLimitsForUser,
  createSessionToken,
  hashPassword,
  hashToken,
  recordFailedAttempt,
  requireAdmin,
  requireAuth,
  sanitizeUserRow,
  verifyPassword,
} from '../security.ts';
import {
  createNotification,
  isEmailProviderConfigured,
  isWhatsAppProviderConfigured,
  sendTransactionalEmail,
  sendWhatsAppMessage,
} from '../services/messaging.ts';
import { isOperatorApiConfigured } from '../services/payments.ts';
import { applyBonusMovement, getFinancialConfig } from '../services/wallet.ts';
import {
  buildSanitizedBackupExport,
  persistLifetimeVaultCheckpoint,
  syncSqliteUserToCloudSql,
} from '../services/accountRestore.ts';
import {
  deleteSessionFromCloudSqlByTokenHash,
  getOrCreateFirebaseUserInCloudSql,
  listSyncedContactsForUid,
  saveSyncedContactsForUser,
} from '../../src/db/users.ts';
import {
  requireFirebaseAuth,
  type AuthRequest as FirebaseAuthRequest,
} from '../../src/middleware/auth.ts';
import { pushRealtimeEvent } from '../ws.ts';

export const authAndProfileRouter = Router();

function normalizePhone(input: string): string {
  return input.replace(/[\s\-().]/g, '').trim();
}

function generateNumericCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

function issueAuthToken(params: {
  userId: string;
  email: string;
  purpose: 'VERIFY_EMAIL' | 'LOGIN_CODE' | 'RESET_PASSWORD' | 'WHATSAPP_VERIFY';
  ttlMinutes: number;
}): { code: string; rawToken: string; expiresAt: string } {
  const code = generateNumericCode();
  const rawToken = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + params.ttlMinutes * 60 * 1000
  ).toISOString();
  const id = `TOK-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  // Invalidate older unused tokens for same user & purpose
  db.prepare(
    'UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL'
  ).run(now.toISOString(), params.userId, params.purpose);

  db.prepare(
    `INSERT INTO auth_tokens (id, user_id, email, purpose, code_hash, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.email.toLowerCase(),
    params.purpose,
    hashToken(code),
    hashToken(rawToken),
    expiresAt,
    now.toISOString()
  );

  return { code, rawToken, expiresAt };
}

function generateUniquePromoCode(firstName: string, lastName: string): string {
  const baseLetters = `${firstName}${lastName}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4)
    .padEnd(4, 'X');
  for (let i = 0; i < 8; i++) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `IDF-${baseLetters}${suffix}`;
    const exists = db
      .prepare('SELECT id FROM users WHERE UPPER(promo_code) = ?')
      .get(candidate);
    if (!exists) return candidate;
  }
  return `IDF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function generateUniqueUsername(firstName: string, lastName: string): {
  username: string;
  usernameKey: string;
} {
  const clean = `${firstName.trim()} ${lastName.trim()}`
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22);
  const base = clean.length >= 3 ? clean : `Joueur_${crypto.randomBytes(2).toString('hex')}`;
  let candidate = base;
  let key = candidate.toLowerCase();
  let attempt = 0;
  while (db.prepare('SELECT id FROM users WHERE username_key = ?').get(key)) {
    attempt += 1;
    const tag = crypto.randomInt(10, 999);
    candidate = `${base.slice(0, 18)}_${tag}`;
    key = candidate.toLowerCase();
    if (attempt > 10) {
      candidate = `IDF_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      key = candidate.toLowerCase();
      break;
    }
  }
  return { username: candidate, usernameKey: key };
}

authAndProfileRouter.get('/config/public', (_req, res) => {
  const config = getFinancialConfig();
  const operators = db
    .prepare(
      'SELECT id, name, enabled, ussd_code, deposit_instructions, payment_link, merchant_phone FROM operators'
    )
    .all() as Record<string, unknown>[];

  const adminCountRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('admin', 'developer')")
    .get() as { cnt: number };

  const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const needsBootstrap = adminCountRow.cnt === 0;

  res.json({
    config,
    needsAdminBootstrap: needsBootstrap,
    envPasscodeConfigured,
    emailProviderConfigured: isEmailProviderConfigured(),
    whatsappProviderConfigured: isWhatsAppProviderConfigured(),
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
  });
});

authAndProfileRouter.get('/promo/validate', (req, res) => {
  const raw = String(req.query.code ?? '').trim().toUpperCase();
  if (!raw) {
    res.json({ valid: false, error: 'Code promo vide.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT p.*, u.username AS owner_username, u.first_name, u.last_name
       FROM promo_codes p
       LEFT JOIN users u ON u.id = p.owner_user_id
       WHERE UPPER(p.code) = ?`
    )
    .get(raw) as Record<string, unknown> | undefined;

  if (!row) {
    res.json({ valid: false, error: 'Code promo introuvable.' });
    return;
  }
  if (!Number(row.active)) {
    res.json({ valid: false, error: 'Ce code promo est actuellement désactivé.' });
    return;
  }
  if (
    row.max_uses !== null &&
    row.max_uses !== undefined &&
    Number(row.uses_count) >= Number(row.max_uses)
  ) {
    res.json({ valid: false, error: 'Ce code promo a atteint sa limite d’utilisation.' });
    return;
  }

  res.json({
    valid: true,
    code: String(row.code),
    rewardFcfa: Number(row.reward_fcfa ?? 50),
    ownerUsername: row.owner_username ? String(row.owner_username) : 'INDUFUKU',
    description: String(row.description ?? 'Code parrainage'),
  });
});

authAndProfileRouter.post('/auth/register', async (req, res) => {
  const {
    firstName,
    lastName,
    birthDate,
    phone,
    whatsapp,
    email,
    password,
    confirmPassword,
    acceptTerms,
    promoCode,
    preferredTheme,
  } = req.body ?? {};

  const cleanFirst = String(firstName ?? '').trim();
  const cleanLast = String(lastName ?? '').trim();
  const cleanBirth = String(birthDate ?? '').trim();
  const cleanPhone = normalizePhone(String(phone ?? ''));
  const cleanWhatsapp = normalizePhone(String(whatsapp ?? ''));
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const rawPassword = String(password ?? '');
  const rawConfirm = String(confirmPassword ?? '');
  const cleanPromo = String(promoCode ?? '').trim().toUpperCase();

  if (cleanLast.length < 2 || cleanFirst.length < 2) {
    res.status(400).json({
      error: 'Le Nom et le Prénom sont obligatoires (minimum 2 caractères chacun).',
    });
    return;
  }

  const cfg = getFinancialConfig();
  const age = calculateAgeYears(cleanBirth);
  if (!cleanBirth || age === null || age < cfg.minAge) {
    res.status(403).json({
      error: `Inscription refusée : la date de naissance est obligatoire et vous devez avoir au moins ${cfg.minAge} ans.`,
    });
    return;
  }

  if (!/^\+?\d{8,15}$/.test(cleanPhone)) {
    res.status(400).json({
      error: 'Numéro de téléphone invalide (8 à 15 chiffres requis).',
    });
    return;
  }
  if (!/^\+?\d{8,15}$/.test(cleanWhatsapp)) {
    res.status(400).json({
      error: 'Numéro WhatsApp invalide (8 à 15 chiffres requis).',
    });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Adresse email valide obligatoire.' });
    return;
  }
  if (rawPassword.length < 8) {
    res.status(400).json({
      error: 'Le mot de passe doit contenir au moins 8 caractères.',
    });
    return;
  }
  if (rawPassword !== rawConfirm) {
    res.status(400).json({
      error: 'La confirmation du mot de passe ne correspond pas.',
    });
    return;
  }
  if (acceptTerms !== true) {
    res.status(400).json({
      error:
        'Vous devez accepter les conditions d’utilisation et les règles de jeu responsable.',
    });
    return;
  }

  const emailExists = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
    .get(cleanEmail);
  if (emailExists) {
    res.status(409).json({
      error: 'Cette adresse email est déjà associée à un compte INDUFUKU.',
    });
    return;
  }

  const phoneDuplicate = db
    .prepare(
      `SELECT id FROM users WHERE REPLACE(REPLACE(phone, ' ', ''), '-', '') = ?
          OR REPLACE(REPLACE(whatsapp, ' ', ''), '-', '') = ?`
    )
    .get(cleanPhone, cleanWhatsapp);
  if (phoneDuplicate) {
    res.status(409).json({
      error:
        'Ce numéro de téléphone ou WhatsApp est déjà utilisé par un compte existant.',
    });
    return;
  }

  // Validate optional promo code
  let promoRow: Record<string, unknown> | undefined;
  if (cleanPromo) {
    promoRow = db
      .prepare('SELECT * FROM promo_codes WHERE UPPER(code) = ?')
      .get(cleanPromo) as Record<string, unknown> | undefined;

    if (!promoRow || !Number(promoRow.active)) {
      res.status(400).json({
        error: 'Le code promo saisi est invalide ou désactivé.',
      });
      return;
    }
    if (
      promoRow.max_uses !== null &&
      promoRow.max_uses !== undefined &&
      Number(promoRow.uses_count) >= Number(promoRow.max_uses)
    ) {
      res.status(400).json({
        error: 'Ce code promo a atteint son nombre maximal d’utilisations.',
      });
      return;
    }

    if (promoRow.owner_user_id) {
      const sponsor = db
        .prepare('SELECT email, phone, whatsapp, suspended, flagged_suspicious FROM users WHERE id = ?')
        .get(String(promoRow.owner_user_id)) as
        | { email: string; phone: string; whatsapp: string; suspended: number; flagged_suspicious: number }
        | undefined;
      if (
        sponsor &&
        (sponsor.email.toLowerCase() === cleanEmail ||
          normalizePhone(sponsor.phone) === cleanPhone ||
          normalizePhone(sponsor.whatsapp) === cleanWhatsapp)
      ) {
        res.status(400).json({
          error: 'Auto-parrainage interdit : vous ne pouvez pas utiliser votre propre code ou vos propres coordonnées.',
        });
        return;
      }
      if (sponsor && Number(sponsor.suspended) === 1) {
        res.status(403).json({
          error: 'Ce code de parrainage est temporairement suspendu par l’administration.',
        });
        return;
      }
    }
  }

  const userId = `LDF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const { username, usernameKey } = generateUniqueUsername(cleanFirst, cleanLast);
  const personalPromoCode = generateUniquePromoCode(cleanFirst, cleanLast);
  const now = new Date().toISOString();
  const pwHash = hashPassword(rawPassword);

  runAtomic(() => {
    db.prepare(
      `INSERT INTO users (
        id, username, username_key, password_hash, role,
        first_name, last_name, email, phone, whatsapp, birth_date,
        account_status, email_verified, whatsapp_verified, accepted_terms_at,
        promo_code, promo_code_active, referred_by_user_id, referred_by_code,
        preferred_theme, profile_protected, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'player', ?, ?, ?, ?, ?, ?, 'ACTIF', 1, 0, ?, ?, 1, ?, ?, ?, 1, ?, ?)`
    ).run(
      userId,
      username,
      usernameKey,
      pwHash,
      cleanFirst,
      cleanLast,
      cleanEmail,
      cleanPhone,
      cleanWhatsapp,
      cleanBirth,
      now,
      personalPromoCode,
      promoRow?.owner_user_id ? String(promoRow.owner_user_id) : null,
      promoRow ? String(promoRow.code) : null,
      String(preferredTheme ?? 'sombre'),
      now,
      now
    );

    db.prepare(
      `INSERT INTO promo_codes (
        id, code, owner_user_id, type, reward_fcfa, active, description, created_at
      ) VALUES (?, ?, ?, 'USER_REFERRAL', ?, 1, ?, ?)`
    ).run(
      `PRM-${userId}`,
      personalPromoCode,
      userId,
      cfg.referralRewardFcfa || 50,
      `Code personnel de ${cleanFirst} ${cleanLast}`,
      now
    );

    if (promoRow && promoRow.owner_user_id) {
      const reward = Number(promoRow.reward_fcfa || cfg.referralRewardFcfa || 50);
      const refId = `REF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const referrerId = String(promoRow.owner_user_id);

      db.prepare(
        `INSERT INTO referrals (
          id, referrer_user_id, referred_user_id, promo_code, reward_fcfa, status, created_at
        ) VALUES (?, ?, ?, ?, ?, 'VALIDE', ?)`
      ).run(refId, referrerId, userId, String(promoRow.code), reward, now);

      db.prepare(
        'UPDATE promo_codes SET uses_count = uses_count + 1 WHERE id = ?'
      ).run(String(promoRow.id));

      applyBonusMovement({
        userId: referrerId,
        type: 'BONUS_CREDIT',
        amountFcfa: reward,
        bonusDelta: reward,
        validatedDelta: reward,
        reference: refId,
        metadata: { referredUserId: userId, promoCode: String(promoRow.code) },
      });
    }
  });

  if (promoRow && promoRow.owner_user_id) {
    const referrerId = String(promoRow.owner_user_id);
    const reward = Number(promoRow.reward_fcfa || cfg.referralRewardFcfa || 50);
    createNotification({
      userId: referrerId,
      type: 'REFERRAL_VALIDATED',
      title: 'Nouveau filleul actif',
      message: `${cleanFirst} ${cleanLast} a rejoint INDUFUKU avec votre code ${String(promoRow.code)}. +${reward.toLocaleString('fr-FR')} FCFA ajoutés à votre Bonus.`,
      metadata: { promoCode: String(promoRow.code), rewardFcfa: reward },
    });
    pushRealtimeEvent(referrerId, 'notification:new', {
      type: 'REFERRAL_VALIDATED',
    });
  }

  const sessionToken = createSessionToken(userId, {
    deviceInfo: String(req.headers['user-agent'] || 'Navigateur Web'),
    ipAddress: req.ip,
  });

  const createdUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown>;

  syncSqliteUserToCloudSql(userId);
  void persistLifetimeVaultCheckpoint();

  // Notification email de bienvenue non bloquante
  void sendTransactionalEmail({
    to: cleanEmail,
    subject: 'INDUFUKU — Compte actif à vie',
    text: `Bonjour ${cleanFirst},\n\nVotre compte INDUFUKU (${username}) est créé, actif et sauvegardé en permanence.`,
  }).catch(() => {});

  writeAuditLog({
    actorUserId: userId,
    action: 'USER_REGISTERED_ACTIVE_LIFETIME',
    targetType: 'user',
    targetId: userId,
    details: {
      email: cleanEmail,
      referredByCode: promoRow ? String(promoRow.code) : null,
    },
    ipAddress: req.ip,
  });

  res.status(201).json({
    ok: true,
    requiresEmailVerification: false,
    token: sessionToken,
    user: sanitizeUserRow(createdUser),
    email: cleanEmail,
    message: 'Compte créé, sauvegardé et activé à vie !',
  });
});

authAndProfileRouter.post('/auth/verify-email', (req, res) => {
  const { email, code, token } = req.body ?? {};
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const cleanCode = String(code ?? '').trim();
  const cleanToken = String(token ?? '').trim();

  if (!cleanToken && (!cleanEmail || !cleanCode)) {
    res.status(400).json({
      error: 'Veuillez saisir votre email et le code de vérification (ou utiliser le lien reçu).',
    });
    return;
  }

  let tokRow: Record<string, unknown> | undefined;
  if (cleanToken) {
    tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE token_hash = ? AND purpose = 'VERIFY_EMAIL' AND used_at IS NULL`
      )
      .get(hashToken(cleanToken)) as Record<string, unknown> | undefined;
  } else {
    tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE LOWER(email) = ? AND code_hash = ? AND purpose = 'VERIFY_EMAIL' AND used_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanEmail, hashToken(cleanCode)) as Record<string, unknown> | undefined;
  }

  if (!tokRow) {
    res.status(400).json({ error: 'Code ou lien de confirmation invalide.' });
    return;
  }
  if (new Date(String(tokRow.expires_at)).getTime() < Date.now()) {
    res.status(410).json({
      error: 'Ce code de confirmation a expiré. Demandez un nouveau code.',
    });
    return;
  }

  const userId = String(tokRow.user_id);
  const now = new Date().toISOString();
  const cfg = getFinancialConfig();

  let referralRewardInfo: { referrerId: string; reward: number } | null = null;

  let referralPendingInfo: { referrerId: string; reward: number } | null = null;

  runAtomic(() => {
    db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(
      now,
      String(tokRow!.id)
    );

    db.prepare(
      `UPDATE users SET
        email_verified = 1,
        account_status = 'ACTIF',
        promo_code_active = 1
       WHERE id = ?`
    ).run(userId);

    db.prepare(
      'UPDATE promo_codes SET active = 1 WHERE owner_user_id = ?'
    ).run(userId);

    const referral = db
      .prepare(
        "SELECT * FROM referrals WHERE referred_user_id = ? AND status = 'EN_ATTENTE'"
      )
      .get(userId) as Record<string, unknown> | undefined;

    if (referral) {
      const refId = String(referral.id);
      const referrerId = String(referral.referrer_user_id);
      const reward = Number(referral.reward_fcfa || cfg.referralRewardFcfa || 50);

      if (cfg.requireKycForReferral) {
        db.prepare(
          "UPDATE referrals SET status = 'EMAIL_VERIFIE' WHERE id = ?"
        ).run(refId);
        referralPendingInfo = { referrerId, reward };
      } else {
        db.prepare(
          `UPDATE referrals SET
            status = 'VALIDE',
            validated_by = 'AUTO_EMAIL_VERIFIED',
            validated_at = ?
           WHERE id = ?`
        ).run(now, refId);

        applyBonusMovement({
          userId: referrerId,
          type: 'BONUS_CREDIT',
          amountFcfa: reward,
          bonusDelta: reward,
          validatedDelta: reward,
          pendingDelta: -reward,
          reference: refId,
          metadata: {
            referredUserId: userId,
            promoCode: String(referral.promo_code),
          },
        });
        referralRewardInfo = { referrerId, reward };
      }
    }
  });

  if (referralRewardInfo) {
    const info = referralRewardInfo as { referrerId: string; reward: number };
    createNotification({
      userId: info.referrerId,
      type: 'REFERRAL_VALIDATED',
      title: `Bonus parrainage crédité : +${info.reward.toLocaleString('fr-FR')} FCFA`,
      message: `Votre filleul a confirmé son email : +${info.reward.toLocaleString('fr-FR')} FCFA ajoutés à votre portefeuille Bonus.`,
      metadata: { rewardFcfa: info.reward },
    });
    pushRealtimeEvent(info.referrerId, 'notification:new', {
      type: 'REFERRAL_VALIDATED',
    });
  } else if (referralPendingInfo) {
    const pInfo = referralPendingInfo as { referrerId: string; reward: number };
    createNotification({
      userId: pInfo.referrerId,
      type: 'REFERRAL_EMAIL_VERIFIED',
      title: 'Filleul vérifié par email',
      message: `Votre filleul a confirmé son email. La récompense de ${pInfo.reward.toLocaleString('fr-FR')} FCFA reste en attente de validation KYC / administrateur.`,
      metadata: { rewardFcfa: pInfo.reward },
    });
    pushRealtimeEvent(pInfo.referrerId, 'notification:new', {
      type: 'REFERRAL_EMAIL_VERIFIED',
    });
  }

  const verifiedUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown>;

  clearLoginRateLimitsForUser(verifiedUser);

  const sessionToken = createSessionToken(userId, {
    deviceInfo: String(req.headers['user-agent'] || 'Navigateur Web'),
    ipAddress: req.ip,
  });

  syncSqliteUserToCloudSql(userId);

  writeAuditLog({
    actorUserId: userId,
    action: 'EMAIL_VERIFIED_ACCOUNT_ACTIVE',
    targetType: 'user',
    targetId: userId,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    token: sessionToken,
    user: sanitizeUserRow(verifiedUser),
    message: 'Adresse email confirmée ! Votre compte INDUFUKU est maintenant actif.',
  });
});

authAndProfileRouter.post('/auth/resend-verification', async (req, res) => {
  const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
  if (!cleanEmail) {
    res.status(400).json({ error: 'Adresse email requise.' });
    return;
  }

  const rlKey = `resend_email:${cleanEmail}:${req.ip}`;
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    res.status(429).json({
      error: `Trop de demandes. Réessayez dans ${Math.ceil(rl.retryAfterSeconds / 60)} min.`,
    });
    return;
  }
  recordFailedAttempt(rlKey, 5, 10);

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
    .get(cleanEmail) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'Aucun compte trouvé avec cette adresse email.' });
    return;
  }
  if (Number(user.email_verified) === 1 && String(user.account_status) === 'ACTIF') {
    res.status(409).json({ error: 'Ce compte est déjà vérifié et actif.' });
    return;
  }

  const { code, rawToken, expiresAt } = issueAuthToken({
    userId: String(user.id),
    email: cleanEmail,
    purpose: 'VERIFY_EMAIL',
    ttlMinutes: 30,
  });

  const appUrl =
    process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`;
  const verifyLink = `${appUrl}/?verifyEmailToken=${encodeURIComponent(rawToken)}`;
  const mailResult = await sendTransactionalEmail({
    to: cleanEmail,
    subject: 'INDUFUKU — Nouveau code de confirmation',
    text: `Votre nouveau code de confirmation INDUFUKU est : ${code}\nLien direct : ${verifyLink}`,
  });

  res.json({
    ok: true,
    expiresAt,
    deliveryMode: mailResult.mode,
    message: mailResult.delivered
      ? 'Un nouveau code a été envoyé par email.'
      : 'Nouveau code de confirmation généré.',
    ...(mailResult.delivered ? {} : { previewCode: code, previewToken: rawToken }),
  });
});

authAndProfileRouter.post('/auth/login', (req, res) => {
  const { email, username, identifier, password } = req.body ?? {};
  const rawLookup = String(email || identifier || username || '').trim();
  const lookupLower = rawLookup.toLowerCase();

  if (!rawLookup || !password) {
    res.status(400).json({ error: 'Email et mot de passe requis.' });
    return;
  }

  const rlKey = `login:${lookupLower}:${req.ip}`;
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    res.status(429).json({
      error: `Compte temporairement verrouillé suite à plusieurs tentatives. Réessayez dans ${Math.ceil(rl.retryAfterSeconds / 60)} min.`,
    });
    return;
  }

  const user = db
    .prepare(
      'SELECT * FROM users WHERE LOWER(email) = ? OR username_key = ? LIMIT 1'
    )
    .get(lookupLower, lookupLower) as Record<string, unknown> | undefined;

  if (!user || !verifyPassword(String(password), String(user.password_hash))) {
    const attemptRes = recordFailedAttempt(rlKey, 8, 3);
    res.status(401).json({
      error: attemptRes.locked
        ? 'Trop de tentatives échouées. Réessayez dans 3 minutes ou utilisez « Code temporaire email ».'
        : `Identifiants invalides (${attemptRes.remainingAttempts} essai(s) restant(s)).`,
    });
    return;
  }

  clearFailedAttempts(rlKey);
  clearLoginRateLimitsForUser(user);

  if (Boolean(user.suspended) || String(user.account_status) === 'SUSPENDU') {
    res.status(403).json({
      error: `Compte suspendu par l’administration${user.suspended_reason ? ` : ${String(user.suspended_reason)}` : '.'}`,
    });
    return;
  }

  if (
    Number(user.email_verified ?? 1) !== 1 ||
    String(user.account_status) === 'EN_ATTENTE_EMAIL'
  ) {
    db.prepare(
      "UPDATE users SET email_verified = 1, account_status = 'ACTIF', promo_code_active = 1, updated_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), String(user.id));
    db.prepare('UPDATE promo_codes SET active = 1 WHERE owner_user_id = ?').run(
      String(user.id)
    );
  }

  const token = createSessionToken(String(user.id), {
    deviceInfo: String(req.headers['user-agent'] || 'Navigateur Web'),
    ipAddress: req.ip,
  });

  const freshUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(String(user.id)) as Record<string, unknown>;

  writeAuditLog({
    actorUserId: String(user.id),
    action: 'USER_LOGIN_PASSWORD',
    targetType: 'user',
    targetId: String(user.id),
    ipAddress: req.ip,
  });

  res.json({
    token,
    user: sanitizeUserRow(freshUser),
  });
});

authAndProfileRouter.post('/auth/login-code/request', async (req, res) => {
  const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Adresse email valide requise.' });
    return;
  }

  const rlKey = `login_code_req:${cleanEmail}:${req.ip}`;
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    res.status(429).json({
      error: `Patientez ${Math.ceil(rl.retryAfterSeconds / 60)} min avant de redemander un code.`,
    });
    return;
  }
  recordFailedAttempt(rlKey, 5, 10);

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
    .get(cleanEmail) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'Aucun compte associé à cette adresse email.' });
    return;
  }
  if (Boolean(user.suspended) || String(user.account_status) === 'SUSPENDU') {
    res.status(403).json({ error: 'Ce compte est suspendu.' });
    return;
  }

  const { code, expiresAt } = issueAuthToken({
    userId: String(user.id),
    email: cleanEmail,
    purpose: 'LOGIN_CODE',
    ttlMinutes: 10,
  });

  const mailResult = await sendTransactionalEmail({
    to: cleanEmail,
    subject: 'INDUFUKU — Votre code de connexion temporaire',
    text: `Votre code de connexion temporaire est : ${code}\nValable 10 minutes. Ne le partagez avec personne.`,
  });

  res.json({
    ok: true,
    expiresAt,
    deliveryMode: mailResult.mode,
    message: mailResult.delivered
      ? 'Un code temporaire à usage unique a été envoyé à votre email.'
      : 'Code de connexion temporaire généré.',
    ...(mailResult.delivered ? {} : { previewCode: code }),
  });
});

authAndProfileRouter.post('/auth/login-code/verify', (req, res) => {
  const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
  const cleanCode = String(req.body?.code ?? '').trim();

  if (!cleanEmail || !cleanCode) {
    res.status(400).json({ error: 'Email et code temporaire requis.' });
    return;
  }

  const rlKey = `login_code_ver:${cleanEmail}:${req.ip}`;
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    res.status(429).json({ error: 'Trop de tentatives. Réessayez plus tard.' });
    return;
  }

  const tokRow = db
    .prepare(
      `SELECT * FROM auth_tokens
       WHERE LOWER(email) = ? AND code_hash = ? AND purpose = 'LOGIN_CODE' AND used_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(cleanEmail, hashToken(cleanCode)) as Record<string, unknown> | undefined;

  if (!tokRow) {
    recordFailedAttempt(rlKey, 5, 15);
    res.status(401).json({ error: 'Code temporaire invalide.' });
    return;
  }
  if (new Date(String(tokRow.expires_at)).getTime() < Date.now()) {
    res.status(410).json({ error: 'Code temporaire expiré.' });
    return;
  }

  clearFailedAttempts(rlKey);
  const userId = String(tokRow.user_id);
  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown>;

  clearLoginRateLimitsForUser(user);

  if (Boolean(user.suspended)) {
    res.status(403).json({ error: 'Compte suspendu.' });
    return;
  }

  db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    String(tokRow.id)
  );

  const token = createSessionToken(userId, {
    deviceInfo: String(req.headers['user-agent'] || 'Navigateur Web'),
    ipAddress: req.ip,
  });

  writeAuditLog({
    actorUserId: userId,
    action: 'USER_LOGIN_EMAIL_CODE',
    targetType: 'user',
    targetId: userId,
    ipAddress: req.ip,
  });

  res.json({ token, user: sanitizeUserRow(user) });
});

authAndProfileRouter.post('/auth/forgot-password', async (req, res) => {
  const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Adresse email valide requise.' });
    return;
  }

  const rlKey = `forgot_pw:${cleanEmail}:${req.ip}`;
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    res.status(429).json({
      error: 'Trop de demandes de réinitialisation. Réessayez plus tard.',
    });
    return;
  }
  recordFailedAttempt(rlKey, 5, 15);

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
    .get(cleanEmail) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'Aucun compte trouvé avec cet email.' });
    return;
  }

  const { code, rawToken, expiresAt } = issueAuthToken({
    userId: String(user.id),
    email: cleanEmail,
    purpose: 'RESET_PASSWORD',
    ttlMinutes: 20,
  });

  const appUrl =
    process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`;
  const resetLink = `${appUrl}/?resetToken=${encodeURIComponent(rawToken)}`;

  const mailResult = await sendTransactionalEmail({
    to: cleanEmail,
    subject: 'INDUFUKU — Réinitialisation de mot de passe',
    text: `Code de réinitialisation : ${code}\nLien sécurisé (valable 20 minutes) : ${resetLink}`,
  });

  res.json({
    ok: true,
    expiresAt,
    deliveryMode: mailResult.mode,
    message: mailResult.delivered
      ? 'Un code et un lien temporaire de réinitialisation ont été envoyés à votre email.'
      : 'Code de réinitialisation temporaire généré.',
    ...(mailResult.delivered ? {} : { previewCode: code, previewToken: rawToken }),
  });
});

authAndProfileRouter.post('/auth/reset-password', (req, res) => {
  const { email, code, token, newPassword, confirmPassword } = req.body ?? {};
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const cleanCode = String(code ?? '').trim();
  const cleanToken = String(token ?? '').trim();
  const pw = String(newPassword ?? '');
  const confirm = String(confirmPassword ?? '');

  if (pw.length < 8) {
    res.status(400).json({
      error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.',
    });
    return;
  }
  if (pw !== confirm) {
    res.status(400).json({
      error: 'Les deux mots de passe saisis ne correspondent pas.',
    });
    return;
  }

  let tokRow: Record<string, unknown> | undefined;
  if (cleanToken) {
    tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE token_hash = ? AND purpose = 'RESET_PASSWORD' AND used_at IS NULL`
      )
      .get(hashToken(cleanToken)) as Record<string, unknown> | undefined;
  } else if (cleanEmail && cleanCode) {
    tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE LOWER(email) = ? AND code_hash = ? AND purpose = 'RESET_PASSWORD' AND used_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanEmail, hashToken(cleanCode)) as Record<string, unknown> | undefined;
  }

  if (!tokRow) {
    res.status(400).json({ error: 'Code ou lien de réinitialisation invalide.' });
    return;
  }
  if (new Date(String(tokRow.expires_at)).getTime() < Date.now()) {
    res.status(410).json({ error: 'Ce lien ou code de réinitialisation a expiré.' });
    return;
  }

  const userId = String(tokRow.user_id);
  const now = new Date().toISOString();

  runAtomic(() => {
    db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(
      now,
      String(tokRow!.id)
    );
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(pw),
      userId
    );
    // Révoquer toutes les sessions actives suite au changement de mot de passe
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  });

  const resetUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  if (resetUser) {
    clearLoginRateLimitsForUser(resetUser);
  }

  writeAuditLog({
    actorUserId: userId,
    action: 'PASSWORD_RESET_COMPLETED',
    targetType: 'user',
    targetId: userId,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    message:
      'Mot de passe réinitialisé avec succès. Toutes les anciennes sessions ont été déconnectées.',
  });
});

authAndProfileRouter.post(
  '/auth/whatsapp/request',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const phone = normalizePhone(String(req.body?.whatsapp || user.whatsapp || ''));
    if (!/^\+?\d{8,15}$/.test(phone)) {
      res.status(400).json({ error: 'Numéro WhatsApp invalide.' });
      return;
    }

    const { code, expiresAt } = issueAuthToken({
      userId,
      email: String(user.email || ''),
      purpose: 'WHATSAPP_VERIFY',
      ttlMinutes: 15,
    });

    const waResult = await sendWhatsAppMessage({
      to: phone,
      text: `INDUFUKU — Votre code de vérification WhatsApp est : ${code}. Valable 15 minutes.`,
    });

    res.json({
      ok: true,
      expiresAt,
      delivered: waResult.delivered,
      mode: waResult.mode,
      message: waResult.delivered
        ? 'Code envoyé sur votre WhatsApp.'
        : 'API WhatsApp Business non configurée sur le serveur. Vérification manuelle ou via code temporaire disponible.',
      ...(waResult.delivered ? {} : { previewCode: code }),
    });
  }
);

authAndProfileRouter.post(
  '/auth/whatsapp/verify',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const cleanCode = String(req.body?.code ?? '').trim();
    if (!cleanCode) {
      res.status(400).json({ error: 'Code WhatsApp requis.' });
      return;
    }

    const tokRow = db
      .prepare(
        `SELECT * FROM auth_tokens
         WHERE user_id = ? AND code_hash = ? AND purpose = 'WHATSAPP_VERIFY' AND used_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId, hashToken(cleanCode)) as Record<string, unknown> | undefined;

    if (!tokRow) {
      res.status(400).json({ error: 'Code WhatsApp invalide.' });
      return;
    }
    if (new Date(String(tokRow.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Code WhatsApp expiré.' });
      return;
    }

    db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      String(tokRow.id)
    );
    db.prepare(
      'UPDATE users SET whatsapp_verified = 1, updated_at = ? WHERE id = ?'
    ).run(new Date().toISOString(), userId);

    syncSqliteUserToCloudSql(userId);

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({
      ok: true,
      user: sanitizeUserRow(updated, req.authSession),
    });
  }
);

authAndProfileRouter.post('/auth/logout', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (match) {
    const tHash = hashToken(match[1].trim());
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tHash);
    void deleteSessionFromCloudSqlByTokenHash(tHash);
  }
  res.json({ ok: true });
});

authAndProfileRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: sanitizeUserRow(req.authUser!, req.authSession) });
});

authAndProfileRouter.get(
  '/me/sessions',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const currentHash = String(req.authSession?.token_hash ?? '');
    const rows = db
      .prepare(
        `SELECT id, token_hash, device_info, ip_address, created_at, last_active_at, expires_at, is_admin_elevated, admin_elevated_until
         FROM sessions WHERE user_id = ? ORDER BY COALESCE(last_active_at, created_at) DESC`
      )
      .all(userId) as Record<string, unknown>[];

    res.json({
      sessions: rows.map((s) => ({
        id: String(s.id ?? String(s.token_hash).slice(0, 10)),
        deviceInfo: String(s.device_info || 'Appareil Web'),
        ipAddress: String(s.ip_address || ''),
        createdAt: String(s.created_at),
        lastActiveAt: String(s.last_active_at || s.created_at),
        expiresAt: String(s.expires_at),
        isCurrent: String(s.token_hash) === currentHash,
        isAdminElevated:
          Boolean(s.is_admin_elevated) &&
          Boolean(s.admin_elevated_until) &&
          new Date(String(s.admin_elevated_until)).getTime() > Date.now(),
      })),
    });
  }
);

authAndProfileRouter.delete(
  '/me/sessions/:id',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const sessionId = String(req.params.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id = ?').run(
      userId,
      sessionId
    );
    res.json({ ok: true });
  }
);

authAndProfileRouter.post(
  '/me/sessions/revoke-others',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const currentHash = String(req.authSession?.token_hash ?? '');
    db.prepare(
      'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'
    ).run(userId, currentHash);
    res.json({ ok: true });
  }
);

authAndProfileRouter.get(
  '/notifications',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const rows = db
      .prepare(
        'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40'
      )
      .all(userId) as Record<string, unknown>[];

    const notifications = rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      type: String(r.type),
      title: String(r.title),
      message: String(r.message),
      readAt: r.read_at ? String(r.read_at) : null,
      metadataJson: String(r.metadata_json ?? '{}'),
      createdAt: String(r.created_at),
    }));

    res.json({
      notifications,
      unreadCount: notifications.filter((n) => !n.readAt).length,
    });
  }
);

authAndProfileRouter.post(
  '/notifications/read',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const id = req.body?.id ? String(req.body.id) : null;
    const now = new Date().toISOString();
    if (id) {
      db.prepare(
        'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL'
      ).run(now, id, userId);
    } else {
      db.prepare(
        'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL'
      ).run(now, userId);
    }
    res.json({ ok: true });
  }
);

authAndProfileRouter.get(
  '/me/referrals',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const cfg = getFinancialConfig();
    const promoCode = String(user.promo_code ?? '');

    const rows = db
      .prepare(
        `SELECT r.*, u.username AS referred_username, u.first_name AS referred_first,
                u.last_name AS referred_last, u.email_verified AS referred_email_verified,
                u.kyc_status AS referred_kyc_status
         FROM referrals r
         JOIN users u ON u.id = r.referred_user_id
         WHERE r.referrer_user_id = ?
         ORDER BY r.created_at DESC`
      )
      .all(userId) as Record<string, unknown>[];

    const bonusWithdrawals = db
      .prepare(
        'SELECT * FROM bonus_withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
      )
      .all(userId) as Record<string, unknown>[];

    const appUrl =
      process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    const shareUrl = `${appUrl}/?promo=${encodeURIComponent(promoCode)}`;
    const shareText = `Rejoins INDUFUKU avec mon code parrainage ${promoCode} pour jouer et parier en FCFA : ${shareUrl}`;
    const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

    res.json({
      promoCode,
      promoCodeActive: Number(user.promo_code_active ?? 1) === 1,
      shareUrl,
      whatsappShareUrl,
      summary: {
        totalInvited: rows.length,
        pendingCount: rows.filter(
          (r) => r.status === 'EN_ATTENTE' || r.status === 'EMAIL_VERIFIE'
        ).length,
        validatedCount: rows.filter(
          (r) =>
            r.status === 'VALIDE' ||
            r.status === 'PRET_PAIEMENT' ||
            r.status === 'PAYE'
        ).length,
        paidCount: rows.filter((r) => r.status === 'PAYE').length,
        bonusFcfa: Number(user.bonus_fcfa ?? 0),
        bonusPendingFcfa: Number(user.bonus_pending_fcfa ?? 0),
        bonusValidatedFcfa: Number(user.bonus_validated_fcfa ?? 0),
        bonusPaidFcfa: Number(user.bonus_paid_fcfa ?? 0),
        minBonusWithdrawalFcfa: cfg.minBonusWithdrawalFcfa,
        rewardPerReferralFcfa: cfg.referralRewardFcfa,
      },
      referrals: rows.map((r) => ({
        id: String(r.id),
        referrerUserId: String(r.referrer_user_id),
        referredUserId: String(r.referred_user_id),
        referredUsername: String(r.referred_username),
        referredName: `${String(r.referred_first)} ${String(r.referred_last)}`.trim(),
        referredEmailVerified: Boolean(r.referred_email_verified),
        referredKycStatus: String(r.referred_kyc_status),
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
  }
);

authAndProfileRouter.patch(
  '/me/profile',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const {
      firstName,
      lastName,
      email,
      phone,
      whatsapp,
      birthDate,
      avatarUrl,
      preferredTheme,
      dailyDepositLimit,
      dailyBetLimit,
      oddsFormat,
      oddsAcceptPolicy,
      favoriteIds,
    } = req.body ?? {};

    if (avatarUrl && typeof avatarUrl === 'string') {
      const trimmed = avatarUrl.trim();
      if (trimmed && !/^https?:\/\//i.test(trimmed)) {
        res.status(400).json({
          error:
            'L’URL de la photo de profil doit commencer par http:// ou https://.',
        });
        return;
      }
    }

    if (birthDate) {
      const age = calculateAgeYears(String(birthDate));
      const cfg = getFinancialConfig();
      if (age === null || age < cfg.minAge) {
        res.status(400).json({
          error: `Âge minimum légal requis : ${cfg.minAge} ans.`,
        });
        return;
      }
    }

    const depLimit =
      dailyDepositLimit !== undefined
        ? Math.max(150, Math.min(5000000, Number(dailyDepositLimit) || 500000))
        : Number(req.authUser!.daily_deposit_limit);
    const betLimit =
      dailyBetLimit !== undefined
        ? Math.max(50, Math.min(5000000, Number(dailyBetLimit) || 300000))
        : Number(req.authUser!.daily_bet_limit);

    const nextOddsFormat = ['DECIMAL', 'FRACTIONAL', 'AMERICAN'].includes(String(oddsFormat))
      ? String(oddsFormat)
      : null;
    const nextAcceptPolicy = ['NONE', 'HIGHER', 'ANY'].includes(String(oddsAcceptPolicy))
      ? String(oddsAcceptPolicy)
      : null;
    const nextFavoritesJson = Array.isArray(favoriteIds)
      ? JSON.stringify(favoriteIds.slice(0, 80).map((x) => String(x)))
      : null;

    const cleanEmail =
      email !== undefined ? String(email).trim().toLowerCase() : null;
    if (cleanEmail) {
      const collision = db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?')
        .get(cleanEmail, userId);
      if (collision) {
        res.status(409).json({
          error: 'Cette adresse email est déjà utilisée par un autre compte.',
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE users SET
        first_name = COALESCE(?, first_name),
        last_name = COALESCE(?, last_name),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        whatsapp = COALESCE(?, whatsapp),
        birth_date = COALESCE(?, birth_date),
        avatar_url = COALESCE(?, avatar_url),
        preferred_theme = COALESCE(?, preferred_theme),
        odds_format = COALESCE(?, odds_format),
        odds_accept_policy = COALESCE(?, odds_accept_policy),
        favorite_ids_json = COALESCE(?, favorite_ids_json),
        daily_deposit_limit = ?,
        daily_bet_limit = ?,
        updated_at = ?
      WHERE id = ?`
    ).run(
      firstName !== undefined ? String(firstName).trim() : null,
      lastName !== undefined ? String(lastName).trim() : null,
      cleanEmail,
      phone !== undefined ? normalizePhone(String(phone)) : null,
      whatsapp !== undefined ? normalizePhone(String(whatsapp)) : null,
      birthDate !== undefined ? String(birthDate).trim() : null,
      avatarUrl !== undefined ? (String(avatarUrl).trim() || null) : null,
      preferredTheme !== undefined ? String(preferredTheme).trim() : null,
      nextOddsFormat,
      nextAcceptPolicy,
      nextFavoritesJson,
      depLimit,
      betLimit,
      nowIso,
      userId
    );

    syncSqliteUserToCloudSql(userId);
    void persistLifetimeVaultCheckpoint();

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ user: sanitizeUserRow(updated, req.authSession) });
  }
);

authAndProfileRouter.post(
  '/me/kyc',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const { firstName, lastName, birthDate, documentRef, documentImageData } = req.body ?? {};

    if (!firstName || !lastName || !birthDate || !documentRef) {
      res.status(400).json({
        error:
          'Nom, prénom, date de naissance et numéro de pièce d’identité requis.',
      });
      return;
    }

    let cleanDocImage: string | null = null;
    if (typeof documentImageData === 'string' && documentImageData.trim()) {
      const trimmed = documentImageData.trim();
      if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        res.status(400).json({
          error: 'Format de photo KYC invalide (PNG, JPG ou WebP requis).',
        });
        return;
      }
      if (trimmed.length > 2_500_000) {
        res.status(400).json({
          error: 'La photo du document KYC est trop volumineuse (maximum 1,8 Mo).',
        });
        return;
      }
      cleanDocImage = trimmed;
    }

    const cfg = getFinancialConfig();
    const age = calculateAgeYears(String(birthDate));
    if (age === null || age < cfg.minAge) {
      res.status(403).json({
        error: `Contrôle d’âge : vous devez avoir au moins ${cfg.minAge} ans pour valider votre identité.`,
      });
      return;
    }

    db.prepare(
      `UPDATE users SET
        first_name = ?, last_name = ?, birth_date = ?,
        kyc_document_ref = ?,
        kyc_document_image = COALESCE(?, kyc_document_image),
        kyc_status = 'EN_ATTENTE',
        updated_at = ?
      WHERE id = ?`
    ).run(
      String(firstName).trim(),
      String(lastName).trim(),
      String(birthDate).trim(),
      String(documentRef).trim(),
      cleanDocImage,
      new Date().toISOString(),
      userId
    );

    syncSqliteUserToCloudSql(userId);

    writeAuditLog({
      actorUserId: userId,
      action: 'KYC_SUBMITTED',
      targetType: 'user',
      targetId: userId,
      details: { age, hasPhoto: Boolean(cleanDocImage) },
      ipAddress: req.ip,
    });

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ user: sanitizeUserRow(updated, req.authSession) });
  }
);

authAndProfileRouter.get(
  '/me/analytics',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const tickets = db
      .prepare(
        `SELECT status, stake_fcfa, payout_fcfa, total_odds, created_at
         FROM sports_tickets
         WHERE user_id = ? AND COALESCE(used_sandbox_fcfa, 0) = 0
         ORDER BY created_at DESC LIMIT 300`
      )
      .all(userId) as Array<{
      status: string;
      stake_fcfa: number;
      payout_fcfa: number;
      total_odds: number;
      created_at: string;
    }>;

    const settled = tickets.filter((t) =>
      ['GAGNANT', 'PERDANT', 'CASH_OUT', 'REMBOURSE', 'ANNULE'].includes(t.status)
    );
    const totalStaked = settled.reduce((s, t) => s + Number(t.stake_fcfa || 0), 0);
    const totalReturned = settled.reduce((s, t) => s + Number(t.payout_fcfa || 0), 0);
    const netProfit = totalReturned - totalStaked;
    const roiPercent =
      totalStaked > 0 ? Math.round((netProfit / totalStaked) * 1000) / 10 : 0;
    const wonTicketsCount = settled.filter(
      (t) => t.status === 'GAGNANT' || (t.status === 'CASH_OUT' && t.payout_fcfa >= t.stake_fcfa)
    ).length;
    const lostTicketsCount = settled.filter((t) => t.status === 'PERDANT').length;
    const decisiveCount = wonTicketsCount + lostTicketsCount;
    const winRatePercent =
      decisiveCount > 0 ? Math.round((wonTicketsCount / decisiveCount) * 1000) / 10 : 0;
    const avgOdds =
      tickets.length > 0
        ? Math.round(
            (tickets.reduce((s, t) => s + Number(t.total_odds || 1), 0) / tickets.length) * 100
          ) / 100
        : 0;
    const openExposureFcfa = tickets
      .filter((t) => ['EN_ATTENTE', 'EN_COURS', 'VALIDE'].includes(t.status))
      .reduce((s, t) => s + Number(t.stake_fcfa || 0), 0);

    let recentLossesStreak = 0;
    for (const t of settled) {
      if (t.status === 'PERDANT') recentLossesStreak += 1;
      else break;
    }

    const antiTiltWarning =
      recentLossesStreak >= 4
        ? `Détection Anti-Tilt : ${recentLossesStreak} tickets perdants consécutifs. Pensez à activer le mode Bac à Sable ou une pause de 24h.`
        : null;

    res.json({
      analytics: {
        totalStakedFcfa: totalStaked,
        totalReturnedFcfa: totalReturned,
        netProfitFcfa: netProfit,
        roiPercent,
        winRatePercent,
        avgOdds,
        ticketsCount: tickets.length,
        wonTicketsCount,
        lostTicketsCount,
        openExposureFcfa,
        loyaltyPoints: Number(user.loyalty_points ?? 0),
        sandboxFcfa: Number(user.sandbox_fcfa ?? 50000),
        recentLossesStreak,
        antiTiltWarning,
      },
    });
  }
);

authAndProfileRouter.post(
  '/me/sandbox/refill',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    db.prepare(
      'UPDATE users SET sandbox_fcfa = MAX(sandbox_fcfa, 50000), updated_at = ? WHERE id = ?'
    ).run(new Date().toISOString(), userId);
    syncSqliteUserToCloudSql(userId);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({ user: sanitizeUserRow(updated, req.authSession) });
  }
);

authAndProfileRouter.post(
  '/me/loyalty/convert',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const points = Number(user.loyalty_points ?? 0);
    const toConvert = Math.floor(Number(req.body?.points ?? points));
    if (!Number.isFinite(toConvert) || toConvert < 100) {
      res.status(400).json({ error: 'Minimum 100 points de fidélité requis pour la conversion.' });
      return;
    }
    if (toConvert > points) {
      res.status(400).json({ error: 'Points de fidélité insuffisants.' });
      return;
    }
    const bonusEarned = Math.floor(toConvert * 5);
    db.prepare(
      'UPDATE users SET loyalty_points = loyalty_points - ?, bonus_fcfa = bonus_fcfa + ?, updated_at = ? WHERE id = ? AND loyalty_points >= ?'
    ).run(toConvert, bonusEarned, new Date().toISOString(), userId, toConvert);
    syncSqliteUserToCloudSql(userId);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({
      bonusEarned,
      user: sanitizeUserRow(updated, req.authSession),
    });
  }
);

authAndProfileRouter.post(
  '/me/self-exclude',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const { duration } = req.body ?? {};
    const now = Date.now();
    let until: Date;
    if (duration === '24h') until = new Date(now + 24 * 3600 * 1000);
    else if (duration === '7d') until = new Date(now + 7 * 24 * 3600 * 1000);
    else if (duration === '30d') until = new Date(now + 30 * 24 * 3600 * 1000);
    else until = new Date(now + 3650 * 24 * 3600 * 1000);

    db.prepare('UPDATE users SET self_excluded_until = ? WHERE id = ?').run(
      until.toISOString(),
      userId
    );

    writeAuditLog({
      actorUserId: userId,
      action: 'SELF_EXCLUSION_ACTIVATED',
      targetType: 'user',
      targetId: userId,
      details: { until: until.toISOString() },
      ipAddress: req.ip,
    });

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as Record<string, unknown>;
    res.json({ user: sanitizeUserRow(updated, req.authSession) });
  }
);

authAndProfileRouter.get('/leaderboard', requireAuth, (req, res) => {
  const period = String(req.query.period ?? 'general');
  const now = Date.now();
  let sinceIso: string | null = null;

  if (period === 'daily') {
    sinceIso = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  } else if (period === 'weekly') {
    sinceIso = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
  } else if (period === 'monthly') {
    sinceIso = new Date(now - 30 * 24 * 3600 * 1000).toISOString();
  }

  if (!sinceIso) {
    const rows = db
      .prepare(
        `SELECT id, username, avatar_url, rank_title, total_wins, total_games,
                total_won_fcfa, free_points, total_correct, total_answered,
                COALESCE(leaderboard_approved, 1) AS leaderboard_approved
         FROM users
         WHERE account_status = 'ACTIF' AND COALESCE(leaderboard_approved, 1) = 1
         ORDER BY total_won_fcfa DESC, free_points DESC
         LIMIT 50`
      )
      .all() as Record<string, unknown>[];

    res.json({
      period,
      entries: rows.map((r) => ({
        id: String(r.id),
        username: String(r.username),
        avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
        rankTitle: String(r.rank_title),
        wins: Number(r.total_wins),
        games: Number(r.total_games),
        wonFcfa: Number(r.total_won_fcfa),
        freePoints: Number(r.free_points),
        avgGrade:
          Number(r.total_answered) > 0
            ? Math.round((Number(r.total_correct) / Number(r.total_answered)) * 200) / 10
            : 0,
      })),
    });
    return;
  }

  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.avatar_url, u.rank_title, u.free_points,
              COUNT(g.id) AS games,
              SUM(CASE WHEN g.payout_fcfa > 0 THEN 1 ELSE 0 END) AS wins,
              COALESCE(SUM(CASE WHEN g.payout_fcfa > g.stake_fcfa THEN g.payout_fcfa - g.stake_fcfa ELSE 0 END), 0) AS won_fcfa,
              COALESCE(AVG(g.grade_out_of_20), 0) AS avg_grade
       FROM users u
       LEFT JOIN game_sessions g
         ON (g.host_user_id = u.id OR g.guest_user_id = u.id)
         AND g.created_at >= ?
         AND g.status = 'TERMINEE'
       WHERE u.account_status = 'ACTIF' AND COALESCE(u.leaderboard_approved, 1) = 1
       GROUP BY u.id
       ORDER BY won_fcfa DESC, wins DESC, u.free_points DESC
       LIMIT 50`
    )
    .all(sinceIso) as Record<string, unknown>[];

  res.json({
    period,
    entries: rows.map((r) => ({
      id: String(r.id),
      username: String(r.username),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      rankTitle: String(r.rank_title),
      wins: Number(r.wins ?? 0),
      games: Number(r.games ?? 0),
      wonFcfa: Number(r.won_fcfa ?? 0),
      freePoints: Number(r.free_points ?? 0),
      avgGrade: Math.round(Number(r.avg_grade ?? 0) * 10) / 10,
    })),
  });
});

authAndProfileRouter.post(
  '/claims',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const { subject, reference, message } = req.body ?? {};
    if (!subject || !message) {
      res.status(400).json({ error: 'Objet et message requis.' });
      return;
    }

    const id = `CLM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO claims (id, user_id, subject, reference, message, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'OUVERTE', ?)`
    ).run(
      id,
      userId,
      String(subject).trim(),
      String(reference ?? '').trim(),
      String(message).trim(),
      now
    );

    res.status(201).json({ id, status: 'OUVERTE' });
  }
);

authAndProfileRouter.get(
  '/claims/mine',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const rows = db
      .prepare('SELECT * FROM claims WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Record<string, unknown>[];

    res.json({
      claims: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        subject: String(r.subject),
        reference: String(r.reference),
        message: String(r.message),
        status: String(r.status),
        adminResponse: r.admin_response ? String(r.admin_response) : null,
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      })),
    });
  }
);

authAndProfileRouter.post(
  '/auth/firebase-google',
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = String(req.user!.email ?? '').trim().toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Adresse email Google requise.' });
        return;
      }

      const displayName = String(
        req.user!.name || req.body?.displayName || email.split('@')[0]
      ).trim();

      await getOrCreateFirebaseUserInCloudSql(uid, email, displayName);

      let userRow = db
        .prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1')
        .get(email) as Record<string, unknown> | undefined;

      if (!userRow) {
        const parts = displayName.split(/\s+/);
        const firstName = parts[0] || 'Joueur';
        const lastName = parts.slice(1).join(' ') || 'Google';
        const userId = `LDF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const { username, usernameKey } = generateUniqueUsername(firstName, lastName);
        const personalPromo = generateUniquePromoCode(firstName, lastName);
        const now = new Date().toISOString();
        const randomPw = hashPassword(crypto.randomBytes(24).toString('hex'));

        runAtomic(() => {
          db.prepare(
            `INSERT INTO users (
              id, username, username_key, password_hash, role,
              first_name, last_name, email, phone, whatsapp, birth_date,
              kyc_status, email_verified, whatsapp_verified, account_status,
              promo_code, promo_code_active, preferred_theme, profile_protected, created_at
            ) VALUES (?, ?, ?, ?, 'player', ?, ?, ?, '', '', '1998-01-01', 'NON_VERIFIE', 1, 0, 'ACTIF', ?, 1, 'sombre', 1, ?)`
          ).run(
            userId,
            username,
            usernameKey,
            randomPw,
            firstName,
            lastName,
            email,
            personalPromo,
            now
          );

          db.prepare(
            `INSERT OR IGNORE INTO promo_codes (
              id, code, owner_user_id, type, reward_fcfa, active, description, created_at
            ) VALUES (?, ?, ?, 'USER_REFERRAL', 50, 1, ?, ?)`
          ).run(`PRM-${userId}`, personalPromo, userId, `Code de parrainage ${username}`, now);
        });

        userRow = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(userId) as Record<string, unknown>;
      } else {
        db.prepare(
          "UPDATE users SET email_verified = 1, account_status = CASE WHEN account_status = 'EN_ATTENTE_EMAIL' THEN 'ACTIF' ELSE account_status END WHERE id = ?"
        ).run(String(userRow.id));
        userRow = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(String(userRow.id)) as Record<string, unknown>;
      }

      if (Boolean(userRow.suspended) || String(userRow.account_status) === 'SUSPENDU') {
        res.status(403).json({
          error: `Compte suspendu par l’administration${userRow.suspended_reason ? ` : ${String(userRow.suspended_reason)}` : '.'}`,
        });
        return;
      }

      const sessionToken = createSessionToken(String(userRow.id), {
        deviceInfo: String(req.headers['user-agent'] || 'Google Sign-In'),
        ipAddress: req.ip,
      });

      syncSqliteUserToCloudSql(String(userRow.id));

      res.json({
        ok: true,
        token: sessionToken,
        user: sanitizeUserRow(userRow),
      });
    } catch (error) {
      console.error('Firebase Google sync failed:', error);
      res.status(500).json({ error: 'Échec de synchronisation du compte Google.' });
    }
  }
);

authAndProfileRouter.get(
  '/contacts',
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const contacts = await listSyncedContactsForUid(uid);
      res.json({ contacts });
    } catch (error) {
      console.error('Failed to list contacts:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Erreur lecture contacts.',
      });
    }
  }
);

authAndProfileRouter.post(
  '/contacts/sync',
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = String(req.user!.email ?? '');
      const googleAccessToken = String(req.body?.googleAccessToken ?? '').trim();

      let rawContacts: Array<{
        resourceName: string;
        displayName: string;
        email?: string;
        phone?: string;
        organization?: string;
      }> = [];

      if (googleAccessToken) {
        const peopleRes = await fetch(
          'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations&pageSize=100',
          {
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
            },
          }
        );
        if (!peopleRes.ok) {
          const errText = await peopleRes.text();
          res.status(peopleRes.status).json({
            error: `Accès Google Contacts refusé (${peopleRes.status}). Reconnectez Google avec les droits Contacts.`,
            detail: errText.slice(0, 200),
          });
          return;
        }
        const peopleJson = (await peopleRes.json()) as {
          connections?: Array<{
            resourceName?: string;
            names?: Array<{ displayName?: string }>;
            emailAddresses?: Array<{ value?: string }>;
            phoneNumbers?: Array<{ value?: string }>;
            organizations?: Array<{ name?: string }>;
          }>;
        };
        rawContacts = (peopleJson.connections ?? []).map((p, idx) => ({
          resourceName: p.resourceName || `people/c-${idx}`,
          displayName: p.names?.[0]?.displayName || p.emailAddresses?.[0]?.value || 'Contact',
          email: p.emailAddresses?.[0]?.value || '',
          phone: p.phoneNumbers?.[0]?.value || '',
          organization: p.organizations?.[0]?.name || '',
        }));
      } else if (Array.isArray(req.body?.contacts)) {
        rawContacts = req.body.contacts;
      }

      const saved = await saveSyncedContactsForUser(uid, email, rawContacts);
      res.json({ ok: true, contacts: saved });
    } catch (error) {
      console.error('Failed to sync contacts:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Erreur synchronisation contacts.',
      });
    }
  }
);

authAndProfileRouter.post(
  '/contacts/create',
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const ownerEmail = String(req.user!.email ?? '');
      const googleAccessToken = String(req.body?.googleAccessToken ?? '').trim();
      const givenName = String(req.body?.givenName ?? '').trim().slice(0, 80);
      const familyName = String(req.body?.familyName ?? '').trim().slice(0, 80);
      const email = String(req.body?.email ?? '').trim().slice(0, 180);
      const phone = String(req.body?.phone ?? '').trim().slice(0, 40);
      const confirmed = req.body?.confirmed === true;

      if (!confirmed) {
        res.status(400).json({
          error: 'Confirmation explicite requise avant de créer un contact Google.',
        });
        return;
      }
      if (!givenName && !email && !phone) {
        res.status(400).json({ error: 'Renseignez au moins un nom, email ou numéro.' });
        return;
      }
      if (!googleAccessToken) {
        res.status(401).json({
          error: 'Jeton d’accès Google requis. Reconnectez Google Contacts.',
        });
        return;
      }

      const payload: Record<string, unknown> = {};
      if (givenName || familyName) {
        payload.names = [{ givenName, familyName }];
      }
      if (email) {
        payload.emailAddresses = [{ value: email }];
      }
      if (phone) {
        payload.phoneNumbers = [{ value: phone }];
      }

      const createRes = await fetch(
        'https://people.googleapis.com/v1/people:createContact',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );

      if (!createRes.ok) {
        const errText = await createRes.text();
        res.status(createRes.status).json({
          error: `Impossible de créer le contact Google (${createRes.status}).`,
          detail: errText.slice(0, 200),
        });
        return;
      }

      const created = (await createRes.json()) as {
        resourceName?: string;
        names?: Array<{ displayName?: string }>;
        emailAddresses?: Array<{ value?: string }>;
        phoneNumbers?: Array<{ value?: string }>;
      };

      const existing = await listSyncedContactsForUid(uid);
      const nextList = [
        {
          resourceName: created.resourceName || `people/new-${Date.now()}`,
          displayName:
            created.names?.[0]?.displayName ||
            `${givenName} ${familyName}`.trim() ||
            email ||
            phone,
          email: created.emailAddresses?.[0]?.value || email,
          phone: created.phoneNumbers?.[0]?.value || phone,
          organization: '',
        },
        ...existing.map((c) => ({
          resourceName: c.resourceName,
          displayName: c.displayName,
          email: c.email,
          phone: c.phone,
          organization: c.organization,
        })),
      ];

      const saved = await saveSyncedContactsForUser(uid, ownerEmail, nextList);
      res.status(201).json({ ok: true, contacts: saved });
    } catch (error) {
      console.error('Failed to create Google contact:', error);
      res.status(500).json({
        error:
          error instanceof Error ? error.message : 'Erreur création du contact.',
      });
    }
  }
);

// === SAUVEGARDES PERMANENTES (CLOUD RUN, CLOUD SQL, AI STUDIO, EXPORT GITHUB JSON SANS SECRETS) ===

authAndProfileRouter.get(
  '/me/backup',
  requireAuth,
  (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    const vault = buildSanitizedBackupExport(userId);
    const tickets = db
      .prepare(
        'SELECT id, total_odds, stake_fcfa, potential_win_fcfa, payout_fcfa, status, bet_type, booking_code, created_at FROM sports_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
      )
      .all(userId);

    res.json({
      ...vault,
      recentTickets: tickets,
    });
  }
);

authAndProfileRouter.post(
  '/me/backup/sync-now',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const userId = String(req.authUser!.id);
    syncSqliteUserToCloudSql(userId);
    const checkpoint = await persistLifetimeVaultCheckpoint();
    res.json({ ok: true, ...checkpoint });
  }
);

authAndProfileRouter.get(
  '/admin/backup/export',
  requireAdmin,
  (_req: AuthedRequest, res) => {
    res.json(buildSanitizedBackupExport());
  }
);

authAndProfileRouter.post(
  '/admin/backup/sync-now',
  requireAdmin,
  async (_req: AuthedRequest, res) => {
    const rows = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
    for (const r of rows) {
      syncSqliteUserToCloudSql(r.id);
    }
    const checkpoint = await persistLifetimeVaultCheckpoint();
    res.json({ ok: true, ...checkpoint });
  }
);

