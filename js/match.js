// Logika deníku zápasů: vytvoření a kontrola zápasu, skóre a bilance.
// Soubor nepracuje s DOM ani s úložištěm, jen s daty.

// Povrchy kurtů. Klíče odpovídají hodnotám značky "surface" v OpenStreetMap,
// takže stejný převod na češtinu použijeme i u kurtů z mapy.
export const SURFACES = {
  clay: 'Antuka',
  hard: 'Tvrdý povrch',
  grass: 'Tráva',
  artificial_turf: 'Umělá tráva',
  carpet: 'Koberec',
};

export const MAX_SETS = 5;
// Víc než 7 gamů povolujeme kvůli zkrácené hře do 10 bodů místo rozhodujícího setu.
const MAX_GAMES = 20;

// Z formuláře přijdou sety jako dvojice textů ["6", "4"]. Úplně prázdné sety vynecháme,
// napůl vyplněný set převedeme na NaN, aby ho kontrola odhalila.
export function parseSets(rawSets) {
  const toNumber = (text) => (text === '' ? NaN : Number(text));
  return rawSets
    .filter(([mine, theirs]) => mine !== '' || theirs !== '')
    .map(([mine, theirs]) => [toNumber(mine), toNumber(theirs)]);
}

// Kdo vyhrál víc setů: true = výhra, false = prohra, null = nejde určit.
export function winnerFromSets(sets) {
  let mine = 0;
  let theirs = 0;
  for (const [a, b] of sets) {
    if (a > b) mine++;
    else if (b > a) theirs++;
  }
  if (mine === theirs) return null;
  return mine > theirs;
}

// Kontrola zápasu. Vrací text chyby, nebo null, když je vše v pořádku.
export function validateMatch(match) {
  if (!match.date) return 'Vyplň datum zápasu.';
  if (!match.opponent) return 'Vyplň jméno soupeře.';
  if (!(match.surface in SURFACES)) return 'Vyber povrch.';
  if (match.sets.length === 0) return 'Zadej skóre aspoň jednoho setu.';
  for (const [i, [a, b]] of match.sets.entries()) {
    const valid = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_GAMES;
    if (!valid(a) || !valid(b)) return `Skóre ${i + 1}. setu musí být celá čísla 0–${MAX_GAMES}.`;
    if (a === b) return `${i + 1}. set nemůže skončit nerozhodně.`;
  }
  if (typeof match.win !== 'boolean') return 'Vyber výsledek zápasu.';
  return null;
}

// Z hodnot formuláře vytvoří zápas a rovnou ho zkontroluje. Vrací { match, error }.
export function createMatch(fields) {
  const match = {
    id: newId(),
    date: fields.date,
    opponent: fields.opponent.trim(),
    place: fields.place.trim(),
    indoor: fields.indoor === 'hala',
    surface: fields.surface,
    sets: parseSets(fields.sets),
    win: fields.result === 'win' ? true : fields.result === 'loss' ? false : null,
    createdAt: Date.now(),
  };
  return { match, error: validateMatch(match) };
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// "6:4, 3:6, 7:5"
export function formatScore(sets) {
  return sets.map(([a, b]) => `${a}:${b}`).join(', ');
}

// Nejnovější zápasy nahoře
export function sortMatches(matches) {
  return [...matches].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

// Bilance celkem a podle povrchu
export function computeStats(matches) {
  const count = (list) => {
    const wins = list.filter((m) => m.win).length;
    return {
      total: list.length,
      wins,
      losses: list.length - wins,
      percent: list.length ? Math.round((wins / list.length) * 100) : 0,
    };
  };
  const bySurface = Object.entries(SURFACES)
    .map(([key, name]) => ({ key, name, ...count(matches.filter((m) => m.surface === key)) }))
    .filter((s) => s.total > 0);
  return { overall: count(matches), bySurface };
}
