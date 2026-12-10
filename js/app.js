// Hlavní soubor aplikace: směrování mezi obrazovkami a vykreslování.
// Veškerý text (vstupy uživatele i data z API) se vkládá jako text, nikdy jako HTML.

import { searchCities, getForecast } from './api.js';
import {
  getCachedForecast, saveForecast, getFavorites, isFavorite, addFavorite, removeFavorite,
  getMatches, addMatch, deleteMatch,
} from './storage.js';
import {
  SURFACES, MAX_SETS, createMatch, parseSets, winnerFromSets, formatScore, sortMatches, computeStats,
} from './match.js';

const view = document.getElementById('view');

/* =========================================================
   Pravidla štítku "hraj / ujde / nehraj" – všechny hranice na jednom místě
   ========================================================= */

const RULES = {
  // nehraj, když platí aspoň jedna z podmínek
  nehraj: { maxPrecip: 0.2, maxWind: 35, minTemp: 5, maxTemp: 35 }, // mm, km/h, °C
  // hraj, když platí všechny podmínky
  hraj: { maxProb: 30, maxWind: 20, minTemp: 15, maxTemp: 28 }, // %, km/h, °C
  // ujde = všechno ostatní
};

const LABEL_TEXT = { hraj: 'Hraj', ujde: 'Ujde', nehraj: 'Nehraj' };

// Jak dlouho se předpověď nestahuje znovu (šetří API při přepínání obrazovek)
const FORECAST_MAX_AGE = 15 * 60 * 1000;

// Vrátí štítek pro jednu hodinu předpovědi, nebo null, když chybí data.
function rateHour(h) {
  if (h.temp == null || h.precip == null || h.wind == null) return null;
  const no = RULES.nehraj;
  if (h.precip > no.maxPrecip || h.wind > no.maxWind || h.temp < no.minTemp || h.temp > no.maxTemp) {
    return 'nehraj';
  }
  const yes = RULES.hraj;
  // Chybějící pravděpodobnost srážek bereme opatrně: "hraj" pak nedáme.
  if (h.precip === 0 && h.prob != null && h.prob < yes.maxProb && h.wind < yes.maxWind
      && h.temp >= yes.minTemp && h.temp <= yes.maxTemp) {
    return 'hraj';
  }
  return 'ujde';
}

function labelTag(label) {
  if (!label) return el('span', { class: 'tag tag-none' }, 'Bez dat');
  return el('span', { class: `tag tag-${label}` }, LABEL_TEXT[label]);
}

/* =========================================================
   Čas a formátování
   ========================================================= */

// Aktuální čas v místě předpovědi jako text "RRRR-MM-DDTHH".
// API vrací časy v místním čase místa, proto přičteme jeho posun od UTC.
function placeNow(utcOffset) {
  return new Date(Date.now() + utcOffset * 1000).toISOString().slice(0, 13);
}

// Hodina předpovědi, která odpovídá právě teď (nebo null, když je předpověď stará).
function currentHour(forecast) {
  const now = placeNow(forecast.utcOffset);
  return forecast.hours.find((h) => h.time.startsWith(now)) || null;
}

const stampFormat = new Intl.DateTimeFormat('cs-CZ', {
  day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
});
const weekdayFormat = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', timeZone: 'UTC' });

function formatStamp(timestamp) {
  return stampFormat.format(new Date(timestamp));
}

function formatNumber(value, digits = 0) {
  if (value == null) return '–';
  return value.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
}

// Řádek "Staženo 10. 12. 14:05" pod nadpisem
function stampLine(text, timestamp) {
  return el('p', { class: 'stamp' }, icon('clock'), `${text} ${formatStamp(timestamp)}`);
}

/* =========================================================
   Pomocné funkce pro práci s DOM
   ========================================================= */

// Vytvoří element. Řetězce v "children" se vloží jako textové uzly (bezpečné jako textContent).
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Ikona Lucide – <i data-lucide> se po vykreslení nahradí za SVG.
function icon(name, className) {
  return el('i', { 'data-lucide': name, class: className });
}

function refreshIcons() {
  // Když se knihovna ikon nenačte (offline bez cache), aplikace funguje dál bez ikon.
  if (window.lucide) window.lucide.createIcons();
}

