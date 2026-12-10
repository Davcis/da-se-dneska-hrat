// Komunikace s REST API. Všechna API jsou veřejná a nepotřebují klíč.

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Společná funkce pro stažení JSONu s časovým limitem a srozumitelnou chybou.
async function getJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw httpError(res.status);
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw retryable(new Error('Server neodpověděl včas.'));
    if (err instanceof TypeError) throw new Error('Nepodařilo se připojit k serveru.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Chyby 429 a 502–504 znamenají přetížený server – takový požadavek má smysl zopakovat.
function httpError(status) {
  if ([429, 502, 503, 504].includes(status)) {
    return retryable(new Error(`Server je přetížený (chyba ${status}), zkus to za chvíli znovu.`));
  }
  return new Error(`Server odpověděl chybou ${status}.`);
}

function retryable(error) {
  error.retryable = true;
  return error;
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

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const COURTS_RADIUS_M = 20000; // hledáme do 20 km

// Dotaz v jazyce Overpass QL: tenisové kurty, sportovní areály a haly v okruhu.
// "nwr" = body, cesty i relace; "out center" vrátí u ploch jejich střed.
function courtsQuery(lat, lon) {
  const around = `around:${COURTS_RADIUS_M},${lat},${lon}`;
  return `[out:json][timeout:25];
(
  nwr["sport"="tennis"]["leisure"="pitch"](${around});
  nwr["sport"="tennis"]["leisure"="sports_centre"](${around});
  nwr["sport"="tennis"]["leisure"="sports_hall"](${around});
);
out center tags;`;
}

// Kurty a haly v okolí, seřazené podle vzdálenosti.
export async function getCourts(lat, lon) {
  const body = new URLSearchParams({ data: courtsQuery(lat, lon) });
  const request = () => getJson(OVERPASS_URL, { method: 'POST', body }, 30000);
  let data;
  try {
    data = await request();
  } catch (err) {
    // Veřejný Overpass bývá přetížený – po krátké pauze to zkusíme ještě jednou
    if (!err.retryable) throw err;
    await wait(3000);
    data = await request();
  }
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
