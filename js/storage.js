// Ukládání dat do paměti prohlížeče (localStorage).
// Všechny klíče mají předponu "dsdh:", aby se nepletly s jinými weby na stejné doméně.

const PREFIX = 'dsdh:';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback; // poškozená data nebo zakázané úložiště
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false; // např. plné úložiště
  }
}

/* ---------- Poslední stažená předpověď pro každé místo ---------- */

export function getCachedForecast(placeId) {
  return read(`forecast:${placeId}`, null); // { place, fetchedAt, forecast }
}

export function saveForecast(place, forecast) {
  const entry = { place, fetchedAt: Date.now(), forecast };
  write(`forecast:${place.id}`, entry);
  return entry;
}

/* ---------- Oblíbená místa ---------- */

export function getFavorites() {
  return read('favorites', []); // [{ id, name, region, lat, lon }]
}

export function isFavorite(id) {
  return getFavorites().some((p) => p.id === id);
}

export function addFavorite(place) {
  const favorites = getFavorites();
  if (favorites.some((p) => p.id === place.id)) return;
  const { id, name, region, lat, lon } = place; // ukládáme jen potřebné údaje
  write('favorites', [...favorites, { id, name, region, lat, lon }]);
}

export function removeFavorite(id) {
  write('favorites', getFavorites().filter((p) => p.id !== id));
}

/* ---------- Deník zápasů ---------- */

export function getMatches() {
  return read('matches', []);
}

// Vrací false, když se zápas nepodařilo uložit (např. plné úložiště).
export function addMatch(match) {
  return write('matches', [...getMatches(), match]);
}

export function deleteMatch(id) {
  write('matches', getMatches().filter((m) => m.id !== id));
}

/* ---------- Kurty v okolí místa ---------- */

export function getCachedCourts(placeId) {
  return read(`courts:${placeId}`, null); // { fetchedAt, courts }
}

export function saveCourts(placeId, courts) {
  const entry = { fetchedAt: Date.now(), courts };
  write(`courts:${placeId}`, entry);
  return entry;
}
