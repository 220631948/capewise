/**
 * ============================================================
 * FILE: src/utils/breakUiFixtures.ts
 * PURPOSE:
 *   Dev-only adversarial worst-case data harness (`?data=worst|empty|one|1000`)
 *   for stress-testing Suburb Stress 360° and Acquisition & Disposal Radar UI
 *   layouts (long names, n=1 pluralization, n<5 suppressed rows, industrial
 *   quarantine, missing optional fields, and 1,000-row rendering).
 *
 * RESPONSIBILITIES:
 *   - Supply deterministic worst-case, empty, single-row, and 1,000-row fixtures.
 *   - Return null outside Vite development mode.
 *
 * ARCHITECTURE ROLE:
 *   Strictly gated behind `import.meta.env.DEV` so production bundles tree-shake
 *   all worst-case fixture data out of dist/assets/*.js.
 *
 * KEY ELEMENTS:
 *   - readBreakUiMode(), getBreakUiStressRows(), getBreakUiRadarItems()
 *
 * DEPENDENCIES:
 *   - @/services/suburbStressService (SuburbStressRow type)
 *   - @/services/planning/acquisitionRadarService (AcquisitionRadarItem type)
 *
 * DATA FLOW:
 *   Input: URL ?data= query parameter in dev mode
 *   Output: Synthetic worst-case fixture array or null in production
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Beyond Limits v4 dev-only break-ui pass.
 *
 * AI AGENT NOTES:
 *   - Always import dynamically behind `import.meta.env?.DEV` so fixtures never
 *     enter production client bundles.
 * ============================================================
 */

import type { SuburbStressRow } from '@/services/suburbStressService';
import type { AcquisitionRadarItem } from '@/services/planning/acquisitionRadarService';

export type BreakUiMode = 'live' | 'worst' | 'empty' | 'one' | '1000';

const IS_DEV = Boolean(import.meta.env && import.meta.env.DEV);

export function readBreakUiMode(): BreakUiMode {
  if (!IS_DEV || typeof window === 'undefined') return 'live';
  const raw = new URLSearchParams(window.location.search).get('data')?.toLowerCase();
  if (raw === 'worst' || raw === 'empty' || raw === 'one' || raw === '1000') {
    return raw;
  }
  return 'live';
}

