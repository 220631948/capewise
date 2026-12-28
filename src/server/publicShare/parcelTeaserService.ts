/**
 * ============================================================
 * FILE: src/server/publicShare/parcelTeaserService.ts
 * PURPOSE:
 *   Builds POPIA-redacted, commercial-clearance-compliant public parcel
 *   teaser payloads for /p/:sg26 scorecards, /embed/parcel/:sg26 badges,
 *   and OpenGraph preview metadata.
 *
 * RESPONSIBILITIES:
 *   - Resolve live City of Cape Town parcel facts via lookupLiveCoctParcelBySg26
 *   - Enrich zoning summary from DMS 2015 rules matrix (getDmsZoningRules)
 *   - Compute indicative FY2025 municipal rates benchmark via coctFY2025()
 *     (never hardcoded valuation factors)
 *   - Derive honest, non-fabricated headline risk/compliance flags
 *   - Enforce POPIA and COCT_COMMERCIAL_CLEARANCE_APPROVED redaction
 *
 * ARCHITECTURE ROLE:
 *   Server-side domain service consumed by publicShareRoutes.ts and server.ts
 *   OpenGraph handlers.
 *
 * KEY ELEMENTS:
 *   - PublicParcelTeaser
 *   - PublicParcelTeaserResult
 *   - buildPublicParcelTeaserFromRecord
 *   - getPublicParcelTeaser
 *
 * DEPENDENCIES:
 *   - ../commercial/coctErfLookupService
 *   - ../../services/SpatialComputationService (coctFY2025)
 *   - ../../services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - ./redaction
 *
 * DATA FLOW:
 *   Input: sg26 identifier
 *   Output: Redacted PublicParcelTeaser | not_found
 * ============================================================
 */

import {
  lookupLiveCoctParcelBySg26,
  type CoctLookupOptions,
  type LiveCoctParcelRecord,
} from '../commercial/coctErfLookupService.js';
import { coctFY2025 } from '../../services/SpatialComputationService.js';
import { getDmsZoningRules } from '../../services/permitwise/dms2015RulesMatrix.js';
import {
  isCommercialClearanceApproved,
  isNoPiCleared,
  redactPublicText,
  stripRestrictedAndPiiFields,
} from './redaction.js';

export interface PublicParcelRiskFlag {
  code: string;
  severity: 'info' | 'warning';
  label: string;
  detail: string;
}

export interface PublicParcelIndicativeRates {
  fiscalYear: string;
  benchmarkValuationZar: number;
  estimatedAnnualPerBenchmarkZar: number;
  estimatedMonthlyPerBenchmarkZar: number;
  rebateAppliedZar: number;
  rateFactor: number;
  valuationRollRestricted: boolean;
  summaryLine: string;
  disclaimer: string;
}

export interface PublicParcelTeaser {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  address: string;
  wardName: string | null;
  extentM2: number | null;
  zoning: string;
  zoningSummary: {
    code: string;
    name: string;
    category: string;
    maxFloorFactor: number | null;
    maxCoveragePct: number | null;
    maxHeightM: number | null;
    primaryUses: string[];
  } | null;
  indicativeRates: PublicParcelIndicativeRates;
  headlineRiskFlags: PublicParcelRiskFlag[];
  provenance: {
    source: string;
    sourceLabel: string;
    retrievedAt: string;
    commercialClearanceApproved: boolean;
    popiaRedacted: boolean;
    noPiCleared: boolean;
  };
  checkoutProfiles: {
    factualSnapshot: {
      profile: 'TIER_1_FACTUAL';
      label: string;
      priceZar: number;
    };
    feasibilityDossier: {
      profile: 'TIER_2_FEASIBILITY';
      label: string;
      priceZar: number;
    };
  };
}

export type PublicParcelTeaserResult =
  | { status: 'found'; teaser: PublicParcelTeaser }
  | { status: 'not_found' };

export interface PublicParcelTeaserOptions extends CoctLookupOptions {
  commercialClearanceApproved?: boolean;
  now?: () => Date;
  lookupFn?: typeof lookupLiveCoctParcelBySg26;
}

const RATES_BENCHMARK_VALUATION_ZAR = 2_000_000;

