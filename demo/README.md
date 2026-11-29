# Animacja demo na slajd

Zapętlona animacja (~26 s, teksty po angielsku) zbudowana z prawdziwych widoków aplikacji i wyniku modelu ewakuacji:

1. Mieszkaniec dostaje alert, otwiera aplikację, przyjmuje instrukcje i widzi swoją trasę.
2. Telefon leci na mapę koordynatora i zmienia się w węzeł, a potem w zwykłą cząstkę, której nie da się odróżnić od innych („One of 108,281 people”).
3. Kamera oddala się na cały obszar modelu. Drogi barwią się według zatłoczenia, cząstki płyną głównymi przepływami do schronów, a panel pokazuje statystyki dla całego miasta.

## Stack

| Narzędzie | Rola |
| --- | --- |
| [Playwright](https://playwright.dev) (`capture/capture.mjs`) | Zrzuty prawdziwego UI do `public/captures/`: bliski i szeroki kadr mapy z granicami geograficznymi, ekrany telefonu, `manifest.json`. |
| Model task 03 (`flows/export_flows.py`) | Uruchamia `experiments/routing/model.py` jako bibliotekę i zapisuje `flows.json`: obciążenie i zatłoczenie odcinków, kierunek ruchu, strumienie cząstek, węzły. Model zostaje bez zmian. |
| [Remotion](https://www.remotion.dev) (`src/Demo.tsx`) | Animacja w React liczona klatka po klatce. Warstwa przepływów jest rysowana na `<canvas>`. |
| ffmpeg dołączony do Remotion (`scripts/to-gif.mjs`) | Klatki PNG → zapętlony GIF z paletą dla wideo. |
| `scripts/archive.mjs` | Kopiuje każdy render (GIF, MP4, źródło kompozycji) do `../.local/demo-renders/<data_godzina>/`. |

Remotion jest darmowy dla osób prywatnych i firm do 3 pracowników ([licencja](https://www.remotion.dev/license)).

## Uruchomienie

```sh
# 1. W katalogu repo, w osobnym terminalu: demo Walencji na świeżym stanie
python scripts/offline_demo.py --data <nowy katalog>

# 2. Tutaj
npm install
npx playwright install chromium                      # jednorazowo
pip install -r ../experiments/routing/requirements.txt   # jednorazowo, dla modelu
npm run capture     # zrzuty + manifest (kroki prezentacji 1, 3, 4)
npm run flows       # wynik modelu ewakuacji → public/captures/flows.json (~40 s)
npm run studio      # podgląd i przewijanie osi czasu w przeglądarce
npm run render      # out/demo.mp4 (1280×1080, 30 kl./s)
npm run gif         # klatki PNG → out/demo.gif (960 px, 15 kl./s, ~32 MB) + archiwum w .local/
```

Parametry GIF-a zmienisz tak: `npm run frames`, a potem `node scripts/to-gif.mjs out/frames out/x.gif --width 800 --fps 15`. Przy 800 px plik ma ok. 23 MB. GIF robimy z bezstratnych klatek, bo z MP4 wychodzi ok. 1,5 raza większy (szum kompresji zmienia każdy piksel w każdej klatce). Rozmiar, fps, szerokość panelu i obszar szerokiego kadru ustawia `src/config.json`. Po zmianie proporcji uruchom ponownie `capture` i `flows`.

## Co jest prawdziwe, a co złożone

| Element | Źródło |
| --- | --- |
| Mapy, zalanie EMSR773, radar Sentinel‑1, trasa mieszkańca, liczby w panelu (ludność, węzły) | Żywy dashboard po krokach prezentacji 1, 3 i 4 (Routing, Situation). |
| Zatłoczenie dróg, ruch cząstek, obłożenie schronów, czas wyjścia ze strefy, liczba osób z trasą | Model task 03 (logit‑SUE) z domyślnymi danymi: graf OSM, szacunek ludności GHSL, syntetyczne schrony i prognoza. To szacunki modelu, a schrony są syntetyczne. Zatłoczenie to szczytowy przepływ podzielony przez pieszą przepustowość odcinka. Cząstki idą wzdłuż głównych przepływów z czasami przejścia z uwzględnieniem zatłoczenia (time‑lapse). |
| Ekrany aplikacji mieszkańca | Prawdziwa strona `/resident/` z podstawionymi odpowiedziami API. Management nie ma spraw ani alertów dla Walencji, więc stan alertu i postępu jest syntetyczny. |
| Ekran blokady, pasek statusu, arkusz „Your route”, godziny w live feedzie | Narysowane w Remotion. Godziny są umowne. |

Etykiety „EXERCISE”, „simulated” i „simulated shelters” zostają celowo, zgodnie z zasadami domeny. W widoku koordynatora nikt nie jest wyróżniony: panel pokazuje tylko dane dla całego miasta.

## Edycja

- Czasy scen: obiekt `T` na początku `src/Demo.tsx` (w klatkach). `T.end` to długość pętli.
- Napisy scen: `CAPTIONS` na końcu `src/Demo.tsx`.
- Kamera: kadry `K0` (telefon), `K1` (węzeł), `K2` (cały obszar) w sekcji „Geographic camera”.
- Wygląd przepływów: `BANDS` (progi i kolory zatłoczenia), `SPEED` (sekundy modelu na klatkę), `PARTICLES`.
- Liczba eksportowanych dróg i strumieni: `npm run flows -- --roads 12000 --streams 600`.

## Na slajdzie

Plik ma 1280×1080 (ok. 2/3 szerokości slajdu 16:9 na pełną wysokość). W PowerPoincie wstaw MP4 (Odtwarzanie → Automatycznie, Odtwarzaj w pętli do zatrzymania): jest najpłynniejszy. W Google Slides wideo się nie zapętla, więc tam użyj GIF-a.

## Język

Teksty na animacji są po angielsku. Aplikacja zostaje po polsku. `capture.mjs` tłumaczy widoczne napisy strony mieszkańca w chwili zrzutu (słownik `EN`) i wypisuje ostrzeżenie `untranslated`, gdy trafi na nieznany polski tekst. Teksty narysowane w Remotion są w `src/Demo.tsx`.