export function getBreakUiStressRows(mode: BreakUiMode): SuburbStressRow[] | null {
  if (!IS_DEV || mode === 'live') return null;
  if (mode === 'empty') return [];
  if (mode === 'one') {
    return [
      {
        suburb: 'BO-KAAP',
        propertyCount: 1,
        gv2022MedianZar: 3_100_000,
        gv2025MedianZar: 3_410_000,
        gvDeltaPct: 10.0,
        c3OpenCount: 1,
        c3Per100Properties: 100.0,
        waterUsageIndex: 92,
        arrearsSharePct: 5.0,
        stressScore: 55,
        stressTier: 'ELEVATED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
    ];
  }
  if (mode === 'worst') {
    return [
      {
        suburb: 'MITCHELLS PLAIN — BEACON VALLEY / LENTEGEUR EXTENDED CORRIDOR PRECINCT',
        propertyCount: 1_284_920,
        gv2022MedianZar: 680_000,
        gv2025MedianZar: 1_990_000,
        gvDeltaPct: 192.6,
        c3OpenCount: 98_420,
        c3Per100Properties: 7.7,
        waterUsageIndex: 999,
        arrearsSharePct: 99.4,
        stressScore: 99,
        stressTier: 'HIGH',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
      {
        suburb: 'HANOVER PARK MICRO-POCKET (SUPPRESSED SAMPLE)',
        propertyCount: 3,
        gv2022MedianZar: null,
        gv2025MedianZar: null,
        gvDeltaPct: null,
        c3OpenCount: null,
        c3Per100Properties: null,
        waterUsageIndex: null,
        arrearsSharePct: null,
        stressScore: null,
        stressTier: 'SUPPRESSED',
        suppressed: true,
        suppressionReason: 'sample_below_5_suppressed',
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
      {
        suburb: 'EPPING INDUSTRIAL',
        propertyCount: 610,
        gv2022MedianZar: 8_400_000,
        gv2025MedianZar: 9_650_000,
        gvDeltaPct: 14.9,
        c3OpenCount: 290,
        c3Per100Properties: 47.5,
        waterUsageIndex: 285,
        arrearsSharePct: 5.5,
        stressScore: null,
        stressTier: 'QUARANTINED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: true,
        provenance: 'live-arcgis-valuation-roll',
      },
      {
        suburb: 'X',
        propertyCount: 200,
        gv2022MedianZar: null,
        gv2025MedianZar: 450_000,
        gvDeltaPct: null,
        c3OpenCount: 0,
        c3Per100Properties: 0,
        waterUsageIndex: null,
        arrearsSharePct: null,
        stressScore: 20,
        stressTier: 'LOW',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
    ];
  }
  return Array.from({ length: 1000 }, (_, i) => ({
    suburb: `SUBURB BENCHMARK ${i + 1}`,
    propertyCount: 200 + i * 3,
    gv2022MedianZar: 1_200_000 + i * 1000,
    gv2025MedianZar: 1_380_000 + i * 1200,
    gvDeltaPct: Number((10 + (i % 25) * 0.4).toFixed(1)),
    c3OpenCount: 10 + (i % 400),
    c3Per100Properties: Number((2 + (i % 15) * 0.8).toFixed(1)),
    waterUsageIndex: 80 + (i % 40),
    arrearsSharePct: Number((2 + (i % 30) * 0.5).toFixed(1)),
    stressScore: 20 + (i % 75),
    stressTier: (i % 75) >= 50 ? 'HIGH' : (i % 75) >= 30 ? 'ELEVATED' : 'LOW',
    suppressed: false,
    suppressionReason: null,
    industrialQuarantined: false,
    provenance: 'live-arcgis-valuation-roll',
  }));
}

export function getBreakUiRadarItems(mode: BreakUiMode): AcquisitionRadarItem[] | null {
  if (!IS_DEV || mode === 'live') return null;
  if (mode === 'empty') return [];
  if (mode === 'one') {
    return [
      {
        id: 'break-one-1',
        suburb: 'WOODSTOCK',
        label: 'Single Active Transit Node Opportunity',
        zoningBand: 'MU2',
        gvDeltaPct: 18.1,
        pipelineCases12m: 1,
        substationSpareMva: 12.0,
        paperBulkHeadroomRatio: 2.0,
        energizableStatus: 'ENERGIZABLE',
        udzEligible: true,
        disposalActive: true,
        radarScore: 84,
        provenance: 'DATA-031/032/033/041',
      },
    ];
  }
  if (mode === 'worst') {
    return [
      {
        id: 'break-worst-1',
        suburb: 'SALT RIVER / WOODSTOCK / OBSERVATORY TRANSIT CORRIDOR',
        label: 'Multi-Parcel Consolidated Mixed-Use Opportunity With Very Long Precinct Label',
        zoningBand: 'MU3 / GB7',
        gvDeltaPct: 192.6,
        pipelineCases12m: 12_480,
        substationSpareMva: null,
        paperBulkHeadroomRatio: 14.8,
        energizableStatus: 'UNVERIFIED',
        udzEligible: true,
        disposalActive: true,
        radarScore: 99,
        provenance: 'DATA-031/032/033/041',
      },
    ];
  }
  return Array.from({ length: 1000 }, (_, i) => ({
    id: `break-1000-${i}`,
    suburb: `PRECINCT ${i + 1}`,
    label: `Corridor Opportunity Parcel Group #${i + 1}`,
    zoningBand: i % 2 === 0 ? 'MU2' : 'GB3',
    gvDeltaPct: Number((8 + (i % 20) * 0.5).toFixed(1)),
    pipelineCases12m: 5 + (i % 60),
    substationSpareMva: i % 3 === 0 ? null : Number((2 + (i % 20)).toFixed(1)),
    paperBulkHeadroomRatio: Number((1.2 + (i % 10) * 0.2).toFixed(1)),
    energizableStatus: i % 3 === 0 ? 'UNVERIFIED' : i % 2 === 0 ? 'ENERGIZABLE' : 'CONSTRAINED',
    udzEligible: i % 3 === 0,
    disposalActive: i % 7 === 0,
    radarScore: 30 + (i % 65),
    provenance: 'DATA-031/032/033',
  }));
}
