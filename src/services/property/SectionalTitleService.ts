/**
 * ============================================================
 * FILE: src/services/property/SectionalTitleService.ts
 * PURPOSE:
 *   Domain service for Sectional Title schemes, unit directories,
 *   Participation Quotas (PQ), and CoCT GV2025 municipal rates.
 *   Backed exclusively by PostgreSQL via `ISectionalTitleRepository`.
 *
 * RESPONSIBILITIES:
 *   - Resolve sectional scheme metadata by parent cadastre erf (PRCL_KEY / SG21)
 *   - Retrieve unit rosters with participation quotas, roll provenance, and EUAs
 *   - Compute unit-level statutory rates strictly from independent per-unit
 *     municipal roll valuations via canonical `coctFY2025()` (MPRA Act 6 of 2004 s10(1) & s46)
 *   - Leave unmatched units in `PENDING` rates provenance without parent-erf apportionment
 *   - Enforce statutory `[0.9999, 1.0001]` PQ sum band aligned with PostgreSQL trigger
 *   - Provide STSMA Act 8 of 2011 s10(7)(a) & s10(7)(b) EUA disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Core backend domain service consumed by Express routes in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - SectionalTitleService (class & singleton)
 *   - getSchemeById()
 *   - getSchemeByParentErf()
 *   - getUnitsByScheme()
 *   - calculateUnitRates()
 *   - STSMA_EUA_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - @/types/sectionalTitle
 *   - @/db/sectionalTitleRepository
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input: Parent PRCL_KEY or scheme ID + tenant context
 *   Output: PostgreSQL-backed SectionalSchemeDetailResponse with verified rates and EUAs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced in-memory SectionalTitleStore with PostgreSQL repository,
 *     removed MPRA s10(1)-violating parent-erf apportionment fallback, aligned PQ
 *     integrity band to [0.9999, 1.0001], and updated STSMA disclaimer to cover both
 *     s10(7)(a) Management Rules and s10(7)(b) Conduct Rules.
 * ============================================================
 */

import {
  type SectionalSchemeRecord,
  type SectionalUnitRecord,
  type SectionalSchemeDetailResponse,
  type SectionalSchemeSummaryResponse,
  type PqIntegrityStatus,
  type RatesProvenance,
  type StrataBudgetInputs,
  type UnitHoldingCostBreakdown,
  STSMA_EUA_DISCLAIMER,
  STATUTORY_PQ_SUM_MIN,
  STATUTORY_PQ_SUM_MAX,
} from '@/types/sectionalTitle';
import {
  type ISectionalTitleRepository,
  type TenantQueryOptions,
  sectionalTitleRepository,
} from '@/db/sectionalTitleRepository';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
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
  zoning?: string;
  tenantId?: string;
  allowSuperAdmin?: boolean;
  limit?: number;
  offset?: number;
}

export interface UnitRatesResult {
  valuationZar: number | null;
  monthlyRatesZar: number | null;
  statutoryExemptionZar: number | null;
  ratesProvenance: RatesProvenance;
  ratesEstimate: SectionalUnitRecord['ratesEstimate'];
}

export class SectionalTitleService {
  constructor(private readonly repository: ISectionalTitleRepository = sectionalTitleRepository) {}

  /**
   * Resolves a sectional scheme by ID within the caller's tenant boundary.
   */
  public async getSchemeById(
    schemeId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    if (!schemeId || schemeId.trim() === '') {
      return null;
    }
    return this.repository.getSchemeById(schemeId.trim(), tenantId, options);
  }

  /**
   * Resolves whether a parent cadastral parcel contains a registered sectional scheme.
   */
  public async getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeSummaryResponse> {
    if (!parentErfId || parentErfId.trim() === '') {
      return { hasSectionalScheme: false };
    }
    const scheme = await this.repository.getSchemeByParentErf(parentErfId.trim(), tenantId, options);
    return {
      hasSectionalScheme: Boolean(scheme),
      scheme: scheme || undefined,
    };
  }

