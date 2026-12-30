/**
 * ============================================================
 * FILE: src/utils/siteAssemblyCalculatorAdapter.ts
 * PURPOSE:
 *   Pure client-side adapter mapping 2 to 4 user-entered erven and an
 *   indicative shared internal boundary length into a synthetic
 *   AssemblyEvaluationResult for ConsolidationYieldService.evaluateYield.
 *
 * RESPONSIBILITIES:
 *   - Validate 2..4 parcel drafts with positive finite areas
 *   - Build a synthetic indicative AssemblyEvaluationResult (assuming
 *     contiguity without fabricating GeoJSON parcel coordinates)
 *   - Invoke ConsolidationYieldService.evaluateYield locally in the browser
 *     so DMS 2015 Item 21 caps, Item 22 dissolved setback gains,
 *     BuiltBulkProvenance headroom, the 1,000m² rezoning ladder, and
 *     MPBL Item 139 advisories run with zero backend API calls
 *
 * ARCHITECTURE ROLE:
 *   Pure domain bridge between SiteAssemblyCalculatorPanel and
 *   src/services/permitwise/ConsolidationYieldService.ts.
 *
 * KEY ELEMENTS:
 *   - PublicSiteAssemblyInput
 *   - buildIndicativeAssemblyEvaluation
 *   - evaluatePublicSiteAssembly
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/ConsolidationYieldService
 *   - @/services/permitwise/DmsScheduleRepository (DMS_SCHEDULE_VERSION)
 *   - @/types/siteAssembly (AssemblyEvaluationResult, AssemblyParcelSummary)
 *   - @/types/consolidationYield (ConsolidationYieldResult)
 *   - ./siteAssemblyCalculatorUrl (SiteAssemblyParcelDraft)
 *
 * DATA FLOW:
 *   Input: 2..4 SiteAssemblyParcelDraft items, sharedBoundaryMeters, optional existingBuiltGfaSqm
 *   Output: ConsolidationYieldResult from ConsolidationYieldService.evaluateYield
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public client-side /site-assembly calculator.
 *
 * AI AGENT NOTES:
 *   - Never fabricate GeoJSON polygon coordinates or [0,0] geometries.
 *   - Always mark the synthetic evaluation as indicative (manual contiguity assumption);
 *     true Rook contiguity and 50 mm sliver healing remain gated behind paid workflows.
 * ============================================================
 */

import { ConsolidationYieldService } from '@/services/permitwise/ConsolidationYieldService';
import { DMS_SCHEDULE_VERSION } from '@/services/permitwise/DmsScheduleRepository';
import type {
  AssemblyEvaluationResult,
  AssemblyParcelSummary,
} from '@/types/siteAssembly';
import type { ConsolidationYieldResult } from '@/types/consolidationYield';
import {
  MAX_SITE_ASSEMBLY_PARCELS,
  MIN_SITE_ASSEMBLY_PARCELS,
  type SiteAssemblyParcelDraft,
} from './siteAssemblyCalculatorUrl';

export interface PublicSiteAssemblyInput {
  parcels: readonly SiteAssemblyParcelDraft[];
  sharedBoundaryMeters: number;
  existingBuiltGfaSqm?: number | null;
}

/**
 * Builds a synthetic indicative AssemblyEvaluationResult from manually entered
 * erf areas, zoning codes, and an estimated shared internal boundary length.
 * Does not fabricate parcel geometries or assert cadastral Rook verification.
 */
export function buildIndicativeAssemblyEvaluation(
  input: PublicSiteAssemblyInput
): AssemblyEvaluationResult {
  const validParcels = input.parcels
    .filter((p) => Number.isFinite(p.areaSqm) && p.areaSqm > 0)
    .slice(0, MAX_SITE_ASSEMBLY_PARCELS);

  const parcelSummaries: AssemblyParcelSummary[] = validParcels.map((p, idx) => ({
    sg26: `INDICATIVE-ERF-${idx + 1}`,
    erfNumber: `Erf ${idx + 1}`,
    allotmentArea: 'Manual Estimate',
    zoningCode: p.zoningCode,
    areaSqm: Math.round(p.areaSqm * 100) / 100,
  }));

  const totalAreaSqm =
    Math.round(parcelSummaries.reduce((acc, p) => acc + p.areaSqm, 0) * 100) / 100;

  const safeBoundaryMeters =
    Number.isFinite(input.sharedBoundaryMeters) && input.sharedBoundaryMeters > 0
      ? Math.round(input.sharedBoundaryMeters * 10) / 10
      : 0;

  return {
    isContiguous: validParcels.length >= MIN_SITE_ASSEMBLY_PARCELS,
    totalParcelsSubmitted: parcelSummaries.length,
    clusterCount: parcelSummaries.length >= MIN_SITE_ASSEMBLY_PARCELS ? 1 : 0,
    clusters: [],
    primaryCluster: null,
    disconnectedParcels: [],
    totalAssembledAreaSqm: totalAreaSqm,
    internalCommonBoundaryLengthMeters: safeBoundaryMeters,
    parcels: parcelSummaries,
    advisories: [],
    evaluatedAt: new Date().toISOString(),
    versionPinned: {
      engineVersion: 'public-indicative-client-1.0.0',
      dmsVersion: DMS_SCHEDULE_VERSION,
    },
  };
}

/**
 * Runs ConsolidationYieldService.evaluateYield purely client-side using the
 * synthetic indicative assembly evaluation and optional built-GFA override.
 */
export function evaluatePublicSiteAssembly(
  input: PublicSiteAssemblyInput
): ConsolidationYieldResult {
  const assemblyEvaluation = buildIndicativeAssemblyEvaluation(input);
  const hasBuiltOverride =
    typeof input.existingBuiltGfaSqm === 'number' &&
    Number.isFinite(input.existingBuiltGfaSqm) &&
    input.existingBuiltGfaSqm >= 0;

  return ConsolidationYieldService.evaluateYield({
    assemblyEvaluation,
    options: hasBuiltOverride
      ? { customBuiltFloorSpaceSqm: Math.round(input.existingBuiltGfaSqm!) }
      : undefined,
  });
}
