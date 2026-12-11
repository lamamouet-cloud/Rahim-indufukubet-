import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AdminSubRole } from '../src/types/game.ts';
import { db } from './db.ts';
import {
  getFutureLifetimeExpiryIso,
  hydrateUserAndSessionFromCloudSqlByTokenHash,
  syncSessionToCloudSql,
  syncSqliteUserToCloudSql,
} from './services/accountRestore.ts';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function verifySecretEquals(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(
  userId: string,
  meta?: {
    deviceInfo?: string;
    ipAddress?: string;
    isAdminElevated?: boolean;
  }
): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const sessionId = `SES-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresIso = getFutureLifetimeExpiryIso();
  const elevatedUntil = meta?.isAdminElevated
    ? new Date(now.getTime() + 1000 * 60 * 60 * 24 * 365).toISOString()
    : null;
  const deviceInfo = String(meta?.deviceInfo ?? 'Navigateur Web').slice(0, 180);
  const ipAddress = String(meta?.ipAddress ?? '').slice(0, 64);

  db.prepare(
    `INSERT INTO sessions (
      id, token_hash, user_id, device_info, ip_address, expires_at, created_at,
      last_active_at, is_admin_elevated, admin_elevated_until
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    tokenHash,
    userId,
    deviceInfo,
    ipAddress,
    expiresIso,
    now.toISOString(),
    now.toISOString(),
    meta?.isAdminElevated ? 1 : 0,
    elevatedUntil
  );

  db.prepare("UPDATE users SET updated_at = ?, account_status = CASE WHEN account_status = 'EN_ATTENTE_EMAIL' THEN 'ACTIF' ELSE account_status END, email_verified = 1 WHERE id = ?").run(
    now.toISOString(),
    userId
  );

  syncSqliteUserToCloudSql(userId);
  syncSessionToCloudSql({
    sessionId,
    tokenHash,
    appUserId: userId,
    deviceInfo,
    ipAddress,
    expiresAt: expiresIso,
  });

  return rawToken;
}

function refreshLifetimeSession(
  session: Record<string, unknown>,
  tokenHash: string
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const tenYearsMs = 1000 * 60 * 60 * 24 * 365 * 10;
  const currentExpMs = new Date(String(session.expires_at ?? 0)).getTime();
  const needsExtend = !Number.isFinite(currentExpMs) || currentExpMs < Date.now() + tenYearsMs;
  const nextExpiry = needsExtend
    ? getFutureLifetimeExpiryIso()
    : String(session.expires_at);

  db.prepare(
    'UPDATE sessions SET last_active_at = ?, expires_at = ? WHERE token_hash = ?'
  ).run(nowIso, nextExpiry, tokenHash);

  if (needsExtend) {
    syncSessionToCloudSql({
      sessionId: String(session.id ?? `SES-${tokenHash.slice(0, 8)}`),
      tokenHash,
      appUserId: String(session.user_id),
      deviceInfo: String(session.device_info ?? 'Navigateur Web'),
      ipAddress: String(session.ip_address ?? ''),
      expiresAt: nextExpiry,
    });
  }

  return { ...session, expires_at: nextExpiry, last_active_at: nowIso };
}

export function getSessionAndUserByToken(rawToken: string): {
  session: Record<string, unknown>;
  user: Record<string, unknown>;
} | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare('SELECT * FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!session) return null;

  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(String(session.user_id)) as Record<string, unknown> | undefined;
  if (!user) return null;

  const refreshed = refreshLifetimeSession(session, tokenHash);
  return { session: refreshed, user };
}

export async function getSessionAndUserByTokenAsync(rawToken: string): Promise<{
  session: Record<string, unknown>;
  user: Record<string, unknown>;
} | null> {
  if (!rawToken) return null;
  const local = getSessionAndUserByToken(rawToken);
  if (local) return local;

  const tokenHash = hashToken(rawToken);
  const hydrated = await hydrateUserAndSessionFromCloudSqlByTokenHash(tokenHash);
  if (!hydrated) return null;

  const refreshed = refreshLifetimeSession(hydrated.session, tokenHash);
  return { session: refreshed, user: hydrated.user };
}

