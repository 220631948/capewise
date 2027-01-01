/**
 * ============================================================
 * FILE: src/services/planning/acquisitionRadarService.ts
 * PURPOSE:
 *   Cross-ranks Cape Town suburbs and opportunity pockets across GV2022->GV2025
 *   valuation roll deltas, BDM/LUM active pipeline momentum, SARS Section 13quat
 *   Urban Development Zone eligibility, CoCT Property Disposals, and substation
 *   headroom ("Paper Bulk vs Energizable Bulk"). Zero unlicensed Deeds Office
 *   ownership claims and zero fabricated fallback rows.
 *
 * RESPONSIBILITIES:
 *   - Compute transparent, deterministic opportunity scores (0..100) via scoreRadarItem.
 *   - Fail closed (items: [], totalMatched: 0, dataStatus: 'upstream-unavailable')
 *     until live cross-layer municipal joins are wired.
 *   - Preserve explicit provenance & non-deeds advisory notices.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added sanitized lockedCount and lockedTeasers ({ suburb, zoningBand })
 *     for unauthenticated preview responses without leaking gated signal metrics.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 4.
 *   - 2026-12-31: Removed hardcoded seed rows and synthetic dataset provenance;
 *     fail closed with dataStatus: 'upstream-unavailable'; fixed SARS Section 13quat spelling.
 * ============================================================
 */

export interface AcquisitionRadarItem {
  id: string;
  suburb: string;
  label: string;
  zoningBand: string;
  gvDeltaPct: number;
  pipelineCases12m: number;
  substationSpareMva: number | null;
  paperBulkHeadroomRatio: number;
  energizableStatus: 'ENERGIZABLE' | 'CONSTRAINED' | 'UNVERIFIED';
  udzEligible: boolean;
  disposalActive: boolean;
  radarScore: number;
  provenance: string;
}

export interface AcquisitionRadarLockedTeaser {
  suburb: string;
  zoningBand: string;
}

export interface AcquisitionRadarResult {
  items: AcquisitionRadarItem[];
  totalMatched: number;
  truncatedForPublic: boolean;
  lockedCount: number;
  lockedTeasers: AcquisitionRadarLockedTeaser[];
  maxPerSuburb: number | null;
  dataStatus: 'live' | 'upstream-unavailable';
  disclaimer: string;
  retrievedAt: string;
}

export const ACQUISITION_RADAR_DISCLAIMER =
  'Acquisition Radar is currently unavailable — live cross-layer joins against City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records are not yet active. No fallback rankings or Deeds Office title or ownership data is implied.';

export function applyPublicPreviewCap(
  scored: readonly AcquisitionRadarItem[],
  maxPerSuburb = 3,
): {
  items: AcquisitionRadarItem[];
  lockedCount: number;
  lockedTeasers: AcquisitionRadarLockedTeaser[];
  truncatedForPublic: boolean;
} {
  const countsBySuburb = new Map<string, number>();
  const capped: AcquisitionRadarItem[] = [];
  const lockedTeasers: AcquisitionRadarLockedTeaser[] = [];

  for (const item of scored) {
    const seen = countsBySuburb.get(item.suburb) ?? 0;
    if (seen >= maxPerSuburb) {
      lockedTeasers.push({
        suburb: item.suburb,
        zoningBand: item.zoningBand,
      });
      continue;
    }
    countsBySuburb.set(item.suburb, seen + 1);
    capped.push(item);
  }

  return {
    items: capped,
    lockedCount: lockedTeasers.length,
    lockedTeasers,
    truncatedForPublic: lockedTeasers.length > 0,
  };
}

export function scoreRadarItem(
  item: Omit<AcquisitionRadarItem, 'radarScore' | 'energizableStatus'>,
): AcquisitionRadarItem {
  const energizableStatus: AcquisitionRadarItem['energizableStatus'] =
    item.substationSpareMva === null
      ? 'UNVERIFIED'
      : item.substationSpareMva >= 5
        ? 'ENERGIZABLE'
        : 'CONSTRAINED';

  let score = 20;
  score += Math.min(20, Math.max(0, item.gvDeltaPct));
  score += Math.min(20, item.pipelineCases12m * 0.45);
  score += Math.min(18, item.paperBulkHeadroomRatio * 6);
  if (energizableStatus === 'ENERGIZABLE') score += 10;
  else if (energizableStatus === 'CONSTRAINED') score -= 4;
  if (item.udzEligible) score += 7;
  if (item.disposalActive) score += 5;

  return {
    ...item,
    energizableStatus,
    radarScore: Math.max(0, Math.min(100, Math.round(score))),
  };
}

export function getAcquisitionRadar(options: {
  suburb?: string;
  authenticated: boolean;
  limit?: number;
}): AcquisitionRadarResult {
  return {
    items: [],
    totalMatched: 0,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: options.authenticated ? null : 3,
    dataStatus: 'upstream-unavailable',
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt: new Date().toISOString(),
  };
}
