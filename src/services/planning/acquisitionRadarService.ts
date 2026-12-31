/**
 * ============================================================
 * FILE: src/services/planning/acquisitionRadarService.ts
 * PURPOSE:
 *   Cross-ranks Cape Town suburbs and opportunity pockets across GV2022->GV2025
 *   valuation roll deltas, BDM/LUM active pipeline momentum (DATA-031), SARS
 *   Section 13quad Urban Development Zone eligibility, CoCT Property Disposals
 *   (DATA-041), and substation headroom ("Paper Bulk vs Energizable Bulk",
 *   DATA-032). Zero unlicensed Deeds Office ownership claims.
 *
 * RESPONSIBILITIES:
 *   - Compute transparent, deterministic opportunity scores (0..100).
 *   - Cap public preview results strictly at top 3 per suburb.
 *   - Preserve explicit provenance & non-deeds advisory notices.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added sanitized lockedCount and lockedTeasers ({ suburb, zoningBand })
 *     for unauthenticated preview responses without leaking gated signal metrics.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 4.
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
  dataStatus: 'illustrative-preview';
  disclaimer: string;
  retrievedAt: string;
}

export const ACQUISITION_RADAR_DISCLAIMER =
  'Illustrative preview rankings — live cross-layer join against City of Cape Town valuation roll, development pipeline, property disposal, and substation capacity records is not yet active on this endpoint. No Deeds Office title or ownership data is implied.';

const RADAR_SEED_ITEMS: ReadonlyArray<Omit<AcquisitionRadarItem, 'radarScore' | 'energizableStatus'>> = [
  { id: 'rad-woodstock-1', suburb: 'WOODSTOCK', label: 'Salt River / Woodstock Mixed-Use Corridor', zoningBand: 'MU2', gvDeltaPct: 18.1, pipelineCases12m: 42, substationSpareMva: 14.5, paperBulkHeadroomRatio: 2.4, udzEligible: true, disposalActive: true, provenance: 'DATA-031/032/033/041' },
  { id: 'rad-woodstock-2', suburb: 'WOODSTOCK', label: 'Lower Main Transit Node', zoningBand: 'GB3', gvDeltaPct: 16.4, pipelineCases12m: 31, substationSpareMva: 14.5, paperBulkHeadroomRatio: 1.9, udzEligible: true, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-woodstock-3', suburb: 'WOODSTOCK', label: 'Victoria Road Industrial Fringe', zoningBand: 'MU1', gvDeltaPct: 15.2, pipelineCases12m: 24, substationSpareMva: 8.2, paperBulkHeadroomRatio: 2.1, udzEligible: true, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-woodstock-4', suburb: 'WOODSTOCK', label: 'Albert Road Heritage Buffer Pocket', zoningBand: 'GR4', gvDeltaPct: 14.8, pipelineCases12m: 19, substationSpareMva: 2.1, paperBulkHeadroomRatio: 1.7, udzEligible: true, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-bellville-1', suburb: 'BELLVILLE', label: 'Voortrekker Road UDZ East Precinct', zoningBand: 'GB5', gvDeltaPct: 15.7, pipelineCases12m: 38, substationSpareMva: 18.0, paperBulkHeadroomRatio: 2.6, udzEligible: true, disposalActive: true, provenance: 'DATA-031/032/033/041' },
  { id: 'rad-bellville-2', suburb: 'BELLVILLE', label: 'Bellville Rail Interchange Node', zoningBand: 'MU3', gvDeltaPct: 14.2, pipelineCases12m: 29, substationSpareMva: 18.0, paperBulkHeadroomRatio: 2.2, udzEligible: true, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-bellville-3', suburb: 'BELLVILLE', label: 'Durban Road Commercial Spine', zoningBand: 'GB2', gvDeltaPct: 13.5, pipelineCases12m: 21, substationSpareMva: 9.4, paperBulkHeadroomRatio: 1.8, udzEligible: false, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-bellville-4', suburb: 'BELLVILLE', label: 'Oakdale Low-Density Consolidation', zoningBand: 'GR2', gvDeltaPct: 11.9, pipelineCases12m: 14, substationSpareMva: 3.0, paperBulkHeadroomRatio: 1.5, udzEligible: false, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-claremont-1', suburb: 'CLAREMONT', label: 'Main Road PT1 Transit Corridor', zoningBand: 'GB5', gvDeltaPct: 14.0, pipelineCases12m: 33, substationSpareMva: 4.5, paperBulkHeadroomRatio: 2.1, udzEligible: false, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-observatory-1', suburb: 'OBSERVATORY', label: 'Lower Main Life-Science Fringe', zoningBand: 'MU2', gvDeltaPct: 16.0, pipelineCases12m: 27, substationSpareMva: 11.0, paperBulkHeadroomRatio: 2.0, udzEligible: true, disposalActive: false, provenance: 'DATA-031/032/033' },
  { id: 'rad-retreat-1', suburb: 'RETREAT', label: 'Retreat Station Transit Precinct', zoningBand: 'MU1', gvDeltaPct: 17.0, pipelineCases12m: 18, substationSpareMva: 6.4, paperBulkHeadroomRatio: 1.9, udzEligible: false, disposalActive: true, provenance: 'DATA-031/032/033/041' },
  { id: 'rad-muizenberg-1', suburb: 'MUIZENBERG', label: 'Main Road Mixed-Use Strip', zoningBand: 'GB1', gvDeltaPct: 17.4, pipelineCases12m: 16, substationSpareMva: null, paperBulkHeadroomRatio: 1.6, udzEligible: false, disposalActive: false, provenance: 'DATA-031/033' },
];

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
  const suburbFilter = (options.suburb ?? '').trim().toUpperCase();
  const scored = RADAR_SEED_ITEMS.map(scoreRadarItem)
    .filter((i) => (suburbFilter ? i.suburb.includes(suburbFilter) : true))
    .sort((a, b) => b.radarScore - a.radarScore);

  if (!options.authenticated) {
    // Public zero-auth wedge: strictly cap at top 3 hits per suburb
    const countsBySuburb = new Map<string, number>();
    const capped: AcquisitionRadarItem[] = [];
    const lockedTeasers: AcquisitionRadarLockedTeaser[] = [];
    for (const item of scored) {
      const seen = countsBySuburb.get(item.suburb) ?? 0;
      if (seen >= 3) {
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
      totalMatched: scored.length,
      truncatedForPublic: lockedTeasers.length > 0,
      lockedCount: lockedTeasers.length,
      lockedTeasers,
      maxPerSuburb: 3,
      dataStatus: 'illustrative-preview',
      disclaimer: ACQUISITION_RADAR_DISCLAIMER,
      retrievedAt: new Date().toISOString(),
    };
  }

  const maxLimit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(200, Math.floor(options.limit))
      : 100;

  return {
    items: scored.slice(0, maxLimit),
    totalMatched: scored.length,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: null,
    dataStatus: 'illustrative-preview',
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt: new Date().toISOString(),
  };
}
