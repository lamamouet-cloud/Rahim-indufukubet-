import { FormEvent, useEffect, useState } from 'react';
import {
  Check,
  Clock,
  HelpCircle,
  Swords,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { CATEGORIES, DIFFICULTIES, LANGUAGES, RIDDLE_PAID_PLAY_ENABLED } from '../data/riddles';
import { ThemeConfig } from '../data/themes';
import {
  AssistanceRequestRecord,
  Difficulty,
  FinancialConfig,
  FriendRelation,
  Language,
  Riddle,
  RiddleCategory,
  UserAccount,
} from '../types/game';
import { apiRequest } from '../utils/api';
import { formatFcfa } from '../utils/phonetics';

interface DuelItem {
  id: string;
  category: RiddleCategory;
  difficulty: Difficulty | 'Mixte';
  stakeFcfa: number;
  potentialWinFcfa: number;
  payoutFcfa: number;
  hostUserId: string;
  hostUsername: string;
  guestUserId: string | null;
  guestUsername: string | null;
  hostScore: number;
  guestScore: number;
  winnerUserId: string | null;
  status: 'EN_ATTENTE' | 'EN_COURS' | 'TERMINEE' | 'ANNULEE';
  riddles: Riddle[];
  hostSubmitted: boolean;
  guestSubmitted: boolean;
  createdAt: string;
}

interface DuelArenaProps {
  theme: ThemeConfig;
  user: UserAccount;
  config: FinancialConfig;
  friends: FriendRelation[];
  duelRefreshSignal: number;
  onRefreshFriends: () => void;
  onUserUpdated: (user: UserAccount) => void;
}

export function DuelArena({
  theme,
  user,
  config,
  friends,
  duelRefreshSignal,
  onRefreshFriends,
  onUserUpdated,
}: DuelArenaProps) {
  const [friendIdentifier, setFriendIdentifier] = useState('');
  const [duels, setDuels] = useState<DuelItem[]>([]);
  const [assistanceRequests, setAssistanceRequests] = useState<
    AssistanceRequestRecord[]
  >([]);
  const [category, setCategory] = useState<RiddleCategory>('Toutes');
  const [difficulty, setDifficulty] = useState<Difficulty | 'Mixte'>('Moyen');
  const [stakeInput, setStakeInput] = useState<string>('0');
  const [guestFriendId, setGuestFriendId] = useState('');
  const [creatingDuel, setCreatingDuel] = useState(false);

  const [activeDuel, setActiveDuel] = useState<DuelItem | null>(null);
  const [duelAnswers, setDuelAnswers] = useState<
    Array<{ userAnswer: string; userLanguage: Language | '' }>
  >([]);
  const [assistHintInput, setAssistHintInput] = useState<Record<string, string>>(
    {}
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedStake =
    RIDDLE_PAID_PLAY_ENABLED ? Math.floor(Number(stakeInput) || 0) : 0;
  const duelStakeTooLow =
    stakeInput.trim() !== '' &&
    parsedStake > 0 &&
    parsedStake < config.minBetFcfa;
  const duelStakeExceeds = parsedStake > user.availableFcfa;

  const loadDuels = async () => {
    try {
      const res = await apiRequest<{
        duels: DuelItem[];
        assistanceRequests: AssistanceRequestRecord[];
      }>('/api/duels/list');
      setDuels(res.duels);
      setAssistanceRequests(res.assistanceRequests);

      if (activeDuel) {
        const updated = res.duels.find((d) => d.id === activeDuel.id) ?? null;
        setActiveDuel(updated);
      }
    } catch {
      // ignore transient poll error
    }
  };

  useEffect(() => {
    void loadDuels();
  }, [duelRefreshSignal]);

  const acceptedFriends = friends.filter((f) => f.status === 'ACCEPTED');
  const pendingIncoming = friends.filter(
    (f) => f.status === 'PENDING' && f.direction === 'INCOMING'
  );

  const handleAddFriend = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ friendUsername: string }>(
        '/api/friends/invite',
        {
          method: 'POST',
          body: { identifier: friendIdentifier },
        }
      );
      setFriendIdentifier('');
      setMessage(`Invitation envoyée à ${res.friendUsername}.`);
      onRefreshFriends();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur invitation.');
    }
  };

  const handleRespondFriend = async (relId: string, accept: boolean) => {
    setError(null);
    try {
      await apiRequest(`/api/friends/${relId}/respond`, {
        method: 'POST',
        body: { accept },
      });
      onRefreshFriends();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur.');
    }
  };

  const handleCreateDuel = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingDuel) return;
    setError(null);
    setMessage(null);
    if (duelStakeTooLow) {
      setError(`La mise minimale est de ${formatFcfa(config.minBetFcfa)} (ou 0 pour amical).`);
      return;
    }
    if (duelStakeExceeds) {
      setError(`Solde disponible insuffisant (${formatFcfa(user.availableFcfa)}).`);
      return;
    }
    setCreatingDuel(true);
    try {
      const res = await apiRequest<{ duelId: string; user: UserAccount }>(
        '/api/duels/create',
        {
          method: 'POST',
          body: {
            category,
            difficulty,
            stakeFcfa: parsedStake,
            guestUserId: guestFriendId || null,
            idempotencyKey: crypto.randomUUID(),
          },
        }
      );
      onUserUpdated(res.user);
      setMessage(`Duel ${res.duelId} créé !`);
      await loadDuels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création duel.');
    } finally {
      setCreatingDuel(false);
    }
  };

  const handleJoinDuel = async (duel: DuelItem) => {
    setError(null);
    try {
      const res = await apiRequest<{ user: UserAccount }>(
        `/api/duels/${duel.id}/join`,
        { method: 'POST' }
      );
      onUserUpdated(res.user);
      await loadDuels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur pour rejoindre.');
    }
  };

  const handleDeclineDuel = async (duelId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/duels/${duelId}/decline`, { method: 'POST' });
      await loadDuels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur annulation.');
    }
  };

  const openDuelPlay = (duel: DuelItem) => {
    setActiveDuel(duel);
    setDuelAnswers(
      duel.riddles.map(() => ({ userAnswer: '', userLanguage: '' }))
    );
  };

  const handleSubmitDuelAnswers = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDuel) return;
    setError(null);
    try {
      const res = await apiRequest<{
        score: number;
        settled: boolean;
        winnerId: string | null;
        user: UserAccount;
      }>(`/api/duels/${activeDuel.id}/submit`, {
        method: 'POST',
        body: { answers: duelAnswers },
      });
      onUserUpdated(res.user);
      setMessage(
        res.settled
          ? res.winnerId === user.id
            ? `Duel terminé : tu remportes la victoire (${res.score}/5) !`
            : res.winnerId === null
              ? `Égalité (${res.score}/5) — mises restituées.`
              : `Duel terminé : ton adversaire l'a emporté.`
          : `Tes réponses (${res.score}/5) sont enregistrées ! En attente de ton adversaire.`
      );
      await loadDuels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur soumission.');
    }
  };

  const handleRespondAssist = async (assistId: string, accept: boolean) => {
    setError(null);
    try {
      await apiRequest(`/api/assistance/${assistId}/respond`, {
        method: 'POST',
        body: { accept },
      });
      await loadDuels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur assistance.');
    }
  };

  const handleSendAssistHint = async (assistId: string) => {
    const hint = assistHintInput[assistId] ?? '';
    if (!hint.trim()) return;
    setError(null);
    try {
      await apiRequest(`/api/assistance/${assistId}/suggest`, {
        method: 'POST',
        body: { hint },
      });
      setAssistHintInput((prev) => ({ ...prev, [assistId]: '' }));
      setMessage('Indice transmis en direct à ton ami !');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Temps expiré.');
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">
            Jouer avec un ami
          </h1>
          <p className={`text-sm mt-1 ${theme.textSecondaryClass}`}>
            Ton identifiant unique à partager :{' '}
            <strong className="font-mono-tabular">{user.id}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDuels()}
          className={`px-4 py-2.5 rounded-xl text-sm font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
        >
          Actualiser en direct
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-600 dark:text-red-400"
        >
          {error}
        </div>
      )}
      {message && (
        <div className={`rounded-xl border px-4 py-3 text-sm font-semibold ${theme.accentSoftClass}`}>
          {message}
        </div>
      )}

      {/* Demandes d'assistance entrantes (INVITER UN AMI POUR M'AIDER) */}
      {assistanceRequests.filter(
        (a) =>
          a.helperId === user.id &&
          (a.status === 'PAID_PENDING' || a.status === 'ACTIVE')
      ).length > 0 && (
        <section className={`rounded-2xl border p-6 space-y-4 ${theme.cardClass}`}>
          <div className="flex items-center gap-2">
            <HelpCircle className="w-5 h-5" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold">
              Demandes d’assistance reçues
            </h2>
          </div>
          {assistanceRequests
            .filter(
              (a) =>
                a.helperId === user.id &&
                (a.status === 'PAID_PENDING' || a.status === 'ACTIVE')
            )
            .map((ast) => (
              <div
                key={ast.id}
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${theme.cardMutedClass}`}
              >
                <div>
                  <div className="font-semibold">
                    {ast.requesterUsername} t’invite pour l’aider (
                    {ast.durationSeconds}s · Tarif payé :{' '}
                    {formatFcfa(ast.feeFcfa)})
                  </div>
                  {ast.expiresAt && (
                    <div className="text-xs font-mono-tabular mt-1 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      Expire à{' '}
                      {new Date(ast.expiresAt).toLocaleTimeString('fr-FR')}
                    </div>
                  )}
                </div>

                {ast.status === 'PAID_PENDING' ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRespondAssist(ast.id, true)}
                      className={`px-4 py-2 rounded-xl text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
                    >
                      Accepter et aider
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRespondAssist(ast.id, false)}
                      className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                    >
                      Refuser (Remboursement)
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2 flex-1 max-w-md">
                    <input
                      type="text"
                      value={assistHintInput[ast.id] ?? ''}
                      onChange={(e) =>
                        setAssistHintInput((prev) => ({
                          ...prev,
                          [ast.id]: e.target.value,
                        }))
                      }
                      placeholder="Écris ton indice ici..."
                      className={`flex-1 rounded-xl border px-3 py-2 text-sm ${theme.inputClass}`}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendAssistHint(ast.id)}
                      className={`px-4 py-2 rounded-xl text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
                    >
                      Envoyer
                    </button>
                  </div>
                )}
              </div>
            ))}
        </section>
      )}

      {/* Interface de jeu duel simultané */}
      {activeDuel && activeDuel.status === 'EN_COURS' && (
        <section className={`rounded-2xl border p-6 sm:p-8 space-y-6 ${theme.cardClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold">
                Duel en cours : {activeDuel.hostUsername} vs{' '}
                {activeDuel.guestUsername}
              </h2>
              <p className={`text-sm ${theme.textSecondaryClass}`}>
                Mise : {formatFcfa(activeDuel.stakeFcfa)} · Cagnotte totale :{' '}
                {formatFcfa(activeDuel.potentialWinFcfa)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveDuel(null)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
            >
              Fermer la vue duel
            </button>
          </div>

          {(activeDuel.hostUserId === user.id && activeDuel.hostSubmitted) ||
          (activeDuel.guestUserId === user.id && activeDuel.guestSubmitted) ? (
            <div className={`rounded-xl border p-5 text-sm ${theme.cardMutedClass}`}>
              Tes 5 réponses ont été enregistrées. Dès que ton adversaire aura
              validé ses réponses, le gagnant sera désigné automatiquement !
            </div>
          ) : (
            <form onSubmit={handleSubmitDuelAnswers} className="space-y-5">
              {activeDuel.riddles.map((riddle, idx) => (
                <div
                  key={riddle.id}
                  className={`rounded-xl border p-4 space-y-3 ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-tabular">
                      Question {idx + 1} / {activeDuel.riddles.length}
                    </span>
                    <span className="text-xs">{riddle.difficulty}</span>
                  </div>
                  <div className="font-display text-2xl font-bold">
                    « {riddle.phonetic} »
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={duelAnswers[idx]?.userAnswer ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDuelAnswers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, userAnswer: val } : item
                          )
                        );
                      }}
                      placeholder="Mot exact..."
                      className={`rounded-xl border px-3.5 py-2.5 text-sm ${theme.inputClass}`}
                    />
                    <select
                      required
                      value={duelAnswers[idx]?.userLanguage ?? ''}
                      onChange={(e) => {
                        const val = e.target.value as Language;
                        setDuelAnswers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, userLanguage: val } : item
                          )
                        );
                      }}
                      className={`rounded-xl border px-3.5 py-2.5 text-sm ${theme.inputClass}`}
                    >
                      <option value="">Langue d’origine...</option>
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}

              <button
                type="submit"
                className={`w-full rounded-xl px-6 py-4 text-base font-bold cursor-pointer ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                Soumettre mes réponses du duel
              </button>
            </form>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Colonne gauche : Amis & invitations */}
        <section
          className={`lg:col-span-5 rounded-2xl border p-6 space-y-5 ${theme.cardClass}`}
        >
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold">Amis &amp; Invitations</h2>
          </div>

          <form onSubmit={handleAddFriend} className="flex gap-2">
            <input
              type="text"
              required
              value={friendIdentifier}
              onChange={(e) => setFriendIdentifier(e.target.value)}
              placeholder="Identifiant LDF-... ou pseudo"
              className={`flex-1 rounded-xl border px-3.5 py-2.5 text-sm ${theme.inputClass}`}
            />
            <button
              type="submit"
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold cursor-pointer ${theme.accentBgClass}`}
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Ajouter</span>
            </button>
          </form>

          {pendingIncoming.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider opacity-75">
                Invitations reçues
              </div>
              {pendingIncoming.map((f) => (
                <div
                  key={f.id}
                  className={`rounded-xl border p-3 flex items-center justify-between gap-2 ${theme.cardMutedClass}`}
                >
                  <div className="text-sm">
                    <strong>{f.friendUsername}</strong>{' '}
                    <span className="text-xs font-mono-tabular">
                      ({f.friendId})
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleRespondFriend(f.id, true)}
                      aria-label="Accepter"
                      className="p-2 rounded-lg bg-emerald-600 text-white cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRespondFriend(f.id, false)}
                      aria-label="Refuser"
                      className="p-2 rounded-lg bg-red-600 text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider opacity-75">
              Amis ({acceptedFriends.length})
            </div>
            {acceptedFriends.length === 0 ? (
              <p className={`text-sm ${theme.textSecondaryClass}`}>
                Ajoute un ami avec son identifiant unique LDF pour le défier en
                duel ou lui demander de l’aide.
              </p>
            ) : (
              <div className="space-y-2">
                {acceptedFriends.map((f) => (
                  <div
                    key={f.id}
                    className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between text-sm ${theme.cardMutedClass}`}
                  >
                    <span>
                      <strong>{f.friendUsername}</strong> · {f.friendRank}
                    </span>
                    <span className="font-mono-tabular text-xs opacity-75">
                      {f.friendId}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Colonne droite : Créer ou rejoindre un duel */}
        <section
          className={`lg:col-span-7 rounded-2xl border p-6 space-y-6 ${theme.cardClass}`}
        >
          <div className="flex items-center gap-2">
            <Swords className="w-5 h-5" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold">
              {RIDDLE_PAID_PLAY_ENABLED ? 'Créer une partie privée / Duel' : 'Créer un duel gratuit'}
            </h2>
          </div>

          <form onSubmit={handleCreateDuel} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold">Catégorie</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as RiddleCategory)}
                className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold">Niveau</label>
              <select
                value={difficulty}
                onChange={(e) =>
                  setDifficulty(e.target.value as Difficulty | 'Mixte')
                }
                className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
              >
                {(['Mixte', ...DIFFICULTIES] as const).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <fieldset
              className="space-y-1.5"
              hidden={!RIDDLE_PAID_PLAY_ENABLED}
              disabled={!RIDDLE_PAID_PLAY_ENABLED}
            >
              <label className="block text-xs font-semibold">
                Mise FCFA (0 = Amical, min. {config.minBetFcfa} F)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={stakeInput}
                onChange={(e) =>
                  setStakeInput(e.target.value.replace(/[^\d]/g, ''))
                }
                placeholder="0 ou mise en FCFA"
                className={`w-full rounded-xl border px-3 py-2.5 text-sm font-mono-tabular ${theme.inputClass}`}
              />
              {duelStakeTooLow && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  Min. {formatFcfa(config.minBetFcfa)} ou 0.
                </p>
              )}
              {duelStakeExceeds && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  Dépasse votre solde ({formatFcfa(user.availableFcfa)}).
                </p>
              )}
            </fieldset>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold">
                Inviter un ami spécifique (optionnel)
              </label>
              <select
                value={guestFriendId}
                onChange={(e) => setGuestFriendId(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2.5 text-sm ${theme.inputClass}`}
              >
                <option value="">Salle ouverte aux joueurs</option>
                {acceptedFriends.map((f) => (
                  <option key={f.friendId} value={f.friendId}>
                    {f.friendUsername}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={creatingDuel || duelStakeTooLow || duelStakeExceeds}
              className={`sm:col-span-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer min-h-[44px] disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
            >
              {creatingDuel
                ? 'Création en cours...'
                : `Créer le duel (${parsedStake > 0 ? formatFcfa(parsedStake) : 'Gratuit'})`}
            </button>
          </form>

          {/* Liste des duels */}
          <div className="space-y-3 pt-2 border-t border-current/10">
            <h3 className="font-display text-base font-bold">
              Duels actifs et invitations
            </h3>
            {duels.length === 0 ? (
              <p className={`text-sm ${theme.textSecondaryClass}`}>
                Aucun duel en cours pour l’instant.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {duels.map((d) => (
                  <div
                    key={d.id}
                    className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${theme.cardMutedClass}`}
                  >
                    <div className="space-y-0.5 text-sm">
                      <div className="font-semibold">
                        {d.hostUsername}
                        {d.guestUsername ? ` vs ${d.guestUsername}` : ' (En attente)'}
                      </div>
                      <div className={`text-xs ${theme.textSecondaryClass}`}>
                        {d.category} · {d.difficulty} ·{' '}
                        {d.stakeFcfa > 0 ? `Mise ${formatFcfa(d.stakeFcfa)}` : 'Gratuit'} · Statut :{' '}
                        <strong>{d.status}</strong>
                      </div>
                      {d.status === 'TERMINEE' && (
                        <div className="text-xs font-mono-tabular font-semibold pt-1">
                          Score : {d.hostScore}/5 — {d.guestScore}/5 ·{' '}
                          {d.winnerUserId
                            ? `Gagnant : ${
                                d.winnerUserId === d.hostUserId
                                  ? d.hostUsername
                                  : d.guestUsername
                              }`
                            : 'Égalité'}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      {d.status === 'EN_ATTENTE' &&
                        d.hostUserId !== user.id &&
                        (RIDDLE_PAID_PLAY_ENABLED || d.stakeFcfa === 0) && (
                          <button
                            type="button"
                            onClick={() => void handleJoinDuel(d)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
                          >
                            Rejoindre{d.stakeFcfa > 0 && ` (${formatFcfa(d.stakeFcfa)})`}
                          </button>
                        )}
                      {d.status === 'EN_ATTENTE' &&
                        (d.hostUserId === user.id ||
                          d.guestUserId === user.id) && (
                          <button
                            type="button"
                            onClick={() => void handleDeclineDuel(d.id)}
                            className={`px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${theme.buttonSecondaryClass}`}
                          >
                            Annuler / Refuser
                          </button>
                        )}
                      {d.status === 'EN_COURS' && (
                        <button
                          type="button"
                          onClick={() => openDuelPlay(d)}
                          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
                        >
                          Jouer maintenant
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
