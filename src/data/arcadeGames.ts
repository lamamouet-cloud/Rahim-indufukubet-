interface ArcadeGameMeta {
  accent: string;
  badge: string;
  controlHint: string;
}

export const ARCADE_GAME_META: Partial<Record<string, ArcadeGameMeta>> = {
  PENALTY_SHOOTOUT: { accent: 'bg-green-700', badge: 'Football', controlHint: 'Choisis un mode et vise une zone du but.' },
  DICE_DUEL: { accent: 'bg-blue-700', badge: 'Dés', controlHint: 'Devine si le total des dés sera inférieur, égal ou supérieur à 7.' },
  ROCK_PAPER_SCISSORS: { accent: 'bg-violet-700', badge: 'Duel', controlHint: 'Choisis pierre, feuille ou ciseaux.' },
  COIN_FLIP: { accent: 'bg-amber-700', badge: 'Classique', controlHint: 'Choisis pile ou face.' },
  PLINKO: { accent: 'bg-indigo-700', badge: 'Arcade', controlHint: 'Sélectionne un niveau de risque avant de lancer la bille.' },
  FORTUNE_WHEEL: { accent: 'bg-pink-700', badge: 'Roue', controlHint: 'Lance la roue pour révéler le résultat.' },
  KENO: { accent: 'bg-teal-700', badge: 'Numéros', controlHint: 'Sélectionne de 1 à 5 numéros sur la grille.' },
  HI_LO: { accent: 'bg-red-700', badge: 'Cartes', controlHint: 'Choisis une valeur de départ, puis devine si la prochaine sera plus haute ou plus basse.' },
  VAULT_HEIST: { accent: 'bg-slate-700', badge: 'Stratégie', controlHint: 'Choisis le nombre de portes et celle que tu veux ouvrir.' },
  TURBO_RACE: { accent: 'bg-orange-700', badge: 'Course', controlHint: 'Sélectionne la piste de ton bolide.' },
  LIMBO: { accent: 'bg-purple-700', badge: 'Cible', controlHint: 'Fixe le multiplicateur cible avant le tirage.' },
  TOWER_CLIMB: { accent: 'bg-cyan-700', badge: 'Stratégie', controlHint: 'Choisis le nombre d’étages à gravir.' },
  SCRATCH_CARD: { accent: 'bg-lime-800', badge: 'Instantané', controlHint: 'Lance la partie pour révéler les symboles.' },
  BACCARAT: { accent: 'bg-rose-700', badge: 'Cartes', controlHint: 'Choisis joueur, banque ou égalité.' },
  SPORTS_QUIZ: { accent: 'bg-sky-700', badge: 'Quiz', controlHint: 'Sélectionne la bonne réponse à la question.' },
};
