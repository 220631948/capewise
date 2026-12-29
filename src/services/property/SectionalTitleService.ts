/**
 * ============================================================
 * FILE: src/services/property/SectionalTitleService.ts
 * PURPOSE:
 *   Domain service for Sectional Title schemes, unit directories,
 *   Participation Quotas (PQ), and derived municipal rates (PBI-015).
 *
 * RESPONSIBILITIES:
 *   - Resolve sectional scheme metadata by parent cadastre erf (PRCL_KEY)
 *   - Retrieve unit rosters with participation quotas and EUAs
 *   - Compute unit-level statutory rates delegating to canonical coctFY2025()
 *   - Provide STSMA conduct rules disclaimer for unrecorded EUAs (QDR-129)
 *   - Enforce tri-tier rates provenance (Municipal Roll vs Derived Estimate)
 *
 * ARCHITECTURE ROLE:
 *   Core domain service for FEAT-PROP-001 consumed by Express routes in
 *   server.ts and client components (SectionalUnitsTab).
 *
 * KEY ELEMENTS:
 *   - SectionalTitleService (class & singleton)
 *   - getSchemeByParentErf()
 *   - getUnitsByScheme()
 *   - calculateUnitRates()
 *   - STSMA_EUA_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - src/types/sectionalTitle (SectionalSchemeRecord, SectionalUnitRecord, etc.)
 *   - src/services/SpatialComputationService (coctFY2025)
 *   - src/services/property/SectionalTitleStore
 *
 * DATA FLOW:
 *   Input: Parent PRCL_KEY or scheme ID
 *   Output: SectionalSchemeDetailResponse with calculated rates and EUAs
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial creation for PBI-015 (FEAT-PROP-001)
 * ============================================================
 */

import {
  type SectionalUnitRecord,
  type SectionalSchemeDetailResponse,
  type SectionalSchemeSummaryResponse,
  type PqIntegrityStatus,
  type RatesProvenance,
} from '@/types/sectionalTitle';
import {
  SectionalTitleStore,
  sectionalTitleStore,
} from '@/services/property/SectionalTitleStore';
import { SpatialComputationService } from '@/services/SpatialComputationService';

export const STSMA_EUA_DISCLAIMER =
  'Sectional title exclusive use areas (EUAs) reflect registered notarial deeds of cession filed at the Deeds Office. ' +
  'Unregistered parking bays, storerooms, or other EUAs may be allocated under Body Corporate Management Rules ' +
  '(Section 10(7)(a) of the Sectional Titles Schemes Management Act 8 of 2011) or Conduct Rules ' +
  '(Section 10(7)(b) of the Sectional Titles Schemes Management Act 8 of 2011) and are not certified.';

export interface GetUnitsOptions {
  parentValuationZar?: number | null;
  zoning?: string;
  tenantId?: string;
  limit?: number;
  offset?: number;
}

export class SectionalTitleService {
  constructor(private store: SectionalTitleStore = sectionalTitleStore) {}

  /**
   * Resolves whether a parent cadastral parcel contains a registered sectional scheme.
   */
  public getSchemeByParentErf(parentErfId: string, tenantId?: string): SectionalSchemeSummaryResponse {
    if (!parentErfId || parentErfId.trim() === '') {
      return { hasSectionalScheme: false };
    }
    const scheme = this.store.getSchemeByParentErf(parentErfId.trim(), tenantId);
    return {
      hasSectionalScheme: Boolean(scheme),
      scheme: scheme || undefined,
    };
  }

