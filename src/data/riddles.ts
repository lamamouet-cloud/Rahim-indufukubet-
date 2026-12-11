import type { Difficulty, Language, Riddle, RiddleCategory } from '../types/game';
import { normalizeText } from '../utils/phonetics';

export const LANGUAGES: Language[] = ['Français', 'Anglais', 'Camfranglais', 'Nouchi'];
export const CATEGORIES: RiddleCategory[] = ['Toutes', ...LANGUAGES];
export const DIFFICULTIES: Difficulty[] = ['Facile', 'Moyen', 'Difficile', 'Expert'];

export const RIDDLE_PAID_PLAY_ENABLED = false;

export const STAGE_RULES = [
  { stage: 1, label: 'Étape 1', count: 3, minCorrect: 2 },
  { stage: 2, label: 'Étape 2', count: 4, minCorrect: 3 },
  { stage: 3, label: 'Étape 3', count: 5, minCorrect: 4 },
].map((rule) => ({ ...rule, questionCount: rule.count, minCorrectToWin: rule.minCorrect, multiplier: 1.5 }));

type RiddleEntry = [answer: string, phonetic: string, meaning: string];
type WordBank = Record<Difficulty, RiddleEntry[]>;

const wordBanks: Record<Language, WordBank> = {
  Français: {
    Facile: [
      ['soleil', 'so-lèy', 'L’astre qui éclaire la Terre le jour.'],
      ['maison', 'mè-zon', 'Un bâtiment où l’on habite.'],
      ['vélo', 'vé-lo', 'Un véhicule à deux roues et à pédales.'],
      ['pomme', 'pomm', 'Le fruit du pommier.'],
      ['oiseau', 'wa-zo', 'Un animal qui a des plumes.'],
    ],
    Moyen: [
      ['ruisseau', 'rüi-so', 'Un petit cours d’eau.'],
      ['boussole', 'bou-sol', 'Un instrument qui indique le nord.'],
      ['coquillage', 'ko-ki-yaj', 'La coquille de certains animaux marins.'],
      ['brouillard', 'brou-yar', 'De fines gouttes d’eau qui réduisent la visibilité.'],
      ['chrysalide', 'kri-za-lid', 'Le stade entre la chenille et le papillon adulte.'],
    ],
    Difficile: [
      ['équilibre', 'é-ki-libr', 'Un état stable où les forces se compensent.'],
      ['myosotis', 'mio-zo-tiss', 'Une petite fleur souvent bleue.'],
      ['labyrinthe', 'la-bi-rint', 'Un ensemble de passages où il est facile de se perdre.'],
      ['crépuscule', 'kré-pus-kul', 'La lumière qui suit le coucher du soleil.'],
      ['tourbillon', 'tour-bi-yon', 'Un mouvement rapide en spirale.'],
    ],
    Expert: [
      ['hémisphère', 'é-mis-fèr', 'Une moitié de sphère, notamment du globe terrestre.'],
      ['onomatopée', 'o-no-ma-to-pé', 'Un mot qui imite un bruit.'],
      ['chrysanthème', 'kri-zan-tèm', 'Une fleur qui s’épanouit souvent en automne.'],
      ['kaléidoscope', 'ka-lé-i-do-skop', 'Un tube à miroirs qui crée des motifs colorés.'],
      ['ornithorynque', 'or-ni-to-rink', 'Un mammifère australien au bec large qui pond des œufs.'],
    ],
  },
  Anglais: {
    Facile: [
      ['water', 'wo-teur', 'Eau.'],
      ['apple', 'a-peul', 'Pomme.'],
      ['school', 'skoul', 'École.'],
      ['friend', 'frènd', 'Ami ou amie.'],
      ['yellow', 'yè-lo', 'Jaune.'],
    ],
    Moyen: [
      ['window', 'win-do', 'Fenêtre.'],
      ['kitchen', 'ki-tcheun', 'Cuisine, la pièce où l’on prépare les repas.'],
      ['thunder', 'theun-deur', 'Tonnerre.'],
      ['feather', 'fè-theur', 'Plume d’oiseau.'],
      ['shadow', 'cha-do', 'Ombre.'],
    ],
    Difficile: [
      ['neighbour', 'néï-beur', 'Voisin ou voisine.'],
      ['whistle', 'wi-seul', 'Siffler ou produire un sifflement.'],
      ['knowledge', 'no-lidj', 'Savoir, connaissances.'],
      ['shoulder', 'chol-deur', 'Épaule.'],
      ['weather', 'wè-theur', 'Temps qu’il fait, conditions météorologiques.'],
    ],
    Expert: [
      ['throughout', 'throu-aout', 'D’un bout à l’autre, ou pendant toute une durée.'],
      ['thorough', 'theu-ro', 'Minutieux, approfondi.'],
      ['rhythm', 'ri-theum', 'Rythme.'],
      ['mischievous', 'mis-tchi-veus', 'Espiègle.'],
      ['conscience', 'kon-cheuns', 'Le sens moral, la conscience du bien et du mal.'],
    ],
  },
  Camfranglais: {
    Facile: [
      ['pater', 'pa-tèr', 'Papa.'],
      ['mater', 'ma-tèr', 'Maman.'],
      ['kwatt', 'kouat', 'Le quartier.'],
      ['piol', 'pi-ol', 'La maison.'],
      ['dos', 'doss', 'De l’argent.'],
    ],
    Moyen: [
      ['ndjoka', 'n-djo-ka', 'Une fête.'],
      ['mbeng', 'm-bèng', 'Les pays occidentaux.'],
      ['bounnya', 'bou-nia', 'Une automobile.'],
      ['ndem', 'n-dèm', 'Se tromper.'],
      ['thra', 'tra', 'Essayer de séduire quelqu’un.'],
    ],
    Difficile: [
      ['wishman', 'wich-man', 'Une personne censée pratiquer la sorcellerie.'],
      ['mboutman', 'm-bout-man', 'Une personne peu au courant.'],
      ['nguémé', 'n-gué-mé', 'Une situation difficile à vivre.'],
      ['donman', 'don-man', 'Un homme vu comme viril.'],
      ['elle est mo', 'èl-è-mo', 'On dit qu’elle est belle.'],
    ],
    Expert: [
      ['sentaa moi', 'sèn-ta-mwa', 'Une façon de demander qu’on nous laisse tranquille.'],
      ['je go au kwatt', 'jeu-go-o-kouat', 'Je vais au quartier.'],
      ['on se voit au ndjoka', 'on-seu-vwa-o-n-djo-ka', 'On se retrouve à la fête.'],
      ['mon pater est au piol', 'mon-pa-tèr-è-o-pi-ol', 'Mon père est à la maison.'],
      ['ma mater a les dos', 'ma-ma-tèr-a-lé-doss', 'Ma mère a de l’argent.'],
    ],
  },
  Nouchi: {
    Facile: [
      ['go', 'gô', 'Une fille ou une petite amie, selon le contexte.'],
      ['môgô', 'mo-go', 'Un gars ou une personne.'],
      ['gbê', 'gbè', 'Vrai, pour de vrai.'],
      ['gaou', 'ga-ou', 'Quelqu’un de naïf.'],
      ['daba', 'da-ba', 'Manger, lorsqu’il est question de nourriture.'],
    ],
    Moyen: [
      ['kpata', 'kpa-ta', 'Très beau ou très belle.'],
      ['soutra', 'sou-tra', 'Donner un coup de main.'],
      ['tchapa', 'tcha-pa', 'Parler ou raconter.'],
      ['djê', 'djè', 'L’argent.'],
      ['enjailler', 'an-ja-yé', 'S’amuser, faire la fête.'],
    ],
    Difficile: [
      ['gbonhi', 'gbo-ni', 'Un groupe de camarades.'],
      ['dabali', 'da-ba-li', 'Ce qu’on mange.'],
      ['dédja', 'dé-dja', 'Enlever ses habits.'],
      ['béhou', 'bé-hou', 'S’en aller ou s’enfuir.'],
      ['kraya', 'kra-ya', 'Le fait d’avoir faim.'],
    ],
    Expert: [
      ['bras-môgô', 'bra-mo-go', 'Un ami proche.'],
      ['je suis tchass', 'jeu-sui-tchass', 'Je n’ai plus d’argent.'],
      ['on va daba', 'on-va-da-ba', 'On va manger.'],
      ['viens me soutra', 'vièn-meu-sou-tra', 'Viens m’aider.'],
      ['mon gbonhi est là', 'mon-gbo-ni-è-la', 'Mon groupe d’amis est présent.'],
    ],
  },
};

