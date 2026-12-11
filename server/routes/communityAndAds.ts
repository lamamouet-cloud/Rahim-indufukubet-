import crypto from 'node:crypto';
import { Router } from 'express';
import type {
  FootballOddsSelection,
  MarketCategoryId,
  SportDivision,
} from '../../src/types/game.ts';
import { db, runAtomic, writeAuditLog } from '../db.ts';
import {
  type AuthedRequest,
  requireAdminRole,
  requireAuth,
  sanitizeUserRow,
} from '../security.ts';
import { upsertMatchProposal } from '../services/matchProposals.ts';
import { createNotification } from '../services/messaging.ts';
import { applyLedgerMovement } from '../services/wallet.ts';
import { getOnlineUsersSummary, pushRealtimeEvent } from '../ws.ts';

export const communityAndAdsRouter = Router();

const VALID_SPORTS: SportDivision[] = [
  'FOOTBALL',
  'BASKETBALL',
  'TENNIS',
  'VOLLEYBALL',
  'HOCKEY',
  'ESPORTS',
  'FIFA',
];

const VALID_CATEGORIES: MarketCategoryId[] = [
  'MATCH_RESULT',
  'DOUBLE_CHANCE',
  'GOALS',
  'BTTS',
  'CORNERS',
  'CARDS',
  'PLAYERS',
];

// === PROPOSITIONS DE MATCHS & COTES PAR LES JOUEURS (TOUJOURS EN_ATTENTE POUR VALIDATION ADMIN) ===

communityAndAdsRouter.post(
  '/proposals/submit',
  requireAuth,
  (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userId = String(user.id);
    const username = String(user.username);
    const b = req.body ?? {};

    const homeTeam = String(b.homeTeam ?? '').trim();
    const awayTeam = String(b.awayTeam ?? '').trim();
    const competitionName = String(b.competitionName ?? '').trim() || 'Compétition Internationale';
    const kickoffAtRaw = String(b.kickoffAt ?? '').trim();
    const sportType: SportDivision = VALID_SPORTS.includes(b.sportType)
      ? b.sportType
      : 'FOOTBALL';

    if (homeTeam.length < 2 || awayTeam.length < 2) {
      res.status(400).json({ error: 'Les noms des deux équipes sont requis.' });
      return;
    }
    if (homeTeam.toLowerCase() === awayTeam.toLowerCase()) {
      res.status(400).json({ error: 'Les deux équipes doivent être différentes.' });
      return;
    }

    const kickoffDate = new Date(kickoffAtRaw);
    if (!kickoffAtRaw || Number.isNaN(kickoffDate.getTime())) {
      res.status(400).json({ error: 'Date et heure du coup d’envoi invalides.' });
      return;
    }

    const rawCustomMarkets = Array.isArray(b.customMarkets) ? b.customMarkets : [];
    const nowIso = new Date().toISOString();
    const matchLabel = `${homeTeam} vs ${awayTeam}`;
    const markets: FootballOddsSelection[] = [];

    const pushMarket = (
      category: MarketCategoryId,
      marketName: string,
      selectionLabel: string,
      oddsVal: unknown
    ) => {
      const odds = Number(oddsVal);
      if (marketName && selectionLabel && Number.isFinite(odds) && odds > 1.001 && odds <= 1000) {
        markets.push({
          matchId: '',
          matchLabel,
          competitionName,
          kickoffAt: kickoffDate.toISOString(),
          category,
          marketName: marketName.trim(),
          selectionLabel: selectionLabel.trim(),
          odds: Math.round(odds * 1000) / 1000,
          updatedAt: nowIso,
        });
      }
    };

    if (b.homeOdd) pushMarket('MATCH_RESULT', 'Résultat final (1N2)', `Victoire ${homeTeam} (1)`, b.homeOdd);
    if (b.drawOdd) pushMarket('MATCH_RESULT', 'Résultat final (1N2)', 'Match nul (N)', b.drawOdd);
    if (b.awayOdd) pushMarket('MATCH_RESULT', 'Résultat final (1N2)', `Victoire ${awayTeam} (2)`, b.awayOdd);

    for (const cm of rawCustomMarkets.slice(0, 60)) {
      if (!cm) continue;
      const cat: MarketCategoryId = VALID_CATEGORIES.includes(cm.category)
        ? cm.category
        : 'MATCH_RESULT';
      pushMarket(cat, String(cm.marketName ?? ''), String(cm.selectionLabel ?? ''), cm.odds);
    }

    if (markets.length === 0) {
      res.status(400).json({ error: 'Ajoutez au moins une cote valide (> 1.01) pour votre proposition.' });
      return;
    }

    const result = upsertMatchProposal({
      sportType,
      competitionName,
      country: String(b.country ?? 'International').trim(),
      homeTeam,
      awayTeam,
      homeLogoUrl: b.homeLogoUrl ? String(b.homeLogoUrl).trim() : null,
      awayLogoUrl: b.awayLogoUrl ? String(b.awayLogoUrl).trim() : null,
      kickoffAt: kickoffDate.toISOString(),
      matchStatus: 'SCHEDULED',
      sourceProvider: `Proposition Joueur (${username})`,
      markets,
      rawOdds: rawCustomMarkets,
    });

    db.prepare(
      'UPDATE match_proposals SET submitted_by_user_id = ?, submitted_by_username = ? WHERE id = ?'
    ).run(userId, username, result.proposalId);

    writeAuditLog({
      actorUserId: userId,
      action: 'PLAYER_MATCH_PROPOSAL_SUBMITTED',
      targetType: 'match_proposal',
      targetId: result.proposalId,
      details: { homeTeam, awayTeam, competitionName, marketsCount: markets.length },
      ipAddress: req.ip,
    });

    pushRealtimeEvent('ALL', 'admin:proposal-submitted', {
      proposalId: result.proposalId,
      submittedBy: username,
      matchLabel,
    });

    res.status(201).json({
      ok: true,
      proposalId: result.proposalId,
      outcome: result.outcome,
      message: 'Proposition enregistrée et soumise à la validation de l’administrateur.',
    });
  }
);

