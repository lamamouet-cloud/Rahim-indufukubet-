import fs from 'node:fs';
import path from 'node:path';
import {
  backupSessionToCloudSql,
  backupUserToCloudSql,
  findSessionAndUserInCloudSqlByTokenHash,
  getLatestVaultSnapshotFromCloudSql,
  loadAllBackedUpAccountsFromCloudSql,
  saveVaultSnapshotInCloudSql,
  type SqliteUserRowSnapshot,
} from '../../src/db/users.ts';
import { isCloudSqlConfigured } from '../../src/db/index.ts';
import { db } from '../db.ts';

let restorePromise: Promise<void> | null = null;
let restoredOnce = false;
let checkpointTimer: ReturnType<typeof setInterval> | null = null;

const LIFETIME_SESSION_MS = 1000 * 60 * 60 * 24 * 365 * 20;
const VAULT_FILE_PATH = path.resolve(
  process.cwd(),
  'data',
  'cloudrun-lifetime-vault.json'
);

export function getFutureLifetimeExpiryIso(): string {
  return new Date(Date.now() + LIFETIME_SESSION_MS).toISOString();
}

export function syncSqliteUserToCloudSql(userId: string): void {
  if (!isCloudSqlConfigured()) return;
  try {
    const row = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as SqliteUserRowSnapshot | undefined;
    if (row) {
      void backupUserToCloudSql(row);
    }
  } catch {
    // non-fatal background backup
  }
}

export function syncSessionToCloudSql(params: {
  sessionId: string;
  tokenHash: string;
  appUserId: string;
  deviceInfo: string;
  ipAddress: string;
  expiresAt: string;
}): void {
  if (!isCloudSqlConfigured()) return;
  void backupSessionToCloudSql(params);
}

interface CloudSqlUserShape {
  id: number;
  uid: string;
  appUserId: string | null;
  username: string;
  usernameKey: string;
  passwordHash: string;
  role: string;
  adminRole: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  whatsapp: string;
  birthDate: string;
  avatarUrl?: string | null;
  kycStatus: string;
  kycDocumentRef?: string;
  emailVerified: boolean;
  whatsappVerified: boolean;
  accountStatus: string;
  suspended: boolean;
  availableFcfa: number;
  lockedFcfa: number;
  playOnlyFcfa: number;
  bonusFcfa: number;
  freePoints: number;
  loyaltyPoints: number;
  totalWins?: number;
  totalLosses?: number;
  totalGames?: number;
  totalWonFcfa?: number;
  dailyDepositLimit?: number;
  dailyBetLimit?: number;
  oddsFormat?: string;
  oddsAcceptPolicy?: string;
  rankTitle?: string;
  promoCode: string;
  preferredTheme: string;
  createdAt: Date | null;
  updatedAt?: Date | null;
}

