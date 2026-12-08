// =========================================================
//  ▼▼▼ NIE USUWAJ – symulacja sieci dla panelu testów ▼▼▼
//  Panel może „wyłączyć sieć” albo ją spowolnić. Działa to na
//  każde wywołanie fetch() w tym pliku, więc testuje TWOJE strategie.
// =========================================================
let symulacja = { offline: false, opoznienieMs: 0 };
const prawdziwyFetch = self.fetch.bind(self);
self.fetch = async (...argumenty) => {
  if (symulacja.offline) throw new TypeError('Symulowany brak sieci (panel testów)');
  if (symulacja.opoznienieMs) await new Promise((r) => setTimeout(r, symulacja.opoznienieMs));
  return prawdziwyFetch(...argumenty);
};
const prawdziweRespondWith = FetchEvent.prototype.respondWith;
FetchEvent.prototype.respondWith = function (odpowiedz) {
  this.__obsluzone = true;
  return prawdziweRespondWith.call(this, odpowiedz);
};
self.addEventListener('message', (event) => {
  if (event.data?.typ === 'symulacja') {
    symulacja = { offline: Boolean(event.data.offline), opoznienieMs: Number(event.data.opoznienieMs) || 0 };
    event.ports[0]?.postMessage('ok');
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲

// =========================================================
//  sw.js – Ptasi Dziennik – TWOJE ZADANIE
//
//  Na razie ten Service Worker przepuszcza wszystko do sieci,
//  więc bez internetu aplikacja nie działa. Zrób z niej offline-first.
//  Pracuj po kolei według poziomów z panelu testów (TODO 1–6).
// =========================================================

// importScripts('./js/db.js');   // BONUS: odkomentuj, jeśli robisz Background Sync

// TODO 1 (poziom 1–2): stałe
//   - WERSJA, np. 'v1'
//   - osobne nazwy cache Z WERSJĄ na końcu, np. `ptasi-statyczny-${WERSJA}`,
//     `ptasi-dane-${WERSJA}`, `ptasi-obrazy-${WERSJA}` (słowo „obrazy” jest ważne dla panelu)
//   - APP_SHELL: lista plików potrzebnych do startu bez sieci
//     (strona, offline.html, CSS, wszystkie pliki JS, data/gatunki.json, img/zastepczy.svg…)
importScripts('./js/db.js');

const WERSJA = 'v1';
const CACHE_STATYCZNY = `ptasi-statyczny-${WERSJA}`;
const CACHE_DANE = `ptasi-dane-${WERSJA}`;
const CACHE_OBRAZY = `ptasi-obrazy-${WERSJA}`;
const AKTUALNE_CACHE = [CACHE_STATYCZNY, CACHE_DANE, CACHE_OBRAZY];

const LIMIT_OBRAZOW = 10;
const LIMIT_SIECI_MS = 3000;

const APP_SHELL = [
  './',
  './index.html',
  './offline.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/panel-testow.js',
  './data/gatunki.json',
  './img/zastepczy.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// TODO 2 (poziom 1): install – zapisz APP_SHELL w cache (event.waitUntil + cache.addAll)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_STATYCZNY).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

// TODO 3 (poziom 2): activate – usuń wszystkie cache, których nazwy nie są aktualne
//   (caches.keys() + caches.delete()). Panel sprawdzi, czy zniknął „ptasi-statyczny-v0”.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((klucze) =>
        Promise.all(
          klucze
            .filter((klucz) => !AKTUALNE_CACHE.includes(klucz))
            .map((klucz) => caches.delete(klucz))
        )
      )
      .then(() => self.clients.claim())
  );
});

// TODO 4: fetch – router. Każdy rodzaj zasobu potrzebuje innej strategii:
//   - url.pathname zaczyna się od '/api/'   → dane: network first z limitem czasu 3 s (TODO 6)
//   - request.destination === 'image'       → obrazki: cache first + limit 10 wpisów
//                                              + img/zastepczy.svg, gdy brak sieci (TODO 5)
//   - request.mode === 'navigate'           → strony: app shell z cache ({ ignoreSearch: true }),
//                                              potem sieć, na końcu offline.html
//   - pozostałe (CSS, JS, JSON)             → cache first
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstZLimitem(request));
    return;
  }

  if (request.destination === 'image') {
    event.respondWith(obsluzObrazek(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(obsluzNawigacje(request));
    return;
  }

  event.respondWith(cacheFirstStatyczne(request));
});