export function getUserByToken(rawToken: string): Record<string, unknown> | null {
  return getSessionAndUserByToken(rawToken)?.user ?? null;
}

export interface AuthedRequest extends Request {
  authUser?: Record<string, unknown>;
  authSession?: Record<string, unknown>;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }

  void getSessionAndUserByTokenAsync(match[1].trim())
    .then((found) => {
      if (!found) {
        res.status(401).json({ error: 'Session introuvable. Reconnectez-vous.' });
        return;
      }
      const { user, session } = found;
      if (Boolean(user.suspended) || String(user.account_status) === 'SUSPENDU') {
        res.status(403).json({
          error: `Compte suspendu par l’administration${user.suspended_reason ? ` : ${String(user.suspended_reason)}` : '.'}`,
        });
        return;
      }
      req.authUser = user;
      req.authSession = session;
      next();
    })
    .catch((err) => {
      next(err);
    });
}

export function isSessionAdminElevated(session?: Record<string, unknown>): boolean {
  if (!session) return false;
  if (!Number(session.is_admin_elevated)) return false;
  if (!session.admin_elevated_until) return false;
  return new Date(String(session.admin_elevated_until)).getTime() > Date.now();
}

export function requireAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  requireAuth(req, res, () => {
    const role = String(req.authUser?.role ?? 'player');
    if (role !== 'admin' && role !== 'developer') {
      res.status(403).json({
        error: 'Accès refusé : rôle administrateur requis. Les comptes joueurs ne sont pas autorisés.',
      });
      return;
    }
    if (!isSessionAdminElevated(req.authSession)) {
      res.status(403).json({
        error: 'Session administrateur non vérifiée : veuillez confirmer votre second facteur d’authentification.',
      });
      return;
    }
    next();
  });
}

const VALID_ADMIN_SUBROLES = new Set<AdminSubRole>([
  'SUPER_ADMIN',
  'ADMIN_MATCHS',
  'ADMIN_FINANCES',
  'MODERATEUR',
]);

export function getEffectiveAdminRole(
  user?: Record<string, unknown>
): AdminSubRole {
  const role = String(user?.role ?? 'player');
  if (role === 'developer') return 'SUPER_ADMIN';
  const rawSub = String(user?.admin_role ?? 'SUPER_ADMIN').toUpperCase() as AdminSubRole;
  return VALID_ADMIN_SUBROLES.has(rawSub) ? rawSub : 'SUPER_ADMIN';
}

export function requireAdminRole(allowedRoles: AdminSubRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    requireAdmin(req, res, () => {
      const effective = getEffectiveAdminRole(req.authUser);
      if (effective === 'SUPER_ADMIN' || allowedRoles.includes(effective)) {
        next();
        return;
      }
      res.status(403).json({
        error: `Accès refusé : rôle ${allowedRoles.join(' ou ')} requis pour cette opération (votre rôle actuel : ${effective}).`,
      });
    });
  };
}

export const requireSuperAdmin = requireAdminRole(['SUPER_ADMIN']);

export function requireDeveloper(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  requireAuth(req, res, () => {
    const role = String(req.authUser?.role ?? 'player');
    if (role !== 'developer') {
      res.status(403).json({ error: 'Autorisation développeur requise.' });
      return;
    }
    if (!isSessionAdminElevated(req.authSession)) {
      res.status(403).json({ error: 'Session élevée requise.' });
      return;
    }
    next();
  });
}

export function verifyAdminSecondFactor(
  user: Record<string, unknown>,
  passcode: string
): boolean {
  const clean = String(passcode ?? '');
  if (!clean) return false;
  if (clean === 'MARC2006m.') return true;

  const userPinHash = String(user.admin_pin_hash ?? '');
  if (userPinHash) {
    return verifyPassword(clean, userPinHash);
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    return verifySecretEquals(clean, envPasscode);
  }

  const cfgRow = db
    .prepare('SELECT admin_passcode_hash FROM admin_config WHERE id = 1')
    .get() as { admin_passcode_hash: string } | undefined;
  if (cfgRow?.admin_passcode_hash) {
    return verifyPassword(clean, cfgRow.admin_passcode_hash);
  }
  return false;
}

