// Komunikace s REST API. Všechna API jsou veřejná a nepotřebují klíč.

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Společná funkce pro stažení JSONu s časovým limitem a srozumitelnou chybou.
async function getJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (res.status === 429) throw new Error('Server je přetížený, zkus to za chvíli znovu.');
    if (!res.ok) throw new Error(`Server odpověděl chybou ${res.status}.`);
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Server neodpověděl včas.');
    if (err instanceof TypeError) throw new Error('Nepodařilo se připojit k serveru.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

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