function upsertSqliteUserFromCloudSql(u: CloudSqlUserShape): string {
  const appId = u.appUserId || `LDF-PG${u.id}`;
  const createdAtIso = u.createdAt
    ? new Date(u.createdAt).toISOString()
    : new Date().toISOString();
  const updatedAtIso = u.updatedAt
    ? new Date(u.updatedAt).toISOString()
    : createdAtIso;

  const existing = db
    .prepare('SELECT id, updated_at FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1')
    .get(appId, u.email.toLowerCase()) as
    | { id: string; updated_at?: string }
    | undefined;

  if (!existing) {
    db.prepare(`
      INSERT OR IGNORE INTO users (
        id, username, username_key, password_hash, role, admin_role,
        first_name, last_name, email, phone, whatsapp, birth_date, avatar_url,
        kyc_status, kyc_document_ref, email_verified, whatsapp_verified, account_status,
        suspended, available_fcfa, locked_fcfa, play_only_fcfa, bonus_fcfa,
        free_points, loyalty_points, total_wins, total_losses, total_games, total_won_fcfa,
        daily_deposit_limit, daily_bet_limit, odds_format, odds_accept_policy, rank_title,
        promo_code, promo_code_active, preferred_theme, profile_protected, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'ACTIF', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
    `).run(
      appId,
      u.username,
      u.usernameKey,
      u.passwordHash,
      u.role,
      u.adminRole ?? null,
      u.firstName,
      u.lastName,
      u.email.toLowerCase(),
      u.phone,
      u.whatsapp,
      u.birthDate,
      u.avatarUrl ?? null,
      u.kycStatus,
      u.kycDocumentRef ?? '',
      u.whatsappVerified ? 1 : 0,
      Number(u.availableFcfa ?? 0),
      Number(u.lockedFcfa ?? 0),
      Number(u.playOnlyFcfa ?? 0),
      Number(u.bonusFcfa ?? 0),
      Number(u.freePoints ?? 0),
      Number(u.loyaltyPoints ?? 0),
      Number(u.totalWins ?? 0),
      Number(u.totalLosses ?? 0),
      Number(u.totalGames ?? 0),
      Number(u.totalWonFcfa ?? 0),
      Number(u.dailyDepositLimit ?? 500000),
      Number(u.dailyBetLimit ?? 300000),
      u.oddsFormat || 'DECIMAL',
      u.oddsAcceptPolicy || 'NONE',
      u.rankTitle || 'Débutant',
      u.promoCode,
      u.preferredTheme || 'sombre',
      createdAtIso,
      updatedAtIso
    );
    return appId;
  }

  const localUpdatedMs = existing.updated_at
    ? new Date(existing.updated_at).getTime()
    : 0;
  const pgUpdatedMs = u.updatedAt ? new Date(u.updatedAt).getTime() : 0;

  // Restore full persisted profile if SQLite row has no local mutation yet or Cloud SQL is newer
  if (!existing.updated_at || pgUpdatedMs > localUpdatedMs) {
    db.prepare(`
      UPDATE users SET
        username = COALESCE(NULLIF(?, ''), username),
        password_hash = COALESCE(NULLIF(?, ''), password_hash),
        first_name = COALESCE(NULLIF(?, ''), first_name),
        last_name = COALESCE(NULLIF(?, ''), last_name),
        phone = COALESCE(NULLIF(?, ''), phone),
        whatsapp = COALESCE(NULLIF(?, ''), whatsapp),
        birth_date = COALESCE(NULLIF(?, ''), birth_date),
        avatar_url = COALESCE(?, avatar_url),
        kyc_status = COALESCE(NULLIF(?, ''), kyc_status),
        kyc_document_ref = COALESCE(NULLIF(?, ''), kyc_document_ref),
        email_verified = 1,
        whatsapp_verified = CASE WHEN ? = 1 THEN 1 ELSE whatsapp_verified END,
        account_status = 'ACTIF',
        suspended = 0,
        available_fcfa = ?,
        locked_fcfa = ?,
        play_only_fcfa = ?,
        bonus_fcfa = ?,
        free_points = ?,
        loyalty_points = ?,
        total_wins = MAX(total_wins, ?),
        total_losses = MAX(total_losses, ?),
        total_games = MAX(total_games, ?),
        total_won_fcfa = MAX(total_won_fcfa, ?),
        daily_deposit_limit = ?,
        daily_bet_limit = ?,
        odds_format = COALESCE(NULLIF(?, ''), odds_format),
        odds_accept_policy = COALESCE(NULLIF(?, ''), odds_accept_policy),
        rank_title = COALESCE(NULLIF(?, ''), rank_title),
        promo_code = COALESCE(NULLIF(?, ''), promo_code),
        promo_code_active = 1,
        preferred_theme = COALESCE(NULLIF(?, ''), preferred_theme),
        profile_protected = 1,
        updated_at = ?
      WHERE id = ?
    `).run(
      u.username,
      u.passwordHash,
      u.firstName,
      u.lastName,
      u.phone,
      u.whatsapp,
      u.birthDate,
      u.avatarUrl ?? null,
      u.kycStatus,
      u.kycDocumentRef ?? '',
      u.whatsappVerified ? 1 : 0,
      Number(u.availableFcfa ?? 0),
      Number(u.lockedFcfa ?? 0),
      Number(u.playOnlyFcfa ?? 0),
      Number(u.bonusFcfa ?? 0),
      Number(u.freePoints ?? 0),
      Number(u.loyaltyPoints ?? 0),
      Number(u.totalWins ?? 0),
      Number(u.totalLosses ?? 0),
      Number(u.totalGames ?? 0),
      Number(u.totalWonFcfa ?? 0),
      Number(u.dailyDepositLimit ?? 500000),
      Number(u.dailyBetLimit ?? 300000),
      u.oddsFormat || 'DECIMAL',
      u.oddsAcceptPolicy || 'NONE',
      u.rankTitle || 'Débutant',
      u.promoCode,
      u.preferredTheme || 'sombre',
      updatedAtIso,
      existing.id
    );
  }
  return existing.id;
}

