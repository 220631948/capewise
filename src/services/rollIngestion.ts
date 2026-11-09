/**
 * ============================================================================
 * FILE: src/services/rollIngestion.ts
 * PURPOSE:
 *   Ingestion helpers for joining municipal valuation-roll records with parcel
 *   geometry using validated erf/SG references. The join is treated as
 *   incomplete by design: coverage metrics distinguish total roll records,
 *   records with matching geometry, records without matching geometry,
 *   duplicate or ambiguous matches, and records excluded for other explicit
 *   reasons. Mapped counts are never presented as total roll counts.
 *
 * RESPONSIBILITIES:
 *   - Compute RollCoverage from roll records and parcel match results
 *   - Normalize erf/SG reference join keys between roll and parcel sources
 *   - Detect duplicate or ambiguous matches (multiple parcels for one roll record)
 *   - Provide a deterministic fixture path for tests (no live fetch required)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage or an ingestion job to populate rollCoverage state.
 *   Display-only components (RollCoveragePanel) read the result from context.
 *
 * KEY ELEMENTS:
 *   - RollIngestionInput: roll records + parcel matches
 *   - computeRollCoverage(): produces RollCoverage metrics
 *   - normalizeErfKey(): canonical erf/SG reference normalization
 *   - computeRollCoverageFromFixtures(): deterministic fixture-based result
 *
 * DEPENDENCIES:
 *   - @/types/valuationAppeal (RollCoverage, ValuationRollCycle)
 *
 * DATA FLOW:
 *   Input: roll records (from valuation FeatureServer) + parcel matches
 *   Output: RollCoverage for the map workspace
 *
 * CHANGE NOTES:
 *   - Created for Capewise property-intelligence expansion (vertical slice 1)
 *   - Clean-room: original ingestion logic, no reference-product code copied
 *
 * AI AGENT NOTES:
 *   - The join key is the erf/SG reference. Normalize both sides before
 *     comparing (uppercase, trim, strip non-alphanumeric).
 *   - A roll record with no matching parcel geometry is "without matching
 *     geometry", not "excluded" — excluded is reserved for explicit reasons
 *     (e.g., outside study area, invalid geometry).
 *   - Duplicate/ambiguous = multiple parcel geometries matching one roll
 *     record, or one parcel matching multiple roll records.
 *   - Portal metadata dates (retrievalDate) must not be misrepresented as
 *     valuation effective dates or transaction dates.
 * ============================================================================
 */

import type { RollCoverage, ValuationRollCycle } from "@/types/valuationAppeal";
import { CADASTRE_PARCELS_STORE } from "@/source_connectors/cctOpenDataClient";

export interface RollRecord {
  rollCycle: ValuationRollCycle;
  erfReference: string; // raw erf/SG reference from the roll
  valuationZar?: number;
  extentM2?: number;
}

export interface ParcelMatch {
  erfReference: string; // normalized erf/SG reference from parcel geometry
  objectId: number;
  geometryValid: boolean;
}

export interface RollIngestionInput {
  rollCycle: ValuationRollCycle;
  rollRecords: RollRecord[];
  parcelMatches: ParcelMatch[];
}

/**
 * Canonical erf/SG reference join key normalization.
 * Uppercase, trim, strip non-alphanumeric characters so "ERF 1029",
 * "erf1029", and "1029" all match.
 */
export function normalizeErfKey(reference: string): string {
  return String(reference)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^ERF/, "")
    .replace(/^SG/, "")
    .replace(/^0+/, "") || String(reference).toUpperCase().trim();
}

/**
 * Computes parcel-to-roll coverage metrics from roll records and parcel
 * match results. Treats the join as incomplete by design.
 */
export function computeRollCoverage(input: RollIngestionInput): RollCoverage {
  const { rollCycle, rollRecords, parcelMatches } = input;

  const totalRollRecords = rollRecords.length;

  // Build a lookup of parcel matches by normalized erf key
  const parcelByErf = new Map<string, ParcelMatch[]>();
  for (const m of parcelMatches) {
    const key = normalizeErfKey(m.erfReference);
    const existing = parcelByErf.get(key) ?? [];
    existing.push(m);
    parcelByErf.set(key, existing);
  }

  let matchedWithGeometry = 0;
  let withoutMatchingGeometry = 0;
  let duplicateOrAmbiguous = 0;
  let excludedForOtherReasons = 0;

  // Track which parcel matches have been consumed to detect ambiguity
  const consumedParcelIds = new Set<number>();

  for (const record of rollRecords) {
    const key = normalizeErfKey(record.erfReference);
    const matches = parcelByErf.get(key);

    if (!matches || matches.length === 0) {
      // No parcel geometry found for this roll record
      withoutMatchingGeometry++;
      continue;
    }

    if (matches.length > 1) {
      // Multiple parcels match one roll record -> ambiguous
      duplicateOrAmbiguous++;
      continue;
    }

    const match = matches[0];
    if (!match.geometryValid) {
      // Geometry exists but is invalid -> excluded for explicit reason
      excludedForOtherReasons++;
      continue;
    }

    // Consume this parcel match
    consumedParcelIds.add(match.objectId);
    matchedWithGeometry++;
  }

  // Check for parcels that match multiple roll records (ambiguous in reverse)
  for (const [key, matches] of parcelByErf) {
    if (matches.length > 1) {
      // Multiple roll records reference the same parcel -> ambiguous
      // Only count if not already counted above
      const uniqueRollRefs = new Set(
        matches.map((m) => normalizeErfKey(m.erfReference))
      );
      if (uniqueRollRefs.size > 1) {
        duplicateOrAmbiguous++;
      }
    }
  }

  const coveragePercent =
    totalRollRecords > 0
      ? Math.round((matchedWithGeometry / totalRollRecords) * 1000) / 10
      : 0;

  return {
    rollCycle,
    totalRollRecords,
    matchedWithGeometry,
    withoutMatchingGeometry,
    duplicateOrAmbiguous,
    excludedForOtherReasons,
    coveragePercent,
  };
}

/**
 * Deterministic fixture-based coverage computation for tests. Uses the
 * synthetic demo cadastre store as the parcel source and a small set of
 * roll records. No live fetch is performed.
 */
export function computeRollCoverageFromFixtures(
  rollCycle: ValuationRollCycle,
  rollRecords: RollRecord[]
): RollCoverage {
  const parcelMatches: ParcelMatch[] = CADASTRE_PARCELS_STORE.map((p: any) => ({
    erfReference: p.erfNumber,
    objectId: p.objectId,
    geometryValid: true,
  }));

  return computeRollCoverage({
    rollCycle,
    rollRecords,
    parcelMatches,
  });
}
