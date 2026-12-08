// =========================================================
//  app.js – Ptasi Dziennik (offline-first)
// =========================================================

const $ = (sel) => document.querySelector(sel);
let gatunkiPoId = {};
let trwaWysylanieKolejki = false;

const generujId = () =>
  (crypto.randomUUID
    ? crypto.randomUUID()
    : `obs-${Date.now()}-${Math.random().toString(16).slice(2)}`);

// ---------- 1. Service Worker ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .catch((err) => console.error('[app] Błąd rejestracji SW:', err));
}

// ---------- 2. Status sieci ----------
function pokazStatus() {
  const el = $('#status-sieci');
  el.textContent = navigator.onLine ? 'online' : 'offline';
  el.className = `znaczek ${navigator.onLine ? 'online' : 'offline'}`;
}
window.addEventListener('online', () => {
  pokazStatus();
  wyslijKolejke();
});
window.addEventListener('offline', pokazStatus);
pokazStatus();

function komunikat(tekst, typ = '') {
  const el = $('#komunikat');
  el.textContent = tekst;
  el.className = `komunikat ${typ}`;
}

// ---------- 3. Gatunki (atlas + lista wyboru) ----------
async function wczytajGatunki() {
  const res = await fetch('data/gatunki.json');
  const gatunki = await res.json();
  gatunkiPoId = Object.fromEntries(gatunki.map((g) => [g.id, g]));

  $('#gatunek').innerHTML = gatunki
    .map((g) => `<option value="${g.id}">${g.nazwa}</option>`).join('');

  const atlas = $('#gatunki');
  atlas.innerHTML = '';
  for (const g of gatunki) {
    const fig = document.createElement('figure');
    fig.innerHTML = `<img src="${g.obrazek}" alt="" loading="lazy"><figcaption></figcaption>`;
    fig.querySelector('figcaption').innerHTML = `${g.nazwa}<i>${g.lacina}</i>`;
    atlas.append(fig);
  }
}

// ---------- 4. Obserwacje ----------
async function wczytajObserwacje() {
  let zSerwera = [];
  try {
    const res = await fetch('api/obserwacje');
    zSerwera = await res.json();
    $('#ostatnia-aktualizacja').textContent = res.headers.get('X-Z-Cache')
      ? 'Brak połączenia – pokazuję ostatnio zapisane dane.'
      : `Zaktualizowano: ${new Date().toLocaleTimeString('pl-PL')}`;
  } catch {
    $('#ostatnia-aktualizacja').textContent = 'Nie udało się pobrać obserwacji.';
  }

  let oczekujace = [];
  try {
    oczekujace = await kolejkaDB.wszystkie();
  } catch {
    oczekujace = [];
  }

  rysujObserwacje(zSerwera, oczekujace);
}

// Rysuje listę: najpierw oczekujące (data-status="oczekuje"), potem te z serwera
function rysujObserwacje(zSerwera, oczekujace) {
  const lista = $('#lista-obserwacji');
  lista.innerHTML = '';
  const idSerwera = new Set(zSerwera.map((o) => o.id));
  const nieWyslane = oczekujace.filter((o) => !idSerwera.has(o.id));
  const wszystkie = [
    ...nieWyslane.map((o) => ({ ...o, oczekuje: true })),
    ...zSerwera,
  ];

  for (const o of wszystkie) {
    const g = gatunkiPoId[o.gatunek];
    const li = document.createElement('li');
    li.dataset.status = o.oczekuje ? 'oczekuje' : 'wyslana';
    li.innerHTML = `<img src="${g ? g.obrazek : 'img/zastepczy.svg'}" alt="">
      <div><strong></strong><div class="szczegoly"></div></div>
      ${o.oczekuje ? '<span class="stan">oczekuje na wysłanie</span>' : ''}`;
    li.querySelector('strong').textContent = `${g ? g.nazwa : o.gatunek} × ${o.liczba}`;
    li.querySelector('.szczegoly').textContent =
      `${o.miejsce} · ${new Date(o.data).toLocaleString('pl-PL')}`;
    lista.append(li);
  }

  // BONUS: licznik oczekujących w #licznik-kolejki
  const licznik = $('#licznik-kolejki');
  if (licznik) {
    licznik.textContent = nieWyslane.length > 0 ? `Oczekujące: ${nieWyslane.length}` : '';
  }
}

// ---------- 5. Zapis obserwacji ----------
$('#formularz').addEventListener('submit', async (e) => {
  e.preventDefault();
  const obserwacja = {
    id: generujId(),
    gatunek: $('#gatunek').value,
    liczba: Number($('#liczba').value),
    miejsce: $('#miejsce').value.trim(),
    data: new Date().toISOString(),
  };

  const przycisk = e.submitter || $('#formularz button');
  przycisk.disabled = true;
  try {
    await wyslij(obserwacja);
    komunikat('Zapisano obserwację.', 'ok');
  } catch {
    await kolejkaDB.dodaj(obserwacja);
    await zaplanujBackgroundSync();
    komunikat('Brak połączenia – obserwacja zapisana w kolejce, zostanie wysłana po powrocie sieci.', 'ok');
  } finally {
    przycisk.disabled = false;
  }

  $('#miejsce').value = '';
  await wczytajObserwacje();
  await pokazPamiec();
});

async function wyslij(obserwacja) {
  const res = await fetch('api/obserwacje', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(obserwacja),
  });
  if (!res.ok) {
    throw new Error(`Błąd serwera: HTTP ${res.status}`);
  }
  return res.json();
}

async function wyslijKolejke() {
  if (trwaWysylanieKolejki) return;
  trwaWysylanieKolejki = true;
  try {
    const oczekujace = await kolejkaDB.wszystkie();
    for (const obs of oczekujace) {
      await wyslij(obs);
      await kolejkaDB.usun(obs.id);
    }
    if (oczekujace.length > 0) {
      komunikat('Zsynchronizowano zaległe obserwacje.', 'ok');
    }
  } catch {
    // Serwer lub sieć nadal niedostępne – pozostałe wpisy czekają w kolejce
  } finally {
    trwaWysylanieKolejki = false;
    await wczytajObserwacje();
    await pokazPamiec();
  }
}

// BONUS: Background Sync
async function zaplanujBackgroundSync() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('sync' in reg) {
      await reg.sync.register('wyslij-kolejke');
    }
  } catch {
    // Przeglądarka nie obsługuje Background Sync lub zablokowała rejestrację
  }
}

// BONUS: zajętość pamięci lokalnej
async function pokazPamiec() {
  const el = $('#pamiec');
  if (!el || !navigator.storage?.estimate) return;
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const uzyteMB = (usage / (1024 * 1024)).toFixed(2);
    const limitMB = (quota / (1024 * 1024)).toFixed(0);
    el.textContent = `Zajęta pamięć lokalna: ${uzyteMB} MB z ${limitMB} MB`;
  } catch {
    // Pomijamy błąd odczytu zajętości
  }
}

// ---------- Start ----------
(async () => {
  try {
    await wczytajGatunki();
  } catch {
    komunikat('Nie udało się wczytać listy gatunków.', 'blad');
  }
  if (navigator.onLine) {
    await wyslijKolejke();
  } else {
    await wczytajObserwacje();
    await pokazPamiec();
  }
})();