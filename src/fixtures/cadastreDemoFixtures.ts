/**
 * ============================================================
 * FILE: src/fixtures/cadastreDemoFixtures.ts
 * PURPOSE:
 *   Dedicated synthetic demo fixture store (`CADASTRE_PARCELS_STORE`) and
 *   explicit provenance marker (`CADASTRE_PARCELS_STORE_PROVENANCE`) isolated
 *   from live City of Cape Town municipal cadastre connectors.
 *
 * RESPONSIBILITIES:
 *   - Export the `CadastreParcelRecord` fixture record interface
 *   - Export `CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE'`
 *   - Export `CADASTRE_PARCELS_STORE` for explicit demo mode, opt-in demo
 *     adapters, and deterministic unit/integration tests
 *
 * ARCHITECTURE ROLE:
 *   Strict fixture boundary consumed only by explicit demo-mode hooks
 *   (gated behind `isSyntheticSeedHydrationAllowed()`), opt-in demo widgets,
 *   and test suites. Never imported by live municipal query paths in
 *   `src/source_connectors/cctOpenDataClient.ts`.
 *
 * KEY ELEMENTS:
 *   - CadastreParcelRecord
 *   - CADASTRE_PARCELS_STORE_PROVENANCE
 *   - CADASTRE_PARCELS_STORE
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data module)
 *
 * DATA FLOW:
 *   Input: None (static EPSG:4326 [lng, lat] synthetic Cape Town fixtures)
 *   Output: Synthetic demo parcel records tagged with DEMO_FIXTURE_CADASTRE
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from `src/source_connectors/cctOpenDataClient.ts`
 *     to enforce a strict architectural boundary between live CoCT municipal
 *     connectors and synthetic demo fixtures.
 *
 * AI AGENT NOTES:
 *   - Never present these records as authoritative municipal cadastre data.
 *   - Any production runtime consumer must gate access behind
 *     `isSyntheticSeedHydrationAllowed()` and surface `DEMO_FIXTURE_CADASTRE`.
 * ============================================================
 */

export interface CadastreParcelRecord {
  id: string;
  objectId: number;
  erfNumber: string;
  suburb: string;
  allotmentArea: string;
  municipality: string;
  address: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme: string;
  valuationZar: number;
  extentM2?: number;
  monthlyRatesZar?: number;
  utilityEstimateZar?: number;
  center: { lng: number; lat: number };
  coordinates: [number, number][][];
}

/**
 * P0 TRUST: the store below is a deterministic synthetic fixture, not a municipal cadastre.
 * Any consumer that resolves parcel facts from it must badge the resulting evidence as
 * DEMO_FIXTURE_CADASTRE — never as an authoritative cadastre match. Plugging in a real
 * cadastre feed replaces this constant, not the badge logic.
 */
export { CADASTRE_PARCELS_STORE_PROVENANCE } from '../services/cadastreProvenance';

export const CADASTRE_PARCELS_STORE: CadastreParcelRecord[] = [
  // P0 TRUST: deterministic synthetic DEMO fixtures (IDs preserved).
  // Never present as municipal production; consumers must badge DEMO.
  // Primary Test Fixture: 5 Retreat Road, Cafda Village, Cape Town
  {
    id: 'wcgp-1029',
    objectId: 1029,
    erfNumber: '1029',
    suburb: 'Cafda Village, Retreat',
    allotmentArea: 'Cafda Village, Retreat',
    municipality: 'City of Cape Town',
    address: '5 Retreat Road, Cafda Village, Cape Town',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1: Conventional Housing (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 1450000,
    extentM2: 495,
    center: { lng: 18.4720, lat: -34.0580 },
    coordinates: [[
      [18.47175, -34.05785],
      [18.47225, -34.05785],
      [18.47225, -34.05815],
      [18.47175, -34.05815],
      [18.47175, -34.05785],
    ]],
  },
  {
    id: 'wcgp-2045',
    objectId: 2045,
    erfNumber: '2045',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '42 Somerset Road, Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    zoningScheme: 'DMS 2015',
    valuationZar: 4850000,
    extentM2: 720,
    center: { lng: 18.4110, lat: -33.9080 },
    coordinates: [[
      [18.4107, -33.9078],
      [18.4113, -33.9078],
      [18.4113, -33.9082],
      [18.4107, -33.9082],
      [18.4107, -33.9078],
    ]],
  },
  {
    id: 'wcgp-3112',
    objectId: 3112,
    erfNumber: '3112',
    suburb: 'Woodstock',
    allotmentArea: 'Woodstock',
    municipality: 'City of Cape Town',
    address: '180 Albert Road, Woodstock',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3200000,
    extentM2: 380,
    center: { lng: 18.4480, lat: -33.9270 },
    coordinates: [[
      [18.4477, -33.9268],
      [18.4483, -33.9268],
      [18.4483, -33.9272],
      [18.4477, -33.9272],
      [18.4477, -33.9268],
    ]],
  },
  {
    id: 'wcgp-4501',
    objectId: 4501,
    erfNumber: '4501',
    suburb: 'Rondebosch',
    allotmentArea: 'Rondebosch',
    municipality: 'City of Cape Town',
    address: '12 Camp Ground Road, Rondebosch',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1 (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3950000,
    extentM2: 560,
    center: { lng: 18.4610, lat: -33.9620 },
    coordinates: [[
      [18.4607, -33.9618],
      [18.4613, -33.9618],
      [18.4613, -33.9622],
      [18.4607, -33.9622],
      [18.4607, -33.9618],
    ]],
  },
  {
    id: 'wcgp-5890',
    objectId: 5890,
    erfNumber: '5890',
    suburb: 'Claremont',
    allotmentArea: 'Claremont',
    municipality: 'City of Cape Town',
    address: '240 Main Road, Claremont',
    zoningCode: 'GB5',
    zoningDescription: 'General Business 5 (GB5)',
    zoningScheme: 'DMS 2015',
    valuationZar: 6200000,
    extentM2: 890,
    center: { lng: 18.4650, lat: -33.9840 },
    coordinates: [[
      [18.4647, -33.9838],
      [18.4653, -33.9838],
      [18.4653, -33.9842],
      [18.4647, -33.9842],
      [18.4647, -33.9838],
    ]],
  },
  {
    id: 'wcgp-6721',
    objectId: 6721,
    erfNumber: '6721',
    suburb: 'Cape Town CBD',
    allotmentArea: 'Cape Town Allotment Area',
    municipality: 'City of Cape Town',
    address: '80 Buitengracht Street, Cape Town CBD',
    zoningCode: 'MU3',
    zoningDescription: 'Mixed Use 3 (MU3)',
    zoningScheme: 'DMS 2015',
    valuationZar: 8500000,
    extentM2: 650,
    center: { lng: 18.4200, lat: -33.9250 },
    coordinates: [[
      [18.4197, -33.9248],
      [18.4203, -33.9248],
      [18.4203, -33.9252],
      [18.4197, -33.9252],
      [18.4197, -33.9248],
    ]],
  },
];