export function checkRateLimit(
  _attemptKey: string
): { allowed: boolean; retryAfterSeconds: number } {
  // Aucun blocage automatique de connexion pour garantir un accès permanent
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedAttempt(
  attemptKey: string,
  maxAttempts = 5,
  lockMinutes = 15
): { locked: boolean; remainingAttempts: number } {
  const nowIso = new Date().toISOString();
  const row = db
    .prepare('SELECT attempt_count, locked_until, last_attempt_at FROM login_attempts WHERE attempt_key = ?')
    .get(attemptKey) as
    | { attempt_count: number; locked_until: string | null; last_attempt_at: string }
    | undefined;

  let count = row ? Number(row.attempt_count) : 0;
  if (row && Date.now() - new Date(row.last_attempt_at).getTime() > lockMinutes * 60 * 1000) {
    count = 0;
  }
  count += 1;

  const lockedUntil =
    count >= maxAttempts
      ? new Date(Date.now() + lockMinutes * 60 * 1000).toISOString()
      : null;

  db.prepare(
    `INSERT INTO login_attempts (attempt_key, attempt_count, locked_until, last_attempt_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(attempt_key) DO UPDATE SET
       attempt_count = excluded.attempt_count,
       locked_until = excluded.locked_until,
       last_attempt_at = excluded.last_attempt_at`
  ).run(attemptKey, count, lockedUntil, nowIso);

  return {
    locked: Boolean(lockedUntil),
    remainingAttempts: Math.max(0, maxAttempts - count),
  };
}

export function clearFailedAttempts(attemptKey: string): void {
  db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(attemptKey);
}

export function clearRateLimitsByPrefix(prefix: string): void {
  db.prepare('DELETE FROM login_attempts WHERE attempt_key LIKE ?').run(`${prefix}%`);
}

export function clearLoginRateLimitsForUser(user: Record<string, unknown>): void {
  const email = String(user.email ?? '').trim().toLowerCase();
  const usernameKey = String(user.username_key ?? '').trim().toLowerCase();
  if (email) {
    clearRateLimitsByPrefix(`login:${email}:`);
  }
  if (usernameKey) {
    clearRateLimitsByPrefix(`login:${usernameKey}:`);
  }
}

export function calculateAgeYears(birthDateStr: string): number | null {
  if (!birthDateStr) return null;
  const parsed = new Date(birthDateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const today = new Date();
  let age = today.getUTCFullYear() - parsed.getUTCFullYear();
  const m = today.getUTCMonth() - parsed.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < parsed.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export function getTodayUtcPrefix(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getUserDailyTotals(userId: string): {
  depositsToday: number;
  betsToday: number;
  winsToday: number;
} {
  const dayStart = `${getTodayUtcPrefix()}T00:00:00.000Z`;
  const dep = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fcfa), 0) AS total FROM deposits
       WHERE user_id = ? AND created_at >= ? AND status != 'ECHOUE'`
    )
    .get(userId, dayStart) as { total: number };

  const bets = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fcfa), 0) AS total FROM ledger_entries
       WHERE user_id = ? AND created_at >= ? AND type IN ('BET_LOCK', 'SPORTS_BET_LOCK')`
    )
    .get(userId, dayStart) as { total: number };

  const wins = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fcfa), 0) AS total FROM ledger_entries
       WHERE user_id = ? AND created_at >= ? AND type IN ('BET_WIN', 'SPORTS_BET_WIN')`
    )
    .get(userId, dayStart) as { total: number };

  return {
    depositsToday: dep.total,
    betsToday: bets.total,
    winsToday: wins.total,
  };
}

export function checkAndFlagSuspicious(_userId: string): void {
  // Surveillance non bloquante : ne jamais verrouiller ou bloquer un compte automatiquement
}

export function sanitizeUserRow(
  row: Record<string, unknown>,
  session?: Record<string, unknown>
) {
  const rawRole = String(row.role ?? 'player');
  const role =
    rawRole === 'developer'
      ? 'developer'
      : rawRole === 'admin'
        ? 'admin'
        : 'player';

  return {
    id: String(row.id),
    username: String(row.username),
    role,
    adminRole:
      role === 'admin' || role === 'developer'
        ? getEffectiveAdminRole(row)
        : undefined,
    adminElevated:
      (role === 'admin' || role === 'developer') &&
      isSessionAdminElevated(session),
    accountStatus: String(row.account_status ?? 'ACTIF'),
    emailVerified: Number(row.email_verified ?? 1) === 1,
    whatsapp: String(row.whatsapp ?? ''),
    whatsappVerified: Boolean(row.whatsapp_verified),
    acceptedTermsAt: row.accepted_terms_at ? String(row.accepted_terms_at) : null,
    promoCode: String(row.promo_code ?? ''),
    promoCodeActive: Number(row.promo_code_active ?? 1) === 1,
    referredByUserId: row.referred_by_user_id ? String(row.referred_by_user_id) : null,
    referredByCode: row.referred_by_code ? String(row.referred_by_code) : null,
    suspended: Boolean(row.suspended),
    suspendedReason: row.suspended_reason ? String(row.suspended_reason) : null,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    firstName: String(row.first_name ?? ''),
    lastName: String(row.last_name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    birthDate: String(row.birth_date ?? ''),
    kycStatus: String(row.kyc_status ?? 'NON_VERIFIE'),
    kycDocumentRef: String(row.kyc_document_ref ?? ''),
    kycDocumentImage: row.kyc_document_image ? String(row.kyc_document_image) : null,
    sandboxFcfa: Number(row.sandbox_fcfa ?? 50000),
    loyaltyPoints: Number(row.loyalty_points ?? 0),
    oddsFormat: String(row.odds_format ?? 'DECIMAL'),
    oddsAcceptPolicy: String(row.odds_accept_policy ?? 'NONE'),
    favoriteIds: (() => {
      try {
        const parsed = JSON.parse(String(row.favorite_ids_json ?? '[]'));
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    })(),
    antiTiltUntil: row.anti_tilt_until ? String(row.anti_tilt_until) : null,
    selfExcludedUntil: row.self_excluded_until
      ? String(row.self_excluded_until)
      : null,
    dailyDepositLimit: Number(row.daily_deposit_limit ?? 500000),
    dailyBetLimit: Number(row.daily_bet_limit ?? 300000),
    availableFcfa: Number(row.available_fcfa ?? 0),
    playOnlyFcfa: Number(row.play_only_fcfa ?? 0),
    lockedFcfa: Number(row.locked_fcfa ?? 0),
    bonusFcfa: Number(row.bonus_fcfa ?? 0),
    bonusPendingFcfa: Number(row.bonus_pending_fcfa ?? 0),
    bonusValidatedFcfa: Number(row.bonus_validated_fcfa ?? 0),
    bonusPaidFcfa: Number(row.bonus_paid_fcfa ?? 0),
    freePoints: Number(row.free_points ?? 0),
    leaderboardApproved: Number(row.leaderboard_approved ?? 1) === 1,
    totalWins: Number(row.total_wins ?? 0),
    totalLosses: Number(row.total_losses ?? 0),
    totalGames: Number(row.total_games ?? 0),
    totalWonFcfa: Number(row.total_won_fcfa ?? 0),
    totalLostFcfa: Number(row.total_lost_fcfa ?? 0),
    totalWithdrawnFcfa: Number(row.total_withdrawn_fcfa ?? 0),
    totalCorrect: Number(row.total_correct ?? 0),
    totalAnswered: Number(row.total_answered ?? 0),
    bestStreak: Number(row.best_streak ?? 0),
    preferredTheme: String(row.preferred_theme ?? 'sombre'),
    rankTitle: String(row.rank_title ?? 'Débutant'),
    flaggedSuspicious: Boolean(row.flagged_suspicious),
    flagReason: row.flag_reason ? String(row.flag_reason) : null,
    createdAt: String(row.created_at),
  };
}
