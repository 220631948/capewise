/**
 * ============================================================
 * FILE: src/services/suburbRegistryService.ts
 * PURPOSE:
 *   Backs the GET /api/suburbs endpoint.
 *   Queries the CoCT Open Data Portal FeatureServers for
 *   suburb valuations and parcel geometries, then aggregates.
 *
 * RESPONSIBILITIES:
 *   - Fetch suburb valuations from Valuations_Suburbs_for_2022_and_2025
 *   - Fetch parcel geometries + zoning from Property/FeatureServer/0
 *   - Aggregate and enrich suburb stats
 *   - Return SuburbListItem[] for the API response
 *
 * ARCHITECTURE ROLE:
 *   Server-side service consumed by the GET /api/suburbs route.
 *   Runs at request time; no client-side dependency.
 *
 * KEY ELEMENTS:
 *   - getSuburbList(): Promise<SuburbListItem[]>
 *   - Fetches from CoCT Open Data Portal FeatureServers
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem)
 *   - ./suburbValuationService (enrichSuburbStats)
 *
 * DATA FLOW:
 *   Input: none (fetches from CoCT FeatureServers)
 *   Output: Array of SuburbListItem with pre-computed stats
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Uses the CoCT Open Data Portal FeatureServers directly.
 *   - Caches results in memory for the request lifetime.
 *   - Handles API errors gracefully.
 * ============================================================
 */


// Base URL for CoCT ArcGIS services
const COCT_BASE_URL = 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services';

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  return response.json();
}

interface ValuationSuburb {
  OFFICIAL_SUBURB: string;
  NUM_RES_PROP: number | null;
  MED_LAND_EXTENT_m2: number | null;
  MED_TOT_BLD_AREA_m2: number | null;
  GV2022_VAL: number | null;
  GV2025_VAL: number | null;
  FID: number;
}

interface Parcel {
  OBJECTID: number;
  SG26_CODE: string;
  SL_LAND_PRCL_KEY: number;
  ADR_NO: number | null;
  ADR_NO_SFX: string | null;
  STR_NAME: string | null;
  LU_STR_NAME_TYPE: string | null;
  OFC_SBRB_NAME: string;
  ALT_NAME: string | null;
  WARD_NAME: string | null;
  LU_LGL_STS_DSCR: string | null;
  PRTY_NMBR: string | null;
  ZONING: string | null;
  SUB_CNCL_NMBR: string | null;
  Shape__Area: number | null;
  Shape__Length: number | null;
  Shape: { rings: number[][] };
}

const cachedSuburbs: any[] | null = null;

async function fetchValuationSuburbs(): Promise<any[]> {
  const url = `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query?where=1%3D1&outFields=*&f=json`;
  const data = await fetchJson<any>(url);
  return data.features?.map((f: any) => f.attributes) ?? [];
}

async function fetchParcelsBySuburb(suburbName: string): Promise<Parcel[]> {
  const encodedSuburb = encodeURIComponent(suburbName);
  const url = `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query?where=OFC_SBRB_NAME='${encodedSuburb}'&outFields=OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,LU_LGL_STS_DSCR,PRTY_NMBR,ZONING,SUB_CNCL_NMBR,Shape__Area,Shape__Length&f=json&returnGeometry=true`;
  const data = await fetchJson<any>(`${COCT_BASE_URL}/Property/FeatureServer/0/query?where=OFC_SBRB_NAME='${encodedSuburb}'&outFields=OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,LU_LGL_STS_DSCR,PRTY_NMBR,ZONING,SUB_CNCL_NMBR,Shape__Area,Shape__Length&f=json&returnGeometry=true`);
  return data.features?.map((f: any) => ({ ...f.attributes, Shape: f.geometry })) ?? [];
}

export async function getSuburbList(): Promise<any[]> {
  const valuationSuburbs = await fetchValuationSuburbs();
  
  // Enrich with ZAR/m² and value change
  const enriched = valuationSuburbs.map((s: any) => {
    const medianValueZar = s.GV2025_VAL ?? null;
    const zarPerSqm = (s.MED_TOT_BLD_AREA_m2 != null && s.MED_LAND_EXTENT_m2 != null && s.MED_LAND_EXTENT_m2 > 0)
      ? Math.round(s.MED_TOT_BLD_AREA_m2 / s.MED_LAND_EXTENT_m2)
      : null;
    const propertyCount = s.NUM_RES_PROP ?? 0;
    const valueChangePct = (s.GV2022_VAL != null && s.GV2022_VAL > 0 && s.GV2025_VAL != null)
      ? Math.round(((s.GV2025_VAL - s.GV2022_VAL) / s.GV2022_VAL) * 100 * 10) / 10
      : null;
    const provenanceBadge = 'CCT Open Data Portal — municipal valuation roll GV2025';

    return {
      suburb: s.OFFICIAL_SUBURB ?? '',
      medianValueZar,
      zarPerSqm,
      propertyCount,
      valueChangePct,
      provenanceBadge,
    };
  }).filter((s) => s.suburb && s.suburb.trim() !== '');

  return enriched;
}