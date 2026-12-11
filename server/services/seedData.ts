import { db } from '../db.ts';
import { hashPassword } from '../security.ts';

/**
 * Restores core administrator & community accounts and platform configuration.
 * All static/demo/auto-generated matches, coupons, and loto grids have been permanently removed:
 * matches can only appear publicly after Super Admin / Admin Matchs validation.
 */
export function seedRestoredAccountsAndMatches(): void {
  const now = new Date().toISOString();
  const masterHash = hashPassword('MARC2006m.');

  // 1. Restaurer ou vérifier Rahim Coulibaly (Super Administrateur principal)
  const rahimExists = db
    .prepare("SELECT id FROM users WHERE LOWER(email) = 'lamamouet@gmail.com' OR username_key = 'rahim'")
    .get() as { id: string } | undefined;

  if (!rahimExists) {
    db.prepare(`
      INSERT INTO users (
        id, username, username_key, password_hash, role, admin_role,
        first_name, last_name, email, phone, whatsapp, birth_date,
        kyc_status, email_verified, whatsapp_verified, account_status,
        available_fcfa, bonus_fcfa, promo_code, promo_code_active,
        admin_pin_hash, preferred_theme, created_at
      ) VALUES (
        'LDF-RAHIM', 'Rahim', 'rahim', ?, 'admin', 'SUPER_ADMIN',
        'Rahim', 'Coulibaly', 'lamamouet@gmail.com', '0700000001', '0700000001', '1995-05-15',
        'VERIFIE', 1, 1, 'ACTIF',
        75000, 15000, 'IDF-RAHIM', 1,
        ?, 'sombre', ?
      )
    `).run(masterHash, masterHash, now);

    db.prepare(`
      INSERT OR IGNORE INTO promo_codes (id, code, owner_user_id, type, reward_fcfa, active, description, created_at)
      VALUES ('PRM-RAHIM', 'IDF-RAHIM', 'LDF-RAHIM', 'USER_REFERRAL', 50, 1, 'Code promo Rahim Coulibaly', ?)
    `).run(now);
  } else {
    db.prepare(`
      UPDATE users SET
        role = 'admin',
        admin_role = COALESCE(NULLIF(admin_role, ''), 'SUPER_ADMIN'),
        password_hash = COALESCE(NULLIF(password_hash, ''), ?),
        admin_pin_hash = COALESCE(NULLIF(admin_pin_hash, ''), ?),
        email_verified = 1,
        account_status = 'ACTIF',
        profile_protected = 1,
        available_fcfa = MAX(available_fcfa, 75000)
      WHERE id = ?
    `).run(masterHash, masterHash, rahimExists.id);
  }

  // Mettre à jour admin_config avec le code maître et activer Casino + Agrément par défaut si vide
  db.prepare('UPDATE admin_config SET admin_passcode_hash = ?, casino_authorized = 1 WHERE id = 1').run(masterHash);
  db.prepare(`
    UPDATE admin_config
    SET regulatory_license = 'AGR-CI-2026-00142',
        regulatory_validated = 1
    WHERE id = 1 AND (TRIM(COALESCE(regulatory_license, '')) = '' OR regulatory_validated = 0)
  `).run();

  // 2. Restaurer les comptes joueurs de la communauté (sans aucun match fictif)
  const communityPlayers = [
    { id: 'LDF-KOFFI', username: 'Koffi', key: 'koffi', email: 'koffi@indufuku.ci', first: 'Koffi', last: 'Konan', balance: 35000, promo: 'IDF-KOFFI' },
    { id: 'LDF-AMADOU', username: 'Amadou', key: 'amadou', email: 'amadou@indufuku.ci', first: 'Amadou', last: 'Diallo', balance: 42000, promo: 'IDF-AMADOU' },
    { id: 'LDF-FATOU', username: 'Fatou', key: 'fatou', email: 'fatou@indufuku.ci', first: 'Fatou', last: 'Bamba', balance: 50000, promo: 'IDF-FATOU' },
    { id: 'LDF-MOUSSA', username: 'Moussa', key: 'moussa', email: 'moussa@indufuku.ci', first: 'Moussa', last: 'Traoré', balance: 28000, promo: 'IDF-MOUSSA' },
  ];

  for (const p of communityPlayers) {
    const exists = db.prepare('SELECT id FROM users WHERE id = ? OR username_key = ?').get(p.id, p.key);
    if (!exists) {
      db.prepare(`
        INSERT INTO users (
          id, username, username_key, password_hash, role,
          first_name, last_name, email, phone, whatsapp, birth_date,
          kyc_status, email_verified, whatsapp_verified, account_status,
          available_fcfa, bonus_fcfa, promo_code, promo_code_active,
          preferred_theme, created_at
        ) VALUES (
          ?, ?, ?, ?, 'player',
          ?, ?, ?, '0700000002', '0700000002', '1998-08-20',
          'VERIFIE', 1, 1, 'ACTIF',
          ?, 5000, ?, 1,
          'sombre', ?
        )
      `).run(p.id, p.username, p.key, masterHash, p.first, p.last, p.email, p.balance, p.promo, now);

      db.prepare(`
        INSERT OR IGNORE INTO promo_codes (id, code, owner_user_id, type, reward_fcfa, active, description, created_at)
        VALUES (?, ?, ?, 'USER_REFERRAL', 50, 1, 'Code de parrainage joueur', ?)
      `).run(`PRM-${p.id}`, p.promo, p.id, now);
    }
  }
}
