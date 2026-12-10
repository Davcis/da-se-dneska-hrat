# Dá se dneska hrát?

Webová aplikace pro tenisty. Podle předpovědi počasí řekne, jestli se dá hrát venku,
najde kurty a haly v okolí a slouží jako deník odehraných zápasů.

Školní projekt: klientská webová aplikace, která využívá REST API a paměť prohlížeče.
Je napsaná v čistém HTML, CSS a JavaScriptu (ES moduly). Nepoužívá frameworky,
build krok, backend ani API klíče.

**Web:** https://davcis.github.io/da-se-dneska-hrat/

## Co aplikace umí

### 1. Moje místa
- Vyhledání města (až 5 výsledků) a uložení do oblíbených, odebrání z oblíbených.
- U každého místa štítek pro aktuální hodinu: **hraj**, **ujde** nebo **nehraj**.

### 2. Detail místa
- Předpověď na 7 dní. Po výběru dne se ukážou jeho hodiny: teplota, srážky,
  pravděpodobnost srážek, vítr a štítek.
- Tenisové kurty a haly do 20 km seřazené podle vzdálenosti.
  - Jako **hala** se označí `leisure=sports_hall` nebo místo s `indoor=yes`, `covered=yes`
    či jakoukoli značkou `building=*`. Místo štítku počasí ukazuje „Hala: na počasí nezáleží“.
  - `leisure=sports_centre` bez těchto údajů se zobrazí jako **sportovní areál**.
  - Kurt bez názvu se zobrazí jako „Tenisový kurt“ se vzdáleností.
  - Když je aktuální štítek „nehraj“, jsou haly v seznamu první a aplikace je nabídne jako náhradu.

### 3. Deník
- Přidání a smazání zápasu: datum, soupeř, místo, venku/hala, povrch, skóre po setech,
  výhra/prohra (předvyplní se podle setů).
- Bilance celkem a podle povrchu.

## Pravidla štítku

Všechny hranice jsou v konstantě `RULES` na začátku `js/app.js`.

| Štítek | Podmínka |
|---|---|
| **nehraj** | srážky > 0,2 mm **nebo** vítr > 35 km/h **nebo** teplota < 5 °C či > 35 °C |
| **hraj** | bez srážek **a** pravděpodobnost srážek < 30 % **a** vítr < 20 km/h **a** teplota 15–28 °C |
| **ujde** | vše ostatní |

## Použitá API

Všechna API jsou veřejná a bez klíče.

| API | K čemu | Parametry |
|---|---|---|
| [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) `https://geocoding-api.open-meteo.com/v1/search` | vyhledání města | `name`, `count=5`, `language=cs` |
| [Open-Meteo Forecast](https://open-meteo.com/en/docs) `https://api.open-meteo.com/v1/forecast` | hodinová předpověď | `hourly=temperature_2m,precipitation,precipitation_probability,wind_speed_10m`, `forecast_days=7`, `timezone=auto` |
| [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) `https://overpass-api.de/api/interpreter` (záloha `https://overpass.private.coffee/api/interpreter`) | kurty a haly z OpenStreetMap | `sport=tennis` spolu s `leisure=pitch`, `sports_centre` nebo `sports_hall`, `around:20000`, `out center tags` |

Ikony: [Lucide](https://lucide.dev) (pevná verze 0.469.0 z CDN unpkg).

## Data a offline režim

**localStorage** (klíče s předponou `dsdh:`):
- `favorites`: oblíbená místa
- `matches`: zápasy z deníku
- `forecast:<id místa>`: poslední stažená předpověď a čas stažení
- `courts:<id místa>`: poslední seznam kurtů a čas stažení

**Jak dlouho se data nestahují znovu:**
- Předpověď se znovu stahuje nejdřív po 15 minutách.
- Kurty se z cache obnovují nejdřív po 24 hodinách, aby se šetřilo Overpass API.
- Veřejný Overpass bývá přetížený a odpoví „at capacity“ (chyba 502). Při chybách 429
  a 502–504 aplikace server zkusí znovu po 2 s a po 5 s. Když hlavní server `overpass-api.de`
  pořád nemůže nebo do 30 s neodpoví, pošle stejný dotaz na záložní veřejnou instanci
  `overpass.private.coffee`. Když selže i ta, nabídne tlačítko „Zkusit znovu“.
- Když stažení selže nebo je zařízení offline, aplikace ukáže uložená data a čas jejich stažení.
- Service worker (`sw.js`) uloží soubory aplikace a knihovnu ikon, takže se aplikace spustí
  i bez internetu. Soubory aplikace načítá nejdřív ze sítě, aby byla vždy aktuální verze,
  a teprve offline z cache.

## Struktura

```
index.html        kostra stránky, horní lišta a navigace
css/style.css     styly: proměnné, 12sloupcová mřížka, komponenty
js/app.js         směrování, obrazovky, pravidla štítku, práce s cache
js/api.js         volání REST API a zpracování odpovědí (vzdálenost, druh kurtu)
js/storage.js     čtení a zápis do localStorage
js/match.js       logika deníku: kontrola zápasu, skóre, bilance
sw.js             service worker pro spuštění bez internetu
```

**Navigace:** obrazovky se přepínají podle části adresy za `#`: `#/`, `#/misto/<id>`
a `#/denik`. Díky tomu funguje i na GitHub Pages bez nastavení serveru.

**Bezpečnost:** vstupy uživatele i data z API se vkládají jako text (`textContent`,
textové uzly), nikdy přes `innerHTML`.

**Responzivita:**
- Na mobilu je obsah v jednom sloupci se spodní navigací.
- Od 600 px je navigace v horní liště.
- Od 960 px se obrazovky dělí na dva sloupce.
- Odsazení používá jen proměnné `--space-1` až `--space-7`.

## Spuštění

ES moduly a service worker potřebují HTTP server, otevření `index.html` přímo ze souboru
nefunguje. Ve složce projektu spusťte například:

```bash
python3 -m http.server 8080
```

a otevřete http://localhost:8080/. Případně použijte `npx serve` nebo rozšíření Live Server ve VS Code.

## Nasazení na GitHub Pages

1. Nahrajte soubory do větve `main` (všechny cesty jsou relativní).
2. V repozitáři otevřete **Settings → Pages**.
3. V části **Build and deployment** zvolte **Source: Deploy from a branch**,
   větev `main` a složku `/ (root)`, a uložte.
4. Asi za minutu poběží web na `https://<uživatel>.github.io/da-se-dneska-hrat/`.

Po změně seznamu souborů v `sw.js` zvyšte verzi v konstantě `CACHE`.