// Stavová hláška: načítání, chyba, prázdný seznam nebo informace.
function stateBox(type, text) {
  const icons = { loading: 'loader-circle', error: 'circle-alert', empty: 'info', info: 'info' };
  const box = el('p', { class: `state state-${type}`, role: type === 'error' ? 'alert' : 'status' },
    icon(icons[type], type === 'loading' ? 'spin' : null), el('span', {}, text));
  return box;
}

// Nadpis obrazovky s krátkým popisem
function pageHeader(title, text) {
  return el('header', { class: 'stack stack-sm' }, el('h1', {}, title), el('p', { class: 'lead' }, text));
}

// Nahradí obsah prvku a převede ikony.
function fill(target, ...nodes) {
  target.replaceChildren(...nodes.flat().filter(Boolean));
  refreshIcons();
}

/* =========================================================
   Obrazovka 1: Moje místa
   ========================================================= */

function renderPlaces() {
  const results = el('div', { class: 'results', 'aria-live': 'polite' });
  const input = el('input', {
    type: 'search', name: 'city', placeholder: 'Např. Brno', autocomplete: 'off',
    'aria-label': 'Název města', required: true, minlength: 2,
  });
  const form = el('form', { class: 'search', role: 'search' },
    input, el('button', { class: 'btn', type: 'submit' }, icon('search'), 'Hledat'));
  const favoritesBox = el('section', { 'aria-live': 'polite' });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // Po uložení města z výsledků se překreslí seznam oblíbených
    runSearch(input.value.trim(), results, () => renderFavorites(favoritesBox));
  });

  // Na mobilu pod sebou, na desktopu hledání vlevo (5/12) a uložená místa vpravo (7/12)
  fill(view, el('div', { class: 'stack stack-lg' },
    pageHeader('Moje místa', 'Najdi město a ulož si ho. Štítek ukáže, jestli se dá právě teď hrát venku.'),
    el('div', { class: 'grid' },
      el('section', { class: 'col-lg-5 stack' }, el('h2', {}, 'Hledat město'), form, results),
      el('section', { class: 'col-lg-7 stack' }, el('h2', {}, 'Uložená místa'), favoritesBox))));
  renderFavorites(favoritesBox);
}

function renderFavorites(target) {
  const favorites = getFavorites();
  if (favorites.length === 0) {
    fill(target, stateBox('empty', 'Zatím nemáš uložená žádná místa. Vyhledej město a ulož si ho.'));
    return;
  }
  fill(target, el('ul', { class: 'list' }, favorites.map((place) => favoriteItem(place, target))));
}

// Karta oblíbeného místa: název, štítek pro aktuální hodinu a tlačítko pro odebrání.
function favoriteItem(place, listBox) {
  const status = el('div', { class: 'card-side' });
  const note = el('div', { class: 'card-sub' });
  const removeButton = el('button', {
    class: 'icon-btn', type: 'button', title: 'Odebrat', 'aria-label': `Odebrat ${place.name}`,
  }, icon('trash-2'));
  removeButton.addEventListener('click', () => {
    removeFavorite(place.id);
    renderFavorites(listBox);
  });

  // Nejdřív ukážeme štítek z uložené předpovědi, po stažení nové ho aktualizujeme.
  const cached = getCachedForecast(place.id);
  showFavoriteStatus(status, note, cached, null, !cached);
  loadForecast(place).then(({ entry, error }) => showFavoriteStatus(status, note, entry, error, false));

  return el('li', { class: 'card' },
    el('a', { class: 'card-main', href: `#/misto/${encodeURIComponent(place.id)}` },
      el('div', { class: 'card-title' }, place.name),
      el('div', { class: 'card-sub' }, place.region),
      note),
    status,
    removeButton);
}

function showFavoriteStatus(status, note, entry, error, loading) {
  if (loading) {
    fill(status, icon('loader-circle', 'spin'));
    return;
  }
  const now = entry ? currentHour(entry.forecast) : null;
  fill(status,
    now ? el('span', { class: 'muted small' }, `${formatNumber(now.temp, 1)} °C`) : null,
    labelTag(now ? rateHour(now) : null));
  // Když se nepodařilo stáhnout novou předpověď, ukážeme, z kdy jsou uložená data.
  if (!error) note.textContent = '';
  else if (entry) note.textContent = `Uložená data z ${formatStamp(entry.fetchedAt)}`;
  else note.textContent = 'Předpověď není k dispozici';
}

