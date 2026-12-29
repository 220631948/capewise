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
  type SectionalSchemeRecord,
  type SectionalUnitRecord,
  type SectionalSchemeDetailResponse,
  type SectionalSchemeSummaryResponse,
  type RatesProvenance,
  type StrataBudgetInputs,
  type UnitHoldingCostBreakdown,
} from '@/types/sectionalTitle';
import {
  SectionalTitleStore,
  sectionalTitleStore,
} from '@/services/property/SectionalTitleStore';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  STSMA_EUA_DISCLAIMER,
  STRATA_BUDGET_ADVISORY_LABEL,
  computePqIntegrity,
  calculateUnitHoldingCosts,
} from '@/services/property/sectionalTitleMath';

export {
  STSMA_EUA_DISCLAIMER,
  STRATA_BUDGET_ADVISORY_LABEL,
  computePqIntegrity,
  calculateUnitHoldingCosts,
};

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
   * Async persistence-backed scheme lookup by parent cadastral parcel.
   */
  public async getSchemeByParentErfAsync(
    parentErfId: string,
    tenantId?: string,
  ): Promise<SectionalSchemeSummaryResponse> {
    if (!parentErfId || parentErfId.trim() === '') {
      return { hasSectionalScheme: false };
    }
    const scheme = await this.store.getSchemeByParentErfAsync(parentErfId.trim(), tenantId);
    return {
      hasSectionalScheme: Boolean(scheme),
      scheme: scheme || undefined,
    };
  }

  private buildSchemeDetail(
    scheme: SectionalSchemeRecord,
    rawUnits: SectionalUnitRecord[],
    options: GetUnitsOptions,
  ): SectionalSchemeDetailResponse {
    const { pqSum, pqIntegrityStatus } = computePqIntegrity(rawUnits);

    const zoning = options.zoning || 'Single Residential 1';
    const parentValuation = options.parentValuationZar ?? null;

    const units: SectionalUnitRecord[] = rawUnits.map((u) => {
      const unitValuation = u.municipalValuationZar ?? u.valuationZar ?? null;

      let effectiveValuation: number | null = null;
      let ratesProvenance: RatesProvenance = 'PENDING';

      if (unitValuation && unitValuation > 0) {
        effectiveValuation = unitValuation;
        ratesProvenance = 'PROVENANCE_MUNICIPAL_ROLL';
      } else if (parentValuation && parentValuation > 0 && u.participationQuota > 0) {
        effectiveValuation = Math.round(parentValuation * u.participationQuota);
        ratesProvenance = 'PROVENANCE_DERIVED_ESTIMATE';
      }

      let ratesEstimate: SectionalUnitRecord['ratesEstimate'] = null;
      let monthlyRatesZar: number | null = null;

      if (effectiveValuation && effectiveValuation > 0) {
        const matrix = SpatialComputationService.coctFY2025(effectiveValuation, zoning);
        monthlyRatesZar = matrix.monthlyPropertyRatesZar;
        ratesEstimate = {
          monthlyRatesZar: matrix.monthlyPropertyRatesZar,
          statutoryExemptionZar: matrix.exemptValueZar,
          formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
          advisory: 'Advisory estimate based on City of Cape Town FY2025/26 rates tariff',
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
    return this.buildSchemeDetail(scheme, rawUnits, options);
  }

  /**
   * Async persistence-backed scheme detail and unit directory retrieval.
   */
  public async getUnitsBySchemeAsync(
    schemeId: string,
    options: GetUnitsOptions = {},
  ): Promise<SectionalSchemeDetailResponse | null> {
    const scheme = await this.store.getSchemeByIdAsync(schemeId, options.tenantId);
    if (!scheme) {
      return null;
    }
    const rawUnits = await this.store.getSectionsBySchemeIdAsync(schemeId, options.tenantId);
    return this.buildSchemeDetail(scheme, rawUnits, options);
  }

  /**
   * Standalone rate calculation helper delegating to canonical coctFY2025().
   */
  public calculateUnitRates(
    parentValuationZar: number,
    participationQuota: number,
    zoning: string = 'Single Residential 1',
    explicitUnitValuation?: number | null
  ) {
    const safeParent = Number.isFinite(parentValuationZar) ? Math.max(0, parentValuationZar) : 0;
    const safePq = Number.isFinite(participationQuota) ? Math.max(0, participationQuota) : 0;
    const valuation = explicitUnitValuation && explicitUnitValuation > 0
      ? explicitUnitValuation
      : Math.round(safeParent * safePq);

    const matrix = SpatialComputationService.coctFY2025(valuation, zoning);
    const ratesProvenance: RatesProvenance = explicitUnitValuation
      ? 'PROVENANCE_MUNICIPAL_ROLL'
      : 'PROVENANCE_DERIVED_ESTIMATE';

    return {
      valuationZar: valuation,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      statutoryExemptionZar: matrix.exemptValueZar,
      ratesProvenance,
      ratesEstimate: {
        monthlyRatesZar: matrix.monthlyPropertyRatesZar,
        statutoryExemptionZar: matrix.exemptValueZar,
        formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
        advisory: 'Advisory estimate based on City of Cape Town FY2025/26 rates tariff',
      },
    };
  }

  /**
   * Calculates user-modeled Body Corporate levy, CSOS 10-year maintenance
   * reserve share (STSMA Regulation 2), optional special levy, and canonical
   * coctFY2025() municipal property rates for a single unit.
   */
  public calculateUnitHoldingCosts(
    participationQuota: number,
    budgetInputs: StrataBudgetInputs,
    options: {
      parentValuationZar?: number | null;
      explicitUnitValuationZar?: number | null;
      zoning?: string;
    } = {},
  ): UnitHoldingCostBreakdown {
    return calculateUnitHoldingCosts(participationQuota, budgetInputs, options);
  }
}

export const sectionalTitleService = new SectionalTitleService();
