# Animacja demo na slajd

Zapętlona animacja (~17 s) zbudowana z prawdziwych widoków aplikacji. Mieszkaniec dostaje alert, otwiera aplikację, przyjmuje instrukcje i widzi trasę. Potem telefon zmniejsza się, leci na mapę koordynatora i staje się węzłem, do którego przypisano mieszkańca. Z węzła rysuje się wylosowana trasa, a obok pojawia się karta wyniku losowania z dashboardu.

## Stack

| Narzędzie | Rola |
| --- | --- |
| [Playwright](https://playwright.dev) (`capture/capture.mjs`) | Zrzuty prawdziwego UI do `public/captures/` oraz `manifest.json` z pikselami trasy i węzła. |
| [Remotion](https://www.remotion.dev) (`src/Demo.tsx`) | Animacja w React liczona klatka po klatce, podgląd w Studio i render MP4. |
| ffmpeg dołączony do Remotion (`scripts/to-gif.mjs`) | MP4 → zapętlony GIF z paletą dla wideo. Nie trzeba niczego instalować. |

Remotion jest darmowy dla osób prywatnych i firm do 3 pracowników ([licencja](https://www.remotion.dev/license)).

## Uruchomienie

```sh
# 1. W katalogu repo, w osobnym terminalu: demo Walencji na świeżym stanie
python scripts/offline_demo.py --data <nowy katalog>

# 2. Tutaj
npm install
npx playwright install chromium   # jednorazowo
npm run capture                   # zrzuty + manifest (kroki prezentacji 1, 3, 4)
npm run studio                    # podgląd i przewijanie osi czasu w przeglądarce
npm run render                    # out/demo.mp4 (1280×1080, 30 kl./s)
npm run gif                       # out/demo.gif (960 px, 12 kl./s, ~12 MB)
```

`npm run gif -- out/demo.mp4 out/x.gif --width 800 --fps 12` zmienia parametry GIF-a. Rozmiar, fps i powiększenie mapy ustawia `src/config.json`. Po zmianie proporcji uruchom ponownie `npm run capture`, bo mapa jest zrzucana w proporcjach kompozycji.

## Co jest prawdziwe, a co złożone

| Element | Źródło |
| --- | --- |
| Mapa, zalanie EMSR773, radar Sentinel‑1, trasa, węzeł OSM, karta wyniku | Żywy dashboard po krokach prezentacji 1, 3 i 4 (Routing, Situation). |
| Ekrany aplikacji mieszkańca | Prawdziwa strona `/resident/` z podstawionymi odpowiedziami API. Management nie ma spraw ani alertów dla Walencji, więc stan alertu i postępu jest syntetyczny. Skrypt włącza przycisk, który poza scenariuszem `sample` jest wyłączony. |
| Ekran blokady z powiadomieniem, pasek statusu, arkusz „Twoja trasa” | Narysowane w Remotion. Aplikacja mieszkańca nie pokazuje jeszcze trasy dla Walencji. Arkusz bierze cel i czas z karty wyniku, a mapę ze zrzutu dashboardu. |

Etykiety „ĆWICZENIE”, „symulacja nadania” EWSS i „SYMULACJA” przy punkcie docelowym zostają celowo, zgodnie z zasadami domeny.

## Edycja

- Czasy scen: obiekt `T` na początku `src/Demo.tsx` (w klatkach). `T.end` to długość pętli.
- Napisy scen: `CAPTIONS` na końcu `src/Demo.tsx`. Jeśli wolisz mówić je na głos, usuń `<Caption />`.
- Kadr końcowy: `camEnd` (środek i powiększenie). Kartę wyniku przesuniesz w bloku „Dashboard result card”.
- Inny kadr mapy albo trasa: zmień kroki prezentacji w `capture.mjs`. Animacja czyta pozycje z `manifest.json`.

## Na slajdzie

Plik ma 1280×1080 (ok. 2/3 szerokości slajdu 16:9 na pełną wysokość). W PowerPointzie lepiej wstawić MP4 (Odtwarzanie → Automatycznie, Odtwarzaj w pętli do zatrzymania): jest ostrzejsze i ~3× mniejsze od GIF-a. W Google Slides wideo nie zapętla się, więc tam użyj GIF-a.
