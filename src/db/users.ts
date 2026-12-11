import { eq } from 'drizzle-orm';
import { db as pgDb, isCloudSqlConfigured } from './index.ts';
import {
  platformVaultSnapshots,
  syncedContacts,
  userSessions,
  users,
} from './schema.ts';

export interface SqliteUserRowSnapshot {
  id: string;
  username: string;
  username_key: string;
  password_hash: string;
  role: string;
  admin_role?: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  whatsapp?: string;
  birth_date: string;
  avatar_url?: string | null;
  kyc_status: string;
  kyc_document_ref?: string;
  email_verified?: number;
  whatsapp_verified?: number;
  account_status?: string;
  suspended: number;
  available_fcfa: number;
  locked_fcfa: number;
  play_only_fcfa?: number;
  bonus_fcfa?: number;
  free_points: number;
  loyalty_points?: number;
  total_wins?: number;
  total_losses?: number;
  total_games?: number;
  total_won_fcfa?: number;
  daily_deposit_limit?: number;
  daily_bet_limit?: number;
  odds_format?: string;
  odds_accept_policy?: string;
  rank_title?: string;
  promo_code?: string;
  preferred_theme: string;
  created_at: string;
}

export async function getOrCreateFirebaseUserInCloudSql(
  uid: string,
  email: string,
  displayName?: string
) {
  try {
    const fallbackName = displayName?.trim() || email.split('@')[0] || 'Joueur';
    const parts = fallbackName.split(/\s+/);
    const firstName = parts[0] || fallbackName;
    const lastName = parts.slice(1).join(' ');
    const result = await pgDb
      .insert(users)
      .values({
        uid,
        email: email.toLowerCase(),
        username: fallbackName.slice(0, 24),
        usernameKey: fallbackName.toLowerCase().slice(0, 24),
        firstName,
        lastName,
        emailVerified: true,
        accountStatus: 'ACTIF',
        profileProtected: true,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: email.toLowerCase(),
          emailVerified: true,
          accountStatus: 'ACTIF',
          profileProtected: true,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function backupUserToCloudSql(
  row: SqliteUserRowSnapshot
): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    const uid = `app:${row.id}`;
    const values = {
      uid,
      appUserId: row.id,
      username: row.username,
      usernameKey: row.username_key,
      passwordHash: row.password_hash,
      role: row.role,
      adminRole: row.admin_role ?? null,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email.toLowerCase(),
      phone: row.phone,
      whatsapp: row.whatsapp ?? row.phone,
      birthDate: row.birth_date,
      avatarUrl: row.avatar_url ?? null,
      kycStatus: row.kyc_status,
      kycDocumentRef: String(row.kyc_document_ref ?? ''),
      emailVerified: true,
      whatsappVerified: Boolean(row.whatsapp_verified ?? 0),
      accountStatus: 'ACTIF',
      suspended: false,
      availableFcfa: Number(row.available_fcfa ?? 0),
      lockedFcfa: Number(row.locked_fcfa ?? 0),
      playOnlyFcfa: Number(row.play_only_fcfa ?? 0),
      bonusFcfa: Number(row.bonus_fcfa ?? 0),
      freePoints: Number(row.free_points ?? 0),
      loyaltyPoints: Number(row.loyalty_points ?? 0),
      totalWins: Number(row.total_wins ?? 0),
      totalLosses: Number(row.total_losses ?? 0),
      totalGames: Number(row.total_games ?? 0),
      totalWonFcfa: Number(row.total_won_fcfa ?? 0),
      dailyDepositLimit: Number(row.daily_deposit_limit ?? 500000),
      dailyBetLimit: Number(row.daily_bet_limit ?? 300000),
      oddsFormat: row.odds_format || 'DECIMAL',
      oddsAcceptPolicy: row.odds_accept_policy || 'NONE',
      rankTitle: row.rank_title || 'Débutant',
      promoCode: row.promo_code ?? '',
      preferredTheme: row.preferred_theme || 'sombre',
      profileProtected: true,
    };

    await pgDb
      .insert(users)
      .values(values)
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          ...values,
          updatedAt: new Date(),
        },
      });
  } catch (err) {
    console.error('Cloud SQL user backup warning:', err);
  }
}

export async function backupSessionToCloudSql(params: {
  sessionId: string;
  tokenHash: string;
  appUserId: string;
  deviceInfo: string;
  ipAddress: string;
  expiresAt: string;
}): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await pgDb
      .insert(userSessions)
      .values({
        sessionId: params.sessionId,
        tokenHash: params.tokenHash,
        appUserId: params.appUserId,
        deviceInfo: params.deviceInfo,
        ipAddress: params.ipAddress,
        expiresAt: params.expiresAt,
      })
      .onConflictDoUpdate({
        target: userSessions.tokenHash,
        set: {
          expiresAt: params.expiresAt,
          deviceInfo: params.deviceInfo,
        },
      });
  } catch (err) {
    console.error('Cloud SQL session backup warning:', err);
  }
}