export const INITIAL_RIDDLES: Riddle[] = LANGUAGES.flatMap((language) =>
  DIFFICULTIES.flatMap((difficulty) =>
    wordBanks[language][difficulty].map(([answer, phonetic, meaning]) => ({
      id: `builtin-${normalizeText(language)}-${normalizeText(answer).replaceAll(' ', '-')}`,
      answer,
      phonetic,
      meaning,
      language,
      difficulty,
    }))
  )
);

interface RoundOptions {
  category: RiddleCategory;
  difficulty: Difficulty | 'Mixte';
  count: number;
  seenIds: ReadonlySet<string>;
  generationSeed: number;
  extraRiddles?: readonly Riddle[];
}

export function generateRoundRiddles({
  category,
  difficulty,
  count,
  seenIds,
  generationSeed,
  extraRiddles = [],
}: RoundOptions): { riddles: Riddle[] } {
  const uniqueRiddles = new Map([...INITIAL_RIDDLES, ...extraRiddles].map((riddle) => [riddle.id, riddle]));
  const pool = [...uniqueRiddles.values()].filter((riddle) =>
    (category === 'Toutes' || riddle.language === category) &&
    (difficulty === 'Mixte' || riddle.difficulty === difficulty)
  );

  let state = generationSeed >>> 0;
  for (let index = pool.length - 1; index > 0; index -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const swapIndex = Math.floor((state / 0x100000000) * (index + 1));
    [pool[index], pool[swapIndex]] = [pool[swapIndex], pool[index]];
  }

  const unseen = pool.filter((riddle) => !seenIds.has(riddle.id));
  const seen = pool.filter((riddle) => seenIds.has(riddle.id));
  return { riddles: [...unseen, ...seen].slice(0, Math.max(0, count)) };
}
