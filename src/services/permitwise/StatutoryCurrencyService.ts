/**
 * ============================================================
 * FILE: src/services/permitwise/StatutoryCurrencyService.ts
 * PURPOSE:
 *   Statutory Scheme Currency Evaluation Engine for PBI-035 (Regulatory Scheme
 *   Amendment Detection & Reassessment Trigger / ADR-0022).
 *
 * INVARIANTS:
 *   - Compares normative rule hashes per zoning classification.
 *   - Amendments to unrelated zones (e.g. GB1) do not invalidate residential (SR1) dossiers.
 *   - Zero mutation on historical seal records.
 * ============================================================
 */

import {
  getCurrentSchemeVersion,
  listSchemeVersions,
  computeNormativeRuleHash,
  STATUTORY_SCHEME_VERSIONS,
} from './statutoryVersions';
import { ReportSealStore } from '../reports/ReportSealStore';
import { db } from '../../lib/firebase';
import { isValidSg26 } from './PermitwiseJobService';
import { CANONICAL_DMS_2015_CODES, resolveCanonicalZoningCode } from './zoningResolver';

export interface RegulatoryCurrencyReport {
  status: 'RESOLVED' | 'UNKNOWN_ZONING';
  sg26: string;
  zoningCode: string;
  inputZoningCode?: string;
  isCurrent: boolean;
  evaluatedAt: string;
  currentSchemeVersion: string;
  assessedSchemeVersion: string;
  amendmentDetected: boolean;
  amendmentTitle?: string;
  amendmentDate?: string;
  summaryOfChanges?: string;
  affectedFields: string[];
  discountedReassessmentAvailable: boolean;
  discountedPriceZar: number;
  sealId?: string;
  supersededBySealId?: string;
}

export interface SchemeCurrencyQuery {
  sg26: string;
  zoningCode?: string;
  sealedAt?: string;
  sealId?: string;
  assessedSchemeVersion?: string;
}