export async function hydrateUserAndSessionFromCloudSqlByTokenHash(
  tokenHash: string
): Promise<{
  session: Record<string, unknown>;
  user: Record<string, unknown>;
} | null> {
  if (!isCloudSqlConfigured()) return null;
  try {
    const found = await findSessionAndUserInCloudSqlByTokenHash(tokenHash);
    if (!found) return null;

    const targetUserId = upsertSqliteUserFromCloudSql(
      found.user as CloudSqlUserShape
    );
    const futureExpiry = getFutureLifetimeExpiryIso();
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO sessions (
        id, token_hash, user_id, device_info, ip_address, expires_at, created_at, last_active_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(token_hash) DO UPDATE SET
        expires_at = excluded.expires_at,
        last_active_at = excluded.last_active_at
    `).run(
      found.session.sessionId,
      found.session.tokenHash,
      targetUserId,
      found.session.deviceInfo || 'Navigateur Web',
      found.session.ipAddress || '',
      futureExpiry,
      found.session.createdAt
        ? new Date(found.session.createdAt).toISOString()
        : nowIso,
      nowIso
    );

    const session = db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as Record<string, unknown> | undefined;
    const user = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(targetUserId) as Record<string, unknown> | undefined;

    if (!session || !user) return null;
    return { session, user };
  } catch (err) {
    console.error('Hydrate session from Cloud SQL failed:', err);
    return null;
  }
}

export function buildSanitizedBackupExport(scopeUserId?: string) {
  const userRows = (
    scopeUserId
      ? db.prepare('SELECT * FROM users WHERE id = ?').all(scopeUserId)
      : db.prepare('SELECT * FROM users ORDER BY created_at ASC').all()
  ) as Record<string, unknown>[];

  const usersExport = userRows.map((r) => ({
    id: String(r.id),
    username: String(r.username),
    role: String(r.role ?? 'player'),
    adminRole: r.admin_role ? String(r.admin_role) : null,
    firstName: String(r.first_name ?? ''),
    lastName: String(r.last_name ?? ''),
    email: String(r.email ?? ''),
    phone: String(r.phone ?? ''),
    whatsapp: String(r.whatsapp ?? ''),
    birthDate: String(r.birth_date ?? ''),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
    kycStatus: String(r.kyc_status ?? 'NON_VERIFIE'),
    accountStatus: 'ACTIF',
    availableFcfa: Number(r.available_fcfa ?? 0),
    lockedFcfa: Number(r.locked_fcfa ?? 0),
    playOnlyFcfa: Number(r.play_only_fcfa ?? 0),
    bonusFcfa: Number(r.bonus_fcfa ?? 0),
    freePoints: Number(r.free_points ?? 0),
    loyaltyPoints: Number(r.loyalty_points ?? 0),
    totalWins: Number(r.total_wins ?? 0),
    totalLosses: Number(r.total_losses ?? 0),
    totalGames: Number(r.total_games ?? 0),
    totalWonFcfa: Number(r.total_won_fcfa ?? 0),
    promoCode: String(r.promo_code ?? ''),
    preferredTheme: String(r.preferred_theme ?? 'sombre'),
    rankTitle: String(r.rank_title ?? 'Débutant'),
    dailyDepositLimit: Number(r.daily_deposit_limit ?? 500000),
    dailyBetLimit: Number(r.daily_bet_limit ?? 300000),
    profileProtected: true,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  }));

  const sessionsCountRow = (
    scopeUserId
      ? db
          .prepare('SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ?')
          .get(scopeUserId)
      : db.prepare('SELECT COUNT(*) AS cnt FROM sessions').get()
  ) as { cnt: number };

  return {
    format: 'indufuku-lifetime-vault-v1',
    service: 'ai-studio-cloudrun-github-vault',
    exportedAt: new Date().toISOString(),
    lifetimeSessionsEnabled: true,
    automaticDeletionBlocked: true,
    usersCount: usersExport.length,
    activeSessionsCount: Number(sessionsCountRow?.cnt ?? 0),
    users: usersExport,
  };
}

export async function persistLifetimeVaultCheckpoint(): Promise<{
  usersCount: number;
  sessionsCount: number;
  updatedAt: string;
}> {
  const vault = buildSanitizedBackupExport();
  const payloadJson = JSON.stringify(vault);

  try {
    fs.mkdirSync(path.dirname(VAULT_FILE_PATH), { recursive: true });
    fs.writeFileSync(VAULT_FILE_PATH, JSON.stringify(vault, null, 2), 'utf8');
  } catch (err) {
    console.warn('Local Cloud Run vault write warning:', err);
  }

  if (isCloudSqlConfigured()) {
    await saveVaultSnapshotInCloudSql({
      snapshotKey: 'lifetime_accounts_vault',
      usersCount: vault.usersCount,
      sessionsCount: vault.activeSessionsCount,
      payloadJson,
    });
  }

  return {
    usersCount: vault.usersCount,
    sessionsCount: vault.activeSessionsCount,
    updatedAt: vault.exportedAt,
  };
}

function startVaultCheckpointLoop(): void {
  if (checkpointTimer) return;
  checkpointTimer = setInterval(() => {
    void persistLifetimeVaultCheckpoint().catch(() => {});
  }, 60_000);
  if (typeof checkpointTimer.unref === 'function') {
    checkpointTimer.unref();
  }
}

/**
 * Lazy Cloud SQL -> SQLite account & session restoration.
 * Ensures lifetime accounts and sessions survive Cloud Run restarts/redeploys.
 */
export async function ensureCloudSqlRestored(): Promise<void> {
  if (restoredOnce) return;
  if (!isCloudSqlConfigured()) {
    startVaultCheckpointLoop();
    return;
  }
  if (!restorePromise) {
    restorePromise = (async () => {
      try {
        const [{ users: pgUsers, sessions: pgSessions }, snapshotRow] =
          await Promise.all([
            loadAllBackedUpAccountsFromCloudSql(),
            getLatestVaultSnapshotFromCloudSql('lifetime_accounts_vault'),
          ]);

        for (const u of pgUsers) {
          upsertSqliteUserFromCloudSql(u as CloudSqlUserShape);
        }

        // Secondary recovery from Cloud SQL vault snapshot for any account absent from primary table
        if (snapshotRow?.payloadJson) {
          try {
            const parsed = JSON.parse(snapshotRow.payloadJson) as {
              users?: Array<Record<string, unknown>>;
            };
            for (const vu of parsed.users ?? []) {
              const id = String(vu.id ?? '');
              if (!id) continue;
              const exists = db
                .prepare('SELECT id FROM users WHERE id = ?')
                .get(id);
              if (!exists) {
                db.prepare(`
                  INSERT OR IGNORE INTO users (
                    id, username, username_key, password_hash, role, admin_role,
                    first_name, last_name, email, phone, whatsapp, birth_date, avatar_url,
                    kyc_status, email_verified, whatsapp_verified, account_status,
                    suspended, available_fcfa, locked_fcfa, play_only_fcfa, bonus_fcfa,
                    free_points, loyalty_points, promo_code, promo_code_active,
                    preferred_theme, profile_protected, created_at, updated_at
                  ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'ACTIF', 0, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
                `).run(
                  id,
                  String(vu.username ?? 'Joueur'),
                  String(vu.username ?? id).toLowerCase(),
                  String(vu.role ?? 'player'),
                  vu.adminRole ? String(vu.adminRole) : null,
                  String(vu.firstName ?? ''),
                  String(vu.lastName ?? ''),
                  String(vu.email ?? ''),
                  String(vu.phone ?? ''),
                  String(vu.whatsapp ?? ''),
                  String(vu.birthDate ?? ''),
                  vu.avatarUrl ? String(vu.avatarUrl) : null,
                  String(vu.kycStatus ?? 'NON_VERIFIE'),
                  Number(vu.availableFcfa ?? 0),
                  Number(vu.lockedFcfa ?? 0),
                  Number(vu.playOnlyFcfa ?? 0),
                  Number(vu.bonusFcfa ?? 0),
                  Number(vu.freePoints ?? 0),
                  Number(vu.loyaltyPoints ?? 0),
                  String(vu.promoCode ?? ''),
                  String(vu.preferredTheme ?? 'sombre'),
                  String(vu.createdAt ?? new Date().toISOString()),
                  String(vu.updatedAt ?? new Date().toISOString())
                );
              }
            }
          } catch {
            // ignore malformed snapshot
          }
        }

        // Restore all lifetime sessions (extending expiry if older 7-day sessions are encountered)
        const insertSess = db.prepare(`
          INSERT INTO sessions (
            id, token_hash, user_id, device_info, ip_address, expires_at, created_at, last_active_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(token_hash) DO UPDATE SET
            expires_at = excluded.expires_at
        `);
        const futureExpiry = getFutureLifetimeExpiryIso();
        const nowIso = new Date().toISOString();

        for (const s of pgSessions) {
          const existsUser = db
            .prepare('SELECT id FROM users WHERE id = ?')
            .get(s.appUserId);
          if (existsUser) {
            const effectiveExpiry =
              new Date(s.expiresAt).getTime() > Date.now() + 1000 * 60 * 60 * 24 * 365
                ? s.expiresAt
                : futureExpiry;
            insertSess.run(
              s.sessionId,
              s.tokenHash,
              s.appUserId,
              s.deviceInfo,
              s.ipAddress,
              effectiveExpiry,
              s.createdAt ? new Date(s.createdAt).toISOString() : nowIso,
              nowIso
            );
          }
        }

        // Back up all current SQLite users + sessions into Cloud SQL
        const localUsers = db
          .prepare('SELECT * FROM users')
          .all() as unknown as SqliteUserRowSnapshot[];
        for (const lu of localUsers) {
          await backupUserToCloudSql(lu);
        }

        const localSessions = db
          .prepare('SELECT * FROM sessions')
          .all() as Array<Record<string, unknown>>;
        for (const ls of localSessions) {
          await backupSessionToCloudSql({
            sessionId: String(ls.id ?? `SES-${String(ls.token_hash).slice(0, 8)}`),
            tokenHash: String(ls.token_hash),
            appUserId: String(ls.user_id),
            deviceInfo: String(ls.device_info ?? 'Navigateur Web'),
            ipAddress: String(ls.ip_address ?? ''),
            expiresAt: String(ls.expires_at || futureExpiry),
          });
        }

        await persistLifetimeVaultCheckpoint();
        startVaultCheckpointLoop();
        restoredOnce = true;
      } catch (err) {
        console.error('Cloud SQL restore skipped:', err);
      } finally {
        restorePromise = null;
      }
    })();
  }
  await restorePromise;
}
