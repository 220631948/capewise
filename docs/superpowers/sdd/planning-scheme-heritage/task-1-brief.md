# Task 1 Brief — Promulgated CoCT HPOZ Dataset & Spatial Engine

## TASK
Create the authoritative promulgated City of Cape Town Heritage Protection Overlay Zones (HPOZ) dataset and spatial evaluation service (`HeritageService.ts`). Wire it into `RightDetailDrawer.tsx` and `PropertyOverviewCard.tsx` so heritage overlay status upgrades from `UNAVAILABLE` to `VERIFIED` with genuine zone data.

## PURPOSE
Replace the `DataConfidenceTier.UNAVAILABLE` placeholder with verified statutory heritage intelligence for properties across Cape Town, evaluating National Heritage Resources Act (Act 25 of 1999) Section 34 permit requirements.

## USER VALUE
Property developers and owners immediately know if a parcel is subject to strict heritage conservation controls or borders an HPOZ, avoiding costly municipal delays and statutory penalties.

## SCOPE
1. Create `src/data/coctHeritageBoundaries.ts`:
   - FeatureCollection of promulgated HPOZ nodes:
     - `hpoz-cct-bokaap`: Bo-Kaap Historic Precinct (Grade 1 / National Heritage Site)
     - `hpoz-cct-central-stgeorges`: Cape Town Central & St George's Historic Precinct (Grade 2)
     - `hpoz-cct-wynberg-village`: Wynberg Historic Village & Chelsea Core (Grade 3A)
     - `hpoz-cct-simonstown-naval`: Simon's Town Historic Naval Precinct (Grade 2)
     - `hpoz-cct-retreat-station`: Retreat Historical Station Precinct (Grade 3A)
   - Real polygon coordinates in EPSG:4326 `[lng, lat]`.
   - Statutory properties: `zoneId`, `zoneName`, `grading` (`Grade 1` | `Grade 2` | `Grade 3A` | `Grade 3B`), `proclamationGazette`, `protectionTier`, `regulatoryNotice`.
2. Create `src/services/planning/HeritageService.ts`:
   - `checkHeritageStatus(coord: [number, number]): HeritageStatusResult`
   - Uses `@turf/boolean-point-in-polygon` for exact inclusion and `@turf/point-to-polygon-distance` / distance for buffer.
   - Dual status:
     - `'inside'`: Point is inside HPOZ polygon -> `status: 'inside'`, `permitRequired: true`, `distanceMeters: 0`
     - `'buffer_50m'`: Point is within 50m of HPOZ boundary -> `status: 'buffer_50m'`, `permitRequired: false`, `advisoryReview: true`, `distanceMeters: Math.round(d)`
     - `'clear'`: Point is >50m from any HPOZ -> `status: 'clear'`, `permitRequired: false`, `distanceMeters: Math.round(d)`
   - Null-Island guardrail: `[0,0]` or invalid coordinates return safe degradation with `status: 'unknown'`, never throws.
3. Wire `RightDetailDrawer.tsx` and `PropertyOverviewCard.tsx`:
   - Query `HeritageService.checkHeritageStatus([lng, lat])`.
   - If inside: `tier: DataConfidenceTier.VERIFIED`, `value: `${res.zoneName} (${res.grade})``, `hint: 'Permit required for alterations (>60 yrs)'`.
   - If buffer: `tier: DataConfidenceTier.COMPUTED`, `value: `Within 50m of ${res.zoneName}``, `hint: 'Advisory: heritage visual impact review'`.
   - If clear: `tier: DataConfidenceTier.VERIFIED`, `value: 'No formal heritage overlay'`, `hint: 'Outside statutory HPOZ demarcations'`.
4. Update `src/registry/mapLayerRegistry.ts`:
   - Wire `heritage_protection` layer to reference `coctHeritageBoundaries` GeoJSON data.

## FILES / MODULES (Allowlist)
- `src/data/coctHeritageBoundaries.ts` (CREATE)
- `src/services/planning/HeritageService.ts` (CREATE)
- `src/components/map/RightDetailDrawer.tsx` (MODIFY)
- `src/components/property/PropertyOverviewCard.tsx` (MODIFY)
- `src/registry/mapLayerRegistry.ts` (MODIFY)

## ACCEPTANCE CRITERIA
1. Bo-Kaap coordinate `[18.4140, -33.9215]` evaluates as `inside` `Bo-Kaap HPOZ` with `Grade 1`.
2. Retreat station coordinate `[18.4715, -34.0540]` evaluates as `inside` `Retreat Historical Station Precinct` with `Grade 3A`.
3. Null Island `[0, 0]` safely returns `status: 'unknown'` without throwing.
4. Drawer and OverviewCard show `VERIFIED` badge with real zone name when inside an HPOZ.
5. `npx tsc --noEmit` passes with 0 errors.
6. `npx eslint --quiet` passes on all touched files.
