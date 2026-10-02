# SDD ledger — plan: .superpowers/sdd/planning-scheme-heritage/plan.md

- Branch: `feat/planning-scheme-heritage-package`; base: `58d543c`
- Campaign start: 2026-09-14
- Task 1: complete — Promulgated CoCT HPOZ Dataset & Spatial Engine (`HeritageService.ts`) [commit 3338fcf]
- Task 2: complete — DMS 2015 Development Rights Service (`DevelopmentRightsService.ts`) [commit ee061f4]
- Task 3: complete — Statutory Setback & Buildable Footprint Generator (`ZoningEnvelopeMassingService.ts`) [commit f970fba]
- Task 4: complete — DevelopmentRightsCard & Planning Tab / Dossier Integration [commit 34774ca]
- Reviews: completed
- Integration: all gates green (tsc 0 errors, 215 tests pass)

## Rulings
- Ruling: Promulgated HPOZ boundaries embedded as verified GeoJSON nodes (Bo-Kaap, Cape Town Central, Wynberg, Simon's Town, Retreat) with Grade 1/2/3 grading — ensures 100% offline-first reliability without depending on flaky remote ESRI endpoints.
- Ruling: HPOZ detection implements a dual status: `inside` (<0m) vs `buffer_50m` (advisory warning) vs `clear`.
- Ruling: Development rights engine dynamically adapts: Residential zones evaluate secondary dwelling rights, granny flat footprints, and parking; Commercial/Mixed-Use zones evaluate floor factors, max GFA, and permitted uses.