async function runSearch(query, target, onSaved) {
  if (query.length < 2) {
    fill(target, stateBox('error', 'Zadej aspoň 2 znaky.'));
    return;
  }
  if (!navigator.onLine) {
    fill(target, stateBox('error', 'Vyhledávání potřebuje internet. Uložená místa ale fungují i offline.'));
    return;
  }
  fill(target, stateBox('loading', 'Hledám…'));
  try {
    const cities = await searchCities(query);
    if (cities.length === 0) {
      fill(target, stateBox('empty', `Město „${query}“ jsme nenašli. Zkus jiný název.`));
      return;
    }
    fill(target, el('ul', { class: 'list search-results' }, cities.map((c) => searchResultItem(c, onSaved))));
  } catch (err) {
    fill(target, stateBox('error', `Vyhledávání selhalo: ${err.message}`));
  }
}

function searchResultItem(place, onSaved) {
  knownPlaces.set(place.id, place);
  const saveButton = el('button', { class: 'btn btn-ghost btn-small', type: 'button' });
  const showSaved = () => {
    saveButton.disabled = true;
    fill(saveButton, icon('check'), 'Uloženo');
  };
  if (isFavorite(place.id)) showSaved();
  else fill(saveButton, icon('plus'), 'Uložit');
  saveButton.addEventListener('click', () => {
    addFavorite(place);
    showSaved();
    onSaved();
  });

  return el('li', { class: 'card' },
    el('a', { class: 'card-main', href: `#/misto/${encodeURIComponent(place.id)}` },
      el('div', { class: 'card-title' }, place.name),
      el('div', { class: 'card-sub' }, place.region)),
    saveButton,
  );
}

/* =========================================================
   Načítání předpovědi s pamětí v localStorage
   ========================================================= */

// Místa z posledního vyhledávání (jen v paměti, dokud se stránka nezavře)
const knownPlaces = new Map();

function findPlace(id) {
  return getFavorites().find((p) => p.id === id)
    || knownPlaces.get(id)
    || getCachedForecast(id)?.place
    || null;
}

// Vrátí { entry, error }. Entry je uložená předpověď { place, fetchedAt, forecast }.
// Čerstvou předpověď z paměti použije rovnou, jinak stáhne novou.
// Když stažení selže (např. offline), vrátí poslední uloženou.
async function loadForecast(place) {
  const cached = getCachedForecast(place.id);
  const isFresh = cached && Date.now() - cached.fetchedAt < FORECAST_MAX_AGE;
  if (isFresh) return { entry: cached, error: null };
  if (!navigator.onLine) return { entry: cached, error: 'Jsi offline.' };
  try {
    const forecast = await getForecast(place.lat, place.lon);
    return { entry: saveForecast(place, forecast), error: null };
  } catch (err) {
    return { entry: cached, error: err.message };
  }
}

/* =========================================================
   Obrazovka 2: Detail místa
   ========================================================= */

async function renderDetail(id) {
  const place = findPlace(id);
  if (!place) {
    fill(view, backLink(), stateBox('error', 'Tohle místo neznáme. Vyhledej ho prosím znovu.'));
    return;
  }

  // Na desktopu předpověď vlevo (7/12) a kurty vpravo (5/12)
  const forecastBox = el('section', { class: 'col-lg-7 stack' }, stateBox('loading', 'Načítám předpověď…'));
  fill(view, el('div', { class: 'stack stack-lg' },
    el('div', { class: 'stack stack-sm' },
      backLink(),
      el('div', { class: 'detail-head' },
        el('div', {},
          el('h1', {}, place.name),
          el('p', { class: 'muted' }, place.region)),
        favoriteToggle(place))),
    el('div', { class: 'grid' }, forecastBox)));

  const { entry, error } = await loadForecast(place);
  if (!entry) {
    fill(forecastBox, stateBox('error', `Předpověď se nepodařilo načíst. ${error}`));
    return;
  }
  renderForecast(forecastBox, entry, error);
}

// Tlačítko Uložit / Uloženo v detailu místa
function favoriteToggle(place) {
  const button = el('button', { class: 'btn btn-ghost btn-small', type: 'button' });
  const update = () => {
    const saved = isFavorite(place.id);
    button.classList.toggle('is-saved', saved);
    button.setAttribute('aria-pressed', String(saved));
    fill(button, icon('star'), saved ? 'Uloženo' : 'Uložit');
  };
  button.addEventListener('click', () => {
    if (isFavorite(place.id)) removeFavorite(place.id);
    else addFavorite(place);
    update();
  });
  update();
  return button;
}

