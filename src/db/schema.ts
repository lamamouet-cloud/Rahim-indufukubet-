import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  appUserId: text('app_user_id').unique(),
  username: text('username').notNull().default('Joueur'),
  usernameKey: text('username_key').notNull().default('joueur'),
  passwordHash: text('password_hash').notNull().default(''),
  role: text('role').notNull().default('player'),
  adminRole: text('admin_role'),
  firstName: text('first_name').notNull().default(''),
  lastName: text('last_name').notNull().default(''),
  email: text('email').notNull(),
  phone: text('phone').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  birthDate: text('birth_date').notNull().default(''),
  avatarUrl: text('avatar_url'),
  kycStatus: text('kyc_status').notNull().default('NON_VERIFIE'),
  kycDocumentRef: text('kyc_document_ref').notNull().default(''),
  emailVerified: boolean('email_verified').notNull().default(true),
  whatsappVerified: boolean('whatsapp_verified').notNull().default(false),
  accountStatus: text('account_status').notNull().default('ACTIF'),
  suspended: boolean('suspended').notNull().default(false),
  availableFcfa: integer('available_fcfa').notNull().default(0),
  lockedFcfa: integer('locked_fcfa').notNull().default(0),
  playOnlyFcfa: integer('play_only_fcfa').notNull().default(0),
  bonusFcfa: integer('bonus_fcfa').notNull().default(0),
  freePoints: integer('free_points').notNull().default(0),
  loyaltyPoints: integer('loyalty_points').notNull().default(0),
  totalWins: integer('total_wins').notNull().default(0),
  totalLosses: integer('total_losses').notNull().default(0),
  totalGames: integer('total_games').notNull().default(0),
  totalWonFcfa: integer('total_won_fcfa').notNull().default(0),
  dailyDepositLimit: integer('daily_deposit_limit').notNull().default(500000),
  dailyBetLimit: integer('daily_bet_limit').notNull().default(300000),
  oddsFormat: text('odds_format').notNull().default('DECIMAL'),
  oddsAcceptPolicy: text('odds_accept_policy').notNull().default('NONE'),
  rankTitle: text('rank_title').notNull().default('Débutant'),
  promoCode: text('promo_code').notNull().default(''),
  preferredTheme: text('preferred_theme').notNull().default('sombre'),
  profileProtected: boolean('profile_protected').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const userSessions = pgTable('user_sessions', {
  id: serial('id').primaryKey(),
  sessionId: text('session_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  appUserId: text('app_user_id').notNull(),
  deviceInfo: text('device_info').notNull().default('Navigateur Web'),
  ipAddress: text('ip_address').notNull().default(''),
  expiresAt: text('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const syncedContacts = pgTable('synced_contacts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  resourceName: text('resource_name').notNull(),
  displayName: text('display_name').notNull(),
  email: text('email').notNull().default(''),
  phone: text('phone').notNull().default(''),
  organization: text('organization').notNull().default(''),
  invited: boolean('invited').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow(),
});

export const platformVaultSnapshots = pgTable('platform_vault_snapshots', {
  id: serial('id').primaryKey(),
  snapshotKey: text('snapshot_key').notNull().unique(),
  usersCount: integer('users_count').notNull().default(0),
  sessionsCount: integer('sessions_count').notNull().default(0),
  payloadJson: text('payload_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  contacts: many(syncedContacts),
}));

export const syncedContactsRelations = relations(syncedContacts, ({ one }) => ({
  owner: one(users, {
    fields: [syncedContacts.userId],
    references: [users.id],
  }),
}));
