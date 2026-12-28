/**
 * ============================================================
 * FILE: src/services/permitwise/DmsScheduleRepository.ts
 * PURPOSE:
 *   Canonical pure-TypeScript statutory schedule repository providing
 *   fail-closed base zone lookup across all 23 CoCT MPBL Schedule 3
 *   base zones, spatial alias normalization (R1 <-> SR1, R2 <-> SR2),
 *   and SR1 DMS Item 22 erf-size tier resolution.
 *
 * RESPONSIBILITIES:
 *   - Provide single canonical repository seam for zoning schedule retrieval
 *   - Fail closed (return null) on unsupported zones outside the 23 canonical zones
 *   - Normalise live spatial aliases (R1/R2 to SR1/SR2)
 *   - Expose immutable version, effective amendment date, and supported zoneCodes list
 *   - Provide default singleton instance for zero-overhead pure TS consumers
 *
 * ARCHITECTURE ROLE:
 *   Single canonical DMS repository consumed by PermitWise,
 *   ZoningEnvelopeMassingService, zoningLookup, and DevelopmentRightsService.
 *   Pure TypeScript with zero runtime network or database dependencies.
 *
 * KEY ELEMENTS:
 *   - DmsScheduleRepository (interface)
 *   - InMemoryDmsScheduleRepository (class implementing DmsScheduleRepository)
 *   - defaultDmsScheduleRepository (shared read-only instance)
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Expanded to 23 canonical CoCT MPBL Schedule 3 base zones,
 *     added normalizeCode(), getAllZones(), resolveSr1ErfTier(), and
 *     defaultDmsScheduleRepository singleton.
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  DMS_AMENDMENT_EFFECTIVE_DATE,
  DMS_SCHEDULE_VERSION,
  normalizeDmsZoneCode,
  resolveSr1ErfSizeTier,
  type DmsSr1ErfSizeTier,
  type DmsZoneRules,
} from './dms2015RulesMatrix';

export interface DmsScheduleRepository {
  readonly version: string;
  readonly amendmentEffectiveDate: string;
  readonly zoneCodes: readonly string[];
  normalizeCode(code: string): string | null;
  getZone(code: string): DmsZoneRules | null;
  getAllZones(): readonly DmsZoneRules[];
  resolveSr1ErfTier(erfAreaSqm: number): DmsSr1ErfSizeTier;
}

export class InMemoryDmsScheduleRepository implements DmsScheduleRepository {
  readonly version: string = DMS_SCHEDULE_VERSION;
  readonly amendmentEffectiveDate: string = DMS_AMENDMENT_EFFECTIVE_DATE;
  readonly zoneCodes: readonly string[] = Object.freeze(Object.keys(DMS_2015_RULES_MATRIX));

  normalizeCode(code: string): string | null {
    return normalizeDmsZoneCode(code);
  }

  getZone(code: string): DmsZoneRules | null {
    if (!code || typeof code !== 'string') {
      return null;
    }

    const clean = code.trim().toUpperCase();

    // Live CoCT GIS / 2025-10-01 MPBL Amendment alias normalization
    let normalized = clean;
    if (clean === 'R1') {
      normalized = 'SR1';
    } else if (clean === 'R2') {
      normalized = 'SR2';
    }

    // Fail-closed: only return rules if normalized code is in the 23 covered zones
    if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalized)) {
      return DMS_2015_RULES_MATRIX[normalized];
    }

    return null;
  }

  getAllZones(): readonly DmsZoneRules[] {
    return this.zoneCodes.map((code) => DMS_2015_RULES_MATRIX[code]);
  }

  resolveSr1ErfTier(erfAreaSqm: number): DmsSr1ErfSizeTier {
    return resolveSr1ErfSizeTier(erfAreaSqm);
  }
}

export const defaultDmsScheduleRepository: DmsScheduleRepository =
  new InMemoryDmsScheduleRepository();