function backLink() {
  return el('a', { class: 'back', href: '#/' }, icon('chevron-left'), 'Moje místa');
}

function renderForecast(target, entry, error) {
  const { forecast } = entry;
  const now = currentHour(forecast);
  const days = groupByDay(forecast);

  const parts = [stampLine('Předpověď stažena', entry.fetchedAt)];
  if (error) parts.push(stateBox('info', `Zobrazuji uloženou předpověď. (${error})`));

  if (now) {
    parts.push(el('div', { class: 'now panel' },
      el('div', {},
        el('div', { class: 'muted small' }, `Teď (${now.time.slice(11)})`),
        el('div', { class: 'now-temp' }, `${formatNumber(now.temp, 1)} °C`),
        el('div', { class: 'muted small' },
          `Srážky ${formatNumber(now.precip, 1)} mm · ${formatNumber(now.prob)} % · vítr ${formatNumber(now.wind)} km/h`)),
      labelTag(rateHour(now))));
  }

  if (days.length === 0) {
    parts.push(stateBox('empty', 'Uložená předpověď je už stará. Připoj se k internetu a načti novou.'));
    fill(target, parts);
    return;
  }

  // Výběr dne – čipy; po kliknutí se překreslí jen tabulka hodin
  const hoursBox = el('div', { class: 'stack stack-sm' });
  const dayButtons = days.map((day, i) => {
    const best = bestLabel(day.hours);
    const button = el('button', { class: 'day', type: 'button', 'aria-pressed': i === 0 ? 'true' : 'false' },
      el('span', { class: 'day-name' }, dayName(day.date, forecast)),
      el('span', { class: 'day-date' }, shortDate(day.date)),
      best ? el('span', { class: `dot dot-${best}`, title: `Nejlepší hodina: ${LABEL_TEXT[best]}` }) : null);
    button.addEventListener('click', () => {
      dayButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      fill(hoursBox, hoursTable(day.hours, now));
    });
    return button;
  });

  parts.push(
    el('h2', {}, 'Předpověď na 7 dní'),
    el('div', { class: 'days', role: 'group', 'aria-label': 'Výběr dne' }, dayButtons),
    hoursBox,
  );
  fill(target, parts);
  fill(hoursBox, hoursTable(days[0].hours, now));
}

// Rozdělí hodiny podle dnů; dny a hodiny, které už v místě proběhly, vynechá.
function groupByDay(forecast) {
  const nowKey = placeNow(forecast.utcOffset);
  const days = new Map();
  for (const h of forecast.hours) {
    if (h.time.slice(0, 13) < nowKey) continue;
    const date = h.time.slice(0, 10);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(h);
  }
  return [...days].map(([date, hours]) => ({ date, hours }));
}

// Nejlepší štítek dne (pro barevnou tečku u čipu)
function bestLabel(hours) {
  const labels = hours.map(rateHour);
  return ['hraj', 'ujde', 'nehraj'].find((l) => labels.includes(l)) || null;
}

