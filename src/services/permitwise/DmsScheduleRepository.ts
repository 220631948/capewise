/**
 * ============================================================
 * FILE: src/services/permitwise/DmsScheduleRepository.ts
 * PURPOSE:
 *   Statutory schedule repository seam providing fail-closed base zone
 *   lookup, spatial alias normalization (e.g. R1 <-> SR1, R2 <-> SR2),
 *   and decoupling of PermitWise domain services from raw static matrix.
 *
 * RESPONSIBILITIES:
 *   - Provide clean interface seam for zoning schedule retrieval
 *   - Fail closed (return null) on unsupported zones outside the 12 canonical zones
 *   - Normalise live spatial aliases (R1/R2 to SR1/SR2)
 *   - Expose immutable version and supported zoneCodes list
 *
 * ARCHITECTURE ROLE:
 *   Domain repository seam for PBI-038 / FEAT-PERM-001.
 *   Avoids direct reliance on proposed unratified database tables (ADR-0017).
 *
 * KEY ELEMENTS:
 *   - DmsScheduleRepository (interface)
 *   - InMemoryDmsScheduleRepository (class implementing DmsScheduleRepository)
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  DMS_SCHEDULE_VERSION,
  type DmsZoneRules,
} from './dms2015RulesMatrix';
import { CANONICAL_DMS_2015_CODES, resolveZoning } from './zoningResolver';

export interface DmsScheduleRepository {
  readonly version: string;
  readonly zoneCodes: readonly string[];
  getZone(code: string): DmsZoneRules | null;
}

export class InMemoryDmsScheduleRepository implements DmsScheduleRepository {
  readonly version: string = DMS_SCHEDULE_VERSION;
  readonly zoneCodes: readonly string[] = Object.freeze(Object.keys(DMS_2015_RULES_MATRIX));

  getZone(code: string): DmsZoneRules | null {
    const resolved = resolveZoning(
      code,
      (canonicalCode) =>
        Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, canonicalCode)
          ? DMS_2015_RULES_MATRIX[canonicalCode]
          : null,
      { supportedCodes: CANONICAL_DMS_2015_CODES },
    );

    return resolved.status === 'RESOLVED' ? resolved.data : null;
  }
}
