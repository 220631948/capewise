/**
 * ============================================================
 * FILE: src/source_connectors/cadastreParcelsStore.ts
 * PURPOSE:
 *   Turf-free static Tier-2 demo cadastre fixture store and provenance
 *   constant for CapeWise. Separated from `cctOpenDataClient.ts` so
 *   navigation handoff (`mapNavigationState.ts`) and search controllers
 *   (`useOmniSearchController.ts`, `useErfSearch.ts`) can read verified
 *   demo fixtures without pulling Turf.js or live ArcGIS client code into
 *   initial route chunks.
 *
 * RESPONSIBILITIES:
 *   - Define the `CadastreParcelRecord` fixture record interface
 *   - Declare `CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE'`
 *   - Export the static `CADASTRE_PARCELS_STORE` fixture array with EPSG:4326
 *     `[longitude, latitude]` rings and centers
 *
 * ARCHITECTURE ROLE:
 *   Pure data module consumed directly by `mapNavigationState.ts`,
 *   `useOmniSearchController.ts`, `useErfSearch.ts`, and `cctOpenDataClient.ts`
 *   (which re-exports these symbols for backwards compatibility).
 *
 * KEY ELEMENTS:
 *   - CadastreParcelRecord (interface)
 *   - CADASTRE_PARCELS_STORE_PROVENANCE
 *   - CADASTRE_PARCELS_STORE
 *
 * DEPENDENCIES:
 *   - None (zero runtime imports; strictly Turf-free)
 *
 * DATA FLOW:
 *   Input:
 *     Static Cape Town DMS 2015 demo fixture definitions
 *   Output:
 *     Immutable-by-convention parcel fixture array and provenance literal
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from `src/source_connectors/cctOpenDataClient.ts`
 *     to decouple `AppRouteShell` (`AppLayout` -> `mapNavigationState` /
 *     `OmniSearchPalette`) from `vendor-turf`.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of `@turf/*` and network imports.
 *   - Never present `CADASTRE_PARCELS_STORE` entries as authoritative municipal
 *     cadastre data; consumers must badge them with `DEMO_FIXTURE_CADASTRE`.
 *   - Preserve EPSG:4326 `[longitude, latitude]` ordering on all coordinates.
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
export const CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE' as const;

export const CADASTRE_PARCELS_STORE: CadastreParcelRecord[] = [
  // P0 TRUST: deterministic synthetic DEMO fixtures (IDs preserved).
  // Never present as municipal production; consumers must badge DEMO.
  // Primary Test Fixture: 5 Retreat Road, Cafda Village, Cape Town
  {
    id: "wcgp-1029",
    objectId: 1029,
    erfNumber: "1029",
    suburb: "Cafda Village, Retreat",
    allotmentArea: "Cafda Village, Retreat",
    municipality: "City of Cape Town",
    address: "5 Retreat Road, Cafda Village, Cape Town",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1: Conventional Housing (SR1)",
    zoningScheme: "DMS 2015",
    valuationZar: 1450000,
    extentM2: 495,
    center: { lng: 18.4720, lat: -34.0580 },
    coordinates: [[
      [18.47175, -34.05785],
      [18.47225, -34.05785],
      [18.47225, -34.05815],
      [18.47175, -34.05815],
      [18.47175, -34.05785]
    ]]
  },
  {
    id: "wcgp-2045",
    objectId: 2045,
    erfNumber: "2045",
    suburb: "Green Point",
    allotmentArea: "Green Point",
    municipality: "City of Cape Town",
    address: "42 Somerset Road, Green Point",
    zoningCode: "GR4",
    zoningDescription: "General Residential 4 (GR4)",
    zoningScheme: "DMS 2015",
    valuationZar: 4850000,
    extentM2: 720,
    center: { lng: 18.4110, lat: -33.9080 },
    coordinates: [[
      [18.4107, -33.9078],
      [18.4113, -33.9078],
      [18.4113, -33.9082],
      [18.4107, -33.9082],
      [18.4107, -33.9078]
    ]]
  },
  {
    id: "wcgp-3112",
    objectId: 3112,
    erfNumber: "3112",
    suburb: "Woodstock",
    allotmentArea: "Woodstock",
    municipality: "City of Cape Town",
    address: "180 Albert Road, Woodstock",
    zoningCode: "MU2",
    zoningDescription: "Mixed Use 2 (MU2)",
    zoningScheme: "DMS 2015",
    valuationZar: 3200000,
    extentM2: 380,
    center: { lng: 18.4480, lat: -33.9270 },
    coordinates: [[
      [18.4477, -33.9268],
      [18.4483, -33.9268],
      [18.4483, -33.9272],
      [18.4477, -33.9272],
      [18.4477, -33.9268]
    ]]
  },
  {
    id: "wcgp-4501",
    objectId: 4501,
    erfNumber: "4501",
    suburb: "Rondebosch",
    allotmentArea: "Rondebosch",
    municipality: "City of Cape Town",
    address: "12 Camp Ground Road, Rondebosch",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1 (SR1)",
    zoningScheme: "DMS 2015",
    valuationZar: 3950000,
    extentM2: 560,
    center: { lng: 18.4610, lat: -33.9620 },
    coordinates: [[
      [18.4607, -33.9618],
      [18.4613, -33.9618],
      [18.4613, -33.9622],
      [18.4607, -33.9622],
      [18.4607, -33.9618]
    ]]
  },
  {
    id: "wcgp-5890",
    objectId: 5890,
    erfNumber: "5890",
    suburb: "Claremont",
    allotmentArea: "Claremont",
    municipality: "City of Cape Town",
    address: "240 Main Road, Claremont",
    zoningCode: "GB5",
    zoningDescription: "General Business 5 (GB5)",
    zoningScheme: "DMS 2015",
    valuationZar: 6200000,
    extentM2: 890,
    center: { lng: 18.4650, lat: -33.9840 },
    coordinates: [[
      [18.4647, -33.9838],
      [18.4653, -33.9838],
      [18.4653, -33.9842],
      [18.4647, -33.9842],
      [18.4647, -33.9838]
    ]]
  },
  {
    id: "wcgp-6721",
    objectId: 6721,
    erfNumber: "6721",
    suburb: "Cape Town CBD",
    allotmentArea: "Cape Town Allotment Area",
    municipality: "City of Cape Town",
    address: "80 Buitengracht Street, Cape Town CBD",
    zoningCode: "MU3",
    zoningDescription: "Mixed Use 3 (MU3)",
    zoningScheme: "DMS 2015",
    valuationZar: 8500000,
    extentM2: 650,
    center: { lng: 18.4200, lat: -33.9250 },
    coordinates: [[
      [18.4197, -33.9248],
      [18.4203, -33.9248],
      [18.4203, -33.9252],
      [18.4197, -33.9252],
      [18.4197, -33.9248]
    ]]
  }
];