export async function findSessionAndUserInCloudSqlByTokenHash(
  tokenHash: string
) {
  if (!isCloudSqlConfigured()) return null;
  try {
    const sessRows = await pgDb
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, tokenHash))
      .limit(1);
    const session = sessRows[0];
    if (!session) return null;

    const userRows = await pgDb
      .select()
      .from(users)
      .where(eq(users.appUserId, session.appUserId))
      .limit(1);
    const pgUser = userRows[0];
    if (!pgUser) return null;

    return { session, user: pgUser };
  } catch (err) {
    console.error('Cloud SQL session lookup warning:', err);
    return null;
  }
}

export async function deleteSessionFromCloudSqlByTokenHash(
  tokenHash: string
): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await pgDb
      .delete(userSessions)
      .where(eq(userSessions.tokenHash, tokenHash));
  } catch (err) {
    console.error('Cloud SQL session delete warning:', err);
  }
}

export async function saveVaultSnapshotInCloudSql(params: {
  snapshotKey: string;
  usersCount: number;
  sessionsCount: number;
  payloadJson: string;
}): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await pgDb
      .insert(platformVaultSnapshots)
      .values({
        snapshotKey: params.snapshotKey,
        usersCount: params.usersCount,
        sessionsCount: params.sessionsCount,
        payloadJson: params.payloadJson,
      })
      .onConflictDoUpdate({
        target: platformVaultSnapshots.snapshotKey,
        set: {
          usersCount: params.usersCount,
          sessionsCount: params.sessionsCount,
          payloadJson: params.payloadJson,
          updatedAt: new Date(),
        },
      });
  } catch (err) {
    console.error('Cloud SQL vault snapshot warning:', err);
  }
}

export async function getLatestVaultSnapshotFromCloudSql(
  snapshotKey = 'lifetime_accounts_vault'
) {
  if (!isCloudSqlConfigured()) return null;
  try {
    const rows = await pgDb
      .select()
      .from(platformVaultSnapshots)
      .where(eq(platformVaultSnapshots.snapshotKey, snapshotKey))
      .limit(1);
    return rows[0] ?? null;
  } catch (err) {
    console.error('Cloud SQL vault read warning:', err);
    return null;
  }
}

export async function saveSyncedContactsForUser(
  uid: string,
  email: string,
  contacts: Array<{
    resourceName: string;
    displayName: string;
    email?: string;
    phone?: string;
    organization?: string;
  }>
) {
  try {
    const pgUser = await getOrCreateFirebaseUserInCloudSql(uid, email);
    const cleaned = contacts.slice(0, 100);
    await pgDb
      .delete(syncedContacts)
      .where(eq(syncedContacts.userId, pgUser.id));

    if (cleaned.length > 0) {
      await pgDb.insert(syncedContacts).values(
        cleaned.map((c) => ({
          userId: pgUser.id,
          resourceName: String(c.resourceName).slice(0, 180),
          displayName: String(c.displayName || 'Contact').slice(0, 180),
          email: String(c.email ?? '').slice(0, 180),
          phone: String(c.phone ?? '').slice(0, 60),
          organization: String(c.organization ?? '').slice(0, 180),
          invited: false,
        }))
      );
    }

    return await pgDb
      .select()
      .from(syncedContacts)
      .where(eq(syncedContacts.userId, pgUser.id));
  } catch (error) {
    console.error('Database contacts save failed:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function listSyncedContactsForUid(uid: string) {
  try {
    return await pgDb
      .select({
        id: syncedContacts.id,
        resourceName: syncedContacts.resourceName,
        displayName: syncedContacts.displayName,
        email: syncedContacts.email,
        phone: syncedContacts.phone,
        organization: syncedContacts.organization,
        invited: syncedContacts.invited,
        createdAt: syncedContacts.createdAt,
      })
      .from(syncedContacts)
      .innerJoin(users, eq(syncedContacts.userId, users.id))
      .where(eq(users.uid, uid));
  } catch (error) {
    console.error('Database contacts read failed:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function loadAllBackedUpAccountsFromCloudSql() {
  if (!isCloudSqlConfigured()) return { users: [], sessions: [] };
  try {
    const [pgUsers, pgSessions] = await Promise.all([
      pgDb.select().from(users),
      pgDb.select().from(userSessions),
    ]);
    return { users: pgUsers, sessions: pgSessions };
  } catch (error) {
    console.error('Cloud SQL restore read failed:', error);
    return { users: [], sessions: [] };
  }
}
