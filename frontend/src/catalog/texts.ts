/** The lines in the interface language, else in the other one. */
export function inLanguage(texts: { en?: string[]; fr?: string[] } | undefined, language: string): string[] {
  const own = language === "en" ? texts?.en : texts?.fr;
  const other = language === "en" ? texts?.fr : texts?.en;
  return own && own.length > 0 ? own : (other ?? []);
}

/** A YouTube search for an Exercise name. Only ever a link: nothing is sent until it is tapped. */
export function videoSearchUrl(name: string): string {
  return `https://www.youtube.com/results?${new URLSearchParams({ search_query: name }).toString()}`;
}

/** The catalog's muscle and equipment words, which its dataset only has in English. */
const FRENCH_WORDS: Record<string, string> = {
  abdominals: "abdominaux",
  abductors: "abducteurs",
  abs: "abdominaux",
  adductors: "adducteurs",
  "ankle stabilizers": "stabilisateurs de la cheville",
  ankles: "chevilles",
  back: "dos",
  biceps: "biceps",
  brachialis: "brachial",
  calves: "mollets",
  "cardiovascular system": "système cardiovasculaire",
  chest: "pectoraux",
  core: "tronc",
  deltoids: "deltoïdes",
  delts: "deltoïdes",
  feet: "pieds",
  forearms: "avant-bras",
  glutes: "fessiers",
  grip: "poigne",
  "grip muscles": "muscles de la poigne",
  groin: "aine",
  hamstrings: "ischio-jambiers",
  hands: "mains",
  "hip flexors": "fléchisseurs de hanche",
  "inner thighs": "intérieur des cuisses",
  "latissimus dorsi": "grand dorsal",
  lats: "grand dorsal",
  "levator scapulae": "élévateur de la scapula",
  "lower abs": "bas des abdominaux",
  "lower back": "bas du dos",
  obliques: "obliques",
  pectorals: "pectoraux",
  quadriceps: "quadriceps",
  quads: "quadriceps",
  "rear deltoids": "deltoïdes postérieurs",
  rhomboids: "rhomboïdes",
  "rotator cuff": "coiffe des rotateurs",
  "serratus anterior": "dentelé antérieur",
  shins: "tibias",
  shoulders: "épaules",
  soleus: "soléaire",
  spine: "colonne",
  sternocleidomastoid: "sterno-cléido-mastoïdien",
  trapezius: "trapèzes",
  traps: "trapèzes",
  triceps: "triceps",
  "upper back": "haut du dos",
  "upper chest": "haut des pectoraux",
  "wrist extensors": "extenseurs du poignet",
  "wrist flexors": "fléchisseurs du poignet",
  wrists: "poignets",
  assisted: "assisté",
  band: "élastique",
  barbell: "barre",
  "body weight": "poids du corps",
  "bosu ball": "bosu",
  cable: "poulie",
  dumbbell: "haltères",
  "elliptical machine": "vélo elliptique",
  "ez barbell": "barre EZ",
  hammer: "masse",
  kettlebell: "kettlebell",
  "leverage machine": "machine",
  "medicine ball": "medicine ball",
  "olympic barbell": "barre olympique",
  "resistance band": "élastique",
  roller: "rouleau",
  rope: "corde",
  "skierg machine": "ergomètre de ski",
  "sled machine": "presse",
  "smith machine": "Smith machine",
  "stability ball": "ballon",
  "stationary bike": "vélo stationnaire",
  "stepmill machine": "escalier mécanique",
  tire: "pneu",
  "trap bar": "trap bar",
  "upper body ergometer": "vélo à bras",
  weighted: "lest",
  "wheel roller": "roulette",
};

/** A muscle or equipment word in the interface language; an unknown word stays as it is. */
export function catalogWord(word: string, language: string): string {
  return language === "en" ? word : (FRENCH_WORDS[word] ?? word);
}