// TODO 5 (poziom 2): funkcja przytnijCache(nazwa, max) – usuń najstarsze wpisy,
//   gdy w cache jest ich więcej niż max (cache.keys() zwraca je w kolejności dodania)

// TODO 6 (poziom 3): funkcja networkFirstZLimitem(request)
//   - wyślij żądanie do sieci; udaną odpowiedź zapisz w cache (pamiętaj o res.clone())
//   - jeśli sieć nie odpowie w 3 s (Promise.race) albo zgłosi błąd – oddaj kopię z cache
//   - brak kopii i brak sieci → new Response('[]', { headers: { 'Content-Type': 'application/json' } })
//   - wskazówka: dopisz do odpowiedzi z cache nagłówek 'X-Z-Cache', a app.js pokaże
//     „Brak połączenia – pokazuję ostatnio zapisane dane”
async function obsluzNawigacje(request) {
  const zCache = await caches.match(request, { ignoreSearch: true });
  if (zCache) return zCache;

  try {
    return await fetch(request);
  } catch {
    return caches.match('./offline.html');
  }
}

async function cacheFirstStatyczne(request) {
  const zCache = await caches.match(request);
  if (zCache) return zCache;

  const res = await fetch(request);
  if (res.ok) {
    const cache = await caches.open(CACHE_STATYCZNY);
    await cache.put(request, res.clone());
  }
  return res;
}

async function obsluzObrazek(request) {
  const zCache = await caches.match(request);
  if (zCache) return zCache;

  try {
    const res = await fetch(request);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const cache = await caches.open(CACHE_OBRAZY);
    await cache.put(request, res.clone());
    await przytnijCache(CACHE_OBRAZY, LIMIT_OBRAZOW);
    return res;
  } catch {
    return caches.match('./img/zastepczy.svg');
  }
}

async function przytnijCache(nazwa, max) {
  const cache = await caches.open(nazwa);
  const klucze = await cache.keys();
  if (klucze.length > max) {
    const doUsuniecia = klucze.slice(0, klucze.length - max);
    await Promise.all(doUsuniecia.map((klucz) => cache.delete(klucz)));
  }
}

function oznaczJakoZCache(odp) {
  const naglowki = new Headers(odp.headers);
  naglowki.set('X-Z-Cache', '1');
  return new Response(odp.body, {
    status: odp.status,
    statusText: odp.statusText,
    headers: naglowki,
  });
}

async function networkFirstZLimitem(request) {
  const cache = await caches.open(CACHE_DANE);
  let timer;

  const pobranie = fetch(request).then(async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await cache.put(request, res.clone());
    return res;
  });

  const limit = new Promise((_, odrzuc) => {
    timer = setTimeout(() => odrzuc(new Error('Przekroczono limit czasu sieci')), LIMIT_SIECI_MS);
  });

  try {
    const odp = await Promise.race([pobranie, limit]);
    clearTimeout(timer);
    return odp;
  } catch {
    clearTimeout(timer);
    pobranie.catch(() => {});
    const zCache = await cache.match(request);
    if (zCache) return oznaczJakoZCache(zCache);
    return new Response('[]', {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Z-Cache': '1',
      },
    });
  }
}
// BONUS: zdarzenie 'sync' z tagiem 'wyslij-kolejke' – wyślij obserwacje z kolejkaDB
//   (event.waitUntil; odrzucona obietnica = przeglądarka spróbuje ponownie później)

self.addEventListener('sync', (event) => {
  if (event.tag === 'wyslij-kolejke') {
    event.waitUntil(wyslijKolejkeZSW());
  }
});

async function wyslijKolejkeZSW() {
  const oczekujace = await self.kolejkaDB.wszystkie();
  for (const obs of oczekujace) {
    const res = await fetch('./api/obserwacje', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await self.kolejkaDB.usun(obs.id);
  }
}

// =========================================================
//  ▼▼▼ NIE USUWAJ – musi zostać NA KOŃCU pliku ▼▼▼
//  Żądania, których nie obsłużył Twój kod, w trybie symulacji
//  offline kończą się błędem sieci – tak jak naprawdę bez internetu.
// =========================================================
self.addEventListener('fetch', (event) => {
  if (symulacja.offline && !event.__obsluzone && new URL(event.request.url).origin === self.location.origin) {
    event.respondWith(Response.error());
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲
