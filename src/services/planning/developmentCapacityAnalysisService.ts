/**
 * ============================================================
 * FILE: src/services/planning/developmentCapacityAnalysisService.ts
 * PURPOSE:
 *   Development Capacity Analysis service for CapeWise Urban Planning
 *   (Part D.16). Calculates theoretical development capacity for parcels
 *   within an active geographic scope, aggregated by suburb. Uses existing
 *   DMS 2015 statutory parameters (DevelopmentRightsService,
 *   ZoningEnvelopeMassingService) to compute potential floor area,
 *   coverage, and residential units per parcel and per suburb.
 *
 * RESPONSIBILITIES:
 *   - Calculate per-parcel development capacity (max GFA, coverage, units)
 *   - Aggregate capacity results by suburb within active geographic scope
 *   - Mark all values with provenance and data quality (estimated vs verified)
 *   - Integrate with useGeographicScope for scope-aware filtering
 *   - Provide suburb-level comparison and ranking
 *
 * ARCHITECTURE ROLE:
 *   Phase 2 (Urban Analysis Foundation). Domain service consumed by
 *   UI cards, dashboards, and scenario planning. All calculations are
 *   theoretical/statutory — they model what COULD be built under current
 *   zoning, not what WILL be built. Results are marked as estimates per
 *   AGENTS.md §20 (data provenance) and Part D §20 (no simulated analysis
 *   without reliable underlying dataset).
 *
 * KEY ELEMENTS:
 *   - DevelopmentCapacityAnalysisService (class)
 *   - DevelopmentCapacityResult interface (per-parcel)
 *   - SuburbCapacityAggregate interface (per-suburb rollup)
 *   - DataProvenance enum (verified / estimated / unavailable)
 *   - calculateCapacityForParcels() — main entry point
 *   - aggregateBySuburb() — suburb-level rollup
 *
 * DATA FLOW:
 *   Input:
 *     Parcels with geometry, zoning, suburb, area
 *     Active geographic scope from useGeographicScope
 *   Output:
 *     Per-parcel capacity results + suburb-level aggregates
 *   Provenance:
 *     Zoning parameters: DMS 2015 statutory (verified)
 *     Parcel data: CADASTRE_PARCELS_STORE (demo fixture — estimated)
 *     Calculations: Deterministic statutory math (verified)
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 2 (Urban Analysis Foundation)
 *   - All values marked as estimates — statutory modelling, not actual
 *     development rights. Formal rights require Section 13 zoning certificate.
 *   - CADASTRE_PARCELS_STORE is demo fixture data (5 parcels); real data
 *     requires CoCT ODP address point endpoint (not yet verified live)
 * ============================================================
 */

import {
  calculateStatutoryBulk,
  calculateBuildableFootprint,
  type StatutoryBulkEnvelope,
  type BuildableFootprintResult,
} from '@/services/ZoningEnvelopeMassingService';
import { DevelopmentRightsService, type DevelopmentRightsResult } from './DevelopmentRightsService';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { useGeographicScope } from '@/hooks/useGeographicScope';

export enum DataProvenance {
  VERIFIED = 'verified',      // Statutory parameter or official record
  ESTIMATED = 'estimated',    // Derived from statutory model or demo fixture
  INAPPLICABLE = 'inapplicable', // Not applicable for this parcel/zone
  UNAVAILABLE = 'unavailable', // Data source not available
}

export interface DevelopmentCapacityParcelResult {
  id: string;
  erfNumber: string | null;
  suburb: string | null;
  zoningCode: string;
  zoningCategory: string;
  parcelAreaSqm: number;
  provenance: DataProvenance;

  // Statutory capacity
  maxGfaSqm: number;
  maxCoverageSqm: number;
  maxCoveragePercent: number;
  maxPermissibleHeightMeters: number;
  estimatedStoreys: number;
  floorFactor: number;

  // Buildable footprint (after setbacks)
  buildableAreaSqm: number | null;
  sterilizedAreaSqm: number | null;
  sterilizedPct: number | null;

  // Potential residential units (heuristic: 35m² per unit average)
  potentialUnits: number | null;

  // Statutory disclaimer
  statutoryDisclaimer: string;
  isCapped: boolean;
}

export interface SuburbCapacityAggregate {
  suburb: string;
  parcelCount: number;
  totalAreaSqm: number;
  totalMaxGfaSqm: number;
  totalMaxCoverageSqm: number;
  totalPotentialUnits: number | null;
  avgFloorFactor: number;
  parcels: DevelopmentCapacityParcelResult[];
  provenance: DataProvenance; // Overall provenance of the aggregate
}

export interface DevelopmentCapacityAnalysisResult {
  parcels: DevelopmentCapacityParcelResult[];
  suburbs: SuburbCapacityAggregate[];
  scopeSize: number;
  isCitywide: boolean;
  generatedAt: string;
  provenance: DataProvenance;
  statutoryDisclaimer: string;
}

/**
 * Calculates development capacity for a single parcel using existing
 * statutory services (DevelopmentRightsService, ZoningEnvelopeMassingService).
 * All values are statutory estimates — formal rights require Section 13
 * zoning certificate from the City of Cape Town.
 */
function calculateParcelCapacity(parcel: {
  id: string;
  erfNumber?: string;
  suburb?: string;
  zoningCode?: string;
  areaSqm?: number;
  geometry?: unknown;
}): DevelopmentCapacityParcelResult {
  const erfArea = parcel.areaSqm && parcel.areaSqm > 0 ? parcel.areaSqm : 0;
  const zoningCode = parcel.zoningCode || 'SR1';

  // Evaluate statutory development rights
  let rightsResult: DevelopmentRightsResult;
  try {
    rightsResult = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode,
      erfAreaSqm: erfArea,
    });
  } catch {
    rightsResult = {
      zoningCode,
      zoningCategory: 'Other',
      erfAreaSqm: erfArea,
      maxCoverageSqm: 0,
      coveragePct: 0,
      maxGfaSqm: 0,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: { streetSetbackM: 0, commonSetbackM: 0, rearSetbackM: 0 },
      parkingStandard: { zone: 'Standard', mainDwellingBays: 0, secondaryDwellingBays: 0, totalBaysRequired: 0 },
    };
  }

  // Calculate statutory bulk envelope
  let bulkEnvelope: StatutoryBulkEnvelope;
  try {
    bulkEnvelope = calculateStatutoryBulk({
      parcelAreaM2: erfArea,
      zoningCode,
    });
  } catch {
    bulkEnvelope = {
      zoningCode,
      zoningName: 'Unknown',
      baseZone: 'Unknown',
      schemeName: 'DMS 2015',
      parcelAreaM2: erfArea,
      maxPermissibleHeightMeters: 0,
      maxPermissibleHeightRoofMeters: 0,
      floorFactor: 0,
      uncappedGfaM2: 0,
      gfaM2: 0,
      isFloorSpaceCapped: false,
      maxFloorSpaceCapM2: null,
      maxCoveragePercent: 0,
      maxCoverageFootprintM2: 0,
      estimatedStoreys: 0,
      setbacks: { street: '0m', streetMeters: 0, commonBoundary: '0m', commonBoundaryMeters: 0, rear: '0m', rearMeters: 0 },
      statutoryDisclaimer: '',
    };
  }

  // Calculate buildable footprint (after setbacks)
  let buildableResult: BuildableFootprintResult | null = null;
  if (parcel.geometry) {
    try {
      const geom = parcel.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
      buildableResult = calculateBuildableFootprint(geom, zoningCode, erfArea);
    } catch {
      // Buildable footprint calculation failed — use raw parcel area
    }
  }

  // Heuristic: potential residential units (35m² average per unit)
  // This is an estimate — actual unit count depends on unit mix, parking, etc.
  const potentialUnits = bulkEnvelope.gfaM2 > 0 ? Math.floor(bulkEnvelope.gfaM2 / 35) : null;

  return {
    id: parcel.id,
    erfNumber: parcel.erfNumber ?? null,
    suburb: parcel.suburb ?? null,
    zoningCode,
    zoningCategory: rightsResult.zoningCategory,
    parcelAreaSqm: erfArea,
    provenance: DataProvenance.ESTIMATED, // All calculations are estimates
    maxGfaSqm: bulkEnvelope.gfaM2,
    maxCoverageSqm: rightsResult.maxCoverageSqm,
    maxCoveragePercent: rightsResult.coveragePct,
    maxPermissibleHeightMeters: bulkEnvelope.maxPermissibleHeightMeters,
    estimatedStoreys: bulkEnvelope.estimatedStoreys,
    floorFactor: bulkEnvelope.floorFactor,
    buildableAreaSqm: buildableResult?.buildableAreaSqm ?? null,
    sterilizedAreaSqm: buildableResult?.sterilizedAreaSqm ?? null,
    sterilizedPct: buildableResult?.sterilizedPct ?? null,
    potentialUnits,
    statutoryDisclaimer: bulkEnvelope.statutoryDisclaimer,
    isCapped: bulkEnvelope.isFloorSpaceCapped,
  };
}

/**
 * Aggregates parcel-level results into suburb-level aggregates.
 */