export function buildPublicParcelTeaserFromRecord(
  record: LiveCoctParcelRecord,
  options?: { commercialClearanceApproved?: boolean; now?: () => Date },
): PublicParcelTeaser {
  const commercialClearanceApproved = isCommercialClearanceApproved(options?.commercialClearanceApproved);
  const retrievedAt = (options?.now ?? (() => new Date()))().toISOString();

  const rawZoning = redactPublicText(record.zoning || '', 64);
  const dms = rawZoning ? getDmsZoningRules(rawZoning) : null;
  const zoningForRates = dms?.name || rawZoning || 'Single Residential 1';
  const ratesModel = coctFY2025(RATES_BENCHMARK_VALUATION_ZAR, zoningForRates);

  const monthlyBenchmark = Math.round(ratesModel.monthlyPropertyRatesZar);
  const annualBenchmark = Math.round(ratesModel.monthlyPropertyRatesZar * 12);

  const indicativeRates: PublicParcelIndicativeRates = {
    fiscalYear: 'FY2025/26',
    benchmarkValuationZar: RATES_BENCHMARK_VALUATION_ZAR,
    estimatedAnnualPerBenchmarkZar: annualBenchmark,
    estimatedMonthlyPerBenchmarkZar: monthlyBenchmark,
    rebateAppliedZar: ratesModel.exemptValueZar,
    rateFactor: ratesModel.isCommercial
      ? ratesModel.band.commercialRateFactor
      : ratesModel.band.residentialRateFactor,
    valuationRollRestricted: !commercialClearanceApproved,
    summaryLine: `Indicative FY2025 rates ~R${monthlyBenchmark.toLocaleString('en-ZA')}/mo per R2M valuation`,
    disclaimer: commercialClearanceApproved
      ? 'Indicative FY2025 City of Cape Town tariff estimate; verify against the official municipal rates account.'
      : 'Indicative FY2025 tariff benchmark per R2M valuation. Restricted municipal valuation roll figures are withheld pending City of Cape Town commercial clearance.',
  };

  const headlineRiskFlags: PublicParcelRiskFlag[] = [];
  if (!rawZoning) {
    headlineRiskFlags.push({
      code: 'ZONING_UNCONFIRMED',
      severity: 'warning',
      label: 'Zoning code requires verification',
      detail: 'No primary DMS 2015 zoning attribute was returned by the public parcel layer; confirm via a sealed dossier or municipal certificate.',
    });
  } else if (dms) {
    headlineRiskFlags.push({
      code: 'DMS_2015_SCREENED',
      severity: 'info',
      label: `DMS 2015: ${dms.code} (${dms.category})`,
      detail: `Indicative envelope: max height ${dms.maxHeightM !== null ? `${dms.maxHeightM}m` : 'per scheme'}, coverage ${dms.maxCoveragePct !== null ? `${dms.maxCoveragePct}%` : 'per scheme'}.`,
    });
  }

  if (record.extentM2 !== null && record.extentM2 < 250) {
    headlineRiskFlags.push({
      code: 'COMPACT_ERF_EXTENT',
      severity: 'info',
      label: 'Compact erf extent',
      detail: `Measured cadastral extent is ${record.extentM2.toLocaleString('en-ZA')} m²; setback and coverage rules may tighten buildable footprint.`,
    });
  }

  if (!commercialClearanceApproved) {
    headlineRiskFlags.push({
      code: 'COMMERCIAL_CLEARANCE_REDACTION',
      severity: 'info',
      label: 'Municipal valuation roll redacted',
      detail: 'Owner personal details (POPIA) and restricted municipal valuation datasets are excluded from public scorecards.',
    });
  }

  const teaser: PublicParcelTeaser = {
    sg26Code: redactPublicText(record.sg26Code, 40),
    erfNumber: redactPublicText(record.erfNumber, 32),
    suburb: redactPublicText(record.suburb || 'Cape Town', 80) || 'Cape Town',
    municipality: redactPublicText(record.municipality || 'City of Cape Town', 80) || 'City of Cape Town',
    address: redactPublicText(record.address || '', 160),
    wardName: record.wardName ? redactPublicText(record.wardName, 64) : null,
    extentM2: record.extentM2,
    zoning: rawZoning || 'Not published',
    zoningSummary: dms
      ? {
          code: dms.code,
          name: dms.name,
          category: dms.category,
          maxFloorFactor: dms.maxFloorFactor ?? null,
          maxCoveragePct: dms.maxCoveragePct ?? null,
          maxHeightM: dms.maxHeightM ?? null,
          primaryUses: Array.isArray(dms.primaryUses)
            ? dms.primaryUses.slice(0, 5).map((u) => u.useName)
            : [],
        }
      : null,
    indicativeRates,
    headlineRiskFlags,
    provenance: {
      source: record.source,
      sourceLabel: 'City of Cape Town Open Data Portal (Cadastre & Zoning)',
      retrievedAt,
      commercialClearanceApproved,
      popiaRedacted: true,
      noPiCleared: isNoPiCleared(),
    },
    checkoutProfiles: {
      factualSnapshot: {
        profile: 'TIER_1_FACTUAL',
        label: 'Factual Snapshot',
        priceZar: 199,
      },
      feasibilityDossier: {
        profile: 'TIER_2_FEASIBILITY',
        label: 'Feasibility + 3D Massing',
        priceZar: 450,
      },
    },
  };

  return stripRestrictedAndPiiFields(teaser, { commercialClearanceApproved });
}

export async function getPublicParcelTeaser(
  rawSg26: string,
  options?: PublicParcelTeaserOptions,
): Promise<PublicParcelTeaserResult> {
  const lookup = options?.lookupFn ?? lookupLiveCoctParcelBySg26;
  const result = await lookup(rawSg26, {
    fetchFn: options?.fetchFn,
    timeoutMs: options?.timeoutMs,
  });

  if (result.status !== 'found') {
    return { status: 'not_found' };
  }

  return {
    status: 'found',
    teaser: buildPublicParcelTeaserFromRecord(result.parcel, {
      commercialClearanceApproved: options?.commercialClearanceApproved,
      now: options?.now,
    }),
  };
}
