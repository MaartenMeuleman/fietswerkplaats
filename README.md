# Fietswerkplaats

Onderhoudsapp voor de Canyon Grail CF 7 en de Canyon Grand Canyon 7: slijtage per onderdeel op basis van je ritten en het weer, instructies, bandendruk, routines, bestellijst en fietspaspoort.

- **Frontend:** één installeerbare webapp (PWA) in `public/`.
- **Database en login:** Supabase (`supabase/schema.sql`).
- **Hosting en rit-sync:** Vercel. Elke ochtend om 06:00 (Nederlandse wintertijd) haalt `api/sync.js` je Garmin-ritten op via intervals.icu en voegt het weer van Open-Meteo toe.
- **Rit uit schermafbeelding:** `api/shot.js` laat Claude een screenshot uitlezen (optioneel, vraagt een Anthropic API-sleutel).

## Eenmalig instellen

### 1. Supabase
1. Maak op [supabase.com](https://supabase.com) een gratis project aan. Kies regio Frankfurt (eu-central-1).
2. Ga naar **SQL Editor > New query**, plak de inhoud van `supabase/schema.sql` en klik **Run**.
3. Ga naar **Authentication > Sign In / Providers** en zet **Allow new users to sign up** uit. Alleen jij kunt dan inloggen.
4. Ga naar **Authentication > Users > Add user > Create new user**. Vul je e-mail en een wachtwoord in en vink **Auto Confirm User** aan.
5. Ga naar **Project Settings > API** (of **Data API** en **API Keys**). Daar vind je de drie waarden voor stap 2: de Project URL, de `anon` key en de `service_role` key.

### 2. Vercel
1. Ga op [vercel.com](https://vercel.com) naar **Add New > Project** en importeer de GitHub-repository `fietswerkplaats`. Framework preset: **Other**. Verder niets aanpassen.
2. Zet onder **Environment Variables** deze waarden:

| Naam | Waarde |
|---|---|
| `SUPABASE_URL` | Project URL uit Supabase |
| `SUPABASE_ANON_KEY` | `anon` key uit Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key uit Supabase (geheim) |
| `INTERVALS_API_KEY` | API-sleutel van intervals.icu (Settings > Developer Settings) |
| `CRON_SECRET` | een lange willekeurige tekst, bijvoorbeeld uit een wachtwoordgenerator |
| `ANTHROPIC_API_KEY` | optioneel, voor rit uit schermafbeelding ([console.anthropic.com](https://console.anthropic.com)) |

3. Klik **Deploy**.

### 3. Op je iPhone
1. Open het Vercel-adres (iets als `fietswerkplaats.vercel.app`) in **Safari** en log in.
2. Ga naar **Paspoort > Account en gegevens > Gegevens importeren** en kies `fietswerkplaats-export.json` om je gegevens uit de claude.ai-versie over te zetten.
3. Tik op het deelicoon en kies **Zet op beginscherm**.

## Kosten
De gratis abonnementen van Supabase en Vercel zijn ruim genoeg. Let op: Supabase pauzeert een gratis project na een week zonder gebruik. De dagelijkse sync houdt het actief. De Anthropic API rekent per screenshot (enkele centen). Stel in de Anthropic Console een maandlimiet in.

## Onderhoud
- Onderdelen en intervallen staan in `BIKES` in `public/index.html`. De sync rekent met een kopie daarvan in `COMPS` in `api/sync.js`. Pas ze altijd samen aan.
- Synclogs vind je in Vercel onder **Logs**, filter op `/api/sync`.
