# Task 2 Brief — DMS 2015 Development Rights Service & Unit Tests

## TASK
Build `src/services/planning/DevelopmentRightsService.ts` implementing statutory City of Cape Town Development Management Scheme (DMS 2015) development rights, secondary dwelling feasibility rules, and statutory bulk calculations. Add comprehensive test suite `scripts/test-planning-heritage.ts`.

## PURPOSE
Provide deterministic calculations of secondary dwelling rights ("granny flat" feasibility), maximum permissible floor space, height limitations, site coverage ceilings, and parking minimums under the Municipal Planning By-Law (MPBL).

## USER VALUE
Users evaluating residential properties instantly discover whether they can legally build a secondary rental unit or granny flat, what size is permitted, and what setbacks apply.

## SCOPE
1. Create `src/services/planning/DevelopmentRightsService.ts`:
   - Interfaces: `DevelopmentRightsResult`, `SecondaryDwellingFeasibility`, `CommercialBulkRights`.
   - Core method: `evaluateDevelopmentRights(options: { zoningCode: string; erfAreaSqm: number; existingGfaSqm?: number; parkingZone?: 'Standard' | 'PT1' | 'PT2' }): DevelopmentRightsResult`
   - Rules Engine:
     - **Residential (SR1/SR2)**:
       - `secondaryDwellingPermitted: true` (Primary right under MPBL §35).
       - Max second dwelling GFA: Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120).
       - Coverage ceiling based on erf extent:
         - `< 200m²`: 80%
         - `200m² - 350m²`: 65%
         - `350m² - 500m²`: 60%
         - `500m² - 1000m²`: 50%
         - `> 1000m²`: 40%
       - Max height: 6.0m to wall plate, 8.0m to top of roof.
       - Parking minimum: Standard zone = 1 bay per second dwelling; PT1 = 0.5 bays (rounded down); PT2 = 0 bays.
     - **General Residential (GR2 - GR6)**:
       - Floor factors: GR2 (1.0), GR4 (1.5), GR5 (2.5).
       - Coverage: GR2 (60%), GR4 (50%), GR5 (40%).
     - **General Business / Mixed-Use (GB1 - GB7, MU1 - MU3)**:
       - Floor factors: GB1 (1.5), GB5 (4.0), GB7 (12.0), MU2 (4.0).
       - Max Commercial GFA: `erfAreaSqm * floorFactor`.
       - Primary uses list: `['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant']`.
2. Create test suite `scripts/test-planning-heritage.ts`:
   - Tests HPOZ point-in-polygon queries (Bo-Kaap, Retreat, Null Island).
   - Tests HPOZ 50m buffer detection for adjacent coordinates.
   - Tests SR1 second dwelling rules across various erf sizes (150m², 450m², 800m², 1200m²).
   - Tests PT1/PT2 parking reductions.
   - Tests GB5 and MU2 commercial bulk math.
3. Gates:
   - `npx tsx scripts/test-planning-heritage.ts` must pass 100%.
   - `npx tsc --noEmit` must pass with 0 errors.

## FILES / MODULES (Allowlist)
- `src/services/planning/DevelopmentRightsService.ts` (CREATE)
- `scripts/test-planning-heritage.ts` (CREATE)

## ACCEPTANCE CRITERIA
1. SR1 with 800m² erf evaluates: second dwelling permitted, max 120m² footprint, 50% coverage cap, 1 parking bay in Standard zone.
2. SR1 in PT2 parking zone requires 0 additional parking bays.
3. GB5 with 1000m² erf evaluates: 4.0 floor factor -> 4000m² max GFA.
4. Test suite passes completely.
