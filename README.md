# GridTrace

GridTrace finds electricity loss hotspots: where in a town electricity is used but never billed.

A Root 7 demo that helps municipal electricity and revenue teams find where in a town electricity is used but not billed.

1. **Screen:** ranks municipalities on bulk electricity bought per R1 billed (National Treasury, Municipal Money, audited actuals).
2. **Locate:** splits a pilot town into 250 m squares, counts buildings (OpenStreetMap), estimates expected use and compares it with billed use.
3. **Act:** turns hotspots into an inspection list ranked by Rand at stake.

## Data

| Data | Status | Licence |
|---|---|---|
| Municipal electricity billed and bulk purchases | Real | National Treasury terms: reuse allowed with credit and date; no endorsement implied |
| Buildings in the pilot area | Real | © OpenStreetMap contributors, ODbL |
| Base map | Real | OpenFreeMap vector tiles; OpenStreetMap raster tiles as a 2D fallback on computers without WebGL (light use under the OSM tile policy). © OpenStreetMap contributors |
| Night-time lights | Real | NASA Black Marble via NASA GIBS |
| Billing by area, inspection jobs | **Sample** | Made up for the demo; hotspots say nothing about the pilot town |

## How it runs

- Static site (`index.html`, `app.js`, `app.css`) on Vercel. No build step.
- Data in Supabase (tables prefixed `elh_`), read with a publishable key and read-only row-level security.
- `supabase/functions/elh-ingest`: cloud job that loads Treasury figures and OpenStreetMap building counts.

© 2026 Root 7 (Pty) Ltd