  /**
   * Retrieves complete scheme detail and unit directory with derived rates and EUAs.
   */
  public getUnitsByScheme(
    schemeId: string,
    options: GetUnitsOptions = {}
  ): SectionalSchemeDetailResponse | null {
    const scheme = this.store.getSchemeById(schemeId, options.tenantId);
    if (!scheme) {
      return null;
    }

    const rawUnits = this.store.getSectionsBySchemeId(schemeId);

    // Calculate PQ sum & status
    const pqSumRaw = rawUnits.reduce((acc, u) => acc + (u.participationQuota || 0), 0);
    const pqSum = Number(pqSumRaw.toFixed(6));

    let pqIntegrityStatus: PqIntegrityStatus = 'BALANCED';
    if (pqSum < 0.9999 || pqSum > 1.0001) {
      pqIntegrityStatus = 'PQ_SUM_INTEGRITY_VIOLATION';
    } else if (Math.abs(pqSum - 1.0000) > 0.00005) {
      pqIntegrityStatus = 'PQ_ROUNDING_DISCREPANCY';
    }

    const zoning = options.zoning || 'Single Residential 1';

    // Enrich units with rates calculation.
    // Under MPRA Act 6 of 2004 s10(1) and s46, municipal rates apply to each
    // independently valued sectional title unit — never apportioned from the parent erf.
    const units: SectionalUnitRecord[] = rawUnits.map((u) => {
      const unitValuation = u.municipalValuationZar ?? u.valuationZar ?? null;

      let effectiveValuation: number | null = null;
      let ratesProvenance: RatesProvenance = 'PENDING';

      if (unitValuation !== null && Number.isFinite(unitValuation) && unitValuation > 0) {
        effectiveValuation = unitValuation;
        ratesProvenance = 'PROVENANCE_MUNICIPAL_ROLL';
      }

      let ratesEstimate: SectionalUnitRecord['ratesEstimate'] = null;
      let monthlyRatesZar: number | null = null;

      if (effectiveValuation && effectiveValuation > 0) {
        // Statutory rates math: delegate strictly to SpatialComputationService.coctFY2025()
        const matrix = SpatialComputationService.coctFY2025(effectiveValuation, zoning);
        monthlyRatesZar = matrix.monthlyPropertyRatesZar;
        ratesEstimate = {
          monthlyRatesZar: matrix.monthlyPropertyRatesZar,
          statutoryExemptionZar: matrix.exemptValueZar,
          formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
          advisory: 'AI-generated insight (Advisory only)',
        };
      }

      return {
        ...u,
        derivedValuationZar: effectiveValuation,
        monthlyRatesZar,
        ratesProvenance,
        ratesEstimate,
      };
    });

    const totalUnitsCount = rawUnits.length;
    let paginatedUnits = units;
    if (options.limit !== undefined && options.limit > 0) {
      const offset = options.offset && options.offset > 0 ? options.offset : 0;
      paginatedUnits = units.slice(offset, offset + options.limit);
    }

    return {
      scheme,
      units: paginatedUnits,
      totalUnitsCount,
      pqSum,
      pqIntegrityStatus,
      euaDisclaimer: STSMA_EUA_DISCLAIMER,
      limit: options.limit ?? 0,
      offset: options.offset ?? 0,
    };
  }

  /**
   * Standalone rate calculation helper delegating to canonical coctFY2025().
   * Fail-closed under MPRA Act 6 of 2004 s10(1) and s46: requires an explicit
   * unit municipal roll valuation and never apportions from parent erf value.
   */
  public calculateUnitRates(
    _parentValuationZar: number,
    _participationQuota: number,
    zoning: string = 'Single Residential 1',
    explicitUnitValuation?: number | null
  ) {
    if (
      explicitUnitValuation == null ||
      !Number.isFinite(explicitUnitValuation) ||
      explicitUnitValuation <= 0
    ) {
      return {
        valuationZar: null,
        monthlyRatesZar: null,
        statutoryExemptionZar: null,
        ratesProvenance: 'PENDING' as RatesProvenance,
        ratesEstimate: null,
      };
    }

    const matrix = SpatialComputationService.coctFY2025(explicitUnitValuation, zoning);
    const ratesProvenance: RatesProvenance = 'PROVENANCE_MUNICIPAL_ROLL';

    return {
      valuationZar: explicitUnitValuation,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      statutoryExemptionZar: matrix.exemptValueZar,
      ratesProvenance,
      ratesEstimate: {
        monthlyRatesZar: matrix.monthlyPropertyRatesZar,
        statutoryExemptionZar: matrix.exemptValueZar,
        formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
        advisory: 'AI-generated insight (Advisory only)',
      },
    };
  }
}

export const sectionalTitleService = new SectionalTitleService();