function dayName(date, forecast) {
  const today = placeNow(forecast.utcOffset).slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00Z`) + 86400000).toISOString().slice(0, 10);
  if (date === today) return 'Dnes';
  if (date === tomorrow) return 'Zítra';
  return weekdayFormat.format(new Date(`${date}T12:00Z`));
}

function shortDate(date) {
  const [, month, day] = date.split('-');
  return `${Number(day)}. ${Number(month)}.`;
}

function hoursTable(hours, now) {
  const head = (iconName, text) => el('th', { scope: 'col', title: text }, icon(iconName), el('span', { class: 'sr-only' }, text));
  return [
    el('table', { class: 'hours' },
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, 'Čas'),
        el('th', { scope: 'col' }, 'Štítek'),
        head('thermometer', 'Teplota (°C)'),
        head('droplets', 'Srážky (mm)'),
        head('umbrella', 'Pravděpodobnost srážek (%)'),
        head('wind', 'Vítr (km/h)'))),
      el('tbody', {}, hours.map((h) => el('tr', { class: now && h.time === now.time ? 'is-now' : null },
        el('td', {}, h.time.slice(11)),
        el('td', {}, labelTag(rateHour(h))),
        el('td', {}, `${formatNumber(h.temp, 1)}°`),
        el('td', {}, formatNumber(h.precip, 1)),
        el('td', {}, `${formatNumber(h.prob)} %`),
        el('td', {}, formatNumber(h.wind)))))),
    el('p', { class: 'muted small' }, 'Teplota °C · srážky mm · pravděpodobnost srážek % · vítr km/h'),
  ];
}

/* =========================================================
   Obrazovka 3: Deník zápasů
   ========================================================= */

function renderDiary() {
  const matches = getMatches();
  const form = matchForm();
  // Na desktopu bilance a formulář vlevo (5/12), seznam zápasů vpravo (7/12)
  fill(view, el('div', { class: 'stack stack-lg' },
    pageHeader('Deník zápasů', 'Zapisuj si zápasy a sleduj, na jakém povrchu se ti daří.'),
    el('div', { class: 'grid' },
      el('section', { class: 'col-lg-5 stack' },
        el('h2', {}, 'Bilance'),
        statsSection(matches),
        el('details', { class: 'add-match', open: matches.length === 0 },
          el('summary', {}, icon('plus'), 'Přidat zápas'),
          form)),
      el('section', { class: 'col-lg-7 stack' },
        el('h2', {}, 'Odehrané zápasy'),
        matches.length === 0
          ? stateBox('empty', 'Zatím tu nejsou žádné zápasy. Přidej první pomocí formuláře.')
          : el('ul', { class: 'list' }, sortMatches(matches).map(matchItem))))));
}

function statsSection(matches) {
  const { overall, bySurface } = computeStats(matches);
  const stat = (value, label) => el('div', { class: 'stat' },
    el('div', { class: 'stat-value' }, value), el('div', { class: 'stat-label' }, label));
  return el('div', { class: 'stack stack-sm' },
    el('div', { class: 'stats' },
      stat(overall.wins, 'Výhry'),
      stat(overall.losses, 'Prohry'),
      stat(overall.total ? `${overall.percent} %` : '–', 'Úspěšnost')),
    bySurface.length > 0 && el('ul', { class: 'surface-list' },
      bySurface.map((s) => el('li', {},
        el('span', {}, s.name),
        el('span', {}, `${s.wins} : ${s.losses} · ${s.percent} %`)))));
}

function matchItem(match) {
  const deleteButton = el('button', {
    class: 'icon-btn', type: 'button', title: 'Smazat', 'aria-label': `Smazat zápas se soupeřem ${match.opponent}`,
  }, icon('trash-2'));
  deleteButton.addEventListener('click', () => {
    if (!confirm(`Opravdu smazat zápas se soupeřem ${match.opponent}?`)) return;
    deleteMatch(match.id);
    renderDiary();
  });

  const details = [
    formatDate(match.date),
    match.place,
    match.indoor ? 'Hala' : 'Venku',
    SURFACES[match.surface],
  ].filter(Boolean).join(' · ');

  return el('li', { class: 'card match-card' },
    el('div', { class: 'card-main' },
      el('div', { class: 'card-title' }, match.opponent),
      el('div', { class: 'card-sub' }, details),
      el('div', { class: 'score' }, formatScore(match.sets))),
    el('div', { class: 'card-side' },
      el('span', { class: `tag ${match.win ? 'tag-win' : 'tag-loss'}` }, match.win ? 'Výhra' : 'Prohra'),
      deleteButton));
}

// "2026-12-10" -> "10. 12. 2026"
function formatDate(date) {
  const [year, month, day] = date.split('-');
  return `${Number(day)}. ${Number(month)}. ${year}`;
}

// Dnešní datum ve tvaru pro <input type="date">
function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function matchForm() {
  const error = el('p', { class: 'form-error', role: 'alert', hidden: true });
  const field = (labelText, control) => el('div', { class: 'field' }, el('label', {}, labelText, control));
  // Skupina přepínačů (radio) vzhledu "segmented"
  const segmented = (name, legend, options) => el('fieldset', { class: 'field plain' },
    el('legend', {}, legend),
    el('div', { class: 'segmented' }, options.map(([value, text, checked]) => el('label', {},
      el('input', { type: 'radio', name, value, checked }), el('span', {}, text)))));

  // Nabídka míst pro pole "Místo" – uložená oblíbená místa
  const placeList = el('datalist', { id: 'place-options' },
    getFavorites().map((p) => el('option', { value: p.name })));

  const setsBox = el('div', { class: 'sets' });
  const addSetRow = () => {
    const n = setsBox.children.length + 1;
    const num = (who) => el('input', {
      type: 'number', inputmode: 'numeric', min: 0, max: 20, name: `set${n}-${who}`,
      'aria-label': `${n}. set – ${who === 'me' ? 'moje gamy' : 'gamy soupeře'}`,
    });
    setsBox.append(el('div', { class: 'set-row' },
      el('span', {}, `${n}. set`), num('me'), el('span', {}, ':'), num('opp')));
    addSetButton.hidden = setsBox.children.length >= MAX_SETS;
  };
  const addSetButton = el('button', { class: 'btn btn-ghost btn-small', type: 'button' }, icon('plus'), 'Přidat set');
  addSetButton.addEventListener('click', () => {
    addSetRow();
    refreshIcons();
  });

  const form = el('form', { class: 'stack', novalidate: true },
    el('div', { class: 'row' },
      field('Datum', el('input', { type: 'date', name: 'date', value: todayIso(), required: true })),
      field('Soupeř', el('input', { type: 'text', name: 'opponent', maxlength: 60, required: true, autocomplete: 'off' }))),
    field('Místo', el('input', { type: 'text', name: 'place', maxlength: 60, list: 'place-options', placeholder: 'Nepovinné' })),
    placeList,
    segmented('indoor', 'Kde', [['venku', 'Venku', true], ['hala', 'Hala', false]]),
    field('Povrch', el('select', { name: 'surface', required: true },
      el('option', { value: '' }, 'Vyber povrch'),
      Object.entries(SURFACES).map(([key, name]) => el('option', { value: key }, name)))),
    el('fieldset', { class: 'field plain' },
      el('legend', {}, 'Skóre po setech (já : soupeř)'),
      setsBox,
      addSetButton),
    segmented('result', 'Výsledek', [['win', 'Výhra', false], ['loss', 'Prohra', false]]),
    error,
    el('button', { class: 'btn btn-block', type: 'submit' }, icon('check'), 'Uložit zápas'));

  for (let i = 0; i < 3; i++) addSetRow();

  // Podle zadaných setů rovnou předvyplníme výhru nebo prohru (dá se změnit ručně).
  const readSets = () => [...setsBox.children].map((row) => [...row.querySelectorAll('input')].map((i) => i.value.trim()));
  setsBox.addEventListener('input', () => {
    const win = winnerFromSets(parseSets(readSets()));
    if (win !== null) form.elements.result.value = win ? 'win' : 'loss';
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = form.elements;
    const { match, error: message } = createMatch({
      date: f.date.value,
      opponent: f.opponent.value,
      place: f.place.value,
      indoor: f.indoor.value,
      surface: f.surface.value,
      sets: readSets(),
      result: f.result.value,
    });
    if (message) {
      error.textContent = message;
      error.hidden = false;
      return;
    }
    if (!addMatch(match)) {
      error.textContent = 'Zápas se nepodařilo uložit – úložiště prohlížeče je plné nebo zakázané.';
      error.hidden = false;
      return;
    }
    renderDiary();
  });
  return form;
}

/* =========================================================
   Směrování podle části URL za # (funguje i na GitHub Pages)
   ========================================================= */

const routes = [
  { pattern: /^#?\/?$/, tab: 'places', render: renderPlaces },
  { pattern: /^#\/misto\/([^/]+)$/, tab: 'places', render: renderDetail },
  { pattern: /^#\/denik$/, tab: 'diary', render: renderDiary },
];

function router() {
  const hash = location.hash || '#/';
  const route = routes.find((r) => r.pattern.test(hash));
  if (!route) {
    location.hash = '#/';
    return;
  }
  const params = hash.match(route.pattern).slice(1).map(decodeURIComponent);
  // Zvýraznění aktivní záložky ve spodní navigaci
  document.querySelectorAll('.tabbar a').forEach((a) => {
    if (a.dataset.tab === route.tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  route.render(...params);
}

/* =========================================================
   Stav připojení
   ========================================================= */

function updateNetStatus() {
  document.getElementById('net-status').hidden = navigator.onLine;
}

window.addEventListener('hashchange', router);
window.addEventListener('online', updateNetStatus);
window.addEventListener('offline', updateNetStatus);

updateNetStatus();
router();