function aggregateBySuburb(parcels: DevelopmentCapacityParcelResult[]): SuburbCapacityAggregate[] {
  const bySuburb = new Map<string, DevelopmentCapacityParcelResult[]>();

  parcels.forEach((p) => {
    const key = p.suburb || 'Unknown';
    const existing = bySuburb.get(key) ?? [];
    existing.push(p);
    bySuburb.set(key, existing);
  });

  const aggregates: SuburbCapacityAggregate[] = [];
  bySuburb.forEach((suburbParcels, suburb) => {
    const totalArea = suburbParcels.reduce((sum, p) => sum + p.parcelAreaSqm, 0);
    const totalGfa = suburbParcels.reduce((sum, p) => sum + p.maxGfaSqm, 0);
    const totalCoverage = suburbParcels.reduce((sum, p) => sum + p.maxCoverageSqm, 0);
    const totalUnits = suburbParcels.reduce((sum, p) => sum + (p.potentialUnits ?? 0), 0);
    const avgFar =
      suburbParcels.length > 0
        ? suburbParcels.reduce((sum, p) => sum + p.floorFactor, 0) / suburbParcels.length
        : 0;

    aggregates.push({
      suburb,
      parcelCount: suburbParcels.length,
      totalAreaSqm: totalArea,
      totalMaxGfaSqm: totalGfa,
      totalMaxCoverageSqm: totalCoverage,
      totalPotentialUnits: totalUnits > 0 ? totalUnits : null,
      avgFloorFactor: Math.round(avgFar * 100) / 100,
      parcels: suburbParcels,
      provenance: DataProvenance.ESTIMATED,
    });
  });

  // Sort by total GFA descending (highest capacity first)
  aggregates.sort((a, b) => b.totalMaxGfaSqm - a.totalMaxGfaSqm);

  return aggregates;
}

/**
 * Main entry point: calculates development capacity for parcels within
 * the active geographic scope, aggregated by suburb.
 *
 * @param parcels - Parcel array with id, erfNumber, suburb, zoningCode, areaSqm, geometry
 * @param scope - Active geographic scope from useGeographicScope (optional; if omitted, uses hook)
 */
export function calculateCapacityForParcels(
  parcels: Array<{
    id: string;
    erfNumber?: string;
    suburb?: string;
    zoningCode?: string;
    areaSqm?: number;
    geometry?: unknown;
  }>,
  scope?: { activeSuburbs: ReadonlySet<string>; isCitywide: boolean }
): DevelopmentCapacityAnalysisResult {
  const activeSuburbs = scope?.activeSuburbs ?? new Set<string>();
  const isCitywide = scope?.isCitywide ?? true;

  // Filter parcels by active geographic scope
  let scopedParcels = parcels;
  if (!isCitywide && activeSuburbs.size > 0) {
    scopedParcels = parcels.filter((p) => p.suburb && activeSuburbs.has(p.suburb));
  }

  // Calculate capacity for each parcel
  const parcelResults = scopedParcels.map((p) => calculateParcelCapacity(p));

  // Aggregate by suburb
  const suburbs = aggregateBySuburb(parcelResults);

  // Determine overall provenance
  const overallProvenance: DataProvenance =
    scopedParcels.length === 0 ? DataProvenance.UNAVAILABLE : DataProvenance.ESTIMATED;

  return {
    parcels: parcelResults,
    suburbs,
    scopeSize: activeSuburbs.size,
    isCitywide,
    generatedAt: new Date().toISOString(),
    provenance: overallProvenance,
    statutoryDisclaimer:
      'Statutory advisory notice: Figures are simulated in accordance with the City of Cape Town Development Management Scheme (DMS 2015). Formal development rights, departures, and overlays must be confirmed via Section 13 zoning certificates issued by the City of Cape Town. All values are theoretical estimates based on statutory parameters — not actual development approvals.',
  };
}

/**
 * Convenience wrapper that reads parcels from CADASTRE_PARCELS_STORE
 * (demo fixture data — 5 parcels only). For production use, pass parcels
 * from the CoCT ODP address point endpoint or live cadastre source.
 */
export function calculateCapacityFromDemoStore(
  scope?: { activeSuburbs: ReadonlySet<string>; isCitywide: boolean }
): DevelopmentCapacityAnalysisResult {
  const parcels = (CADASTRE_PARCELS_STORE || []).map((p) => ({
    id: p.id,
    erfNumber: p.erfNumber,
    suburb: p.suburb,
    zoningCode: p.zoningCode,
    areaSqm: p.extentM2 ?? 0,
    geometry: p.coordinates ? { type: 'Polygon', coordinates: p.coordinates } : undefined,
  }));

  return calculateCapacityForParcels(parcels, scope);
}

export default {
  calculateCapacityForParcels,
  calculateCapacityFromDemoStore,
  DataProvenance,
};
