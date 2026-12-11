import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseBackupInfo } from '../src/types/game.ts';

const dataDir = path.resolve(process.cwd(), 'data');
const backupsDir = path.join(dataDir, 'backups');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(backupsDir, { recursive: true });
const dbPath = path.join(dataDir, 'indufuku.db');

export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

export function runAtomic<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw err;
  }
}

function ensureColumn(
  table: string,
  column: string,
  definition: string
): void {
  const cols = db
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      username_key TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player',
      suspended INTEGER NOT NULL DEFAULT 0,
      suspended_reason TEXT,
      avatar_url TEXT,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      kyc_status TEXT NOT NULL DEFAULT 'NON_VERIFIE',
      kyc_document_ref TEXT NOT NULL DEFAULT '',
      self_excluded_until TEXT,
      daily_deposit_limit INTEGER NOT NULL DEFAULT 500000,
      daily_bet_limit INTEGER NOT NULL DEFAULT 300000,
      available_fcfa INTEGER NOT NULL DEFAULT 0 CHECK (available_fcfa >= 0),
      locked_fcfa INTEGER NOT NULL DEFAULT 0 CHECK (locked_fcfa >= 0),
      free_points INTEGER NOT NULL DEFAULT 0 CHECK (free_points >= 0),
      total_wins INTEGER NOT NULL DEFAULT 0,
      total_losses INTEGER NOT NULL DEFAULT 0,
      total_games INTEGER NOT NULL DEFAULT 0,
      total_won_fcfa INTEGER NOT NULL DEFAULT 0,
      total_lost_fcfa INTEGER NOT NULL DEFAULT 0,
      total_withdrawn_fcfa INTEGER NOT NULL DEFAULT 0,
      total_correct INTEGER NOT NULL DEFAULT 0,
      total_answered INTEGER NOT NULL DEFAULT 0,
      best_streak INTEGER NOT NULL DEFAULT 0,
      preferred_theme TEXT NOT NULL DEFAULT 'classique',
      rank_title TEXT NOT NULL DEFAULT 'Débutant',
      flagged_suspicious INTEGER NOT NULL DEFAULT 0,
      flag_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admin_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      min_bet_fcfa INTEGER NOT NULL DEFAULT 50,
      min_deposit_fcfa INTEGER NOT NULL DEFAULT 150,
      min_withdrawal_fcfa INTEGER NOT NULL DEFAULT 5000,
      max_withdrawal_fcfa INTEGER NOT NULL DEFAULT 300000,
      daily_win_cap_fcfa INTEGER NOT NULL DEFAULT 600000,
      assistance_fee_fcfa INTEGER NOT NULL DEFAULT 200,
      min_age INTEGER NOT NULL DEFAULT 18,
      regulatory_entity TEXT NOT NULL DEFAULT 'INDUFUKU Gaming SARL',
      regulatory_license TEXT NOT NULL DEFAULT '',
      regulatory_authority TEXT NOT NULL DEFAULT 'Autorité Nationale de Régulation des Jeux',
      apk_download_url TEXT NOT NULL DEFAULT '',
      casino_authorized INTEGER NOT NULL DEFAULT 0,
      admin_passcode_hash TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operators (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      ussd_code TEXT NOT NULL DEFAULT '',
      deposit_instructions TEXT NOT NULL DEFAULT '',
      payment_link TEXT NOT NULL DEFAULT '',
      merchant_phone TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      amount_fcfa INTEGER NOT NULL,
      balance_before INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      locked_before INTEGER NOT NULL,
      locked_after INTEGER NOT NULL,
      reference TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS deposits (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      operator TEXT NOT NULL,
      amount_fcfa INTEGER NOT NULL CHECK (amount_fcfa > 0),
      phone_number TEXT NOT NULL,
      reference TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      provider_tx_id TEXT,
      user_tx_ref TEXT,
      proof_note TEXT,
      proof_image_data TEXT,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      instructions TEXT NOT NULL DEFAULT '',
      checkout_url TEXT,
      admin_note TEXT,
      created_at TEXT NOT NULL,
      submitted_by_user_at TEXT,
      confirmed_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      operator TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      email TEXT NOT NULL,
      amount_fcfa INTEGER NOT NULL CHECK (amount_fcfa > 0),
      reference TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      provider_tx_id TEXT,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      validated_at TEXT,
      completed_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      stage INTEGER NOT NULL DEFAULT 1,
      stake_fcfa INTEGER NOT NULL DEFAULT 0,
      potential_win_fcfa INTEGER NOT NULL DEFAULT 0,
      payout_fcfa INTEGER NOT NULL DEFAULT 0,
      host_user_id TEXT NOT NULL,
      guest_user_id TEXT,
      riddles_json TEXT NOT NULL,
      host_answers_json TEXT NOT NULL DEFAULT '[]',
      guest_answers_json TEXT NOT NULL DEFAULT '[]',
      host_score INTEGER NOT NULL DEFAULT 0,
      guest_score INTEGER NOT NULL DEFAULT 0,
      winner_user_id TEXT,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      grade_out_of_20 REAL NOT NULL DEFAULT 0,
      rank_title TEXT NOT NULL DEFAULT 'Débutant',
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (host_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS friends (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      friend_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL,
      UNIQUE(user_id, friend_id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (friend_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS assistance_requests (
      id TEXT PRIMARY KEY,
      game_session_id TEXT NOT NULL,
      requester_id TEXT NOT NULL,
      helper_id TEXT NOT NULL,
      fee_fcfa INTEGER NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      duration_seconds INTEGER NOT NULL DEFAULT 90,
      status TEXT NOT NULL DEFAULT 'PAID_PENDING',
      started_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (game_session_id) REFERENCES game_sessions(id),
      FOREIGN KEY (requester_id) REFERENCES users(id),
      FOREIGN KEY (helper_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS custom_riddles (
      id TEXT PRIMARY KEY,
      phonetic TEXT NOT NULL,
      answer TEXT NOT NULL,
      accepted_answers_json TEXT NOT NULL DEFAULT '[]',
      language TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      meaning TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS football_competitions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      region TEXT NOT NULL,
      sport_type TEXT NOT NULL DEFAULT 'FOOTBALL',
      edition TEXT NOT NULL DEFAULT '',
      match_mode TEXT NOT NULL DEFAULT '',
      external_api_id INTEGER NOT NULL,
      football_data_code TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS football_matches (
      id TEXT PRIMARY KEY,
      external_id TEXT UNIQUE,
      competition_id TEXT NOT NULL,
      competition_name TEXT NOT NULL,
      sport_type TEXT NOT NULL DEFAULT 'FOOTBALL',
      edition TEXT NOT NULL DEFAULT '',
      match_mode TEXT NOT NULL DEFAULT '',
      home_team TEXT NOT NULL,
      away_team TEXT NOT NULL,
      home_logo_url TEXT,
      away_logo_url TEXT,
      kickoff_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      home_score INTEGER,
      away_score INTEGER,
      half_time_home INTEGER,
      half_time_away INTEGER,
      total_corners INTEGER,
      home_corners INTEGER,
      away_corners INTEGER,
      first_corner_team TEXT,
      yellow_cards INTEGER,
      red_cards INTEGER,
      scorers_json TEXT NOT NULL DEFAULT '[]',
      players_json TEXT NOT NULL DEFAULT '[]',
      player_profiles_json TEXT NOT NULL DEFAULT '[]',
      markets_json TEXT NOT NULL DEFAULT '[]',
      market_reasons_json TEXT NOT NULL DEFAULT '{}',
      odds_updated_at TEXT,
      odds_provider TEXT,
      settled_at TEXT,
      FOREIGN KEY (competition_id) REFERENCES football_competitions(id)
    );

    CREATE TABLE IF NOT EXISTS sports_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      selections_json TEXT NOT NULL,
      total_odds REAL NOT NULL,
      stake_fcfa INTEGER NOT NULL CHECK (stake_fcfa > 0),
      potential_win_fcfa INTEGER NOT NULL,
      payout_fcfa INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      idempotency_key TEXT NOT NULL UNIQUE,
      settled_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS admin_coupons (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      selections_json TEXT NOT NULL,
      total_odds REAL NOT NULL,
      suggested_stake INTEGER NOT NULL DEFAULT 500,
      active INTEGER NOT NULL DEFAULT 1,
      share_code TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupon_shares (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      ticket_id TEXT,
      admin_coupon_id TEXT,
      share_code TEXT NOT NULL UNIQUE,
      selections_json TEXT NOT NULL,
      total_odds REAL NOT NULL,
      stake_fcfa INTEGER NOT NULL DEFAULT 0,
      potential_win_fcfa INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIF',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OUVERTE',
      admin_response TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      attempt_key TEXT PRIMARY KEY,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_attempt_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cashout_requests (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      stake_fcfa INTEGER NOT NULL,
      potential_win_fcfa INTEGER NOT NULL,
      offered_amount_fcfa INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      admin_note TEXT,
      reference TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      FOREIGN KEY (ticket_id) REFERENCES sports_tickets(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      owner_user_id TEXT,
      type TEXT NOT NULL DEFAULT 'USER_REFERRAL',
      reward_fcfa INTEGER NOT NULL DEFAULT 50,
      active INTEGER NOT NULL DEFAULT 1,
      max_uses INTEGER,
      uses_count INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY,
      referrer_user_id TEXT NOT NULL,
      referred_user_id TEXT NOT NULL UNIQUE,
      promo_code TEXT NOT NULL,
      reward_fcfa INTEGER NOT NULL DEFAULT 50,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      rejection_reason TEXT,
      payout_reference TEXT,
      provider_tx_id TEXT,
      validated_by TEXT,
      validated_at TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (referrer_user_id) REFERENCES users(id),
      FOREIGN KEY (referred_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS bonus_withdrawals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      operator TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      amount_fcfa INTEGER NOT NULL CHECK (amount_fcfa > 0),
      reference TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      provider_tx_id TEXT,
      rejection_reason TEXT,
      admin_note TEXT,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read_at TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_deposits_user ON deposits(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_user ON sports_tickets(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_games_host ON game_sessions(host_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_user_id, created_at DESC);
  `);

  // Idempotent migrations for existing indufuku.db databases
  ensureColumn('users', 'suspended', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'suspended_reason', 'TEXT');
  ensureColumn('users', 'whatsapp', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'whatsapp_verified', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'account_status', "TEXT NOT NULL DEFAULT 'ACTIF'");
  ensureColumn('users', 'accepted_terms_at', 'TEXT');
  ensureColumn('users', 'promo_code', 'TEXT');
  ensureColumn('users', 'promo_code_active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'referred_by_user_id', 'TEXT');
  ensureColumn('users', 'referred_by_code', 'TEXT');
  ensureColumn('users', 'bonus_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'bonus_pending_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'bonus_validated_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'bonus_paid_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'admin_pin_hash', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('sessions', 'id', 'TEXT');
  ensureColumn('sessions', 'device_info', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sessions', 'ip_address', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sessions', 'last_active_at', 'TEXT');
  ensureColumn('sessions', 'is_admin_elevated', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sessions', 'admin_elevated_until', 'TEXT');

  ensureColumn('admin_config', 'casino_authorized', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('admin_config', 'cashout_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('admin_config', 'cashout_margin_percent', 'INTEGER NOT NULL DEFAULT 85');
  ensureColumn('admin_config', 'cashout_require_admin_approval', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('admin_config', 'referral_reward_fcfa', 'INTEGER NOT NULL DEFAULT 50');
  ensureColumn('admin_config', 'min_bonus_withdrawal_fcfa', 'INTEGER NOT NULL DEFAULT 3000');
  ensureColumn('admin_config', 'bonus_play_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('admin_config', 'require_kyc_for_referral', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('admin_config', 'manual_betting_mode', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('admin_config', 'regulatory_validated', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('operators', 'payment_link', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('operators', 'merchant_phone', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('deposits', 'user_tx_ref', 'TEXT');
  ensureColumn('deposits', 'proof_note', 'TEXT');
  ensureColumn('deposits', 'proof_image_data', 'TEXT');
  ensureColumn('deposits', 'submitted_by_user_at', 'TEXT');
  ensureColumn('deposits', 'admin_note', 'TEXT');
  ensureColumn('game_sessions', 'idempotency_key', 'TEXT');
  ensureColumn('football_competitions', 'sport_type', "TEXT NOT NULL DEFAULT 'FOOTBALL'");
  ensureColumn('football_competitions', 'edition', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('football_competitions', 'match_mode', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('football_matches', 'sport_type', "TEXT NOT NULL DEFAULT 'FOOTBALL'");
  ensureColumn('football_matches', 'edition', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('football_matches', 'match_mode', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('football_matches', 'home_logo_url', 'TEXT');
  ensureColumn('football_matches', 'away_logo_url', 'TEXT');
  ensureColumn('football_matches', 'player_profiles_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('football_matches', 'market_reasons_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('football_matches', 'odds_updated_at', 'TEXT');
  ensureColumn('football_matches', 'odds_provider', 'TEXT');
  ensureColumn('football_matches', 'is_virtual', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('football_matches', 'status_reason', 'TEXT');
  ensureColumn('football_matches', 'result_type', 'TEXT');
  ensureColumn('football_matches', 'is_live', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('football_matches', 'elapsed_time', 'TEXT');
  ensureColumn('football_matches', 'match_period', 'TEXT');
  ensureColumn('football_matches', 'live_events_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('football_matches', 'data_freshness_at', 'TEXT');
  ensureColumn('football_matches', 'source_provider', 'TEXT');
  ensureColumn('football_matches', 'control_mode', "TEXT NOT NULL DEFAULT 'AUTO'");
  ensureColumn('football_matches', 'market_locked', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('football_matches', 'lock_reason', 'TEXT');
  ensureColumn('football_matches', 'api_error_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('football_matches', 'last_api_error', 'TEXT');
  ensureColumn('football_matches', 'fallback_triggered_at', 'TEXT');
  ensureColumn('football_matches', 'approval_status', "TEXT NOT NULL DEFAULT 'APPROUVE'");
  ensureColumn('football_matches', 'source_proposal_id', 'TEXT');
  ensureColumn('football_matches', 'max_stake_fcfa', 'INTEGER');
  ensureColumn('football_matches', 'disabled_markets_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('football_matches', 'reliability_score', 'INTEGER');

  db.exec(`
    CREATE TABLE IF NOT EXISTS risk_alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'MEDIUM',
      reason TEXT NOT NULL,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_risk_alerts_created ON risk_alerts(created_at DESC);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_agent_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      interval_seconds INTEGER NOT NULL DEFAULT 120,
      batch_limit INTEGER NOT NULL DEFAULT 10,
      enabled_sports_json TEXT NOT NULL DEFAULT '["FOOTBALL","BASKETBALL","TENNIS","HOCKEY"]',
      use_gemini_search INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_agent_runs (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      trigger_type TEXT NOT NULL DEFAULT 'AUTO',
      sports_checked_json TEXT NOT NULL DEFAULT '[]',
      matches_found INTEGER NOT NULL DEFAULT 0,
      matches_imported INTEGER NOT NULL DEFAULT 0,
      matches_updated INTEGER NOT NULL DEFAULT 0,
      matches_rejected INTEGER NOT NULL DEFAULT 0,
      settled_tickets INTEGER NOT NULL DEFAULT 0,
      sources_count INTEGER NOT NULL DEFAULT 0,
      errors_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'SUCCESS',
      summary TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_ai_runs_started ON ai_agent_runs(started_at DESC);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS casino_rounds (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      game_type TEXT NOT NULL,
      stake_fcfa INTEGER NOT NULL CHECK (stake_fcfa > 0),
      multiplier REAL NOT NULL DEFAULT 1.0,
      payout_fcfa INTEGER NOT NULL DEFAULT 0,
      net_fcfa INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL DEFAULT '{}',
      summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      used_bonus_fcfa INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      settled_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_casino_user ON casino_rounds(user_id, created_at DESC);
  `);

  ensureColumn('sports_tickets', 'settlement_detail', 'TEXT');
  ensureColumn('sports_tickets', 'cashout_amount_fcfa', 'INTEGER');
  ensureColumn('sports_tickets', 'cashed_out_at', 'TEXT');
  ensureColumn('sports_tickets', 'cashout_status', "TEXT NOT NULL DEFAULT 'NONE'");
  ensureColumn('sports_tickets', 'used_bonus_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sports_tickets', 'bet_type', "TEXT NOT NULL DEFAULT 'SIMPLE'");
  ensureColumn('sports_tickets', 'system_size', 'INTEGER');
  ensureColumn('sports_tickets', 'combi_boost_percent', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sports_tickets', 'auto_cashout_fcfa', 'INTEGER');
  ensureColumn('sports_tickets', 'used_sandbox_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sports_tickets', 'condition_json', 'TEXT');
  ensureColumn('sports_tickets', 'hidden_by_user', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sports_tickets', 'booking_code', 'TEXT');

  ensureColumn('ai_agent_runs', 'duplicates_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'admin_role', 'TEXT');
  ensureColumn('users', 'kyc_document_image', 'TEXT');
  ensureColumn('users', 'sandbox_fcfa', 'INTEGER NOT NULL DEFAULT 50000');
  ensureColumn('users', 'loyalty_points', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'odds_format', "TEXT NOT NULL DEFAULT 'DECIMAL'");
  ensureColumn('users', 'odds_accept_policy', "TEXT NOT NULL DEFAULT 'NONE'");
  ensureColumn('users', 'favorite_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('users', 'anti_tilt_until', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS match_proposals (
      id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      external_id TEXT,
      sport_type TEXT NOT NULL DEFAULT 'FOOTBALL',
      competition_id TEXT NOT NULL,
      competition_name TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'International',
      home_team TEXT NOT NULL,
      away_team TEXT NOT NULL,
      home_logo_url TEXT,
      away_logo_url TEXT,
      kickoff_at TEXT NOT NULL,
      match_status TEXT NOT NULL DEFAULT 'SCHEDULED',
      source_provider TEXT NOT NULL DEFAULT 'IA Sportive',
      source_url TEXT,
      reliability_score INTEGER NOT NULL DEFAULT 60,
      reliability_label TEXT NOT NULL DEFAULT 'MOYENNE',
      raw_odds_json TEXT NOT NULL DEFAULT '{}',
      markets_json TEXT NOT NULL DEFAULT '[]',
      duplicate_of_id TEXT,
      coherence_warnings_json TEXT NOT NULL DEFAULT '[]',
      approval_status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      reviewed_by TEXT,
      reviewed_at TEXT,
      review_note TEXT,
      published_match_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_match_proposals_status ON match_proposals(approval_status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_match_proposals_fp ON match_proposals(fingerprint);

    CREATE TABLE IF NOT EXISTS match_decision_history (
      id TEXT PRIMARY KEY,
      proposal_id TEXT,
      match_id TEXT,
      actor_user_id TEXT NOT NULL,
      actor_username TEXT NOT NULL DEFAULT 'Admin',
      action TEXT NOT NULL,
      previous_status TEXT,
      next_status TEXT,
      note TEXT,
      changes_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_match_decision_created ON match_decision_history(created_at DESC);

    CREATE TABLE IF NOT EXISTS system_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS loto_grids (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      match_ids_json TEXT NOT NULL DEFAULT '[]',
      entry_fee_fcfa INTEGER NOT NULL DEFAULT 500,
      jackpot_fcfa INTEGER NOT NULL DEFAULT 250000,
      closes_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loto_entries (
      id TEXT PRIMARY KEY,
      grid_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      picks_json TEXT NOT NULL,
      stake_fcfa INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      payout_fcfa INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (grid_id) REFERENCES loto_grids(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS p2p_exchange_offers (
      id TEXT PRIMARY KEY,
      creator_user_id TEXT NOT NULL,
      acceptor_user_id TEXT,
      match_id TEXT NOT NULL,
      match_label TEXT NOT NULL,
      selection_label TEXT NOT NULL,
      side TEXT NOT NULL DEFAULT 'BACK',
      odds REAL NOT NULL,
      stake_fcfa INTEGER NOT NULL,
      liability_fcfa INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      winner_user_id TEXT,
      created_at TEXT NOT NULL,
      matched_at TEXT,
      settled_at TEXT,
      FOREIGN KEY (creator_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS private_leagues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      invite_code TEXT NOT NULL UNIQUE,
      owner_user_id TEXT NOT NULL,
      entry_fee_fcfa INTEGER NOT NULL DEFAULT 1000,
      pot_fcfa INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS private_league_members (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      bets_count INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT NOT NULL,
      UNIQUE(league_id, user_id),
      FOREIGN KEY (league_id) REFERENCES private_leagues(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS user_missions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      mission_code TEXT NOT NULL,
      claimed_at TEXT NOT NULL,
      reward_fcfa INTEGER NOT NULL DEFAULT 0,
      reward_points INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user_id, mission_code),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_match_predictions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      predicted_outcome TEXT NOT NULL,
      predicted_home_score INTEGER,
      predicted_away_score INTEGER,
      predicted_corners_total INTEGER,
      predicted_yellow_cards_total INTEGER,
      predicted_red_card INTEGER,
      predicted_half_time_outcome TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING',
      points_awarded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      settled_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (match_id) REFERENCES football_matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_loto_entries_user ON loto_entries(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_exchange_status ON p2p_exchange_offers(status, created_at DESC);
  `);

  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_game_sessions_idem ON game_sessions(idempotency_key) WHERE idempotency_key IS NOT NULL'
  );
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_promo_code ON users(promo_code) WHERE promo_code IS NOT NULL'
  );

  const now = new Date().toISOString();
  const isSuspiciousToken = (v: unknown) => {
    const s = String(v ?? '').trim();
    if (!s) return false;
    return (
      /^(AQ\.|AIza|sk-|sk_live_|sk_test_|pk_live_|ghp_|github_pat_|Bearer\s+|eyJ[A-Za-z0-9_-]{12,})/i.test(
        s
      ) || (!/\s/.test(s) && s.length >= 44 && /[A-Za-z0-9_-]{40,}/.test(s))
    );
  };
  const safeRegEntity = isSuspiciousToken(process.env.REGULATORY_ENTITY)
    ? 'INDUFUKU Gaming SARL'
    : process.env.REGULATORY_ENTITY?.trim() || 'INDUFUKU Gaming SARL';
  const safeRegLicense = isSuspiciousToken(process.env.REGULATORY_LICENSE_NUMBER)
    ? ''
    : process.env.REGULATORY_LICENSE_NUMBER?.trim() || '';
  const safeRegAuth = isSuspiciousToken(process.env.REGULATORY_AUTHORITY)
    ? 'Autorité Nationale de Régulation des Jeux'
    : process.env.REGULATORY_AUTHORITY?.trim() ||
      'Autorité Nationale de Régulation des Jeux';

  // Seed singleton financial config if missing & purge any accidentally pasted API tokens
  const configRow = db
    .prepare(
      'SELECT id, regulatory_entity, regulatory_license, regulatory_authority, regulatory_validated FROM admin_config WHERE id = 1'
    )
    .get() as
    | {
        id: number;
        regulatory_entity: string;
        regulatory_license: string;
        regulatory_authority: string;
        regulatory_validated: number;
      }
    | undefined;
  if (!configRow) {
    db.prepare(
      `INSERT INTO admin_config (
        id, min_bet_fcfa, min_deposit_fcfa, min_withdrawal_fcfa, max_withdrawal_fcfa,
        daily_win_cap_fcfa, assistance_fee_fcfa, min_age,
        regulatory_entity, regulatory_license, regulatory_authority, regulatory_validated,
        apk_download_url, casino_authorized, updated_at
      ) VALUES (1, 50, 150, 5000, 300000, 600000, 200, 18, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      safeRegEntity,
      safeRegLicense,
      safeRegAuth,
      safeRegLicense.length >= 3 ? 1 : 0,
      process.env.APK_DOWNLOAD_URL || '',
      now
    );
  } else {
    const cleanedEntity = isSuspiciousToken(configRow.regulatory_entity)
      ? safeRegEntity
      : configRow.regulatory_entity;
    const cleanedLicense = isSuspiciousToken(configRow.regulatory_license)
      ? ''
      : configRow.regulatory_license;
    const cleanedAuth = isSuspiciousToken(configRow.regulatory_authority)
      ? safeRegAuth
      : configRow.regulatory_authority;
    const cleanedValidated =
      cleanedLicense.trim().length >= 3 ? Number(configRow.regulatory_validated ?? 0) : 0;

    if (
      cleanedEntity !== configRow.regulatory_entity ||
      cleanedLicense !== configRow.regulatory_license ||
      cleanedAuth !== configRow.regulatory_authority ||
      cleanedValidated !== Number(configRow.regulatory_validated ?? 0)
    ) {
      db.prepare(
        `UPDATE admin_config SET
          regulatory_entity = ?, regulatory_license = ?, regulatory_authority = ?,
          regulatory_validated = ?, updated_at = ?
         WHERE id = 1`
      ).run(cleanedEntity, cleanedLicense, cleanedAuth, cleanedValidated, now);
    }
  }

  // Seed operators & keep official Wave / Orange Money links synced
  const seedOperators = [
    {
      id: 'wave',
      name: 'Wave',
      ussd: 'Paiement Marchand Wave Côte d’Ivoire',
      paymentLink: 'https://pay.wave.com/m/M_ci_AZuHMwU5nfB4/c/ci/',
      merchantPhone: '',
      instructions:
        'Ouvrez le lien officiel Wave ci-dessous pour régler le montant exact, puis revenez sur INDUFUKU et soumettez votre référence de transaction pour vérification.',
    },
    {
      id: 'orange_money',
      name: 'Orange Money',
      ussd: '#144*82# · 0712629007',
      paymentLink: '',
      merchantPhone: '0712629007',
      instructions:
        'Effectuez le transfert Orange Money vers le numéro officiel 0712629007 pour le montant exact, saisissez la référence de transaction et cliquez sur « J’ai effectué mon paiement ».',
    },
    {
      id: 'mtn_momo',
      name: 'MTN Mobile Money',
      ussd: '*133# / *126#',
      paymentLink: '',
      merchantPhone: '',
      instructions:
        'Validez la demande MTN MoMo reçue par USSD (*133# / *126#) ou soumettez votre référence de transaction pour vérification.',
    },
    {
      id: 'moov_money',
      name: 'Moov Money',
      ussd: '*155#',
      paymentLink: '',
      merchantPhone: '',
      instructions:
        'Validez le paiement Moov Money via *155# avec la référence unique affichée. Crédit effectué uniquement après confirmation réelle.',
    },
  ];

  const insertOp = db.prepare(
    `INSERT OR IGNORE INTO operators (id, name, enabled, ussd_code, deposit_instructions, payment_link, merchant_phone, updated_at)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
  );
  for (const op of seedOperators) {
    insertOp.run(
      op.id,
      op.name,
      op.ussd,
      op.instructions,
      op.paymentLink,
      op.merchantPhone,
      now
    );
  }

  // Ensure official Wave link and Orange Money merchant phone are set on existing DBs
  db.prepare(
    `UPDATE operators SET payment_link = ?, ussd_code = ?, deposit_instructions = ? WHERE id = 'wave'`
  ).run(
    'https://pay.wave.com/m/M_ci_AZuHMwU5nfB4/c/ci/',
    'Paiement Marchand Wave Côte d’Ivoire',
    seedOperators[0].instructions
  );
  db.prepare(
    `UPDATE operators SET merchant_phone = ?, ussd_code = ?, deposit_instructions = ? WHERE id = 'orange_money'`
  ).run(
    '0712629007',
    '#144*82# · 0712629007',
    seedOperators[1].instructions
  );

  // Seed official football, FIFA / EA SPORTS FC 24 & Esports competitions
  const competitions = [
    { id: 'ligue-1', name: 'Ligue 1', country: 'France', region: 'Europe', sportType: 'FOOTBALL', edition: 'Saison Officielle', matchMode: '11v11', extId: 61, fdCode: 'FL1' },
    { id: 'premier-league', name: 'Premier League', country: 'Angleterre', region: 'Europe', sportType: 'FOOTBALL', edition: 'Saison Officielle', matchMode: '11v11', extId: 39, fdCode: 'PL' },
    { id: 'la-liga', name: 'La Liga', country: 'Espagne', region: 'Europe', sportType: 'FOOTBALL', edition: 'Saison Officielle', matchMode: '11v11', extId: 140, fdCode: 'PD' },
    { id: 'bundesliga', name: 'Bundesliga', country: 'Allemagne', region: 'Europe', sportType: 'FOOTBALL', edition: 'Saison Officielle', matchMode: '11v11', extId: 78, fdCode: 'BL1' },
    { id: 'serie-a', name: 'Serie A', country: 'Italie', region: 'Europe', sportType: 'FOOTBALL', edition: 'Saison Officielle', matchMode: '11v11', extId: 135, fdCode: 'SA' },
    { id: 'champions-league', name: 'UEFA Champions League', country: 'Europe', region: 'International', sportType: 'FOOTBALL', edition: 'UEFA Officiel', matchMode: '11v11', extId: 2, fdCode: 'CL' },
    { id: 'europa-league', name: 'UEFA Europa League', country: 'Europe', region: 'International', sportType: 'FOOTBALL', edition: 'UEFA Officiel', matchMode: '11v11', extId: 3, fdCode: '' },
    { id: 'can', name: 'Coupe d’Afrique des Nations (CAN)', country: 'Afrique', region: 'Afrique', sportType: 'FOOTBALL', edition: 'CAF Officiel', matchMode: '11v11', extId: 6, fdCode: '' },
    { id: 'caf-cl', name: 'Ligue des champions de la CAF', country: 'Afrique', region: 'Afrique', sportType: 'FOOTBALL', edition: 'CAF Officiel', matchMode: '11v11', extId: 12, fdCode: '' },
    { id: 'caf-confed', name: 'Coupe de la Confédération CAF', country: 'Afrique', region: 'Afrique', sportType: 'FOOTBALL', edition: 'CAF Officiel', matchMode: '11v11', extId: 20, fdCode: '' },
    { id: 'ligue-1-ci', name: 'Ligue 1 Lonaci (Côte d’Ivoire)', country: 'Côte d’Ivoire', region: 'Afrique', sportType: 'FOOTBALL', edition: 'FIF Officiel', matchMode: '11v11', extId: 386, fdCode: '' },
    { id: 'elite-one-cm', name: 'Elite One (Cameroun)', country: 'Cameroun', region: 'Afrique', sportType: 'FOOTBALL', edition: 'FECAFOOT Officiel', matchMode: '11v11', extId: 407, fdCode: '' },
    { id: 'nba-usa', name: 'Basketball · NBA', country: 'États-Unis', region: 'International', sportType: 'BASKETBALL', edition: 'NBA Officiel', matchMode: '5v5', extId: 0, fdCode: 'nba' },
    { id: 'atp-tour', name: 'Tennis · Circuit ATP', country: 'International', region: 'International', sportType: 'TENNIS', edition: 'ATP Tour', matchMode: 'Simple', extId: 0, fdCode: 'atp' },
    { id: 'wta-tour', name: 'Tennis · Circuit WTA', country: 'International', region: 'International', sportType: 'TENNIS', edition: 'WTA Tour', matchMode: 'Simple', extId: 0, fdCode: 'wta' },
    { id: 'nhl-ice-hockey', name: 'Hockey · NHL', country: 'Amérique du Nord', region: 'International', sportType: 'HOCKEY', edition: 'NHL Officiel', matchMode: 'Glace', extId: 0, fdCode: 'nhl' },
    { id: 'volleyball-int', name: 'Volleyball · Ligue des Nations', country: 'International', region: 'International', sportType: 'VOLLEYBALL', edition: 'FIVB Officiel', matchMode: '6v6', extId: 0, fdCode: 'vb' },
    { id: 'ea-fc-24-pro', name: 'EA SPORTS FC 24 — FC Pro', country: 'International', region: 'International', sportType: 'FIFA', edition: 'EA SPORTS FC 24', matchMode: 'Club Pro 1v1', extId: 0, fdCode: '' },
    { id: 'fifa-virtual-4v4', name: 'FIFA Virtual 4v4 — Championnat', country: 'International', region: 'International', sportType: 'FIFA', edition: 'EA SPORTS FC 24', matchMode: '4v4 Virtuel', extId: 0, fdCode: '' },
    { id: 'echampions-league', name: 'eChampions League Esports', country: 'Europe', region: 'International', sportType: 'ESPORTS', edition: 'eSports Officiel', matchMode: 'Tournoi Pro', extId: 0, fdCode: '' },
  ];

  db.prepare(
    `INSERT OR IGNORE INTO ai_agent_config (
      id, enabled, interval_seconds, batch_limit, enabled_sports_json, use_gemini_search, updated_at
    ) VALUES (1, 0, 120, 10, '["FOOTBALL","BASKETBALL","TENNIS","HOCKEY"]', 1, ?)`
  ).run(now);

  const insertComp = db.prepare(
    `INSERT OR IGNORE INTO football_competitions (
      id, name, country, region, sport_type, edition, match_mode, external_api_id, football_data_code, enabled
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  for (const c of competitions) {
    insertComp.run(
      c.id,
      c.name,
      c.country,
      c.region,
      c.sportType,
      c.edition,
      c.matchMode,
      c.extId,
      c.fdCode
    );
  }

  // Mark FIFA & ESPORTS matches as virtual if not already flagged
  db.exec(
    "UPDATE football_matches SET is_virtual = 1 WHERE sport_type IN ('FIFA', 'ESPORTS') AND is_virtual = 0"
  );

  // Backfill unique session IDs and user promo codes for existing rows
  const missingSess = db
    .prepare('SELECT token_hash FROM sessions WHERE id IS NULL')
    .all() as Array<{ token_hash: string }>;
  for (const s of missingSess) {
    db.prepare('UPDATE sessions SET id = ?, last_active_at = COALESCE(last_active_at, created_at) WHERE token_hash = ?').run(
      `SES-${s.token_hash.slice(0, 12).toUpperCase()}`,
      s.token_hash
    );
  }

  const usersWithoutPromo = db
    .prepare("SELECT id FROM users WHERE promo_code IS NULL OR promo_code = ''")
    .all() as Array<{ id: string }>;
  for (const u of usersWithoutPromo) {
    const cleanSuffix = u.id.replace(/[^A-Z0-9]/gi, '').slice(-6).toUpperCase() || 'USER01';
    const promoCode = `IDF-${cleanSuffix}`;
    db.prepare('UPDATE users SET promo_code = ?, promo_code_active = 1 WHERE id = ?').run(
      promoCode,
      u.id
    );
    db.prepare(
      `INSERT OR IGNORE INTO promo_codes (id, code, owner_user_id, type, reward_fcfa, active, description, created_at)
       VALUES (?, ?, ?, 'USER_REFERRAL', 50, 1, 'Code de parrainage personnel', ?)`
    ).run(`PRM-${u.id}`, promoCode, u.id, now);
  }

  // Backfill SUPER_ADMIN sub-role for existing admin/developer accounts
  db.exec(
    "UPDATE users SET admin_role = 'SUPER_ADMIN' WHERE role IN ('admin', 'developer') AND (admin_role IS NULL OR TRIM(admin_role) = '')"
  );

  // Add play_only_fcfa & leaderboard_approved & play_only_used_fcfa columns safely (never drops or clears users)
  ensureColumn('users', 'play_only_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'leaderboard_approved', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'profile_protected', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'updated_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sports_tickets', 'play_only_used_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('game_sessions', 'play_only_used_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('game_sessions', 'guest_play_only_used_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('casino_rounds', 'play_only_used_fcfa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('match_proposals', 'submitted_by_user_id', 'TEXT');
  ensureColumn('match_proposals', 'submitted_by_username', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS manual_delete_authorizations (
      user_id TEXT PRIMARY KEY,
      authorized_by TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS block_automatic_user_deletion
    BEFORE DELETE ON users
    FOR EACH ROW
    WHEN NOT EXISTS (
      SELECT 1 FROM manual_delete_authorizations
      WHERE user_id = OLD.id AND expires_at >= datetime('now')
    )
    BEGIN
      SELECT RAISE(ABORT, 'Protection permanente : suppression automatique de profil utilisateur bloquée.');
    END;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS player_transfers (
      id TEXT PRIMARY KEY,
      from_user_id TEXT NOT NULL,
      from_username TEXT NOT NULL,
      to_user_id TEXT NOT NULL,
      to_username TEXT NOT NULL,
      amount_fcfa INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_player_transfers_from ON player_transfers(from_user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_player_transfers_to ON player_transfers(to_user_id, created_at);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role_tag TEXT NOT NULL DEFAULT 'PLAYER',
      avatar_url TEXT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages(created_at);

    CREATE TABLE IF NOT EXISTS ad_campaigns (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      target_url TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      budget_fcfa INTEGER NOT NULL,
      duration_hours INTEGER NOT NULL DEFAULT 24,
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      admin_note TEXT,
      approved_by_user_id TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status ON ad_campaigns(status, created_at);

    CREATE TABLE IF NOT EXISTS arcade_games (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      min_stake_fcfa INTEGER NOT NULL DEFAULT 50,
      max_stake_fcfa INTEGER NOT NULL DEFAULT 100000,
      house_edge_percent REAL NOT NULL DEFAULT 4.0,
      max_multiplier REAL NOT NULL DEFAULT 25.0,
      enabled INTEGER NOT NULL DEFAULT 1,
      plays_count INTEGER NOT NULL DEFAULT 0,
      total_wagered_fcfa INTEGER NOT NULL DEFAULT 0,
      total_paid_fcfa INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS arcade_rounds (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      funding_mode TEXT NOT NULL,
      stake_fcfa INTEGER NOT NULL,
      play_only_used_fcfa INTEGER NOT NULL DEFAULT 0,
      multiplier REAL NOT NULL DEFAULT 0,
      payout_fcfa INTEGER NOT NULL DEFAULT 0,
      net_fcfa INTEGER NOT NULL DEFAULT 0,
      points_earned INTEGER NOT NULL DEFAULT 0,
      won INTEGER NOT NULL DEFAULT 0,
      choice_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_arcade_rounds_user ON arcade_rounds(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_arcade_rounds_game ON arcade_rounds(game_id, created_at);
  `);

  const seedArcade = db.prepare(`
    INSERT OR IGNORE INTO arcade_games (
      id, title, category, description, min_stake_fcfa, max_stake_fcfa, house_edge_percent, max_multiplier, enabled, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  const arcadeList: Array<[string, string, string, string, number, number, number, number]> = [
    ['PENALTY_SHOOTOUT', 'Tir au But Pro', 'SPORT', 'Choisissez l’angle du tir face au gardien pour doubler ou multiplier votre mise.', 50, 100000, 4, 4.5],
    ['DICE_DUEL', 'Duel de Dés', 'DICE', 'Prédisez Plus, Moins ou Égalité sur deux dés lancés en direct.', 50, 100000, 3.5, 5.5],
    ['ROCK_PAPER_SCISSORS', 'Pierre-Feuille-Ciseaux', 'DUEL', 'Affrontez le serveur en manche sèche (x1.92) avec équité CSPRNG.', 50, 100000, 4, 1.92],
    ['COIN_FLIP', 'Pile ou Face Pro', 'CLASSIC', 'Pile ou Face haute fréquence avec gain net instantané x1.94.', 50, 150000, 3, 1.94],
    ['PLINKO', 'Plinko Multi', 'ARCADE', 'Lâchez la bille selon votre niveau de risque (Bas, Moyen, Élevé) jusqu’à x16.', 50, 100000, 4, 16],
    ['FORTUNE_WHEEL', 'Roue de la Fortune', 'WHEEL', 'Tournez la roue multiplicateur (0x à 10x) à tirage vérifiable.', 50, 100000, 4.5, 10],
    ['KENO', 'Kéno Express', 'NUMBERS', 'Sélectionnez 1 à 5 numéros sur 20 et touchez jusqu’à x20.', 50, 100000, 4.5, 20],
    ['HI_LO', 'Plus ou Moins Cartes', 'CARDS', 'Devinez si la prochaine carte tirée est supérieure ou inférieure.', 50, 100000, 4, 6],
    ['VAULT_HEIST', 'Braquage du Coffre', 'STRATEGY', 'Choisissez un coffre blindé (3 ou 5 portes) sans déclencher l’alarme.', 50, 100000, 4, 4.75],
    ['TURBO_RACE', 'Course Turbo', 'RACING', 'Misez sur le bolide vainqueur parmi 4 pistes à cotes dynamiques.', 50, 100000, 4, 3.8],
    ['LIMBO', 'Limbo Cible', 'CRASH', 'Fixez votre multiplicateur cible (1.20x à 25x) et battez le tirage.', 50, 100000, 4, 25],
    ['TOWER_CLIMB', 'Tour Montante', 'STRATEGY', 'Grimpez de 1 à 5 étages en évitant les pièges pour booster le gain.', 50, 100000, 4, 9.5],
    ['SCRATCH_CARD', 'Ticket à Gratter', 'INSTANT', 'Révélez 3 symboles gagnants instantanément sur votre ticket.', 50, 100000, 5, 12],
    ['BACCARAT', 'Baccarat Express', 'CARDS', 'Misez Joueur, Banque ou Égalité (x8) sur un tirage à 2 cartes.', 50, 150000, 3.5, 8],
    ['SPORTS_QUIZ', 'Quiz Chronométré Sport', 'QUIZ', 'Répondez juste à une question tactique sport en temps réel pour gagner x1.85.', 50, 50000, 5, 1.85],
  ];
  for (const g of arcadeList) {
    seedArcade.run(g[0], g[1], g[2], g[3], g[4], g[5], g[6], g[7], now);
  }

  // One-time complete wipe of ALL existing matches (demo/static/auto-generated/old fixtures)
  // STRICTLY PRESERVING users, wallets, financial transactions, tickets, claims, config, operators & non-match games
  const migrationKey = 'purge_all_legacy_matches_v6';
  const migrated = db
    .prepare('SELECT name FROM system_migrations WHERE name = ?')
    .get(migrationKey);
  if (!migrated) {
    runAtomic(() => {
      db.prepare('DELETE FROM football_matches').run();
      db.prepare('DELETE FROM match_proposals').run();
      db.prepare('DELETE FROM match_decision_history').run();
      db.prepare("DELETE FROM admin_coupons WHERE id LIKE 'cpn-%'").run();
      db.prepare("DELETE FROM loto_grids WHERE id = 'LOTO-UCL-01'").run();
      db.prepare(
        'INSERT INTO system_migrations (name, applied_at) VALUES (?, ?)'
      ).run(migrationKey, now);
    });
  }

  // Non-destructive columns for the 10 sports analytics modules & AI insights
  const analyticsMatchColumns: Array<[string, string]> = [
    ['yellow_cards_home', 'INTEGER'],
    ['yellow_cards_away', 'INTEGER'],
    ['red_cards_home', 'INTEGER'],
    ['red_cards_away', 'INTEGER'],
    ['possession_home', 'INTEGER'],
    ['possession_away', 'INTEGER'],
    ['shots_on_target_home', 'INTEGER'],
    ['shots_on_target_away', 'INTEGER'],
    ['team_stats_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['h2h_history_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['performance_analysis', 'TEXT'],
    ['predicted_outcome', 'TEXT'],
    ['predicted_score', 'TEXT'],
    ['confidence_level', 'TEXT'],
    ['confidence_percent', 'INTEGER'],
    ['data_sources_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['last_refreshed_at', 'TEXT'],
  ];
  for (const [col, def] of analyticsMatchColumns) {
    ensureColumn('football_matches', col, def);
    ensureColumn('match_proposals', col, def);
  }
  ensureColumn('match_proposals', 'home_score', 'INTEGER');
  ensureColumn('match_proposals', 'away_score', 'INTEGER');
  ensureColumn('match_proposals', 'half_time_home', 'INTEGER');
  ensureColumn('match_proposals', 'half_time_away', 'INTEGER');
  ensureColumn('match_proposals', 'corners_home', 'INTEGER');
  ensureColumn('match_proposals', 'corners_away', 'INTEGER');

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_match_predictions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      match_label TEXT NOT NULL,
      competition_name TEXT NOT NULL DEFAULT '',
      kickoff_at TEXT NOT NULL DEFAULT '',
      predicted_outcome TEXT NOT NULL,
      predicted_score_home INTEGER,
      predicted_score_away INTEGER,
      predicted_total_corners INTEGER,
      predicted_yellow_cards INTEGER,
      predicted_red_cards INTEGER,
      predicted_half_time TEXT,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
      points_earned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      settled_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_predictions_user ON user_match_predictions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_predictions_match ON user_match_predictions(match_id, created_at DESC);
  `);

  // Ensure automated periodic backup on startup (throttled to 6 hours) without touching pre-update backups
  try {
    const existingAuto = listDatabaseBackups().filter((b) => !b.isPreUpdate);
    const latestMs = existingAuto[0] ? new Date(existingAuto[0].createdAt).getTime() : 0;
    if (!latestMs || Date.now() - latestMs > 6 * 3600 * 1000) {
      createAutomatedDatabaseBackup('startup');
    }
  } catch (backupErr) {
    console.warn('Automated startup DB backup skipped:', backupErr);
  }
}

export function listDatabaseBackups(): DatabaseBackupInfo[] {
  fs.mkdirSync(backupsDir, { recursive: true });
  const files = fs
    .readdirSync(backupsDir)
    .filter((f) => f.endsWith('.db'));

  return files
    .map((filename) => {
      const fullPath = path.join(backupsDir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        isPreUpdate: filename.startsWith('pre-update-'),
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function createAutomatedDatabaseBackup(reason = 'manual'): DatabaseBackupInfo {
  fs.mkdirSync(backupsDir, { recursive: true });
  const safeReason = String(reason || 'manual').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 24);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `auto-backup-${safeReason}-${stamp}.db`;
  const targetPath = path.join(backupsDir, filename);
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);

  // Prune only automated backups older than the latest 10 (NEVER delete pre-update-* files)
  const autoFiles = fs
    .readdirSync(backupsDir)
    .filter((f) => f.startsWith('auto-backup-') && f.endsWith('.db'))
    .map((f) => ({
      name: f,
      mtime: fs.statSync(path.join(backupsDir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const stale of autoFiles.slice(10)) {
    try {
      fs.unlinkSync(path.join(backupsDir, stale.name));
    } catch {
      // ignore
    }
  }

  const stat = fs.statSync(targetPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
    isPreUpdate: false,
  };
}

export function writeAuditLog(params: {
  actorUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): void {
  const id = `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.actorUserId,
    params.action,
    params.targetType,
    params.targetId,
    JSON.stringify(params.details ?? {}),
    params.ipAddress ?? '',
    new Date().toISOString()
  );
}
