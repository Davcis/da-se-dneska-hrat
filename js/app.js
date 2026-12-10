// Hlavní soubor aplikace: směrování mezi obrazovkami a vykreslování.
// Veškerý text (vstupy uživatele i data z API) se vkládá jako text, nikdy jako HTML.

import { searchCities } from './api.js';

const view = document.getElementById('view');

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
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(input.value.trim(), results);
  });

  fill(view,
    el('h1', {}, 'Moje místa'),
    el('p', { class: 'lead' }, 'Najdi město a ulož si ho. Štítek ukáže, jestli se dá právě teď hrát venku.'),
    form,
    results,
  );
}

async function runSearch(query, target) {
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
    fill(target, el('ul', { class: 'list search-results' }, cities.map(searchResultItem)));
  } catch (err) {
    fill(target, stateBox('error', `Vyhledávání selhalo: ${err.message}`));
  }
}

function searchResultItem(place) {
  return el('li', { class: 'card' },
    el('div', { class: 'card-main' },
      el('div', { class: 'card-title' }, place.name),
      el('div', { class: 'card-sub' }, place.region)),
  );
}

/* =========================================================
   Směrování podle části URL za # (funguje i na GitHub Pages)
   ========================================================= */

const routes = [
  { pattern: /^#?\/?$/, tab: 'places', render: renderPlaces },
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