communityAndAdsRouter.get('/proposals/mine', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const rows = db
    .prepare(
      `SELECT * FROM match_proposals
       WHERE submitted_by_user_id = ?
       ORDER BY created_at DESC LIMIT 40`
    )
    .all(userId) as Record<string, unknown>[];

  res.json({
    proposals: rows.map((r) => ({
      id: String(r.id),
      sportType: String(r.sport_type),
      competitionName: String(r.competition_name),
      homeTeam: String(r.home_team),
      awayTeam: String(r.away_team),
      kickoffAt: String(r.kickoff_at),
      approvalStatus: String(r.approval_status),
      reviewNote: r.review_note ? String(r.review_note) : null,
      markets: JSON.parse(String(r.markets_json || '[]')),
      createdAt: String(r.created_at),
    })),
  });
});

// === ESPACE HORS JEU : CLASSEMENT VALIDÉ, STATISTIQUES JOUEURS, COUPONS & OFFICIELS ADMIN ===

communityAndAdsRouter.get('/community/overview', requireAuth, (_req: AuthedRequest, res) => {
  const playerRows = db
    .prepare(
      `SELECT id, username, avatar_url, rank_title, free_points, loyalty_points,
              total_wins, total_losses, total_games, total_won_fcfa, total_correct, total_answered, created_at
       FROM users
       WHERE suspended = 0 AND COALESCE(leaderboard_approved, 1) = 1
       ORDER BY total_won_fcfa DESC, total_wins DESC, free_points DESC
       LIMIT 60`
    )
    .all() as Record<string, unknown>[];

  const ticketRows = db
    .prepare(
      `SELECT id, user_id, selections_json, total_odds, stake_fcfa, potential_win_fcfa,
              payout_fcfa, status, bet_type, booking_code, created_at
       FROM sports_tickets
       WHERE COALESCE(used_sandbox_fcfa, 0) = 0 AND COALESCE(hidden_by_user, 0) = 0
       ORDER BY created_at DESC
       LIMIT 250`
    )
    .all() as Record<string, unknown>[];

  const ticketsByUser = new Map<string, Array<Record<string, unknown>>>();
  for (const t of ticketRows) {
    const uid = String(t.user_id);
    const list = ticketsByUser.get(uid) ?? [];
    if (list.length < 8) {
      list.push({
        id: String(t.id),
        selections: JSON.parse(String(t.selections_json || '[]')),
        totalOdds: Number(t.total_odds),
        stakeFcfa: Number(t.stake_fcfa),
        potentialWinFcfa: Number(t.potential_win_fcfa),
        payoutFcfa: Number(t.payout_fcfa),
        status: String(t.status),
        betType: String(t.bet_type ?? 'SIMPLE'),
        bookingCode: t.booking_code ? String(t.booking_code) : null,
        createdAt: String(t.created_at),
      });
      ticketsByUser.set(uid, list);
    }
  }

  const players = playerRows.map((u) => {
    const uid = String(u.id);
    const games = Number(u.total_games ?? 0);
    const wins = Number(u.total_wins ?? 0);
    return {
      id: uid,
      username: String(u.username),
      avatarUrl: u.avatar_url ? String(u.avatar_url) : null,
      rank: String(u.rank_title ?? 'Débutant'),
      freePoints: Number(u.free_points ?? 0),
      loyaltyPoints: Number(u.loyalty_points ?? 0),
      totalWins: wins,
      totalLosses: Number(u.total_losses ?? 0),
      totalGames: games,
      winRate: games > 0 ? Math.round((wins / games) * 100) : 0,
      totalWonFcfa: Number(u.total_won_fcfa ?? 0),
      recentCoupons: ticketsByUser.get(uid) ?? [],
    };
  });

  const adminCoupons = (
    db
      .prepare('SELECT * FROM admin_coupons WHERE active = 1 ORDER BY created_at DESC LIMIT 30')
      .all() as Record<string, unknown>[]
  ).map((c) => ({
    id: String(c.id),
    title: String(c.title),
    description: String(c.description ?? ''),
    selections: JSON.parse(String(c.selections_json || '[]')),
    totalOdds: Number(c.total_odds),
    suggestedStake: Number(c.suggested_stake ?? 500),
    active: Boolean(c.active),
    shareCode: String(c.share_code),
    createdBy: String(c.created_by),
    createdAt: String(c.created_at),
  }));

  const nowIso = new Date().toISOString();
  const activeAds = (
    db
      .prepare(
        `SELECT * FROM ad_campaigns
         WHERE status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(nowIso) as Record<string, unknown>[]
  ).map((ad) => ({
    id: String(ad.id),
    userId: String(ad.user_id),
    username: String(ad.username),
    title: String(ad.title),
    description: String(ad.description),
    targetUrl: String(ad.target_url ?? ''),
    imageUrl: ad.image_url ? String(ad.image_url) : null,
    budgetFcfa: Number(ad.budget_fcfa),
    durationHours: Number(ad.duration_hours ?? 24),
    status: String(ad.status),
    createdAt: String(ad.created_at),
    expiresAt: ad.expires_at ? String(ad.expires_at) : null,
  }));

  const online = getOnlineUsersSummary();

  res.json({
    players,
    adminCoupons,
    activeAds,
    onlineCount: online.count,
    onlineUsers: online.users,
  });
});

// === CHAT EN TEMPS RÉEL ENTRE UTILISATEURS CONNECTÉS ===

communityAndAdsRouter.get('/chat/messages', requireAuth, (_req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 80')
    .all() as Record<string, unknown>[];

  const messages = rows.reverse().map((m) => ({
    id: String(m.id),
    userId: String(m.user_id),
    username: String(m.username),
    roleTag: String(m.role_tag) as 'ADMIN' | 'PLAYER',
    avatarUrl: m.avatar_url ? String(m.avatar_url) : null,
    message: String(m.message),
    createdAt: String(m.created_at),
  }));

  res.json({ messages, online: getOnlineUsersSummary() });
});

communityAndAdsRouter.post('/chat/messages', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const userId = String(user.id);
  const username = String(user.username);
  const roleTag: 'ADMIN' | 'PLAYER' =
    user.role === 'admin' || user.role === 'developer' ? 'ADMIN' : 'PLAYER';
  const cleanMessage = String(req.body?.message ?? '').trim();

  if (!cleanMessage) {
    res.status(400).json({ error: 'Le message ne peut pas être vide.' });
    return;
  }
  if (cleanMessage.length > 400) {
    res.status(400).json({ error: 'Message limité à 400 caractères maximum.' });
    return;
  }

  const msgId = `MSG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();
  const avatarUrl = user.avatar_url ? String(user.avatar_url) : null;

  db.prepare(
    `INSERT INTO chat_messages (id, user_id, username, role_tag, avatar_url, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(msgId, userId, username, roleTag, avatarUrl, cleanMessage, createdAt);

  const payload = {
    id: msgId,
    userId,
    username,
    roleTag,
    avatarUrl,
    message: cleanMessage,
    createdAt,
  };

  pushRealtimeEvent('ALL', 'chat:message', payload);
  res.status(201).json({ message: payload });
});

communityAndAdsRouter.delete(
  '/admin/chat/messages/:id',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    db.prepare('DELETE FROM chat_messages WHERE id = ?').run(msgId);
    writeAuditLog({
      actorUserId: String(req.authUser!.id),
      action: 'CHAT_MESSAGE_DELETED',
      targetType: 'chat_message',
      targetId: msgId,
      ipAddress: req.ip,
    });
    pushRealtimeEvent('ALL', 'chat:deleted', { id: msgId });
    res.json({ ok: true });
  }
);

// === ESPACE INDIVIDUEL DIFFUSION & PUBLICITÉS PAYANTES ===

communityAndAdsRouter.get('/ads', requireAuth, (req: AuthedRequest, res) => {
  const userId = String(req.authUser!.id);
  const nowIso = new Date().toISOString();

  const myRows = db
    .prepare('SELECT * FROM ad_campaigns WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(userId) as Record<string, unknown>[];
  const activeRows = db
    .prepare(
      `SELECT * FROM ad_campaigns
       WHERE status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY created_at DESC LIMIT 20`
    )
    .all(nowIso) as Record<string, unknown>[];

  const mapAd = (ad: Record<string, unknown>) => ({
    id: String(ad.id),
    userId: String(ad.user_id),
    username: String(ad.username),
    title: String(ad.title),
    description: String(ad.description),
    targetUrl: String(ad.target_url ?? ''),
    imageUrl: ad.image_url ? String(ad.image_url) : null,
    budgetFcfa: Number(ad.budget_fcfa),
    durationHours: Number(ad.duration_hours ?? 24),
    status: String(ad.status),
    adminNote: ad.admin_note ? String(ad.admin_note) : null,
    createdAt: String(ad.created_at),
    expiresAt: ad.expires_at ? String(ad.expires_at) : null,
  });

  res.json({
    myCampaigns: myRows.map(mapAd),
    activeCampaigns: activeRows.map(mapAd),
  });
});

communityAndAdsRouter.post('/ads', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const userId = String(user.id);
  const username = String(user.username);
  const b = req.body ?? {};

  const title = String(b.title ?? '').trim();
  const description = String(b.description ?? '').trim();
  const targetUrl = String(b.targetUrl ?? '').trim();
  const imageUrl = b.imageUrl ? String(b.imageUrl).trim() : null;
  const budgetFcfa = Math.floor(Number(b.budgetFcfa) || 0);
  const durationHours = Math.max(12, Math.min(720, Math.floor(Number(b.durationHours) || 24)));

  if (title.length < 3 || description.length < 6) {
    res.status(400).json({ error: 'Titre (min 3 car.) et message publicitaire (min 6 car.) requis.' });
    return;
  }
  if (budgetFcfa < 500) {
    res.status(400).json({ error: 'Le budget minimum de diffusion publicitaire est de 500 FCFA.' });
    return;
  }

  const adId = `ADS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();

  try {
    runAtomic(() => {
      applyLedgerMovement({
        userId,
        type: 'AD_CAMPAIGN_PAYMENT',
        ledgerAmountFcfa: budgetFcfa,
        availableDelta: -budgetFcfa,
        lockedDelta: 0,
        reference: adId,
        metadata: { title, durationHours },
      });

      db.prepare(
        `INSERT INTO ad_campaigns (
          id, user_id, username, title, description, target_url, image_url,
          budget_fcfa, duration_hours, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'EN_ATTENTE', ?)`
      ).run(adId, userId, username, title, description, targetUrl, imageUrl, budgetFcfa, durationHours, createdAt);
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Solde principal insuffisant.' });
    return;
  }

  writeAuditLog({
    actorUserId: userId,
    action: 'AD_CAMPAIGN_SUBMITTED',
    targetType: 'ad_campaign',
    targetId: adId,
    details: { title, budgetFcfa, durationHours },
    ipAddress: req.ip,
  });
  pushRealtimeEvent('ALL', 'ad:updated', { adId, status: 'EN_ATTENTE' });

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  res.status(201).json({
    ok: true,
    adId,
    user: sanitizeUserRow(freshUser, req.authSession),
    message: 'Campagne publicitaire soumise et payée, en attente d’approbation Administrateur.',
  });
});

communityAndAdsRouter.get(
  '/admin/ads',
  requireAdminRole(['MODERATEUR']),
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM ad_campaigns ORDER BY created_at DESC LIMIT 120')
      .all() as Record<string, unknown>[];
    res.json({
      ads: rows.map((ad) => ({
        id: String(ad.id),
        userId: String(ad.user_id),
        username: String(ad.username),
        title: String(ad.title),
        description: String(ad.description),
        targetUrl: String(ad.target_url ?? ''),
        imageUrl: ad.image_url ? String(ad.image_url) : null,
        budgetFcfa: Number(ad.budget_fcfa),
        durationHours: Number(ad.duration_hours ?? 24),
        status: String(ad.status),
        adminNote: ad.admin_note ? String(ad.admin_note) : null,
        createdAt: String(ad.created_at),
        expiresAt: ad.expires_at ? String(ad.expires_at) : null,
      })),
    });
  }
);

communityAndAdsRouter.post(
  '/admin/ads/:id/decide',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const adId = String(req.params.id);
    const adminId = String(req.authUser!.id);
    const action = String(req.body?.action ?? '').toUpperCase();
    const note = String(req.body?.adminNote ?? '').trim();

    if (action !== 'APPROVE' && action !== 'REJECT') {
      res.status(400).json({ error: 'Action invalide (APPROVE ou REJECT).' });
      return;
    }

    try {
      runAtomic(() => {
        const ad = db.prepare('SELECT * FROM ad_campaigns WHERE id = ?').get(adId) as
          | Record<string, unknown>
          | undefined;
        if (!ad) throw new Error('Publicité introuvable.');
        if (String(ad.status) !== 'EN_ATTENTE') {
          throw new Error('Cette campagne a déjà été traitée.');
        }

        const ownerId = String(ad.user_id);
        const budget = Number(ad.budget_fcfa);
        const hours = Math.max(1, Number(ad.duration_hours ?? 24));

        if (action === 'APPROVE') {
          const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
          db.prepare(
            "UPDATE ad_campaigns SET status = 'ACTIVE', admin_note = ?, approved_by_user_id = ?, expires_at = ? WHERE id = ?"
          ).run(note || 'Approuvée et mise en ligne', adminId, expiresAt, adId);
          createNotification({
            userId: ownerId,
            type: 'SYSTEM',
            title: 'Publicité approuvée et en ligne',
            message: `Votre annonce « ${String(ad.title)} » est désormais diffusée pendant ${hours}h.`,
          });
        } else {
          applyLedgerMovement({
            userId: ownerId,
            type: 'AD_CAMPAIGN_REFUND',
            ledgerAmountFcfa: budget,
            availableDelta: budget,
            lockedDelta: 0,
            reference: adId,
            metadata: { reason: note || 'Annonce refusée par modération' },
          });
          db.prepare(
            "UPDATE ad_campaigns SET status = 'REFUSE', admin_note = ?, approved_by_user_id = ? WHERE id = ?"
          ).run(note || 'Non conforme aux règles éditoriales', adminId, adId);
          createNotification({
            userId: ownerId,
            type: 'SYSTEM',
            title: 'Publicité refusée et remboursée',
            message: `Votre annonce « ${String(ad.title)} » a été refusée (${note || 'Modération'}). ${budget.toLocaleString('fr-FR')} FCFA ont été remboursés.`,
          });
        }

        writeAuditLog({
          actorUserId: adminId,
          action: action === 'APPROVE' ? 'AD_CAMPAIGN_APPROVED' : 'AD_CAMPAIGN_REJECTED',
          targetType: 'ad_campaign',
          targetId: adId,
          details: { action, note },
          ipAddress: req.ip,
        });
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Décision impossible.' });
      return;
    }

    pushRealtimeEvent('ALL', 'ad:updated', { adId, action });
    res.json({ ok: true });
  }
);

communityAndAdsRouter.delete(
  '/admin/ads/:id',
  requireAdminRole(['MODERATEUR']),
  (req: AuthedRequest, res) => {
    const adId = String(req.params.id);
    const ad = db.prepare('SELECT id, user_id, budget_fcfa, status FROM ad_campaigns WHERE id = ?').get(adId) as
      | { id: string; user_id: string; budget_fcfa: number; status: string }
      | undefined;
    if (!ad) {
      res.status(404).json({ error: 'Publicité introuvable.' });
      return;
    }
    runAtomic(() => {
      if (ad.status === 'EN_ATTENTE') {
        applyLedgerMovement({
          userId: ad.user_id,
          type: 'AD_CAMPAIGN_REFUND',
          ledgerAmountFcfa: ad.budget_fcfa,
          availableDelta: ad.budget_fcfa,
          lockedDelta: 0,
          reference: adId,
          metadata: { reason: 'Suppression campagne en attente par Admin' },
        });
      }
      db.prepare('DELETE FROM ad_campaigns WHERE id = ?').run(adId);
    });
    pushRealtimeEvent('ALL', 'ad:updated', { adId, deleted: true });
    res.json({ ok: true });
  }
);
