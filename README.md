# Poule

Voorspellingspoule voor vrienden. Nu: WK darts 2026/27. De EK 2028 volgt later.

- `web/` – de pagina's (startscherm, darts). Dezelfde bestanden zitten in de app en komen later op de weblink voor iPhone.
- `android/` – Android-app die `web/` toont en zichzelf bijwerkt.
- `web/poule.js` – gedeelde data: poules, leden, voorspellingen, punten (versleuteld en ondertekend, via de Firebase van W2 Apps).
- `tools/uitgifte.py` – maakt het ondertekende updatemanifest en zet de webversie klaar.
- `tools/uitslagen.js` – haalt speelschema, loting en uitslagen op (Wikipedia, Flashscore als reserve). Zie hieronder.
- `tests/` – `node --test tests/*.test.js`.

Webversie (iPhone, laptop): https://woetoe.github.io/poule-app/web/

## Uitgeven

Elke push naar `main` bouwt via GitHub Actions:

1. een APK, ondertekend met het geheim `POULE_SLEUTEL`, bij **Releases**;
2. een update op de branch `uitgifte`: `manifest.json`, `manifest.sig` en de bestanden als `f/<sha256>`.

De app zoekt bij elke start stil naar een nieuwe versie, controleert de handtekening met `android/update_key.pem` en zet de nieuwe pagina's klaar. Alleen als `android/native_version.txt` omhooggaat, vraagt de app om de nieuwe APK te installeren.

## Automatische uitslagen

`.github/workflows/uitslagen.yml` draait in december en januari elk kwartier tussen 12:00 en 01:00 (NL-tijd) en zet
`wk-darts-2027.json` op de branch `uitslagen` (één commit, steeds vervangen). Geen account of sleutel nodig.

- Bron: de Engelse Wikipedia-pagina van het WK (speelschema met sessietijden + loting), Flashscore als reserve.
- Een uitslag komt er pas in als twee bronnen het eens zijn, of als hij bij de vorige run (een kwartier eerder) al zo stond.
- De app voegt het samen met de poule: wat de beheerder zelf invult gaat altijd voor. Voorspellen kan tot de start van de sessie.
- De app van de beheerder slaat het op in de poule, zodat het blijft staan als de bron even niet werkt.
- Ander toernooi: pas `TOERNOOI` bovenin `tools/uitslagen.js` aan (en de bestandsnaam in de workflow en `DEFAULT_FEED` in `web/poule.js`).
- Met de hand starten: GitHub › Actions › Uitslagen ophalen › Run workflow.