export class StatutoryCurrencyService {
  /**
   * Evaluates statutory currency for a given parcel zoning and historical baseline.
   */
  static async evaluateCurrency(
    query: SchemeCurrencyQuery,
    sealStore?: ReportSealStore,
  ): Promise<RegulatoryCurrencyReport> {
    const evaluatedAt = new Date().toISOString();
    const store = sealStore || new ReportSealStore({ db: db as any });
    let rawZoningCode = query.zoningCode?.trim() || '';
    let assessedVersionId = query.assessedSchemeVersion;
    let sealedAt = query.sealedAt;
    let supersededBySealId: string | undefined;

    // If sealId is provided, enrich from the immutable seal record
    if (query.sealId) {
      try {
        const record = await store.getSealByIdOrShortCode(query.sealId);
        if (record) {
          if (!rawZoningCode && record.zoningCode) {
            rawZoningCode = record.zoningCode.trim();
          }
          if (!sealedAt && record.generatedAt) {
            sealedAt = record.generatedAt;
          }
          if (!assessedVersionId && record.statutorySchemeVersion) {
            assessedVersionId = record.statutorySchemeVersion;
          }

          // Check if already superseded via reverse lookup
          const superseding = await store.getSupersedingSeal(record.id);
          if (superseding) {
            supersededBySealId = superseding.shortCode || superseding.id;
          }
        }
      } catch (_err) {
        // Fall back to query inputs
      }
    }

    const currentVersion = getCurrentSchemeVersion();

    // Determine assessed version by effective dates if not explicitly recorded
    if (!assessedVersionId && sealedAt) {
      const sealDate = new Date(sealedAt).getTime();
      const matched = STATUTORY_SCHEME_VERSIONS.find((v) => {
        const start = new Date(v.effectiveFrom).getTime();
        const end = v.effectiveTo ? new Date(v.effectiveTo).getTime() : Number.POSITIVE_INFINITY;
        return sealDate >= start && sealDate <= end;
      });
      if (matched) {
        assessedVersionId = matched.versionId;
      }
    }

    if (!assessedVersionId) {
      assessedVersionId = currentVersion.versionId;
    }

    const zoningResolution = resolveCanonicalZoningCode(rawZoningCode, CANONICAL_DMS_2015_CODES);
    if (zoningResolution.status !== 'RESOLVED') {
      return {
        status: 'UNKNOWN_ZONING',
        sg26: query.sg26,
        zoningCode: 'UNKNOWN_ZONING',
        inputZoningCode: zoningResolution.inputCode,
        isCurrent: false,
        evaluatedAt,
        currentSchemeVersion: currentVersion.versionId,
        assessedSchemeVersion: assessedVersionId,
        amendmentDetected: false,
        summaryOfChanges:
          'Statutory currency cannot be evaluated because the parcel zoning code is missing or unmapped in CoCT DMS 2015.',
        affectedFields: [],
        discountedReassessmentAvailable: false,
        discountedPriceZar: 99,
        sealId: query.sealId,
        supersededBySealId,
      };
    }

    const zoningCode = zoningResolution.canonicalCode;
    const currentHash = computeNormativeRuleHash(zoningCode, currentVersion.versionId);
    const assessedHash = computeNormativeRuleHash(zoningCode, assessedVersionId);

    const isCurrent = currentHash === assessedHash && !supersededBySealId;
    const amendmentDetected = !isCurrent;

    const affectedFields: string[] = [];
    let summaryOfChanges: string | undefined;

    if (amendmentDetected) {
      summaryOfChanges =
        currentVersion.summaryOfChanges[zoningCode] ||
        currentVersion.summaryOfChanges['ALL'] ||
        'Statutory development rules updated under municipal by-law amendment.';

      if (zoningCode === 'SR1') {
        affectedFields.push('secondDwellingParking', 'wallHeightMeasuringPoints');
      } else if (zoningCode === 'GR2' || zoningCode === 'GR4') {
        affectedFields.push('inclusionaryIncentives', 'microUnitDensity');
      } else if (zoningCode.startsWith('GB') || zoningCode.startsWith('MU')) {
        affectedFields.push('activeFrontages', 'parkingRatios');
      } else {
        affectedFields.push('generalProvisions');
      }
    }

    return {
      status: 'RESOLVED',
      sg26: query.sg26,
      zoningCode,
      inputZoningCode: zoningResolution.inputCode,
      isCurrent,
      evaluatedAt,
      currentSchemeVersion: currentVersion.versionId,
      assessedSchemeVersion: assessedVersionId,
      amendmentDetected,
      amendmentTitle: amendmentDetected ? currentVersion.byLawName : undefined,
      amendmentDate: amendmentDetected ? currentVersion.effectiveFrom : undefined,
      summaryOfChanges,
      affectedFields,
      discountedReassessmentAvailable: amendmentDetected,
      discountedPriceZar: 99,
      sealId: query.sealId,
      supersededBySealId,
    };
  }
}

export interface SchemeCurrencyRouteDeps {
  sealStore?: ReportSealStore;
}

export async function handleSchemeCurrencyRequest(
  req: {
    params: { sg26?: string };
    query: { sealId?: string; zoning?: string; reportDate?: string; version?: string };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  deps?: SchemeCurrencyRouteDeps | ReportSealStore,
): Promise<void> {
  const sealStore = deps && 'sealStore' in deps ? deps.sealStore : (deps as ReportSealStore | undefined);
  const sg26 = req.params.sg26?.trim().toUpperCase();
  if (!sg26 || !isValidSg26(sg26)) {
    res.status(400).json({
      success: false,
      code: 'INVALID_SG26',
      error: 'A valid 21- or 26-character South African SG26 cadastral key is required.',
    });
    return;
  }

  try {
    const report = await StatutoryCurrencyService.evaluateCurrency(
      {
        sg26,
        sealId: req.query.sealId,
        zoningCode: req.query.zoning,
        sealedAt: req.query.reportDate,
        assessedSchemeVersion: req.query.version,
      },
      sealStore,
    );

    res.status(200).json({ success: true, data: report });
  } catch (_err) {
    res.status(500).json({
      success: false,
      code: 'SCHEME_CURRENCY_EVALUATION_FAILED',
      error: 'An internal error occurred while evaluating statutory scheme currency.',
    });
  }
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface SchemeVersionsRouteDeps {}

/**
 * Express handler for GET /api/permitwise/schemes/versions.
 */
export function handleListSchemeVersionsRequest(
  _req: unknown,
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  _deps?: SchemeVersionsRouteDeps,
): void {
  const versions = listSchemeVersions();
  res.status(200).json({ success: true, data: versions });
}