  /**
   * Retrieves complete scheme detail and unit directory from PostgreSQL with
   * per-unit municipal roll rates and statutory EUA provenance.
   */
  public async getUnitsByScheme(
    schemeId: string,
    options: GetUnitsOptions = {},
  ): Promise<SectionalSchemeDetailResponse | null> {
    const queryOptions: TenantQueryOptions = {
      allowSuperAdmin: options.allowSuperAdmin,
    };
    const scheme = await this.repository.getSchemeById(schemeId, options.tenantId, queryOptions);
    if (!scheme) {
      return null;
    }

    // Fetch full section list for accurate scheme-level PQ sum computation
    const rawUnits = await this.repository.getSectionsBySchemeId(
      schemeId,
      scheme.tenantId ?? options.tenantId,
      queryOptions,
    );

    // Calculate PQ sum & statutory status aligned with PostgreSQL trigger [0.9999, 1.0001]
    const pqSumRaw = rawUnits.reduce((acc, u) => acc + (u.participationQuota || 0), 0);
    const pqSum = Number(pqSumRaw.toFixed(6));

    let pqIntegrityStatus: PqIntegrityStatus = 'BALANCED';
    if (pqSum < STATUTORY_PQ_SUM_MIN || pqSum > STATUTORY_PQ_SUM_MAX) {
      pqIntegrityStatus = 'PQ_SUM_INTEGRITY_VIOLATION';
    } else if (Math.abs(pqSum - 1.0) > 0.00005) {
      pqIntegrityStatus = 'PQ_ROUNDING_DISCREPANCY';
    }

    const zoning = options.zoning || 'Single Residential 1';

    // Enrich units strictly from independent per-unit municipal roll valuations (MPRA s10(1) & s46).
    // Parent-erf apportionment (parentValuation * PQ) is prohibited.
    const units: SectionalUnitRecord[] = rawUnits.map((u) => {
      const unitValuation = u.municipalValuationZar ?? u.valuationZar ?? null;
      const calc = this.calculateUnitRates(unitValuation, zoning);

      return {
        ...u,
        valuationZar: unitValuation,
        municipalValuationZar: unitValuation,
        derivedValuationZar: calc.valuationZar,
        monthlyRatesZar: calc.monthlyRatesZar,
        ratesProvenance: calc.ratesProvenance,
        ratesEstimate: calc.ratesEstimate,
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
   * Standalone per-unit statutory rate calculation delegating to canonical `coctFY2025()`.
   * Under MPRA Act 6 of 2004 s10(1) and s46, rates are computed ONLY from an independent
   * per-unit municipal roll valuation. Unmatched units return `PENDING` with null rates.
   */
  public calculateUnitRates(
    unitValuationZar: number | null | undefined,
    zoning: string = 'Single Residential 1',
  ): UnitRatesResult {
    const hasVerifiedValuation =
      unitValuationZar !== null &&
      unitValuationZar !== undefined &&
      Number.isFinite(unitValuationZar) &&
      unitValuationZar > 0;

    if (!hasVerifiedValuation) {
      return {
        valuationZar: null,
        monthlyRatesZar: null,
        statutoryExemptionZar: null,
        ratesProvenance: 'PENDING',
        ratesEstimate: null,
      };
    }

    const matrix = SpatialComputationService.coctFY2025(unitValuationZar, zoning);
    return {
      valuationZar: unitValuationZar,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      statutoryExemptionZar: matrix.exemptValueZar,
      ratesProvenance: 'PROVENANCE_MUNICIPAL_ROLL',
      ratesEstimate: {
        monthlyRatesZar: matrix.monthlyPropertyRatesZar,
        statutoryExemptionZar: matrix.exemptValueZar,
        formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
        advisory: 'Advisory calculation based on verified CoCT municipal roll valuation',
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
