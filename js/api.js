// Komunikace s REST API. Všechna API jsou veřejná a nepotřebují klíč.

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Společná funkce pro stažení JSONu s časovým limitem a srozumitelnou chybou.
async function getJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw httpError(res.status);
    // Některé servery při chybě vrátí stav 200, ale místo JSONu stránku HTML
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Server vrátil chybnou odpověď.');
    }
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Server neodpověděl včas.');
    if (err instanceof TypeError) throw new Error('Nepodařilo se připojit k serveru.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Chyby 429 a 502–504 znamenají přetížený server
function httpError(status) {
  if ([429, 502, 503, 504].includes(status)) {
    const error = new Error(`Server je přetížený (chyba ${status}).`);
    error.busy = true; // takový požadavek má smysl za chvíli zopakovat
    return error;
  }
  return new Error(`Server odpověděl chybou ${status}.`);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Vyhledání města – vrací max. 5 výsledků ve tvaru, který používá zbytek aplikace.
export async function searchCities(name) {
  const params = new URLSearchParams({ name, count: 5, language: 'cs' });
  const data = await getJson(`${GEO_URL}?${params}`);
  // Když API nic nenajde, pole "results" v odpovědi úplně chybí.
  return (data.results || []).map((r) => ({
    id: String(r.id),
    name: r.name,
    region: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

// Hodinová předpověď na 7 dní. Časy jsou v místním čase daného místa (timezone=auto).
export async function getForecast(lat, lon) {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    hourly: 'temperature_2m,precipitation,precipitation_probability,wind_speed_10m',
    forecast_days: 7,
    timezone: 'auto',
  });
  const data = await getJson(`${FORECAST_URL}?${params}`);
  const h = data.hourly;
  // Pole hodnot převedeme na seznam hodin – s tím se dál pracuje jednodušeji.
  return {
    utcOffset: data.utc_offset_seconds, // posun místního času proti UTC v sekundách
    hours: h.time.map((time, i) => ({
      time, // např. "2026-12-10T14:00"
      temp: h.temperature_2m[i],
      precip: h.precipitation[i],
      prob: h.precipitation_probability[i],
      wind: h.wind_speed_10m[i],
    })),
  };
}

// Hlavní server ze zadání a záložní veřejná instance se stejným API.
// Veřejné servery bývají přetížené, proto se při chybě zkusí další v pořadí.
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const OVERPASS_TIMEOUT = 30000; // limit na jeden server (ms) – víc než [timeout:25] v dotazu
// Přetížený server odpoví „plno“ hned. Zkusíme ho proto znovu po těchto pauzách (ms).
const OVERPASS_RETRY_DELAYS = [2000, 5000];
const COURTS_RADIUS_M = 20000; // hledáme do 20 km

// Dotaz v jazyce Overpass QL: tenisové kurty (pitch), sportovní areály a haly v okruhu.
// Jeden dotaz s regulárním výrazem – server projde okruh jen jednou (rychlejší než 3 dotazy).
// "nwr" = body, cesty i relace; "out center" vrátí u ploch jejich střed.
function courtsQuery(lat, lon) {
  return `[out:json][timeout:25];
nwr["sport"="tennis"]["leisure"~"^(pitch|sports_centre|sports_hall)$"](around:${COURTS_RADIUS_M},${lat},${lon});
out center tags;`;
}

// Jeden server Overpass: při přetížení ho zkusí znovu, jinak vrátí data, nebo null
// (a chybu zapíše do pole errors).
async function askOverpass(url, body, errors) {
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await getJson(url, { method: 'POST', body }, OVERPASS_TIMEOUT);
      // Když server dotaz nestihne, vrátí JSON s chybou v "remark" a prázdný seznam
      if (data.remark && /error/i.test(data.remark)) throw new Error('Server dotaz nedokončil.');
      return data;
    } catch (err) {
      if (err.busy && attempt < OVERPASS_RETRY_DELAYS.length) {
        await wait(OVERPASS_RETRY_DELAYS[attempt]);
        continue;
      }
      errors.push(`${new URL(url).host}: ${err.message}`);
      return null;
    }
  }
}

// Kurty a haly v okolí, seřazené podle vzdálenosti.
export async function getCourts(lat, lon) {
  const body = new URLSearchParams({ data: courtsQuery(lat, lon) });
  let data = null;
  const errors = []; // chyba každého serveru, aby bylo vidět, co se pokazilo kde
  for (const url of OVERPASS_URLS) {
    data = await askOverpass(url, body, errors);
    if (data) break; // úspěch – další server nezkoušíme
  }
  if (!data) throw new Error(`Žádný server Overpass teď neodpovídá (${errors.join(' · ')})`);
  return data.elements
    .map((item) => {
      const tags = item.tags || {};
      // Body mají souřadnice přímo, plochy (cesty, relace) ve "center"
      const itemLat = item.lat ?? item.center?.lat;
      const itemLon = item.lon ?? item.center?.lon;
      return {
        osmType: item.type, // node / way / relation – kvůli odkazu na mapu
        osmId: item.id,
        name: tags.name || null,
        kind: courtKind(tags),
        surface: tags.surface || null,
        distance: distanceKm(lat, lon, itemLat, itemLon),
      };
    })
    .filter((court) => !Number.isNaN(court.distance))
    .sort((a, b) => a.distance - b.distance);
}

// Druh místa:
// "hall"    – sports_hall, nebo indoor=yes, covered=yes či jakákoli značka building
// "centre"  – sports_centre bez těchto údajů (sportovní areál, nevíme jestli kryté)
// "outdoor" – venkovní kurt
function courtKind(tags) {
  const isIndoor = tags.leisure === 'sports_hall'
    || tags.indoor === 'yes'
    || tags.covered === 'yes'
    || (tags.building !== undefined && tags.building !== 'no');
  if (isIndoor) return 'hall';
  if (tags.leisure === 'sports_centre') return 'centre';
  return 'outdoor';
}

// Vzdálenost dvou bodů na Zemi v km (Haversinův vzorec)
function distanceKm(lat1, lon1, lat2, lon2) {
  if (lat2 == null || lon2 == null) return NaN;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
