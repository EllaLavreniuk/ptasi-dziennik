# Naprawy – Ptasi Dziennik (offline-first)

## 1. Brak precache zasobów pow³oki aplikacji (`sw.js`)
- **Co nie dzia³a³o:** Aplikacja nie uruchamia³a siê bez dostêpu do internetu, a zasoby pow³oki aplikacji (HTML, CSS, JS, JSON, ikony, obrazek zastêpczy) nie by³y zapisywane w Cache Storage.
- **Przyczyna:** Obs³uga zdarzenia `install` w `sw.js` wywo³ywa³a wy³¹cznie `self.skipWaiting()` i nie zapisywa³a listy plików `APP_SHELL` w pamiêci podrêcznej.
- **Jak naprawiono:** Zdefiniowano sta³e z wersjonowanymi nazwami cache (`ptasi-statyczny-v1`, `ptasi-dane-v1`, `ptasi-obrazy-v1`) oraz tablicê `APP_SHELL`, a w zdarzeniu `install` dodano `event.waitUntil()` z `caches.open()` i `cache.addAll(APP_SHELL)`.

## 2. Brak usuwania starych wersji cache podczas aktywacji
- **Co nie dzia³a³o:** W Cache Storage pozostawa³a nieu¿ywana pamiêæ starszej wersji (`ptasi-statyczny-v0`).
- **Przyczyna:** Zdarzenie `activate` w `sw.js` wywo³ywa³o `self.clients.claim()` bez czyszczenia nieaktualnych kluczy cache.
- **Jak naprawiono:** W zdarzeniu `activate` dodano pobieranie wszystkich nazw przez `caches.keys()`, filtrowanie nazw spoza bie¿¹cej wersji i usuwanie ich metod¹ `caches.delete()` wewn¹trz `event.waitUntil()`.

## 3. B³êdna obs³uga zdarzenia `fetch` – brak strategii cache i odpowiedzi zastêpczych (`sw.js`)
- **Co nie dzia³a³o:**
  - Strona startowa `./?source=pwa` nie otwiera³a siê offline.
  - Dane z `/api/obserwacje` nie dzia³a³y offline, a przy wolnej sieci (lie-fi) ¿¹dania wisia³y zbyt d³ugo.
  - Obrazki nie by³y cache'owane w osobnym cache z limitem wpisów i nie mia³y grafiki zastêpczej offline.
- **Przyczyna:** Obs³uga `fetch` przekazywa³a wszystkie ¿¹dania GET bezpoœrednio do `fetch(request)` bez rozró¿niania typów zasobów, bez u¿ycia Cache API oraz bez sprawdzania poprawnoœci odpowiedzi (`res.ok`).
- **Jak naprawiono:**  `fetch`:
  - dla `/api/` zastosowano strategiê **network first z limitem czasu 3 s** (`Promise.race`), zapisem œwie¿ej odpowiedzi przez `res.clone()`, nag³ówkiem `X-Z-Cache` dla kopii z pamiêci i fallbackiem `[]`;
  - dla obrazków (`request.destination === 'image'`) dodano **cache first** w `ptasi-obrazy-v1`, funkcjê `przytnijCache()` ograniczaj¹c¹ liczbê wpisów do 10 oraz fallback `./img/zastepczy.svg`;
  - dla nawigacji (`request.mode === 'navigate'`) dodano odczyt z cache z opcj¹ `{ ignoreSearch: true }`, weryfikacjê `res.ok` dla odpowiedzi z sieci oraz fallback `./offline.html`;
  - dla pozosta³ych zasobów statycznych zastosowano **cache first**.

## 4. Utrata obserwacji przy braku sieci lub awarii serwera (`js/app.js`)
- **Co nie dzia³a³o:** Podczas awarii serwera (kod HTTP 503) lub braku internetu nowo dodana obserwacja przepada³a, a formularz nie zapisywa³ jej lokalnie.
- **Przyczyna:** Funkcja `wyslij()` nie sprawdza³a `res.ok`.
- **Jak naprawiono:** W `wyslij()` dodano sprawdzanie `if (!res.ok) throw new Error(...)`. W bloku `catch` formularza dodano zapis do IndexedDB (`kolejkaDB.dodaj(obserwacja)`), rejestracjê Background Sync (`wyslij-kolejke`) oraz wyœwietlanie oczekuj¹cych wpisów na liœcie (`data-status="oczekuje"`) poprzez odczyt `kolejkaDB.wszystkie()` w `wczytajObserwacje()`.

## 5. Brak automatycznej synchronizacji kolejki i ryzyko duplikatów (`js/app.js`, `sw.js`)
- **Co nie dzia³a³o:** Zapisane offline obserwacje nie wysy³a³y siê automatycznie po powrocie po³¹czenia, a obserwacje nie posiada³y w³asnego identyfikatora.
- **Przyczyna:** Brakowa³o funkcji synchronizuj¹cej kolejkê na zdarzenie `online` (oraz `sync` w Service Workerze), a obiekt obserwacji nie mia³ pola `id` generowanego lokalnie przed pierwsz¹ prób¹ wysy³ki.
- **Jak naprawiono:** Nadano ka¿dej obserwacji sta³e `id` generowane przy zapisie (`crypto.randomUUID()`) Dodano równie¿ licznik oczekuj¹cych wpisów (`#licznik-kolejki`) oraz wyœwietlanie zajêtoœci pamiêci (`navigator.storage.estimate()`).

## 6. Weryfikacja manifestu, Service Workera i testów koñcowych
- **Co sprawdzono:** Poprawnoœæ pliku `manifest.webmanifest` (`id`, `name`, `short_name`, `start_url`, `scope`, `display: "standalone"`, ikony `192x192` i `512x512`), rejestracjê `./sw.js` w `js/app.js` oraz dzia³anie aplikacji w panelu testów (po wy³¹czeniu opcji *Update on reload* w DevTools).
- **Wynik:** Konfiguracja manifestu i rejestracji SW by³a poprawna; wszystkie testy zosta³y zaliczone (**14/14** wymaganych oraz **3/3** bonusowe – komunikat „Aplikacja jest offline-first!”).

## Odpowiedzi na pytania z `README.md`

1. **Dlaczego dla API wybra³eœ network first, a dla obrazków cache first?**
   Dane z API czêsto siê zmieniaj¹, dlatego strategia *network first* gwarantuje u¿ytkownikowi dostêp do aktualnych wpisów przy dzia³aj¹cej sieci, a jednoczeœnie chroni go kopi¹ zapasow¹ z cache w razie braku po³¹czenia lub wolnego ³¹cza. Obrazki gatunków s¹ natomiast statyczne i rzadko ulegaj¹ zmianom, wiêc *cache first* pozwala wyœwietlaæ je natychmiast z pamiêci lokalnej bez zbêdnego obci¹¿ania sieci.

2. **Co by siê sta³o bez sta³ego `id` obserwacji?**
   Gdyby identyfikator by³ nadawany dopiero przy wysy³ce lub po stronie serwera, zerwanie po³¹czenia tu¿ po zapisaniu wpisu na serwerze spowodowa³oby ponowienie ¿¹dania i utworzenie duplikatu tej samej obserwacji. Sta³e `id` nadane w momencie zapisu lokalnego zapewnia idempotencjê — serwer rozpoznaje powtórzony wpis i nie zapisuje go drugi raz.